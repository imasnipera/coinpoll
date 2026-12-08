import { eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  adminLogs,
  platformSettings,
  transactions,
  users,
  wallets,
} from '../db/schema.ts';
import { hashPassword } from './crypto.ts';

export const OWNER_INITIAL_COINS = 834_000_000_000_000n;
export const SUB_OWNER_INITIAL_COINS = 124_000_000_000n;
export const USER_SIGNUP_COINS = 500_000n;

let initPromise: Promise<void> | null = null;

export async function ensureInitialized(): Promise<void> {
  if (!initPromise) {
    initPromise = runBootstrap().catch((err) => {
      initPromise = null;
      throw err;
    });
  }
  return initPromise;
}

export function getConfiguredOwnerEmail(): string {
  return (process.env.OWNER_EMAIL || 'karok@ik.me').trim().toLowerCase();
}

async function runBootstrap(): Promise<void> {
  const ownerEmail = getConfiguredOwnerEmail();
  const ownerInitialPassword = process.env.OWNER_INITIAL_PASSWORD?.trim();

  // 1. Idempotent Owner provisioning when OWNER_INITIAL_PASSWORD is provided via env
  const existingOwners = await db.select().from(users).where(eq(users.role, 'OWNER'));
  if (existingOwners.length === 0 && ownerInitialPassword) {
    const passwordHash = await hashPassword(ownerInitialPassword);
    await db.transaction(async (tx) => {
      const checkAgain = await tx.select().from(users).where(eq(users.role, 'OWNER'));
      if (checkAgain.length > 0) return;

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
          mustChangePassword: false,
          tosAcceptedAt: new Date(),
          ageConfirmed13Plus: true,
          signupBonusAwarded: true,
          bio: 'CoinPoll Platform Owner',
        })
        .returning();

      await tx.insert(wallets).values({
        userId: ownerUser.id,
        availableBalance: OWNER_INITIAL_COINS,
        lockedBalance: 0n,
        totalEarned: OWNER_INITIAL_COINS,
        totalSpent: 0n,
        coinsReceived: 0n,
        coinsSent: 0n,
      });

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
        action: 'OWNER_BOOTSTRAP',
        targetType: 'USER',
        targetId: ownerUser.id,
        details: `Provisioned main OWNER account (${ownerEmail}) with 834,000,000,000,000 coins.`,
      });
    });
  } else if (existingOwners.length > 0 && ownerInitialPassword && !existingOwners[0].passwordHash) {
    const passwordHash = await hashPassword(ownerInitialPassword);
    await db
      .update(users)
      .set({ passwordHash, mustChangePassword: true })
      .where(eq(users.id, existingOwners[0].id));
  }

  // 2. Default platform settings
  const defaultSettings: Array<{ key: string; value: string }> = [
    { key: 'daily_transfer_limit', value: '100000000000' },
    { key: 'daily_reward_amount', value: '25000' },
    { key: 'transfer_tax_bps', value: '30' },
    { key: 'min_poll_stake', value: '1' },
  ];
  for (const s of defaultSettings) {
    await db.insert(platformSettings).values(s).onConflictDoNothing();
  }
}
