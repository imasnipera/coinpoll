import { Router } from 'express';
import { and, desc, eq, gte, inArray, ne, or, sql } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  marketAssets,
  marketHoldings,
  marketPredictions,
  notifications,
  platformSettings,
  polls,
  polymarketBets,
  transactions,
  userAchievements,
  userBlocks,
  userFollows,
  users,
  votes,
  wallets,
} from '../../db/schema.ts';
import {
  calculateTransferTax,
  filterContent,
  parsePositiveBigInt,
  validateSafeUrl,
} from '../crypto.ts';
import { type AuthRequest, rateLimit, requireAuth, requireVerified } from '../middleware.ts';
import { serializeOwnUser, serializePublicUser, serializeTransaction } from '../serializers.ts';

const router = Router();

// Wallet summary + transaction ledger
router.get('/wallet', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = req.currentUser!;
    const typeFilter = typeof req.query.type === 'string' ? req.query.type : 'ALL';

    const [wallet] = await db.select().from(wallets).where(eq(wallets.userId, user.id));
    let txRows = await db
      .select()
      .from(transactions)
      .where(eq(transactions.userId, user.id))
      .orderBy(desc(transactions.createdAt))
      .limit(100);

    if (typeFilter && typeFilter !== 'ALL') {
      txRows = txRows.filter((t) => t.type === typeFilter);
    }

    const userIdsToResolve = Array.from(
      new Set(
        txRows
          .flatMap((t) => [t.counterpartyId, t.performedByUserId])
          .filter((id): id is number => typeof id === 'number'),
      ),
    );

    const relatedUsers =
      userIdsToResolve.length > 0
        ? await db
            .select({ id: users.id, username: users.username })
            .from(users)
            .where(inArray(users.id, userIdsToResolve))
        : [];
    const nameMap = new Map(relatedUsers.map((u) => [u.id, u.username]));

    const lastReward = user.lastDailyRewardAt ? user.lastDailyRewardAt.getTime() : 0;
    const msSinceReward = Date.now() - lastReward;
    const dailyRewardClaimable = user.emailVerified && msSinceReward >= 24 * 3600_000;
    const nextRewardAt = dailyRewardClaimable
      ? null
      : new Date(lastReward + 24 * 3600_000).toISOString();

    const avail = wallet?.availableBalance ?? 0n;
    const locked = wallet?.lockedBalance ?? 0n;

    return res.json({
      wallet: {
        availableBalance: avail.toString(),
        lockedBalance: locked.toString(),
        totalBalance: (avail + locked).toString(),
        totalEarned: (wallet?.totalEarned ?? 0n).toString(),
        totalSpent: (wallet?.totalSpent ?? 0n).toString(),
        coinsReceived: (wallet?.coinsReceived ?? 0n).toString(),
        coinsSent: (wallet?.coinsSent ?? 0n).toString(),
      },
      dailyRewardClaimable,
      nextRewardAt,
      dailyStreak: user.dailyStreak,
      transactions: txRows.map((t) =>
        serializeTransaction(
          t,
          t.counterpartyId ? nameMap.get(t.counterpartyId) : null,
          t.performedByUserId ? nameMap.get(t.performedByUserId) : null,
        ),
      ),
    });
  } catch (error) {
    console.error('Wallet fetch error:', error);
    return res.status(500).json({ error: 'Unable to load wallet.' });
  }
});

