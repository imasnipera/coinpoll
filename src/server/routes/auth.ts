import { Router } from 'express';
import { and, eq, inArray, ne, or, sql } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  adminLogs,
  notifications,
  promoCodes,
  promoRedemptions,
  tosAcceptances,
  transactions,
  users,
  wallets,
} from '../../db/schema.ts';
import { adminAuth } from '../../lib/firebase-admin.ts';
import { getConfiguredOwnerEmail, OWNER_INITIAL_COINS, USER_SIGNUP_COINS } from '../bootstrap.ts';
import {
  createCaptchaChallenge,
  generateToken,
  hashPassword,
  isAtLeast13,
  signSessionToken,
  signVaultToken,
  verifyCaptchaChallenge,
  verifyPassword,
  verifySessionToken,
  verifyVaultToken,
} from '../crypto.ts';
import { isSmtpConfigured, sendPasswordResetEmail, sendVerificationEmail } from '../mailer.ts';
import { type AuthRequest, rateLimit, requireAuth } from '../middleware.ts';
import { serializeOwnUser } from '../serializers.ts';

const router = Router();

function getCookieOptions(req: any, maxAgeMs?: number) {
  const forwardedProto = String(req?.headers?.['x-forwarded-proto'] || '').toLowerCase();
  const isHttps = Boolean(req?.secure) || forwardedProto.includes('https');
  return {
    httpOnly: true,
    secure: isHttps,
    sameSite: (isHttps ? 'none' : 'lax') as 'none' | 'lax',
    ...(isHttps ? { partitioned: true } : {}),
    ...(typeof maxAgeMs === 'number' ? { maxAge: maxAgeMs } : {}),
    path: '/',
  };
}

function setRememberCookie(req: any, res: any, token: string) {
  res.cookie('coinpoll_session', token, getCookieOptions(req, 30 * 24 * 60 * 60 * 1000));
}

function clearRememberCookie(req: any, res: any) {
  res.clearCookie('coinpoll_session', getCookieOptions(req));
}

function getVaultTokensFromReq(req: any): Array<{ token: string; userId: number }> {
  const rawVault = (req.cookies as Record<string, string> | undefined)?.coinpoll_vault;
  if (!rawVault) return [];
  const rawTokens = verifyVaultToken(rawVault);
  const validByUser = new Map<number, string>();
  for (const tok of rawTokens) {
    const payload = verifySessionToken(tok);
    if (payload) {
      validByUser.set(payload.userId, tok);
    }
  }
  return Array.from(validByUser.entries()).map(([userId, token]) => ({ userId, token }));
}

function writeVaultCookie(req: any, res: any, tokens: string[]) {
  if (tokens.length === 0) {
    res.clearCookie('coinpoll_vault', getCookieOptions(req));
    return;
  }
  const signed = signVaultToken(tokens.slice(0, 6));
  res.cookie('coinpoll_vault', signed, getCookieOptions(req, 30 * 24 * 60 * 60 * 1000));
}

function addTokenToVaultCookie(req: any, res: any, userId: number, newToken: string) {
  const existing = getVaultTokensFromReq(req).filter((item) => item.userId !== userId);
  const updatedTokens = [newToken, ...existing.map((e) => e.token)].slice(0, 6);
  writeVaultCookie(req, res, updatedTokens);
}

function removeUserFromVaultCookie(req: any, res: any, userId: number) {
  const remaining = getVaultTokensFromReq(req)
    .filter((item) => item.userId !== userId)
    .map((e) => e.token);
  writeVaultCookie(req, res, remaining);
}

function verifyMutationCsrf(req: any): boolean {
  const hasCustomHeader = req.headers['x-requested-with'] === 'CoinPoll';
  const origin = req.headers.origin;
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  const originMatchesHost =
    typeof origin === 'string' && typeof host === 'string' && origin.includes(host);
  return hasCustomHeader || originMatchesHost;
}

function normalizeUsername(raw: string): string {
  return raw.trim();
}

function validateUsername(username: string): string | null {
  if (username.length < 3 || username.length > 24) {
    return 'Username must be between 3 and 24 characters.';
  }
  if (!/^[a-zA-Z0-9_]+$/.test(username)) {
    return 'Username may only contain letters, numbers, and underscores.';
  }
  const lower = username.toLowerCase();
  if (['admin', 'administrator', 'root', 'system', 'support', 'coinpoll'].includes(lower)) {
    return 'This username is reserved.';
  }
  return null;
}

function getRequestOrigin(req: any): string | undefined {
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  if (typeof host === 'string' && host.trim()) {
    const protoHeader = req.headers['x-forwarded-proto'];
    const proto =
      typeof protoHeader === 'string' && protoHeader.split(',')[0].trim()
        ? protoHeader.split(',')[0].trim()
        : req.protocol || 'https';
    return `${proto}://${host.trim()}`;
  }
  return typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
}

async function grantSignupBonusIfEligible(userId: number): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [claimed] = await tx
      .update(users)
      .set({ signupBonusAwarded: true })
      .where(
        and(eq(users.id, userId), eq(users.role, 'USER'), eq(users.signupBonusAwarded, false)),
      )
      .returning();

    if (!claimed) return false;

    await tx.execute(sql`SELECT id FROM wallets WHERE user_id = ${userId} FOR UPDATE`);
    const [w] = await tx.select().from(wallets).where(eq(wallets.userId, userId));
    if (!w) return false;

    const newAvail = w.availableBalance + USER_SIGNUP_COINS;
    await tx
      .update(wallets)
      .set({
        availableBalance: newAvail,
        totalEarned: w.totalEarned + USER_SIGNUP_COINS,
        updatedAt: new Date(),
      })
      .where(eq(wallets.userId, userId));

    await tx.insert(transactions).values({
      userId,
      type: 'SIGNUP_BONUS',
      amount: USER_SIGNUP_COINS,
      taxAmount: 0n,
      balanceAfter: newAvail,
      description: "Welcome to CoinPoll! You've received 500,000 coins.",
    });

    return true;
  });
}

class SignupPromoError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function applyOptionalSignupPromoCode(
  tx: any,
  userId: number,
  startingBalance: bigint,
  rawPromoCode: unknown,
): Promise<{
  walletBalance: bigint;
  promoApplied: { code: string; rewardCoins: bigint } | null;
}> {
  if (typeof rawPromoCode !== 'string' || !rawPromoCode.trim()) {
    return { walletBalance: startingBalance, promoApplied: null };
  }

  const cleanCode = rawPromoCode.trim().toUpperCase();
  await tx.execute(sql`SELECT id FROM promo_codes WHERE code = ${cleanCode} FOR UPDATE`);
  const [promo] = await tx.select().from(promoCodes).where(eq(promoCodes.code, cleanCode));

  if (!promo) {
    throw new SignupPromoError(400, `Promo code "${cleanCode}" was not found. Clear it or enter a valid code.`);
  }
  if (!promo.isActive) {
    throw new SignupPromoError(400, `Promo code "${cleanCode}" is currently disabled.`);
  }
  if (promo.expiresAt && promo.expiresAt <= new Date()) {
    throw new SignupPromoError(400, `Promo code "${cleanCode}" has expired.`);
  }
  if (promo.usedCount >= promo.maxUses) {
    throw new SignupPromoError(400, `Promo code "${cleanCode}" has reached its redemption limit.`);
  }

  const newBalance = startingBalance + promo.rewardCoins;
  await tx
    .update(wallets)
    .set({
      availableBalance: newBalance,
      totalEarned: startingBalance + promo.rewardCoins,
      updatedAt: new Date(),
    })
    .where(eq(wallets.userId, userId));

  await tx
    .update(promoCodes)
    .set({ usedCount: promo.usedCount + 1 })
    .where(eq(promoCodes.id, promo.id));

  await tx.insert(promoRedemptions).values({
    codeId: promo.id,
    userId,
    rewardCoins: promo.rewardCoins,
  });

  await tx.insert(transactions).values({
    userId,
    type: 'PROMO_CODE',
    amount: promo.rewardCoins,
    taxAmount: 0n,
    balanceAfter: newBalance,
    description: `Signup promo code ${promo.code}`,
  });

  await tx.insert(notifications).values({
    userId,
    type: 'COINS',
    title: `Promo code ${promo.code} applied!`,
    body: `You received +${promo.rewardCoins.toLocaleString('en-US')} bonus coins on signup.`,
  });

  return {
    walletBalance: newBalance,
    promoApplied: { code: promo.code, rewardCoins: promo.rewardCoins },
  };
}

