import crypto from 'node:crypto';
import { and, desc, eq, gt, gte, sql } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  marketAssets,
  marketHoldings,
  notifications,
  pollOptions,
  polls,
  polymarketBets,
  polymarketMarkets,
  transactions,
  userFollows,
  users,
  votes,
  wallets,
} from '../db/schema.ts';
import {
  executeMarketBuyOrder,
  executeMarketSellOrder,
  loadSerializedMarketAssets,
} from './market-engine.ts';
import { broadcastMarketTick } from './market-ws.ts';

interface BotDefinition {
  username: string;
  bio: string;
}

const BOT_PROFILES: BotDefinition[] = [
  {
    username: 'CryptoExpert1',
    bio: 'Tracking market cycles, Layer-1 networks & daily community sentiment.',
  },
  {
    username: 'PollMaster_NL',
    bio: 'Daily polls on tech, gaming, crypto, and trending debates.',
  },
  {
    username: 'MarketMaven',
    bio: 'Long-term coin strategist & momentum watcher.',
  },
  {
    username: 'TrendWatcher99',
    bio: 'Spotting tomorrow’s big opinions before the crowd.',
  },
  {
    username: 'PixelOracle',
    bio: 'Gaming, esports, and digital economy predictions.',
  },
  {
    username: 'AlphaTrader7',
    bio: 'Active investor across CoinChain, EthosNet & SolarixNet.',
  },
  {
    username: 'CoinStrategist',
    bio: 'Risk-managed staking and community poll research.',
  },
  {
    username: 'DailyPredictor',
    bio: 'Never miss a daily poll or fresh community token launch.',
  },
  {
    username: 'TechInsider_24',
    bio: 'AI, hardware, software & startup ecosystem debates.',
  },
  {
    username: 'LuckyAnalyst',
    bio: 'Testing predictions across community polls and crypto markets.',
  },
];

const TARGET_SERVER_BOT_COUNT = 19000;
const BOT_INITIAL_COINS = 50_000_000n;
const BOT_MIN_REPLENISH_THRESHOLD = 2_000_000n;
const BOT_REPLENISH_AMOUNT = 15_000_000n;

const BOT_NAME_PREFIXES = [
  'Alpha', 'Nova', 'Pulse', 'Apex', 'Delta', 'Vortex', 'Zen', 'Orbit', 'Pixel', 'Prime',
  'Hyper', 'Neon', 'Flux', 'Lunar', 'Solar', 'Quant', 'Chain', 'Vault', 'Mint', 'Stake',
  'Crypto', 'Trend', 'Signal', 'Radar', 'Turbo', 'Atlas', 'Echo', 'Spark', 'Titan', 'Vertex',
  'Chrono', 'Prism', 'Matrix', 'Cipher', 'Vector', 'Nexus', 'Fusion', 'Summit', 'Beacon', 'Aether',
  'Cobalt', 'Krypton', 'Stratos', 'Solarix', 'Ethos', 'Poll', 'Coin', 'Market', 'Chart', 'Swift',
];

const BOT_NAME_SUFFIXES = [
  'Trader', 'Voter', 'Analyst', 'Watcher', 'Hunter', 'Whale', 'Scout', 'Oracle', 'Guru', 'Master',
  'Bull', 'Shark', 'Miner', 'Node', 'Pro', 'Edge', 'Mind', 'Lab', 'Flow', 'Peak',
  'Hawk', 'Fox', 'Wolf', 'Sage', 'Ace', 'Hero', 'Star', 'Core', 'Pulse', 'Desk',
];

const BOT_BIO_TEMPLATES = [
  'Active predictor across CoinPoll polls, crypto markets, and Polymarket.',
  'Tracking community sentiment, Layer-1 momentum, and daily odds.',
  'Automated market participant staking virtual coins across trending polls.',
  'Watching CoinChain, EthosNet, and custom token launches 24/7.',
  'Testing strategies on live community prediction pools and token swings.',
  'Following top creators and discovering high-conviction community polls.',
  'Virtual coin strategist scanning market ticks and closing poll odds.',
  'Daily voter, Polymarket participant, and community token trader.',
];

