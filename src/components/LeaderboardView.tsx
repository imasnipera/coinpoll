import { useEffect, useState } from 'react';
import { Award, Trophy } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { formatCoins, formatCompactCoins } from '../lib/format';
import type { LeaderboardEntry } from '../types/coinpoll';
import { RoleAndVerifiedBadges, UserAvatar } from './BrandMark';

interface LeaderboardViewProps {
  onOpenProfile: (username: string) => void;
}

const TABS = [
  { id: 'global', label: 'Global' },
  { id: 'weekly', label: 'Weekly' },
  { id: 'monthly', label: 'Monthly' },
  { id: 'creators', label: 'Top Poll Creators' },
] as const;

export function LeaderboardView({ onOpenProfile }: LeaderboardViewProps) {
  const [tab, setTab] = useState<'global' | 'weekly' | 'monthly' | 'creators'>('global');
  const [entries, setEntries] = useState<LeaderboardEntry[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    setLoading(true);
    apiFetch<{ leaderboard: LeaderboardEntry[] }>(`/api/leaderboard?tab=${tab}`)
      .then((data) => {
        if (active) setEntries(data.leaderboard);
      })
      .catch((err) => console.error(err))
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [tab]);

  const topThree = entries.slice(0, 3);

  const podiumColors: Record<number, { border: string; badge: string; label: string }> = {
    1: {
      border: 'border-amber-400/60 bg-amber-500/5',
      badge: 'text-amber-400',
      label: '1st Place · Gold',
    },
    2: {
      border: 'border-slate-300/60 bg-slate-400/5',
      badge: 'text-slate-300',
      label: '2nd Place · Silver',
    },
    3: {
      border: 'border-orange-400/60 bg-orange-500/5',
      badge: 'text-orange-400',
      label: '3rd Place · Bronze',
    },
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white flex items-center gap-2.5">
            <Trophy className="w-6 h-6 text-[#8B5CF6]" />
            Leaderboard
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Live rankings across virtual coin balances, prediction accuracy, and poll creation.
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-[#151922] border border-slate-200 dark:border-slate-800">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                tab === t.id
                  ? 'bg-[#8B5CF6] text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* Top 3 Podium */}
      {!loading && topThree.length > 0 && (
        <div className="grid md:grid-cols-3 gap-4">
          {topThree.map((item) => {
            const style = podiumColors[item.rank] || podiumColors[3];
            return (
              <button
                key={item.user.id}
                type="button"
                onClick={() => onOpenProfile(item.user.username)}
                className={`text-left rounded-2xl border p-5 transition-colors hover:border-[#8B5CF6]/60 cursor-pointer ${style.border}`}
              >
                <div className={`text-xs font-semibold flex items-center gap-1.5 ${style.badge}`}>
                  <Award className="w-4 h-4" />
                  {style.label}
                </div>
                <div className="mt-4 flex items-center gap-3">
                  <UserAvatar
                    username={item.user.username}
                    avatarUrl={item.user.avatarUrl}
                    size="md"
                  />
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="font-display font-bold text-slate-900 dark:text-white truncate">
                        {item.user.username}
                      </span>
                      <RoleAndVerifiedBadges
                        role={item.user.role}
                        emailVerified={item.user.emailVerified}
                      />
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 font-mono tabular-nums">
                      Win rate: {item.winRate}% · {item.pollsCreated} polls
                    </div>
                  </div>
                </div>
                <div
                  className="mt-4 pt-3 border-t border-slate-200/60 dark:border-slate-800/80 font-mono text-sm font-bold text-slate-900 dark:text-white tabular-nums"
                  title={`${formatCoins(tab === 'weekly' || tab === 'monthly' ? item.periodScore : item.totalBalance)} coins`}
                >
                  {formatCompactCoins(tab === 'weekly' || tab === 'monthly' ? item.periodScore : item.totalBalance)}{' '}
                  <span className="text-xs font-sans font-normal text-slate-400">coins</span>
                </div>
              </button>
            );
          })}
        </div>
      )}

      {/* Full Rankings Table */}
      <div className="bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
        {loading ? (
          <div className="p-6 space-y-3 animate-pulse">
            {[1, 2, 3, 4, 5].map((i) => (
              <div key={i} className="h-11 bg-slate-200 dark:bg-slate-800 rounded" />
            ))}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                  <th className="py-3.5 px-6 font-medium">Rank</th>
                  <th className="py-3.5 px-4 font-medium">User</th>
                  <th className="py-3.5 px-4 font-medium text-right">
                    {tab === 'creators' ? 'Polls Created' : 'Coin Balance'}
                  </th>
                  <th className="py-3.5 px-6 font-medium text-right">Win Rate</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 text-sm">
                {entries.map((entry) => {
                  const rankColor =
                    entry.rank === 1
                      ? 'text-amber-400 font-bold'
                      : entry.rank === 2
                        ? 'text-slate-300 font-bold'
                        : entry.rank === 3
                          ? 'text-orange-400 font-bold'
                          : 'text-slate-500 dark:text-slate-400';

                  return (
                    <tr
                      key={entry.user.id}
                      onClick={() => onOpenProfile(entry.user.username)}
                      className="hover:bg-slate-50 dark:hover:bg-[#0B0D12]/50 cursor-pointer transition-colors"
                    >
                      <td className={`py-3.5 px-6 font-mono tabular-nums ${rankColor}`}>
                        #{entry.rank}
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="flex items-center gap-3">
                          <UserAvatar
                            username={entry.user.username}
                            avatarUrl={entry.user.avatarUrl}
                            size="sm"
                          />
                          <span className="font-medium text-slate-900 dark:text-white">
                            {entry.user.username}
                          </span>
                          <RoleAndVerifiedBadges
                            role={entry.user.role}
                            emailVerified={entry.user.emailVerified}
                          />
                        </div>
                      </td>
                      <td
                        className="py-3.5 px-4 text-right font-mono font-semibold text-slate-900 dark:text-white tabular-nums"
                        title={
                          tab === 'creators'
                            ? undefined
                            : `${formatCoins(tab === 'weekly' || tab === 'monthly' ? entry.periodScore : entry.totalBalance)} coins`
                        }
                      >
                        {tab === 'creators'
                          ? `${entry.pollsCreated} (${entry.pollEngagement} votes)`
                          : formatCompactCoins(
                              tab === 'weekly' || tab === 'monthly'
                                ? entry.periodScore
                                : entry.totalBalance,
                            )}
                      </td>
                      <td className="py-3.5 px-6 text-right font-mono tabular-nums text-emerald-500 font-semibold">
                        {entry.winRate}%
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
