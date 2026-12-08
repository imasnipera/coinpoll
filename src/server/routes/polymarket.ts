import { Router } from 'express';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  notifications,
  polymarketBets,
  polymarketMarkets,
  transactions,
  users,
  wallets,
} from '../../db/schema.ts';
import { filterContent, parsePositiveBigInt } from '../crypto.ts';
import { type AuthRequest, rateLimit, requireVerified } from '../middleware.ts';
import { serializeOwnUser, serializePublicUser } from '../serializers.ts';

const router = Router();

export const POLYMARKET_CATEGORIES = [
  'Crypto',
  'Technology',
  'Economy',
  'Gaming',
  'Sports',
  'World',
  'General',
];

function canCreatePolymarket(user: AuthRequest['currentUser']): boolean {
  if (!user) return false;
  return user.role === 'OWNER' || user.role === 'SUB_OWNER' || user.isBot;
}

function canResolvePolymarket(user: AuthRequest['currentUser']): boolean {
  if (!user) return false;
  if (user.role === 'OWNER' && user.mustChangePassword) return false;
  return user.role === 'OWNER' || user.role === 'SUB_OWNER';
}

async function hydratePolymarkets(
  rows: Array<typeof polymarketMarkets.$inferSelect>,
  currentUserId?: number,
) {
  if (rows.length === 0) return [];

  const marketIds = rows.map((m) => m.id);
  const creatorIds = Array.from(new Set(rows.map((m) => m.creatorId)));

  const [creatorsList, allBets] = await Promise.all([
    db.select().from(users).where(inArray(users.id, creatorIds)),
    db
      .select()
      .from(polymarketBets)
      .where(inArray(polymarketBets.marketId, marketIds))
      .orderBy(desc(polymarketBets.createdAt)),
  ]);

  const creatorMap = new Map(creatorsList.map((u) => [u.id, serializePublicUser(u)]));
  const betsByMarket = new Map<number, typeof allBets>();
  for (const b of allBets) {
    const arr = betsByMarket.get(b.marketId) ?? [];
    arr.push(b);
    betsByMarket.set(b.marketId, arr);
  }

  return rows.map((m) => {
    const marketBets = betsByMarket.get(m.id) ?? [];
    const totalPool = m.yesPoolCoins + m.noPoolCoins;
    const yesPct =
      totalPool > 0n ? Number((m.yesPoolCoins * 1000n) / totalPool) / 10 : 50;
    const noPct = Number((100 - yesPct).toFixed(1));

    const myBets = currentUserId ? marketBets.filter((b) => b.userId === currentUserId) : [];
    const userYesStake = myBets
      .filter((b) => b.side === 'YES')
      .reduce((acc, b) => acc + b.stakeAmount, 0n);
    const userNoStake = myBets
      .filter((b) => b.side === 'NO')
      .reduce((acc, b) => acc + b.stakeAmount, 0n);

    return {
      id: m.id,
      question: m.question,
      description: m.description,
      category: m.category,
      status: m.status,
      resolvedOutcome: m.resolvedOutcome,
      yesPoolCoins: m.yesPoolCoins.toString(),
      noPoolCoins: m.noPoolCoins.toString(),
      totalPoolCoins: totalPool.toString(),
      totalBets: m.totalBets,
      yesPct,
      noPct,
      closesAt: m.closesAt.toISOString(),
      resolvedAt: m.resolvedAt ? m.resolvedAt.toISOString() : null,
      createdAt: m.createdAt.toISOString(),
      creator: creatorMap.get(m.creatorId) ?? null,
      userYesStake: userYesStake.toString(),
      userNoStake: userNoStake.toString(),
      userBets: myBets.slice(0, 10).map((b) => ({
        id: b.id,
        side: b.side,
        stakeAmount: b.stakeAmount.toString(),
        payoutAmount: b.payoutAmount ? b.payoutAmount.toString() : null,
        outcome: b.outcome,
        createdAt: b.createdAt.toISOString(),
      })),
    };
  });
}