// Generate single-use SVG CAPTCHA challenge for registration
router.get('/auth/captcha', rateLimit('captcha', 40, 60_000), (_req, res) => {
  const challenge = createCaptchaChallenge();
  return res.json(challenge);
});

// Save ToS acceptance & 13+ confirmation
router.post('/tos-accept', rateLimit('tos', 30, 60_000), async (req: AuthRequest, res) => {
  try {
    const { acceptedTerms, confirmedAge13Plus, fingerprint } = req.body ?? {};
    if (acceptedTerms !== true || confirmedAge13Plus !== true) {
      return res.status(400).json({
        error: 'You must accept the Terms of Service and confirm you are at least 13 years old.',
      });
    }

    const [record] = await db
      .insert(tosAcceptances)
      .values({
        sessionFingerprint:
          typeof fingerprint === 'string' && fingerprint.trim()
            ? fingerprint.trim().slice(0, 128)
            : generateToken(16),
        userId: req.currentUser?.id ?? null,
        tosVersion: '2026-12-01',
        ageConfirmed13Plus: true,
      })
      .returning();

    return res.json({
      accepted: true,
      acceptedAt: record.acceptedAt.toISOString(),
      tosVersion: record.tosVersion,
    });
  } catch (error) {
    console.error('ToS acceptance failed:', error);
    return res.status(500).json({ error: 'Unable to save agreement acceptance.' });
  }
});

// Check whether the initial Owner account needs one-time password claim (when env var is unset)
router.get('/auth/owner-setup-status', async (_req, res) => {
  try {
    const ownerEmail = getConfiguredOwnerEmail();
    const envConfigured = Boolean(process.env.OWNER_INITIAL_PASSWORD?.trim());
    const [existingOwner] = await db.select().from(users).where(eq(users.role, 'OWNER'));
    const needsClaim = !envConfigured && (!existingOwner || !existingOwner.passwordHash);
    return res.json({
      needsClaim,
      ownerEmail,
      ownerExists: Boolean(existingOwner),
    });
  } catch (error) {
    console.error('Owner setup status error:', error);
    return res.status(500).json({ error: 'Unable to check Owner setup status.' });
  }
});

// One-time atomic Owner account claim when OWNER_INITIAL_PASSWORD is not configured in Secrets
router.post('/auth/owner-claim', rateLimit('owner_claim', 5, 60_000), async (req, res) => {
  try {
    if (process.env.OWNER_INITIAL_PASSWORD?.trim()) {
      return res.status(403).json({
        error: 'Owner password is managed via server environment configuration.',
      });
    }

    const { email, password } = req.body ?? {};
    const ownerEmail = getConfiguredOwnerEmail();
    if (typeof email !== 'string' || email.trim().toLowerCase() !== ownerEmail) {
      return res.status(403).json({ error: 'Email does not match the designated Main Owner email.' });
    }
    if (typeof password !== 'string' || password.length < 10) {
      return res.status(400).json({ error: 'Owner password must be at least 10 characters.' });
    }

    const passwordHash = await hashPassword(password);
    const verificationToken = generateToken(24);

    const result = await db.transaction(async (tx) => {
      const existingOwners = await tx.select().from(users).where(eq(users.role, 'OWNER'));
      if (existingOwners.length > 0 && existingOwners[0].passwordHash) {
        return { conflict: true as const };
      }

      if (existingOwners.length > 0) {
        const [updated] = await tx
          .update(users)
          .set({
            passwordHash,
            emailVerificationToken: verificationToken,
            emailVerificationExpiresAt: new Date(Date.now() + 24 * 3600_000),
            mustChangePassword: false,
          })
          .where(eq(users.id, existingOwners[0].id))
          .returning();
        const [wallet] = await tx.select().from(wallets).where(eq(wallets.userId, updated.id));
        return { conflict: false as const, user: updated, wallet };
      }

      const [ownerUser] = await tx
        .insert(users)
        .values({
          username: 'owner',
          email: ownerEmail,
          passwordHash,
          dateOfBirth: '1990-01-01',
          role: 'OWNER',
          status: 'ACTIVE',
          emailVerified: true,
          emailVerificationToken: verificationToken,
          emailVerificationExpiresAt: new Date(Date.now() + 24 * 3600_000),
          mustChangePassword: false,
          tosAcceptedAt: new Date(),
          ageConfirmed13Plus: true,
          signupBonusAwarded: true,
          bio: 'CoinPoll Platform Owner',
        })
        .returning();

      const [wallet] = await tx
        .insert(wallets)
        .values({
          userId: ownerUser.id,
          availableBalance: OWNER_INITIAL_COINS,
          lockedBalance: 0n,
          totalEarned: OWNER_INITIAL_COINS,
          totalSpent: 0n,
          coinsReceived: 0n,
          coinsSent: 0n,
        })
        .returning();

      await tx.insert(transactions).values({
        userId: ownerUser.id,
        type: 'OWNER_GRANT',
        amount: OWNER_INITIAL_COINS,
        taxAmount: 0n,
        balanceAfter: OWNER_INITIAL_COINS,
        description: 'Initial Owner account allocation (834,000,000,000,000 coins)',
        performedByUserId: ownerUser.id,
      });

      await tx.insert(adminLogs).values({
        actorId: ownerUser.id,
        action: 'OWNER_CLAIMED',
        targetType: 'USER',
        targetId: ownerUser.id,
        details: `Owner account (${ownerEmail}) initialized with 834,000,000,000,000 coins.`,
      });

      return { conflict: false as const, user: ownerUser, wallet };
    });

    if (result.conflict) {
      return res.status(409).json({ error: 'Owner account has already been initialized.' });
    }

    const emailResult = await sendVerificationEmail(
      result.user.email,
      result.user.username,
      verificationToken,
    );

    const sessionToken = signSessionToken({
      userId: result.user.id,
      role: result.user.role,
      exp: Date.now() + 7 * 24 * 60 * 60 * 1000,
    });
    addTokenToVaultCookie(req, res, result.user.id, sessionToken);

    return res.status(201).json({
      token: sessionToken,
      user: serializeOwnUser(result.user, result.wallet),
      verificationNotice: emailResult.sentViaSmtp
        ? 'Verification email sent to the Owner address.'
        : 'Preview verification link generated for email ownership verification.',
      previewVerificationUrl: emailResult.sentViaSmtp ? undefined : emailResult.verificationUrl,
    });
  } catch (error) {
    console.error('Owner claim failed:', error);
    return res.status(500).json({ error: 'Unable to claim Owner account.' });
  }
});