function buildGeneratedBotProfiles(): BotDefinition[] {
  const result: BotDefinition[] = [...BOT_PROFILES];
  const seen = new Set(result.map((b) => b.username.toLowerCase()));
  let idx = 1;

  while (result.length < TARGET_SERVER_BOT_COUNT) {
    const prefix = BOT_NAME_PREFIXES[(idx * 7) % BOT_NAME_PREFIXES.length];
    const suffix = BOT_NAME_SUFFIXES[(idx * 13 + Math.floor(idx / 50)) % BOT_NAME_SUFFIXES.length];
    const username = `${prefix}${suffix}_${idx}`;
    if (!seen.has(username.toLowerCase())) {
      seen.add(username.toLowerCase());
      result.push({
        username,
        bio: BOT_BIO_TEMPLATES[idx % BOT_BIO_TEMPLATES.length],
      });
    }
    idx += 1;
  }

  return result;
}

interface PollTemplate {
  question: string;
  description: string;
  category: string;
  options: string[];
}

const DAILY_POLL_TEMPLATES: PollTemplate[] = [
  {
    question: 'Will PollCoin (PTC) outperform EthosMint (ETM) over the next 7 days?',
    description: 'Community crypto sentiment check on CoinPoll’s two flagship market indices.',
    category: 'Technology',
    options: ['PTC leads', 'ETM leads', 'About even'],
  },
  {
    question: 'Which crypto network will attract the most new tokens this month?',
    description: 'Vote for the simulated chain with the strongest builder momentum.',
    category: 'Technology',
    options: ['CoinChain (CNX-20)', 'EthosNet (ETM-20)', 'SolarixNet (SLR-SPL)', 'ZapperNet'],
  },
  {
    question: 'PC Gaming vs Console Gaming: Which platform wins in 2027?',
    description: 'Consider exclusives, frame rates, mod support, and overall value.',
    category: 'Gaming',
    options: ['PC Gaming', 'Console Gaming', 'Cloud / Handheld'],
  },
  {
    question: 'Are AI coding assistants making solo developers stronger than small teams?',
    description: 'Share your prediction on how fast modern software is built.',
    category: 'Technology',
    options: ['Yes, huge boost', 'Still need teams', 'Too early to call'],
  },
  {
    question: 'Best late-night food after a long gaming session?',
    description: 'Classic food showdown — stake your coins on the winner.',
    category: 'Food',
    options: ['Pepperoni Pizza', 'Loaded Fries', 'Crispy Tacos', 'Ramen'],
  },
  {
    question: 'Which music genre dominates workout playlists right now?',
    description: 'Pick the sound that fuels the most sessions.',
    category: 'Music',
    options: ['Hip-Hop / Trap', 'Electronic / EDM', 'Rock / Metal', 'Pop'],
  },
  {
    question: 'Will virtual community tokens become more popular than standard points?',
    description: 'Prediction on how social apps reward active members.',
    category: 'General',
    options: ['Yes, definitely', 'No, hype fades'],
  },
  {
    question: 'Morning routine debate: Coffee first or cold water & workout first?',
    description: 'Which lifestyle habit wins the majority vote today?',
    category: 'Lifestyle',
    options: ['Coffee first', 'Workout & water first'],
  },
  {
    question: 'Which competitive esport title has the highest skill ceiling?',
    description: 'Compare mechanics, game sense, and team strategy.',
    category: 'Gaming',
    options: ['Counter-Strike 2', 'League of Legends', 'Valorant', 'Rocket League'],
  },
  {
    question: 'Champions League vs World Cup: Which trophy means more to players?',
    description: 'Club prestige versus national glory — where is your stake?',
    category: 'Sports',
    options: ['World Cup', 'Champions League'],
  },
  {
    question: 'Dark Mode everywhere or Light Mode during daytime work?',
    description: 'UI preference poll across the CoinPoll community.',
    category: 'Lifestyle',
    options: ['Dark Mode 24/7', 'Auto Day / Night', 'Light Mode'],
  },
  {
    question: 'Streaming movies at home vs going to the cinema in 2027?',
    description: 'Big screen sound vs comfort on the couch.',
    category: 'Entertainment',
    options: ['Cinema theater', 'Stream at home'],
  },
  {
    question: 'Best strategy when a brand-new user coin launches on CoinPoll?',
    description: 'How do smart investors approach early 15M token launches?',
    category: 'General',
    options: ['Invest early & hold', 'Watch bot volume first', 'Trade quick swings'],
  },
  {
    question: 'Smartphones in 5 years: Foldable screens or classic slab phones?',
    description: 'Predict which form factor wins mainstream adoption.',
    category: 'Technology',
    options: ['Classic slab', 'Foldables take over'],
  },
  {
    question: 'Burgers vs Fried Chicken: Which fast food staple wins overall?',
    description: 'Settle the ultimate comfort food rivalry.',
    category: 'Food',
    options: ['Juicy Burger', 'Crispy Fried Chicken'],
  },
  {
    question: 'Will short-form video stay #1 over long podcasts & streams?',
    description: 'Attention span vs deep-dive content.',
    category: 'Entertainment',
    options: ['Short-form stays #1', 'Long-form wins back'],
  },
  {
    question: 'Should every new poll run for 24 hours or 72 hours for best rewards?',
    description: 'Vote on your favorite closing window for CoinPoll pools.',
    category: 'General',
    options: ['24 hours (fast payouts)', '72 hours (bigger pools)'],
  },
  {
    question: 'Formula 1 vs MotoGP: Which motorsport delivers better Sunday racing?',
    description: 'Speed, overtakes, and pure adrenaline.',
    category: 'Sports',
    options: ['Formula 1', 'MotoGP'],
  },
];

