import { useCallback, useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Activity,
  AlertCircle,
  ArrowLeft,
  BarChart3,
  Bot,
  CheckCircle2,
  Coins,
  Pause,
  Play,
  RefreshCw,
  Save,
  TrendingUp,
  Vote,
  Zap,
} from 'lucide-react';
import { apiFetch, updateInMemoryUser } from '../lib/api';
import { formatCoins, formatCompactCoins, formatDateTime } from '../lib/format';
import type {
  AuthUser,
  PersonalBotBlueprint,
  PersonalBotItem,
  PersonalBotLogItem,
  PersonalBotType,
} from '../types/coinpoll';
import { CoinIcon } from './BrandMark';

interface UserBotsViewProps {
  currentUser: AuthUser;
  onUserUpdated: (user: AuthUser) => void;
  onBackHome: () => void;
}

type BotsTab = 'marketplace' | 'my-bots' | 'logs';

function BotBlueprintIcon({ botType, color }: { botType: PersonalBotType; color: string }) {
  const props = { className: 'w-5 h-5', style: { color } };
  switch (botType) {
    case 'COIN_MINER':
      return <Coins {...props} />;
    case 'CRYPTO_TRADER':
      return <TrendingUp {...props} />;
    case 'POLL_VOTER':
      return <Vote {...props} />;
    case 'POLYMARKET_SNIPER':
      return <BarChart3 {...props} />;
    default:
      return <Bot {...props} />;
  }
}

