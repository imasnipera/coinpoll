import { motion } from 'motion/react';
import { Bookmark, Flag, MessageSquare, Share2, CheckCircle2 } from 'lucide-react';
import { formatCompactCoins, formatShortDate, formatTimeRemaining } from '../lib/format';
import type { PollItem } from '../types/coinpoll';
import { CoinIcon, RoleAndVerifiedBadges, UserAvatar } from './BrandMark';

interface PollCardProps {
  poll: PollItem;
  onOpenPoll: (pollId: number) => void;
  onOpenProfile: (username: string) => void;
  onToggleSave: (pollId: number) => void;
  onShare: (poll: PollItem) => void;
  onReport: (pollId: number) => void;
}

export function PollCard({
  poll,
  onOpenPoll,
  onOpenProfile,
  onToggleSave,
  onShare,
  onReport,
}: PollCardProps) {
  const isClosed = poll.status === 'CLOSED';
  const sortedOptions = [...poll.options];

  return (
    <motion.article
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      whileHover={{ y: -3 }}
      transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
      className="bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden flex flex-col justify-between hover:border-slate-300 dark:hover:border-slate-700 transition-colors"
    >
      <div>
        {poll.imageUrl && (
          <button
            type="button"
            onClick={() => onOpenPoll(poll.id)}
            className="w-full aspect-video overflow-hidden bg-slate-900 block cursor-pointer"
          >
            <img
              src={poll.imageUrl}
              alt={poll.question}
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover hover:scale-[1.02] transition-transform duration-200"
            />
          </button>
        )}

        <div className="p-5">
          {/* Clean unboxed metadata row */}
          <div className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
            <div className="flex items-center gap-1.5 truncate">
              <span className="font-medium text-[#8B5CF6]">{poll.category}</span>
              <span aria-hidden="true">·</span>
              <span className={isClosed ? 'text-slate-400' : 'text-emerald-500 font-medium'}>
                {isClosed ? 'Closed' : formatTimeRemaining(poll.closesAt)}
              </span>
              <span aria-hidden="true">·</span>
              <span>{formatShortDate(poll.createdAt)}</span>
            </div>
            <span className="font-mono tabular-nums text-slate-600 dark:text-slate-300 inline-flex items-center gap-1 shrink-0">
              <CoinIcon className="w-3.5 h-3.5" />
              {formatCompactCoins(poll.totalPool)}
            </span>
          </div>

          {/* Question */}
          <button
            type="button"
            onClick={() => onOpenPoll(poll.id)}
            className="mt-2.5 text-left block w-full cursor-pointer group"
          >
            <h3 className="font-display text-base sm:text-lg font-semibold text-slate-900 dark:text-white group-hover:text-[#8B5CF6] transition-colors leading-snug">
              {poll.question}
            </h3>
          </button>

          {/* Answer Option Bars */}
          <div className="mt-4 space-y-2">
            {sortedOptions.slice(0, 3).map((opt) => {
              const isWinner = isClosed && poll.winningOptionId === opt.id;
              const isUserPick = poll.userVote?.optionId === opt.id;
              const barColor = isWinner
                ? 'bg-emerald-500/20'
                : isUserPick
                  ? 'bg-[#8B5CF6]/20'
                  : 'bg-[#3B82F6]/15';

              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onOpenPoll(poll.id)}
                  className="w-full relative rounded-xl border border-slate-200 dark:border-slate-800/90 overflow-hidden px-3.5 py-2.5 text-left hover:border-[#8B5CF6]/50 transition-colors cursor-pointer"
                >
                  <motion.div
                    initial={{ width: 0 }}
                    animate={{ width: `${Math.min(100, Math.max(0, opt.percentage))}%` }}
                    transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
                    className={`absolute inset-y-0 left-0 ${barColor}`}
                  />
                  <div className="relative flex items-center justify-between gap-3 text-sm">
                    <span className="font-medium text-slate-800 dark:text-slate-100 truncate flex items-center gap-1.5">
                      {isWinner && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />}
                      {opt.label}
                    </span>
                    <span className="font-mono text-xs font-semibold tabular-nums text-slate-700 dark:text-slate-200 shrink-0">
                      {opt.percentage.toFixed(0)}%
                    </span>
                  </div>
                </button>
              );
            })}
            {sortedOptions.length > 3 && (
              <div className="text-xs text-slate-500 dark:text-slate-400 pl-1">
                +{sortedOptions.length - 3} more options
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Card Footer */}
      <div className="px-5 py-3.5 border-t border-slate-100 dark:border-slate-800/80 flex items-center justify-between gap-2">
        {poll.creator ? (
          <button
            type="button"
            onClick={() => onOpenProfile(poll.creator!.username)}
            className="inline-flex items-center gap-2 min-w-0 hover:opacity-85 transition-opacity cursor-pointer"
          >
            <UserAvatar
              username={poll.creator.username}
              avatarUrl={poll.creator.avatarUrl}
              frameKey={poll.creator.equippedFrame}
              size="xs"
            />
            <span className="text-xs font-medium text-slate-700 dark:text-slate-300 truncate">
              {poll.creator.username}
            </span>
            <RoleAndVerifiedBadges
              role={poll.creator.role}
              emailVerified={poll.creator.emailVerified}
            />
          </button>
        ) : (
          <span className="text-xs text-slate-500">Community</span>
        )}

        <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 shrink-0">
          <span className="font-mono tabular-nums">{poll.totalVotes} votes</span>
          <button
            type="button"
            onClick={() => onOpenPoll(poll.id)}
            className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1 cursor-pointer"
            title="Comments"
          >
            <MessageSquare className="w-3.5 h-3.5" />
            <span className="font-mono tabular-nums">{poll.commentCount}</span>
          </button>
          <button
            type="button"
            onClick={() => onToggleSave(poll.id)}
            className={`p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer ${
              poll.isSaved ? 'text-[#8B5CF6]' : ''
            }`}
            title={poll.isSaved ? 'Remove bookmark' : 'Save poll'}
          >
            <Bookmark className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onShare(poll)}
            className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            title="Share poll"
          >
            <Share2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onReport(poll.id)}
            className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-red-500 cursor-pointer"
            title="Report poll"
          >
            <Flag className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </motion.article>
  );
}