interface PolymarketTemplate {
  question: string;
  description: string;
  category: string;
  durationHours: number;
}

const DAILY_POLYMARKET_TEMPLATES: PolymarketTemplate[] = [
  {
    question: 'Will Bitcoin (BTC) close above $125,000 before the end of this quarter?',
    description: 'Resolves YES if major spot market indices hit and hold above $125K before deadline.',
    category: 'Crypto',
    durationHours: 72,
  },
  {
    question: 'Will PollCoin (PTC) reach +25% weekly gains on the CoinPoll Exchange?',
    description: 'Tracks simulated PTC momentum across user and bot liquidity orders.',
    category: 'Crypto',
    durationHours: 48,
  },
  {
    question: 'Will at least 3 new custom 15M-fee community tokens launch this week?',
    description: 'Resolves YES when 3 or more creators mint new tokens in Crypto Wallet.',
    category: 'Crypto',
    durationHours: 96,
  },
  {
    question: 'Will open-weight AI models top the major coding benchmarks this month?',
    description: 'Evaluates public developer leaderboards across reasoning and code synthesis.',
    category: 'Technology',
    durationHours: 72,
  },
  {
    question: 'Will Ethereum Layer-2 daily transactions exceed mainnet by 10x this month?',
    description: 'Measures rollup throughput across major EVM scaling networks.',
    category: 'Crypto',
    durationHours: 72,
  },
  {
    question: 'Will GTA VI announce an earlier PC release window before year-end?',
    description: 'Resolves YES on official publisher confirmation for a PC launch window.',
    category: 'Gaming',
    durationHours: 96,
  },
  {
    question: 'Will central banks deliver at least two rate cuts in the next 6 months?',
    description: 'Macro economy prediction tracked against major policy meetings.',
    category: 'Economy',
    durationHours: 120,
  },
  {
    question: 'Will global EV sales surpass 30% of new car registrations this year?',
    description: 'Industry market share prediction covering passenger electric vehicles.',
    category: 'World',
    durationHours: 120,
  },
  {
    question: 'Will a European club win the upcoming FIFA Club World tournament?',
    description: 'Resolves YES if the champion trophy goes to a UEFA club.',
    category: 'Sports',
    durationHours: 96,
  },
  {
    question: 'Will CoinPoll community polls cross 100M total staked coins this week?',
    description: 'Tracks combined pool liquidity across active community polls and markets.',
    category: 'General',
    durationHours: 48,
  },
];

