import { Router } from 'express';
import { and, desc, eq, inArray, ne, or, sql } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  adminLogs,
  notifications,
  platformSettings,
  polls,
  promoCodes,
  reports,
  transactions,
  userAchievements,
  users,
  votes,
  wallets,
} from '../../db/schema.ts';
import { SUB_OWNER_INITIAL_COINS } from '../bootstrap.ts';
import { filterContent, generateToken, hashPassword, parsePositiveBigInt, validateSafeUrl } from '../crypto.ts';
import { sendVerificationEmail } from '../mailer.ts';
import { type AuthRequest, requireOwner } from '../middleware.ts';
import { serializePublicUser, serializeTransaction } from '../serializers.ts';

const router = Router();

// Strictly protect every route under /api/admin with verified OWNER check
router.use('/admin', requireOwner);

router.get('/admin/overview', async (_req: AuthRequest, res) => {
  try {
    const [userStatsRows, pollStatsRows, allTx, openReports, logs, settings, transferStatsRows] =
      await Promise.all([
        db.execute(sql`
          SELECT
            COUNT(*)::int AS total_users,
            COUNT(*) FILTER (WHERE u.email_verified = true)::int AS verified_users,
            COUNT(*) FILTER (WHERE u.role = 'SUB_OWNER')::int AS sub_total,
            COUNT(*) FILTER (WHERE u.role = 'SUB_OWNER' AND u.status = 'ACTIVE')::int AS sub_active,
            COALESCE(SUM(COALESCE(w.available_balance, 0) + COALESCE(w.locked_balance, 0)), 0)::text AS total_circulation,
            COALESCE(SUM(CASE WHEN u.role = 'OWNER' THEN COALESCE(w.available_balance, 0) + COALESCE(w.locked_balance, 0) ELSE 0 END), 0)::text AS owner_balance,
            COALESCE(SUM(CASE WHEN u.role = 'SUB_OWNER' THEN COALESCE(w.available_balance, 0) + COALESCE(w.locked_balance, 0) ELSE 0 END), 0)::text AS sub_owner_balances,
            COALESCE(SUM(CASE WHEN u.role NOT IN ('OWNER', 'SUB_OWNER') THEN COALESCE(w.available_balance, 0) + COALESCE(w.locked_balance, 0) ELSE 0 END), 0)::text AS normal_circulation
          FROM users u
          LEFT JOIN wallets w ON w.user_id = u.id
        `),
        db.execute(sql`
          SELECT
            COUNT(*)::int AS total_polls,
            COUNT(*) FILTER (WHERE status = 'OPEN')::int AS active_polls
          FROM polls
          WHERE status <> 'REMOVED'
        `),
        db.select().from(transactions).orderBy(desc(transactions.createdAt)).limit(50),
        db.select().from(reports).orderBy(desc(reports.createdAt)).limit(50),
        db.select().from(adminLogs).orderBy(desc(adminLogs.createdAt)).limit(50),
        db.select().from(platformSettings),
        db
          .select({
            totalTransferred: sql<string>`COALESCE(SUM(CASE WHEN ${transactions.type} = 'COINS_SENT' THEN ABS(${transactions.amount}) + ${transactions.taxAmount} ELSE 0 END), 0)::text`,
            totalTaxCollected: sql<string>`COALESCE(SUM(CASE WHEN ${transactions.type} = 'TRANSFER_TAX' THEN ABS(${transactions.amount}) ELSE 0 END), 0)::text`,
          })
          .from(transactions),
      ]);

    const referencedIds = Array.from(
      new Set(
        [
          ...allTx.flatMap((t) => [t.userId, t.counterpartyId, t.performedByUserId]),
          ...openReports.map((r) => r.reporterId),
          ...logs.map((l) => l.actorId),
        ].filter((id): id is number => typeof id === 'number' && id > 0),
      ),
    );
    const refUsers =
      referencedIds.length > 0
        ? await db
            .select({ id: users.id, username: users.username })
            .from(users)
            .where(inArray(users.id, referencedIds))
        : [];
    const userMap = new Map(refUsers.map((u) => [u.id, u]));

    const uStats = (userStatsRows.rows[0] ?? {}) as Record<string, any>;
    const pStats = (pollStatsRows.rows[0] ?? {}) as Record<string, any>;
    const transferStats = transferStatsRows[0];
    const subTotal = Number(uStats.sub_total ?? 0);
    const subActive = Number(uStats.sub_active ?? 0);

    return res.json({
      stats: {
        totalUsers: Number(uStats.total_users ?? 0),
        verifiedUsers: Number(uStats.verified_users ?? 0),
        totalPolls: Number(pStats.total_polls ?? 0),
        activePolls: Number(pStats.active_polls ?? 0),
        totalCoinsInCirculation: String(uStats.total_circulation ?? '0'),
        ownerBalance: String(uStats.owner_balance ?? '0'),
        subOwnerBalances: String(uStats.sub_owner_balances ?? '0'),
        normalUserCirculation: String(uStats.normal_circulation ?? '0'),
        totalCoinsTransferred: transferStats?.totalTransferred || '0',
        totalTaxCollected: transferStats?.totalTaxCollected || '0',
        subAccountsTotal: subTotal,
        subAccountsActive: subActive,
        subAccountsSuspended: subTotal - subActive,
      },
      recentTransactions: allTx.map((t) => ({
        ...serializeTransaction(
          t,
          t.counterpartyId ? userMap.get(t.counterpartyId)?.username : null,
          t.performedByUserId ? userMap.get(t.performedByUserId)?.username : null,
        ),
        username: userMap.get(t.userId)?.username || 'unknown',
      })),
      reports: openReports.map((r) => ({
        id: r.id,
        targetType: r.targetType,
        targetId: r.targetId,
        reason: r.reason,
        details: r.details,
        status: r.status,
        reporterUsername: userMap.get(r.reporterId)?.username || 'unknown',
        createdAt: r.createdAt.toISOString(),
      })),
      adminLogs: logs.map((l) => ({
        id: l.id,
        actorUsername: l.actorId ? userMap.get(l.actorId)?.username || 'owner' : 'system',
        action: l.action,
        targetType: l.targetType,
        targetId: l.targetId,
        details: l.details,
        createdAt: l.createdAt.toISOString(),
      })),
      settings: Object.fromEntries(settings.map((s) => [s.key, s.value])),
    });
  } catch (error) {
    console.error('Admin overview error:', error);
    return res.status(500).json({ error: 'Unable to load Owner dashboard.' });
  }
});