// Go Private anonymous quick login (privateuser1, no cross-device sync until email/password or Google linked)
router.post('/auth/private', rateLimit('private_auth', 15, 60_000), async (req, res) => {
  try {
    const { dateOfBirth } = req.body ?? {};
    if (typeof dateOfBirth !== 'string' || !dateOfBirth.trim()) {
      return res.status(400).json({ error: 'Date of birth is required to create a private account.' });
    }
    const ageCheck = isAtLeast13(dateOfBirth);
    if (!ageCheck.valid) {
      return res.status(400).json({ error: ageCheck.reason });
    }

    const existingPrivate = await db
      .select({ username: users.username })
      .from(users)
      .where(sql`${users.username} LIKE 'privateuser%'`);

    const usedNums = new Set<number>();
    for (const row of existingPrivate) {
      const m = row.username.match(/^privateuser(\d+)$/i);
      if (m) usedNums.add(Number(m[1]));
    }
    let n = 1;
    while (usedNums.has(n)) n++;
    const privateUsername = `privateuser${n}`;
    const privateEmail = `private_${generateToken(10)}@coinpoll.local`;

    const { user, wallet } = await db.transaction(async (tx) => {
      const [created] = await tx
        .insert(users)
        .values({
          username: privateUsername,
          email: privateEmail,
          passwordHash: null,
          dateOfBirth,
          role: 'USER',
          status: 'ACTIVE',
          emailVerified: true,
          tosAcceptedAt: new Date(),
          ageConfirmed13Plus: true,
          signupBonusAwarded: true,
          bio: 'Private anonymous session',
        })
        .returning();

      const [createdWallet] = await tx
        .insert(wallets)
        .values({
          userId: created.id,
          availableBalance: USER_SIGNUP_COINS,
          lockedBalance: 0n,
          totalEarned: USER_SIGNUP_COINS,
        })
        .returning();

      await tx.insert(transactions).values({
        userId: created.id,
        type: 'SIGNUP_BONUS',
        amount: USER_SIGNUP_COINS,
        taxAmount: 0n,
        balanceAfter: USER_SIGNUP_COINS,
        description: "Welcome to CoinPoll! You've received 500,000 coins (Private Session).",
      });

      await tx.insert(notifications).values({
        userId: created.id,
        type: 'ACCOUNT',
        title: "Welcome to CoinPoll! You've received 500,000 coins.",
        body: 'You are in Go Private mode. You can link an email & password or Google in Account settings to secure your account and sync across devices.',
      });

      return { user: created, wallet: createdWallet };
    });

    const token = signSessionToken({
      userId: user.id,
      role: user.role,
      exp: Date.now() + 30 * 24 * 60 * 60 * 1000,
    });
    setRememberCookie(req, res, token);
    addTokenToVaultCookie(req, res, user.id, token);

    return res.status(201).json({
      token,
      user: serializeOwnUser(user, wallet),
      message: "Welcome to CoinPoll! You've started with 500,000 coins in private mode.",
    });
  } catch (error) {
    console.error('Private auth error:', error);
    return res.status(500).json({ error: 'Unable to start private session.' });
  }
});

// Standard user registration (nickname only, email/DOB private, >= 13 years old, password hashed)
router.post('/auth/register', rateLimit('register', 10, 60_000), async (req, res) => {
  try {
    const {
      email,
      username,
      password,
      dateOfBirth,
      acceptedTerms,
      confirmedAge13Plus,
      captchaToken,
      captchaAnswer,
      promoCode,
    } = req.body ?? {};

    if (!verifyCaptchaChallenge(captchaToken, captchaAnswer)) {
      return res.status(400).json({
        error: 'Incorrect or expired CAPTCHA code. Please complete the security check.',
        code: 'CAPTCHA_FAILED',
      });
    }

    if (acceptedTerms !== true || confirmedAge13Plus !== true) {
      return res.status(400).json({
        error: 'You must agree to the Terms of Service and confirm you are at least 13 years old.',
      });
    }

    if (typeof email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      return res.status(400).json({ error: 'Please enter a valid email address.' });
    }
    const cleanEmail = email.trim().toLowerCase();

    if (cleanEmail === getConfiguredOwnerEmail()) {
      return res.status(403).json({ error: 'This email address is reserved.' });
    }

    if (typeof username !== 'string') {
      return res.status(400).json({ error: 'Username is required.' });
    }
    const cleanUsername = normalizeUsername(username);
    const usernameError = validateUsername(cleanUsername);
    if (usernameError) {
      return res.status(400).json({ error: usernameError });
    }
    if (cleanUsername.toLowerCase() === 'owner') {
      return res.status(403).json({ error: 'This username is reserved.' });
    }

    if (typeof password !== 'string' || password.length < 8) {
      return res.status(400).json({ error: 'Password must be at least 8 characters long.' });
    }

    if (typeof dateOfBirth !== 'string') {
      return res.status(400).json({ error: 'Date of birth is required.' });
    }
    const ageCheck = isAtLeast13(dateOfBirth);
    if (!ageCheck.valid) {
      return res.status(400).json({ error: ageCheck.reason });
    }

    // Check uniqueness (case-insensitive username and email)
    const existing = await db
      .select({ id: users.id, email: users.email, username: users.username })
      .from(users)
      .where(
        or(
          sql`LOWER(${users.email}) = ${cleanEmail}`,
          sql`LOWER(${users.username}) = ${cleanUsername.toLowerCase()}`,
        ),
      );

    if (existing.length > 0) {
      const sameEmail = existing.some((u) => u.email.toLowerCase() === cleanEmail);
      return res.status(409).json({
        error: sameEmail
          ? 'An account with this email address already exists.'
          : 'This username is already taken. Please choose another nickname.',
      });
    }

    const passwordHash = await hashPassword(password);
    const verificationToken = generateToken(24);
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);

    const { user, wallet, promoApplied } = await db.transaction(async (tx) => {
      const [created] = await tx
        .insert(users)
        .values({
          username: cleanUsername,
          email: cleanEmail,
          passwordHash,
          dateOfBirth,
          role: 'USER',
          status: 'ACTIVE',
          emailVerified: true,
          emailVerificationToken: verificationToken,
          emailVerificationExpiresAt: expiresAt,
          tosAcceptedAt: new Date(),
          ageConfirmed13Plus: true,
          signupBonusAwarded: true,
        })
        .returning();

      let [createdWallet] = await tx
        .insert(wallets)
        .values({
          userId: created.id,
          availableBalance: USER_SIGNUP_COINS,
          lockedBalance: 0n,
          totalEarned: USER_SIGNUP_COINS,
          totalSpent: 0n,
          coinsReceived: 0n,
          coinsSent: 0n,
        })
        .returning();

      await tx.insert(transactions).values({
        userId: created.id,
        type: 'SIGNUP_BONUS',
        amount: USER_SIGNUP_COINS,
        taxAmount: 0n,
        balanceAfter: USER_SIGNUP_COINS,
        description: "Welcome to CoinPoll! You've received 500,000 coins.",
      });

      const promoResult = await applyOptionalSignupPromoCode(
        tx,
        created.id,
        USER_SIGNUP_COINS,
        promoCode,
      );
      if (promoResult.promoApplied) {
        const [refetchedWallet] = await tx
          .select()
          .from(wallets)
          .where(eq(wallets.userId, created.id));
        if (refetchedWallet) createdWallet = refetchedWallet;
      }

      await tx.insert(tosAcceptances).values({
        sessionFingerprint: generateToken(16),
        userId: created.id,
        tosVersion: '2026-12-01',
        ageConfirmed13Plus: true,
      });

      await tx.insert(notifications).values({
        userId: created.id,
        type: 'ACCOUNT',
        title: "Welcome to CoinPoll! You've received 500,000 coins.",
        body: 'Your 500,000 starting coins are ready in your wallet. Creating polls, voting, commenting, and sending coins are all unlocked.',
      });

      return { user: created, wallet: createdWallet, promoApplied: promoResult.promoApplied };
    });

    const emailResult = await sendVerificationEmail(
      cleanEmail,
      cleanUsername,
      verificationToken,
      getRequestOrigin(req),
    );

    const sessionToken = signSessionToken({
      userId: user.id,
      role: user.role,
      exp: Date.now() + 7 * 24 * 60 * 60 * 1000,
    });
    addTokenToVaultCookie(req, res, user.id, sessionToken);

    return res.status(201).json({
      token: sessionToken,
      user: serializeOwnUser(user, wallet),
      message: promoApplied
        ? `Welcome to CoinPoll! You received 500,000 starting coins + ${promoApplied.rewardCoins.toLocaleString('en-US')} coins from code ${promoApplied.code}.`
        : "Welcome to CoinPoll! You've received 500,000 coins.",
      previewVerificationUrl: emailResult.sentViaSmtp ? undefined : emailResult.verificationUrl,
    });
  } catch (error) {
    if (error instanceof SignupPromoError) {
      return res.status(error.status).json({ error: error.message });
    }
    console.error('Registration error:', error);
    return res.status(500).json({ error: 'Registration failed. Please try again.' });
  }
});