let botSeeded = false;
let botSeedPromise: Promise<void> | null = null;
let botLoopStarted = false;
let botStepRunning = false;

export async function ensureBotsSeeded(): Promise<void> {
  if (botSeeded) return;
  if (botSeedPromise) return botSeedPromise;

  botSeedPromise = (async () => {
    const [countRow] = await db
      .select({ count: sql<number>`COUNT(*)::int` })
      .from(users)
      .where(eq(users.isBot, true));

    if ((countRow?.count ?? 0) >= TARGET_SERVER_BOT_COUNT) {
      botSeeded = true;
      return;
    }

    const existingBotRows = await db
      .select({ id: users.id, username: users.username, isBot: users.isBot })
      .from(users)
      .where(eq(users.isBot, true));

    if (existingBotRows.length >= TARGET_SERVER_BOT_COUNT) {
      botSeeded = true;
      return;
    }

    const allBotProfiles = buildGeneratedBotProfiles();
    const existingUsernameSet = new Set(existingBotRows.map((b) => b.username.toLowerCase()));

    // Ensure flagship BOT_PROFILES that might have existed as non-bots are marked isBot=true
    const flagshipNames = BOT_PROFILES.map((b) => b.username.toLowerCase());
    const existingFlagships = await db
      .select({ id: users.id, username: users.username, isBot: users.isBot })
      .from(users)
      .where(sql`LOWER(${users.username}) IN (${sql.join(flagshipNames.map((n) => sql`${n}`), sql`, `)})`);

    for (const row of existingFlagships) {
      existingUsernameSet.add(row.username.toLowerCase());
      if (!row.isBot) {
        await db.update(users).set({ isBot: true, emailVerified: true }).where(eq(users.id, row.id));
      }
    }

    const missing = allBotProfiles.filter((def) => !existingUsernameSet.has(def.username.toLowerCase()));
    if (missing.length === 0) {
      botSeeded = true;
      return;
    }

    const BATCH_SIZE = 1000;
    for (let i = 0; i < missing.length; i += BATCH_SIZE) {
      const chunk = missing.slice(i, i + BATCH_SIZE);
      await db.transaction(async (tx) => {
        const insertedUsers = await tx
          .insert(users)
          .values(
            chunk.map((def) => ({
              username: def.username,
              email: `bot.${def.username.toLowerCase()}@bot.coinpoll.local`,
              passwordHash: null,
              dateOfBirth: '1994-06-15',
              role: 'USER',
              status: 'ACTIVE',
              emailVerified: true,
              isBot: true,
              tosAcceptedAt: new Date(),
              ageConfirmed13Plus: true,
              signupBonusAwarded: true,
              bio: def.bio,
            })),
          )
          .onConflictDoNothing()
          .returning({ id: users.id, username: users.username });

        if (insertedUsers.length === 0) return;

        const isFlagshipSet = new Set(flagshipNames);
        const walletValues = insertedUsers.map((u, idx) => {
          const startingCoins = isFlagshipSet.has(u.username.toLowerCase())
            ? BOT_INITIAL_COINS
            : BigInt(2_500_000 + ((i + idx * 7919) % 47_500_000));
          return {
            userId: u.id,
            availableBalance: startingCoins,
            lockedBalance: 0n,
            totalEarned: startingCoins,
            totalSpent: 0n,
            coinsReceived: 0n,
            coinsSent: 0n,
          };
        });

        await tx.insert(wallets).values(walletValues).onConflictDoNothing();
      });
    }

    botSeeded = true;
  })().finally(() => {
    botSeedPromise = null;
  });

  return botSeedPromise;
}