// Daily login reward
router.post(
  '/wallet/daily-reward',
  requireVerified,
  rateLimit('daily_reward', 5, 60_000),
  async (req: AuthRequest, res) => {
    try {
      const user = req.currentUser!;
      const [setting] = await db
        .select()
        .from(platformSettings)
        .where(eq(platformSettings.key, 'daily_reward_amount'));
      const baseAmount = BigInt(setting?.value || '25000');

      const result = await db.transaction(async (tx) => {
        const [freshUser] = await tx.select().from(users).where(eq(users.id, user.id));
        const lastMs = freshUser.lastDailyRewardAt ? freshUser.lastDailyRewardAt.getTime() : 0;
        const elapsed = Date.now() - lastMs;
        if (elapsed < 24 * 3600_000) {
          return {
            error: 'Daily reward already claimed. Come back after 24 hours.',
            status: 429 as const,
          };
        }

        const withinStreak = lastMs > 0 && elapsed <= 48 * 3600_000;
        const newStreak = withinStreak ? freshUser.dailyStreak + 1 : 1;
        const streakBonus = BigInt(Math.min(newStreak - 1, 5) * 5_000);
        const totalReward = baseAmount + streakBonus;

        await tx.execute(sql`SELECT id FROM wallets WHERE user_id = ${user.id} FOR UPDATE`);
        const [wallet] = await tx.select().from(wallets).where(eq(wallets.userId, user.id));
        const newAvail = (wallet?.availableBalance ?? 0n) + totalReward;
        const newEarned = (wallet?.totalEarned ?? 0n) + totalReward;

        const [updatedWallet] = await tx
          .update(wallets)
          .set({
            availableBalance: newAvail,
            totalEarned: newEarned,
            updatedAt: new Date(),
          })
          .where(eq(wallets.userId, user.id))
          .returning();

        await tx
          .update(users)
          .set({
            lastDailyRewardAt: new Date(),
            dailyStreak: newStreak,
          })
          .where(eq(users.id, user.id));

        await tx.insert(transactions).values({
          userId: user.id,
          type: 'DAILY_REWARD',
          amount: totalReward,
          taxAmount: 0n,
          balanceAfter: newAvail,
          description: `Daily login reward (Day ${newStreak} streak)`,
        });

        return { status: 200 as const, wallet: updatedWallet, reward: totalReward, streak: newStreak };
      });

      if ('error' in result) {
        return res.status(result.status).json({ error: result.error });
      }

      return res.json({
        reward: result.reward.toString(),
        streak: result.streak,
        wallet: {
          availableBalance: result.wallet.availableBalance.toString(),
          lockedBalance: result.wallet.lockedBalance.toString(),
          totalBalance: (result.wallet.availableBalance + result.wallet.lockedBalance).toString(),
          totalEarned: result.wallet.totalEarned.toString(),
          totalSpent: result.wallet.totalSpent.toString(),
          coinsReceived: result.wallet.coinsReceived.toString(),
          coinsSent: result.wallet.coinsSent.toString(),
        },
        message: `Claimed ${result.reward.toString()} coins! (Day ${result.streak} streak)`,
      });
    } catch (error) {
      console.error('Daily reward error:', error);
      return res.status(500).json({ error: 'Unable to claim daily reward.' });
    }
  },
);

// Public username lookup for Send Coins
router.get('/users/lookup', requireAuth, async (req: AuthRequest, res) => {
  try {
    const query = typeof req.query.username === 'string' ? req.query.username.trim() : '';
    if (!query) {
      return res.status(400).json({ error: 'Username is required.' });
    }

    const [target] = await db
      .select()
      .from(users)
      .where(sql`LOWER(${users.username}) = ${query.toLowerCase()}`);

    if (!target || target.status !== 'ACTIVE') {
      return res.status(404).json({ error: 'Recipient user not found.' });
    }

    return res.json({ user: serializePublicUser(target) });
  } catch (error) {
    console.error('User lookup error:', error);
    return res.status(500).json({ error: 'Lookup failed.' });
  }
});