// Email + Password login
router.post('/auth/login', rateLimit('login', 15, 60_000), async (req, res) => {
  try {
    const { email, password, rememberMe } = req.body ?? {};
    if (typeof email !== 'string' || typeof password !== 'string' || !email.trim() || !password) {
      return res.status(400).json({ error: 'Email and password are required.' });
    }

    const cleanEmail = email.trim().toLowerCase();
    const [user] = await db
      .select()
      .from(users)
      .where(sql`LOWER(${users.email}) = ${cleanEmail}`);

    if (!user || !user.passwordHash) {
      return res.status(401).json({ error: 'Invalid email address or password.' });
    }

    const valid = await verifyPassword(password, user.passwordHash);
    if (!valid) {
      return res.status(401).json({ error: 'Invalid email address or password.' });
    }

    if (user.status === 'BANNED') {
      return res.status(403).json({ error: 'This account has been permanently banned.' });
    }
    if (user.status === 'SUSPENDED') {
      return res.status(403).json({ error: 'This account is currently suspended.' });
    }

    let activeUser = user;
    if (!activeUser.signupBonusAwarded && activeUser.role === 'USER') {
      const granted = await grantSignupBonusIfEligible(activeUser.id);
      if (granted) {
        const [refetched] = await db.select().from(users).where(eq(users.id, activeUser.id));
        if (refetched) activeUser = refetched;
      }
    }

    const [wallet] = await db.select().from(wallets).where(eq(wallets.userId, activeUser.id));
    const ttlMs = rememberMe ? 30 * 24 * 60 * 60 * 1000 : 24 * 60 * 60 * 1000;
    const token = signSessionToken({
      userId: activeUser.id,
      role: activeUser.role,
      exp: Date.now() + ttlMs,
    });

    if (rememberMe) {
      setRememberCookie(req, res, token);
    } else {
      clearRememberCookie(req, res);
    }
    addTokenToVaultCookie(req, res, activeUser.id, token);

    let previewVerificationUrl: string | undefined;
    if (!activeUser.emailVerified && !isSmtpConfigured()) {
      let tok = activeUser.emailVerificationToken;
      if (!tok) {
        tok = generateToken(24);
        await db
          .update(users)
          .set({
            emailVerificationToken: tok,
            emailVerificationExpiresAt: new Date(Date.now() + 24 * 3600_000),
          })
          .where(eq(users.id, activeUser.id));
      }
      const baseUrl = (process.env.APP_URL || getRequestOrigin(req) || 'http://localhost:3000').replace(
        /\/$/,
        '',
      );
      previewVerificationUrl = `${baseUrl}/?verifyToken=${encodeURIComponent(tok)}`;
    }

    return res.json({
      token,
      user: serializeOwnUser(activeUser, wallet),
      previewVerificationUrl,
    });
  } catch (error) {
    console.error('Login error:', error);
    return res.status(500).json({ error: 'Sign in failed. Please try again.' });
  }
});

