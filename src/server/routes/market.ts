import { Router } from 'express';
import { desc, eq } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  marketAssets,
  marketHoldings,
  marketPredictions,
  transactions,
  wallets,
} from '../../db/schema.ts';
import { sql } from 'drizzle-orm';
import { parsePositiveBigInt } from '../crypto.ts';
import {
  executeMarketBuyOrder,
  executeMarketSellOrder,
  loadSerializedMarketAssets,
  settleExpiredPredictions,
} from '../market-engine.ts';
import { broadcastMarketTick } from '../market-ws.ts';
import { type AuthRequest, rateLimit, requireAdult18Plus, requireAuth } from '../middleware.ts';
import { serializeOwnUser } from '../serializers.ts';

const router = Router();

function serializePrediction(p: typeof marketPredictions.$inferSelect) {
  return {
    id: p.id,
    symbol: p.symbol,
    direction: p.direction,
    stakeAmount: p.stakeAmount.toString(),
    entryPrice: p.entryPrice,
    exitPrice: p.exitPrice,
    durationSec: p.durationSec,
    status: p.status,
    payoutAmount: p.payoutAmount.toString(),
    resolvesAt: p.resolvesAt.toISOString(),
    resolvedAt: p.resolvedAt?.toISOString() ?? null,
    createdAt: p.createdAt.toISOString(),
  };
}

// Live simulated market feed (readable to authenticated users; trading & UP/DOWN predictions require active account)
router.get('/market/overview', requireAuth, async (req: AuthRequest, res) => {
  try {
    await settleExpiredPredictions();

    const user = req.currentUser!;
    const [assets, holdingRows, predictionRows] = await Promise.all([
      loadSerializedMarketAssets(),
      db.select().from(marketHoldings).where(eq(marketHoldings.userId, user.id)),
      db
        .select()
        .from(marketPredictions)
        .where(eq(marketPredictions.userId, user.id))
        .orderBy(desc(marketPredictions.createdAt))
        .limit(25),
    ]);

    return res.json({
      assets,
      holdings: holdingRows
        .filter((h) => Number(h.units) > 0.000001)
        .map((h) => ({
          symbol: h.symbol,
          units: h.units,
          costBasisCoins: h.costBasisCoins.toString(),
        })),
      predictions: predictionRows.map(serializePrediction),
    });
  } catch (error) {
    console.error('Market overview error:', error);
    return res.status(500).json({ error: 'Unable to load simulated market.' });
  }
});

// Place UP / DOWN Price Prediction
router.post(
  '/market/predict',
  requireAdult18Plus,
  rateLimit('market_predict', 30, 60_000),
  async (req: AuthRequest, res) => {
    try {
      const user = req.currentUser!;
      const { symbol, direction, stake: rawStake, durationSec } = req.body ?? {};
      if (typeof symbol !== 'string') {
        return res.status(400).json({ error: 'Select a valid market ticker.' });
      }
      if (direction !== 'UP' && direction !== 'DOWN') {
        return res.status(400).json({ error: 'Direction must be UP or DOWN.' });
      }
      const duration = Number(durationSec);
      if (![15, 30, 60, 300].includes(duration)) {
        return res.status(400).json({ error: 'Duration must be 15s, 30s, 60s, or 300s.' });
      }
      const stake = parsePositiveBigInt(rawStake);
      if (!stake) {
        return res.status(400).json({ error: 'Stake must be a positive coin amount.' });
      }

      const result = await db.transaction(async (tx) => {
        const [asset] = await tx
          .select()
          .from(marketAssets)
          .where(eq(marketAssets.symbol, symbol.toUpperCase()));
        if (!asset) {
          return { error: 'Simulated market ticker not found.', status: 404 as const };
        }

        await tx.execute(sql`SELECT id FROM wallets WHERE user_id = ${user.id} FOR UPDATE`);
        const [w] = await tx.select().from(wallets).where(eq(wallets.userId, user.id));
        if (!w || w.availableBalance < stake) {
          return { error: 'Insufficient available coin balance.', status: 400 as const };
        }

        const newAvail = w.availableBalance - stake;
        await tx
          .update(wallets)
          .set({
            availableBalance: newAvail,
            lockedBalance: w.lockedBalance + stake,
            totalSpent: w.totalSpent + stake,
            updatedAt: new Date(),
          })
          .where(eq(wallets.userId, user.id));

        await tx.insert(transactions).values({
          userId: user.id,
          type: 'MARKET_PREDICT_STAKE',
          amount: -stake,
          taxAmount: 0n,
          balanceAfter: newAvail,
          description: `${asset.symbol} ${direction} prediction (${duration}s @ ${asset.price})`,
        });

        const resolvesAt = new Date(Date.now() + duration * 1000);
        const [created] = await tx
          .insert(marketPredictions)
          .values({
            userId: user.id,
            symbol: asset.symbol,
            direction,
            stakeAmount: stake,
            entryPrice: asset.price,
            durationSec: duration,
            status: 'PENDING',
            resolvesAt,
          })
          .returning();

        const [latestW] = await tx.select().from(wallets).where(eq(wallets.userId, user.id));
        return { status: 201 as const, pred: created, wallet: latestW };
      });

      if ('error' in result) return res.status(result.status).json({ error: result.error });
      return res.status(201).json({
        prediction: serializePrediction(result.pred),
        wallet: serializeOwnUser(user, result.wallet).wallet,
      });
    } catch (error) {
      console.error('Market predict error:', error);
      return res.status(500).json({ error: 'Unable to place price prediction.' });
    }
  },
);