// Send Coins with exact 0.3% ROUND UP tax & atomic deadlock-free locking
router.post(
  '/wallet/send',
  requireVerified,
  rateLimit('send_coins', 10, 60_000),
  async (req: AuthRequest, res) => {
    try {
      const sender = req.currentUser!;
      const { receiverUsername, amount: rawAmount, message } = req.body ?? {};

      if (typeof receiverUsername !== 'string' || !receiverUsername.trim()) {
        return res.status(400).json({ error: 'Receiver username is required.' });
      }
      const cleanReceiver = receiverUsername.trim();
      if (cleanReceiver.toLowerCase() === sender.username.toLowerCase()) {
        return res.status(400).json({ error: 'You cannot send coins to yourself.' });
      }

      const amount = parsePositiveBigInt(rawAmount);
      if (!amount || amount < 2n) {
        return res.status(400).json({
          error: 'Minimum transfer amount is 2 coins so at least 1 coin is received after the 0.3% tax.',
        });
      }

      const cleanMessage =
        typeof message === 'string' ? message.trim().slice(0, 240) : '';
      if (cleanMessage) {
        const msgCheck = filterContent(cleanMessage);
        if (!msgCheck.ok) return res.status(400).json({ error: msgCheck.reason });
      }

      const tax = calculateTransferTax(amount);
      const netReceived = amount - tax;
      if (netReceived <= 0n) {
        return res.status(400).json({ error: 'Transfer amount too small after tax.' });
      }

      const [limitSetting] = await db
        .select()
        .from(platformSettings)
        .where(eq(platformSettings.key, 'daily_transfer_limit'));
      const dailyLimit = BigInt(limitSetting?.value || '100000000000');

      const result = await db.transaction(async (tx) => {
        const [receiver] = await tx
          .select()
          .from(users)
          .where(sql`LOWER(${users.username}) = ${cleanReceiver.toLowerCase()}`);

        if (!receiver) {
          return { error: 'Receiver username not found.', status: 404 as const };
        }
        if (receiver.id === sender.id) {
          return { error: 'You cannot send coins to yourself.', status: 400 as const };
        }
        if (receiver.status !== 'ACTIVE') {
          return { error: 'Cannot send coins to an inactive account.', status: 400 as const };
        }

        // Anti-spam cooldown (5 seconds between transfers)
        const [lastSent] = await tx
          .select({ createdAt: transactions.createdAt })
          .from(transactions)
          .where(and(eq(transactions.userId, sender.id), eq(transactions.type, 'COINS_SENT')))
          .orderBy(desc(transactions.createdAt))
          .limit(1);

        if (lastSent && Date.now() - lastSent.createdAt.getTime() < 5000) {
          return {
            error: 'Please wait a few seconds between coin transfers.',
            status: 429 as const,
          };
        }

        // Daily transfer limit check for standard users
        if (sender.role === 'USER') {
          const dayAgo = new Date(Date.now() - 24 * 3600_000);
          const dailyRows = await tx
            .select({ amount: transactions.amount })
            .from(transactions)
            .where(
              and(
                eq(transactions.userId, sender.id),
                eq(transactions.type, 'COINS_SENT'),
                gte(transactions.createdAt, dayAgo),
              ),
            );
          const sentToday = dailyRows.reduce(
            (acc, r) => acc + (r.amount < 0n ? -r.amount : r.amount),
            0n,
          );
          if (sentToday + amount > dailyLimit) {
            return {
              error: `Daily transfer limit of ${dailyLimit.toLocaleString('en-US')} coins exceeded.`,
              status: 400 as const,
            };
          }
        }

        // Lock both wallets in ascending user_id order to prevent deadlocks
        const firstId = Math.min(sender.id, receiver.id);
        const secondId = Math.max(sender.id, receiver.id);
        await tx.execute(sql`SELECT id FROM wallets WHERE user_id = ${firstId} FOR UPDATE`);
        await tx.execute(sql`SELECT id FROM wallets WHERE user_id = ${secondId} FOR UPDATE`);

        const [senderWallet] = await tx
          .select()
          .from(wallets)
          .where(eq(wallets.userId, sender.id));
        const [receiverWallet] = await tx
          .select()
          .from(wallets)
          .where(eq(wallets.userId, receiver.id));

        if (!senderWallet || senderWallet.availableBalance < amount) {
          return {
            error: 'Insufficient spendable coins to cover this transfer.',
            status: 400 as const,
          };
        }
        if (!receiverWallet) {
          return { error: 'Recipient wallet unavailable.', status: 400 as const };
        }

        const senderNewAvail = senderWallet.availableBalance - amount;
        const senderNewSent = senderWallet.coinsSent + amount;
        const receiverNewAvail = receiverWallet.availableBalance + netReceived;
        const receiverNewReceived = receiverWallet.coinsReceived + netReceived;

        const [updatedSenderWallet] = await tx
          .update(wallets)
          .set({
            availableBalance: senderNewAvail,
            coinsSent: senderNewSent,
            updatedAt: new Date(),
          })
          .where(eq(wallets.userId, sender.id))
          .returning();

        await tx
          .update(wallets)
          .set({
            availableBalance: receiverNewAvail,
            coinsReceived: receiverNewReceived,
            updatedAt: new Date(),
          })
          .where(eq(wallets.userId, receiver.id));

        await tx.insert(transactions).values({
          userId: sender.id,
          counterpartyId: receiver.id,
          type: 'COINS_SENT',
          amount: -netReceived,
          taxAmount: 0n,
          balanceAfter: senderNewAvail + tax,
          description: `Sent ${amount.toLocaleString('en-US')} coins to ${receiver.username}`,
          message: cleanMessage,
        });

        await tx.insert(transactions).values({
          userId: sender.id,
          counterpartyId: receiver.id,
          type: 'TRANSFER_TAX',
          amount: -tax,
          taxAmount: tax,
          balanceAfter: senderNewAvail,
          description: `0.3% transfer tax on gift to ${receiver.username}`,
        });

        await tx.insert(transactions).values({
          userId: receiver.id,
          counterpartyId: sender.id,
          type: 'COINS_RECEIVED',
          amount: netReceived,
          taxAmount: tax,
          balanceAfter: receiverNewAvail,
          description: `Received ${netReceived.toLocaleString('en-US')} coins from ${sender.username}`,
          message: cleanMessage,
        });

        await tx.insert(notifications).values({
          userId: receiver.id,
          type: 'COIN_GIFT',
          title: `You received ${netReceived.toLocaleString('en-US')} coins!`,
          body: cleanMessage
            ? `${sender.username} sent you ${netReceived.toLocaleString('en-US')} coins: "${cleanMessage}"`
            : `${sender.username} sent you a gift of ${netReceived.toLocaleString('en-US')} coins.`,
        });

        return {
          status: 200 as const,
          senderWallet: updatedSenderWallet,
          receiverUsername: receiver.username,
        };
      });

      if ('error' in result) {
        return res.status(result.status).json({ error: result.error });
      }

      return res.json({
        message: `Successfully sent ${netReceived.toLocaleString('en-US')} coins to ${result.receiverUsername} (${tax.toLocaleString('en-US')} coin tax).`,
        transfer: {
          sender: sender.username,
          receiver: result.receiverUsername,
          amount: amount.toString(),
          tax: tax.toString(),
          received: netReceived.toString(),
        },
        wallet: {
          availableBalance: result.senderWallet.availableBalance.toString(),
          lockedBalance: result.senderWallet.lockedBalance.toString(),
          totalBalance: (
            result.senderWallet.availableBalance + result.senderWallet.lockedBalance
          ).toString(),
          totalEarned: result.senderWallet.totalEarned.toString(),
          totalSpent: result.senderWallet.totalSpent.toString(),
          coinsReceived: result.senderWallet.coinsReceived.toString(),
          coinsSent: result.senderWallet.coinsSent.toString(),
        },
      });
    } catch (error) {
      console.error('Send coins error:', error);
      return res.status(500).json({ error: 'Unable to send coins.' });
    }
  },
);