// List Polymarket prediction markets (public/authenticated readable)
router.get('/polymarket/markets', async (req: AuthRequest, res) => {
  try {
    const statusParam = typeof req.query.status === 'string' ? req.query.status.toUpperCase() : 'ALL';
    const categoryParam = typeof req.query.category === 'string' ? req.query.category.trim() : 'ALL';
    const searchParam = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';

    const whereConditions = [];
    if (statusParam === 'OPEN' || statusParam === 'RESOLVED' || statusParam === 'CANCELLED') {
      whereConditions.push(eq(polymarketMarkets.status, statusParam));
    }

    let rows = await db
      .select()
      .from(polymarketMarkets)
      .where(whereConditions.length > 0 ? and(...whereConditions) : undefined)
      .orderBy(desc(polymarketMarkets.createdAt))
      .limit(100);

    if (categoryParam && categoryParam !== 'ALL') {
      rows = rows.filter((r) => r.category.toLowerCase() === categoryParam.toLowerCase());
    }
    if (searchParam) {
      rows = rows.filter(
        (r) =>
          r.question.toLowerCase().includes(searchParam) ||
          r.description.toLowerCase().includes(searchParam),
      );
    }

    const markets = await hydratePolymarkets(rows, req.currentUser?.id);
    return res.json({
      markets,
      categories: POLYMARKET_CATEGORIES,
      canCreateMarkets: canCreatePolymarket(req.currentUser),
      canResolveMarkets: canResolvePolymarket(req.currentUser),
    });
  } catch (error) {
    console.error('List polymarkets error:', error);
    return res.status(500).json({ error: 'Unable to load Polymarket markets.' });
  }
});

// Create a Polymarket prediction market — STRICTLY Bots, Admins (SUB_OWNER), and Owner ONLY
router.post(
  '/polymarket/markets',
  requireVerified,
  rateLimit('polymarket_create', 20, 60_000),
  async (req: AuthRequest, res) => {
    try {
      const user = req.currentUser!;
      if (!canCreatePolymarket(user)) {
        return res.status(403).json({
          error:
            'Only Admins, the Owner, or platform bots can publish Polymarket prediction markets.',
        });
      }

      const { question, description, category, durationHours } = req.body ?? {};
      if (typeof question !== 'string' || question.trim().length < 8 || question.trim().length > 240) {
        return res.status(400).json({ error: 'Question must be between 8 and 240 characters.' });
      }
      const qCheck = filterContent(question);
      if (!qCheck.ok) return res.status(400).json({ error: qCheck.reason });

      const cleanDesc = typeof description === 'string' ? description.trim().slice(0, 500) : '';
      if (cleanDesc) {
        const dCheck = filterContent(cleanDesc);
        if (!dCheck.ok) return res.status(400).json({ error: dCheck.reason });
      }

      const cleanCat =
        typeof category === 'string' && POLYMARKET_CATEGORIES.includes(category)
          ? category
          : 'Crypto';

      const hours = Number(durationHours || 24);
      if (!Number.isFinite(hours) || hours < 1 || hours > 720) {
        return res.status(400).json({ error: 'Duration must be between 1 and 720 hours.' });
      }

      const closesAt = new Date(Date.now() + Math.round(hours * 3600_000));
      const [created] = await db
        .insert(polymarketMarkets)
        .values({
          creatorId: user.id,
          question: question.trim(),
          description: cleanDesc,
          category: cleanCat,
          status: 'OPEN',
          closesAt,
        })
        .returning();

      const [hydrated] = await hydratePolymarkets([created], user.id);
      return res.status(201).json({ market: hydrated });
    } catch (error) {
      console.error('Create polymarket error:', error);
      return res.status(500).json({ error: 'Unable to create Polymarket market.' });
    }
  },
);