router.get('/admin/users', async (_req: AuthRequest, res) => {
  try {
    const [humanUsers, sampleBots] = await Promise.all([
      db.select().from(users).where(eq(users.isBot, false)).orderBy(desc(users.createdAt)),
      db.select().from(users).where(eq(users.isBot, true)).orderBy(users.id).limit(150),
    ]);
    const selectedUsers = [...humanUsers, ...sampleBots];
    const userIds = selectedUsers.map((u) => u.id);
    const selectedWallets =
      userIds.length > 0 ? await db.select().from(wallets).where(inArray(wallets.userId, userIds)) : [];
    const walletMap = new Map(selectedWallets.map((w) => [w.userId, w]));

    return res.json({
      users: selectedUsers.map((u) => {
        const w = walletMap.get(u.id);
        return {
          id: u.id,
          username: u.username,
          email: u.email,
          role: u.role,
          status: u.status,
          emailVerified: u.emailVerified,
          availableBalance: (w?.availableBalance ?? 0n).toString(),
          lockedBalance: (w?.lockedBalance ?? 0n).toString(),
          createdAt: u.createdAt.toISOString(),
        };
      }),
    });
  } catch (error) {
    console.error('Admin users error:', error);
    return res.status(500).json({ error: 'Unable to load users.' });
  }
});

router.post('/admin/users/:id/status', async (req: AuthRequest, res) => {
  try {
    const owner = req.currentUser!;
    const targetId = Number(req.params.id);
    const { status } = req.body ?? {};

    if (!Number.isInteger(targetId) || targetId <= 0) {
      return res.status(400).json({ error: 'Invalid user ID.' });
    }
    if (!['ACTIVE', 'SUSPENDED', 'BANNED'].includes(status)) {
      return res.status(400).json({ error: 'Invalid status.' });
    }

    const [target] = await db.select().from(users).where(eq(users.id, targetId));
    if (!target) return res.status(404).json({ error: 'User not found.' });
    if (target.role === 'OWNER') {
      return res.status(403).json({ error: 'Cannot change Main Owner account status.' });
    }

    await db.transaction(async (tx) => {
      await tx.update(users).set({ status }).where(eq(users.id, targetId));
      await tx.insert(adminLogs).values({
        actorId: owner.id,
        action: `USER_STATUS_${status}`,
        targetType: 'USER',
        targetId,
        details: `Set ${target.username} (${target.role}) status to ${status}.`,
      });
    });

    return res.json({ ok: true, status });
  } catch (error) {
    console.error('Admin user status error:', error);
    return res.status(500).json({ error: 'Unable to update user status.' });
  }
});

router.post('/admin/users/:id/role', async (req: AuthRequest, res) => {
  try {
    const owner = req.currentUser!;
    const targetId = Number(req.params.id);
    const { role } = req.body ?? {};

    if (!Number.isInteger(targetId) || targetId <= 0) {
      return res.status(400).json({ error: 'Invalid user ID.' });
    }
    if (!['USER', 'SUB_OWNER'].includes(role)) {
      return res.status(400).json({ error: 'Role must be USER or SUB_OWNER.' });
    }

    const [target] = await db.select().from(users).where(eq(users.id, targetId));
    if (!target) return res.status(404).json({ error: 'User not found.' });
    if (target.role === 'OWNER') {
      return res.status(403).json({ error: 'Cannot modify the Main Owner role.' });
    }

    if (target.role === role) {
      return res.json({ ok: true, role, message: `${target.username} already has role ${role}.` });
    }

    await db.transaction(async (tx) => {
      await tx.update(users).set({ role }).where(eq(users.id, targetId));

      await tx.insert(notifications).values({
        userId: targetId,
        type: 'ACCOUNT',
        title: role === 'SUB_OWNER' ? 'Admin status granted' : 'Admin status removed',
        body:
          role === 'SUB_OWNER'
            ? `Owner ${owner.username} granted you Admin (SUB_OWNER) status on CoinPoll.`
            : `Owner ${owner.username} updated your account role back to standard USER.`,
      });

      await tx.insert(adminLogs).values({
        actorId: owner.id,
        action: role === 'SUB_OWNER' ? 'USER_PROMOTED_ADMIN' : 'USER_DEMOTED_ADMIN',
        targetType: 'USER',
        targetId,
        details: `Changed ${target.username} role from ${target.role} to ${role}.`,
      });
    });

    return res.json({
      ok: true,
      role,
      message:
        role === 'SUB_OWNER'
          ? `${target.username} has been promoted to Admin (SUB_OWNER).`
          : `${target.username} is no longer an Admin (set to USER).`,
    });
  } catch (error) {
    console.error('Admin user role error:', error);
    return res.status(500).json({ error: 'Unable to update user role.' });
  }
});

// Remove inappropriate poll and refund any pending stakes atomically
router.delete('/admin/polls/:id', async (req: AuthRequest, res) => {
  try {
    const owner = req.currentUser!;
    const pollId = Number(req.params.id);
    if (!Number.isInteger(pollId) || pollId <= 0) {
      return res.status(400).json({ error: 'Invalid poll ID.' });
    }

    await db.transaction(async (tx) => {
      const [poll] = await tx.select().from(polls).where(eq(polls.id, pollId));
      if (!poll) throw new Error('POLL_NOT_FOUND');

      if (poll.status === 'OPEN') {
        const pendingVotes = await tx.select().from(votes).where(eq(votes.pollId, pollId));
        for (const v of pendingVotes) {
          await tx.execute(sql`SELECT id FROM wallets WHERE user_id = ${v.userId} FOR UPDATE`);
          const [w] = await tx.select().from(wallets).where(eq(wallets.userId, v.userId));
          if (w) {
            const newAvail = w.availableBalance + v.stakeAmount;
            const newLocked =
              w.lockedBalance >= v.stakeAmount ? w.lockedBalance - v.stakeAmount : 0n;
            await tx
              .update(wallets)
              .set({ availableBalance: newAvail, lockedBalance: newLocked })
              .where(eq(wallets.userId, v.userId));

            await tx.insert(transactions).values({
              userId: v.userId,
              pollId,
              type: 'POLL_REFUND',
              amount: v.stakeAmount,
              taxAmount: 0n,
              balanceAfter: newAvail,
              description: `Refund after moderation removal of poll: ${poll.question}`,
              performedByUserId: owner.id,
            });
          }
          await tx
            .update(votes)
            .set({ payoutAmount: v.stakeAmount, outcome: 'REFUNDED' })
            .where(eq(votes.id, v.id));
        }
      }

      await tx.update(polls).set({ status: 'REMOVED' }).where(eq(polls.id, pollId));
      await tx.insert(adminLogs).values({
        actorId: owner.id,
        action: 'POLL_REMOVED',
        targetType: 'POLL',
        targetId: pollId,
        details: `Removed poll "${poll.question}" and refunded pending stakes.`,
      });
    });

    return res.json({ deleted: true });
  } catch (error: any) {
    if (error?.message === 'POLL_NOT_FOUND') {
      return res.status(404).json({ error: 'Poll not found.' });
    }
    console.error('Remove poll error:', error);
    return res.status(500).json({ error: 'Unable to remove poll.' });
  }
});