// Leaderboard (global | weekly | monthly | creators)
router.get('/leaderboard', async (req, res) => {
  try {
    const tab = typeof req.query.tab === 'string' ? req.query.tab : 'global';

    const cutoffDate =
      tab === 'weekly'
        ? new Date(Date.now() - 7 * 24 * 3600_000)
        : tab === 'monthly'
          ? new Date(Date.now() - 30 * 24 * 3600_000)
          : null;

    let topIds: number[] = [];

    if (tab === 'creators') {
      const creatorRows = await db.execute(sql`
        SELECT u.id
        FROM users u
        LEFT JOIN (
          SELECT creator_id, COUNT(*)::int AS poll_count, COALESCE(SUM(total_votes), 0)::bigint AS poll_eng
          FROM polls
          WHERE status <> 'REMOVED'
          GROUP BY creator_id
        ) p ON p.creator_id = u.id
        WHERE u.status = 'ACTIVE'
        ORDER BY COALESCE(p.poll_count, 0) DESC, COALESCE(p.poll_eng, 0) DESC, u.id ASC
        LIMIT 50
      `);
      topIds = (creatorRows.rows as Array<{ id: number }>).map((r) => Number(r.id));
    } else if (cutoffDate) {
      const periodRows = await db.execute(sql`
        SELECT u.id
        FROM users u
        LEFT JOIN (
          SELECT user_id,
            COALESCE(SUM(CASE WHEN outcome = 'WON' AND payout_amount IS NOT NULL THEN payout_amount - stake_amount ELSE 0 END), 0)::numeric AS profit,
            COUNT(*) FILTER (WHERE outcome = 'WON')::int AS wins,
            COUNT(*) FILTER (WHERE outcome IN ('WON', 'LOST'))::int AS settled
          FROM votes
          WHERE created_at >= ${cutoffDate}
          GROUP BY user_id
        ) v ON v.user_id = u.id
        WHERE u.status = 'ACTIVE'
        ORDER BY COALESCE(v.profit, 0) DESC,
          CASE WHEN COALESCE(v.settled, 0) > 0 THEN ROUND(COALESCE(v.wins, 0)::numeric * 100 / v.settled) ELSE 0 END DESC,
          u.id ASC
        LIMIT 50
      `);
      topIds = (periodRows.rows as Array<{ id: number }>).map((r) => Number(r.id));
    } else {
      const globalRows = await db.execute(sql`
        SELECT u.id
        FROM users u
        LEFT JOIN wallets w ON w.user_id = u.id
        WHERE u.status = 'ACTIVE'
        ORDER BY COALESCE(w.available_balance, 0) + COALESCE(w.locked_balance, 0) DESC, u.id ASC
        LIMIT 50
      `);
      topIds = (globalRows.rows as Array<{ id: number }>).map((r) => Number(r.id));
    }

    if (topIds.length === 0) {
      return res.json({ tab, leaderboard: [] });
    }

    const [topUsers, topWallets, topVotes, topPolls] = await Promise.all([
      db.select().from(users).where(inArray(users.id, topIds)),
      db.select().from(wallets).where(inArray(wallets.userId, topIds)),
      cutoffDate
        ? db
            .select()
            .from(votes)
            .where(and(inArray(votes.userId, topIds), gte(votes.createdAt, cutoffDate)))
        : db.select().from(votes).where(inArray(votes.userId, topIds)),
      db
        .select({ id: polls.id, creatorId: polls.creatorId, totalVotes: polls.totalVotes })
        .from(polls)
        .where(and(inArray(polls.creatorId, topIds), ne(polls.status, 'REMOVED'))),
    ]);

    const walletMap = new Map(topWallets.map((w) => [w.userId, w]));

    const votesByUser = new Map<number, typeof topVotes>();
    for (const v of topVotes) {
      let list = votesByUser.get(v.userId);
      if (!list) {
        list = [];
        votesByUser.set(v.userId, list);
      }
      list.push(v);
    }

    const pollsByCreator = new Map<number, { count: number; engagement: number }>();
    for (const p of topPolls) {
      const prev = pollsByCreator.get(p.creatorId);
      if (prev) {
        prev.count += 1;
        prev.engagement += p.totalVotes;
      } else {
        pollsByCreator.set(p.creatorId, { count: 1, engagement: p.totalVotes });
      }
    }

    const entries = topUsers.map((u) => {
      const w = walletMap.get(u.id);
      const totalBalance = (w?.availableBalance ?? 0n) + (w?.lockedBalance ?? 0n);

      const userVotes = votesByUser.get(u.id) ?? [];
      let settledCount = 0;
      let wonCount = 0;
      let periodProfit = 0n;
      for (const v of userVotes) {
        if (v.outcome === 'WON') {
          settledCount += 1;
          wonCount += 1;
          if (v.payoutAmount) {
            periodProfit += v.payoutAmount - v.stakeAmount;
          }
        } else if (v.outcome === 'LOST') {
          settledCount += 1;
        }
      }
      const winRate = settledCount > 0 ? Math.round((wonCount / settledCount) * 100) : 0;

      const pollStats = pollsByCreator.get(u.id);
      const pollsCreated = pollStats?.count ?? 0;
      const pollEngagement = pollStats?.engagement ?? 0;

      return {
        user: serializePublicUser(u),
        totalBalance: totalBalance.toString(),
        periodScore: (tab === 'weekly' || tab === 'monthly' ? periodProfit : totalBalance).toString(),
        winRate,
        totalVotes: userVotes.length,
        pollsCreated,
        pollEngagement,
      };
    });

    entries.sort((a, b) => {
      if (tab === 'creators') {
        return (
          b.pollsCreated - a.pollsCreated ||
          b.pollEngagement - a.pollEngagement
        );
      }
      if (tab === 'weekly' || tab === 'monthly') {
        const diff = BigInt(b.periodScore) - BigInt(a.periodScore);
        if (diff !== 0n) return diff > 0n ? 1 : -1;
        return b.winRate - a.winRate;
      }
      const diff = BigInt(b.totalBalance) - BigInt(a.totalBalance);
      if (diff !== 0n) return diff > 0n ? 1 : -1;
      return b.winRate - a.winRate;
    });

    return res.json({
      tab,
      leaderboard: entries.slice(0, 50).map((item, index) => ({
        rank: index + 1,
        ...item,
      })),
    });
  } catch (error) {
    console.error('Leaderboard error:', error);
    return res.status(500).json({ error: 'Unable to load leaderboard.' });
  }
});