// Place YES / NO Coin Stake on an open Polymarket market (all verified users can participate)
router.post(
  '/polymarket/markets/:id/bet',
  requireVerified,
  rateLimit('polymarket_bet', 40, 60_000),
  async (req: AuthRequest, res) => {
    try {
      const user = req.currentUser!;
      const marketId = Number(req.params.id);
      if (!Number.isInteger(marketId) || marketId <= 0) {
        return res.status(400).json({ error: 'Invalid market ID.' });
      }

      const { side, amount: rawAmount } = req.body ?? {};
      if (side !== 'YES' && side !== 'NO') {
        return res.status(400).json({ error: 'Side must be YES or NO.' });
      }
      const stake = parsePositiveBigInt(rawAmount);
      if (!stake) {
        return res.status(400).json({ error: 'Stake must be a positive whole number of coins.' });
      }

      const result = await db.transaction(async (tx) => {
        await tx.execute(sql`SELECT id FROM polymarket_markets WHERE id = ${marketId} FOR UPDATE`);
        const [market] = await tx
          .select()
          .from(polymarketMarkets)
          .where(eq(polymarketMarkets.id, marketId));

        if (!market) {
          return { error: 'Prediction market not found.', status: 404 as const };
        }
        if (market.status !== 'OPEN') {
          return { error: 'This prediction market is already closed.', status: 400 as const };
        }
        if (market.closesAt <= new Date()) {
          return { error: 'Betting time for this market has ended.', status: 400 as const };
        }

        await tx.execute(sql`SELECT id FROM wallets WHERE user_id = ${user.id} FOR UPDATE`);
        const [wallet] = await tx.select().from(wallets).where(eq(wallets.userId, user.id));
        if (!wallet || wallet.availableBalance < stake) {
          return { error: 'Insufficient available coin balance.', status: 400 as const };
        }

        const newAvail = wallet.availableBalance - stake;
        const [updatedWallet] = await tx
          .update(wallets)
          .set({
            availableBalance: newAvail,
            lockedBalance: wallet.lockedBalance + stake,
            totalSpent: wallet.totalSpent + stake,
            updatedAt: new Date(),
          })
          .where(eq(wallets.userId, user.id))
          .returning();

        const [updatedMarket] = await tx
          .update(polymarketMarkets)
          .set({
            yesPoolCoins: side === 'YES' ? market.yesPoolCoins + stake : market.yesPoolCoins,
            noPoolCoins: side === 'NO' ? market.noPoolCoins + stake : market.noPoolCoins,
            totalBets: market.totalBets + 1,
          })
          .where(eq(polymarketMarkets.id, market.id))
          .returning();

        await tx.insert(polymarketBets).values({
          marketId: market.id,
          userId: user.id,
          side,
          stakeAmount: stake,
          outcome: 'PENDING',
        });

        await tx.insert(transactions).values({
          userId: user.id,
          type: 'POLYMARKET_BET',
          amount: -stake,
          taxAmount: 0n,
          balanceAfter: newAvail,
          description: `Polymarket ${side} stake (${stake.toLocaleString('en-US')} coins): ${market.question.slice(0, 60)}`,
        });

        return { status: 201 as const, market: updatedMarket, wallet: updatedWallet };
      });

      if ('error' in result) {
        return res.status(result.status).json({ error: result.error });
      }

      const [hydrated] = await hydratePolymarkets([result.market], user.id);
      return res.status(201).json({
        market: hydrated,
        wallet: serializeOwnUser(user, result.wallet).wallet,
      });
    } catch (error) {
      console.error('Polymarket bet error:', error);
      return res.status(500).json({ error: 'Unable to place Polymarket bet.' });
    }
  },
);