router.post('/admin/reports/:id', async (req: AuthRequest, res) => {
  try {
    const owner = req.currentUser!;
    const reportId = Number(req.params.id);
    const { status } = req.body ?? {};
    if (!['REVIEWED', 'DISMISSED', 'ACTION_TAKEN'].includes(status)) {
      return res.status(400).json({ error: 'Invalid report resolution status.' });
    }

    await db.transaction(async (tx) => {
      await tx
        .update(reports)
        .set({ status, reviewedById: owner.id })
        .where(eq(reports.id, reportId));

      await tx.insert(adminLogs).values({
        actorId: owner.id,
        action: `REPORT_${status}`,
        targetType: 'REPORT',
        targetId: reportId,
        details: `Marked report #${reportId} as ${status}.`,
      });
    });

    return res.json({ ok: true });
  } catch (error) {
    console.error('Resolve report error:', error);
    return res.status(500).json({ error: 'Unable to update report.' });
  }
});

// ======================== SUB-ACCOUNTS SYSTEM ========================
router.get('/admin/sub-accounts', async (_req: AuthRequest, res) => {
  try {
    const subUsers = await db
      .select()
      .from(users)
      .where(eq(users.role, 'SUB_OWNER'))
      .orderBy(desc(users.createdAt));

    const subIds = subUsers.map((u) => u.id);
    const [subWallets, subTx, subPolls] =
      subIds.length > 0
        ? await Promise.all([
            db.select().from(wallets).where(inArray(wallets.userId, subIds)),
            db
              .select()
              .from(transactions)
              .where(inArray(transactions.userId, subIds))
              .orderBy(desc(transactions.createdAt)),
            db.select().from(polls).where(inArray(polls.creatorId, subIds)),
          ])
        : [[], [], []];

    const walletMap = new Map(subWallets.map((w) => [w.userId, w]));
    let totalAssigned = 0n;
    for (const w of subWallets) {
      totalAssigned += w.availableBalance + w.lockedBalance;
    }

    const enriched = subUsers.map((u) => {
      const w = walletMap.get(u.id);
      const txs = subTx.filter((t) => t.userId === u.id).slice(0, 10);
      const pollCount = subPolls.filter((p) => p.creatorId === u.id).length;
      return {
        id: u.id,
        username: u.username,
        email: u.email,
        role: u.role,
        status: u.status,
        emailVerified: u.emailVerified,
        mustChangePassword: u.mustChangePassword,
        availableBalance: (w?.availableBalance ?? 0n).toString(),
        lockedBalance: (w?.lockedBalance ?? 0n).toString(),
        totalBalance: ((w?.availableBalance ?? 0n) + (w?.lockedBalance ?? 0n)).toString(),
        pollCount,
        createdAt: u.createdAt.toISOString(),
        recentActivity: txs.map((t) => serializeTransaction(t)),
      };
    });

    return res.json({
      stats: {
        total: subUsers.length,
        active: subUsers.filter((u) => u.status === 'ACTIVE').length,
        suspended: subUsers.filter((u) => u.status !== 'ACTIVE').length,
        totalCoinsAssigned: totalAssigned.toString(),
      },
      subAccounts: enriched,
    });
  } catch (error) {
    console.error('List sub-accounts error:', error);
    return res.status(500).json({ error: 'Unable to load sub-accounts.' });
  }
});

// Create SUB_OWNER account — automatically awards exactly 124,000,000,000 coins ONCE
router.post('/admin/sub-accounts', async (req: AuthRequest, res) => {
  try {
    const owner = req.currentUser!;
    const { username, email, initialPassword } = req.body ?? {};

    if (typeof username !== 'string' || username.trim().length < 3 || username.trim().length > 24) {
      return res.status(400).json({ error: 'Sub-account username must be 3 to 24 characters.' });
    }
    const cleanUsername = username.trim();
    if (!/^[a-zA-Z0-9_]+$/.test(cleanUsername)) {
      return res.status(400).json({
        error: 'Username may only contain letters, numbers, and underscores.',
      });
    }
    if (cleanUsername.toLowerCase() === 'owner') {
      return res.status(403).json({ error: 'Cannot reuse the main owner username.' });
    }

    if (typeof email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      return res.status(400).json({ error: 'Please provide a valid email address.' });
    }
    const cleanEmail = email.trim().toLowerCase();

    if (typeof initialPassword !== 'string' || initialPassword.length < 8) {
      return res.status(400).json({ error: 'Initial password must be at least 8 characters.' });
    }

    const existing = await db
      .select({ id: users.id, email: users.email })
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
          ? 'Email address is already registered.'
          : 'Username is already taken.',
      });
    }

    const passwordHash = await hashPassword(initialPassword);
    const verificationToken = generateToken(24);

    const created = await db.transaction(async (tx) => {
      const [subUser] = await tx
        .insert(users)
        .values({
          username: cleanUsername,
          email: cleanEmail,
          passwordHash,
          dateOfBirth: '1995-01-01',
          role: 'SUB_OWNER',
          status: 'ACTIVE',
          emailVerified: true,
          emailVerificationToken: verificationToken,
          emailVerificationExpiresAt: new Date(Date.now() + 7 * 24 * 3600_000),
          mustChangePassword: false,
          tosAcceptedAt: new Date(),
          ageConfirmed13Plus: true,
          signupBonusAwarded: true,
          subOwnerGrantAwarded: true,
          createdByOwnerId: owner.id,
          bio: 'CoinPoll Sub-Owner Account',
        })
        .returning();

      const [wallet] = await tx
        .insert(wallets)
        .values({
          userId: subUser.id,
          availableBalance: SUB_OWNER_INITIAL_COINS,
          lockedBalance: 0n,
          totalEarned: SUB_OWNER_INITIAL_COINS,
          totalSpent: 0n,
          coinsReceived: 0n,
          coinsSent: 0n,
        })
        .returning();

      await tx.insert(transactions).values({
        userId: subUser.id,
        type: 'SUB_OWNER_GRANT',
        amount: SUB_OWNER_INITIAL_COINS,
        taxAmount: 0n,
        balanceAfter: SUB_OWNER_INITIAL_COINS,
        description: 'Automatic Sub-Account allocation (124,000,000,000 coins)',
        performedByUserId: owner.id,
      });

      await tx.insert(notifications).values({
        userId: subUser.id,
        type: 'ACCOUNT',
        title: 'Sub-Owner account provisioned',
        body: '124,000,000,000 coins have been credited to your account. All features are ready to use.',
      });

      await tx.insert(adminLogs).values({
        actorId: owner.id,
        action: 'SUB_ACCOUNT_CREATED',
        targetType: 'USER',
        targetId: subUser.id,
        details: `Created SUB_OWNER "${cleanUsername}" (${cleanEmail}) with 124,000,000,000 coins.`,
      });

      return { subUser, wallet };
    });

    const mailRes = await sendVerificationEmail(cleanEmail, cleanUsername, verificationToken);

    return res.status(201).json({
      message: 'Sub-account successfully created!',
      subMessage: '124,000,000,000 coins have been credited to this account.',
      previewVerificationUrl: mailRes.sentViaSmtp ? undefined : mailRes.verificationUrl,
      subAccount: {
        id: created.subUser.id,
        username: created.subUser.username,
        email: created.subUser.email,
        role: created.subUser.role,
        status: created.subUser.status,
        emailVerified: created.subUser.emailVerified,
        availableBalance: created.wallet.availableBalance.toString(),
        lockedBalance: created.wallet.lockedBalance.toString(),
        totalBalance: created.wallet.availableBalance.toString(),
        createdAt: created.subUser.createdAt.toISOString(),
      },
    });
  } catch (error) {
    console.error('Create sub-account error:', error);
    return res.status(500).json({ error: 'Unable to create sub-account.' });
  }
});

