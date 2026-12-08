import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertCircle,
  BarChart3,
  Bot,
  CheckCircle2,
  Clock,
  Crown,
  Lock,
  Plus,
  RefreshCw,
  Search,
  Shield,
  TrendingUp,
  XCircle,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { formatCoins, formatCompactCoins, formatTimeRemaining } from '../lib/format';
import type { AuthUser, PolymarketMarketItem, WalletSummary } from '../types/coinpoll';
import { CoinIcon, RoleAndVerifiedBadges, UserAvatar } from './BrandMark';

interface PolymarketViewProps {
  currentUser: AuthUser;
  onWalletUpdate: (wallet: WalletSummary) => void;
  onRefreshCurrentUser: () => void;
  onOpenProfile: (username: string) => void;
}

const POLYMARKET_STAKE_PRESETS = ['10000', '25000', '100000', '250000', '1000000'];

export function PolymarketView({
  currentUser,
  onWalletUpdate,
  onRefreshCurrentUser,
  onOpenProfile,
}: PolymarketViewProps) {
  const [markets, setMarkets] = useState<PolymarketMarketItem[]>([]);
  const [categories, setCategories] = useState<string[]>([
    'Crypto',
    'Technology',
    'Economy',
    'Gaming',
    'Sports',
    'World',
    'General',
  ]);
  const [canCreateMarkets, setCanCreateMarkets] = useState(false);
  const [canResolveMarkets, setCanResolveMarkets] = useState(false);

  const [statusFilter, setStatusFilter] = useState<'ALL' | 'OPEN' | 'RESOLVED'>('OPEN');
  const [categoryFilter, setCategoryFilter] = useState<string>('ALL');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Per-market bet inputs
  const [selectedSide, setSelectedSide] = useState<Record<number, 'YES' | 'NO'>>({});
  const [stakeByMarket, setStakeByMarket] = useState<Record<number, string>>({});
  const [bettingId, setBettingId] = useState<number | null>(null);
  const [resolvingId, setResolvingId] = useState<number | null>(null);

  // Create market form (strictly visible only when canCreateMarkets is true)
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [newQuestion, setNewQuestion] = useState('');
  const [newDescription, setNewDescription] = useState('');
  const [newCategory, setNewCategory] = useState('Crypto');
  const [newDurationHours, setNewDurationHours] = useState('48');
  const [creatingMarket, setCreatingMarket] = useState(false);

  const loadMarkets = useCallback(async () => {
    try {
      const qs = new URLSearchParams();
      qs.set('status', statusFilter);
      if (categoryFilter !== 'ALL') qs.set('category', categoryFilter);
      if (search.trim()) qs.set('search', search.trim());

      const data = await apiFetch<{
        markets: PolymarketMarketItem[];
        categories: string[];
        canCreateMarkets: boolean;
        canResolveMarkets: boolean;
      }>(`/api/polymarket/markets?${qs.toString()}`);

      setMarkets(data.markets);
      if (data.categories?.length) setCategories(data.categories);
      setCanCreateMarkets(data.canCreateMarkets);
      setCanResolveMarkets(data.canResolveMarkets);
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message || 'Unable to load Polymarket markets.' });
    } finally {
      setLoading(false);
    }
  }, [statusFilter, categoryFilter, search]);

  useEffect(() => {
    setLoading(true);
    loadMarkets();
  }, [loadMarkets]);

  async function handlePlaceBet(market: PolymarketMarketItem) {
    const side = selectedSide[market.id] || 'YES';
    const rawAmount = (stakeByMarket[market.id] || '25000').replace(/[\s,._]/g, '');
    if (!rawAmount || Number(rawAmount) <= 0) {
      setFeedback({ type: 'err', text: 'Enter a valid coin stake amount.' });
      return;
    }

    setBettingId(market.id);
    setFeedback(null);
    try {
      const res = await apiFetch<{ market: PolymarketMarketItem; wallet: WalletSummary }>(
        `/api/polymarket/markets/${market.id}/bet`,
        {
          method: 'POST',
          body: JSON.stringify({ side, amount: rawAmount }),
        },
      );
      setMarkets((prev) => prev.map((m) => (m.id === market.id ? res.market : m)));
      onWalletUpdate(res.wallet);
      onRefreshCurrentUser();
      setFeedback({
        type: 'ok',
        text: `Staked ${formatCoins(rawAmount)} coins on ${side} for "${market.question.slice(0, 60)}"`,
      });
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message || 'Failed to place prediction.' });
    } finally {
      setBettingId(null);
    }
  }

  async function handleCreateMarket(e: FormEvent) {
    e.preventDefault();
    setCreatingMarket(true);
    setFeedback(null);
    try {
      const res = await apiFetch<{ market: PolymarketMarketItem }>('/api/polymarket/markets', {
        method: 'POST',
        body: JSON.stringify({
          question: newQuestion.trim(),
          description: newDescription.trim(),
          category: newCategory,
          durationHours: Number(newDurationHours || 48),
        }),
      });
      setMarkets((prev) => [res.market, ...prev]);
      setNewQuestion('');
      setNewDescription('');
      setShowCreateForm(false);
      setFeedback({ type: 'ok', text: 'Polymarket prediction event published!' });
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message || 'Unable to create market.' });
    } finally {
      setCreatingMarket(false);
    }
  }

  async function handleResolveMarket(marketId: number, outcome: 'YES' | 'NO' | 'CANCEL') {
    setResolvingId(marketId);
    setFeedback(null);
    try {
      const res = await apiFetch<{ market: PolymarketMarketItem; wallet: WalletSummary }>(
        `/api/polymarket/markets/${marketId}/resolve`,
        {
          method: 'POST',
          body: JSON.stringify({ outcome }),
        },
      );
      setMarkets((prev) => prev.map((m) => (m.id === marketId ? res.market : m)));
      onWalletUpdate(res.wallet);
      onRefreshCurrentUser();
      setFeedback({
        type: 'ok',
        text:
          outcome === 'CANCEL'
            ? 'Market cancelled and all coin stakes refunded.'
            : `Market resolved ${outcome}! Winning shares settled.`,
      });
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message || 'Unable to resolve market.' });
    } finally {
      setResolvingId(null);
    }
  }

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      {/* Header */}
      <div className="bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl p-6 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5">
            <BarChart3 className="w-6 h-6 text-[#8B5CF6]" />
            <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
              CoinPoll Polymarket
            </h1>
          </div>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Trade YES / NO outcome pools with virtual coins. Markets are curated exclusively by
            platform Bots, Admins, and the Owner.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="px-4 py-2 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 flex items-center gap-2 text-xs">
            <CoinIcon className="w-4 h-4" />
            <span className="text-slate-500 dark:text-slate-400">Available:</span>
            <span className="font-mono font-bold text-slate-900 dark:text-white tabular-nums">
              {formatCoins(currentUser.wallet.availableBalance)}
            </span>
          </div>

          <button
            type="button"
            onClick={() => {
              setLoading(true);
              loadMarkets();
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:border-[#8B5CF6] cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </button>

          {canCreateMarkets && (
            <button
              type="button"
              onClick={() => setShowCreateForm((v) => !v)}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] text-white text-xs font-semibold cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              {showCreateForm ? 'Close Publisher' : 'Publish Market'}
            </button>
          )}
        </div>
      </div>

      {/* Curated notice for regular members */}
      {!canCreateMarkets && (
        <div className="px-4 py-3 rounded-xl bg-slate-100/80 dark:bg-[#151922] border border-slate-200 dark:border-slate-800 flex items-center gap-2.5 text-xs text-slate-600 dark:text-slate-300">
          <Shield className="w-4 h-4 text-[#8B5CF6] shrink-0" />
          <span>
            Polymarket event creation is restricted to verified Bots, Admins, and the Owner to keep
            markets clean and verifiable. Stake Coins on any open YES/NO question below.
          </span>
        </div>
      )}

      {/* Email verification notice */}
      {!currentUser.emailVerified && (
        <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/30 flex items-center gap-2.5 text-sm text-amber-400">
          <Lock className="w-4 h-4 shrink-0" />
          <span>Verify your email address to stake Coins on Polymarket YES/NO markets.</span>
        </div>
      )}

      <AnimatePresence>
        {feedback && (
          <motion.div
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.18 }}
            className={`flex items-start gap-2.5 p-4 rounded-xl border text-sm ${
              feedback.type === 'ok'
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-500'
                : 'bg-red-500/10 border-red-500/30 text-red-500'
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

      {/* Owner / Admin Market Creation Drawer */}
      <AnimatePresence>
        {canCreateMarkets && showCreateForm && (
          <motion.form
            initial={{ opacity: 0, y: -10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10 }}
            transition={{ duration: 0.2 }}
            onSubmit={handleCreateMarket}
            className="bg-white dark:bg-[#151922] border border-[#8B5CF6]/40 rounded-2xl p-6 space-y-4"
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Crown className="w-5 h-5 text-amber-400" />
                Publish Official Polymarket Event
              </h2>
              <span className="text-xs text-slate-500">Admin / Owner / Bot Only</span>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-500 mb-1.5">
                YES / NO Question
              </label>
              <input
                type="text"
                required
                minLength={8}
                maxLength={240}
                value={newQuestion}
                onChange={(e) => setNewQuestion(e.target.value)}
                placeholder="e.g. Will BTC exceed $130,000 before next month?"
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 text-sm focus:outline-none focus:border-[#8B5CF6]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-500 mb-1.5">
                Resolution Rules / Context (Optional)
              </label>
              <textarea
                rows={2}
                maxLength={500}
                value={newDescription}
                onChange={(e) => setNewDescription(e.target.value)}
                placeholder="Explain how YES vs NO will be determined."
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 text-sm focus:outline-none focus:border-[#8B5CF6]"
              />
            </div>

            <div className="grid sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-500 mb-1.5">Category</label>
                <select
                  value={newCategory}
                  onChange={(e) => setNewCategory(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 text-sm focus:outline-none focus:border-[#8B5CF6]"
                >
                  {categories.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-500 mb-1.5">
                  Duration (Hours)
                </label>
                <input
                  type="number"
                  min={1}
                  max={720}
                  value={newDurationHours}
                  onChange={(e) => setNewDurationHours(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 text-sm font-mono tabular-nums focus:outline-none focus:border-[#8B5CF6]"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowCreateForm(false)}
                className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={creatingMarket}
                className="px-5 py-2 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
              >
                {creatingMarket ? 'Publishing...' : 'Publish Prediction Market'}
              </button>
            </div>
          </motion.form>
        )}
      </AnimatePresence>

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {(['OPEN', 'RESOLVED', 'ALL'] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`px-3.5 py-2 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
                statusFilter === st
                  ? 'bg-[#8B5CF6] text-white'
                  : 'bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
              }`}
            >
              {st === 'OPEN' ? 'Live Markets' : st === 'RESOLVED' ? 'Settled' : 'All'}
            </button>
          ))}

          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className="px-3 py-2 rounded-xl bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-600 dark:text-slate-300 focus:outline-none focus:border-[#8B5CF6]"
          >
            <option value="ALL">All Categories</option>
            {categories.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>

        <div className="relative w-full sm:w-64">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search prediction markets..."
            className="w-full pl-9 pr-3 py-2 rounded-xl bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 text-xs focus:outline-none focus:border-[#8B5CF6]"
          />
        </div>
      </div>

      {/* Markets Grid */}
      {loading ? (
        <div className="grid md:grid-cols-2 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div
              key={i}
              className="h-64 bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl p-6 animate-pulse"
            />
          ))}
        </div>
      ) : markets.length === 0 ? (
        <div className="bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl p-12 text-center space-y-2">
          <TrendingUp className="w-10 h-10 text-slate-400 mx-auto" />
          <h3 className="font-display text-lg font-bold text-slate-900 dark:text-white">
            No Polymarket events match your filter
          </h3>
          <p className="text-sm text-slate-500">
            Check back shortly as platform bots publish fresh daily prediction events.
          </p>
        </div>
      ) : (
        <div className="grid md:grid-cols-2 gap-5">
          {markets.map((market, idx) => {
            const side = selectedSide[market.id] || 'YES';
            const stakeStr = stakeByMarket[market.id] ?? '25000';
            const isOpen = market.status === 'OPEN' && new Date(market.closesAt).getTime() > Date.now();
            const totalPoolNum = Number(market.totalPoolCoins || '0');
            const yesPoolNum = Number(market.yesPoolCoins || '0');
            const noPoolNum = Number(market.noPoolCoins || '0');
            const yesMult = yesPoolNum > 0 ? (totalPoolNum / yesPoolNum).toFixed(2) : '2.00';
            const noMult = noPoolNum > 0 ? (totalPoolNum / noPoolNum).toFixed(2) : '2.00';

            return (
              <motion.div
                key={market.id}
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.22, delay: Math.min(idx * 0.04, 0.24) }}
                className="bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 flex flex-col justify-between gap-4"
              >
                <div className="space-y-3">
                  {/* Metadata row (unboxed dot-separated) */}
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                    <div className="flex items-center gap-1.5 min-w-0">
                      {market.creator && (
                        <button
                          type="button"
                          onClick={() => onOpenProfile(market.creator!.username)}
                          className="inline-flex items-center gap-1.5 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                        >
                          <UserAvatar
                            username={market.creator.username}
                            avatarUrl={market.creator.avatarUrl}
                            size="sm"
                          />
                          <span className="font-medium truncate">{market.creator.username}</span>
                          {market.creator.isBot && <Bot className="w-3.5 h-3.5 text-cyan-400" />}
                          <RoleAndVerifiedBadges
                            role={market.creator.role}
                            emailVerified={market.creator.emailVerified}
                          />
                        </button>
                      )}
                      <span>·</span>
                      <span>{market.category}</span>
                    </div>

                    <span
                      className={`font-semibold ${
                        market.status === 'OPEN'
                          ? 'text-emerald-500'
                          : market.status === 'RESOLVED'
                            ? 'text-[#8B5CF6]'
                            : 'text-slate-400'
                      }`}
                    >
                      {market.status === 'RESOLVED'
                        ? `Resolved: ${market.resolvedOutcome}`
                        : market.status === 'CANCELLED'
                          ? 'Refunded'
                          : formatTimeRemaining(market.closesAt)}
                    </span>
                  </div>

                  {/* Question */}
                  <div>
                    <h2 className="font-display text-base font-bold text-slate-900 dark:text-white leading-snug">
                      {market.question}
                    </h2>
                    {market.description && (
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                        {market.description}
                      </p>
                    )}
                  </div>

                  {/* Probability Bar */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs font-mono font-bold tabular-nums">
                      <span className="text-emerald-500">
                        YES {market.yesPct.toFixed(1)}% · {yesMult}x
                      </span>
                      <span className="text-rose-500">
                        NO {market.noPct.toFixed(1)}% · {noMult}x
                      </span>
                    </div>
                    <div className="h-2.5 w-full rounded-full bg-rose-500/25 overflow-hidden flex">
                      <motion.div
                        initial={false}
                        animate={{ width: `${Math.max(4, Math.min(96, market.yesPct))}%` }}
                        transition={{ duration: 0.35, ease: 'easeOut' }}
                        className="h-full bg-emerald-500"
                      />
                    </div>
                    <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      <span>YES Pool: {formatCompactCoins(market.yesPoolCoins)}</span>
                      <span>
                        Total: {formatCompactCoins(market.totalPoolCoins)} ({market.totalBets} bets)
                      </span>
                      <span>NO Pool: {formatCompactCoins(market.noPoolCoins)}</span>
                    </div>
                  </div>

                  {/* User position summary if user placed bets */}
                  {(market.userYesStake !== '0' || market.userNoStake !== '0') && (
                    <div className="px-3 py-2 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs font-mono tabular-nums">
                      <span className="font-sans text-slate-500">Your Stake:</span>
                      <div className="flex items-center gap-3">
                        {market.userYesStake !== '0' && (
                          <span className="text-emerald-500 font-semibold">
                            YES {formatCoins(market.userYesStake)}
                          </span>
                        )}
                        {market.userNoStake !== '0' && (
                          <span className="text-rose-500 font-semibold">
                            NO {formatCoins(market.userNoStake)}
                          </span>
                        )}
                      </div>
                    </div>
                  )}
                </div>

                {/* Betting / Resolution Actions */}
                <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-3">
                  {isOpen ? (
                    <>
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => setSelectedSide((prev) => ({ ...prev, [market.id]: 'YES' }))}
                          className={`py-2 rounded-xl text-xs font-bold border transition-colors cursor-pointer ${
                            side === 'YES'
                              ? 'bg-emerald-500/20 border-emerald-500 text-emerald-400'
                              : 'border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-300'
                          }`}
                        >
                          Buy YES ({market.yesPct.toFixed(0)}%)
                        </button>
                        <button
                          type="button"
                          onClick={() => setSelectedSide((prev) => ({ ...prev, [market.id]: 'NO' }))}
                          className={`py-2 rounded-xl text-xs font-bold border transition-colors cursor-pointer ${
                            side === 'NO'
                              ? 'bg-rose-500/20 border-rose-500 text-rose-400'
                              : 'border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-300'
                          }`}
                        >
                          Buy NO ({market.noPct.toFixed(0)}%)
                        </button>
                      </div>

                      <div className="flex flex-wrap gap-1.5">
                        {POLYMARKET_STAKE_PRESETS.map((preset) => (
                          <button
                            key={preset}
                            type="button"
                            onClick={() =>
                              setStakeByMarket((prev) => ({ ...prev, [market.id]: preset }))
                            }
                            className={`px-2.5 py-1 rounded-lg text-[11px] font-mono font-semibold border cursor-pointer ${
                              stakeStr === preset
                                ? 'bg-[#8B5CF6]/20 border-[#8B5CF6] text-[#A78BFA]'
                                : 'border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-300'
                            }`}
                          >
                            {formatCompactCoins(preset)}
                          </button>
                        ))}
                      </div>

                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          inputMode="numeric"
                          value={stakeStr}
                          onChange={(e) =>
                            setStakeByMarket((prev) => ({ ...prev, [market.id]: e.target.value }))
                          }
                          placeholder="Custom stake"
                          className="flex-1 min-w-0 px-3 py-2 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 text-xs font-mono tabular-nums focus:outline-none focus:border-[#8B5CF6]"
                        />
                        <button
                          type="button"
                          disabled={!currentUser.emailVerified || bettingId === market.id}
                          onClick={() => handlePlaceBet(market)}
                          className={`px-4 py-2 rounded-xl text-xs font-semibold text-white disabled:opacity-50 cursor-pointer whitespace-nowrap ${
                            side === 'YES'
                              ? 'bg-emerald-600 hover:bg-emerald-500'
                              : 'bg-rose-600 hover:bg-rose-500'
                          }`}
                        >
                          {bettingId === market.id ? 'Staking...' : `Stake ${side}`}
                        </button>
                      </div>
                    </>
                  ) : (
                    <div className="flex items-center gap-2 text-xs text-slate-500">
                      <Clock className="w-3.5 h-3.5" />
                      <span>
                        {market.status === 'OPEN'
                          ? 'Betting window closed · awaiting Admin/Owner resolution'
                          : market.status === 'RESOLVED'
                            ? `Outcome settled: ${market.resolvedOutcome}`
                            : 'Market cancelled & refunded'}
                      </span>
                    </div>
                  )}

                  {/* Admin / Owner Resolution Controls */}
                  {canResolveMarkets && market.status === 'OPEN' && (
                    <div className="pt-2 border-t border-slate-200/70 dark:border-slate-800/70 flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold text-amber-400">
                        Admin / Owner Resolve:
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={resolvingId === market.id}
                          onClick={() => handleResolveMarket(market.id, 'YES')}
                          className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold cursor-pointer"
                        >
                          YES Wins
                        </button>
                        <button
                          type="button"
                          disabled={resolvingId === market.id}
                          onClick={() => handleResolveMarket(market.id, 'NO')}
                          className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-semibold cursor-pointer"
                        >
                          NO Wins
                        </button>
                        <button
                          type="button"
                          disabled={resolvingId === market.id}
                          onClick={() => handleResolveMarket(market.id, 'CANCEL')}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 text-[11px] font-semibold hover:text-red-400 cursor-pointer"
                        >
                          <XCircle className="w-3 h-3" />
                          Refund
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </motion.div>
            );
          })}
        </div>
      )}
    </div>
  );
}