// Resolve or cancel a Polymarket prediction market — Owner / Admin (SUB_OWNER) ONLY
router.post(
  '/polymarket/markets/:id/resolve',
  requireVerified,
  rateLimit('polymarket_resolve', 20, 60_000),
  async (req: AuthRequest, res) => {
    try {
      const user = req.currentUser!;
      if (!canResolvePolymarket(user)) {
        return res.status(403).json({
          error: 'Only Admins or the Owner can resolve Polymarket prediction markets.',
        });
      }

      const marketId = Number(req.params.id);
      if (!Number.isInteger(marketId) || marketId <= 0) {
        return res.status(400).json({ error: 'Invalid market ID.' });
      }

      const { outcome } = req.body ?? {};
      if (outcome !== 'YES' && outcome !== 'NO' && outcome !== 'CANCEL') {
        return res.status(400).json({ error: 'Outcome must be YES, NO, or CANCEL.' });
      }

      const result = await db.transaction(async (tx) => {
        await tx.execute(sql`SELECT id FROM polymarket_markets WHERE id = ${marketId} FOR UPDATE`);
        const [market] = await tx
          .select()
          .from(polymarketMarkets)
          .where(eq(polymarketMarkets.id, marketId));

        if (!market) {
          return { error: 'Prediction market not found.', status: 404 as const };
        }
        if (market.status !== 'OPEN') {
          return { error: 'Market is already resolved or cancelled.', status: 400 as const };
        }

        const betsList = await tx
          .select()
          .from(polymarketBets)
          .where(and(eq(polymarketBets.marketId, market.id), eq(polymarketBets.outcome, 'PENDING')));

        const winningPool = outcome === 'YES' ? market.yesPoolCoins : market.noPoolCoins;
        const losingPool = outcome === 'YES' ? market.noPoolCoins : market.yesPoolCoins;
        const totalPool = market.yesPoolCoins + market.noPoolCoins;
        const isRefund = outcome === 'CANCEL' || winningPool === 0n || losingPool === 0n;

        const involvedUserIds = Array.from(new Set(betsList.map((b) => b.userId)));
        if (involvedUserIds.length > 0) {
          await tx.execute(
            sql`SELECT id FROM wallets WHERE user_id IN (${sql.join(
              involvedUserIds.map((id) => sql`${id}`),
              sql`, `,
            )}) FOR UPDATE`,
          );
        }

        const walletRows =
          involvedUserIds.length > 0
            ? await tx.select().from(wallets).where(inArray(wallets.userId, involvedUserIds))
            : [];
        const walletMap = new Map(walletRows.map((w) => [w.userId, { ...w }]));

        const userDocs =
          involvedUserIds.length > 0
            ? await tx
                .select({ id: users.id, isBot: users.isBot })
                .from(users)
                .where(inArray(users.id, involvedUserIds))
            : [];
        const botSet = new Set(userDocs.filter((u) => u.isBot).map((u) => u.id));

        if (isRefund) {
          for (const b of betsList) {
            const w = walletMap.get(b.userId);
            if (w) {
              w.lockedBalance = w.lockedBalance >= b.stakeAmount ? w.lockedBalance - b.stakeAmount : 0n;
              w.availableBalance += b.stakeAmount;
              w.totalSpent = w.totalSpent >= b.stakeAmount ? w.totalSpent - b.stakeAmount : 0n;

              await tx
                .update(wallets)
                .set({
                  availableBalance: w.availableBalance,
                  lockedBalance: w.lockedBalance,
                  totalSpent: w.totalSpent,
                  updatedAt: new Date(),
                })
                .where(eq(wallets.userId, b.userId));

              await tx.insert(transactions).values({
                userId: b.userId,
                type: 'POLYMARKET_REFUND',
                amount: b.stakeAmount,
                taxAmount: 0n,
                balanceAfter: w.availableBalance,
                description: `Polymarket refund (${outcome}): ${market.question.slice(0, 60)}`,
              });

              if (!botSet.has(b.userId)) {
                await tx.insert(notifications).values({
                  userId: b.userId,
                  type: 'POLYMARKET_RESOLVED',
                  title: 'Polymarket stake refunded',
                  body: `Your ${b.stakeAmount.toLocaleString('en-US')} coins on "${market.question.slice(0, 50)}" were refunded.`,
                });
              }
            }

            await tx
              .update(polymarketBets)
              .set({ outcome: 'REFUNDED', payoutAmount: b.stakeAmount })
              .where(eq(polymarketBets.id, b.id));
          }
        } else {
          const winners = betsList.filter((b) => b.side === outcome);
          const losers = betsList.filter((b) => b.side !== outcome);

          let distributed = 0n;
          const payouts = winners.map((b) => {
            const num = totalPool * b.stakeAmount;
            const share = num / winningPool;
            const rem = num % winningPool;
            distributed += share;
            return { bet: b, share, rem };
          });

          let leftover = totalPool - distributed;
          payouts.sort((a, b) => (b.rem > a.rem ? 1 : b.rem < a.rem ? -1 : 0));
          for (const item of payouts) {
            if (leftover <= 0n) break;
            item.share += 1n;
            leftover -= 1n;
          }

          for (const { bet, share } of payouts) {
            const w = walletMap.get(bet.userId);
            if (w) {
              w.lockedBalance =
                w.lockedBalance >= bet.stakeAmount ? w.lockedBalance - bet.stakeAmount : 0n;
              w.availableBalance += share;
              w.totalEarned += share;

              await tx
                .update(wallets)
                .set({
                  availableBalance: w.availableBalance,
                  lockedBalance: w.lockedBalance,
                  totalEarned: w.totalEarned,
                  updatedAt: new Date(),
                })
                .where(eq(wallets.userId, bet.userId));

              await tx.insert(transactions).values({
                userId: bet.userId,
                type: 'POLYMARKET_WIN',
                amount: share,
                taxAmount: 0n,
                balanceAfter: w.availableBalance,
                description: `Polymarket ${outcome} win (+${share.toLocaleString('en-US')} coins): ${market.question.slice(0, 55)}`,
              });

              if (!botSet.has(bet.userId)) {
                await tx.insert(notifications).values({
                  userId: bet.userId,
                  type: 'POLYMARKET_RESOLVED',
                  title: `Polymarket Won (${outcome})!`,
                  body: `You won ${share.toLocaleString('en-US')} coins on "${market.question.slice(0, 55)}".`,
                });
              }
            }

            await tx
              .update(polymarketBets)
              .set({ outcome: 'WON', payoutAmount: share })
              .where(eq(polymarketBets.id, bet.id));
          }

          for (const bet of losers) {
            const w = walletMap.get(bet.userId);
            if (w) {
              w.lockedBalance =
                w.lockedBalance >= bet.stakeAmount ? w.lockedBalance - bet.stakeAmount : 0n;

              await tx
                .update(wallets)
                .set({
                  lockedBalance: w.lockedBalance,
                  updatedAt: new Date(),
                })
                .where(eq(wallets.userId, bet.userId));

              if (!botSet.has(bet.userId)) {
                await tx.insert(notifications).values({
                  userId: bet.userId,
                  type: 'POLYMARKET_RESOLVED',
                  title: `Polymarket Resolved (${outcome})`,
                  body: `"${market.question.slice(0, 55)}" resolved ${outcome}.`,
                });
              }
            }

            await tx
              .update(polymarketBets)
              .set({ outcome: 'LOST', payoutAmount: 0n })
              .where(eq(polymarketBets.id, bet.id));
          }
        }

        const [resolvedMarket] = await tx
          .update(polymarketMarkets)
          .set({
            status: outcome === 'CANCEL' ? 'CANCELLED' : 'RESOLVED',
            resolvedOutcome: outcome === 'CANCEL' ? null : outcome,
            resolvedAt: new Date(),
          })
          .where(eq(polymarketMarkets.id, market.id))
          .returning();

        const [myWallet] = await tx.select().from(wallets).where(eq(wallets.userId, user.id));
        return { status: 200 as const, market: resolvedMarket, wallet: myWallet };
      });

      if ('error' in result) {
        return res.status(result.status).json({ error: result.error });
      }

      const [hydrated] = await hydratePolymarkets([result.market], user.id);
      return res.json({
        market: hydrated,
        wallet: serializeOwnUser(user, result.wallet).wallet,
      });
    } catch (error) {
      console.error('Resolve polymarket error:', error);
      return res.status(500).json({ error: 'Unable to resolve Polymarket market.' });
    }
  },
);

export default router;
