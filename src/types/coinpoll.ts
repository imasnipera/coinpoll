export type UserRole = 'USER' | 'SUB_OWNER' | 'OWNER';
export type UserStatus = 'ACTIVE' | 'SUSPENDED' | 'BANNED';

export interface WalletSummary {
  availableBalance: string;
  lockedBalance: string;
  totalBalance: string;
  totalEarned: string;
  totalSpent: string;
  coinsReceived: string;
  coinsSent: string;
}

export interface AuthUser {
  id: number;
  username: string;
  email: string;
  role: UserRole;
  status: UserStatus;
  emailVerified: boolean;
  googleLinked: boolean;
  hasPassword: boolean;
  isAdult18Plus: boolean;
  mustChangePassword: boolean;
  signupBonusAwarded: boolean;
  avatarUrl: string;
  bio: string;
  profilePublic: boolean;
  themePreference: 'dark' | 'light';
  equippedBadge?: string;
  equippedFrame?: string;
  dailyStreak: number;
  lastDailyRewardAt: string | null;
  usernameLastChangedAt: string | null;
  createdAt: string;
  wallet: WalletSummary;
}

export interface PublicUser {
  id: number;
  username: string;
  role: UserRole;
  emailVerified: boolean;
  isBot?: boolean;
  avatarUrl: string;
  bio: string;
  equippedBadge?: string;
  equippedFrame?: string;
  createdAt: string;
}

export interface PollOption {
  id: number;
  label: string;
  totalStaked: string;
  voteCount: number;
  percentage: number;
}

export interface PollItem {
  id: number;
  question: string;
  description: string;
  category: string;
  imageUrl: string;
  status: 'OPEN' | 'CLOSED' | 'REMOVED';
  winningOptionId: number | null;
  totalPool: string;
  totalVotes: number;
  closesAt: string;
  closedAt: string | null;
  createdAt: string;
  creator: PublicUser | null;
  commentCount: number;
  isSaved: boolean;
  userVote: {
    optionId: number;
    stakeAmount: string;
    payoutAmount: string | null;
    outcome: 'PENDING' | 'WON' | 'LOST' | 'REFUNDED';
  } | null;
  options: PollOption[];
}

export interface PollComment {
  id: number;
  pollId: number;
  parentId: number | null;
  content: string;
  likeCount: number;
  isLiked: boolean;
  author: PublicUser | null;
  createdAt: string;
}

export interface TransactionItem {
  id: number;
  type: string;
  amount: string;
  taxAmount: string;
  balanceAfter: string;
  description: string;
  message: string;
  pollId: number | null;
  counterpartyUsername: string | null;
  performedByUsername: string | null;
  username?: string;
  createdAt: string;
}

export interface NotificationItem {
  id: number;
  type: string;
  title: string;
  body: string;
  linkPollId: number | null;
  isRead: boolean;
  createdAt: string;
}

export interface LeaderboardEntry {
  rank: number;
  user: PublicUser;
  totalBalance: string;
  periodScore: string;
  winRate: number;
  totalVotes: number;
  pollsCreated: number;
  pollEngagement: number;
}

export interface PublicProfileDetail extends PublicUser {
  status: 'ACTIVE' | 'SUSPENDED' | 'BANNED';
  dailyStreak: number;
  profilePublic: boolean;
  totalPollsCreated: number;
  totalVotes: number;
  totalCoinsEarned: string;
  walletAvailableCoins: string;
  walletLockedCoins: string;
  cryptoWalletValueCoins: string;
  cryptoInvestedCoins: string;
  cryptoPnlCoins: string;
  totalNetWorthCoins: string;
  pollsAndMarketsInvestedCoins: string;
  totalInvestedCoins: string;
  cryptoHoldings: Array<{
    symbol: string;
    name: string;
    network: string;
    units: string;
    currentValueCoins: string;
    costBasisCoins: string;
  }>;
  winPercentage: number;
  placementRank: 1 | 2 | 3 | null;
  placementLabel: 'First Place' | 'Second Place' | 'Third Place' | null;
  achievements: Array<{
    id: string;
    dbId?: number;
    label: string;
    description: string;
    accentColor?: string;
    isCustom?: boolean;
    grantedAt?: string;
  }>;
  isBlocked: boolean;
  followersCount: number;
  followingCount: number;
  isFollowing: boolean;
  followsYou: boolean;
  recentPolls: Array<{
    id: number;
    question: string;
    category: string;
    status: string;
    totalVotes: number;
    totalPool: string;
    createdAt: string;
  }>;
}