async function replenishLowBotWallets(): Promise<void> {
  await db.execute(sql`
    UPDATE wallets w
    SET available_balance = w.available_balance + ${BOT_REPLENISH_AMOUNT},
        total_earned = w.total_earned + ${BOT_REPLENISH_AMOUNT},
        updated_at = NOW()
    FROM users u
    WHERE w.user_id = u.id
      AND u.is_bot = true
      AND u.status = 'ACTIVE'
      AND w.available_balance < ${BOT_MIN_REPLENISH_THRESHOLD}
  `);
}

async function sampleBotsWithWallets(limit = 30, minAvailableCoins = 0n) {
  const rows = await db
    .select({
      user: users,
      wallet: wallets,
    })
    .from(users)
    .innerJoin(wallets, eq(wallets.userId, users.id))
    .where(
      and(
        eq(users.isBot, true),
        eq(users.status, 'ACTIVE'),
        gte(wallets.availableBalance, minAvailableCoins),
      ),
    )
    .orderBy(sql`RANDOM()`)
    .limit(limit);

  return rows;
}

export async function ensureDailyBotPolls(): Promise<void> {
  const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000);

  const recentBotPolls = await db
    .select({ id: polls.id })
    .from(polls)
    .innerJoin(users, eq(polls.creatorId, users.id))
    .where(and(eq(users.isBot, true), gte(polls.createdAt, since24h)));

  const targetDailyPolls = 4;
  const needed = Math.max(0, targetDailyPolls - recentBotPolls.length);
  if (needed === 0) return;

  const bots = await sampleBotsWithWallets(5);
  if (bots.length === 0) return;

  const existingPolls = await db
    .select({ question: polls.question })
    .from(polls)
    .orderBy(desc(polls.createdAt))
    .limit(60);
  const usedQuestions = new Set(existingPolls.map((p) => p.question.toLowerCase()));

  const candidates = DAILY_POLL_TEMPLATES.filter(
    (t) => !usedQuestions.has(t.question.toLowerCase()),
  );
  if (candidates.length === 0) return;

  const toCreate = Math.min(needed, 2); // Create up to 2 per cycle until daily target is met
  for (let i = 0; i < toCreate; i++) {
    const idx = crypto.randomInt(0, candidates.length);
    const tpl = candidates.splice(idx, 1)[0];
    if (!tpl) break;

    const creator = bots[crypto.randomInt(0, bots.length)].user;
    const durationHours = [24, 36, 48, 72][crypto.randomInt(0, 4)];
    const closesAt = new Date(Date.now() + durationHours * 3600_000);

    await db.transaction(async (tx) => {
      const [createdPoll] = await tx
        .insert(polls)
        .values({
          creatorId: creator.id,
          question: tpl.question,
          description: tpl.description,
          category: tpl.category,
          imageUrl: '',
          status: 'OPEN',
          totalPool: 0n,
          totalVotes: 0,
          closesAt,
        })
        .returning();

      for (let j = 0; j < tpl.options.length; j++) {
        await tx.insert(pollOptions).values({
          pollId: createdPoll.id,
          label: tpl.options[j],
          sortOrder: j,
          totalStaked: 0n,
          voteCount: 0,
        });
      }
    });
  }
}