// Public user profile (never exposes email, password, or DOB)
router.get('/users/:username', async (req: AuthRequest, res) => {
  try {
    const username = req.params.username.trim();
    const [target] = await db
      .select()
      .from(users)
      .where(sql`LOWER(${users.username}) = ${username.toLowerCase()}`);

    if (!target || target.status === 'BANNED') {
      return res.status(404).json({ error: 'User profile not found.' });
    }

    const [
      wallet,
      userPolls,
      userVotes,
      userSentTx,
      userPolyBets,
      userHoldings,
      allAssets,
      userMarketPreds,
      customAchRows,
      topThreeResult,
      followerCountRows,
      followingCountRows,
    ] = await Promise.all([
      db.select().from(wallets).where(eq(wallets.userId, target.id)),
      db
        .select()
        .from(polls)
        .where(and(eq(polls.creatorId, target.id), ne(polls.status, 'REMOVED')))
        .orderBy(desc(polls.createdAt))
        .limit(20),
      db.select().from(votes).where(eq(votes.userId, target.id)),
      db
        .select({ id: transactions.id })
        .from(transactions)
        .where(and(eq(transactions.userId, target.id), eq(transactions.type, 'COINS_SENT')))
        .limit(1),
      db
        .select({ id: polymarketBets.id, stakeAmount: polymarketBets.stakeAmount })
        .from(polymarketBets)
        .where(eq(polymarketBets.userId, target.id)),
      db.select().from(marketHoldings).where(eq(marketHoldings.userId, target.id)),
      db.select().from(marketAssets),
      db
        .select({ stakeAmount: marketPredictions.stakeAmount })
        .from(marketPredictions)
        .where(eq(marketPredictions.userId, target.id)),
      db
        .select()
        .from(userAchievements)
        .where(eq(userAchievements.userId, target.id))
        .orderBy(desc(userAchievements.createdAt)),
      db.execute(sql`
        SELECT u.id
        FROM users u
        LEFT JOIN wallets w ON w.user_id = u.id
        WHERE u.status = 'ACTIVE'
        ORDER BY COALESCE(w.available_balance, 0) + COALESCE(w.locked_balance, 0) DESC, u.id ASC
        LIMIT 3
      `),
      db
        .select({ count: sql<number>`COUNT(*)::int` })
        .from(userFollows)
        .where(eq(userFollows.followingId, target.id)),
      db
        .select({ count: sql<number>`COUNT(*)::int` })
        .from(userFollows)
        .where(eq(userFollows.followerId, target.id)),
    ]);

    const assetMap = new Map(allAssets.map((a) => [a.symbol, a]));
    let cryptoWalletValueCoins = 0n;
    let cryptoInvestedCoins = 0n;
    const cryptoHoldings = userHoldings
      .filter((h) => Number(h.units) > 0.000001)
      .map((h) => {
        const asset = assetMap.get(h.symbol);
        const priceNum = asset ? Number(asset.price) : 0;
        const currentValueNum = Math.max(0, Math.floor(Number(h.units) * priceNum));
        const currentValueBig = BigInt(currentValueNum);
        cryptoWalletValueCoins += currentValueBig;
        cryptoInvestedCoins += h.costBasisCoins;
        return {
          symbol: h.symbol,
          name: asset?.name || h.symbol,
          network: asset?.network || 'CoinChain',
          units: h.units,
          currentValueCoins: currentValueBig.toString(),
          costBasisCoins: h.costBasisCoins.toString(),
        };
      })
      .sort((a, b) => {
        const diff = BigInt(b.currentValueCoins) - BigInt(a.currentValueCoins);
        return diff > 0n ? 1 : diff < 0n ? -1 : 0;
      });

    const cryptoPnlCoins = cryptoWalletValueCoins - cryptoInvestedCoins;
    const walletAvail = wallet[0]?.availableBalance ?? 0n;
    const walletLocked = wallet[0]?.lockedBalance ?? 0n;
    const totalNetWorthCoins = walletAvail + walletLocked + cryptoWalletValueCoins;

    const pollStakedTotal = userVotes.reduce((acc, v) => acc + v.stakeAmount, 0n);
    const polyStakedTotal = userPolyBets.reduce((acc, b) => acc + b.stakeAmount, 0n);
    const marketPredStakedTotal = userMarketPreds.reduce((acc, p) => acc + p.stakeAmount, 0n);
    const pollsAndMarketsInvestedCoins = pollStakedTotal + polyStakedTotal + marketPredStakedTotal;
    const totalInvestedCoins = cryptoInvestedCoins + pollsAndMarketsInvestedCoins;

    // Compute global wealth rank across ACTIVE accounts; expose placement ONLY for Top 3
    const topThreeIds = (topThreeResult.rows as Array<{ id: number }>).map((r) => Number(r.id));
    const rankIndex = topThreeIds.indexOf(target.id);
    const exactRank = rankIndex >= 0 ? rankIndex + 1 : null;
    const placementRank: 1 | 2 | 3 | null =
      exactRank === 1 || exactRank === 2 || exactRank === 3 ? exactRank : null;
    const placementLabel: 'First Place' | 'Second Place' | 'Third Place' | null =
      placementRank === 1
        ? 'First Place'
        : placementRank === 2
          ? 'Second Place'
          : placementRank === 3
            ? 'Third Place'
            : null;

    const settled = userVotes.filter((v) => v.outcome === 'WON' || v.outcome === 'LOST');
    const wins = userVotes.filter((v) => v.outcome === 'WON');
    const winPercentage = settled.length > 0 ? Math.round((wins.length / settled.length) * 100) : 0;

    const achievements: Array<{
      id: string;
      dbId?: number;
      label: string;
      description: string;
      accentColor?: string;
      isCustom?: boolean;
      grantedAt?: string;
    }> = [];
    const seenIds = new Set<string>();
    const pushAch = (ach: (typeof achievements)[number]) => {
      if (seenIds.has(ach.id)) return;
      seenIds.add(ach.id);
      achievements.push(ach);
    };

    // Owner-granted custom/special achievements first (so Owner-edited descriptions take precedence)
    for (const row of customAchRows) {
      pushAch({
        id: row.badgeKey,
        dbId: row.id,
        label: row.label,
        description: row.description,
        accentColor: row.accentColor,
        isCustom: true,
        grantedAt: row.createdAt.toISOString(),
      });
    }

    if (target.role === 'OWNER') {
      pushAch({
        id: 'owner',
        label: 'Owner',
        description: 'Official CoinPoll Platform Owner & Master Steward',
        accentColor: '#F59E0B',
      });
    }
    if (exactRank === 1) {
      pushAch({
        id: 'richest',
        label: 'Richest',
        description: '#1 Richest Coin Holder on CoinPoll',
        accentColor: '#10B981',
      });
    }
    if (target.emailVerified) {
      pushAch({
        id: 'verified',
        label: 'Verified Member',
        description: 'Completed email verification on CoinPoll',
      });
    }
    if (userVotes.length >= 1) {
      pushAch({
        id: 'first_vote',
        label: 'First Prediction',
        description: 'Placed a coin-backed vote on a community poll',
      });
    }
    if (userPolls.length >= 1) {
      pushAch({
        id: 'poll_creator',
        label: 'Poll Pioneer',
        description: 'Created a live community poll',
      });
    }
    if (userPolyBets.length >= 1) {
      pushAch({
        id: 'polymarket_trader',
        label: 'Polymarket Predictor',
        description: 'Staked coins on a Polymarket YES/NO outcome',
        accentColor: '#3B82F6',
      });
    }
    if (wins.length >= 1) {
      pushAch({
        id: 'winner',
        label: 'Sharp Predictor',
        description: 'Won a coin pool payout from a closed poll',
      });
    }
    if (userSentTx.length >= 1) {
      pushAch({
        id: 'gifter',
        label: 'Generous Gifter',
        description: 'Sent coins to another community member',
      });
    }
    if (target.dailyStreak >= 3) {
      pushAch({
        id: 'streak',
        label: 'Consistent Streaker',
        description: 'Maintained a 3+ day login reward streak',
      });
    }

    let isBlocked = false;
    let isFollowing = false;
    let followsYou = false;
    if (req.currentUser && req.currentUser.id !== target.id) {
      const [blocks, followRows] = await Promise.all([
        db
          .select()
          .from(userBlocks)
          .where(
            and(eq(userBlocks.blockerId, req.currentUser.id), eq(userBlocks.blockedId, target.id)),
          ),
        db
          .select()
          .from(userFollows)
          .where(
            or(
              and(
                eq(userFollows.followerId, req.currentUser.id),
                eq(userFollows.followingId, target.id),
              ),
              and(
                eq(userFollows.followerId, target.id),
                eq(userFollows.followingId, req.currentUser.id),
              ),
            ),
          ),
      ]);
      isBlocked = blocks.length > 0;
      isFollowing = followRows.some(
        (f) => f.followerId === req.currentUser!.id && f.followingId === target.id,
      );
      followsYou = followRows.some(
        (f) => f.followerId === target.id && f.followingId === req.currentUser!.id,
      );
    }

    return res.json({
      profile: {
        ...serializePublicUser(target),
        status: target.status as 'ACTIVE' | 'SUSPENDED' | 'BANNED',
        dailyStreak: target.dailyStreak,
        profilePublic: target.profilePublic,
        totalPollsCreated: userPolls.length,
        totalVotes: userVotes.length,
        totalCoinsEarned: (wallet[0]?.totalEarned ?? 0n).toString(),
        walletAvailableCoins: walletAvail.toString(),
        walletLockedCoins: walletLocked.toString(),
        cryptoWalletValueCoins: cryptoWalletValueCoins.toString(),
        cryptoInvestedCoins: cryptoInvestedCoins.toString(),
        cryptoPnlCoins: cryptoPnlCoins.toString(),
        totalNetWorthCoins: totalNetWorthCoins.toString(),
        pollsAndMarketsInvestedCoins: pollsAndMarketsInvestedCoins.toString(),
        totalInvestedCoins: totalInvestedCoins.toString(),
        cryptoHoldings,
        winPercentage,
        placementRank,
        placementLabel,
        achievements,
        isBlocked,
        followersCount: followerCountRows[0]?.count ?? 0,
        followingCount: followingCountRows[0]?.count ?? 0,
        isFollowing,
        followsYou,
        recentPolls: userPolls.map((p) => ({
          id: p.id,
          question: p.question,
          category: p.category,
          status: p.status,
          totalVotes: p.totalVotes,
          totalPool: p.totalPool.toString(),
          createdAt: p.createdAt.toISOString(),
        })),
      },
    });
  } catch (error) {
    console.error('Profile error:', error);
    return res.status(500).json({ error: 'Unable to load user profile.' });
  }
});