// Google Sign-In via Firebase Auth ID Token
router.post('/auth/firebase', rateLimit('firebase_auth', 15, 60_000), async (req, res) => {
  try {
    const {
      idToken,
      username,
      dateOfBirth,
      acceptedTerms,
      confirmedAge13Plus,
      captchaToken,
      captchaAnswer,
      promoCode,
    } = req.body ?? {};
    if (typeof idToken !== 'string' || !idToken.trim()) {
      return res.status(400).json({ error: 'Missing Firebase ID token.' });
    }

    let decoded;
    try {
      decoded = await adminAuth.verifyIdToken(idToken.trim());
    } catch (verifyErr: any) {
      console.error('Firebase verifyIdToken error:', verifyErr?.code, verifyErr?.message);
      return res.status(401).json({
        error: 'Google sign-in session expired or could not be verified. Please try again.',
      });
    }

    if (!decoded.email) {
      return res.status(400).json({ error: 'Google account must include an email address.' });
    }

    const cleanEmail = decoded.email.toLowerCase();
    const existingByUidOrEmail = await db
      .select()
      .from(users)
      .where(or(eq(users.uid, decoded.uid), sql`LOWER(${users.email}) = ${cleanEmail}`));

    if (existingByUidOrEmail.length > 0) {
      let user =
        existingByUidOrEmail.find((u) => u.uid === decoded.uid) ?? existingByUidOrEmail[0];
      if (user.status === 'BANNED') {
        return res.status(403).json({ error: 'This account has been permanently banned.' });
      }
      if (user.status === 'SUSPENDED') {
        return res.status(403).json({ error: 'This account is currently suspended.' });
      }

      const uidAlreadyUsedElsewhere = existingByUidOrEmail.some(
        (u) => u.id !== user.id && u.uid === decoded.uid,
      );
      const shouldSetUid = !user.uid && !uidAlreadyUsedElsewhere;
      const shouldVerifyEmail = !user.emailVerified && Boolean(decoded.email_verified);
      const shouldCheckBonus =
        !user.signupBonusAwarded &&
        user.role === 'USER' &&
        (user.emailVerified || Boolean(decoded.email_verified));

      let welcomeBonusJustAwarded = false;
      if (shouldSetUid || shouldVerifyEmail || shouldCheckBonus) {
        user = await db.transaction(async (tx) => {
          const [updated] = await tx
            .update(users)
            .set({
              uid: shouldSetUid ? decoded.uid : user.uid,
              emailVerified: user.emailVerified || Boolean(decoded.email_verified),
            })
            .where(eq(users.id, user.id))
            .returning();

          await tx
            .insert(wallets)
            .values({
              userId: updated.id,
              availableBalance: 0n,
              lockedBalance: 0n,
              totalEarned: 0n,
              totalSpent: 0n,
              coinsReceived: 0n,
              coinsSent: 0n,
            })
            .onConflictDoNothing();

          if (updated.emailVerified && !updated.signupBonusAwarded && updated.role === 'USER') {
            await tx.execute(sql`SELECT id FROM wallets WHERE user_id = ${updated.id} FOR UPDATE`);
            const [w] = await tx.select().from(wallets).where(eq(wallets.userId, updated.id));
            if (w) {
              const newAvail = w.availableBalance + USER_SIGNUP_COINS;
              await tx
                .update(wallets)
                .set({
                  availableBalance: newAvail,
                  totalEarned: w.totalEarned + USER_SIGNUP_COINS,
                  updatedAt: new Date(),
                })
                .where(eq(wallets.userId, updated.id));

              await tx
                .update(users)
                .set({ signupBonusAwarded: true })
                .where(eq(users.id, updated.id));

              await tx.insert(transactions).values({
                userId: updated.id,
                type: 'SIGNUP_BONUS',
                amount: USER_SIGNUP_COINS,
                taxAmount: 0n,
                balanceAfter: newAvail,
                description: "Welcome to CoinPoll! You've received 500,000 coins.",
              });

              welcomeBonusJustAwarded = true;
            }
          }
          return updated;
        });
      }

      let [wallet] = await db.select().from(wallets).where(eq(wallets.userId, user.id));
      if (!wallet) {
        [wallet] = await db
          .insert(wallets)
          .values({
            userId: user.id,
            availableBalance: 0n,
            lockedBalance: 0n,
            totalEarned: 0n,
            totalSpent: 0n,
            coinsReceived: 0n,
            coinsSent: 0n,
          })
          .onConflictDoNothing()
          .returning();
        if (!wallet) {
          [wallet] = await db.select().from(wallets).where(eq(wallets.userId, user.id));
        }
      }

      const token = signSessionToken({
        userId: user.id,
        role: user.role,
        exp: Date.now() + 30 * 24 * 60 * 60 * 1000,
      });
      setRememberCookie(req, res, token);
      addTokenToVaultCookie(req, res, user.id, token);
      return res.json({
        token,
        user: serializeOwnUser(user, wallet),
        welcomeBonusJustAwarded,
      });
    }

    // First-time Google signup: require nickname, >= 13 DOB, ToS, and CAPTCHA
    if (acceptedTerms !== true || confirmedAge13Plus !== true) {
      return res.status(200).json({
        needsOnboarding: true,
        email: cleanEmail,
      });
    }

    if (!verifyCaptchaChallenge(captchaToken, captchaAnswer)) {
      return res.status(400).json({
        error: 'Incorrect or expired CAPTCHA code. Please complete the security check.',
        code: 'CAPTCHA_FAILED',
      });
    }

    if (typeof username !== 'string' || typeof dateOfBirth !== 'string') {
      return res.status(400).json({ error: 'Nickname and date of birth are required.' });
    }

    const cleanUsername = normalizeUsername(username);
    const usernameError = validateUsername(cleanUsername);
    if (usernameError) {
      return res.status(400).json({ error: usernameError });
    }
    if (cleanUsername.toLowerCase() === 'owner') {
      return res.status(403).json({ error: 'This username is reserved.' });
    }

    const ageCheck = isAtLeast13(dateOfBirth);
    if (!ageCheck.valid) {
      return res.status(400).json({ error: ageCheck.reason });
    }

    const existingNick = await db
      .select({ id: users.id })
      .from(users)
      .where(sql`LOWER(${users.username}) = ${cleanUsername.toLowerCase()}`);
    if (existingNick.length > 0) {
      return res.status(409).json({ error: 'This username is already taken.' });
    }

    const verifiedByGoogle = Boolean(decoded.email_verified);
    const { user, wallet, promoApplied } = await db.transaction(async (tx) => {
      const [created] = await tx
        .insert(users)
        .values({
          uid: decoded.uid,
          username: cleanUsername,
          email: cleanEmail,
          passwordHash: null,
          dateOfBirth,
          role: 'USER',
          status: 'ACTIVE',
          emailVerified: true,
          tosAcceptedAt: new Date(),
          ageConfirmed13Plus: true,
          signupBonusAwarded: true,
        })
        .returning();

      let [createdWallet] = await tx
        .insert(wallets)
        .values({
          userId: created.id,
          availableBalance: USER_SIGNUP_COINS,
          lockedBalance: 0n,
          totalEarned: USER_SIGNUP_COINS,
        })
        .returning();

      await tx.insert(transactions).values({
        userId: created.id,
        type: 'SIGNUP_BONUS',
        amount: USER_SIGNUP_COINS,
        taxAmount: 0n,
        balanceAfter: USER_SIGNUP_COINS,
        description: "Welcome to CoinPoll! You've received 500,000 coins.",
      });

      const promoResult = await applyOptionalSignupPromoCode(
        tx,
        created.id,
        USER_SIGNUP_COINS,
        promoCode,
      );
      if (promoResult.promoApplied) {
        const [refetchedWallet] = await tx
          .select()
          .from(wallets)
          .where(eq(wallets.userId, created.id));
        if (refetchedWallet) createdWallet = refetchedWallet;
      }

      await tx.insert(notifications).values({
        userId: created.id,
        type: verifiedByGoogle ? 'VERIFIED' : 'ACCOUNT',
        title: verifiedByGoogle ? 'Account verified' : 'Welcome to CoinPoll!',
        body: "Welcome to CoinPoll! You've received 500,000 coins.",
      });

      return { user: created, wallet: createdWallet, promoApplied: promoResult.promoApplied };
    });

    const token = signSessionToken({
      userId: user.id,
      role: user.role,
      exp: Date.now() + 30 * 24 * 60 * 60 * 1000,
    });
    setRememberCookie(req, res, token);
    addTokenToVaultCookie(req, res, user.id, token);

    return res.status(201).json({
      token,
      user: serializeOwnUser(user, wallet),
      welcomeBonusJustAwarded: true,
      promoApplied: promoApplied
        ? { code: promoApplied.code, rewardCoins: promoApplied.rewardCoins.toString() }
        : undefined,
    });
  } catch (error) {
    if (error instanceof SignupPromoError) {
      return res.status(error.status).json({ error: error.message });
    }
    console.error('Firebase auth error:', error);
    return res.status(500).json({ error: 'Unable to complete Google sign-in right now.' });
  }
});

router.post('/auth/logout', (req: AuthRequest, res) => {
  if (!verifyMutationCsrf(req)) {
    return res.status(403).json({ error: 'Forbidden: Invalid request origin.' });
  }
  clearRememberCookie(req, res);
  if (req.body?.logoutAll === true) {
    writeVaultCookie(req, res, []);
  } else if (req.currentUser) {
    removeUserFromVaultCookie(req, res, req.currentUser.id);
  }
  return res.json({ ok: true });
});

