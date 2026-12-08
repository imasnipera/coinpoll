import type { InferSelectModel } from 'drizzle-orm';
import type { transactions, users, wallets } from '../db/schema.ts';
import { isAtLeast13, isAtLeast18 } from './crypto.ts';

export type UserRow = InferSelectModel<typeof users>;
export type WalletRow = InferSelectModel<typeof wallets>;
export type TransactionRow = InferSelectModel<typeof transactions>;

export function serializeOwnUser(u: UserRow, w?: WalletRow | null) {
  const avail = w?.availableBalance ?? 0n;
  const locked = w?.lockedBalance ?? 0n;
  return {
    id: u.id,
    username: u.username,
    email: u.email,
    role: u.role as 'USER' | 'SUB_OWNER' | 'OWNER',
    status: u.status as 'ACTIVE' | 'SUSPENDED' | 'BANNED',
    emailVerified: true,
    googleLinked: Boolean(u.uid),
    hasPassword: Boolean(u.passwordHash),
    isAdult18Plus: isAtLeast13(u.dateOfBirth).valid,
    mustChangePassword: u.mustChangePassword,
    signupBonusAwarded: u.signupBonusAwarded,
    avatarUrl: u.avatarUrl,
    bio: u.bio,
    profilePublic: u.profilePublic,
    themePreference: u.themePreference as 'dark' | 'light',
    equippedBadge: u.equippedBadge || '',
    equippedFrame: u.equippedFrame || '',
    dailyStreak: u.dailyStreak,
    lastDailyRewardAt: u.lastDailyRewardAt ? u.lastDailyRewardAt.toISOString() : null,
    usernameLastChangedAt: u.usernameLastChangedAt ? u.usernameLastChangedAt.toISOString() : null,
    createdAt: u.createdAt.toISOString(),
    wallet: w
      ? {
          availableBalance: avail.toString(),
          lockedBalance: locked.toString(),
          totalBalance: (avail + locked).toString(),
          totalEarned: w.totalEarned.toString(),
          totalSpent: w.totalSpent.toString(),
          coinsReceived: w.coinsReceived.toString(),
          coinsSent: w.coinsSent.toString(),
        }
      : {
          availableBalance: '0',
          lockedBalance: '0',
          totalBalance: '0',
          totalEarned: '0',
          totalSpent: '0',
          coinsReceived: '0',
          coinsSent: '0',
        },
  };
}

export function serializePublicUser(u: UserRow) {
  return {
    id: u.id,
    username: u.username,
    role: u.role as 'USER' | 'SUB_OWNER' | 'OWNER',
    emailVerified: u.emailVerified,
    isBot: u.isBot,
    avatarUrl: u.avatarUrl,
    bio: u.bio,
    equippedBadge: u.equippedBadge || '',
    equippedFrame: u.equippedFrame || '',
    createdAt: u.createdAt.toISOString(),
  };
}

export function serializeTransaction(t: TransactionRow, counterpartyUsername?: string | null, performedByUsername?: string | null) {
  return {
    id: t.id,
    type: t.type,
    amount: t.amount.toString(),
    taxAmount: t.taxAmount.toString(),
    balanceAfter: t.balanceAfter.toString(),
    description: t.description,
    message: t.message,
    pollId: t.pollId,
    counterpartyUsername: counterpartyUsername || null,
    performedByUsername: performedByUsername || null,
    createdAt: t.createdAt.toISOString(),
  };
}