// Update own profile & settings
router.patch('/profile', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = req.currentUser!;
    const { username, avatarUrl, bio, profilePublic, themePreference } = req.body ?? {};

    const updates: Partial<typeof users.$inferInsert> = {};

    if (typeof username === 'string' && username.trim() !== user.username) {
      const clean = username.trim();
      if (user.role === 'OWNER') {
        return res.status(403).json({ error: 'Main Owner username cannot be changed.' });
      }
      if (clean.length < 3 || clean.length > 24 || !/^[a-zA-Z0-9_]+$/.test(clean)) {
        return res.status(400).json({
          error: 'Username must be 3–24 characters using letters, numbers, and underscores.',
        });
      }
      if (['owner', 'admin', 'administrator', 'root', 'system'].includes(clean.toLowerCase())) {
        return res.status(403).json({ error: 'This username is reserved.' });
      }
      if (
        user.usernameLastChangedAt &&
        Date.now() - user.usernameLastChangedAt.getTime() < 7 * 24 * 3600_000
      ) {
        return res.status(400).json({ error: 'You can only change your username once every 7 days.' });
      }
      const conflict = await db
        .select({ id: users.id })
        .from(users)
        .where(sql`LOWER(${users.username}) = ${clean.toLowerCase()}`);
      if (conflict.length > 0 && conflict[0].id !== user.id) {
        return res.status(409).json({ error: 'Username is already taken.' });
      }
      updates.username = clean;
      updates.usernameLastChangedAt = new Date();
    }

    if (typeof avatarUrl === 'string') {
      const trimmed = avatarUrl.trim();
      if (!validateSafeUrl(trimmed)) {
        return res.status(400).json({ error: 'Invalid profile picture URL.' });
      }
      updates.avatarUrl = trimmed;
    }

    if (typeof bio === 'string') {
      const check = bio.trim() ? filterContent(bio) : { ok: true };
      if (!check.ok) return res.status(400).json({ error: check.reason });
      updates.bio = bio.trim().slice(0, 280);
    }

    if (typeof profilePublic === 'boolean') {
      updates.profilePublic = profilePublic;
    }

    if (themePreference === 'dark' || themePreference === 'light') {
      updates.themePreference = themePreference;
    }

    const [updated] =
      Object.keys(updates).length > 0
        ? await db.update(users).set(updates).where(eq(users.id, user.id)).returning()
        : [user];

    const [wallet] = await db.select().from(wallets).where(eq(wallets.userId, user.id));
    return res.json({ user: serializeOwnUser(updated, wallet) });
  } catch (error) {
    console.error('Update profile error:', error);
    return res.status(500).json({ error: 'Unable to update profile.' });
  }
});

