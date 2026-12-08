import { relations, sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  integer,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').unique(),
  username: text('username').notNull().unique(),
  email: text('email').notNull().unique(),
  passwordHash: text('password_hash'),
  dateOfBirth: text('date_of_birth').notNull(),
  role: text('role').notNull().default('USER'), // 'USER' | 'SUB_OWNER' | 'OWNER'
  status: text('status').notNull().default('ACTIVE'), // 'ACTIVE' | 'SUSPENDED' | 'BANNED'
  emailVerified: boolean('email_verified').notNull().default(false),
  emailVerificationToken: text('email_verification_token'),
  emailVerificationExpiresAt: timestamp('email_verification_expires_at'),
  passwordResetToken: text('password_reset_token'),
  passwordResetExpiresAt: timestamp('password_reset_expires_at'),
  mustChangePassword: boolean('must_change_password').notNull().default(false),
  tosAcceptedAt: timestamp('tos_accepted_at'),
  ageConfirmed13Plus: boolean('age_confirmed_13_plus').notNull().default(false),
  signupBonusAwarded: boolean('signup_bonus_awarded').notNull().default(false),
  subOwnerGrantAwarded: boolean('sub_owner_grant_awarded').notNull().default(false),
  avatarUrl: text('avatar_url').notNull().default(''),
  bio: text('bio').notNull().default(''),
  profilePublic: boolean('profile_public').notNull().default(true),
  themePreference: text('theme_preference').notNull().default('dark'),
  equippedBadge: text('equipped_badge').notNull().default(''),
  equippedFrame: text('equipped_frame').notNull().default(''),
  usernameLastChangedAt: timestamp('username_last_changed_at'),
  lastDailyRewardAt: timestamp('last_daily_reward_at'),
  dailyStreak: integer('daily_streak').notNull().default(0),
  isBot: boolean('is_bot').notNull().default(false),
  createdByOwnerId: integer('created_by_owner_id'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const wallets = pgTable('wallets', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull()
    .unique(),
  availableBalance: bigint('available_balance', { mode: 'bigint' }).notNull().default(sql`0`),
  lockedBalance: bigint('locked_balance', { mode: 'bigint' }).notNull().default(sql`0`),
  totalEarned: bigint('total_earned', { mode: 'bigint' }).notNull().default(sql`0`),
  totalSpent: bigint('total_spent', { mode: 'bigint' }).notNull().default(sql`0`),
  coinsReceived: bigint('coins_received', { mode: 'bigint' }).notNull().default(sql`0`),
  coinsSent: bigint('coins_sent', { mode: 'bigint' }).notNull().default(sql`0`),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const polls = pgTable('polls', {
  id: serial('id').primaryKey(),
  creatorId: integer('creator_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  question: text('question').notNull(),
  description: text('description').notNull().default(''),
  category: text('category').notNull(),
  imageUrl: text('image_url').notNull().default(''),
  status: text('status').notNull().default('OPEN'), // 'OPEN' | 'CLOSED' | 'REMOVED'
  winningOptionId: integer('winning_option_id'),
  totalPool: bigint('total_pool', { mode: 'bigint' }).notNull().default(sql`0`),
  totalVotes: integer('total_votes').notNull().default(0),
  closesAt: timestamp('closes_at').notNull(),
  closedAt: timestamp('closed_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const pollOptions = pgTable('poll_options', {
  id: serial('id').primaryKey(),
  pollId: integer('poll_id')
    .references(() => polls.id, { onDelete: 'cascade' })
    .notNull(),
  label: text('label').notNull(),
  sortOrder: integer('sort_order').notNull().default(0),
  totalStaked: bigint('total_staked', { mode: 'bigint' }).notNull().default(sql`0`),
  voteCount: integer('vote_count').notNull().default(0),
});

export const votes = pgTable(
  'votes',
  {
    id: serial('id').primaryKey(),
    pollId: integer('poll_id')
      .references(() => polls.id, { onDelete: 'cascade' })
      .notNull(),
    optionId: integer('option_id')
      .references(() => pollOptions.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    stakeAmount: bigint('stake_amount', { mode: 'bigint' }).notNull(),
    payoutAmount: bigint('payout_amount', { mode: 'bigint' }),
    outcome: text('outcome').notNull().default('PENDING'), // 'PENDING' | 'WON' | 'LOST' | 'REFUNDED'
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [uniqueIndex('votes_poll_user_idx').on(table.pollId, table.userId)],
);

export const transactions = pgTable('transactions', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  counterpartyId: integer('counterparty_id').references(() => users.id, { onDelete: 'set null' }),
  pollId: integer('poll_id').references(() => polls.id, { onDelete: 'set null' }),
  type: text('type').notNull(),
  amount: bigint('amount', { mode: 'bigint' }).notNull(),
  taxAmount: bigint('tax_amount', { mode: 'bigint' }).notNull().default(sql`0`),
  balanceAfter: bigint('balance_after', { mode: 'bigint' }).notNull(),
  description: text('description').notNull(),
  message: text('message').notNull().default(''),
  performedByUserId: integer('performed_by_user_id').references(() => users.id, {
    onDelete: 'set null',
  }),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const comments = pgTable('comments', {
  id: serial('id').primaryKey(),
  pollId: integer('poll_id')
    .references(() => polls.id, { onDelete: 'cascade' })
    .notNull(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  parentId: integer('parent_id'),
  content: text('content').notNull(),
  likeCount: integer('like_count').notNull().default(0),
  isDeleted: boolean('is_deleted').notNull().default(false),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const commentLikes = pgTable(
  'comment_likes',
  {
    id: serial('id').primaryKey(),
    commentId: integer('comment_id')
      .references(() => comments.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [uniqueIndex('comment_likes_unique_idx').on(table.commentId, table.userId)],
);

export const savedPolls = pgTable(
  'saved_polls',
  {
    id: serial('id').primaryKey(),
    pollId: integer('poll_id')
      .references(() => polls.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [uniqueIndex('saved_polls_unique_idx').on(table.pollId, table.userId)],
);

export const userBlocks = pgTable(
  'user_blocks',
  {
    id: serial('id').primaryKey(),
    blockerId: integer('blocker_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    blockedId: integer('blocked_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [uniqueIndex('user_blocks_unique_idx').on(table.blockerId, table.blockedId)],
);

export const reports = pgTable('reports', {
  id: serial('id').primaryKey(),
  reporterId: integer('reporter_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  targetType: text('target_type').notNull(), // 'POLL' | 'COMMENT' | 'USER'
  targetId: integer('target_id').notNull(),
  reason: text('reason').notNull(),
  details: text('details').notNull().default(''),
  status: text('status').notNull().default('OPEN'), // 'OPEN' | 'REVIEWED' | 'DISMISSED' | 'ACTION_TAKEN'
  reviewedById: integer('reviewed_by_id').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const notifications = pgTable('notifications', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  type: text('type').notNull(),
  title: text('title').notNull(),
  body: text('body').notNull(),
  linkPollId: integer('link_poll_id'),
  isRead: boolean('is_read').notNull().default(false),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const adminLogs = pgTable('admin_logs', {
  id: serial('id').primaryKey(),
  actorId: integer('actor_id').references(() => users.id, { onDelete: 'set null' }),
  action: text('action').notNull(),
  targetType: text('target_type').notNull(),
  targetId: integer('target_id'),
  details: text('details').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const platformSettings = pgTable('platform_settings', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const tosAcceptances = pgTable('tos_acceptances', {
  id: serial('id').primaryKey(),
  sessionFingerprint: text('session_fingerprint').notNull(),
  userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
  tosVersion: text('tos_version').notNull().default('2026-12-01'),
  ageConfirmed13Plus: boolean('age_confirmed_13_plus').notNull().default(true),
  acceptedAt: timestamp('accepted_at').defaultNow().notNull(),
});

export const arenaMatches = pgTable('arena_matches', {
  id: serial('id').primaryKey(),
  gameType: text('game_type').notNull(), // 'CHESS' | 'BLACKJACK' | 'ROULETTE' | 'COINFLIP' | 'MINES' | 'DICE' | 'HILO' | 'RPS'
  mode: text('mode').notNull(), // 'BOT' | 'PVP'
  status: text('status').notNull().default('WAITING'), // 'WAITING' | 'ACTIVE' | 'FINISHED' | 'CANCELLED'
  stakeAmount: bigint('stake_amount', { mode: 'bigint' }).notNull(),
  creatorId: integer('creator_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  opponentId: integer('opponent_id').references(() => users.id, { onDelete: 'set null' }),
  winnerId: integer('winner_id').references(() => users.id, { onDelete: 'set null' }),
  isDraw: boolean('is_draw').notNull().default(false),
  stateJson: text('state_json').notNull(),
  resultSummary: text('result_summary').notNull().default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const globalChatMessages = pgTable('global_chat_messages', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  message: text('message').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const marketAssets = pgTable('market_assets', {
  symbol: text('symbol').primaryKey(), // e.g., 'PTC', 'ETM', or user-created coins
  name: text('name').notNull(),
  tagline: text('tagline').notNull().default(''),
  network: text('network').notNull().default('CoinChain'),
  creatorId: integer('creator_id').references(() => users.id, { onDelete: 'set null' }),
  isCustom: boolean('is_custom').notNull().default(false),
  launchFeeCoins: bigint('launch_fee_coins', { mode: 'bigint' }).notNull().default(sql`0`),
  investedPoolCoins: bigint('invested_pool_coins', { mode: 'bigint' }).notNull().default(sql`0`),
  price: text('price').notNull(), // numeric string with decimals in Coins, e.g. '4280.50'
  openPrice: text('open_price').notNull(),
  highPrice: text('high_price').notNull(),
  lowPrice: text('low_price').notNull(),
  volatility: text('volatility').notNull().default('0.015'),
  historyJson: text('history_json').notNull().default('[]'), // array of recent { t, p }
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const marketHoldings = pgTable(
  'market_holdings',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    symbol: text('symbol')
      .references(() => marketAssets.symbol, { onDelete: 'cascade' })
      .notNull(),
    units: text('units').notNull().default('0'), // decimal string of simulated units held
    costBasisCoins: bigint('cost_basis_coins', { mode: 'bigint' }).notNull().default(sql`0`),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [uniqueIndex('market_holdings_user_symbol_idx').on(table.userId, table.symbol)],
);

export const marketPredictions = pgTable('market_predictions', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  symbol: text('symbol')
    .references(() => marketAssets.symbol, { onDelete: 'cascade' })
    .notNull(),
  direction: text('direction').notNull(), // 'UP' | 'DOWN'
  stakeAmount: bigint('stake_amount', { mode: 'bigint' }).notNull(),
  entryPrice: text('entry_price').notNull(),
  exitPrice: text('exit_price'),
  durationSec: integer('duration_sec').notNull(), // 15 | 30 | 60 | 300
  status: text('status').notNull().default('PENDING'), // 'PENDING' | 'WON' | 'LOST' | 'DRAW'
  payoutAmount: bigint('payout_amount', { mode: 'bigint' }).notNull().default(sql`0`),
  resolvesAt: timestamp('resolves_at').notNull(),
  resolvedAt: timestamp('resolved_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const promoCodes = pgTable('promo_codes', {
  id: serial('id').primaryKey(),
  code: text('code').notNull().unique(),
  rewardCoins: bigint('reward_coins', { mode: 'bigint' }).notNull(),
  maxUses: integer('max_uses').notNull().default(100),
  usedCount: integer('used_count').notNull().default(0),
  isActive: boolean('is_active').notNull().default(true),
  note: text('note').notNull().default(''),
  createdById: integer('created_by_id').references(() => users.id, { onDelete: 'set null' }),
  expiresAt: timestamp('expires_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const promoRedemptions = pgTable(
  'promo_redemptions',
  {
    id: serial('id').primaryKey(),
    codeId: integer('code_id')
      .references(() => promoCodes.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    rewardCoins: bigint('reward_coins', { mode: 'bigint' }).notNull(),
    redeemedAt: timestamp('redeemed_at').defaultNow().notNull(),
  },
  (table) => [uniqueIndex('promo_redemptions_code_user_idx').on(table.codeId, table.userId)],
);

export const shopPurchases = pgTable('shop_purchases', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  itemKey: text('item_key').notNull(),
  category: text('category').notNull(), // 'BADGE' | 'FRAME' | 'PERK' | 'PACK' | 'CHEST'
  priceCoins: bigint('price_coins', { mode: 'bigint' }).notNull(),
  rewardCoins: bigint('reward_coins', { mode: 'bigint' }).notNull().default(sql`0`),
  metadataJson: text('metadata_json').notNull().default('{}'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const polymarketMarkets = pgTable('polymarket_markets', {
  id: serial('id').primaryKey(),
  creatorId: integer('creator_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  question: text('question').notNull(),
  description: text('description').notNull().default(''),
  category: text('category').notNull().default('Crypto'),
  status: text('status').notNull().default('OPEN'), // 'OPEN' | 'RESOLVED' | 'CANCELLED'
  resolvedOutcome: text('resolved_outcome'), // 'YES' | 'NO' | null
  yesPoolCoins: bigint('yes_pool_coins', { mode: 'bigint' }).notNull().default(sql`0`),
  noPoolCoins: bigint('no_pool_coins', { mode: 'bigint' }).notNull().default(sql`0`),
  totalBets: integer('total_bets').notNull().default(0),
  closesAt: timestamp('closes_at').notNull(),
  resolvedAt: timestamp('resolved_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const polymarketBets = pgTable('polymarket_bets', {
  id: serial('id').primaryKey(),
  marketId: integer('market_id')
    .references(() => polymarketMarkets.id, { onDelete: 'cascade' })
    .notNull(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  side: text('side').notNull(), // 'YES' | 'NO'
  stakeAmount: bigint('stake_amount', { mode: 'bigint' }).notNull(),
  payoutAmount: bigint('payout_amount', { mode: 'bigint' }),
  outcome: text('outcome').notNull().default('PENDING'), // 'PENDING' | 'WON' | 'LOST' | 'REFUNDED'
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const userAchievements = pgTable(
  'user_achievements',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    badgeKey: text('badge_key').notNull(),
    label: text('label').notNull(),
    description: text('description').notNull().default(''),
    accentColor: text('accent_color').notNull().default('#8B5CF6'),
    grantedById: integer('granted_by_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [uniqueIndex('user_achievements_user_key_idx').on(table.userId, table.badgeKey)],
);

export const userBots = pgTable('user_bots', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  botType: text('bot_type').notNull(), // 'COIN_MINER' | 'CRYPTO_TRADER' | 'POLL_VOTER' | 'POLYMARKET_SNIPER'
  name: text('name').notNull(),
  isActive: boolean('is_active').notNull().default(true),
  pricePaidCoins: bigint('price_paid_coins', { mode: 'bigint' }).notNull(),
  budgetPerAction: bigint('budget_per_action', { mode: 'bigint' }).notNull().default(sql`500000`),
  runsCount: integer('runs_count').notNull().default(0),
  totalProfitCoins: bigint('total_profit_coins', { mode: 'bigint' }).notNull().default(sql`0`),
  lastActionSummary: text('last_action_summary').notNull().default(''),
  lastRunAt: timestamp('last_run_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const userBotLogs = pgTable('user_bot_logs', {
  id: serial('id').primaryKey(),
  botId: integer('bot_id')
    .references(() => userBots.id, { onDelete: 'cascade' })
    .notNull(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  actionType: text('action_type').notNull(),
  summary: text('summary').notNull(),
  deltaCoins: bigint('delta_coins', { mode: 'bigint' }).notNull().default(sql`0`),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const giveawayRedemptions = pgTable(
  'giveaway_redemptions',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    rewardCoins: bigint('reward_coins', { mode: 'bigint' }).notNull(),
    redeemedAt: timestamp('redeemed_at').defaultNow().notNull(),
  },
  (table) => [uniqueIndex('giveaway_redemptions_user_idx').on(table.userId)],
);

export const friendships = pgTable(
  'friendships',
  {
    id: serial('id').primaryKey(),
    requesterId: integer('requester_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    receiverId: integer('receiver_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    status: text('status').notNull().default('PENDING'), // 'PENDING' | 'ACCEPTED' | 'DECLINED'
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('friendships_requester_receiver_idx').on(table.requesterId, table.receiverId),
  ],
);

export const userFollows = pgTable(
  'user_follows',
  {
    id: serial('id').primaryKey(),
    followerId: integer('follower_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    followingId: integer('following_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [uniqueIndex('user_follows_unique_idx').on(table.followerId, table.followingId)],
);

// Relations
export const usersRelations = relations(users, ({ one, many }) => ({
  wallet: one(wallets, {
    fields: [users.id],
    references: [wallets.userId],
  }),
  polls: many(polls),
  votes: many(votes),
  transactions: many(transactions),
  notifications: many(notifications),
}));

export const pollsRelations = relations(polls, ({ one, many }) => ({
  creator: one(users, {
    fields: [polls.creatorId],
    references: [users.id],
  }),
  options: many(pollOptions),
  votes: many(votes),
  comments: many(comments),
}));

export const pollOptionsRelations = relations(pollOptions, ({ one, many }) => ({
  poll: one(polls, {
    fields: [pollOptions.pollId],
    references: [polls.id],
  }),
  votes: many(votes),
}));
