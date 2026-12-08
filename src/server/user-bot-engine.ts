import crypto from 'node:crypto';
import { and, desc, eq, gt, inArray, isNull, lte, or, sql } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  marketAssets,
  marketHoldings,
  platformSettings,
  pollOptions,
  polls,
  polymarketBets,
  polymarketMarkets,
  transactions,
  userBotLogs,
  userBots,
  users,
  votes,
  wallets,
} from '../db/schema.ts';
import type { PersonalBotBlueprint, PersonalBotType } from '../types/coinpoll.ts';
import {
  executeMarketBuyOrder,
  executeMarketSellOrder,
  loadSerializedMarketAssets,
} from './market-engine.ts';
import { broadcastMarketTick } from './market-ws.ts';

export const PERSONAL_BOT_PRICE_COINS = 120_000_000n;
export const PERSONAL_BOT_MIN_BUDGET = 50_000n;
export const PERSONAL_BOT_MAX_BUDGET = 25_000_000n;
const BOT_RUN_INTERVAL_MS = 60_000;

export const PERSONAL_BOT_BLUEPRINTS: PersonalBotBlueprint[] = [
  {
    botType: 'COIN_MINER',
    name: 'Coin Miner Bot',
    roleLabel: 'Passive Miner & Streak Guard',
    description:
      'Mines 650K–1.45M passive coins straight to your wallet every cycle and automatically claims your 24h Daily Streak Reward whenever ready.',
    priceCoins: PERSONAL_BOT_PRICE_COINS.toString(),
    defaultBudgetCoins: '500000',
    accentColor: '#10B981',
    intervalSeconds: 60,
  },
  {
    botType: 'CRYPTO_TRADER',
    name: 'Crypto Trader Bot',
    roleLabel: 'Automated Token Trader',
    description:
      'Monitors live Crypto Wallet token prices, buys dips within your per-action budget, and locks in gains when holdings rise +8% or higher.',
    priceCoins: PERSONAL_BOT_PRICE_COINS.toString(),
    defaultBudgetCoins: '2500000',
    accentColor: '#8B5CF6',
    intervalSeconds: 60,
  },
  {
    botType: 'POLL_VOTER',
    name: 'Poll Voter Bot',
    roleLabel: 'Community Poll Strategist',
    description:
      'Automatically stakes on open community polls you have not entered yet so you capture proportional winning pool payouts hands-free.',
    priceCoins: PERSONAL_BOT_PRICE_COINS.toString(),
    defaultBudgetCoins: '500000',
    accentColor: '#3B82F6',
    intervalSeconds: 60,
  },
  {
    botType: 'POLYMARKET_SNIPER',
    name: 'Polymarket Sniper Bot',
    roleLabel: 'YES/NO Market Hunter',
    description:
      'Places calculated YES/NO predictions on active Polymarket events within your budget and tracks live market positions for you.',
    priceCoins: PERSONAL_BOT_PRICE_COINS.toString(),
    defaultBudgetCoins: '1000000',
    accentColor: '#F59E0B',
    intervalSeconds: 60,
  },
];

export const BLUEPRINT_MAP = new Map<PersonalBotType, PersonalBotBlueprint>(
  PERSONAL_BOT_BLUEPRINTS.map((b) => [b.botType, b]),
);

function formatNum(n: bigint | number) {
  return n.toLocaleString('en-US');
}