router.post('/admin/sub-accounts/:id/status', async (req: AuthRequest, res) => {
  try {
    const owner = req.currentUser!;
    const subId = Number(req.params.id);
    const { status } = req.body ?? {};
    if (!['ACTIVE', 'SUSPENDED'].includes(status)) {
      return res.status(400).json({ error: 'Invalid status.' });
    }

    const [sub] = await db.select().from(users).where(eq(users.id, subId));
    if (!sub || sub.role !== 'SUB_OWNER') {
      return res.status(404).json({ error: 'Sub-account not found.' });
    }

    await db.transaction(async (tx) => {
      await tx.update(users).set({ status }).where(eq(users.id, subId));
      await tx.insert(adminLogs).values({
        actorId: owner.id,
        action: `SUB_ACCOUNT_${status}`,
        targetType: 'USER',
        targetId: subId,
        details: `Changed sub-account ${sub.username} status to ${status}.`,
      });
    });

    return res.json({ ok: true, status });
  } catch (error) {
    console.error('Sub-account status error:', error);
    return res.status(500).json({ error: 'Unable to update sub-account status.' });
  }
});

router.post('/admin/sub-accounts/:id/reset-password', async (req: AuthRequest, res) => {
  try {
    const owner = req.currentUser!;
    const subId = Number(req.params.id);
    const { newPassword } = req.body ?? {};
    if (typeof newPassword !== 'string' || newPassword.length < 8) {
      return res.status(400).json({ error: 'Password must be at least 8 characters.' });
    }

    const [sub] = await db.select().from(users).where(eq(users.id, subId));
    if (!sub || sub.role !== 'SUB_OWNER') {
      return res.status(404).json({ error: 'Sub-account not found.' });
    }

    const passwordHash = await hashPassword(newPassword);
    await db.transaction(async (tx) => {
      await tx
        .update(users)
        .set({ passwordHash, mustChangePassword: true })
        .where(eq(users.id, subId));
      await tx.insert(adminLogs).values({
        actorId: owner.id,
        action: 'SUB_ACCOUNT_PASSWORD_RESET',
        targetType: 'USER',
        targetId: subId,
        details: `Reset password for sub-account ${sub.username}.`,
      });
    });

    return res.json({ message: `Password reset for ${sub.username}.` });
  } catch (error) {
    console.error('Reset sub-account password error:', error);
    return res.status(500).json({ error: 'Unable to reset sub-account password.' });
  }
});

router.delete('/admin/sub-accounts/:id', async (req: AuthRequest, res) => {
  try {
    const owner = req.currentUser!;
    const subId = Number(req.params.id);
    const [sub] = await db.select().from(users).where(eq(users.id, subId));
    if (!sub || sub.role !== 'SUB_OWNER') {
      return res.status(404).json({ error: 'Sub-account not found.' });
    }

    await db.transaction(async (tx) => {
      await tx.delete(users).where(eq(users.id, subId));
      await tx.insert(adminLogs).values({
        actorId: owner.id,
        action: 'SUB_ACCOUNT_DELETED',
        targetType: 'USER',
        targetId: subId,
        details: `Deleted sub-account ${sub.username} (${sub.email}).`,
      });
    });

    return res.json({ deleted: true });
  } catch (error) {
    console.error('Delete sub-account error:', error);
    return res.status(500).json({ error: 'Unable to delete sub-account.' });
  }
});

// ======================== OWNER COIN MANAGEMENT ========================
router.get('/admin/coin-ledger', async (_req: AuthRequest, res) => {
  try {
    const [balanceStatsRows, txRows, totalsRows] = await Promise.all([
      db.execute(sql`
        SELECT
          COALESCE(SUM(CASE WHEN u.role = 'OWNER' THEN COALESCE(w.available_balance, 0) + COALESCE(w.locked_balance, 0) ELSE 0 END), 0)::text AS owner_balance,
          COALESCE(SUM(CASE WHEN u.role = 'SUB_OWNER' THEN COALESCE(w.available_balance, 0) + COALESCE(w.locked_balance, 0) ELSE 0 END), 0)::text AS sub_account_balances,
          COALESCE(SUM(CASE WHEN u.role NOT IN ('OWNER', 'SUB_OWNER') THEN COALESCE(w.available_balance, 0) + COALESCE(w.locked_balance, 0) ELSE 0 END), 0)::text AS user_circulation
        FROM users u
        LEFT JOIN wallets w ON w.user_id = u.id
      `),
      db.select().from(transactions).orderBy(desc(transactions.createdAt)).limit(150),
      db
        .select({
          totalTransferred: sql<string>`COALESCE(SUM(CASE WHEN ${transactions.type} = 'COINS_SENT' THEN ABS(${transactions.amount}) + ${transactions.taxAmount} ELSE 0 END), 0)::text`,
          totalTaxCollected: sql<string>`COALESCE(SUM(CASE WHEN ${transactions.type} = 'TRANSFER_TAX' THEN ABS(${transactions.amount}) ELSE 0 END), 0)::text`,
        })
        .from(transactions),
    ]);

    const referencedIds = Array.from(
      new Set(
        txRows
          .flatMap((t) => [t.userId, t.counterpartyId, t.performedByUserId])
          .filter((id): id is number => typeof id === 'number' && id > 0),
      ),
    );
    const refUsers =
      referencedIds.length > 0
        ? await db
            .select({ id: users.id, username: users.username })
            .from(users)
            .where(inArray(users.id, referencedIds))
        : [];
    const userMap = new Map(refUsers.map((u) => [u.id, u]));

    const bStats = (balanceStatsRows.rows[0] ?? {}) as Record<string, any>;
    const totals = totalsRows[0];

    return res.json({
      summary: {
        ownerBalance: String(bStats.owner_balance ?? '0'),
        subAccountBalances: String(bStats.sub_account_balances ?? '0'),
        userCirculation: String(bStats.user_circulation ?? '0'),
        totalTransferred: totals?.totalTransferred || '0',
        totalTaxCollected: totals?.totalTaxCollected || '0',
      },
      ledger: txRows.map((t) => ({
        ...serializeTransaction(
          t,
          t.counterpartyId ? userMap.get(t.counterpartyId)?.username : null,
          t.performedByUserId ? userMap.get(t.performedByUserId)?.username : null,
        ),
        username: userMap.get(t.userId)?.username || 'unknown',
      })),
    });
  } catch (error) {
    console.error('Admin coin ledger error:', error);
    return res.status(500).json({ error: 'Unable to load coin ledger.' });
  }
});

