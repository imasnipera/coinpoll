import crypto from 'node:crypto';
import { and, eq, inArray, lte, sql } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  marketAssets,
  marketHoldings,
  marketPredictions,
  notifications,
  transactions,
  users,
  wallets,
} from '../db/schema.ts';
import { broadcastMarketTick, notifyUserPredictionSettled } from './market-ws.ts';

export const CUSTOM_COIN_LAUNCH_FEE = 15_000_000n;

export const CRYPTO_NETWORKS = [
  { id: 'CoinChain', label: 'CoinChain (CNX-20)', badge: 'Fast · Low Fee' },
  { id: 'EthosNet', label: 'EthosNet (ETM-20)', badge: 'Smart Contracts' },
  { id: 'SolarixNet', label: 'SolarixNet (SLR-SPL)', badge: 'High Throughput' },
  { id: 'ZapperNet', label: 'ZapperNet (ZRP-Bridge)', badge: 'Cross-Chain' },
] as const;

export type CryptoNetworkId = (typeof CRYPTO_NETWORKS)[number]['id'];

interface SeedAsset {
  symbol: string;
  name: string;
  tagline: string;
  network: CryptoNetworkId;
  startPrice: number;
  volatility: number;
}

const SEED_ASSETS: SeedAsset[] = [
  {
    symbol: 'PTC',
    name: 'PollCoin',
    tagline: 'Simulated Flagship Coin Index',
    network: 'CoinChain',
    startPrice: 4250.0,
    volatility: 0.0085,
  },
  {
    symbol: 'ETM',
    name: 'EthosMint',
    tagline: 'Simulated Smart Contract Token',
    network: 'EthosNet',
    startPrice: 285.4,
    volatility: 0.011,
  },
  {
    symbol: 'SLR',
    name: 'Solarix',
    tagline: 'Simulated High-Speed Chain',
    network: 'SolarixNet',
    startPrice: 74.8,
    volatility: 0.014,
  },
  {
    symbol: 'PPL',
    name: 'PupCoin',
    tagline: 'Simulated Meme Market Token',
    network: 'CoinChain',
    startPrice: 1.25,
    volatility: 0.022,
  },
  {
    symbol: 'ZRP',
    name: 'ZapperChain',
    tagline: 'Simulated Cross-Bridge Asset',
    network: 'ZapperNet',
    startPrice: 18.6,
    volatility: 0.016,
  },
  {
    symbol: 'VLTZ',
    name: 'Voltz Tech',
    tagline: 'Simulated Tech Stock Index',
    network: 'EthosNet',
    startPrice: 612.0,
    volatility: 0.01,
  },
];

function randomGaussianApprox(): number {
  let sum = 0;
  for (let i = 0; i < 4; i++) {
    sum += crypto.randomInt(0, 10001) / 10000 - 0.5;
  }
  return sum;
}

export function formatAssetPrice(val: number, floorBase: number): string {
  const clamped = Math.max(Math.max(0.0001, floorBase * 0.15), val);
  if (clamped < 5) return clamped.toFixed(4);
  return clamped.toFixed(2);
}

export async function ensureMarketSeeded(): Promise<void> {
  const existing = await db.select().from(marketAssets);
  const existingMap = new Set(existing.map((a) => a.symbol));

  for (const seed of SEED_ASSETS) {
    if (existingMap.has(seed.symbol)) continue;

    const points: Array<{ t: number; p: number }> = [];
    let p = seed.startPrice * 0.985;
    let high = p;
    let low = p;
    const now = Date.now();
    for (let i = 35; i >= 0; i--) {
      const shock = randomGaussianApprox() * seed.volatility;
      const pull = ((seed.startPrice - p) / seed.startPrice) * 0.05;
      p = Math.max(seed.startPrice * 0.25, p * (1 + shock + pull));
      const rounded = Number(formatAssetPrice(p, seed.startPrice));
      if (rounded > high) high = rounded;
      if (rounded < low) low = rounded;
      points.push({ t: now - i * 3000, p: rounded });
    }

    const currentStr = formatAssetPrice(points[points.length - 1].p, seed.startPrice);
    const openStr = formatAssetPrice(points[0].p, seed.startPrice);

    await db
      .insert(marketAssets)
      .values({
        symbol: seed.symbol,
        name: seed.name,
        tagline: seed.tagline,
        network: seed.network,
        creatorId: null,
        isCustom: false,
        launchFeeCoins: 0n,
        investedPoolCoins: 25_000_000n,
        price: currentStr,
        openPrice: openStr,
        highPrice: formatAssetPrice(high, seed.startPrice),
        lowPrice: formatAssetPrice(low, seed.startPrice),
        volatility: String(seed.volatility),
        historyJson: JSON.stringify(points),
      })
      .onConflictDoNothing();
  }
}