async function runMinerBot(bot: typeof userBots.$inferSelect): Promise<{
  actionType: string;
  summary: string;
  deltaCoins: bigint;
}> {
  const minedAmount = BigInt(crypto.randomInt(650_000, 1_450_001));

  const result = await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT id FROM wallets WHERE user_id = ${bot.userId} FOR UPDATE`);
    const [w] = await tx.select().from(wallets).where(eq(wallets.userId, bot.userId));
    const [u] = await tx.select().from(users).where(eq(users.id, bot.userId));
    if (!w || !u || u.status !== 'ACTIVE') {
      return { actionType: 'SKIPPED', summary: 'Account inactive or wallet missing.', deltaCoins: 0n };
    }

    let totalGain = minedAmount;
    let claimedDaily = false;
    let newStreak = u.dailyStreak;

    // Auto-claim 24h daily streak reward if ready
    const lastRewardMs = u.lastDailyRewardAt ? u.lastDailyRewardAt.getTime() : 0;
    if (Date.now() - lastRewardMs >= 24 * 3600_000) {
      const [setting] = await tx
        .select()
        .from(platformSettings)
        .where(eq(platformSettings.key, 'daily_reward_amount'));
      const baseDaily = BigInt(setting?.value || '50000');
      const withinStreakWindow = lastRewardMs > 0 && Date.now() - lastRewardMs <= 48 * 3600_000;
      newStreak = withinStreakWindow ? u.dailyStreak + 1 : 1;
      const bonusPct = BigInt(Math.min(100, (newStreak - 1) * 10));
      const dailyPayout = baseDaily + (baseDaily * bonusPct) / 100n;
      totalGain += dailyPayout;
      claimedDaily = true;

      await tx
        .update(users)
        .set({ lastDailyRewardAt: new Date(), dailyStreak: newStreak })
        .where(eq(users.id, u.id));
    }

    const newAvail = w.availableBalance + totalGain;
    await tx
      .update(wallets)
      .set({
        availableBalance: newAvail,
        totalEarned: w.totalEarned + totalGain,
        updatedAt: new Date(),
      })
      .where(eq(wallets.userId, bot.userId));

    const summary = claimedDaily
      ? `Mined +${formatNum(minedAmount)} coins & auto-claimed Daily Streak Day ${newStreak} (+${formatNum(totalGain)} total).`
      : `Mined +${formatNum(minedAmount)} coins into Coin Wallet.`;

    await tx.insert(transactions).values({
      userId: bot.userId,
      type: 'BOT_MINING',
      amount: totalGain,
      taxAmount: 0n,
      balanceAfter: newAvail,
      description: `${bot.name}: ${summary}`,
    });

    return {
      actionType: claimedDaily ? 'MINE_AND_STREAK' : 'MINED_COINS',
      summary,
      deltaCoins: totalGain,
    };
  });

  return result;
}

async function runCryptoTraderBot(bot: typeof userBots.$inferSelect): Promise<{
  actionType: string;
  summary: string;
  deltaCoins: bigint;
}> {
  const [assets, holdings, [wallet]] = await Promise.all([
    db.select().from(marketAssets),
    db.select().from(marketHoldings).where(eq(marketHoldings.userId, bot.userId)),
    db.select().from(wallets).where(eq(wallets.userId, bot.userId)),
  ]);

  if (assets.length === 0 || !wallet) {
    return { actionType: 'IDLE', summary: 'No crypto assets available right now.', deltaCoins: 0n };
  }

  const assetMap = new Map(assets.map((a) => [a.symbol, a]));

  // 1. Check if any holding has >= 8% unrealized profit to realize gains
  for (const h of holdings) {
    const units = Number(h.units);
    const cost = Number(h.costBasisCoins);
    const asset = assetMap.get(h.symbol);
    if (!asset || units <= 0.0001 || cost <= 0) continue;

    const currentValue = units * Number(asset.price);
    const gainPct = ((currentValue - cost) / cost) * 100;
    if (gainPct >= 8) {
      const sellRes = await executeMarketSellOrder({
        userId: bot.userId,
        symbol: h.symbol,
        requestedUnits: units * 0.5,
        sellAll: false,
      });
      if (sellRes.status === 200 && 'proceeds' in sellRes) {
        const updatedAssets = await loadSerializedMarketAssets();
        broadcastMarketTick(updatedAssets);
        const proceeds = BigInt(sellRes.proceeds);
        const profitApprox = BigInt(Math.max(0, Math.round(Number(proceeds) - cost * 0.5)));
        return {
          actionType: 'CRYPTO_TAKE_PROFIT',
          summary: `Sold 50% ${h.symbol} at +${gainPct.toFixed(1)}% gain for +${formatNum(proceeds)} coins.`,
          deltaCoins: profitApprox,
        };
      }
    }
  }

  // 2. Otherwise buy a promising token within bot's budget
  const budget = bot.budgetPerAction;
  if (wallet.availableBalance < PERSONAL_BOT_MIN_BUDGET || wallet.availableBalance < budget) {
    return {
      actionType: 'INSUFFICIENT_BALANCE',
      summary: `Waiting for Coin Wallet balance >= ${formatNum(budget)} coins to trade.`,
      deltaCoins: 0n,
    };
  }

  // Prefer dipping or active assets
  const sorted = [...assets].sort((a, b) => {
    const chA = (Number(a.price) - Number(a.openPrice)) / Math.max(1, Number(a.openPrice));
    const chB = (Number(b.price) - Number(b.openPrice)) / Math.max(1, Number(b.openPrice));
    return chA - chB;
  });
  const topPool = sorted.slice(0, Math.min(4, sorted.length));
  const picked = topPool[crypto.randomInt(0, topPool.length)];

  const buyRes = await executeMarketBuyOrder({
    userId: bot.userId,
    symbol: picked.symbol,
    spendCoins: budget,
  });

  if (buyRes.status === 200 && 'unitsBought' in buyRes) {
    const updatedAssets = await loadSerializedMarketAssets();
    broadcastMarketTick(updatedAssets);
    return {
      actionType: 'CRYPTO_BUY',
      summary: `Bought ${Number(buyRes.unitsBought).toFixed(2)} ${picked.symbol} (${picked.network}) for ${formatNum(budget)} coins.`,
      deltaCoins: 0n,
    };
  }

  return {
    actionType: 'IDLE',
    summary: buyRes.error || 'Skipped crypto trade cycle.',
    deltaCoins: 0n,
  };
}

async function runPollVoterBot(bot: typeof userBots.$inferSelect): Promise<{
  actionType: string;
  summary: string;
  deltaCoins: bigint;
}> {
  const now = new Date();
  const openPolls = await db
    .select()
    .from(polls)
    .where(and(eq(polls.status, 'OPEN'), gt(polls.closesAt, now)))
    .orderBy(desc(polls.totalPool), desc(polls.createdAt))
    .limit(20);

  if (openPolls.length === 0) {
    return { actionType: 'IDLE', summary: 'No open community polls to vote on.', deltaCoins: 0n };
  }

  const existingUserVotes = await db
    .select({ pollId: votes.pollId })
    .from(votes)
    .where(and(eq(votes.userId, bot.userId), inArray(votes.pollId, openPolls.map((p) => p.id))));
  const votedIds = new Set(existingUserVotes.map((v) => v.pollId));

  const candidatePolls = openPolls.filter((p) => !votedIds.has(p.id));
  if (candidatePolls.length === 0) {
    return { actionType: 'IDLE', summary: 'Already voted on all current open polls.', deltaCoins: 0n };
  }

  const poll = candidatePolls[crypto.randomInt(0, Math.min(5, candidatePolls.length))];
  const opts = await db.select().from(pollOptions).where(eq(pollOptions.pollId, poll.id));
  if (opts.length < 2) {
    return { actionType: 'IDLE', summary: 'Selected poll lacked valid options.', deltaCoins: 0n };
  }

  // Pick leading option 65% of the time, random option 35% of the time
  const sortedOpts = [...opts].sort((a, b) =>
    b.totalStaked > a.totalStaked ? 1 : b.totalStaked < a.totalStaked ? -1 : 0,
  );
  const chosenOption =
    crypto.randomInt(0, 100) < 65 ? sortedOpts[0] : opts[crypto.randomInt(0, opts.length)];

  const stake = bot.budgetPerAction;
  const txRes = await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT id FROM polls WHERE id = ${poll.id} FOR UPDATE`);
    const [freshPoll] = await tx.select().from(polls).where(eq(polls.id, poll.id));
    if (!freshPoll || freshPoll.status !== 'OPEN' || freshPoll.closesAt <= new Date()) {
      return { actionType: 'IDLE', summary: 'Poll closed before vote settled.', deltaCoins: 0n };
    }

    const [dup] = await tx
      .select({ id: votes.id })
      .from(votes)
      .where(and(eq(votes.pollId, poll.id), eq(votes.userId, bot.userId)));
    if (dup) {
      return { actionType: 'IDLE', summary: 'Already voted on this poll.', deltaCoins: 0n };
    }

    await tx.execute(sql`SELECT id FROM wallets WHERE user_id = ${bot.userId} FOR UPDATE`);
    const [w] = await tx.select().from(wallets).where(eq(wallets.userId, bot.userId));
    if (!w || w.availableBalance < stake) {
      return {
        actionType: 'INSUFFICIENT_BALANCE',
        summary: `Need ${formatNum(stake)} available coins to stake on polls.`,
        deltaCoins: 0n,
      };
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
      .where(eq(wallets.userId, bot.userId));

    await tx.insert(votes).values({
      pollId: poll.id,
      optionId: chosenOption.id,
      userId: bot.userId,
      stakeAmount: stake,
      outcome: 'PENDING',
    });

    await tx
      .update(pollOptions)
      .set({
        totalStaked: sql`${pollOptions.totalStaked} + ${stake}`,
        voteCount: sql`${pollOptions.voteCount} + 1`,
      })
      .where(eq(pollOptions.id, chosenOption.id));

    await tx
      .update(polls)
      .set({
        totalPool: sql`${polls.totalPool} + ${stake}`,
        totalVotes: sql`${polls.totalVotes} + 1`,
      })
      .where(eq(polls.id, poll.id));

    await tx.insert(transactions).values({
      userId: bot.userId,
      pollId: poll.id,
      type: 'POLL_STAKE',
      amount: -stake,
      taxAmount: 0n,
      balanceAfter: newAvail,
      description: `${bot.name} voted "${chosenOption.label}" on poll #${poll.id}`,
    });

    return {
      actionType: 'POLL_VOTED',
      summary: `Staked ${formatNum(stake)} coins on "${chosenOption.label}" in "${poll.question.slice(0, 48)}".`,
      deltaCoins: 0n,
    };
  });

  return txRes;
}