// Authorized balance adjustment (requires confirmation, reason, permanent ledger entry, admin attribution)
router.post('/admin/coin-adjustment', async (req: AuthRequest, res) => {
  try {
    const owner = req.currentUser!;
    const { targetUsername, direction, amount: rawAmount, reason, confirmed } = req.body ?? {};

    if (confirmed !== true) {
      return res.status(400).json({ error: 'Adjustment confirmation is required.' });
    }
    if (typeof targetUsername !== 'string' || !targetUsername.trim()) {
      return res.status(400).json({ error: 'Target username is required.' });
    }
    if (!['CREDIT', 'DEBIT'].includes(direction)) {
      return res.status(400).json({ error: 'Direction must be CREDIT or DEBIT.' });
    }
    if (typeof reason !== 'string' || reason.trim().length < 5) {
      return res.status(400).json({ error: 'A clear reason (at least 5 characters) is required.' });
    }

    const amount = parsePositiveBigInt(rawAmount);
    if (!amount) {
      return res.status(400).json({ error: 'Adjustment amount must be a positive integer.' });
    }

    const result = await db.transaction(async (tx) => {
      const [target] = await tx
        .select()
        .from(users)
        .where(sql`LOWER(${users.username}) = ${targetUsername.trim().toLowerCase()}`);

      if (!target) {
        return { error: 'Target user not found.', status: 404 as const };
      }

      await tx.execute(sql`SELECT id FROM wallets WHERE user_id = ${target.id} FOR UPDATE`);
      const [wallet] = await tx.select().from(wallets).where(eq(wallets.userId, target.id));
      if (!wallet) {
        return { error: 'Target wallet not found.', status: 404 as const };
      }

      if (direction === 'DEBIT' && wallet.availableBalance < amount) {
        return { error: 'Target user has insufficient available coins to debit.', status: 400 as const };
      }

      const delta = direction === 'CREDIT' ? amount : -amount;
      const newAvail = wallet.availableBalance + delta;

      await tx
        .update(wallets)
        .set({
          availableBalance: newAvail,
          totalEarned: direction === 'CREDIT' ? wallet.totalEarned + amount : wallet.totalEarned,
          updatedAt: new Date(),
        })
        .where(eq(wallets.userId, target.id));

      await tx.insert(transactions).values({
        userId: target.id,
        type: 'ADMIN_ADJUSTMENT',
        amount: delta,
        taxAmount: 0n,
        balanceAfter: newAvail,
        description: `Owner ${direction.toLowerCase()} by ${owner.username}: ${reason.trim()}`,
        performedByUserId: owner.id,
      });

      await tx.insert(notifications).values({
        userId: target.id,
        type: 'ACCOUNT',
        title: 'Account coin balance adjusted',
        body: `Administrator ${owner.username} adjusted your balance by ${delta > 0n ? '+' : ''}${delta.toLocaleString('en-US')} coins. Reason: ${reason.trim()}`,
      });

      await tx.insert(adminLogs).values({
        actorId: owner.id,
        action: `COIN_${direction}`,
        targetType: 'WALLET',
        targetId: target.id,
        details: `${direction} ${amount.toLocaleString('en-US')} coins on ${target.username}. Reason: ${reason.trim()}`,
      });

      return { status: 200 as const, newBalance: newAvail.toString(), targetUsername: target.username };
    });

    if ('error' in result) {
      return res.status(result.status).json({ error: result.error });
    }

    return res.json({
      message: `Balance adjusted for ${result.targetUsername}.`,
      newBalance: result.newBalance,
    });
  } catch (error) {
    console.error('Admin coin adjustment error:', error);
    return res.status(500).json({ error: 'Unable to process balance adjustment.' });
  }
});

router.post('/admin/settings', async (req: AuthRequest, res) => {
  try {
    const owner = req.currentUser!;
    const { dailyTransferLimit, dailyRewardAmount } = req.body ?? {};

    const limitBig = parsePositiveBigInt(dailyTransferLimit);
    const rewardBig = parsePositiveBigInt(dailyRewardAmount);

    await db.transaction(async (tx) => {
      if (limitBig) {
        await tx
          .insert(platformSettings)
          .values({ key: 'daily_transfer_limit', value: limitBig.toString() })
          .onConflictDoUpdate({
            target: platformSettings.key,
            set: { value: limitBig.toString(), updatedAt: new Date() },
          });
      }
      if (rewardBig) {
        await tx
          .insert(platformSettings)
          .values({ key: 'daily_reward_amount', value: rewardBig.toString() })
          .onConflictDoUpdate({
            target: platformSettings.key,
            set: { value: rewardBig.toString(), updatedAt: new Date() },
          });
      }

      await tx.insert(adminLogs).values({
        actorId: owner.id,
        action: 'SETTINGS_UPDATED',
        targetType: 'SETTINGS',
        details: `Updated platform settings (dailyTransferLimit=${limitBig?.toString() || 'unchanged'}, dailyRewardAmount=${rewardBig?.toString() || 'unchanged'}).`,
      });
    });

    return res.json({ message: 'Platform settings updated.' });
  } catch (error) {
    console.error('Update settings error:', error);
    return res.status(500).json({ error: 'Unable to update settings.' });
  }
});

// ======================== OWNER PROMO / REDEEM CODES ========================
router.get('/admin/codes', async (_req: AuthRequest, res) => {
  try {
    const rows = await db.select().from(promoCodes).orderBy(desc(promoCodes.createdAt));
    return res.json({
      codes: rows.map((c) => ({
        id: c.id,
        code: c.code,
        rewardCoins: c.rewardCoins.toString(),
        maxUses: c.maxUses,
        usedCount: c.usedCount,
        isActive: c.isActive,
        note: c.note,
        expiresAt: c.expiresAt ? c.expiresAt.toISOString() : null,
        createdAt: c.createdAt.toISOString(),
      })),
    });
  } catch (error) {
    console.error('List promo codes error:', error);
    return res.status(500).json({ error: 'Unable to load promo codes.' });
  }
});