// Block/unblock user
router.post('/users/:username/block', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = req.currentUser!;
    const [target] = await db
      .select()
      .from(users)
      .where(sql`LOWER(${users.username}) = ${req.params.username.trim().toLowerCase()}`);

    if (!target) return res.status(404).json({ error: 'User not found.' });
    if (target.id === user.id) return res.status(400).json({ error: 'Cannot block yourself.' });

    const existing = await db
      .select()
      .from(userBlocks)
      .where(and(eq(userBlocks.blockerId, user.id), eq(userBlocks.blockedId, target.id)));

    if (existing.length > 0) {
      await db.delete(userBlocks).where(eq(userBlocks.id, existing[0].id));
      return res.json({ blocked: false });
    }

    await db.insert(userBlocks).values({ blockerId: user.id, blockedId: target.id });
    return res.json({ blocked: true });
  } catch (error) {
    console.error('Block user error:', error);
    return res.status(500).json({ error: 'Unable to update block list.' });
  }
});

// Notifications
router.get('/notifications', requireAuth, async (req: AuthRequest, res) => {
  try {
    const rows = await db
      .select()
      .from(notifications)
      .where(eq(notifications.userId, req.currentUser!.id))
      .orderBy(desc(notifications.createdAt))
      .limit(50);

    const unreadCount = rows.filter((n) => !n.isRead).length;
    return res.json({
      unreadCount,
      notifications: rows.map((n) => ({
        id: n.id,
        type: n.type,
        title: n.title,
        body: n.body,
        linkPollId: n.linkPollId,
        isRead: n.isRead,
        createdAt: n.createdAt.toISOString(),
      })),
    });
  } catch (error) {
    console.error('Notifications error:', error);
    return res.status(500).json({ error: 'Unable to load notifications.' });
  }
});

router.post('/notifications/read', requireAuth, async (req: AuthRequest, res) => {
  try {
    const { notificationId } = req.body ?? {};
    if (typeof notificationId === 'number') {
      await db
        .update(notifications)
        .set({ isRead: true })
        .where(
          and(
            eq(notifications.id, notificationId),
            eq(notifications.userId, req.currentUser!.id),
          ),
        );
    } else {
      await db
        .update(notifications)
        .set({ isRead: true })
        .where(eq(notifications.userId, req.currentUser!.id));
    }
    return res.json({ ok: true });
  } catch (error) {
    console.error('Mark notification read error:', error);
    return res.status(500).json({ error: 'Unable to update notifications.' });
  }
});

export default router;
