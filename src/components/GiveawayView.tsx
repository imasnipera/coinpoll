import { useCallback, useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Coins,
  Crown,
  Gift,
  Lock,
  RefreshCw,
  Sparkles,
  Trophy,
  Users,
} from 'lucide-react';
import { apiFetch, updateInMemoryUser } from '../lib/api';
import { formatCoins, formatCompactCoins, formatDateTime } from '../lib/format';
import type { AuthUser, GiveawayDetail } from '../types/coinpoll';
import { CoinIcon } from './BrandMark';

interface GiveawayViewProps {
  currentUser: AuthUser;
  onUserUpdated: (user: AuthUser) => void;
  onBackHome: () => void;
  onOpenOwnerAdmin?: () => void;
}

export function GiveawayView({
  currentUser,
  onUserUpdated,
  onBackHome,
  onOpenOwnerAdmin,
}: GiveawayViewProps) {
  const [data, setData] = useState<GiveawayDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [claiming, setClaiming] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const loadGiveaway = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{ giveaway: GiveawayDetail }>('/api/giveaway');
      setData(res.giveaway);
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message || 'Unable to load giveaway.' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadGiveaway();
  }, [loadGiveaway]);

  async function handleClaim() {
    setClaiming(true);
    setFeedback(null);
    try {
      const res = await apiFetch<{
        message: string;
        rewardCoins: string;
        user: AuthUser;
      }>('/api/giveaway/claim', {
        method: 'POST',
      });

      onUserUpdated(res.user);
      updateInMemoryUser(res.user);
      setFeedback({ type: 'ok', text: res.message });
      await loadGiveaway();
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message || 'Failed to claim giveaway.' });
    } finally {
      setClaiming(false);
    }
  }

  const isVerifiedOwner =
    currentUser.role === 'OWNER' && currentUser.emailVerified && !currentUser.mustChangePassword;

  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
      className="max-w-4xl mx-auto space-y-6"
    >
      {/* Header Banner */}
      <div className="bg-gradient-to-br from-[#8B5CF6]/20 via-white dark:via-[#151922] to-white dark:to-[#151922] border border-[#8B5CF6]/40 rounded-2xl p-6 sm:p-8 relative overflow-hidden">
        <div className="absolute right-4 top-4 opacity-15 dark:opacity-10 pointer-events-none">
          <Gift className="w-48 h-48 text-[#8B5CF6]" />
        </div>

        <div className="relative z-10 flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-2 max-w-xl">
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#8B5CF6]/15 text-[#A78BFA] text-xs font-semibold border border-[#8B5CF6]/30">
              <Sparkles className="w-3.5 h-3.5" />
              Official Owner Giveaway
            </div>
            <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white tracking-tight">
              {data?.title || 'Owner Mega Coin Giveaway'}
            </h1>
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              {data?.description || 'Claim your free coins set by the Owner right now!'}
            </p>
          </div>

          <div className="flex items-center gap-2.5">
            {isVerifiedOwner && onOpenOwnerAdmin && (
              <button
                type="button"
                onClick={onOpenOwnerAdmin}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-amber-400 text-xs font-semibold cursor-pointer whitespace-nowrap"
              >
                <Crown className="w-3.5 h-3.5" />
                Configure Giveaway (Owner)
              </button>
            )}
            <button
              type="button"
              onClick={onBackHome}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium text-slate-600 dark:text-slate-300 cursor-pointer whitespace-nowrap"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Home
            </button>
          </div>
        </div>

        {/* Giveaway Stats Strip */}
        <div className="mt-8 pt-6 border-t border-slate-200 dark:border-slate-800 grid grid-cols-2 sm:grid-cols-3 gap-6 font-mono tabular-nums">
          <div>
            <div className="text-xs font-sans text-slate-500 dark:text-slate-400">
              Giveaway Reward Set
            </div>
            <div className="text-2xl font-bold text-[#8B5CF6] mt-1">
              {loading ? '...' : formatCoins(data?.rewardCoins || '0')} Coins
            </div>
          </div>
          <div>
            <div className="text-xs font-sans text-slate-500 dark:text-slate-400">Total Claims</div>
            <div className="text-2xl font-bold text-slate-900 dark:text-white mt-1">
              {loading ? '...' : (data?.totalClaimsCount ?? 0).toLocaleString()} users
            </div>
          </div>
          <div className="col-span-2 sm:col-span-1">
            <div className="text-xs font-sans text-slate-500 dark:text-slate-400">
              Total Distributed
            </div>
            <div className="text-2xl font-bold text-emerald-500 mt-1">
              {loading ? '...' : formatCompactCoins(data?.totalCoinsDistributed || '0')}
            </div>
          </div>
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
            className={`flex items-start gap-2.5 p-4 rounded-xl border text-sm ${
              feedback.type === 'ok'
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-500 dark:text-emerald-400'
                : 'bg-red-500/10 border-red-500/30 text-red-500 dark:text-red-400'
            }`}
          >
            {feedback.type === 'ok' ? (
              <CheckCircle2 className="w-5 h-5 mt-0.5 shrink-0" />
            ) : (
              <AlertCircle className="w-5 h-5 mt-0.5 shrink-0" />
            )}
            <span>{feedback.text}</span>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Main Claim Card */}
      <div className="bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl p-6 sm:p-8 flex flex-col items-center text-center space-y-6">
        <div className="w-16 h-16 rounded-2xl bg-[#8B5CF6]/15 border border-[#8B5CF6]/40 flex items-center justify-center text-[#8B5CF6]">
          <Gift className="w-8 h-8" />
        </div>

        <div className="space-y-2 max-w-md">
          <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white">
            {data?.userClaimed ? 'Giveaway Already Claimed!' : 'Ready to Claim Your Coins?'}
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            {data?.userClaimed
              ? `You successfully claimed this giveaway on ${data.lastClaimedAt ? formatDateTime(data.lastClaimedAt) : 'your account'}.`
              : !currentUser.emailVerified
                ? 'Verify your email address first to claim giveaway coins.'
                : !data?.active
                  ? 'Giveaway is currently paused by the Owner.'
                  : `Click below to instantly deposit ${formatCoins(data?.rewardCoins || '0')} coins straight to your Coin Wallet.`}
          </p>
        </div>

        {loading ? (
          <div className="h-12 w-48 rounded-xl bg-slate-200 dark:bg-slate-800 animate-pulse" />
        ) : data?.userClaimed ? (
          <div className="px-6 py-3 rounded-xl bg-emerald-500/15 border border-emerald-500/40 text-emerald-500 text-sm font-semibold flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4" />
            Claimed Successfully
          </div>
        ) : !data?.active ? (
          <div className="px-6 py-3 rounded-xl bg-amber-500/15 border border-amber-500/40 text-amber-400 text-sm font-semibold flex items-center gap-2">
            <AlertCircle className="w-4 h-4" />
            Giveaway Paused
          </div>
        ) : !currentUser.emailVerified ? (
          <div className="px-6 py-3 rounded-xl bg-amber-500/15 border border-amber-500/40 text-amber-400 text-sm font-semibold flex items-center gap-2">
            <Lock className="w-4 h-4" />
            Email Verification Required
          </div>
        ) : (
          <motion.button
            whileHover={{ scale: 1.02 }}
            whileTap={{ scale: 0.98 }}
            type="button"
            disabled={claiming}
            onClick={handleClaim}
            className="px-8 py-3.5 rounded-2xl bg-gradient-to-r from-[#8B5CF6] to-[#3B82F6] hover:opacity-95 text-white font-display font-bold text-base shadow-lg shadow-[#8B5CF6]/25 disabled:opacity-50 cursor-pointer"
          >
            {claiming ? 'Claiming Coins...' : `Claim ${formatCoins(data?.rewardCoins || '0')} Coins Now!`}
          </motion.button>
        )}
      </div>
    </motion.div>
  );
}