router.post('/admin/codes', async (req: AuthRequest, res) => {
  try {
    const owner = req.currentUser!;
    const { code, rewardCoins: rawReward, maxUses: rawMaxUses, expiresInHours, note } =
      req.body ?? {};

    if (typeof code !== 'string' || !code.trim()) {
      return res.status(400).json({ error: 'Code is required.' });
    }
    const cleanCode = code.trim().toUpperCase();
    if (!/^[A-Z0-9_-]{3,32}$/.test(cleanCode)) {
      return res.status(400).json({
        error: 'Code must be 3–32 characters using letters, numbers, dashes, or underscores.',
      });
    }

    const rewardCoins = parsePositiveBigInt(rawReward);
    if (!rewardCoins) {
      return res.status(400).json({ error: 'Reward coin amount must be a positive whole number.' });
    }

    const maxUses = rawMaxUses === undefined || rawMaxUses === '' ? 100 : Number(rawMaxUses);
    if (!Number.isInteger(maxUses) || maxUses < 1 || maxUses > 1_000_000) {
      return res.status(400).json({ error: 'Max uses must be an integer between 1 and 1,000,000.' });
    }

    let expiresAt: Date | null = null;
    if (expiresInHours !== undefined && expiresInHours !== null && String(expiresInHours).trim() !== '') {
      const hrs = Number(expiresInHours);
      if (!Number.isFinite(hrs) || hrs <= 0 || hrs > 87600) {
        return res.status(400).json({ error: 'Expiration hours must be a positive number.' });
      }
      expiresAt = new Date(Date.now() + hrs * 3600_000);
    }

    const existing = await db
      .select({ id: promoCodes.id })
      .from(promoCodes)
      .where(eq(promoCodes.code, cleanCode));
    if (existing.length > 0) {
      return res.status(409).json({ error: `Code "${cleanCode}" already exists.` });
    }

    const cleanNote = typeof note === 'string' ? note.trim().slice(0, 120) : '';

    const [created] = await db.transaction(async (tx) => {
      const [inserted] = await tx
        .insert(promoCodes)
        .values({
          code: cleanCode,
          rewardCoins,
          maxUses,
          usedCount: 0,
          isActive: true,
          note: cleanNote,
          createdById: owner.id,
          expiresAt,
        })
        .returning();

      await tx.insert(adminLogs).values({
        actorId: owner.id,
        action: 'PROMO_CODE_CREATED',
        targetType: 'PROMO_CODE',
        targetId: inserted.id,
        details: `Created code ${cleanCode} worth ${rewardCoins.toLocaleString('en-US')} coins (max ${maxUses} uses).`,
      });

      return [inserted];
    });

    return res.status(201).json({
      message: `Promo code ${created.code} created!`,
      code: {
        id: created.id,
        code: created.code,
        rewardCoins: created.rewardCoins.toString(),
        maxUses: created.maxUses,
        usedCount: created.usedCount,
        isActive: created.isActive,
        note: created.note,
        expiresAt: created.expiresAt ? created.expiresAt.toISOString() : null,
        createdAt: created.createdAt.toISOString(),
      },
    });
  } catch (error) {
    console.error('Create promo code error:', error);
    return res.status(500).json({ error: 'Unable to create promo code.' });
  }
});

router.post('/admin/codes/:id/toggle', async (req: AuthRequest, res) => {
  try {
    const codeId = Number(req.params.id);
    if (!Number.isInteger(codeId) || codeId <= 0) {
      return res.status(400).json({ error: 'Invalid code ID.' });
    }
    const [existing] = await db.select().from(promoCodes).where(eq(promoCodes.id, codeId));
    if (!existing) return res.status(404).json({ error: 'Code not found.' });

    const [updated] = await db
      .update(promoCodes)
      .set({ isActive: !existing.isActive })
      .where(eq(promoCodes.id, codeId))
      .returning();

    return res.json({ isActive: updated.isActive });
  } catch (error) {
    console.error('Toggle promo code error:', error);
    return res.status(500).json({ error: 'Unable to update promo code.' });
  }
});

router.delete('/admin/codes/:id', async (req: AuthRequest, res) => {
  try {
    const owner = req.currentUser!;
    const codeId = Number(req.params.id);
    if (!Number.isInteger(codeId) || codeId <= 0) {
      return res.status(400).json({ error: 'Invalid code ID.' });
    }
    const [existing] = await db.select().from(promoCodes).where(eq(promoCodes.id, codeId));
    if (!existing) return res.status(404).json({ error: 'Code not found.' });

    await db.transaction(async (tx) => {
      await tx.delete(promoCodes).where(eq(promoCodes.id, codeId));
      await tx.insert(adminLogs).values({
        actorId: owner.id,
        action: 'PROMO_CODE_DELETED',
        targetType: 'PROMO_CODE',
        targetId: codeId,
        details: `Deleted promo code ${existing.code}.`,
      });
    });

    return res.json({ deleted: true });
  } catch (error) {
    console.error('Delete promo code error:', error);
    return res.status(500).json({ error: 'Unable to delete promo code.' });
  }
});

// ======================== ACHIEVEMENTS MANAGEMENT (OWNER ONLY) ========================

const ACHIEVEMENT_PRESETS = [
  {
    key: 'owner',
    label: 'Owner',
    description: 'Official CoinPoll Platform Owner & Master Steward',
    accentColor: '#F59E0B',
  },
  {
    key: 'richest',
    label: 'Richest',
    description: 'Recognized among the richest coin holders on CoinPoll',
    accentColor: '#10B981',
  },
  {
    key: 'polymarket_oracle',
    label: 'Polymarket Oracle',
    description: 'Elite predictor across live Polymarket prediction markets',
    accentColor: '#8B5CF6',
  },
  {
    key: 'whale_investor',
    label: 'Whale Investor',
    description: 'Major coin backer in markets and community crypto launches',
    accentColor: '#06B6D4',
  },
  {
    key: 'community_legend',
    label: 'Community Legend',
    description: 'Honored CoinPoll veteran and trusted community member',
    accentColor: '#EC4899',
  },
];

router.get('/admin/achievements', async (_req: AuthRequest, res) => {
  try {
    const rows = await db
      .select()
      .from(userAchievements)
      .orderBy(desc(userAchievements.createdAt))
      .limit(100);
    const userIds = Array.from(
      new Set(rows.flatMap((r) => (r.grantedById ? [r.userId, r.grantedById] : [r.userId]))),
    );
    const userRows =
      userIds.length > 0 ? await db.select().from(users).where(inArray(users.id, userIds)) : [];
    const nameMap = new Map(userRows.map((u) => [u.id, u.username]));

    return res.json({
      presets: ACHIEVEMENT_PRESETS,
      granted: rows.map((r) => ({
        id: r.id,
        userId: r.userId,
        username: nameMap.get(r.userId) ?? `User #${r.userId}`,
        badgeKey: r.badgeKey,
        label: r.label,
        description: r.description,
        accentColor: r.accentColor,
        grantedByUsername: r.grantedById ? nameMap.get(r.grantedById) ?? 'owner' : 'owner',
        createdAt: r.createdAt.toISOString(),
      })),
    });
  } catch (error) {
    console.error('List achievements error:', error);
    return res.status(500).json({ error: 'Unable to load achievements.' });
  }
});