async function runBotVoteStep(): Promise<void> {
  const bots = await sampleBotsWithWallets(30, 10_000n);
  if (bots.length === 0) return;

  const now = new Date();
  const openPolls = await db
    .select()
    .from(polls)
    .where(and(eq(polls.status, 'OPEN'), gt(polls.closesAt, now)))
    .orderBy(polls.totalVotes, desc(polls.createdAt))
    .limit(12);

  if (openPolls.length === 0) return;

  // Vote up to 6 times across open polls per cycle with thousands of server bots available
  const picks = Math.min(6, bots.length);
  for (let pIdx = 0; pIdx < picks; pIdx++) {
    const poll = openPolls[crypto.randomInt(0, openPolls.length)];
    const chosenBot = bots[pIdx % bots.length].user;

    const opts = await db
      .select()
      .from(pollOptions)
      .where(eq(pollOptions.pollId, poll.id));
    if (opts.length < 2) continue;

    const chosenOption = opts[crypto.randomInt(0, opts.length)];
    const stakes = [10_000n, 25_000n, 50_000n, 100_000n, 250_000n];
    const stake = stakes[crypto.randomInt(0, stakes.length)];

    await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT id FROM polls WHERE id = ${poll.id} FOR UPDATE`);
      const [freshPoll] = await tx.select().from(polls).where(eq(polls.id, poll.id));
      if (!freshPoll || freshPoll.status !== 'OPEN' || freshPoll.closesAt <= new Date()) return;

      const existing = await tx
        .select({ id: votes.id })
        .from(votes)
        .where(and(eq(votes.pollId, poll.id), eq(votes.userId, chosenBot.id)));
      if (existing.length > 0) return;

      await tx.execute(sql`SELECT id FROM wallets WHERE user_id = ${chosenBot.id} FOR UPDATE`);
      const [w] = await tx.select().from(wallets).where(eq(wallets.userId, chosenBot.id));
      if (!w || w.availableBalance < stake) return;

      const newAvail = w.availableBalance - stake;
      await tx
        .update(wallets)
        .set({
          availableBalance: newAvail,
          lockedBalance: w.lockedBalance + stake,
          totalSpent: w.totalSpent + stake,
          updatedAt: new Date(),
        })
        .where(eq(wallets.userId, chosenBot.id));

      await tx.insert(votes).values({
        pollId: poll.id,
        optionId: chosenOption.id,
        userId: chosenBot.id,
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
        userId: chosenBot.id,
        pollId: poll.id,
        type: 'POLL_STAKE',
        amount: -stake,
        taxAmount: 0n,
        balanceAfter: newAvail,
        description: `Voted "${chosenOption.label}" on poll #${poll.id}`,
      });

      if (freshPoll.creatorId !== chosenBot.id) {
        const [creator] = await tx
          .select({ isBot: users.isBot })
          .from(users)
          .where(eq(users.id, freshPoll.creatorId));
        if (creator && !creator.isBot) {
          await tx.insert(notifications).values({
            userId: freshPoll.creatorId,
            type: 'POLL_VOTE',
            title: 'New vote on your poll',
            body: `${chosenBot.username} staked ${stake.toString()} coins on "${freshPoll.question.slice(0, 60)}"`,
            linkPollId: poll.id,
          });
        }
      }
    });
  }
}