export function UserBotsView({ currentUser, onUserUpdated, onBackHome }: UserBotsViewProps) {
  const [tab, setTab] = useState<BotsTab>('marketplace');
  const [blueprints, setBlueprints] = useState<PersonalBotBlueprint[]>([]);
  const [bots, setBots] = useState<PersonalBotItem[]>([]);
  const [logs, setLogs] = useState<PersonalBotLogItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Per-blueprint hire configuration
  const [hireNames, setHireNames] = useState<Record<string, string>>({});
  const [hireBudgets, setHireBudgets] = useState<Record<string, string>>({});

  // Per-owned-bot inline edit drafts
  const [editNames, setEditNames] = useState<Record<number, string>>({});
  const [editBudgets, setEditBudgets] = useState<Record<number, string>>({});

  const loadBots = useCallback(async () => {
    try {
      const data = await apiFetch<{
        blueprints: PersonalBotBlueprint[];
        bots: PersonalBotItem[];
        logs: PersonalBotLogItem[];
      }>('/api/bots/catalog');
      setBlueprints(data.blueprints);
      setBots(data.bots);
      setLogs(data.logs);

      setEditNames((prev) => {
        const next = { ...prev };
        for (const b of data.bots) {
          if (next[b.id] === undefined) next[b.id] = b.name;
        }
        return next;
      });
      setEditBudgets((prev) => {
        const next = { ...prev };
        for (const b of data.bots) {
          if (next[b.id] === undefined) next[b.id] = b.budgetPerAction;
        }
        return next;
      });
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message || 'Unable to load Personal Bots.' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadBots();
  }, [loadBots]);

  async function handleBuyBot(bp: PersonalBotBlueprint) {
    setBusyKey(`buy:${bp.botType}`);
    setFeedback(null);
    try {
      const res = await apiFetch<{
        message: string;
        bot: PersonalBotItem;
        user: AuthUser;
      }>('/api/bots/buy', {
        method: 'POST',
        body: JSON.stringify({
          botType: bp.botType,
          name: (hireNames[bp.botType] || '').trim() || undefined,
          budgetPerAction:
            bp.botType === 'COIN_MINER'
              ? undefined
              : (hireBudgets[bp.botType] || bp.defaultBudgetCoins).trim(),
        }),
      });
      onUserUpdated(res.user);
      updateInMemoryUser(res.user);
      setHireNames((prev) => ({ ...prev, [bp.botType]: '' }));
      setFeedback({ type: 'ok', text: res.message });
      await loadBots();
      setTab('my-bots');
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message || 'Could not hire bot.' });
    } finally {
      setBusyKey(null);
    }
  }

  async function handleToggleActive(bot: PersonalBotItem) {
    setBusyKey(`toggle:${bot.id}`);
    setFeedback(null);
    try {
      const res = await apiFetch<{ bot: PersonalBotItem; message: string }>(`/api/bots/${bot.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: !bot.isActive }),
      });
      setBots((prev) => prev.map((b) => (b.id === bot.id ? res.bot : b)));
      setFeedback({
        type: 'ok',
        text: `${res.bot.name} is now ${res.bot.isActive ? 'active' : 'paused'}.`,
      });
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message || 'Unable to update bot status.' });
    } finally {
      setBusyKey(null);
    }
  }

  async function handleSaveBotSettings(bot: PersonalBotItem) {
    setBusyKey(`save:${bot.id}`);
    setFeedback(null);
    try {
      const res = await apiFetch<{ bot: PersonalBotItem; message: string }>(`/api/bots/${bot.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: (editNames[bot.id] ?? bot.name).trim(),
          budgetPerAction:
            bot.botType === 'COIN_MINER'
              ? undefined
              : (editBudgets[bot.id] ?? bot.budgetPerAction).trim(),
        }),
      });
      setBots((prev) => prev.map((b) => (b.id === bot.id ? res.bot : b)));
      setFeedback({ type: 'ok', text: res.message });
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message || 'Failed to save bot configuration.' });
    } finally {
      setBusyKey(null);
    }
  }

  async function handleRunNow(bot: PersonalBotItem) {
    setBusyKey(`run:${bot.id}`);
    setFeedback(null);
    try {
      const res = await apiFetch<{
        bot: PersonalBotItem;
        logSummary: string;
        user: AuthUser;
      }>(`/api/bots/${bot.id}/run-now`, { method: 'POST' });
      onUserUpdated(res.user);
      updateInMemoryUser(res.user);
      setBots((prev) => prev.map((b) => (b.id === bot.id ? res.bot : b)));
      setFeedback({ type: 'ok', text: `${res.bot.name}: ${res.logSummary}` });
      await loadBots();
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message || 'Could not run bot cycle.' });
    } finally {
      setBusyKey(null);
    }
  }

  const availableCoins = BigInt(currentUser.wallet.availableBalance || '0');
  const activeBotsCount = bots.filter((b) => b.isActive).length;
  const totalProfit = bots.reduce((acc, b) => acc + BigInt(b.totalProfitCoins || '0'), 0n);

  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
      className="space-y-6"
    >
      {/* Header & KPI Summary Strip */}
      <div className="bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="text-xs text-slate-500 dark:text-slate-400">
              Automation Center · 120M Coins Per Bot
            </div>
            <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white tracking-tight">
              Personal Automation Bots
            </h1>
            <p className="text-sm text-slate-500 dark:text-slate-400 max-w-2xl">
              Hire autonomous bots for 120,000,000 coins each to mine daily coins, trade Crypto Wallet
              tokens, stake on open polls, and track Polymarket positions automatically.
            </p>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => loadBots()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800/70 text-xs font-medium text-slate-600 dark:text-slate-300 cursor-pointer whitespace-nowrap"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Refresh
            </button>
            <button
              type="button"
              onClick={onBackHome}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800/70 text-xs font-medium text-slate-600 dark:text-slate-300 cursor-pointer whitespace-nowrap"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Home
            </button>
          </div>
        </div>

        {/* 4-column Tabular KPI Strip */}
        <div className="mt-6 pt-5 border-t border-slate-200 dark:border-slate-800 grid grid-cols-2 lg:grid-cols-4 gap-6 font-mono tabular-nums">
          <div>
            <div className="text-xs font-sans text-slate-500 dark:text-slate-400">Hired Bots</div>
            <div className="text-xl font-bold text-slate-900 dark:text-white mt-1">{bots.length}</div>
          </div>
          <div>
            <div className="text-xs font-sans text-slate-500 dark:text-slate-400">Active Workers</div>
            <div className="text-xl font-bold text-emerald-500 mt-1">{activeBotsCount}</div>
          </div>
          <div>
            <div className="text-xs font-sans text-slate-500 dark:text-slate-400">
              Total Coins Generated
            </div>
            <div className="text-xl font-bold text-[#8B5CF6] mt-1">
              +{formatCompactCoins(totalProfit.toString())}
            </div>
          </div>
          <div>
            <div className="text-xs font-sans text-slate-500 dark:text-slate-400">
              Available Balance
            </div>
            <div className="text-xl font-bold text-slate-900 dark:text-white mt-1 inline-flex items-center gap-1.5">
              <CoinIcon className="w-4 h-4" />
              {formatCompactCoins(currentUser.wallet.availableBalance)}
            </div>
          </div>
        </div>

        {/* Segmented Navigation Tabs */}
        <div className="mt-6 pt-5 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-[#0B0D12] rounded-xl border border-slate-200 dark:border-slate-800">
            {(
              [
                { id: 'marketplace', label: 'Hire Bots (120M)' },
                { id: 'my-bots', label: `My Bots (${bots.length})` },
                { id: 'logs', label: `Activity Log (${logs.length})` },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  tab === t.id
                    ? 'bg-[#8B5CF6] text-white'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <span className="text-xs text-slate-500 dark:text-slate-400">
            Automated cycles execute every 60 seconds
          </span>
        </div>
      </div>

      {/* Feedback Banner */}
      <AnimatePresence>
        {feedback && (
          <motion.div
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.18 }}
            className={`flex items-start gap-2.5 p-3.5 rounded-xl border text-sm ${
              feedback.type === 'ok'
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-500 dark:text-emerald-400'
                : 'bg-red-500/10 border-red-500/30 text-red-500 dark:text-red-400'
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

      {loading ? (
        <div className="grid md:grid-cols-2 gap-4">
          {[1, 2, 3, 4].map((n) => (
            <div
              key={n}
              className="h-56 rounded-2xl bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 animate-pulse"
            />
          ))}
        </div>
      ) : (
        <AnimatePresence mode="wait">
          <motion.div
            key={tab}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
          >
            {tab === 'marketplace' && (
              <div className="grid md:grid-cols-2 gap-5">
                {blueprints.map((bp) => {
                  const price = BigInt(bp.priceCoins);
                  const canAfford = availableCoins >= price;
                  const isHiring = busyKey === `buy:${bp.botType}`;
                  const ownedCount = bots.filter((b) => b.botType === bp.botType).length;

                  return (
                    <div
                      key={bp.botType}
                      className="bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl p-6 flex flex-col justify-between gap-5"
                    >
                      <div className="space-y-3">
                        <div className="flex items-start justify-between gap-3">
                          <div className="space-y-1">
                            <div className="text-xs text-slate-500 dark:text-slate-400">
                              {bp.roleLabel} · Runs every {bp.intervalSeconds}s
                              {ownedCount > 0 ? ` · ${ownedCount} hired` : ''}
                            </div>
                            <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                              {bp.name}
                            </h2>
                          </div>
                          <div
                            className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0"
                            style={{ backgroundColor: `${bp.accentColor}1a` }}
                          >
                            <BotBlueprintIcon botType={bp.botType} color={bp.accentColor} />
                          </div>
                        </div>

                        <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                          {bp.description}
                        </p>

                        <div className="pt-2 grid sm:grid-cols-2 gap-3">
                          <label className="block space-y-1">
                            <span className="text-xs text-slate-500 dark:text-slate-400">
                              Custom Bot Name (Optional)
                            </span>
                            <input
                              type="text"
                              maxLength={32}
                              value={hireNames[bp.botType] || ''}
                              onChange={(e) =>
                                setHireNames((prev) => ({ ...prev, [bp.botType]: e.target.value }))
                              }
                              placeholder={`${bp.name} #${bots.length + 1}`}
                              className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 text-xs focus:outline-none focus:border-[#8B5CF6]"
                            />
                          </label>

                          {bp.botType !== 'COIN_MINER' && (
                            <label className="block space-y-1">
                              <span className="text-xs text-slate-500 dark:text-slate-400">
                                Budget Per Action (50K–25M)
                              </span>
                              <input
                                type="number"
                                min={50000}
                                max={25000000}
                                step={50000}
                                value={hireBudgets[bp.botType] ?? bp.defaultBudgetCoins}
                                onChange={(e) =>
                                  setHireBudgets((prev) => ({
                                    ...prev,
                                    [bp.botType]: e.target.value,
                                  }))
                                }
                                className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 text-xs font-mono tabular-nums focus:outline-none focus:border-[#8B5CF6]"
                              />
                            </label>
                          )}
                        </div>
                      </div>

                      <div className="pt-4 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
                        <div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            One-Time Hire Cost
                          </div>
                          <div className="font-mono text-base font-bold text-slate-900 dark:text-white tabular-nums">
                            {formatCoins(bp.priceCoins)} coins
                          </div>
                        </div>

                        <button
                          type="button"
                          disabled={isHiring || !canAfford || !currentUser.emailVerified}
                          onClick={() => handleBuyBot(bp)}
                          className="px-4 py-2.5 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] disabled:opacity-45 disabled:cursor-not-allowed text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                        >
                          {isHiring
                            ? 'Hiring Bot...'
                            : !canAfford
                              ? 'Need 120M Coins'
                              : 'Hire Bot (120M)'}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {tab === 'my-bots' && (
              <div className="space-y-4">
                {bots.length === 0 ? (
                  <div className="bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl p-12 text-center space-y-3">
                    <Bot className="w-9 h-9 text-slate-400 mx-auto" />
                    <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                      No Personal Bots Hired Yet
                    </h2>
                    <p className="text-sm text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                      Hire a 120M coin Coin Miner, Crypto Trader, Poll Voter, or Polymarket Sniper
                      bot to automate earning and investing around the clock.
                    </p>
                    <button
                      type="button"
                      onClick={() => setTab('marketplace')}
                      className="px-5 py-2.5 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] text-white text-xs font-semibold cursor-pointer"
                    >
                      Browse Bots (120M)
                    </button>
                  </div>
                ) : (
                  <div className="grid md:grid-cols-2 gap-5">
                    {bots.map((bot) => {
                      const bp = blueprints.find((b) => b.botType === bot.botType);
                      const accent = bp?.accentColor || '#8B5CF6';

                      return (
                        <div
                          key={bot.id}
                          className="bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4"
                        >
                          <div className="flex items-start justify-between gap-3">
                            <div className="flex items-center gap-3 min-w-0">
                              <div
                                className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0"
                                style={{ backgroundColor: `${accent}1a` }}
                              >
                                <BotBlueprintIcon botType={bot.botType} color={accent} />
                              </div>
                              <div className="min-w-0">
                                <div className="text-xs text-slate-500 dark:text-slate-400">
                                  {bp?.roleLabel || bot.botType} ·{' '}
                                  <span
                                    className={
                                      bot.isActive
                                        ? 'text-emerald-500 font-semibold'
                                        : 'text-amber-500 font-semibold'
                                    }
                                  >
                                    {bot.isActive ? 'Active' : 'Paused'}
                                  </span>
                                </div>
                                <h3 className="font-display text-base font-bold text-slate-900 dark:text-white truncate">
                                  {bot.name}
                                </h3>
                              </div>
                            </div>

                            <div className="flex items-center gap-2 shrink-0">
                              <button
                                type="button"
                                disabled={busyKey === `toggle:${bot.id}`}
                                onClick={() => handleToggleActive(bot)}
                                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap"
                              >
                                {bot.isActive ? (
                                  <>
                                    <Pause className="w-3.5 h-3.5" />
                                    Pause
                                  </>
                                ) : (
                                  <>
                                    <Play className="w-3.5 h-3.5" />
                                    Resume
                                  </>
                                )}
                              </button>
                              <button
                                type="button"
                                disabled={!bot.isActive || busyKey === `run:${bot.id}`}
                                onClick={() => handleRunNow(bot)}
                                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#8B5CF6] hover:bg-[#7C3AED] disabled:opacity-45 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                              >
                                <Zap className="w-3.5 h-3.5" />
                                {busyKey === `run:${bot.id}` ? 'Running...' : 'Run Now'}
                              </button>
                            </div>
                          </div>

                          {/* Bot Stats */}
                          <div className="pt-3 border-t border-slate-200 dark:border-slate-800 grid grid-cols-3 gap-3 font-mono tabular-nums text-xs">
                            <div>
                              <div className="font-sans text-slate-500 dark:text-slate-400">
                                Cycles Run
                              </div>
                              <div className="text-sm font-bold text-slate-900 dark:text-white mt-0.5">
                                {bot.runsCount}
                              </div>
                            </div>
                            <div>
                              <div className="font-sans text-slate-500 dark:text-slate-400">
                                Coins Earned
                              </div>
                              <div className="text-sm font-bold text-emerald-500 mt-0.5">
                                +{formatCompactCoins(bot.totalProfitCoins)}
                              </div>
                            </div>
                            <div>
                              <div className="font-sans text-slate-500 dark:text-slate-400">
                                Last Run
                              </div>
                              <div className="text-xs font-medium text-slate-600 dark:text-slate-300 mt-0.5 truncate">
                                {bot.lastRunAt ? formatDateTime(bot.lastRunAt) : 'Pending'}
                              </div>
                            </div>
                          </div>

                          <div className="text-xs text-slate-600 dark:text-slate-300 pt-2 border-t border-slate-200 dark:border-slate-800">
                            <span className="text-slate-500 dark:text-slate-400">Last action: </span>
                            {bot.lastActionSummary || 'Waiting for first cycle.'}
                          </div>

                          {/* Settings Row */}
                          <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-end gap-2.5">
                            <label className="flex-1 min-w-[140px] space-y-1">
                              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                                Bot Name
                              </span>
                              <input
                                type="text"
                                maxLength={32}
                                value={editNames[bot.id] ?? bot.name}
                                onChange={(e) =>
                                  setEditNames((prev) => ({ ...prev, [bot.id]: e.target.value }))
                                }
                                className="w-full px-3 py-1.5 rounded-lg bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 text-xs"
                              />
                            </label>

                            {bot.botType !== 'COIN_MINER' && (
                              <label className="w-36 space-y-1">
                                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                                  Action Budget
                                </span>
                                <input
                                  type="number"
                                  min={50000}
                                  max={25000000}
                                  step={50000}
                                  value={editBudgets[bot.id] ?? bot.budgetPerAction}
                                  onChange={(e) =>
                                    setEditBudgets((prev) => ({
                                      ...prev,
                                      [bot.id]: e.target.value,
                                    }))
                                  }
                                  className="w-full px-3 py-1.5 rounded-lg bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 text-xs font-mono tabular-nums"
                                />
                              </label>
                            )}

                            <button
                              type="button"
                              disabled={busyKey === `save:${bot.id}`}
                              onClick={() => handleSaveBotSettings(bot)}
                              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold cursor-pointer whitespace-nowrap"
                            >
                              <Save className="w-3.5 h-3.5" />
                              Save
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {tab === 'logs' && (
              <div className="bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl p-6">
                <div className="flex items-center justify-between gap-2 mb-4">
                  <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
                    <Activity className="w-4 h-4 text-[#8B5CF6]" />
                    Recent Bot Activity
                  </h2>
                  <span className="text-xs text-slate-500 dark:text-slate-400">
                    Latest 40 automated actions
                  </span>
                </div>

                {logs.length === 0 ? (
                  <div className="py-10 text-center space-y-2">
                    <Activity className="w-8 h-8 text-slate-400 mx-auto" />
                    <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
                      No bot actions recorded yet
                    </p>
                    <p className="text-xs text-slate-500">
                      Hire a bot from the Marketplace to see live automated logs here.
                    </p>
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                          <th className="py-2.5 pr-4 font-medium">Bot</th>
                          <th className="py-2.5 px-4 font-medium">Action</th>
                          <th className="py-2.5 px-4 font-medium">Details</th>
                          <th className="py-2.5 px-4 font-medium text-right">Coin Gain</th>
                          <th className="py-2.5 pl-4 font-medium text-right">Time</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70">
                        {logs.map((l) => (
                          <tr
                            key={l.id}
                            className="hover:bg-slate-50 dark:hover:bg-slate-800/30 transition-colors"
                          >
                            <td className="py-3 pr-4 font-semibold text-slate-900 dark:text-white whitespace-nowrap">
                              {l.botName}
                            </td>
                            <td className="py-3 px-4 text-slate-500 dark:text-slate-400 whitespace-nowrap">
                              {l.actionType.replace(/_/g, ' ')}
                            </td>
                            <td className="py-3 px-4 text-slate-700 dark:text-slate-200">
                              {l.summary}
                            </td>
                            <td className="py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                              {BigInt(l.deltaCoins) > 0n ? (
                                <span className="text-emerald-500 font-semibold">
                                  +{formatCoins(l.deltaCoins)}
                                </span>
                              ) : (
                                <span className="text-slate-400">—</span>
                              )}
                            </td>
                            <td className="py-3 pl-4 text-right text-slate-500 dark:text-slate-400 whitespace-nowrap font-mono tabular-nums">
                              {formatDateTime(l.createdAt)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
          </motion.div>
        </AnimatePresence>
      )}
    </motion.div>
  );
}