router.get('/auth/me', requireAuth, async (req: AuthRequest, res) => {
  try {
    let user = req.currentUser!;
    if (!user.signupBonusAwarded && user.role === 'USER') {
      const granted = await grantSignupBonusIfEligible(user.id);
      if (granted) {
        const [refetched] = await db.select().from(users).where(eq(users.id, user.id));
        if (refetched) user = refetched;
      }
    }
    const [wallet] = await db.select().from(wallets).where(eq(wallets.userId, user.id));
    let previewVerificationUrl: string | undefined;
    if (!user.emailVerified && !isSmtpConfigured() && user.emailVerificationToken) {
      const baseUrl = (process.env.APP_URL || getRequestOrigin(req) || 'http://localhost:3000').replace(
        /\/$/,
        '',
      );
      previewVerificationUrl = `${baseUrl}/?verifyToken=${encodeURIComponent(user.emailVerificationToken)}`;
    }
    const freshToken =
      req.authMethod === 'cookie'
        ? signSessionToken({
            userId: user.id,
            role: user.role,
            exp: Date.now() + 7 * 24 * 60 * 60 * 1000,
          })
        : undefined;
    return res.json({
      user: serializeOwnUser(user, wallet),
      token: freshToken,
      previewVerificationUrl,
    });
  } catch (error) {
    console.error('Get me error:', error);
    return res.status(500).json({ error: 'Failed to load profile.' });
  }
});

// List signed-in accounts stored in the HttpOnly signed vault cookie
router.get('/auth/saved-accounts', requireAuth, async (req: AuthRequest, res) => {
  try {
    const current = req.currentUser!;
    const vaultEntries = getVaultTokensFromReq(req);
    const ids = Array.from(new Set([current.id, ...vaultEntries.map((e) => e.userId)]));

    const [userRows, walletRows] = await Promise.all([
      db.select().from(users).where(inArray(users.id, ids)),
      db.select().from(wallets).where(inArray(wallets.userId, ids)),
    ]);

    const walletMap = new Map(walletRows.map((w) => [w.userId, w]));
    const accounts = userRows
      .filter((u) => u.status === 'ACTIVE')
      .map((u) => ({
        id: u.id,
        username: u.username,
        role: u.role,
        emailVerified: u.emailVerified,
        avatarUrl: u.avatarUrl,
        bio: u.bio,
        availableBalance: (walletMap.get(u.id)?.availableBalance ?? 0n).toString(),
        isCurrent: u.id === current.id,
      }));

    return res.json({ accounts });
  } catch (error) {
    console.error('Saved accounts error:', error);
    return res.status(500).json({ error: 'Unable to load saved accounts.' });
  }
});

// Switch active account using the HttpOnly signed vault cookie
router.post('/auth/switch-account', requireAuth, async (req: AuthRequest, res) => {
  try {
    if (!verifyMutationCsrf(req)) {
      return res.status(403).json({ error: 'Forbidden: Invalid request origin.' });
    }
    const targetUserId = Number(req.body?.targetUserId);
    if (!Number.isInteger(targetUserId) || targetUserId <= 0) {
      return res.status(400).json({ error: 'Invalid target account ID.' });
    }

    const vaultEntries = getVaultTokensFromReq(req);
    const match = vaultEntries.find((e) => e.userId === targetUserId);
    if (!match) {
      return res.status(403).json({
        error: 'Session for that account has expired. Please sign in to it again.',
        code: 'VAULT_EXPIRED',
      });
    }

    const [target] = await db.select().from(users).where(eq(users.id, targetUserId));
    if (!target || target.status !== 'ACTIVE') {
      removeUserFromVaultCookie(req, res, targetUserId);
      return res.status(403).json({ error: 'Selected account is not active.' });
    }

    const [wallet] = await db.select().from(wallets).where(eq(wallets.userId, target.id));
    const freshToken = signSessionToken({
      userId: target.id,
      role: target.role,
      exp: Date.now() + 7 * 24 * 60 * 60 * 1000,
    });
    setRememberCookie(req, res, freshToken);
    addTokenToVaultCookie(req, res, target.id, freshToken);

    return res.json({
      token: freshToken,
      user: serializeOwnUser(target, wallet),
    });
  } catch (error) {
    console.error('Switch account error:', error);
    return res.status(500).json({ error: 'Unable to switch accounts.' });
  }
});

router.post('/auth/remove-saved-account', requireAuth, (req: AuthRequest, res) => {
  if (!verifyMutationCsrf(req)) {
    return res.status(403).json({ error: 'Forbidden: Invalid request origin.' });
  }
  const targetUserId = Number(req.body?.targetUserId);
  if (!Number.isInteger(targetUserId) || targetUserId <= 0) {
    return res.status(400).json({ error: 'Invalid account ID.' });
  }
  removeUserFromVaultCookie(req, res, targetUserId);
  if (req.currentUser?.id === targetUserId) {
    clearRememberCookie(req, res);
  }
  return res.json({ ok: true });
});

// Verify email token and award 500 starting coins once
router.post('/auth/verify-email', rateLimit('verify_email', 15, 60_000), async (req, res) => {
  try {
    const { token } = req.body ?? {};
    if (typeof token !== 'string' || !token.trim()) {
      return res.status(400).json({ error: 'Verification token is required.' });
    }

    const result = await db.transaction(async (tx) => {
      const [user] = await tx
        .select()
        .from(users)
        .where(eq(users.emailVerificationToken, token.trim()));

      if (!user) {
        return { error: 'Invalid or already used verification link.', status: 400 as const };
      }
      if (user.emailVerificationExpiresAt && user.emailVerificationExpiresAt < new Date()) {
        return { error: 'Verification link has expired. Please request a new one.', status: 400 as const };
      }

      let awarded500 = false;
      const shouldAward500 = user.role === 'USER' && !user.signupBonusAwarded;

      const [updatedUser] = await tx
        .update(users)
        .set({
          emailVerified: true,
          emailVerificationToken: null,
          emailVerificationExpiresAt: null,
          signupBonusAwarded: user.signupBonusAwarded || shouldAward500,
        })
        .where(eq(users.id, user.id))
        .returning();

      await tx.execute(sql`SELECT id FROM wallets WHERE user_id = ${user.id} FOR UPDATE`);
      let [wallet] = await tx.select().from(wallets).where(eq(wallets.userId, user.id));

      if (shouldAward500 && wallet) {
        const newAvail = wallet.availableBalance + USER_SIGNUP_COINS;
        const [updatedWallet] = await tx
          .update(wallets)
          .set({
            availableBalance: newAvail,
            totalEarned: wallet.totalEarned + USER_SIGNUP_COINS,
            updatedAt: new Date(),
          })
          .where(eq(wallets.userId, user.id))
          .returning();
        wallet = updatedWallet;
        awarded500 = true;

        await tx.insert(transactions).values({
          userId: user.id,
          type: 'SIGNUP_BONUS',
          amount: USER_SIGNUP_COINS,
          taxAmount: 0n,
          balanceAfter: newAvail,
          description: "Welcome to CoinPoll! You've received 500,000 coins.",
        });
      }

      await tx.insert(notifications).values({
        userId: user.id,
        type: 'VERIFIED',
        title: 'Email verification complete',
        body: awarded500
          ? "Welcome to CoinPoll! You've received 500,000 coins."
          : 'Your CoinPoll account is now verified.',
      });

      return { user: updatedUser, wallet, awarded500, status: 200 as const };
    });

    if ('error' in result) {
      return res.status(result.status).json({ error: result.error });
    }

    const sessionToken = signSessionToken({
      userId: result.user.id,
      role: result.user.role,
      exp: Date.now() + 7 * 24 * 60 * 60 * 1000,
    });
    addTokenToVaultCookie(req, res, result.user.id, sessionToken);

    return res.json({
      token: sessionToken,
      user: serializeOwnUser(result.user, result.wallet),
      awarded500: result.awarded500,
      message: result.awarded500
        ? "Welcome to CoinPoll! You've received 500,000 coins."
        : 'Email verified successfully!',
    });
  } catch (error) {
    console.error('Verify email error:', error);
    return res.status(500).json({ error: 'Email verification failed.' });
  }
});