export interface SavedAccountSummary {
  id: number;
  username: string;
  role: UserRole;
  emailVerified: boolean;
  avatarUrl: string;
  bio: string;
  availableBalance: string;
  isCurrent: boolean;
}

export type ArenaGameType =
  | 'CHESS'
  | 'BLACKJACK'
  | 'ROULETTE'
  | 'COINFLIP'
  | 'MINES'
  | 'DICE'
  | 'HILO'
  | 'RPS';
export type ArenaMode = 'BOT' | 'PVP';
export type ArenaMatchStatus = 'WAITING' | 'ACTIVE' | 'FINISHED' | 'CANCELLED';

export interface ArenaMatchItem {
  id: number;
  gameType: ArenaGameType;
  mode: ArenaMode;
  status: ArenaMatchStatus;
  stakeAmount: string;
  creator: PublicUser | null;
  opponent: PublicUser | null;
  winnerId: number | null;
  isDraw: boolean;
  resultSummary: string;
  state: any;
  createdAt: string;
  updatedAt: string;
}

export interface GlobalChatMessage {
  id: number;
  message: string;
  createdAt: string;
  author: PublicUser | null;
}

export interface MarketPricePoint {
  t: number;
  p: number;
}

export interface MarketAsset {
  symbol: string;
  name: string;
  tagline: string;
  network: string;
  creatorId: number | null;
  creatorUsername: string | null;
  isCustom: boolean;
  launchFeeCoins: string;
  investedPoolCoins: string;
  price: string;
  openPrice: string;
  highPrice: string;
  lowPrice: string;
  changePct: number;
  history: MarketPricePoint[];
  createdAt: string;
  updatedAt: string;
}

export interface MarketHolding {
  symbol: string;
  units: string;
  costBasisCoins: string;
}

export interface MarketPrediction {
  id: number;
  symbol: string;
  direction: 'UP' | 'DOWN';
  stakeAmount: string;
  entryPrice: string;
  exitPrice: string | null;
  durationSec: number;
  status: 'PENDING' | 'WON' | 'LOST' | 'DRAW';
  payoutAmount: string;
  resolvesAt: string;
  resolvedAt: string | null;
  createdAt: string;
}

export interface PromoCodeItem {
  id: number;
  code: string;
  rewardCoins: string;
  maxUses: number;
  usedCount: number;
  isActive: boolean;
  note: string;
  expiresAt: string | null;
  createdAt: string;
}

export interface ShopCatalogItem {
  key: string;
  name: string;
  description: string;
  category: 'PACK' | 'CHEST' | 'BADGE' | 'FRAME';
  priceCoins: string;
  rewardCoins: string | null;
  minRewardCoins: number | null;
  maxRewardCoins: number | null;
  oneTime: boolean;
  cooldownHours: number | null;
  accentColor: string;
  badgeLabel: string | null;
}

export interface ShopPurchaseItem {
  id: number;
  itemKey: string;
  itemName: string;
  category: string;
  priceCoins: string;
  rewardCoins: string;
  createdAt: string;
}

export interface PolymarketBetItem {
  id: number;
  side: 'YES' | 'NO';
  stakeAmount: string;
  payoutAmount: string | null;
  outcome: 'PENDING' | 'WON' | 'LOST' | 'REFUNDED';
  createdAt: string;
}