export function serializeMarketAsset(
  a: typeof marketAssets.$inferSelect,
  creatorUsername: string | null = null,
) {
  let history: Array<{ t: number; p: number }> = [];
  try {
    history = JSON.parse(a.historyJson);
  } catch {
    history = [];
  }
  const priceNum = Number(a.price);
  const openNum = Number(a.openPrice);
  const changePct = openNum > 0 ? ((priceNum - openNum) / openNum) * 100 : 0;
  return {
    symbol: a.symbol,
    name: a.name,
    tagline: a.tagline,
    network: a.network || 'CoinChain',
    creatorId: a.creatorId ?? null,
    creatorUsername,
    isCustom: a.isCustom,
    launchFeeCoins: (a.launchFeeCoins ?? 0n).toString(),
    investedPoolCoins: (a.investedPoolCoins ?? 0n).toString(),
    price: a.price,
    openPrice: a.openPrice,
    highPrice: a.highPrice,
    lowPrice: a.lowPrice,
    changePct: Number(changePct.toFixed(2)),
    history,
    createdAt: a.createdAt.toISOString(),
    updatedAt: a.updatedAt.toISOString(),
  };
}

export async function loadSerializedMarketAssets() {
  await ensureMarketSeeded();
  const assetRows = await db.select().from(marketAssets);
  const creatorIds = Array.from(
    new Set(assetRows.map((a) => a.creatorId).filter((id): id is number => id !== null)),
  );
  const creators =
    creatorIds.length > 0
      ? await db.select({ id: users.id, username: users.username }).from(users).where(inArray(users.id, creatorIds))
      : [];
  const creatorMap = new Map(creators.map((c) => [c.id, c.username]));

  const defaultOrder = ['PTC', 'ETM', 'SLR', 'PPL', 'ZRP', 'VLTZ'];
  assetRows.sort((a, b) => {
    if (a.isCustom !== b.isCustom) return a.isCustom ? 1 : -1;
    if (!a.isCustom && !b.isCustom) {
      return defaultOrder.indexOf(a.symbol) - defaultOrder.indexOf(b.symbol);
    }
    return b.createdAt.getTime() - a.createdAt.getTime();
  });

  return assetRows.map((a) =>
    serializeMarketAsset(a, a.creatorId ? creatorMap.get(a.creatorId) ?? null : null),
  );
}

