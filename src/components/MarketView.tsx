import { useCallback, useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Activity,
  AlertCircle,
  ArrowDownRight,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  Lock,
  Radio,
  ShieldAlert,
  TrendingDown,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import { apiFetch, getSessionToken } from '../lib/api';
import { formatCoins, formatDateTime } from '../lib/format';
import type {
  AuthUser,
  MarketAsset,
  MarketHolding,
  MarketPrediction,
  WalletSummary,
} from '../types/coinpoll';
import { CoinIcon } from './BrandMark';

interface MarketViewProps {
  currentUser: AuthUser;
  onWalletUpdate: (wallet: WalletSummary) => void;
  onRefreshCurrentUser: () => void;
  onBackHome: () => void;
}

const STAKE_PRESETS = ['1000', '5000', '25000', '100000', '250000', '500000', '1000000'];
const DURATIONS = [
  { sec: 15, label: '15 sec' },
  { sec: 30, label: '30 sec' },
  { sec: 60, label: '1 min' },
  { sec: 300, label: '5 min' },
];

function PriceSparkChart({
  history,
  isUp,
}: {
  history: Array<{ t: number; p: number }>;
  isUp: boolean;
}) {
  if (history.length < 2) {
    return (
      <div className="h-52 flex items-center justify-center text-xs text-slate-500">
        Collecting simulated market ticks...
      </div>
    );
  }

  const prices = history.map((h) => h.p);
  const minP = Math.min(...prices);
  const maxP = Math.max(...prices);
  const span = maxP - minP || Math.max(minP * 0.01, 0.0001);

  const width = 680;
  const height = 220;
  const padX = 12;
  const padY = 18;

  const coords = history.map((pt, idx) => {
    const x = padX + (idx / (history.length - 1)) * (width - padX * 2);
    const y = padY + (1 - (pt.p - minP) / span) * (height - padY * 2);
    return { x, y, p: pt.p };
  });

  const linePath = coords
    .map((c, idx) => `${idx === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`)
    .join(' ');
  const areaPath = `${linePath} L ${coords[coords.length - 1].x.toFixed(1)} ${height} L ${coords[0].x.toFixed(1)} ${height} Z`;

  const stroke = isUp ? '#10B981' : '#EF4444';
  const fillId = isUp ? 'marketAreaUp' : 'marketAreaDown';
  const last = coords[coords.length - 1];

  return (
    <div className="w-full">
      <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-56 overflow-visible">
        <defs>
          <linearGradient id="marketAreaUp" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#10B981" stopOpacity="0.32" />
            <stop offset="100%" stopColor="#10B981" stopOpacity="0.0" />
          </linearGradient>
          <linearGradient id="marketAreaDown" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#EF4444" stopOpacity="0.32" />
            <stop offset="100%" stopColor="#EF4444" stopOpacity="0.0" />
          </linearGradient>
        </defs>

        {[0.25, 0.5, 0.75].map((ratio) => {
          const y = padY + ratio * (height - padY * 2);
          return (
            <line
              key={ratio}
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
        <circle cx={last.x} cy={last.y} r="5" fill={stroke} />
        <circle cx={last.x} cy={last.y} r="10" fill={stroke} fillOpacity="0.22" />
      </svg>
    </div>
  );
}

export function MarketView({
  currentUser,
  onWalletUpdate,
  onRefreshCurrentUser,
  onBackHome,
}: MarketViewProps) {
  const [assets, setAssets] = useState<MarketAsset[]>([]);
  const [selectedSymbol, setSelectedSymbol] = useState<string>('PTC');
  const [holdings, setHoldings] = useState<MarketHolding[]>([]);
  const [predictions, setPredictions] = useState<MarketPrediction[]>([]);
  const [actionTab, setActionTab] = useState<'predict' | 'trade'>('predict');

  // Prediction & Trade Inputs
  const [stake, setStake] = useState('25000');
  const [durationSec, setDurationSec] = useState(30);
  const [tradeCoins, setTradeCoins] = useState('50000');

  const [wsConnected, setWsConnected] = useState(false);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [nowTick, setNowTick] = useState(Date.now());
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const isAdultAllowed = currentUser.emailVerified && currentUser.isAdult18Plus;

  const loadOverview = useCallback(async () => {
    try {
      const data = await apiFetch<{
        assets: MarketAsset[];
        holdings: MarketHolding[];
        predictions: MarketPrediction[];
      }>('/api/market/overview');
      setAssets(data.assets);
      setHoldings(data.holdings);
      setPredictions(data.predictions);
    } catch {
      // ignore transient errors
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  // Countdown clock every 1s & auto-refresh when any pending prediction reaches 0s
  useEffect(() => {
    const id = setInterval(() => {
      const now = Date.now();
      setNowTick(now);
      const hasExpiredPending = predictions.some(
        (p) => p.status === 'PENDING' && new Date(p.resolvesAt).getTime() <= now,
      );
      if (hasExpiredPending) {
        loadOverview();
        onRefreshCurrentUser();
      }
    }, 1000);
    return () => clearInterval(id);
  }, [predictions, loadOverview, onRefreshCurrentUser]);

  // Live Market WebSocket (/ws/market)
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

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data);
          if (msg.type === 'auth:ok') {
            setWsConnected(true);
          } else if (msg.type === 'market:tick' && Array.isArray(msg.assets)) {
            setAssets(msg.assets);
          } else if (msg.type === 'market:prediction_settled' && msg.prediction) {
            const settled: MarketPrediction = msg.prediction;
            setPredictions((prev) =>
              prev.map((p) => (p.id === settled.id ? settled : p)),
            );
            onRefreshCurrentUser();
            if (settled.status === 'WON') {
              setFeedback({
                type: 'ok',
                text: `${settled.symbol} ${settled.direction} prediction WON! Paid ${formatCoins(settled.payoutAmount)} coins (${settled.entryPrice} → ${settled.exitPrice}).`,
              });
            } else if (settled.status === 'DRAW') {
              setFeedback({
                type: 'ok',
                text: `${settled.symbol} stayed flat at ${settled.exitPrice} — stake refunded.`,
              });
            } else {
              setFeedback({
                type: 'err',
                text: `${settled.symbol} ${settled.direction} settled at ${settled.exitPrice} (entry ${settled.entryPrice}).`,
              });
            }
          }
        } catch {
          // ignore
        }
      };

      ws.onclose = () => {
        setWsConnected(false);
        if (!closedByUnmount) {
          reconnectTimer = setTimeout(connect, 2500);
        }
      };
    }

    connect();

    return () => {
      closedByUnmount = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (ws) ws.close();
    };
  }, [onRefreshCurrentUser]);

  const activeAsset = assets.find((a) => a.symbol === selectedSymbol) || assets[0] || null;
  const activeHolding = holdings.find((h) => h.symbol === activeAsset?.symbol) || null;
  const cleanStake = stake.replace(/[\s,._]/g, '');
  const cleanTradeCoins = tradeCoins.replace(/[\s,._]/g, '');

  async function handlePlacePrediction(direction: 'UP' | 'DOWN') {
    if (!activeAsset) return;
    setFeedback(null);
    setSubmitting(true);
    try {
      const data = await apiFetch<{ prediction: MarketPrediction; wallet: WalletSummary }>(
        '/api/market/predict',
        {
          method: 'POST',
          body: JSON.stringify({
            symbol: activeAsset.symbol,
            direction,
            stake: cleanStake,
            durationSec,
          }),
        },
      );
      onWalletUpdate(data.wallet);
      setPredictions((prev) => [data.prediction, ...prev]);
      setFeedback({
        type: 'ok',
        text: `Locked ${direction} prediction on ${activeAsset.symbol} at ${data.prediction.entryPrice} (${durationSec}s).`,
      });
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message || 'Unable to place prediction.' });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleBuyAsset() {
    if (!activeAsset) return;
    setFeedback(null);
    setSubmitting(true);
    try {
      const data = await apiFetch<{ wallet: WalletSummary; holdings: MarketHolding[] }>(
        '/api/market/buy',
        {
          method: 'POST',
          body: JSON.stringify({
            symbol: activeAsset.symbol,
            spendCoins: cleanTradeCoins,
          }),
        },
      );
      onWalletUpdate(data.wallet);
      setHoldings(data.holdings);
      setFeedback({
        type: 'ok',
        text: `Bought ${activeAsset.symbol} worth ${formatCoins(cleanTradeCoins)} coins!`,
      });
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message || 'Buy order failed.' });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSellAsset(fraction: number) {
    if (!activeAsset || !activeHolding) return;
    setFeedback(null);
    setSubmitting(true);
    try {
      const sellUnits = Number(activeHolding.units) * fraction;
      const data = await apiFetch<{
        proceeds: string;
        wallet: WalletSummary;
        holdings: MarketHolding[];
      }>('/api/market/sell', {
        method: 'POST',
        body: JSON.stringify({
          symbol: activeAsset.symbol,
          units: sellUnits,
          sellAll: fraction >= 1,
        }),
      });
      onWalletUpdate(data.wallet);
      setHoldings(data.holdings);
      setFeedback({
        type: 'ok',
        text: `Sold ${activeAsset.symbol} for ${formatCoins(data.proceeds)} coins!`,
      });
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message || 'Sell order failed.' });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Activity className="w-6 h-6 text-[#8B5CF6]" />
              Simulated Crypto &amp; Market
            </h1>
            <span className="px-2 py-0.5 rounded-md text-[11px] font-bold bg-[#8B5CF6]/15 text-[#8B5CF6] border border-[#8B5CF6]/30">
              SIMULATION
            </span>
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md text-[11px] font-semibold bg-emerald-500/15 text-emerald-500 border border-emerald-500/30">
              <Radio className={`w-3 h-3 ${wsConnected ? 'animate-pulse' : ''}`} />
              Live 3s Feed
            </span>
          </div>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Original simulated market tickers (PTC, ETM, SLR, PPL, ZRP, VLTZ). Predict UP or DOWN to double your coins, or trade simulated positions.
          </p>
        </div>

        <div className="px-4 py-2.5 rounded-xl bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 font-mono tabular-nums">
          <div className="text-[11px] font-sans text-slate-400">Available Coins</div>
          <div className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
            <CoinIcon className="w-4 h-4" />
            {formatCoins(currentUser.wallet.availableBalance)} coins
          </div>
        </div>
      </div>

      {/* Live Asset Ticker Selector */}
      {loading ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          {[1, 2, 3, 4, 5, 6].map((i) => (
            <div
              key={i}
              className="h-24 rounded-2xl bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 animate-pulse"
            />
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          {assets.map((asset) => {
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
                className={`p-3.5 rounded-2xl border text-left transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#8B5CF6]/15 border-[#8B5CF6] shadow-sm'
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
                    {up ? <ArrowUpRight className="w-3 h-3" /> : <ArrowDownRight className="w-3 h-3" />}
                    {Math.abs(asset.changePct).toFixed(2)}%
                  </span>
                </div>
                <div className="text-[11px] text-slate-400 truncate mt-0.5">{asset.name}</div>
                <div className="font-mono text-sm font-bold text-slate-900 dark:text-white mt-2 tabular-nums">
                  {asset.price} <span className="text-[10px] font-sans text-slate-400">coins</span>
                </div>
              </motion.button>
            );
          })}
        </div>
      )}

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

      {/* Main Chart + Action Panel */}
      <div className="grid lg:grid-cols-12 gap-6">
        {/* Chart Card */}
        <div className="lg:col-span-7 bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4">
          {activeAsset && (
            <>
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-display text-xl font-bold text-slate-900 dark:text-white">
                      {activeAsset.name} ({activeAsset.symbol})
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-md text-xs font-mono font-bold ${
                        activeAsset.changePct >= 0
                          ? 'bg-emerald-500/15 text-emerald-500'
                          : 'bg-red-500/15 text-red-500'
                      }`}
                    >
                      {activeAsset.changePct >= 0 ? '+' : ''}
                      {activeAsset.changePct.toFixed(2)}%
                    </span>
                  </div>
                  <p className="text-xs text-slate-400 mt-0.5">{activeAsset.tagline}</p>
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

              <PriceSparkChart
                history={activeAsset.history}
                isUp={activeAsset.changePct >= 0}
              />

              <div className="text-[11px] text-slate-400 border-t border-slate-200 dark:border-slate-800 pt-3">
                Simulated market prices update every 3 seconds. Original fictional tickers only — virtual CoinPoll credits have no real-world monetary value.
              </div>
            </>
          )}
        </div>

        {/* Prediction & Spot Trading Panel */}
        <div className="lg:col-span-5 bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-5">
          {!currentUser.isAdult18Plus ? (
            <div className="py-6 text-center space-y-3">
              <div className="w-12 h-12 rounded-2xl bg-red-500/15 border border-red-500/35 flex items-center justify-center mx-auto">
                <ShieldAlert className="w-6 h-6 text-red-500" />
              </div>
              <div className="inline-block px-2.5 py-0.5 rounded-md bg-red-500/15 text-red-400 text-[11px] font-bold">
                AGE RESTRICTED (13+)
              </div>
              <div className="font-display text-lg font-bold text-slate-900 dark:text-white">
                Market Predictions (13+)
              </div>
              <p className="text-xs text-slate-400 leading-relaxed">
                You must be at least 13 years old to use CoinPoll market predictions and trading.
              </p>
              <button
                type="button"
                onClick={onBackHome}
                className="px-4 py-2 rounded-xl bg-[#8B5CF6] text-white text-xs font-semibold cursor-pointer"
              >
                Return to Polls
              </button>
            </div>
          ) : (
            <>
              {/* Mode Switch: Predict UP/DOWN vs Spot Buy/Sell */}
              <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setActionTab('predict')}
                  className={`py-2 rounded-lg text-xs font-semibold cursor-pointer ${
                    actionTab === 'predict'
                      ? 'bg-[#8B5CF6] text-white'
                      : 'text-slate-500 dark:text-slate-300'
                  }`}
                >
                  Predict UP / DOWN (2x)
                </button>
                <button
                  type="button"
                  onClick={() => setActionTab('trade')}
                  className={`py-2 rounded-lg text-xs font-semibold cursor-pointer ${
                    actionTab === 'trade'
                      ? 'bg-[#3B82F6] text-white'
                      : 'text-slate-500 dark:text-slate-300'
                  }`}
                >
                  Buy / Sell Portfolio
                </button>
              </div>

              {actionTab === 'predict' ? (
                <div className="space-y-4">
                  <div>
                    <div className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-2">
                      Prediction Timeframe
                    </div>
                    <div className="grid grid-cols-4 gap-2">
                      {DURATIONS.map((d) => (
                        <button
                          key={d.sec}
                          type="button"
                          onClick={() => setDurationSec(d.sec)}
                          className={`py-2 rounded-xl border text-xs font-mono font-bold cursor-pointer ${
                            durationSec === d.sec
                              ? 'bg-[#8B5CF6]/20 border-[#8B5CF6] text-[#A78BFA]'
                              : 'border-slate-200 dark:border-slate-800 text-slate-400'
                          }`}
                        >
                          {d.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-2">
                    <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                      Stake Coins (Win = 2x Payout)
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {STAKE_PRESETS.map((p) => (
                        <button
                          key={p}
                          type="button"
                          onClick={() => setStake(p)}
                          className={`px-2.5 py-1 rounded-lg text-xs font-mono font-semibold border cursor-pointer ${
                            cleanStake === p
                              ? 'bg-[#8B5CF6]/20 border-[#8B5CF6] text-[#A78BFA]'
                              : 'border-slate-200 dark:border-slate-800 text-slate-400'
                          }`}
                        >
                          {p}
                        </button>
                      ))}
                    </div>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={stake}
                      onChange={(e) => setStake(e.target.value)}
                      placeholder="Custom stake amount"
                      className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 text-sm font-mono tabular-nums focus:outline-none focus:border-[#8B5CF6]"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-3 pt-1">
                    <button
                      type="button"
                      disabled={submitting || !activeAsset}
                      onClick={() => handlePlacePrediction('UP')}
                      className="py-3.5 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-sm flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                    >
                      <TrendingUp className="w-4 h-4" />
                      Predict UP (2x)
                    </button>
                    <button
                      type="button"
                      disabled={submitting || !activeAsset}
                      onClick={() => handlePlacePrediction('DOWN')}
                      className="py-3.5 px-3 rounded-xl bg-red-600 hover:bg-red-500 text-white font-bold text-sm flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                    >
                      <TrendingDown className="w-4 h-4" />
                      Predict DOWN (2x)
                    </button>
                  </div>

                  <p className="text-[11px] text-slate-400 leading-relaxed">
                    Predict whether <strong>{activeAsset?.symbol || 'PTC'}</strong> stays higher (UP) or lower (DOWN) than its entry price when the timer ends. Flat price refunds your stake.
                  </p>
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="space-y-2">
                    <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                      Buy {activeAsset?.symbol} with Coins
                    </div>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={tradeCoins}
                      onChange={(e) => setTradeCoins(e.target.value)}
                      placeholder="Coins to spend"
                      className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 text-sm font-mono tabular-nums focus:outline-none focus:border-[#3B82F6]"
                    />
                    {activeAsset && Number(cleanTradeCoins) > 0 && (
                      <div className="text-[11px] text-slate-400 font-mono">
                        Est. receive ≈ {(Number(cleanTradeCoins) / Number(activeAsset.price)).toFixed(4)} {activeAsset.symbol}
                      </div>
                    )}
                    <button
                      type="button"
                      disabled={submitting || !activeAsset}
                      onClick={handleBuyAsset}
                      className="w-full py-2.5 rounded-xl bg-[#3B82F6] hover:bg-blue-500 text-white font-semibold text-sm cursor-pointer disabled:opacity-50"
                    >
                      Buy {activeAsset?.symbol} Now
                    </button>
                  </div>

                  <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-slate-400 flex items-center gap-1.5">
                        <Wallet className="w-3.5 h-3.5" />
                        Your {activeAsset?.symbol} Position
                      </span>
                      <span className="font-mono font-bold text-slate-900 dark:text-white">
                        {activeHolding ? Number(activeHolding.units).toFixed(4) : '0.0000'} units
                      </span>
                    </div>
                    {activeHolding && activeAsset && (
                      <>
                        <div className="text-[11px] text-slate-400 font-mono">
                          Value ≈{' '}
                          {formatCoins(
                            String(Math.floor(Number(activeHolding.units) * Number(activeAsset.price))),
                          )}{' '}
                          coins (Cost: {formatCoins(activeHolding.costBasisCoins)} coins)
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            disabled={submitting}
                            onClick={() => handleSellAsset(0.5)}
                            className="py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold cursor-pointer"
                          >
                            Sell 50%
                          </button>
                          <button
                            type="button"
                            disabled={submitting}
                            onClick={() => handleSellAsset(1)}
                            className="py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold cursor-pointer"
                          >
                            Sell All (100%)
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {/* Holdings & Recent Price Predictions */}
      <div className="grid lg:grid-cols-12 gap-6">
        {/* Portfolio Holdings */}
        <div className="lg:col-span-5 bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4">
          <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
            Simulated Portfolio Holdings
          </h2>
          {holdings.length === 0 ? (
            <div className="p-6 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 text-center text-xs text-slate-500">
              You do not hold any simulated crypto/stock positions yet.
            </div>
          ) : (
            <div className="space-y-2.5">
              {holdings.map((h) => {
                const liveAsset = assets.find((a) => a.symbol === h.symbol);
                const currVal = liveAsset
                  ? Math.floor(Number(h.units) * Number(liveAsset.price))
                  : 0;
                const cost = Number(h.costBasisCoins);
                const pnl = currVal - cost;
                return (
                  <div
                    key={h.symbol}
                    onClick={() => setSelectedSymbol(h.symbol)}
                    className="p-3.5 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 cursor-pointer hover:border-[#8B5CF6]/50"
                  >
                    <div>
                      <div className="font-mono font-bold text-sm text-slate-900 dark:text-white">
                        {h.symbol} · {Number(h.units).toFixed(4)} units
                      </div>
                      <div className="text-[11px] text-slate-400">
                        Cost basis: {formatCoins(h.costBasisCoins)} coins
                      </div>
                    </div>
                    <div className="text-right font-mono tabular-nums">
                      <div className="text-xs font-bold text-slate-900 dark:text-white">
                        {formatCoins(String(currVal))} coins
                      </div>
                      <div
                        className={`text-[11px] font-bold ${
                          pnl >= 0 ? 'text-emerald-500' : 'text-red-500'
                        }`}
                      >
                        {pnl >= 0 ? '+' : ''}
                        {formatCoins(String(pnl))}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Recent UP/DOWN Predictions */}
        <div className="lg:col-span-7 bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <h2 className="font-display text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Clock className="w-4 h-4 text-[#8B5CF6]" />
              Your Market Price Predictions
            </h2>
            <span className="text-[11px] text-slate-400">Auto-settles on timer</span>
          </div>

          {predictions.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">
              No price predictions placed yet. Pick UP or DOWN above to test your market instincts!
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800/70 max-h-80 overflow-y-auto">
              {predictions.map((p) => {
                const secsLeft = Math.max(
                  0,
                  Math.ceil((new Date(p.resolvesAt).getTime() - nowTick) / 1000),
                );
                return (
                  <div
                    key={p.id}
                    className="px-5 py-3 flex flex-wrap items-center justify-between gap-3 text-xs"
                  >
                    <div className="flex items-center gap-2.5">
                      <span
                        className={`px-2 py-0.5 rounded font-mono font-bold ${
                          p.direction === 'UP'
                            ? 'bg-emerald-500/15 text-emerald-500'
                            : 'bg-red-500/15 text-red-500'
                        }`}
                      >
                        {p.symbol} {p.direction}
                      </span>
                      <span className="font-mono text-slate-300">
                        Entry {p.entryPrice}
                        {p.exitPrice ? ` → Exit ${p.exitPrice}` : ''}
                      </span>
                      <span className="text-slate-400">
                        ({formatCoins(p.stakeAmount)} stake)
                      </span>
                    </div>

                    <div className="flex items-center gap-3 font-mono tabular-nums">
                      {p.status === 'PENDING' ? (
                        <span className="text-amber-400 font-semibold">
                          {secsLeft}s left
                        </span>
                      ) : p.status === 'WON' ? (
                        <span className="text-emerald-500 font-bold">
                          WON +{formatCoins(p.payoutAmount)}
                        </span>
                      ) : p.status === 'DRAW' ? (
                        <span className="text-slate-300 font-semibold">
                          REFUND {formatCoins(p.payoutAmount)}
                        </span>
                      ) : (
                        <span className="text-red-500 font-semibold">LOST</span>
                      )}
                      <span className="text-[10px] text-slate-500">
                        {formatDateTime(p.createdAt)}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