router.post(
  '/auth/resend-verification',
  requireAuth,
  rateLimit('resend_verify', 5, 60_000),
  async (req: AuthRequest, res) => {
    try {
      const user = req.currentUser!;
      if (user.emailVerified) {
        return res.status(400).json({ error: 'Your email is already verified.' });
      }

      const token = generateToken(24);
      await db
        .update(users)
        .set({
          emailVerificationToken: token,
          emailVerificationExpiresAt: new Date(Date.now() + 24 * 3600_000),
        })
        .where(eq(users.id, user.id));

      const emailResult = await sendVerificationEmail(
        user.email,
        user.username,
        token,
        getRequestOrigin(req),
      );
      return res.json({
        sent: true,
        message: emailResult.sentViaSmtp
          ? 'Verification email sent!'
          : emailResult.smtpError
            ? 'Email delivery unavailable — click "Verify Email Now" above to verify instantly.'
            : 'Verification link generated.',
        previewVerificationUrl: emailResult.sentViaSmtp ? undefined : emailResult.verificationUrl,
      });
    } catch (error) {
      console.error('Resend verification error:', error);
      return res.status(500).json({ error: 'Unable to resend verification email.' });
    }
  },
);

router.post(
  '/auth/change-email',
  requireAuth,
  rateLimit('change_email', 5, 60_000),
  async (req: AuthRequest, res) => {
    try {
      const user = req.currentUser!;
      const { newEmail, currentPassword } = req.body ?? {};
      if (typeof newEmail !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(newEmail.trim())) {
        return res.status(400).json({ error: 'Please provide a valid email address.' });
      }
      const cleanEmail = newEmail.trim().toLowerCase();

      if (user.passwordHash) {
        if (typeof currentPassword !== 'string' || !(await verifyPassword(currentPassword, user.passwordHash))) {
          return res.status(401).json({ error: 'Current password is incorrect.' });
        }
      }

      const existing = await db
        .select({ id: users.id })
        .from(users)
        .where(sql`LOWER(${users.email}) = ${cleanEmail}`);
      if (existing.length > 0 && existing[0].id !== user.id) {
        return res.status(409).json({ error: 'This email address is already in use.' });
      }

      const token = generateToken(24);
      const [updated] = await db
        .update(users)
        .set({
          email: cleanEmail,
          emailVerified: false,
          emailVerificationToken: token,
          emailVerificationExpiresAt: new Date(Date.now() + 24 * 3600_000),
        })
        .where(eq(users.id, user.id))
        .returning();

      const emailResult = await sendVerificationEmail(cleanEmail, updated.username, token);
      const [wallet] = await db.select().from(wallets).where(eq(wallets.userId, updated.id));

      return res.json({
        user: serializeOwnUser(updated, wallet),
        message: 'Email updated. Please verify your new email address.',
        previewVerificationUrl: emailResult.sentViaSmtp ? undefined : emailResult.verificationUrl,
      });
    } catch (error) {
      console.error('Change email error:', error);
      return res.status(500).json({ error: 'Unable to update email address.' });
    }
  },
);

router.post('/auth/forgot-password', rateLimit('forgot_pw', 5, 60_000), async (req, res) => {
  try {
    const { email } = req.body ?? {};
    if (typeof email !== 'string' || !email.trim()) {
      return res.status(400).json({ error: 'Email address is required.' });
    }
    const cleanEmail = email.trim().toLowerCase();
    const [user] = await db
      .select()
      .from(users)
      .where(sql`LOWER(${users.email}) = ${cleanEmail}`);

    if (!user) {
      return res.json({
        message: 'If an account matches that email, a password reset link has been sent.',
      });
    }

    const token = generateToken(24);
    await db
      .update(users)
      .set({
        passwordResetToken: token,
        passwordResetExpiresAt: new Date(Date.now() + 60 * 60 * 1000),
      })
      .where(eq(users.id, user.id));

    const mailRes = await sendPasswordResetEmail(user.email, user.username, token);
    return res.json({
      message: 'If an account matches that email, a password reset link has been sent.',
      previewResetUrl: mailRes.sentViaSmtp ? undefined : mailRes.resetUrl,
    });
  } catch (error) {
    console.error('Forgot password error:', error);
    return res.status(500).json({ error: 'Unable to process password reset request.' });
  }
});

router.post('/auth/reset-password', rateLimit('reset_pw', 10, 60_000), async (req, res) => {
  try {
    const { token, newPassword } = req.body ?? {};
    if (typeof token !== 'string' || !token.trim()) {
      return res.status(400).json({ error: 'Reset token is required.' });
    }
    if (typeof newPassword !== 'string' || newPassword.length < 8) {
      return res.status(400).json({ error: 'New password must be at least 8 characters.' });
    }

    const [user] = await db
      .select()
      .from(users)
      .where(eq(users.passwordResetToken, token.trim()));

    if (!user || !user.passwordResetExpiresAt || user.passwordResetExpiresAt < new Date()) {
      return res.status(400).json({ error: 'Invalid or expired password reset link.' });
    }

    const passwordHash = await hashPassword(newPassword);
    await db
      .update(users)
      .set({
        passwordHash,
        passwordResetToken: null,
        passwordResetExpiresAt: null,
        mustChangePassword: false,
      })
      .where(eq(users.id, user.id));

    return res.json({ message: 'Password reset successful. You can now sign in.' });
  } catch (error) {
    console.error('Reset password error:', error);
    return res.status(500).json({ error: 'Unable to reset password.' });
  }
});

router.post('/auth/change-password', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = req.currentUser!;
    const { currentPassword, newPassword } = req.body ?? {};

    if (typeof newPassword !== 'string' || newPassword.length < 8) {
      return res.status(400).json({ error: 'New password must be at least 8 characters.' });
    }
    if (user.role === 'OWNER' && newPassword.length < 10) {
      return res.status(400).json({ error: 'Owner password must be at least 10 characters.' });
    }

    if (user.passwordHash) {
      if (typeof currentPassword !== 'string' || !(await verifyPassword(currentPassword, user.passwordHash))) {
        return res.status(401).json({ error: 'Current password is incorrect.' });
      }
    }

    const passwordHash = await hashPassword(newPassword);
    const [updated] = await db
      .update(users)
      .set({
        passwordHash,
        mustChangePassword: false,
      })
      .where(eq(users.id, user.id))
      .returning();

    const [wallet] = await db.select().from(wallets).where(eq(wallets.userId, user.id));
    return res.json({
      user: serializeOwnUser(updated, wallet),
      message: 'Password updated successfully.',
    });
  } catch (error) {
    console.error('Change password error:', error);
    return res.status(500).json({ error: 'Unable to update password.' });
  }
});