export async function executeMarketBuyOrder(params: {
  userId: number;
  symbol: string;
  spendCoins: bigint;
}) {
  const { userId, symbol, spendCoins } = params;
  const cleanSymbol = symbol.trim().toUpperCase();

  const txRes = await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT symbol FROM market_assets WHERE symbol = ${cleanSymbol} FOR UPDATE`);
    const [asset] = await tx
      .select()
      .from(marketAssets)
      .where(eq(marketAssets.symbol, cleanSymbol));
    if (!asset) return { error: 'Asset not found.', status: 404 as const };

    const priceBefore = Number(asset.price);
    if (!Number.isFinite(priceBefore) || priceBefore <= 0) {
      return { error: 'Invalid asset price.', status: 400 as const };
    }

    await tx.execute(sql`SELECT id FROM wallets WHERE user_id = ${userId} FOR UPDATE`);
    const [w] = await tx.select().from(wallets).where(eq(wallets.userId, userId));
    if (!w || w.availableBalance < spendCoins) {
      return { error: 'Insufficient available coin balance.', status: 400 as const };
    }

    // Bonding-curve price impact based on invested liquidity pool (prevents infinite-coin self-pump exploit)
    const poolDepth = Math.max(15_000_000, Number(asset.investedPoolCoins || 0n));
    const impact = Math.min(0.25, Number(spendCoins) / poolDepth);
    const avgExecPrice = priceBefore * (1 + impact * 0.5);
    const unitsBought = Number(spendCoins) / avgExecPrice;
    if (!Number.isFinite(unitsBought) || unitsBought <= 0) {
      return { error: 'Order size is invalid.', status: 400 as const };
    }

    const openBase = Math.max(0.01, Number(asset.openPrice || priceBefore));
    const nextPriceNum = Math.min(priceBefore * (1 + impact), Math.max(priceBefore * 1.25, 1_000_000_000));
    const nextPriceStr = formatAssetPrice(nextPriceNum, openBase);
    const nextHigh = Math.max(Number(asset.highPrice), Number(nextPriceStr));

    let history: Array<{ t: number; p: number }> = [];
    try {
      history = JSON.parse(asset.historyJson);
    } catch {
      history = [];
    }
    const nowMs = Date.now();
    history.push({ t: nowMs, p: Number(nextPriceStr) });
    if (history.length > 60) history = history.slice(history.length - 60);

    const newPool = (asset.investedPoolCoins ?? 0n) + spendCoins;

    const [updatedAsset] = await tx
      .update(marketAssets)
      .set({
        price: nextPriceStr,
        highPrice: formatAssetPrice(nextHigh, openBase),
        investedPoolCoins: newPool,
        historyJson: JSON.stringify(history),
        updatedAt: new Date(nowMs),
      })
      .where(eq(marketAssets.symbol, asset.symbol))
      .returning();

    const newAvail = w.availableBalance - spendCoins;
    await tx
      .update(wallets)
      .set({
        availableBalance: newAvail,
        totalSpent: w.totalSpent + spendCoins,
        updatedAt: new Date(nowMs),
      })
      .where(eq(wallets.userId, userId));

    const [existingHolding] = await tx
      .select()
      .from(marketHoldings)
      .where(and(eq(marketHoldings.userId, userId), eq(marketHoldings.symbol, asset.symbol)));

    const prevUnits = existingHolding ? Number(existingHolding.units) : 0;
    const nextUnits = (prevUnits + unitsBought).toFixed(6);
    const nextCost = (existingHolding?.costBasisCoins ?? 0n) + spendCoins;

    if (existingHolding) {
      await tx
        .update(marketHoldings)
        .set({ units: nextUnits, costBasisCoins: nextCost, updatedAt: new Date(nowMs) })
        .where(eq(marketHoldings.id, existingHolding.id));
    } else {
      await tx.insert(marketHoldings).values({
        userId,
        symbol: asset.symbol,
        units: nextUnits,
        costBasisCoins: nextCost,
      });
    }

    await tx.insert(transactions).values({
      userId,
      type: 'MARKET_BUY',
      amount: -spendCoins,
      taxAmount: 0n,
      balanceAfter: newAvail,
      description: `Invested ${spendCoins.toLocaleString('en-US')} coins for ${unitsBought.toFixed(4)} ${asset.symbol} (${asset.network}) @ ${nextPriceStr}`,
    });

    const [latestW] = await tx.select().from(wallets).where(eq(wallets.userId, userId));
    const allHoldings = await tx
      .select()
      .from(marketHoldings)
      .where(eq(marketHoldings.userId, userId));

    return {
      status: 200 as const,
      wallet: latestW,
      holdings: allHoldings,
      asset: updatedAsset,
      unitsBought,
    };
  });

  return txRes;
}

export async function executeMarketSellOrder(params: {
  userId: number;
  symbol: string;
  requestedUnits: number;
  sellAll?: boolean;
}) {
  const { userId, symbol, requestedUnits, sellAll } = params;
  const cleanSymbol = symbol.trim().toUpperCase();

  const txRes = await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT symbol FROM market_assets WHERE symbol = ${cleanSymbol} FOR UPDATE`);
    const [asset] = await tx
      .select()
      .from(marketAssets)
      .where(eq(marketAssets.symbol, cleanSymbol));
    if (!asset) return { error: 'Asset not found.', status: 404 as const };

    await tx.execute(sql`SELECT id FROM wallets WHERE user_id = ${userId} FOR UPDATE`);
    const [holding] = await tx
      .select()
      .from(marketHoldings)
      .where(and(eq(marketHoldings.userId, userId), eq(marketHoldings.symbol, asset.symbol)));

    const heldUnits = holding ? Number(holding.units) : 0;
    if (!holding || heldUnits <= 0.000001) {
      return { error: `You do not hold any ${asset.symbol} units.`, status: 400 as const };
    }

    const reqUnits = sellAll ? heldUnits : requestedUnits;
    if (!Number.isFinite(reqUnits) || reqUnits <= 0) {
      return { error: 'Enter a valid unit amount to sell.', status: 400 as const };
    }

    const unitsSold = Math.min(heldUnits, reqUnits);
    const priceBefore = Number(asset.price);
    const grossEst = unitsSold * priceBefore;
    const poolDepth = Math.max(15_000_000, Number(asset.investedPoolCoins || 0n));
    const impact = Math.min(0.25, grossEst / poolDepth);
    const avgSellPrice = priceBefore * (1 - impact * 0.55);
    const proceedsNum = Math.floor(unitsSold * avgSellPrice);

    if (proceedsNum < 1) {
      return {
        error: 'Sell value is less than 1 coin. Sell a larger amount.',
        status: 400 as const,
      };
    }

    const proceedsCoins = BigInt(proceedsNum);
    const openBase = Math.max(0.01, Number(asset.openPrice || priceBefore));
    const nextPriceNum = Math.max(openBase * 0.15, priceBefore * (1 - impact * 0.85));
    const nextPriceStr = formatAssetPrice(nextPriceNum, openBase);
    const nextLow = Math.min(Number(asset.lowPrice), Number(nextPriceStr));

    let history: Array<{ t: number; p: number }> = [];
    try {
      history = JSON.parse(asset.historyJson);
    } catch {
      history = [];
    }
    const nowMs = Date.now();
    history.push({ t: nowMs, p: Number(nextPriceStr) });
    if (history.length > 60) history = history.slice(history.length - 60);

    const prevPool = asset.investedPoolCoins ?? 0n;
    const nextPool = prevPool > proceedsCoins ? prevPool - proceedsCoins : 0n;

    const [updatedAsset] = await tx
      .update(marketAssets)
      .set({
        price: nextPriceStr,
        lowPrice: formatAssetPrice(nextLow, openBase),
        investedPoolCoins: nextPool,
        historyJson: JSON.stringify(history),
        updatedAt: new Date(nowMs),
      })
      .where(eq(marketAssets.symbol, asset.symbol))
      .returning();

    const [w] = await tx.select().from(wallets).where(eq(wallets.userId, userId));
    const newAvail = w!.availableBalance + proceedsCoins;
    await tx
      .update(wallets)
      .set({
        availableBalance: newAvail,
        totalEarned: w!.totalEarned + proceedsCoins,
        updatedAt: new Date(nowMs),
      })
      .where(eq(wallets.userId, userId));

    const remainingUnits = Math.max(0, heldUnits - unitsSold);
    const ratioMicro = heldUnits > 0 ? Math.min(1_000_000, Math.max(0, Math.round((remainingUnits / heldUnits) * 1_000_000))) : 0;
    const nextCostBasis = (holding.costBasisCoins * BigInt(ratioMicro)) / 1_000_000n;

    await tx
      .update(marketHoldings)
      .set({
        units: remainingUnits < 0.000001 ? '0' : remainingUnits.toFixed(6),
        costBasisCoins: nextCostBasis,
        updatedAt: new Date(nowMs),
      })
      .where(eq(marketHoldings.id, holding.id));

    await tx.insert(transactions).values({
      userId,
      type: 'MARKET_SELL',
      amount: proceedsCoins,
      taxAmount: 0n,
      balanceAfter: newAvail,
      description: `Sold ${unitsSold.toFixed(4)} ${asset.symbol} (${asset.network}) @ ${nextPriceStr} coins`,
    });

    const [latestW] = await tx.select().from(wallets).where(eq(wallets.userId, userId));
    const allHoldings = await tx
      .select()
      .from(marketHoldings)
      .where(eq(marketHoldings.userId, userId));

    return {
      status: 200 as const,
      wallet: latestW,
      proceeds: proceedsCoins.toString(),
      holdings: allHoldings,
      asset: updatedAsset,
    };
  });

  return txRes;
}