async function runBotCryptoStep(): Promise<void> {
  const bots = await sampleBotsWithWallets(6, 100_000n);
  if (bots.length === 0) return;

  const assets = await db.select().from(marketAssets);
  if (assets.length === 0) return;

  const customAssets = assets.filter((a) => a.isCustom);
  let changed = false;
  const tradesCount = Math.min(3, bots.length);

  for (let i = 0; i < tradesCount; i++) {
    // Give custom user-created coins higher chance of bot investment so launch activity feels alive
    const poolToChoose =
      customAssets.length > 0 && crypto.randomInt(0, 10) < 6 ? customAssets : assets;
    const asset = poolToChoose[crypto.randomInt(0, poolToChoose.length)];

    const botItem = bots[i];
    const bot = botItem.user;
    const avail = botItem.wallet.availableBalance;
    if (avail < 100_000n) continue;

    let traded = false;
    const actionRoll = crypto.randomInt(0, 100);

    if (actionRoll < 18) {
      // Occasional profit taking if bot holds units
      const [holding] = await db
        .select()
        .from(marketHoldings)
        .where(and(eq(marketHoldings.userId, bot.id), eq(marketHoldings.symbol, asset.symbol)));
      if (holding && Number(holding.units) > 0.01) {
        const fraction = crypto.randomInt(25, 55) / 100;
        const sellRes = await executeMarketSellOrder({
          userId: bot.id,
          symbol: asset.symbol,
          requestedUnits: Number(holding.units) * fraction,
          sellAll: false,
        });
        if (sellRes.status === 200) {
          traded = true;
          changed = true;
        }
      }
    }

    if (!traded) {
      const maxSpend = Number(avail / 8n);
      const amountNum = Math.min(maxSpend, crypto.randomInt(100_000, 3_500_000));
      if (amountNum >= 50_000) {
        const buyRes = await executeMarketBuyOrder({
          userId: bot.id,
          symbol: asset.symbol,
          spendCoins: BigInt(amountNum),
        });
        if (buyRes.status === 200) changed = true;
      }
    }
  }

  if (changed) {
    const updatedAssets = await loadSerializedMarketAssets();
    broadcastMarketTick(updatedAssets);
  }
}

async function ensureDailyBotPolymarkets(): Promise<void> {
  const openMarkets = await db
    .select({ id: polymarketMarkets.id, question: polymarketMarkets.question })
    .from(polymarketMarkets)
    .where(eq(polymarketMarkets.status, 'OPEN'));

  const targetOpen = 4;
  if (openMarkets.length >= targetOpen) return;

  const bots = await sampleBotsWithWallets(5);
  if (bots.length === 0) return;

  const existingAll = await db
    .select({ question: polymarketMarkets.question })
    .from(polymarketMarkets)
    .orderBy(desc(polymarketMarkets.createdAt))
    .limit(50);
  const used = new Set(existingAll.map((m) => m.question.toLowerCase()));

  const candidates = DAILY_POLYMARKET_TEMPLATES.filter((t) => !used.has(t.question.toLowerCase()));
  const pool = candidates.length > 0 ? candidates : DAILY_POLYMARKET_TEMPLATES;
  const needed = Math.min(2, targetOpen - openMarkets.length);

  for (let i = 0; i < needed; i++) {
    const tpl = pool[crypto.randomInt(0, pool.length)];
    const creator = bots[crypto.randomInt(0, bots.length)].user;
    const closesAt = new Date(Date.now() + tpl.durationHours * 3600_000);
    await db.insert(polymarketMarkets).values({
      creatorId: creator.id,
      question: tpl.question,
      description: tpl.description,
      category: tpl.category,
      status: 'OPEN',
      closesAt,
    });
  }
}