router.post(
  '/auth/link-google',
  requireAuth,
  rateLimit('link_google', 15, 60_000),
  async (req: AuthRequest, res) => {
    try {
      const user = req.currentUser!;
      const { idToken } = req.body ?? {};
      if (typeof idToken !== 'string' || !idToken.trim()) {
        return res.status(400).json({ error: 'Missing Google authentication token.' });
      }

      let decoded;
      try {
        decoded = await adminAuth.verifyIdToken(idToken);
      } catch {
        return res.status(401).json({ error: 'Invalid or expired Google session. Please try again.' });
      }

      if (!decoded.uid) {
        return res.status(400).json({ error: 'Google account token is missing a user ID.' });
      }

      const conflicting = await db
        .select({ id: users.id })
        .from(users)
        .where(and(eq(users.uid, decoded.uid), ne(users.id, user.id)));

      if (conflicting.length > 0) {
        return res.status(409).json({
          error: 'This Google account is already linked to another CoinPoll account.',
        });
      }

      const googleEmail = typeof decoded.email === 'string' ? decoded.email.toLowerCase() : '';
      const canVerifyEmailViaGoogle =
        !user.emailVerified &&
        Boolean(decoded.email_verified) &&
        googleEmail === user.email.toLowerCase();

      let welcomeBonusJustAwarded = false;
      const updatedUser = await db.transaction(async (tx) => {
        const [updated] = await tx
          .update(users)
          .set({
            uid: decoded.uid,
            emailVerified: user.emailVerified || canVerifyEmailViaGoogle,
          })
          .where(eq(users.id, user.id))
          .returning();

        if (updated.emailVerified && !updated.signupBonusAwarded && updated.role === 'USER') {
          await tx.execute(sql`SELECT id FROM wallets WHERE user_id = ${updated.id} FOR UPDATE`);
          const [w] = await tx.select().from(wallets).where(eq(wallets.userId, updated.id));
          if (w) {
            const newAvail = w.availableBalance + USER_SIGNUP_COINS;
            await tx
              .update(wallets)
              .set({
                availableBalance: newAvail,
                totalEarned: w.totalEarned + USER_SIGNUP_COINS,
              })
              .where(eq(wallets.userId, updated.id));

            await tx
              .update(users)
              .set({ signupBonusAwarded: true })
              .where(eq(users.id, updated.id));

            await tx.insert(transactions).values({
              userId: updated.id,
              type: 'SIGNUP_BONUS',
              amount: USER_SIGNUP_COINS,
              taxAmount: 0n,
              balanceAfter: newAvail,
              description: "Welcome to CoinPoll! You've received 500,000 coins.",
            });

            await tx.insert(notifications).values({
              userId: updated.id,
              type: 'VERIFIED',
              title: 'Account verified',
              body: "Welcome to CoinPoll! You've received 500,000 coins.",
            });

            welcomeBonusJustAwarded = true;
          }
        }

        return updated;
      });

      const [wallet] = await db.select().from(wallets).where(eq(wallets.userId, updatedUser.id));
      return res.json({
        user: serializeOwnUser(updatedUser, wallet),
        welcomeBonusJustAwarded,
        message: 'Google account linked successfully.',
      });
    } catch (error) {
      console.error('Link Google error:', error);
      return res.status(500).json({ error: 'Unable to link Google account right now.' });
    }
  },
);

router.post(
  '/auth/unlink-google',
  requireAuth,
  rateLimit('unlink_google', 15, 60_000),
  async (req: AuthRequest, res) => {
    try {
      const user = req.currentUser!;
      if (!user.uid) {
        return res.status(400).json({ error: 'No Google account is currently linked.' });
      }
      if (!user.passwordHash) {
        return res.status(400).json({
          error:
            'Please set a password in Security & Email before unlinking your Google account so you do not lose access.',
        });
      }

      const [updated] = await db
        .update(users)
        .set({ uid: null })
        .where(eq(users.id, user.id))
        .returning();

      const [wallet] = await db.select().from(wallets).where(eq(wallets.userId, updated.id));
      return res.json({
        user: serializeOwnUser(updated, wallet),
        message: 'Google account unlinked.',
      });
    } catch (error) {
      console.error('Unlink Google error:', error);
      return res.status(500).json({ error: 'Unable to unlink Google account right now.' });
    }
  },
);

router.post(
  '/auth/redeem-code',
  requireAuth,
  rateLimit('redeem_code', 15, 60_000),
  async (req: AuthRequest, res) => {
    try {
      const user = req.currentUser!;
      const { code } = req.body ?? {};
      if (typeof code !== 'string' || !code.trim()) {
        return res.status(400).json({ error: 'Please enter a code.' });
      }

      const cleanCode = code.trim().toUpperCase();

      const result = await db.transaction(async (tx) => {
        await tx.execute(sql`SELECT id FROM promo_codes WHERE code = ${cleanCode} FOR UPDATE`);
        const [promo] = await tx
          .select()
          .from(promoCodes)
          .where(eq(promoCodes.code, cleanCode));

        if (!promo) {
          return { error: 'Invalid promo code.', status: 404 as const };
        }
        if (!promo.isActive) {
          return { error: 'This code is currently disabled.', status: 400 as const };
        }
        if (promo.expiresAt && promo.expiresAt <= new Date()) {
          return { error: 'This code has expired.', status: 400 as const };
        }
        if (promo.usedCount >= promo.maxUses) {
          return { error: 'This code has reached its maximum number of redemptions.', status: 400 as const };
        }

        const already = await tx
          .select({ id: promoRedemptions.id })
          .from(promoRedemptions)
          .where(and(eq(promoRedemptions.codeId, promo.id), eq(promoRedemptions.userId, user.id)));
        if (already.length > 0) {
          return { error: 'You have already redeemed this code.', status: 409 as const };
        }

        await tx.execute(sql`SELECT id FROM wallets WHERE user_id = ${user.id} FOR UPDATE`);
        const [w] = await tx.select().from(wallets).where(eq(wallets.userId, user.id));
        if (!w) {
          return { error: 'Wallet not found.', status: 404 as const };
        }

        const newAvail = w.availableBalance + promo.rewardCoins;
        const [updatedWallet] = await tx
          .update(wallets)
          .set({
            availableBalance: newAvail,
            totalEarned: w.totalEarned + promo.rewardCoins,
            updatedAt: new Date(),
          })
          .where(eq(wallets.userId, user.id))
          .returning();

        await tx
          .update(promoCodes)
          .set({ usedCount: promo.usedCount + 1 })
          .where(eq(promoCodes.id, promo.id));

        await tx.insert(promoRedemptions).values({
          codeId: promo.id,
          userId: user.id,
          rewardCoins: promo.rewardCoins,
        });

        await tx.insert(transactions).values({
          userId: user.id,
          type: 'PROMO_CODE',
          amount: promo.rewardCoins,
          taxAmount: 0n,
          balanceAfter: newAvail,
          description: `Redeemed promo code ${promo.code}`,
        });

        await tx.insert(notifications).values({
          userId: user.id,
          type: 'COINS',
          title: `Code ${promo.code} redeemed!`,
          body: `You received ${promo.rewardCoins.toLocaleString('en-US')} coins from code ${promo.code}.`,
        });

        return {
          status: 200 as const,
          wallet: updatedWallet,
          rewardCoins: promo.rewardCoins.toString(),
          code: promo.code,
        };
      });

      if ('error' in result) {
        return res.status(result.status).json({ error: result.error });
      }

      return res.json({
        message: `Code ${result.code} applied! +${BigInt(result.rewardCoins).toLocaleString('en-US')} coins added to your balance.`,
        rewardCoins: result.rewardCoins,
        user: serializeOwnUser(user, result.wallet),
      });
    } catch (error) {
      console.error('Redeem code error:', error);
      return res.status(500).json({ error: 'Unable to redeem code right now.' });
    }
  },
);

export default router;
