import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertCircle,
  ArrowDownRight,
  ArrowUpRight,
  Bot,
  CheckCircle2,
  Coins,
  Globe,
  Layers,
  Lock,
  Plus,
  Radio,
  Rocket,
  Send,
  TrendingUp,
  UserCheck,
  Wallet,
} from 'lucide-react';
import { apiFetch, getSessionToken } from '../lib/api';
import { formatCoins, formatCompactCoins, formatDateTime } from '../lib/format';
import type {
  AuthUser,
  MarketAsset,
  MarketHolding,
  PublicUser,
  WalletSummary,
} from '../types/coinpoll';
import { CoinIcon, UserAvatar } from './BrandMark';

interface CryptoNetworkOption {
  id: string;
  label: string;
  badge: string;
}

interface CryptoActivityItem {
  id: number;
  type: string;
  username: string;
  isBot: boolean;
  amount: string;
  description: string;
  createdAt: string;
}

interface CryptoWalletViewProps {
  currentUser: AuthUser;
  onWalletUpdate: (wallet: WalletSummary) => void;
  onRefreshCurrentUser: () => void;
  onOpenProfile: (username: string) => void;
}

const INVEST_PRESETS = [
  { label: '10K', value: '10000' },
  { label: '250K', value: '250000' },
  { label: '1M', value: '1000000' },
  { label: '5M', value: '5000000' },
  { label: '15M', value: '15000000' },
  { label: '23M', value: '23000000' },
];

const LAUNCH_INVEST_PRESETS = [
  { label: 'None (0)', value: '0' },
  { label: '1M', value: '1000000' },
  { label: '5M', value: '5000000' },
  { label: '15M', value: '15000000' },
  { label: '23M', value: '23000000' },
];

function CryptoChart({
  history,
  isUp,
}: {
  history: Array<{ t: number; p: number }>;
  isUp: boolean;
}) {
  if (history.length < 2) {
    return (
      <div className="h-44 flex items-center justify-center text-xs text-slate-500">
        Collecting live price ticks...
      </div>
    );
  }

  const prices = history.map((h) => h.p);
  const minP = Math.min(...prices);
  const maxP = Math.max(...prices);
  const span = maxP - minP || Math.max(minP * 0.01, 0.0001);

  const width = 680;
  const height = 200;
  const padX = 12;
  const padY = 16;

  const coords = history.map((pt, idx) => {
    const x = padX + (idx / (history.length - 1)) * (width - padX * 2);
    const y = padY + (1 - (pt.p - minP) / span) * (height - padY * 2);
    return { x, y };
  });

  const linePath = coords
    .map((c, idx) => `${idx === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`)
    .join(' ');
  const areaPath = `${linePath} L ${coords[coords.length - 1].x.toFixed(1)} ${height} L ${coords[0].x.toFixed(1)} ${height} Z`;

  const stroke = isUp ? '#10B981' : '#EF4444';
  const fillId = isUp ? 'cwAreaUp' : 'cwAreaDown';
  const last = coords[coords.length - 1];

  return (
    <div className="w-full">
      <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-48 overflow-visible">
        <defs>
          <linearGradient id="cwAreaUp" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#10B981" stopOpacity="0.28" />
            <stop offset="100%" stopColor="#10B981" stopOpacity="0" />
          </linearGradient>
          <linearGradient id="cwAreaDown" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#EF4444" stopOpacity="0.28" />
            <stop offset="100%" stopColor="#EF4444" stopOpacity="0" />
          </linearGradient>
        </defs>
        {[0.25, 0.5, 0.75].map((r) => {
          const y = padY + r * (height - padY * 2);
          return (
            <line
              key={r}
              x1={padX}
              x2={width - padX}
              y1={y}
              y2={y}
              stroke="currentColor"
              className="text-slate-200 dark:text-slate-800/80"
              strokeDasharray="4 4"
            />
          );
        })}
        <path d={areaPath} fill={`url(#${fillId})`} />
        <path
          d={linePath}
          fill="none"
          stroke={stroke}
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle cx={last.x} cy={last.y} r="4.5" fill={stroke} />
        <circle cx={last.x} cy={last.y} r="9" fill={stroke} fillOpacity="0.2" />
      </svg>
    </div>
  );
}