router.post('/admin/achievements', async (req: AuthRequest, res) => {
  try {
    const owner = req.currentUser!;
    const { targetUsername, presetKey, label, description, accentColor } = req.body ?? {};

    const cleanUsername = typeof targetUsername === 'string' ? targetUsername.trim() : '';
    if (!cleanUsername) {
      return res.status(400).json({ error: 'Target username is required.' });
    }

    const [target] = await db
      .select()
      .from(users)
      .where(sql`LOWER(${users.username}) = ${cleanUsername.toLowerCase()}`);
    if (!target || target.status === 'BANNED') {
      return res.status(404).json({ error: `User "${cleanUsername}" not found.` });
    }

    const preset =
      typeof presetKey === 'string'
        ? ACHIEVEMENT_PRESETS.find((p) => p.key === presetKey.trim().toLowerCase())
        : undefined;

    const finalLabel =
      typeof label === 'string' && label.trim().length > 0
        ? label.trim().slice(0, 48)
        : preset?.label || '';
    if (finalLabel.length < 2) {
      return res.status(400).json({ error: 'Achievement title must be at least 2 characters.' });
    }

    const finalDesc =
      typeof description === 'string' && description.trim().length > 0
        ? description.trim().slice(0, 180)
        : preset?.description || `Awarded by ${owner.username}`;

    const rawColor = typeof accentColor === 'string' ? accentColor.trim() : preset?.accentColor || '#8B5CF6';
    const safeColor = /^#[0-9a-fA-F]{6}$/.test(rawColor) ? rawColor : '#8B5CF6';

    const rawKey =
      preset?.key ||
      finalLabel
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 40) ||
      `custom_${Date.now()}`;

    const [saved] = await db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(userAchievements)
        .where(
          and(eq(userAchievements.userId, target.id), eq(userAchievements.badgeKey, rawKey)),
        );

      let row: typeof userAchievements.$inferSelect;
      if (existing) {
        const [updated] = await tx
          .update(userAchievements)
          .set({
            label: finalLabel,
            description: finalDesc,
            accentColor: safeColor,
            grantedById: owner.id,
          })
          .where(eq(userAchievements.id, existing.id))
          .returning();
        row = updated;
      } else {
        const [inserted] = await tx
          .insert(userAchievements)
          .values({
            userId: target.id,
            badgeKey: rawKey,
            label: finalLabel,
            description: finalDesc,
            accentColor: safeColor,
            grantedById: owner.id,
          })
          .returning();
        row = inserted;
      }

      await tx.insert(adminLogs).values({
        actorId: owner.id,
        action: 'ACHIEVEMENT_GRANTED',
        targetType: 'USER',
        targetId: target.id,
        details: `Granted achievement "${finalLabel}" (${rawKey}) to ${target.username}.`,
      });

      if (target.id !== owner.id && !target.isBot) {
        await tx.insert(notifications).values({
          userId: target.id,
          type: 'ACCOUNT',
          title: `New Achievement: ${finalLabel}`,
          body: `${owner.username} awarded the "${finalLabel}" achievement to your profile.`,
        });
      }

      return [row];
    });

    return res.status(201).json({
      message: `Granted "${saved.label}" to ${target.username}!`,
      achievement: {
        id: saved.id,
        userId: saved.userId,
        username: target.username,
        badgeKey: saved.badgeKey,
        label: saved.label,
        description: saved.description,
        accentColor: saved.accentColor,
        grantedByUsername: owner.username,
        createdAt: saved.createdAt.toISOString(),
      },
    });
  } catch (error) {
    console.error('Grant achievement error:', error);
    return res.status(500).json({ error: 'Unable to grant achievement.' });
  }
});

router.delete('/admin/achievements/:id', async (req: AuthRequest, res) => {
  try {
    const owner = req.currentUser!;
    const achId = Number(req.params.id);
    if (!Number.isInteger(achId) || achId <= 0) {
      return res.status(400).json({ error: 'Invalid achievement ID.' });
    }
    const [existing] = await db
      .select()
      .from(userAchievements)
      .where(eq(userAchievements.id, achId));
    if (!existing) {
      return res.status(404).json({ error: 'Achievement record not found.' });
    }

    await db.transaction(async (tx) => {
      await tx.delete(userAchievements).where(eq(userAchievements.id, achId));
      await tx.insert(adminLogs).values({
        actorId: owner.id,
        action: 'ACHIEVEMENT_REMOVED',
        targetType: 'USER',
        targetId: existing.userId,
        details: `Removed achievement "${existing.label}" from user #${existing.userId}.`,
      });
    });

    return res.json({ deleted: true });
  } catch (error) {
    console.error('Delete achievement error:', error);
    return res.status(500).json({ error: 'Unable to remove achievement.' });
  }
});

// ======================== OWNER FULL PROFILE EDITOR (ANY USER) ========================

function parseNonNegativeBigInt(raw: unknown): bigint | null {
  if (typeof raw === 'number') {
    if (!Number.isInteger(raw) || raw < 0) return null;
    return BigInt(raw);
  }
  if (typeof raw === 'string') {
    const cleaned = raw.trim().replace(/[\s,._]/g, '');
    if (!/^\d+$/.test(cleaned)) return null;
    try {
      return BigInt(cleaned);
    } catch {
      return null;
    }
  }
  return null;
}

const VALID_FRAMES = new Set([
  '',
  'frame_violet_prism',
  'frame_emerald_pulse',
  'frame_cobalt_aura',
  'frame_royal_gold',
]);

