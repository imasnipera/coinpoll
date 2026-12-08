import { useEffect, useState, type FormEvent } from 'react';
import { motion } from 'motion/react';
import {
  AlertCircle,
  Bookmark,
  CheckCircle2,
  Clock,
  Flag,
  Heart,
  Lock,
  MessageSquare,
  Reply,
  Share2,
  Trash2,
  X,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { formatCoins, formatDateTime, formatTimeRemaining } from '../lib/format';
import type { AuthUser, PollComment, PollItem, WalletSummary } from '../types/coinpoll';
import { CoinIcon, RoleAndVerifiedBadges, UserAvatar } from './BrandMark';

interface PollDetailModalProps {
  pollId: number;
  currentUser: AuthUser;
  onClose: () => void;
  onWalletUpdate: (wallet: WalletSummary) => void;
  onPollUpdated: (poll: PollItem) => void;
  onOpenProfile: (username: string) => void;
  onShare: (poll: PollItem) => void;
  onReport: (targetType: 'POLL' | 'COMMENT', targetId: number) => void;
}

const STAKE_PRESETS = ['1000', '5000', '25000', '100000', '250000', '500000', '1000000'];

export function PollDetailModal({
  pollId,
  currentUser,
  onClose,
  onWalletUpdate,
  onPollUpdated,
  onOpenProfile,
  onShare,
  onReport,
}: PollDetailModalProps) {
  const [poll, setPoll] = useState<PollItem | null>(null);
  const [comments, setComments] = useState<PollComment[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Voting state
  const [selectedOptionId, setSelectedOptionId] = useState<number | null>(null);
  const [stakeMode, setStakeMode] = useState<string>('25000');
  const [customStake, setCustomStake] = useState<string>('');
  const [confirmingVote, setConfirmingVote] = useState(false);
  const [submittingVote, setSubmittingVote] = useState(false);

  // Close poll confirmation
  const [confirmingClose, setConfirmingClose] = useState(false);
  const [closingPoll, setClosingPoll] = useState(false);

  // Comments
  const [commentText, setCommentText] = useState('');
  const [replyToId, setReplyToId] = useState<number | null>(null);
  const [postingComment, setPostingComment] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    apiFetch<{ poll: PollItem; comments: PollComment[] }>(`/api/polls/${pollId}`)
      .then((data) => {
        if (!active) return;
        setPoll(data.poll);
        setComments(data.comments);
        if (data.poll.options.length > 0 && !data.poll.userVote) {
          setSelectedOptionId(data.poll.options[0].id);
        }
      })
      .catch((err) => {
        if (!active) return;
        setError(err.message || 'Unable to load poll.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [pollId]);

  const effectiveStakeStr = stakeMode === 'CUSTOM' ? customStake.replace(/,/g, '').trim() : stakeMode;
  let stakeBig = 0n;
  try {
    if (/^\d+$/.test(effectiveStakeStr)) {
      stakeBig = BigInt(effectiveStakeStr);
    }
  } catch {
    stakeBig = 0n;
  }

  const availBig = BigInt(currentUser.wallet.availableBalance || '0');
  const lockedBig = BigInt(currentUser.wallet.lockedBalance || '0');
  const stakeValid = stakeBig >= 1n && stakeBig <= availBig;

  const canClosePoll =
    poll &&
    poll.status === 'OPEN' &&
    (poll.creator?.id === currentUser.id ||
      (currentUser.role === 'OWNER' && !currentUser.mustChangePassword));

  async function handleConfirmVote() {
    if (!poll || !selectedOptionId || !stakeValid) return;
    setError(null);
    setSubmittingVote(true);
    try {
      const data = await apiFetch<{ poll: PollItem; wallet: WalletSummary; message: string }>(
        `/api/polls/${poll.id}/vote`,
        {
          method: 'POST',
          body: JSON.stringify({
            optionId: selectedOptionId,
            stakeAmount: stakeBig.toString(),
          }),
        },
      );
      setPoll(data.poll);
      onPollUpdated(data.poll);
      onWalletUpdate(data.wallet);
      setConfirmingVote(false);
    } catch (err: any) {
      setError(err.message || 'Vote submission failed.');
      setConfirmingVote(false);
    } finally {
      setSubmittingVote(false);
    }
  }

  async function handleClosePoll() {
    if (!poll) return;
    setError(null);
    setClosingPoll(true);
    try {
      const data = await apiFetch<{ poll: PollItem; wallet: WalletSummary | null }>(
        `/api/polls/${poll.id}/close`,
        { method: 'POST' },
      );
      setPoll(data.poll);
      onPollUpdated(data.poll);
      if (data.wallet) onWalletUpdate(data.wallet);
      setConfirmingClose(false);
    } catch (err: any) {
      setError(err.message || 'Unable to close poll.');
    } finally {
      setClosingPoll(false);
    }
  }

  async function handleToggleSave() {
    if (!poll) return;
    try {
      const res = await apiFetch<{ saved: boolean }>(`/api/polls/${poll.id}/save`, {
        method: 'POST',
      });
      const updated = { ...poll, isSaved: res.saved };
      setPoll(updated);
      onPollUpdated(updated);
    } catch (err: any) {
      setError(err.message);
    }
  }

  async function handlePostComment(e: FormEvent) {
    e.preventDefault();
    if (!poll || !commentText.trim()) return;
    setPostingComment(true);
    setError(null);
    try {
      const data = await apiFetch<{ comment: PollComment }>(`/api/polls/${poll.id}/comments`, {
        method: 'POST',
        body: JSON.stringify({
          content: commentText.trim(),
          parentId: replyToId,
        }),
      });
      setComments((prev) => [data.comment, ...prev]);
      setCommentText('');
      setReplyToId(null);
      const updated = { ...poll, commentCount: poll.commentCount + 1 };
      setPoll(updated);
      onPollUpdated(updated);
    } catch (err: any) {
      setError(err.message || 'Unable to post comment.');
    } finally {
      setPostingComment(false);
    }
  }

  async function handleLikeComment(commentId: number) {
    try {
      const data = await apiFetch<{ liked: boolean; likeCount: number }>(
        `/api/comments/${commentId}/like`,
        { method: 'POST' },
      );
      setComments((prev) =>
        prev.map((c) =>
          c.id === commentId ? { ...c, isLiked: data.liked, likeCount: data.likeCount } : c,
        ),
      );
    } catch (err: any) {
      setError(err.message);
    }
  }

  async function handleDeleteComment(commentId: number) {
    try {
      await apiFetch(`/api/comments/${commentId}`, { method: 'DELETE' });
      setComments((prev) => prev.filter((c) => c.id !== commentId));
    } catch (err: any) {
      setError(err.message);
    }
  }

  const selectedOption = poll?.options.find((o) => o.id === selectedOptionId);
  const topLevelComments = comments.filter((c) => !c.parentId);
  const repliesMap = new Map<number, PollComment[]>();
  for (const c of comments) {
    if (c.parentId) {
      const arr = repliesMap.get(c.parentId) ?? [];
      arr.push(c);
      repliesMap.set(c.parentId, arr);
    }
  }

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.16 }}
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto"
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.96, y: 12 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
        className="w-full max-w-3xl bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden my-auto max-h-[92vh] flex flex-col"
      >
        {/* Modal Header */}
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4 shrink-0">
          <div className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-2">
            {poll && (
              <>
                <span className="font-semibold text-[#8B5CF6]">{poll.category}</span>
                <span aria-hidden="true">·</span>
                <span className="inline-flex items-center gap-1">
                  <Clock className="w-3.5 h-3.5" />
                  {poll.status === 'CLOSED' ? 'Closed' : formatTimeRemaining(poll.closesAt)}
                </span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">{poll.totalVotes} votes</span>
              </>
            )}
          </div>
          <div className="flex items-center gap-2">
            {poll && (
              <>
                <button
                  type="button"
                  onClick={handleToggleSave}
                  className={`p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer ${
                    poll.isSaved ? 'text-[#8B5CF6]' : 'text-slate-400'
                  }`}
                  title="Save poll"
                >
                  <Bookmark className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => onShare(poll)}
                  className="p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 cursor-pointer"
                  title="Share poll"
                >
                  <Share2 className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => onReport('POLL', poll.id)}
                  className="p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 hover:text-red-500 cursor-pointer"
                  title="Report poll"
                >
                  <Flag className="w-4 h-4" />
                </button>
              </>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 cursor-pointer"
              aria-label="Close modal"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Modal Body */}
        <div className="p-6 overflow-y-auto space-y-6">
          {loading && (
            <div className="space-y-4 animate-pulse">
              <div className="h-7 bg-slate-200 dark:bg-slate-800 rounded w-3/4" />
              <div className="h-4 bg-slate-200 dark:bg-slate-800 rounded w-1/2" />
              <div className="h-32 bg-slate-200 dark:bg-slate-800 rounded-xl" />
            </div>
          )}

          {error && (
            <div className="flex items-start gap-2.5 p-3.5 rounded-xl bg-red-500/10 border border-red-500/30 text-red-500 text-sm">
              <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {poll && !loading && (
            <>
              {poll.imageUrl && (
                <div className="rounded-xl overflow-hidden aspect-video bg-slate-900">
                  <img
                    src={poll.imageUrl}
                    alt={poll.question}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                </div>
              )}

              <div>
                <h2 className="font-display text-xl sm:text-2xl font-bold text-slate-900 dark:text-white leading-snug">
                  {poll.question}
                </h2>
                {poll.description && (
                  <p className="mt-2 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                    {poll.description}
                  </p>
                )}

                <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-500 dark:text-slate-400">
                  {poll.creator && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenProfile(poll.creator!.username);
                      }}
                      className="inline-flex items-center gap-2 hover:opacity-85 cursor-pointer"
                    >
                      <UserAvatar
                        username={poll.creator.username}
                        avatarUrl={poll.creator.avatarUrl}
                        size="sm"
                      />
                      <span className="font-medium text-slate-700 dark:text-slate-200">
                        {poll.creator.username}
                      </span>
                      <RoleAndVerifiedBadges
                        role={poll.creator.role}
                        emailVerified={poll.creator.emailVerified}
                      />
                    </button>
                  )}

                  <div className="flex items-center gap-3 font-mono tabular-nums">
                    <span className="inline-flex items-center gap-1.5 text-slate-700 dark:text-slate-200 font-semibold">
                      <CoinIcon className="w-4 h-4" />
                      Pool: {formatCoins(poll.totalPool)} coins
                    </span>
                    <span>Closes {formatDateTime(poll.closesAt)}</span>
                  </div>
                </div>
              </div>

              {/* Answer Options */}
              <div className="space-y-2.5">
                {poll.options.map((opt) => {
                  const isSelected = selectedOptionId === opt.id;
                  const isUserVote = poll.userVote?.optionId === opt.id;
                  const isWinner = poll.status === 'CLOSED' && poll.winningOptionId === opt.id;
                  const canSelect = poll.status === 'OPEN' && !poll.userVote && !confirmingVote;

                  return (
                    <button
                      key={opt.id}
                      type="button"
                      disabled={!canSelect}
                      onClick={() => setSelectedOptionId(opt.id)}
                      className={`w-full relative rounded-xl border p-4 text-left transition-colors ${
                        isWinner
                          ? 'border-emerald-500/60 bg-emerald-500/5'
                          : isSelected || isUserVote
                            ? 'border-[#8B5CF6] bg-[#8B5CF6]/5'
                            : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                      } ${canSelect ? 'cursor-pointer' : 'cursor-default'}`}
                    >
                      <div
                        className={`absolute inset-y-0 left-0 rounded-l-xl transition-all duration-300 ${
                          isWinner
                            ? 'bg-emerald-500/15'
                            : isUserVote || isSelected
                              ? 'bg-[#8B5CF6]/15'
                              : 'bg-[#3B82F6]/10'
                        }`}
                        style={{ width: `${Math.min(100, Math.max(0, opt.percentage))}%` }}
                      />
                      <div className="relative flex items-center justify-between gap-4">
                        <div className="flex items-center gap-2.5 min-w-0">
                          {isWinner && (
                            <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
                          )}
                          <span className="font-medium text-sm sm:text-base text-slate-900 dark:text-white truncate">
                            {opt.label}
                          </span>
                          {isUserVote && (
                            <span className="text-[11px] font-semibold text-[#8B5CF6]">
                              · Your pick
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-3 shrink-0 font-mono tabular-nums">
                          <span className="text-xs text-slate-500 dark:text-slate-400">
                            {formatCoins(opt.totalStaked)} coins
                          </span>
                          <span className="text-sm font-bold text-slate-900 dark:text-white w-12 text-right">
                            {opt.percentage.toFixed(1)}%
                          </span>
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* Existing Vote Summary or Voting Controls */}
              {poll.userVote ? (
                <div className="p-4 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-4">
                  <div className="text-sm">
                    <span className="text-slate-500 dark:text-slate-400">Your stake: </span>
                    <span className="font-mono font-bold text-slate-900 dark:text-white tabular-nums">
                      {formatCoins(poll.userVote.stakeAmount)} coins
                    </span>
                  </div>
                  <div className="text-sm font-semibold">
                    {poll.userVote.outcome === 'PENDING' && (
                      <span className="text-[#3B82F6]">
                        Locked until poll closes
                      </span>
                    )}
                    {poll.userVote.outcome === 'WON' && (
                      <span className="text-emerald-500 font-mono tabular-nums">
                        Won +{formatCoins(poll.userVote.payoutAmount)} coins payout!
                      </span>
                    )}
                    {poll.userVote.outcome === 'LOST' && (
                      <span className="text-red-500">
                        Prediction lost
                      </span>
                    )}
                    {poll.userVote.outcome === 'REFUNDED' && (
                      <span className="text-slate-400 font-mono tabular-nums">
                        Stake refunded ({formatCoins(poll.userVote.payoutAmount)} coins)
                      </span>
                    )}
                  </div>
                </div>
              ) : poll.status === 'OPEN' ? (
                !currentUser.emailVerified ? (
                  <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-400 text-sm flex items-center gap-2.5">
                    <Lock className="w-4 h-4 shrink-0" />
                    <span>Verify your email address to vote and stake coins on polls.</span>
                  </div>
                ) : !confirmingVote ? (
                  <div className="p-5 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 space-y-4">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-slate-900 dark:text-white">
                        Select coin stake
                      </span>
                      <span className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                        Available: {formatCoins(currentUser.wallet.availableBalance)} coins
                      </span>
                    </div>

                    <div className="flex flex-wrap gap-2">
                      {STAKE_PRESETS.map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => setStakeMode(preset)}
                          className={`px-3 py-1.5 rounded-lg text-xs font-mono font-semibold tabular-nums transition-colors cursor-pointer ${
                            stakeMode === preset
                              ? 'bg-[#8B5CF6] text-white'
                              : 'bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:border-[#8B5CF6]/60'
                          }`}
                        >
                          {formatCoins(preset)}
                        </button>
                      ))}
                      <button
                        type="button"
                        onClick={() => setStakeMode('CUSTOM')}
                        className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                          stakeMode === 'CUSTOM'
                            ? 'bg-[#8B5CF6] text-white'
                            : 'bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:border-[#8B5CF6]/60'
                        }`}
                      >
                        Custom amount
                      </button>
                    </div>

                    {stakeMode === 'CUSTOM' && (
                      <div>
                        <input
                          type="text"
                          inputMode="numeric"
                          value={customStake}
                          onChange={(e) => setCustomStake(e.target.value)}
                          placeholder="Enter custom coin stake (min 1)"
                          className="w-full px-3.5 py-2.5 rounded-xl bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 text-sm font-mono tabular-nums focus:outline-none focus:border-[#8B5CF6]"
                        />
                      </div>
                    )}

                    <div className="flex items-center justify-between gap-4 pt-1">
                      <span className="text-xs text-slate-500 dark:text-slate-400">
                        Votes are final once submitted and coins lock until poll closes.
                      </span>
                      <button
                        type="button"
                        disabled={!selectedOptionId || !stakeValid}
                        onClick={() => setConfirmingVote(true)}
                        className="px-5 py-2.5 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] text-white text-sm font-semibold disabled:opacity-40 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        Review Vote
                      </button>
                    </div>
                  </div>
                ) : (
                  /* Vote Confirmation Screen */
                  <div className="p-5 rounded-xl bg-[#8B5CF6]/10 border border-[#8B5CF6]/40 space-y-4">
                    <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
                      Confirm your coin vote
                    </h3>
                    <div className="grid sm:grid-cols-2 gap-3 text-sm font-mono tabular-nums">
                      <div className="p-3 rounded-lg bg-white/80 dark:bg-[#0B0D12]/80">
                        <div className="text-xs font-sans text-slate-500">Available balance</div>
                        <div className="font-semibold text-slate-900 dark:text-white mt-0.5">
                          {formatCoins(availBig)} coins
                        </div>
                      </div>
                      <div className="p-3 rounded-lg bg-white/80 dark:bg-[#0B0D12]/80">
                        <div className="text-xs font-sans text-slate-500">Selected answer</div>
                        <div className="font-sans font-semibold text-[#8B5CF6] mt-0.5 truncate">
                          {selectedOption?.label}
                        </div>
                      </div>
                      <div className="p-3 rounded-lg bg-white/80 dark:bg-[#0B0D12]/80">
                        <div className="text-xs font-sans text-slate-500">Selected stake</div>
                        <div className="font-semibold text-slate-900 dark:text-white mt-0.5">
                          {formatCoins(stakeBig)} coins
                        </div>
                      </div>
                      <div className="p-3 rounded-lg bg-white/80 dark:bg-[#0B0D12]/80">
                        <div className="text-xs font-sans text-slate-500">After voting</div>
                        <div className="text-xs text-slate-700 dark:text-slate-200 mt-0.5">
                          Available: {formatCoins(availBig - stakeBig)} · Locked:{' '}
                          {formatCoins(lockedBig + stakeBig)}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center justify-end gap-3">
                      <button
                        type="button"
                        onClick={() => setConfirmingVote(false)}
                        className="px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-sm font-medium cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={submittingVote}
                        onClick={handleConfirmVote}
                        className="px-5 py-2 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] text-white text-sm font-semibold cursor-pointer"
                      >
                        {submittingVote ? 'Submitting...' : 'Confirm & Stake Coins'}
                      </button>
                    </div>
                  </div>
                )
              ) : null}

              {/* Creator / Owner Close Poll Action */}
              {canClosePoll && (
                <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
                  <span className="text-xs text-slate-500 dark:text-slate-400">
                    Need to settle outcomes immediately?
                  </span>
                  {!confirmingClose ? (
                    <button
                      type="button"
                      onClick={() => setConfirmingClose(true)}
                      className="px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 hover:border-emerald-500/60 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
                    >
                      Close Poll & Distribute Rewards
                    </button>
                  ) : (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setConfirmingClose(false)}
                        className="px-3 py-1.5 rounded-lg text-xs border border-slate-300 dark:border-slate-700 cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={closingPoll}
                        onClick={handleClosePoll}
                        className="px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer"
                      >
                        {closingPoll ? 'Settling...' : 'Confirm Close & Payout'}
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Comments Section */}
              <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-4">
                <div className="flex items-center gap-2">
                  <MessageSquare className="w-4 h-4 text-[#8B5CF6]" />
                  <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                    Comments ({comments.length})
                  </h3>
                </div>

                {currentUser.emailVerified ? (
                  <form onSubmit={handlePostComment} className="space-y-2">
                    {replyToId && (
                      <div className="flex items-center justify-between text-xs text-[#8B5CF6]">
                        <span>Replying to comment #{replyToId}</span>
                        <button
                          type="button"
                          onClick={() => setReplyToId(null)}
                          className="underline cursor-pointer"
                        >
                          Cancel reply
                        </button>
                      </div>
                    )}
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={commentText}
                        onChange={(e) => setCommentText(e.target.value)}
                        placeholder={
                          replyToId ? 'Write your reply...' : 'Share your reasoning with the community...'
                        }
                        maxLength={600}
                        className="flex-1 px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 text-sm focus:outline-none focus:border-[#8B5CF6]"
                      />
                      <button
                        type="submit"
                        disabled={postingComment || !commentText.trim()}
                        className="px-4 py-2.5 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] text-white text-sm font-semibold disabled:opacity-40 cursor-pointer shrink-0"
                      >
                        {postingComment ? 'Posting...' : 'Post'}
                      </button>
                    </div>
                  </form>
                ) : (
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Verify your email to post comments and replies.
                  </p>
                )}

                {topLevelComments.length === 0 ? (
                  <p className="text-sm text-slate-500 dark:text-slate-400 py-4 text-center">
                    No comments yet. Start the discussion!
                  </p>
                ) : (
                  <div className="space-y-3">
                    {topLevelComments.map((c) => {
                      const replies = repliesMap.get(c.id) ?? [];
                      return (
                        <div key={c.id} className="space-y-2">
                          <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800/80">
                            <div className="flex items-center justify-between gap-2">
                              {c.author && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    onClose();
                                    onOpenProfile(c.author!.username);
                                  }}
                                  className="inline-flex items-center gap-2 hover:opacity-85 cursor-pointer"
                                >
                                  <UserAvatar
                                    username={c.author.username}
                                    avatarUrl={c.author.avatarUrl}
                                    size="xs"
                                  />
                                  <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                                    {c.author.username}
                                  </span>
                                  <RoleAndVerifiedBadges
                                    role={c.author.role}
                                    emailVerified={c.author.emailVerified}
                                  />
                                </button>
                              )}
                              <span className="text-[11px] text-slate-400">
                                {formatDateTime(c.createdAt)}
                              </span>
                            </div>
                            <p className="mt-2 text-sm text-slate-700 dark:text-slate-300">
                              {c.content}
                            </p>
                            <div className="mt-2.5 flex items-center gap-4 text-xs text-slate-500">
                              <button
                                type="button"
                                onClick={() => handleLikeComment(c.id)}
                                className={`inline-flex items-center gap-1 hover:text-[#8B5CF6] cursor-pointer ${
                                  c.isLiked ? 'text-red-500 font-semibold' : ''
                                }`}
                              >
                                <Heart className="w-3.5 h-3.5" />
                                <span className="font-mono tabular-nums">{c.likeCount}</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => setReplyToId(c.id)}
                                className="inline-flex items-center gap-1 hover:text-slate-200 cursor-pointer"
                              >
                                <Reply className="w-3.5 h-3.5" />
                                Reply
                              </button>
                              <button
                                type="button"
                                onClick={() => onReport('COMMENT', c.id)}
                                className="inline-flex items-center gap-1 hover:text-red-500 cursor-pointer"
                              >
                                <Flag className="w-3.5 h-3.5" />
                                Report
                              </button>
                              {(c.author?.id === currentUser.id ||
                                currentUser.role === 'OWNER') && (
                                <button
                                  type="button"
                                  onClick={() => handleDeleteComment(c.id)}
                                  className="inline-flex items-center gap-1 hover:text-red-500 cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                  Delete
                                </button>
                              )}
                            </div>
                          </div>

                          {replies.length > 0 && (
                            <div className="pl-6 space-y-2">
                              {replies.map((r) => (
                                <div
                                  key={r.id}
                                  className="p-3 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800/70"
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    {r.author && (
                                      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200">
                                        {r.author.username}
                                        <RoleAndVerifiedBadges
                                          role={r.author.role}
                                          emailVerified={r.author.emailVerified}
                                        />
                                      </span>
                                    )}
                                    <span className="text-[11px] text-slate-400">
                                      {formatDateTime(r.createdAt)}
                                    </span>
                                  </div>
                                  <p className="mt-1.5 text-sm text-slate-700 dark:text-slate-300">
                                    {r.content}
                                  </p>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </motion.div>
    </motion.div>
  );
}