// Buy Simulated Crypto / Stock Units with Coins
router.post(
  '/market/buy',
  requireAdult18Plus,
  rateLimit('market_trade', 40, 60_000),
  async (req: AuthRequest, res) => {
    try {
      const user = req.currentUser!;
      const { symbol, spendCoins: rawSpend } = req.body ?? {};
      if (typeof symbol !== 'string') {
        return res.status(400).json({ error: 'Select a valid market ticker.' });
      }
      const spendCoins = parsePositiveBigInt(rawSpend);
      if (!spendCoins) {
        return res.status(400).json({ error: 'Amount must be a positive coin value.' });
      }

      const result = await executeMarketBuyOrder({
        userId: user.id,
        symbol,
        spendCoins,
      });

      if ('error' in result) return res.status(result.status).json({ error: result.error });

      const updatedAssets = await loadSerializedMarketAssets();
      broadcastMarketTick(updatedAssets);

      return res.json({
        wallet: serializeOwnUser(user, result.wallet).wallet,
        holdings: result.holdings
          .filter((h) => Number(h.units) > 0.000001)
          .map((h) => ({
            symbol: h.symbol,
            units: h.units,
            costBasisCoins: h.costBasisCoins.toString(),
          })),
      });
    } catch (error) {
      console.error('Market buy error:', error);
      return res.status(500).json({ error: 'Unable to complete simulated buy order.' });
    }
  },
);

// Sell Simulated Crypto / Stock Units back to Coins
router.post(
  '/market/sell',
  requireAdult18Plus,
  rateLimit('market_trade', 40, 60_000),
  async (req: AuthRequest, res) => {
    try {
      const user = req.currentUser!;
      const { symbol, units: rawUnits, sellAll } = req.body ?? {};
      if (typeof symbol !== 'string') {
        return res.status(400).json({ error: 'Select a valid market ticker.' });
      }

      const result = await executeMarketSellOrder({
        userId: user.id,
        symbol,
        requestedUnits: Number(rawUnits),
        sellAll: Boolean(sellAll),
      });

      if ('error' in result) return res.status(result.status).json({ error: result.error });

      const updatedAssets = await loadSerializedMarketAssets();
      broadcastMarketTick(updatedAssets);

      return res.json({
        proceeds: result.proceeds,
        wallet: serializeOwnUser(user, result.wallet).wallet,
        holdings: result.holdings
          .filter((h) => Number(h.units) > 0.000001)
          .map((h) => ({
            symbol: h.symbol,
            units: h.units,
            costBasisCoins: h.costBasisCoins.toString(),
          })),
      });
    } catch (error) {
      console.error('Market sell error:', error);
      return res.status(500).json({ error: 'Unable to complete simulated sell order.' });
    }
  },
);

export default router;