export interface PolymarketMarketItem {
  id: number;
  question: string;
  description: string;
  category: string;
  status: 'OPEN' | 'RESOLVED' | 'CANCELLED';
  resolvedOutcome: 'YES' | 'NO' | null;
  yesPoolCoins: string;
  noPoolCoins: string;
  totalPoolCoins: string;
  totalBets: number;
  yesPct: number;
  noPct: number;
  closesAt: string;
  resolvedAt: string | null;
  createdAt: string;
  creator: PublicUser | null;
  userYesStake: string;
  userNoStake: string;
  userBets: PolymarketBetItem[];
}

export interface AchievementPreset {
  key: string;
  label: string;
  description: string;
  accentColor: string;
}

export interface GrantedAchievementItem {
  id: number;
  userId: number;
  username: string;
  badgeKey: string;
  label: string;
  description: string;
  accentColor: string;
  grantedByUsername: string;
  createdAt: string;
}

export type PersonalBotType =
  | 'COIN_MINER'
  | 'CRYPTO_TRADER'
  | 'POLL_VOTER'
  | 'POLYMARKET_SNIPER';

export interface PersonalBotBlueprint {
  botType: PersonalBotType;
  name: string;
  roleLabel: string;
  description: string;
  priceCoins: string;
  defaultBudgetCoins: string;
  accentColor: string;
  intervalSeconds: number;
}

export interface PersonalBotItem {
  id: number;
  botType: PersonalBotType;
  name: string;
  isActive: boolean;
  pricePaidCoins: string;
  budgetPerAction: string;
  runsCount: number;
  totalProfitCoins: string;
  lastActionSummary: string;
  lastRunAt: string | null;
  createdAt: string;
}

export interface PersonalBotLogItem {
  id: number;
  botId: number;
  botName: string;
  botType: PersonalBotType;
  actionType: string;
  summary: string;
  deltaCoins: string;
  createdAt: string;
}

export interface GiveawayDetail {
  active: boolean;
  rewardCoins: string;
  title: string;
  description: string;
  totalClaimsCount: number;
  totalCoinsDistributed: string;
  userClaimed: boolean;
  lastClaimedAt: string | null;
}

export type NavSection =
  | 'home'
  | 'explore'
  | 'create'
  | 'my-polls'
  | 'polymarket'
  | 'friends'
  | 'leaderboard'
  | 'wallet'
  | 'crypto-wallet'
  | 'coin-shop'
  | 'bots'
  | 'giveaway'
  | 'arena'
  | 'market'
  | 'transactions'
  | 'profile'
  | 'account'
  | 'settings'
  | 'owner-admin';

export type FriendshipStatus = 'NONE' | 'PENDING_SENT' | 'PENDING_RECEIVED' | 'FRIENDS';

export interface FriendSummary {
  id: number;
  friendshipId: number;
  username: string;
  role: UserRole;
  emailVerified: boolean;
  avatarUrl: string;
  bio: string;
  equippedBadge?: string;
  equippedFrame?: string;
  since: string;
  dailyStreak: number;
}

export interface FriendRequestItem {
  friendshipId: number;
  user: PublicUser;
  createdAt: string;
}

export interface FriendsDataResponse {
  friends: FriendSummary[];
  incomingRequests: FriendRequestItem[];
  outgoingRequests: FriendRequestItem[];
}

export interface SearchedUserItem {
  id: number;
  username: string;
  role: UserRole;
  emailVerified: boolean;
  avatarUrl: string;
  bio: string;
  equippedBadge?: string;
  equippedFrame?: string;
  createdAt: string;
  friendshipStatus: FriendshipStatus;
  friendshipId?: number;
  isFollowing?: boolean;
  followersCount?: number;
}

export interface FollowUserSummary {
  id: number;
  username: string;
  role: UserRole;
  emailVerified: boolean;
  avatarUrl: string;
  bio: string;
  equippedBadge?: string;
  equippedFrame?: string;
  followedAt: string;
  isFollowing: boolean;
  followsYou?: boolean;
}

export interface FollowsListResponse {
  followersCount?: number;
  followingCount?: number;
  following: FollowUserSummary[];
  followers: FollowUserSummary[];
}