export function CryptoWalletView({
  currentUser,
  onWalletUpdate,
  onRefreshCurrentUser,
  onOpenProfile,
}: CryptoWalletViewProps) {
  const [subTab, setSubTab] = useState<'portfolio' | 'launch' | 'trade' | 'send'>('portfolio');
  const [loading, setLoading] = useState(true);
  const [wsConnected, setWsConnected] = useState(false);

  const [launchFeeCoins, setLaunchFeeCoins] = useState('15000000');
  const [networks, setNetworks] = useState<CryptoNetworkOption[]>([]);
  const [assets, setAssets] = useState<MarketAsset[]>([]);
  const [holdings, setHoldings] = useState<MarketHolding[]>([]);
  const [recentActivity, setRecentActivity] = useState<CryptoActivityItem[]>([]);

  // Trade filter & selection
  const [coinScope, setCoinScope] = useState<'all' | 'custom' | 'flagship'>('all');
  const [networkFilter, setNetworkFilter] = useState<string>('ALL');
  const [selectedSymbol, setSelectedSymbol] = useState<string>('PTC');
  const [investAmount, setInvestAmount] = useState('100000');
  const [submittingTrade, setSubmittingTrade] = useState(false);

  // Launch custom coin state (15M launch fee)
  const [launchName, setLaunchName] = useState('');
  const [launchSymbol, setLaunchSymbol] = useState('');
  const [launchTagline, setLaunchTagline] = useState('');
  const [launchNetwork, setLaunchNetwork] = useState('CoinChain');
  const [launchInitialInvest, setLaunchInitialInvest] = useState('23000000');
  const [launching, setLaunching] = useState(false);

  // Send crypto to user state
  const [sendSymbol, setSendSymbol] = useState('');
  const [sendRecipient, setSendRecipient] = useState('');
  const [lookupUser, setLookupUser] = useState<PublicUser | null>(null);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [sendUnits, setSendUnits] = useState('');
  const [sendNote, setSendNote] = useState('');
  const [sendingCrypto, setSendingCrypto] = useState(false);

  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const loadOverview = useCallback(async () => {
    try {
      const data = await apiFetch<{
        launchFeeCoins: string;
        networks: CryptoNetworkOption[];
        assets: MarketAsset[];
        holdings: MarketHolding[];
        recentActivity: CryptoActivityItem[];
      }>('/api/crypto/overview');
      setLaunchFeeCoins(data.launchFeeCoins);
      setNetworks(data.networks);
      setAssets(data.assets);
      setHoldings(data.holdings);
      setRecentActivity(data.recentActivity);
      if (data.networks.length > 0 && !data.networks.some((n) => n.id === launchNetwork)) {
        setLaunchNetwork(data.networks[0].id);
      }
      if (data.holdings.length > 0) {
        setSendSymbol((prev) =>
          prev && data.holdings.some((h) => h.symbol === prev) ? prev : data.holdings[0].symbol,
        );
      }
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message || 'Unable to load Crypto Wallet.' });
    } finally {
      setLoading(false);
    }
  }, [launchNetwork]);

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  // Live 3s WebSocket updates from /ws/market
  useEffect(() => {
    let closedByUnmount = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let ws: WebSocket | null = null;

    function connect() {
      const token = getSessionToken();
      if (!token || closedByUnmount) return;

      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      ws = new WebSocket(`${proto}//${window.location.host}/ws/market`);
      ws.onopen = () => {
        ws?.send(JSON.stringify({ type: 'auth', token }));
      };
      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(ev.data);
          if (msg.type === 'auth:ok') {
            setWsConnected(true);
          } else if (msg.type === 'market:tick' && Array.isArray(msg.assets)) {
            setAssets(msg.assets);
          }
        } catch {
          // ignore
        }
      };
      ws.onclose = () => {
        setWsConnected(false);
        if (!closedByUnmount) {
          reconnectTimer = setTimeout(connect, 3000);
        }
      };
    }

    connect();
    return () => {
      closedByUnmount = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (ws) ws.close();
    };
  }, []);

  const filteredAssets = assets.filter((a) => {
    if (coinScope === 'custom' && !a.isCustom) return false;
    if (coinScope === 'flagship' && a.isCustom) return false;
    if (networkFilter !== 'ALL' && a.network !== networkFilter) return false;
    return true;
  });

  const activeAsset =
    assets.find((a) => a.symbol === selectedSymbol) ||
    filteredAssets[0] ||
    assets[0] ||
    null;
  const activeHolding = holdings.find((h) => h.symbol === activeAsset?.symbol) || null;

  // Portfolio metrics
  const totalCryptoValue = holdings.reduce((sum, h) => {
    const a = assets.find((item) => item.symbol === h.symbol);
    return sum + (a ? Math.floor(Number(h.units) * Number(a.price)) : 0);
  }, 0);
  const totalCostBasis = holdings.reduce((sum, h) => sum + Number(h.costBasisCoins || '0'), 0);
  const totalPnl = totalCryptoValue - totalCostBasis;
  const customCoinCount = assets.filter((a) => a.isCustom).length;

  const cleanLaunchInvest = launchInitialInvest.replace(/[\s,._]/g, '') || '0';
  const launchFeeBig = BigInt(launchFeeCoins || '15000000');
  const launchInvestBig = /^\d+$/.test(cleanLaunchInvest) ? BigInt(cleanLaunchInvest) : 0n;
  const totalLaunchCostBig = launchFeeBig + launchInvestBig;
  const availBalanceBig = BigInt(currentUser.wallet.availableBalance || '0');

  async function handleLaunchCoin(e: FormEvent) {
    e.preventDefault();
    setFeedback(null);
    setLaunching(true);
    try {
      const data = await apiFetch<{
        message: string;
        assets: MarketAsset[];
        wallet: WalletSummary;
        holdings: MarketHolding[];
      }>('/api/crypto/create', {
        method: 'POST',
        body: JSON.stringify({
          name: launchName.trim(),
          symbol: launchSymbol.trim().toUpperCase(),
          tagline: launchTagline.trim(),
          network: launchNetwork,
          initialInvestmentCoins: cleanLaunchInvest,
        }),
      });
      setAssets(data.assets);
      setHoldings(data.holdings);
      onWalletUpdate(data.wallet);
      onRefreshCurrentUser();
      const createdSym = launchSymbol.trim().toUpperCase();
      setSelectedSymbol(createdSym);
      setLaunchName('');
      setLaunchSymbol('');
      setLaunchTagline('');
      setSubTab('trade');
      setFeedback({ type: 'ok', text: data.message });
      loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message || 'Unable to launch coin.' });
    } finally {
      setLaunching(false);
    }
  }

  async function handleInvestCoin() {
    if (!activeAsset) return;
    setFeedback(null);
    setSubmittingTrade(true);
    const cleaned = investAmount.replace(/[\s,._]/g, '');
    try {
      const data = await apiFetch<{
        message: string;
        assets: MarketAsset[];
        wallet: WalletSummary;
        holdings: MarketHolding[];
      }>('/api/crypto/buy', {
        method: 'POST',
        body: JSON.stringify({
          symbol: activeAsset.symbol,
          spendCoins: cleaned,
        }),
      });
      setAssets(data.assets);
      setHoldings(data.holdings);
      onWalletUpdate(data.wallet);
      setFeedback({ type: 'ok', text: data.message });
      loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message || 'Investment order failed.' });
    } finally {
      setSubmittingTrade(false);
    }
  }

  async function handleSellCoin(fraction: number) {
    if (!activeAsset || !activeHolding) return;
    setFeedback(null);
    setSubmittingTrade(true);
    try {
      const sellUnits = Number(activeHolding.units) * fraction;
      const data = await apiFetch<{
        message: string;
        assets: MarketAsset[];
        wallet: WalletSummary;
        holdings: MarketHolding[];
      }>('/api/crypto/sell', {
        method: 'POST',
        body: JSON.stringify({
          symbol: activeAsset.symbol,
          units: sellUnits,
          sellAll: fraction >= 1,
        }),
      });
      setAssets(data.assets);
      setHoldings(data.holdings);
      onWalletUpdate(data.wallet);
      setFeedback({ type: 'ok', text: data.message });
      loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message || 'Sell order failed.' });
    } finally {
      setSubmittingTrade(false);
    }
  }

  async function handleLookupRecipient(name: string) {
    setLookupError(null);
    setLookupUser(null);
    const trimmed = name.trim();
    if (!trimmed) return;
    if (trimmed.toLowerCase() === currentUser.username.toLowerCase()) {
      setLookupError('You cannot send crypto to yourself.');
      return;
    }
    try {
      const data = await apiFetch<{ user: PublicUser }>(
        `/api/users/lookup?username=${encodeURIComponent(trimmed)}`,
      );
      setLookupUser(data.user);
    } catch (err: any) {
      setLookupError(err.message || 'User not found.');
    }
  }

  async function handleSendCrypto(e: FormEvent) {
    e.preventDefault();
    setFeedback(null);
    setSendingCrypto(true);
    try {
      const data = await apiFetch<{
        message: string;
        holdings: MarketHolding[];
      }>('/api/crypto/send', {
        method: 'POST',
        body: JSON.stringify({
          symbol: sendSymbol,
          receiverUsername: sendRecipient.trim(),
          units: Number(sendUnits),
          message: sendNote.trim(),
        }),
      });
      setHoldings(data.holdings);
      setSendUnits('');
      setSendNote('');
      setSendRecipient('');
      setLookupUser(null);
      setFeedback({ type: 'ok', text: data.message });
      loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message || 'Crypto transfer failed.' });
    } finally {
      setSendingCrypto(false);
    }
  }

  const selectedSendHolding = holdings.find((h) => h.symbol === sendSymbol) || null;
  const cleanInvestCoins = investAmount.replace(/[\s,._]/g, '');

  return (
    <div className="space-y-6">
      {/* Header & Top Action Navigation */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white flex items-center gap-2.5">
              <Layers className="w-6 h-6 text-[#8B5CF6]" />
              Crypto Wallet
            </h1>
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-500">
              <Radio className={`w-3.5 h-3.5 ${wsConnected ? 'animate-pulse' : ''}`} />
              Live 3s Network Feed
            </span>
          </div>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Launch your own token for 15M coins, select a blockchain network, invest &amp; trade alongside community bots, or send crypto directly to friends.
          </p>
        </div>

        <div className="px-4 py-2.5 rounded-xl bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 font-mono tabular-nums">
          <div className="text-[11px] font-sans text-slate-400">Available CoinPoll Coins</div>
          <div className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
            <CoinIcon className="w-4 h-4" />
            {formatCoins(currentUser.wallet.availableBalance)} coins
          </div>
        </div>
      </div>

      {/* Sub-Navigation Segmented Tabs */}
      <div className="flex flex-wrap items-center gap-1.5 p-1.5 rounded-2xl bg-slate-100 dark:bg-[#151922] border border-slate-200 dark:border-slate-800 w-fit">
        {[
          { id: 'portfolio' as const, label: 'My Crypto Wallet', icon: Wallet },
          { id: 'launch' as const, label: 'Launch Coin (15M)', icon: Rocket },
          { id: 'trade' as const, label: 'Trade & Invest', icon: TrendingUp },
          { id: 'send' as const, label: 'Send Crypto', icon: Send },
        ].map((item) => {
          const Icon = item.icon;
          const active = subTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setSubTab(item.id)}
              className={`relative inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                active
                  ? 'text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {active && (
                <motion.span
                  layoutId="cryptoWalletActiveTab"
                  transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                  className="absolute inset-0 rounded-xl bg-[#8B5CF6]"
                />
              )}
              <Icon className="w-3.5 h-3.5 relative z-10" />
              <span className="relative z-10">{item.label}</span>
            </button>
          );
        })}
      </div>

      <AnimatePresence>
        {feedback && (
          <motion.div
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.18 }}
            className={`flex items-start gap-2.5 p-4 rounded-xl border text-sm font-medium ${
              feedback.type === 'ok'
                ? 'bg-emerald-500/10 border-emerald-500/35 text-emerald-500'
                : 'bg-red-500/10 border-red-500/35 text-red-500'
            }`}
          >
            {feedback.type === 'ok' ? (
              <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
            )}
            <span>{feedback.text}</span>
          </motion.div>
        )}
      </AnimatePresence>

      {!currentUser.emailVerified && (
        <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/35 text-xs text-amber-300 flex items-center gap-2.5">
          <Lock className="w-4 h-4 shrink-0" />
          Verify your email address first to launch coins, invest, or send crypto to other members.
        </div>
      )}

      {loading ? (
        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div
              key={i}
              className="h-28 rounded-2xl bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 animate-pulse"
            />
          ))}
        </div>
      ) : (
        <AnimatePresence mode="wait">
          {/* TAB 1: PORTFOLIO & OVERVIEW */}
          {subTab === 'portfolio' && (
            <motion.div
              key="portfolio"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.18 }}
              className="space-y-6"
            >
              {/* 4 KPI Strip */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 font-mono tabular-nums">
                <div className="bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl p-5">
                  <div className="text-xs font-sans text-slate-500">Crypto Portfolio Value</div>
                  <div className="text-2xl font-bold text-slate-900 dark:text-white mt-1">
                    {formatCompactCoins(String(totalCryptoValue))}
                  </div>
                  <div className="text-[11px] font-sans text-slate-400 mt-1">
                    {holdings.length} active coin positions
                  </div>
                </div>
                <div className="bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl p-5">
                  <div className="text-xs font-sans text-slate-500">Unrealized P&amp;L</div>
                  <div
                    className={`text-2xl font-bold mt-1 ${
                      totalPnl >= 0 ? 'text-emerald-500' : 'text-red-500'
                    }`}
                  >
                    {totalPnl >= 0 ? '+' : ''}
                    {formatCompactCoins(String(totalPnl))}
                  </div>
                  <div className="text-[11px] font-sans text-slate-400 mt-1">
                    Live mark-to-market
                  </div>
                </div>
                <div className="bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl p-5">
                  <div className="text-xs font-sans text-slate-500">Community Coins</div>
                  <div className="text-2xl font-bold text-[#8B5CF6] mt-1">{customCoinCount}</div>
                  <div className="text-[11px] font-sans text-slate-400 mt-1">
                    Launched across {networks.length} networks
                  </div>
                </div>
                <div className="bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 flex flex-col justify-between">
                  <div>
                    <div className="text-xs font-sans text-slate-500">Launch Your Coin</div>
                    <div className="text-xl font-bold text-amber-400 mt-1">
                      {formatCompactCoins(launchFeeCoins)} coins
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSubTab('launch')}
                    className="mt-2 inline-flex items-center gap-1.5 text-xs font-sans font-semibold text-[#8B5CF6] hover:underline cursor-pointer"
                  >
                    <Rocket className="w-3.5 h-3.5" />
                    Create Token Now
                  </button>
                </div>
              </div>

              <div className="grid lg:grid-cols-12 gap-6">
                {/* Held Crypto Positions */}
                <div className="lg:col-span-7 bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
                  <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                    <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
                      Your Held Crypto Coins
                    </h2>
                    <button
                      type="button"
                      onClick={() => setSubTab('trade')}
                      className="text-xs font-semibold text-[#8B5CF6] hover:underline cursor-pointer"
                    >
                      Explore All Coins
                    </button>
                  </div>

                  {holdings.length === 0 ? (
                    <div className="p-8 text-center space-y-3">
                      <Coins className="w-8 h-8 text-slate-400 mx-auto" />
                      <p className="text-sm font-medium text-slate-900 dark:text-white">
                        No crypto coins in your wallet yet
                      </p>
                      <p className="text-xs text-slate-500 max-w-sm mx-auto">
                        Invest in flagship or community-launched coins, or launch your own coin for 15M coins.
                      </p>
                      <div className="flex items-center justify-center gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => setSubTab('trade')}
                          className="px-4 py-2 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] text-white text-xs font-semibold cursor-pointer"
                        >
                          Trade &amp; Invest
                        </button>
                        <button
                          type="button"
                          onClick={() => setSubTab('launch')}
                          className="px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold cursor-pointer"
                        >
                          Launch Coin (15M)
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-100 dark:divide-slate-800/70">
                      {holdings.map((h) => {
                        const asset = assets.find((a) => a.symbol === h.symbol);
                        const val = asset ? Math.floor(Number(h.units) * Number(asset.price)) : 0;
                        const pnl = val - Number(h.costBasisCoins);
                        return (
                          <div
                            key={h.symbol}
                            className="px-6 py-4 flex flex-wrap items-center justify-between gap-4 hover:bg-slate-50 dark:hover:bg-[#0B0D12]/50 transition-colors"
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <span className="font-mono font-bold text-sm text-slate-900 dark:text-white">
                                  {h.symbol}
                                </span>
                                {asset && (
                                  <span className="text-xs text-slate-500 dark:text-slate-400 truncate">
                                    {asset.name} · {asset.network}
                                  </span>
                                )}
                              </div>
                              <div className="text-xs font-mono text-slate-400 mt-0.5 tabular-nums">
                                {Number(h.units).toFixed(4)} units · Cost{' '}
                                {formatCoins(h.costBasisCoins)} coins
                              </div>
                            </div>

                            <div className="flex items-center gap-4">
                              <div className="text-right font-mono tabular-nums">
                                <div className="text-sm font-bold text-slate-900 dark:text-white">
                                  {formatCoins(String(val))} coins
                                </div>
                                <div
                                  className={`text-xs font-semibold ${
                                    pnl >= 0 ? 'text-emerald-500' : 'text-red-500'
                                  }`}
                                >
                                  {pnl >= 0 ? '+' : ''}
                                  {formatCoins(String(pnl))}
                                </div>
                              </div>
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setSelectedSymbol(h.symbol);
                                    setSubTab('trade');
                                  }}
                                  className="px-3 py-1.5 rounded-lg bg-[#3B82F6]/15 text-[#3B82F6] hover:bg-[#3B82F6]/25 text-xs font-semibold cursor-pointer"
                                >
                                  Trade
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setSendSymbol(h.symbol);
                                    setSubTab('send');
                                  }}
                                  className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:border-[#8B5CF6] text-xs font-semibold cursor-pointer"
                                >
                                  Send
                                </button>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Live Community & Bot Activity Feed */}
                <div className="lg:col-span-5 bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
                  <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                    <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
                      Live &amp; Bot Investments
                    </h2>
                    <span className="text-[11px] text-slate-400">Real-time activity</span>
                  </div>
                  <div className="divide-y divide-slate-100 dark:divide-slate-800/70 max-h-96 overflow-y-auto">
                    {recentActivity.length === 0 ? (
                      <div className="p-8 text-center text-xs text-slate-500">
                        No crypto investments recorded yet.
                      </div>
                    ) : (
                      recentActivity.map((act) => (
                        <div key={act.id} className="px-5 py-3 text-xs space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <button
                              type="button"
                              onClick={() => onOpenProfile(act.username)}
                              className="inline-flex items-center gap-1.5 font-semibold text-slate-900 dark:text-white hover:text-[#8B5CF6] cursor-pointer"
                            >
                              {act.isBot && <Bot className="w-3.5 h-3.5 text-[#3B82F6]" />}
                              {act.username}
                            </button>
                            <span className="text-[10px] text-slate-400 font-mono">
                              {formatDateTime(act.createdAt)}
                            </span>
                          </div>
                          <div className="text-slate-500 dark:text-slate-300 leading-relaxed">
                            {act.description}
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>
            </motion.div>
          )}

          {/* TAB 2: LAUNCH CUSTOM COIN (15M LAUNCH FEE + OPTIONAL 23M OWNER INVESTMENT) */}
          {subTab === 'launch' && (
            <motion.div
              key="launch"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.18 }}
              className="grid lg:grid-cols-12 gap-6"
            >
              <form
                onSubmit={handleLaunchCoin}
                className="lg:col-span-8 bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-5"
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
                      <Rocket className="w-5 h-5 text-[#8B5CF6]" />
                      Launch Your Own Crypto Coin
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      Deploy a tradable token across any CoinPoll network. Community traders &amp; bots can invest in it immediately.
                    </p>
                  </div>
                  <div className="text-right font-mono tabular-nums">
                    <div className="text-[11px] font-sans text-slate-400">Launch Fee</div>
                    <div className="text-sm font-bold text-amber-400">
                      {formatCoins(launchFeeCoins)} coins
                    </div>
                  </div>
                </div>

                <div className="grid sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                      Coin Name
                    </label>
                    <input
                      type="text"
                      required
                      minLength={2}
                      maxLength={32}
                      value={launchName}
                      onChange={(e) => setLaunchName(e.target.value)}
                      placeholder="e.g. NovaPulse"
                      className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 text-sm focus:outline-none focus:border-[#8B5CF6]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                      Ticker Symbol (2–8 chars)
                    </label>
                    <input
                      type="text"
                      required
                      minLength={2}
                      maxLength={8}
                      value={launchSymbol}
                      onChange={(e) =>
                        setLaunchSymbol(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))
                      }
                      placeholder="e.g. NOVA"
                      className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 text-sm font-mono uppercase focus:outline-none focus:border-[#8B5CF6]"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                    Tagline / Purpose (optional)
                  </label>
                  <input
                    type="text"
                    maxLength={100}
                    value={launchTagline}
                    onChange={(e) => setLaunchTagline(e.target.value)}
                    placeholder="e.g. Next-gen creator token built for daily rewards"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 text-sm focus:outline-none focus:border-[#8B5CF6]"
                  />
                </div>

                {/* Network Selector */}
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-2">
                    Select Blockchain Network
                  </label>
                  <div className="grid sm:grid-cols-2 gap-3">
                    {networks.map((net) => {
                      const active = launchNetwork === net.id;
                      return (
                        <button
                          key={net.id}
                          type="button"
                          onClick={() => setLaunchNetwork(net.id)}
                          className={`p-3.5 rounded-xl border text-left transition-colors cursor-pointer ${
                            active
                              ? 'bg-[#8B5CF6]/15 border-[#8B5CF6]'
                              : 'bg-slate-50 dark:bg-[#0B0D12] border-slate-200 dark:border-slate-800 hover:border-[#8B5CF6]/40'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-sm text-slate-900 dark:text-white flex items-center gap-1.5">
                              <Globe className="w-3.5 h-3.5 text-[#8B5CF6]" />
                              {net.label}
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-400 mt-1">{net.badge}</div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Creator Initial Investment (supports 23M preset or any custom amount) */}
                <div className="space-y-2.5 pt-2 border-t border-slate-200 dark:border-slate-800">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="text-xs font-medium text-slate-600 dark:text-slate-300">
                      Creator Initial Investment (boosts starting pool &amp; mints founder units)
                    </label>
                    <span className="text-[11px] font-mono text-emerald-500">
                      Example: 23,000,000 (23M)
                    </span>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    {LAUNCH_INVEST_PRESETS.map((p) => (
                      <button
                        key={p.value}
                        type="button"
                        onClick={() => setLaunchInitialInvest(p.value)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-mono font-semibold border transition-colors cursor-pointer ${
                          cleanLaunchInvest === p.value
                            ? 'bg-[#8B5CF6]/20 border-[#8B5CF6] text-[#A78BFA]'
                            : 'border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-300'
                        }`}
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>

                  <input
                    type="text"
                    inputMode="numeric"
                    value={launchInitialInvest}
                    onChange={(e) => setLaunchInitialInvest(e.target.value)}
                    placeholder="0 or e.g. 23000000"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 text-sm font-mono tabular-nums focus:outline-none focus:border-[#8B5CF6]"
                  />
                </div>

                <div className="p-4 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 grid sm:grid-cols-3 gap-3 text-xs font-mono tabular-nums">
                  <div>
                    <span className="font-sans text-slate-400">Launch Fee</span>
                    <div className="font-bold text-slate-900 dark:text-white mt-0.5">
                      {formatCoins(launchFeeBig.toString())} coins
                    </div>
                  </div>
                  <div>
                    <span className="font-sans text-slate-400">Creator Investment</span>
                    <div className="font-bold text-emerald-500 mt-0.5">
                      {formatCoins(launchInvestBig.toString())} coins
                    </div>
                  </div>
                  <div>
                    <span className="font-sans text-slate-400">Total Required</span>
                    <div
                      className={`font-bold mt-0.5 ${
                        availBalanceBig >= totalLaunchCostBig ? 'text-[#8B5CF6]' : 'text-red-500'
                      }`}
                    >
                      {formatCoins(totalLaunchCostBig.toString())} coins
                    </div>
                  </div>
                </div>

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={
                      launching ||
                      !currentUser.emailVerified ||
                      availBalanceBig < totalLaunchCostBig
                    }
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] text-white text-sm font-semibold disabled:opacity-45 cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                    {launching
                      ? 'Launching Token...'
                      : `Launch ${launchSymbol || 'Coin'} (${formatCompactCoins(totalLaunchCostBig.toString())} coins)`}
                  </button>
                </div>
              </form>

              <div className="lg:col-span-4 space-y-4">
                <div className="bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-3">
                  <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
                    How Coin Launches Work
                  </h3>
                  <ul className="space-y-2.5 text-xs text-slate-500 dark:text-slate-300 leading-relaxed">
                    <li>1. Fixed 15,000,000 coin launch fee initializes your token liquidity pool.</li>
                    <li>2. Optional founder investment (like 23,000,000 coins) raises opening momentum and credits founder units to your Crypto Wallet.</li>
                    <li>3. Autonomous bots &amp; real users discover new coins and buy/sell on the live bonding curve every few seconds.</li>
                    <li>4. Anyone holding units can transfer them directly to other users on the same network.</li>
                  </ul>
                </div>
              </div>
            </motion.div>
          )}

          {/* TAB 3: TRADE & INVEST COINS */}
          {subTab === 'trade' && (
            <motion.div
              key="trade"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.18 }}
              className="space-y-6"
            >
              {/* Filters */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-[#151922] border border-slate-200 dark:border-slate-800">
                  {[
                    { id: 'all' as const, label: 'All Coins' },
                    { id: 'custom' as const, label: 'Community Launches' },
                    { id: 'flagship' as const, label: 'Flagship Indices' },
                  ].map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setCoinScope(f.id)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                        coinScope === f.id
                          ? 'bg-[#8B5CF6] text-white'
                          : 'text-slate-500 dark:text-slate-300'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>

                <select
                  value={networkFilter}
                  onChange={(e) => setNetworkFilter(e.target.value)}
                  className="px-3 py-2 rounded-xl bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 text-xs font-medium"
                >
                  <option value="ALL">All Networks</option>
                  {networks.map((n) => (
                    <option key={n.id} value={n.id}>
                      {n.label}
                    </option>
                  ))}
                </select>
              </div>

              {/* Coin Grid */}
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                {filteredAssets.map((asset) => {
                  const up = asset.changePct >= 0;
                  const active = activeAsset?.symbol === asset.symbol;
                  return (
                    <motion.button
                      key={asset.symbol}
                      type="button"
                      whileHover={{ y: -2 }}
                      whileTap={{ scale: 0.98 }}
                      transition={{ duration: 0.14 }}
                      onClick={() => setSelectedSymbol(asset.symbol)}
                      className={`p-3.5 rounded-2xl border text-left cursor-pointer ${
                        active
                          ? 'bg-[#8B5CF6]/15 border-[#8B5CF6]'
                          : 'bg-white dark:bg-[#151922] border-slate-200 dark:border-slate-800 hover:border-[#8B5CF6]/50'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="font-mono font-bold text-sm text-slate-900 dark:text-white">
                          {asset.symbol}
                        </span>
                        <span
                          className={`inline-flex items-center text-[11px] font-mono font-bold ${
                            up ? 'text-emerald-500' : 'text-red-500'
                          }`}
                        >
                          {up ? (
                            <ArrowUpRight className="w-3 h-3" />
                          ) : (
                            <ArrowDownRight className="w-3 h-3" />
                          )}
                          {Math.abs(asset.changePct).toFixed(2)}%
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-400 truncate mt-0.5">
                        {asset.name} · {asset.network}
                      </div>
                      <div className="font-mono text-sm font-bold text-slate-900 dark:text-white mt-2 tabular-nums">
                        {asset.price} <span className="text-[10px] font-sans text-slate-400">coins</span>
                      </div>
                    </motion.button>
                  );
                })}
              </div>

              {/* Detail Chart & Trade Box */}
              {activeAsset && (
                <div className="grid lg:grid-cols-12 gap-6">
                  <div className="lg:col-span-7 bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4">
                    <div className="flex flex-wrap items-start justify-between gap-4">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white">
                            {activeAsset.name} ({activeAsset.symbol})
                          </h2>
                          <span
                            className={`text-xs font-mono font-bold ${
                              activeAsset.changePct >= 0 ? 'text-emerald-500' : 'text-red-500'
                            }`}
                          >
                            {activeAsset.changePct >= 0 ? '+' : ''}
                            {activeAsset.changePct.toFixed(2)}%
                          </span>
                        </div>
                        <div className="text-xs text-slate-400 mt-1 flex flex-wrap items-center gap-1.5">
                          <span>Network: {activeAsset.network}</span>
                          <span aria-hidden="true">·</span>
                          <span>Pool: {formatCompactCoins(activeAsset.investedPoolCoins)} coins</span>
                          {activeAsset.creatorUsername && (
                            <>
                              <span aria-hidden="true">·</span>
                              <button
                                type="button"
                                onClick={() => onOpenProfile(activeAsset.creatorUsername!)}
                                className="text-[#8B5CF6] hover:underline cursor-pointer"
                              >
                                Creator @{activeAsset.creatorUsername}
                              </button>
                            </>
                          )}
                        </div>
                      </div>

                      <div className="text-right font-mono tabular-nums">
                        <div className="text-2xl font-bold text-slate-900 dark:text-white">
                          {activeAsset.price}{' '}
                          <span className="text-xs font-sans text-slate-400">coins</span>
                        </div>
                        <div className="text-[11px] text-slate-400">
                          High {activeAsset.highPrice} · Low {activeAsset.lowPrice}
                        </div>
                      </div>
                    </div>

                    <CryptoChart
                      history={activeAsset.history}
                      isUp={activeAsset.changePct >= 0}
                    />
                  </div>

                  {/* Invest / Sell Panel */}
                  <div className="lg:col-span-5 bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-5">
                    <div>
                      <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
                        Invest in {activeAsset.symbol}
                      </h3>
                      <p className="text-xs text-slate-400 mt-0.5">
                        Large investments (e.g. 23M) add directly to the pool &amp; push market price along the bonding curve.
                      </p>
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      {INVEST_PRESETS.map((p) => (
                        <button
                          key={p.value}
                          type="button"
                          onClick={() => setInvestAmount(p.value)}
                          className={`px-2.5 py-1 rounded-lg text-xs font-mono font-semibold border cursor-pointer ${
                            cleanInvestCoins === p.value
                              ? 'bg-[#8B5CF6]/20 border-[#8B5CF6] text-[#A78BFA]'
                              : 'border-slate-200 dark:border-slate-800 text-slate-400 hover:text-white'
                          }`}
                        >
                          {p.label}
                        </button>
                      ))}
                    </div>

                    <div className="space-y-2">
                      <input
                        type="text"
                        inputMode="numeric"
                        value={investAmount}
                        onChange={(e) => setInvestAmount(e.target.value)}
                        placeholder="Coins to invest (e.g. 23000000)"
                        className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 text-sm font-mono tabular-nums focus:outline-none focus:border-[#8B5CF6]"
                      />
                      {Number(cleanInvestCoins) > 0 && (
                        <div className="text-[11px] text-slate-400 font-mono tabular-nums">
                          Est. ~{(Number(cleanInvestCoins) / Number(activeAsset.price)).toFixed(4)}{' '}
                          {activeAsset.symbol}
                        </div>
                      )}
                      <button
                        type="button"
                        disabled={submittingTrade || !currentUser.emailVerified}
                        onClick={handleInvestCoin}
                        className="w-full py-2.5 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] text-white font-semibold text-sm disabled:opacity-45 cursor-pointer"
                      >
                        {submittingTrade ? 'Processing...' : `Invest in ${activeAsset.symbol}`}
                      </button>
                    </div>

                    <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-slate-400">Your Holding</span>
                        <span className="font-mono font-bold text-slate-900 dark:text-white tabular-nums">
                          {activeHolding ? Number(activeHolding.units).toFixed(4) : '0.0000'}{' '}
                          {activeAsset.symbol}
                        </span>
                      </div>

                      {activeHolding && (
                        <>
                          <div className="text-[11px] font-mono text-slate-400 tabular-nums">
                            Value ≈{' '}
                            {formatCoins(
                              String(Math.floor(Number(activeHolding.units) * Number(activeAsset.price))),
                            )}{' '}
                            coins
                          </div>
                          <div className="grid grid-cols-3 gap-2">
                            <button
                              type="button"
                              disabled={submittingTrade || !currentUser.emailVerified}
                              onClick={() => handleSellCoin(0.25)}
                              className="py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold cursor-pointer"
                            >
                              Sell 25%
                            </button>
                            <button
                              type="button"
                              disabled={submittingTrade || !currentUser.emailVerified}
                              onClick={() => handleSellCoin(0.5)}
                              className="py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold cursor-pointer"
                            >
                              Sell 50%
                            </button>
                            <button
                              type="button"
                              disabled={submittingTrade || !currentUser.emailVerified}
                              onClick={() => handleSellCoin(1)}
                              className="py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold cursor-pointer"
                            >
                              Sell 100%
                            </button>
                          </div>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              )}
            </motion.div>
          )}

          {/* TAB 4: SEND CRYPTO TO ANOTHER USER */}
          {subTab === 'send' && (
            <motion.div
              key="send"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.18 }}
              className="max-w-2xl bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-5"
            >
              <div>
                <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <Send className="w-5 h-5 text-[#8B5CF6]" />
                  Send Crypto Coins to Another User
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Transfer your held crypto units directly across their blockchain network with zero fee.
                </p>
              </div>

              {holdings.length === 0 ? (
                <div className="p-6 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 text-center space-y-2.5">
                  <p className="text-sm font-medium text-slate-900 dark:text-white">
                    You need crypto units before you can send them
                  </p>
                  <button
                    type="button"
                    onClick={() => setSubTab('trade')}
                    className="px-4 py-2 rounded-xl bg-[#8B5CF6] text-white text-xs font-semibold cursor-pointer"
                  >
                    Buy Coins First
                  </button>
                </div>
              ) : (
                <form onSubmit={handleSendCrypto} className="space-y-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                      Select Coin &amp; Network
                    </label>
                    <select
                      value={sendSymbol}
                      onChange={(e) => setSendSymbol(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 text-sm font-mono"
                    >
                      {holdings.map((h) => {
                        const a = assets.find((item) => item.symbol === h.symbol);
                        return (
                          <option key={h.symbol} value={h.symbol}>
                            {h.symbol} ({a?.network || 'CoinChain'}) — Balance: {Number(h.units).toFixed(4)} units
                          </option>
                        );
                      })}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                      Recipient Username
                    </label>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        required
                        value={sendRecipient}
                        onChange={(e) => {
                          setSendRecipient(e.target.value);
                          setLookupUser(null);
                          setLookupError(null);
                        }}
                        placeholder="e.g. CryptoExpert1 or friend_username"
                        className="flex-1 px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 text-sm focus:outline-none focus:border-[#8B5CF6]"
                      />
                      <button
                        type="button"
                        onClick={() => handleLookupRecipient(sendRecipient)}
                        className="px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-[#0B0D12] cursor-pointer whitespace-nowrap"
                      >
                        Check User
                      </button>
                    </div>
                    {lookupError && <p className="mt-1 text-xs text-red-500">{lookupError}</p>}
                    {lookupUser && (
                      <div className="mt-2 flex items-center gap-2 text-xs text-emerald-500">
                        <UserAvatar
                          username={lookupUser.username}
                          avatarUrl={lookupUser.avatarUrl}
                          size="xs"
                        />
                        <UserCheck className="w-3.5 h-3.5" />
                        <span className="font-semibold">{lookupUser.username}</span>
                      </div>
                    )}
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <label className="text-xs font-medium text-slate-600 dark:text-slate-300">
                        Units to Send
                      </label>
                      {selectedSendHolding && (
                        <div className="flex items-center gap-1.5">
                          {[0.25, 0.5, 1].map((pct) => (
                            <button
                              key={pct}
                              type="button"
                              onClick={() =>
                                setSendUnits(
                                  (Number(selectedSendHolding.units) * pct).toFixed(4),
                                )
                              }
                              className="px-2 py-0.5 rounded bg-slate-100 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-700 text-[11px] font-mono text-slate-500 hover:text-[#8B5CF6] cursor-pointer"
                            >
                              {pct === 1 ? 'Max' : `${pct * 100}%`}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                    <input
                      type="number"
                      step="0.0001"
                      min="0.0001"
                      required
                      value={sendUnits}
                      onChange={(e) => setSendUnits(e.target.value)}
                      placeholder="e.g. 100.0000"
                      className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 text-sm font-mono tabular-nums focus:outline-none focus:border-[#8B5CF6]"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                      Transfer Memo (optional)
                    </label>
                    <input
                      type="text"
                      maxLength={140}
                      value={sendNote}
                      onChange={(e) => setSendNote(e.target.value)}
                      placeholder="Optional note for the recipient"
                      className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 text-sm focus:outline-none focus:border-[#8B5CF6]"
                    />
                  </div>

                  <div className="flex justify-end pt-1">
                    <button
                      type="submit"
                      disabled={sendingCrypto || !currentUser.emailVerified || !sendSymbol}
                      className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] text-white text-sm font-semibold disabled:opacity-45 cursor-pointer"
                    >
                      <Send className="w-4 h-4" />
                      {sendingCrypto ? 'Transferring...' : `Send ${sendSymbol || 'Crypto'}`}
                    </button>
                  </div>
                </form>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      )}
    </div>
  );
}