router.patch('/admin/users/:username/profile', async (req: AuthRequest, res) => {
  try {
    const owner = req.currentUser!;
    const targetUsername = req.params.username.trim();
    const [target] = await db
      .select()
      .from(users)
      .where(sql`LOWER(${users.username}) = ${targetUsername.toLowerCase()}`);

    if (!target) {
      return res.status(404).json({ error: `User "${targetUsername}" not found.` });
    }

    const {
      username,
      bio,
      avatarUrl,
      equippedBadge,
      equippedFrame,
      profilePublic,
      emailVerified,
      status,
      role,
      dailyStreak,
      availableBalance,
      totalEarned,
    } = req.body ?? {};

    const userUpdates: Partial<typeof users.$inferInsert> = {};
    const changedFields: string[] = [];

    if (typeof username === 'string' && username.trim() !== target.username) {
      const clean = username.trim();
      if (clean.length < 3 || clean.length > 24 || !/^[a-zA-Z0-9_]+$/.test(clean)) {
        return res.status(400).json({
          error: 'Username must be 3–24 characters using letters, numbers, and underscores.',
        });
      }
      const conflict = await db
        .select({ id: users.id })
        .from(users)
        .where(sql`LOWER(${users.username}) = ${clean.toLowerCase()}`);
      if (conflict.length > 0 && conflict[0].id !== target.id) {
        return res.status(409).json({ error: `Username "${clean}" is already taken.` });
      }
      userUpdates.username = clean;
      changedFields.push(`username:${clean}`);
    }

    if (typeof bio === 'string' && bio.trim() !== target.bio) {
      const cleanBio = bio.trim().slice(0, 280);
      if (cleanBio) {
        const check = filterContent(cleanBio);
        if (!check.ok) return res.status(400).json({ error: check.reason });
      }
      userUpdates.bio = cleanBio;
      changedFields.push('bio');
    }

    if (typeof avatarUrl === 'string' && avatarUrl.trim() !== target.avatarUrl) {
      const trimmed = avatarUrl.trim();
      if (!validateSafeUrl(trimmed)) {
        return res.status(400).json({ error: 'Invalid avatar URL (must start with https:// or /).' });
      }
      userUpdates.avatarUrl = trimmed;
      changedFields.push('avatarUrl');
    }

    if (typeof equippedBadge === 'string' && equippedBadge.trim() !== (target.equippedBadge || '')) {
      const cleanBadge = equippedBadge.trim().slice(0, 48);
      if (cleanBadge) {
        const check = filterContent(cleanBadge);
        if (!check.ok) return res.status(400).json({ error: check.reason });
      }
      userUpdates.equippedBadge = cleanBadge;
      changedFields.push(`badge:${cleanBadge || 'none'}`);
    }

    if (typeof equippedFrame === 'string' && equippedFrame.trim() !== (target.equippedFrame || '')) {
      const cleanFrame = equippedFrame.trim();
      if (!VALID_FRAMES.has(cleanFrame)) {
        return res.status(400).json({ error: 'Invalid avatar frame key.' });
      }
      userUpdates.equippedFrame = cleanFrame;
      changedFields.push(`frame:${cleanFrame || 'none'}`);
    }

    if (typeof profilePublic === 'boolean' && profilePublic !== target.profilePublic) {
      userUpdates.profilePublic = profilePublic;
      changedFields.push(`public:${profilePublic}`);
    }

    if (typeof emailVerified === 'boolean' && emailVerified !== target.emailVerified) {
      if (target.role === 'OWNER' && !emailVerified) {
        return res.status(403).json({ error: 'Main Owner account must remain verified.' });
      }
      userUpdates.emailVerified = emailVerified;
      changedFields.push(`verified:${emailVerified}`);
    }

    if (typeof status === 'string' && status !== target.status) {
      if (!['ACTIVE', 'SUSPENDED'].includes(status)) {
        return res.status(400).json({ error: 'Status must be ACTIVE or SUSPENDED.' });
      }
      if (target.role === 'OWNER') {
        return res.status(403).json({ error: 'Cannot suspend the Main Owner account.' });
      }
      userUpdates.status = status;
      changedFields.push(`status:${status}`);
    }

    if (typeof role === 'string' && role !== target.role) {
      if (target.role === 'OWNER') {
        return res.status(403).json({ error: 'Cannot modify the Main Owner role.' });
      }
      if (!['USER', 'SUB_OWNER'].includes(role)) {
        return res.status(400).json({ error: 'Role must be USER or SUB_OWNER.' });
      }
      userUpdates.role = role;
      changedFields.push(`role:${role}`);
    }

    if (dailyStreak !== undefined && dailyStreak !== null && String(dailyStreak).trim() !== '') {
      const parsedStreak = Number(dailyStreak);
      if (!Number.isInteger(parsedStreak) || parsedStreak < 0 || parsedStreak > 99999) {
        return res.status(400).json({ error: 'Daily streak must be an integer between 0 and 99,999.' });
      }
      if (parsedStreak !== target.dailyStreak) {
        userUpdates.dailyStreak = parsedStreak;
        changedFields.push(`streak:${parsedStreak}`);
      }
    }

    let nextAvail: bigint | null = null;
    if (availableBalance !== undefined && availableBalance !== null && String(availableBalance).trim() !== '') {
      const parsed = parseNonNegativeBigInt(availableBalance);
      if (parsed === null) {
        return res.status(400).json({ error: 'Available coin balance must be a non-negative integer.' });
      }
      nextAvail = parsed;
    }

    let nextEarned: bigint | null = null;
    if (totalEarned !== undefined && totalEarned !== null && String(totalEarned).trim() !== '') {
      const parsed = parseNonNegativeBigInt(totalEarned);
      if (parsed === null) {
        return res.status(400).json({ error: 'Total coins earned must be a non-negative integer.' });
      }
      nextEarned = parsed;
    }

    const updatedUser = await db.transaction(async (tx) => {
      let currentUserRow = target;
      if (Object.keys(userUpdates).length > 0) {
        const [u] = await tx
          .update(users)
          .set(userUpdates)
          .where(eq(users.id, target.id))
          .returning();
        currentUserRow = u;
      }

      if (nextAvail !== null || nextEarned !== null) {
        await tx.execute(sql`SELECT id FROM wallets WHERE user_id = ${target.id} FOR UPDATE`);
        const [w] = await tx.select().from(wallets).where(eq(wallets.userId, target.id));
        if (w) {
          const walletUpdates: Partial<typeof wallets.$inferInsert> = { updatedAt: new Date() };
          if (nextAvail !== null && nextAvail !== w.availableBalance) {
            const diff = nextAvail - w.availableBalance;
            walletUpdates.availableBalance = nextAvail;
            changedFields.push(`balance:${nextAvail.toString()}`);
            await tx.insert(transactions).values({
              userId: target.id,
              type: diff >= 0n ? 'OWNER_GRANT' : 'OWNER_DEDUCT',
              amount: diff,
              taxAmount: 0n,
              balanceAfter: nextAvail,
              description: `Owner profile balance update by ${owner.username}`,
              performedByUserId: owner.id,
            });
          }
          if (nextEarned !== null && nextEarned !== w.totalEarned) {
            walletUpdates.totalEarned = nextEarned;
            changedFields.push(`totalEarned:${nextEarned.toString()}`);
          }
          if (Object.keys(walletUpdates).length > 1) {
            await tx.update(wallets).set(walletUpdates).where(eq(wallets.userId, target.id));
          }
        }
      }

      if (changedFields.length > 0) {
        await tx.insert(adminLogs).values({
          actorId: owner.id,
          action: 'OWNER_PROFILE_EDIT',
          targetType: 'USER',
          targetId: target.id,
          details: `Edited profile of ${target.username}: ${changedFields.join(', ')}`,
        });
      }

      return currentUserRow;
    });

    return res.json({
      message:
        changedFields.length > 0
          ? `Updated profile for ${updatedUser.username}.`
          : 'No profile changes needed.',
      user: serializePublicUser(updatedUser),
    });
  } catch (error) {
    console.error('Owner edit profile error:', error);
    return res.status(500).json({ error: 'Unable to update user profile.' });
  }
});

export default router;