async function runBotPolymarketStep(): Promise<void> {
  const bots = await sampleBotsWithWallets(8, 25_000n);
  if (bots.length === 0) return;

  const now = new Date();
  const openMarkets = await db
    .select()
    .from(polymarketMarkets)
    .where(and(eq(polymarketMarkets.status, 'OPEN'), gt(polymarketMarkets.closesAt, now)))
    .orderBy(polymarketMarkets.totalBets, desc(polymarketMarkets.createdAt))
    .limit(10);

  if (openMarkets.length === 0) return;

  const betsCount = Math.min(3, bots.length);
  for (let i = 0; i < betsCount; i++) {
    const market = openMarkets[crypto.randomInt(0, openMarkets.length)];
    const chosenBot = bots[i].user;
    const side: 'YES' | 'NO' = crypto.randomInt(0, 2) === 0 ? 'YES' : 'NO';
    const stakes = [25_000n, 50_000n, 100_000n, 250_000n, 500_000n];
    const stake = stakes[crypto.randomInt(0, stakes.length)];

    await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT id FROM polymarket_markets WHERE id = ${market.id} FOR UPDATE`);
      const [fresh] = await tx
        .select()
        .from(polymarketMarkets)
        .where(eq(polymarketMarkets.id, market.id));
      if (!fresh || fresh.status !== 'OPEN' || fresh.closesAt <= new Date()) return;

      await tx.execute(sql`SELECT id FROM wallets WHERE user_id = ${chosenBot.id} FOR UPDATE`);
      const [w] = await tx.select().from(wallets).where(eq(wallets.userId, chosenBot.id));
      if (!w || w.availableBalance < stake) return;

      const newAvail = w.availableBalance - stake;
      await tx
        .update(wallets)
        .set({
          availableBalance: newAvail,
          lockedBalance: w.lockedBalance + stake,
          totalSpent: w.totalSpent + stake,
          updatedAt: new Date(),
        })
        .where(eq(wallets.userId, chosenBot.id));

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
        userId: chosenBot.id,
        side,
        stakeAmount: stake,
        outcome: 'PENDING',
      });

      await tx.insert(transactions).values({
        userId: chosenBot.id,
        type: 'POLYMARKET_BET',
        amount: -stake,
        taxAmount: 0n,
        balanceAfter: newAvail,
        description: `Polymarket ${side} stake (${stake.toLocaleString('en-US')} coins)`,
      });
    });
  }
}

const TARGET_OWNER_BOT_FOLLOWERS = 11837;
let ownerBotFollowersSeeded = false;

export async function ensureOwnerBotFollowers(): Promise<void> {
  if (ownerBotFollowersSeeded) return;

  const [owner] = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.role, 'OWNER'))
    .limit(1);

  if (!owner) return;

  const [countRow] = await db
    .select({ count: sql<number>`COUNT(*)::int` })
    .from(userFollows)
    .innerJoin(users, eq(userFollows.followerId, users.id))
    .where(and(eq(userFollows.followingId, owner.id), eq(users.isBot, true)));

  const currentBotFollowers = countRow?.count ?? 0;
  if (currentBotFollowers >= TARGET_OWNER_BOT_FOLLOWERS) {
    ownerBotFollowersSeeded = true;
    return;
  }

  const needed = TARGET_OWNER_BOT_FOLLOWERS - currentBotFollowers;
  await db.execute(sql`
    INSERT INTO user_follows (follower_id, following_id)
    SELECT u.id, ${owner.id}
    FROM users u
    WHERE u.is_bot = true
      AND u.status = 'ACTIVE'
      AND u.id <> ${owner.id}
      AND NOT EXISTS (
        SELECT 1 FROM user_follows uf
        WHERE uf.follower_id = u.id AND uf.following_id = ${owner.id}
      )
    ORDER BY u.id ASC
    LIMIT ${needed}
    ON CONFLICT (follower_id, following_id) DO NOTHING
  `);

  ownerBotFollowersSeeded = true;
}

export async function runBotAutomationStep(): Promise<void> {
  if (botStepRunning) return;
  botStepRunning = true;
  try {
    await ensureBotsSeeded();
    await ensureOwnerBotFollowers();
    await replenishLowBotWallets();
    await ensureDailyBotPolls();
    await ensureDailyBotPolymarkets();
    await runBotVoteStep();
    await runBotPolymarketStep();
    await runBotCryptoStep();
  } catch (err) {
    console.error('Bot automation step error:', err);
  } finally {
    botStepRunning = false;
  }
}

export function startBotEngineLoop(): void {
  if (botLoopStarted) return;
  botLoopStarted = true;
  // Delay slightly after boot so DB schema/bootstrap settles
  setTimeout(() => {
    runBotAutomationStep();
  }, 4000);
  setInterval(() => {
    runBotAutomationStep();
  }, 35_000);
}