async function runPolymarketSniperBot(bot: typeof userBots.$inferSelect): Promise<{
  actionType: string;
  summary: string;
  deltaCoins: bigint;
}> {
  const now = new Date();
  const openMarkets = await db
    .select()
    .from(polymarketMarkets)
    .where(and(eq(polymarketMarkets.status, 'OPEN'), gt(polymarketMarkets.closesAt, now)))
    .orderBy(desc(polymarketMarkets.createdAt))
    .limit(12);

  if (openMarkets.length === 0) {
    return { actionType: 'IDLE', summary: 'No open Polymarket events right now.', deltaCoins: 0n };
  }

  const market = openMarkets[crypto.randomInt(0, openMarkets.length)];
  const side: 'YES' | 'NO' =
    market.yesPoolCoins >= market.noPoolCoins
      ? crypto.randomInt(0, 100) < 60
        ? 'YES'
        : 'NO'
      : crypto.randomInt(0, 100) < 60
        ? 'NO'
        : 'YES';
  const stake = bot.budgetPerAction;

  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT id FROM polymarket_markets WHERE id = ${market.id} FOR UPDATE`);
    const [fresh] = await tx
      .select()
      .from(polymarketMarkets)
      .where(eq(polymarketMarkets.id, market.id));
    if (!fresh || fresh.status !== 'OPEN' || fresh.closesAt <= new Date()) {
      return { actionType: 'IDLE', summary: 'Market closed before sniper order.', deltaCoins: 0n };
    }

    await tx.execute(sql`SELECT id FROM wallets WHERE user_id = ${bot.userId} FOR UPDATE`);
    const [w] = await tx.select().from(wallets).where(eq(wallets.userId, bot.userId));
    if (!w || w.availableBalance < stake) {
      return {
        actionType: 'INSUFFICIENT_BALANCE',
        summary: `Need ${formatNum(stake)} coins to enter Polymarket positions.`,
        deltaCoins: 0n,
      };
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
      .where(eq(wallets.userId, bot.userId));

    await tx
      .update(polymarketMarkets)
      .set({
        yesPoolCoins: side === 'YES' ? fresh.yesPoolCoins + stake : fresh.yesPoolCoins,
        noPoolCoins: side === 'NO' ? fresh.noPoolCoins + stake : fresh.noPoolCoins,
        totalBets: fresh.totalBets + 1,
      })
      .where(eq(polymarketMarkets.id, market.id));

    await tx.insert(polymarketBets).values({
      marketId: market.id,
      userId: bot.userId,
      side,
      stakeAmount: stake,
      outcome: 'PENDING',
    });

    await tx.insert(transactions).values({
      userId: bot.userId,
      type: 'POLYMARKET_BET',
      amount: -stake,
      taxAmount: 0n,
      balanceAfter: newAvail,
      description: `${bot.name} backed ${side} (${formatNum(stake)} coins) on "${fresh.question.slice(0, 46)}"`,
    });

    return {
      actionType: 'POLYMARKET_SNIPED',
      summary: `Placed ${side} (${formatNum(stake)} coins) on "${fresh.question.slice(0, 48)}".`,
      deltaCoins: 0n,
    };
  });
}

export async function executeUserBotCycle(botId: number) {
  const [bot] = await db.select().from(userBots).where(eq(userBots.id, botId));
  if (!bot) return null;

  let outcome: { actionType: string; summary: string; deltaCoins: bigint };
  switch (bot.botType) {
    case 'COIN_MINER':
      outcome = await runMinerBot(bot);
      break;
    case 'CRYPTO_TRADER':
      outcome = await runCryptoTraderBot(bot);
      break;
    case 'POLL_VOTER':
      outcome = await runPollVoterBot(bot);
      break;
    case 'POLYMARKET_SNIPER':
      outcome = await runPolymarketSniperBot(bot);
      break;
    default:
      outcome = { actionType: 'IDLE', summary: 'Unknown bot blueprint.', deltaCoins: 0n };
  }

  const now = new Date();
  const [updatedBot] = await db
    .update(userBots)
    .set({
      runsCount: sql`${userBots.runsCount} + 1`,
      totalProfitCoins: sql`${userBots.totalProfitCoins} + ${outcome.deltaCoins}`,
      lastActionSummary: outcome.summary,
      lastRunAt: now,
    })
    .where(eq(userBots.id, bot.id))
    .returning();

  const [logRow] = await db
    .insert(userBotLogs)
    .values({
      botId: bot.id,
      userId: bot.userId,
      actionType: outcome.actionType,
      summary: outcome.summary,
      deltaCoins: outcome.deltaCoins,
    })
    .returning();

  return { bot: updatedBot, log: logRow };
}

let userBotLoopStarted = false;
let userBotLoopRunning = false;

export async function runDueUserBotsStep() {
  if (userBotLoopRunning) return;
  userBotLoopRunning = true;
  try {
    const cutoff = new Date(Date.now() - BOT_RUN_INTERVAL_MS);
    const dueBots = await db
      .select()
      .from(userBots)
      .where(and(eq(userBots.isActive, true), or(isNull(userBots.lastRunAt), lte(userBots.lastRunAt, cutoff))))
      .orderBy(userBots.lastRunAt)
      .limit(12);

    for (const bot of dueBots) {
      try {
        await executeUserBotCycle(bot.id);
      } catch (err) {
        console.error(`User bot #${bot.id} step error:`, err);
      }
    }
  } catch (err) {
    console.error('User bots automation loop error:', err);
  } finally {
    userBotLoopRunning = false;
  }
}

export function startUserBotEngineLoop() {
  if (userBotLoopStarted) return;
  userBotLoopStarted = true;
  setTimeout(() => {
    runDueUserBotsStep();
  }, 8000);
  setInterval(() => {
    runDueUserBotsStep();
  }, 45_000);
}