let ticking = false;
let engineStarted = false;

export async function settleExpiredPredictions(): Promise<void> {
  const now = new Date();
  const due = await db
    .select()
    .from(marketPredictions)
    .where(and(eq(marketPredictions.status, 'PENDING'), lte(marketPredictions.resolvesAt, now)))
    .limit(50);

  if (due.length === 0) return;

  const assetRows = await db.select().from(marketAssets);
  const priceMap = new Map(assetRows.map((a) => [a.symbol, a.price]));

  for (const pred of due) {
    const exitPriceStr = priceMap.get(pred.symbol);
    if (!exitPriceStr) continue;

    const settled = await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT id FROM market_predictions WHERE id = ${pred.id} FOR UPDATE`);
      const [fresh] = await tx
        .select()
        .from(marketPredictions)
        .where(eq(marketPredictions.id, pred.id));
      if (!fresh || fresh.status !== 'PENDING') return null;

      await tx.execute(sql`SELECT id FROM wallets WHERE user_id = ${fresh.userId} FOR UPDATE`);
      const [w] = await tx.select().from(wallets).where(eq(wallets.userId, fresh.userId));
      if (!w) return null;

      const entryNum = Number(fresh.entryPrice);
      const exitNum = Number(exitPriceStr);
      const stake = fresh.stakeAmount;

      let status: 'WON' | 'LOST' | 'DRAW' = 'LOST';
      let payout = 0n;
      if (exitNum === entryNum) {
        status = 'DRAW';
        payout = stake;
      } else if (
        (fresh.direction === 'UP' && exitNum > entryNum) ||
        (fresh.direction === 'DOWN' && exitNum < entryNum)
      ) {
        status = 'WON';
        payout = stake * 2n;
      }

      const newAvail = w.availableBalance + payout;
      const newLocked = w.lockedBalance >= stake ? w.lockedBalance - stake : 0n;

      await tx
        .update(wallets)
        .set({
          availableBalance: newAvail,
          lockedBalance: newLocked,
          totalEarned: status === 'WON' ? w.totalEarned + payout : w.totalEarned,
          updatedAt: new Date(),
        })
        .where(eq(wallets.userId, fresh.userId));

      if (payout > 0n) {
        await tx.insert(transactions).values({
          userId: fresh.userId,
          type: status === 'DRAW' ? 'MARKET_PREDICT_REFUND' : 'MARKET_PREDICT_WIN',
          amount: payout,
          taxAmount: 0n,
          balanceAfter: newAvail,
          description:
            status === 'DRAW'
              ? `${fresh.symbol} ${fresh.direction} flat price refund`
              : `${fresh.symbol} ${fresh.direction} prediction 2x win (${fresh.entryPrice} → ${exitPriceStr})`,
        });
      }

      if (status === 'WON') {
        await tx.insert(notifications).values({
          userId: fresh.userId,
          type: 'MARKET',
          title: `${fresh.symbol} Prediction Won!`,
          body: `Your ${fresh.direction} prediction paid ${payout.toLocaleString('en-US')} coins (${fresh.entryPrice} → ${exitPriceStr}).`,
        });
      }

      const [updatedPred] = await tx
        .update(marketPredictions)
        .set({
          status,
          exitPrice: exitPriceStr,
          payoutAmount: payout,
          resolvedAt: new Date(),
        })
        .where(eq(marketPredictions.id, fresh.id))
        .returning();

      return updatedPred;
    });

    if (settled) {
      notifyUserPredictionSettled(settled.userId, {
        id: settled.id,
        symbol: settled.symbol,
        direction: settled.direction,
        stakeAmount: settled.stakeAmount.toString(),
        entryPrice: settled.entryPrice,
        exitPrice: settled.exitPrice,
        durationSec: settled.durationSec,
        status: settled.status,
        payoutAmount: settled.payoutAmount.toString(),
        resolvesAt: settled.resolvesAt.toISOString(),
        resolvedAt: settled.resolvedAt?.toISOString() ?? null,
        createdAt: settled.createdAt.toISOString(),
      });
    }
  }
}

export async function tickMarketPrices(): Promise<void> {
  if (ticking) return;
  ticking = true;
  try {
    await ensureMarketSeeded();
    const assets = await db.select().from(marketAssets);
    const seedMap = new Map(SEED_ASSETS.map((s) => [s.symbol, s]));
    const creatorIds = Array.from(
      new Set(assets.map((a) => a.creatorId).filter((id): id is number => id !== null)),
    );
    const creators =
      creatorIds.length > 0
        ? await db.select({ id: users.id, username: users.username }).from(users).where(inArray(users.id, creatorIds))
        : [];
    const creatorMap = new Map(creators.map((c) => [c.id, c.username]));

    const nowMs = Date.now();
    const updatedSerialized = [];

    for (const a of assets) {
      const seed = seedMap.get(a.symbol);
      const base = seed?.startPrice ?? Math.max(0.01, Number(a.openPrice));
      const vol = Number(a.volatility || 0.015);
      const curr = Number(a.price);

      // Custom user-created coins keep momentum from real/bot investments rather than snapping back to openPrice
      const meanPull = a.isCustom ? 0.0005 : ((base - curr) / base) * 0.035;
      const shock = randomGaussianApprox() * vol;
      const burst = crypto.randomInt(0, 14) === 0 ? randomGaussianApprox() * vol * 1.4 : 0;

      const minBound = base * 0.2;
      const maxBound = a.isCustom ? Math.max(curr * 2.5, base * 500) : base * 4.5;
      const nextRaw = Math.max(minBound, Math.min(maxBound, curr * (1 + shock + meanPull + burst)));
      const nextStr = formatAssetPrice(nextRaw, base);
      const nextNum = Number(nextStr);

      let history: Array<{ t: number; p: number }> = [];
      try {
        history = JSON.parse(a.historyJson);
      } catch {
        history = [];
      }
      history.push({ t: nowMs, p: nextNum });
      if (history.length > 60) {
        history = history.slice(history.length - 60);
      }

      const nextHigh = Math.max(Number(a.highPrice), nextNum);
      const nextLow = Math.min(Number(a.lowPrice), nextNum);

      const [updated] = await db
        .update(marketAssets)
        .set({
          price: nextStr,
          highPrice: formatAssetPrice(nextHigh, base),
          lowPrice: formatAssetPrice(nextLow, base),
          historyJson: JSON.stringify(history),
          updatedAt: new Date(nowMs),
        })
        .where(eq(marketAssets.symbol, a.symbol))
        .returning();

      updatedSerialized.push(
        serializeMarketAsset(updated, updated.creatorId ? creatorMap.get(updated.creatorId) ?? null : null),
      );
    }

    const defaultOrder = ['PTC', 'ETM', 'SLR', 'PPL', 'ZRP', 'VLTZ'];
    updatedSerialized.sort((a, b) => {
      if (a.isCustom !== b.isCustom) return a.isCustom ? 1 : -1;
      if (!a.isCustom && !b.isCustom) {
        return defaultOrder.indexOf(a.symbol) - defaultOrder.indexOf(b.symbol);
      }
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });

    broadcastMarketTick(updatedSerialized);
    await settleExpiredPredictions();
  } catch (err) {
    console.error('Market tick error:', err);
  } finally {
    ticking = false;
  }
}

export function startMarketSimulatorLoop() {
  if (engineStarted) return;
  engineStarted = true;
  setTimeout(() => {
    ensureMarketSeeded().catch((e) => console.error('Seed market error:', e));
  }, 1500);
  setInterval(() => {
    tickMarketPrices();
  }, 3000);
}
