import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Check,
  CheckCircle2,
  Clock,
  ExternalLink,
  Flame,
  Search,
  Send,
  UserCheck,
  UserMinus,
  UserPlus,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { formatShortDate } from '../lib/format';
import type {
  AuthUser,
  FollowsListResponse,
  FriendRequestItem,
  FriendsDataResponse,
  FriendSummary,
  SearchedUserItem,
} from '../types/coinpoll';
import { RoleAndVerifiedBadges, UserAvatar } from './BrandMark';

interface FriendsViewProps {
  currentUser: AuthUser;
  initialTab?: 'friends' | 'requests' | 'find' | 'following' | 'followers';
  onOpenProfile: (username: string) => void;
  onOpenSendCoins?: (username: string) => void;
  onFriendsUpdated?: () => void;
}

export function FriendsView({
  currentUser,
  initialTab = 'friends',
  onOpenProfile,
  onOpenSendCoins,
  onFriendsUpdated,
}: FriendsViewProps) {
  const [activeTab, setActiveTab] = useState<'friends' | 'requests' | 'find' | 'following' | 'followers'>(
    initialTab,
  );

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);
  const [data, setData] = useState<FriendsDataResponse>({
    friends: [],
    incomingRequests: [],
    outgoingRequests: [],
  });
  const [followsData, setFollowsData] = useState<FollowsListResponse>({
    following: [],
    followers: [],
  });
  const [loading, setLoading] = useState(true);
  const [friendsFilter, setFriendsFilter] = useState('');

  // Find friends state
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<SearchedUserItem[]>([]);
  const [searching, setSearching] = useState(false);

  // Action states
  const [actionLoadingId, setActionLoadingId] = useState<number | string | null>(null);
  const [confirmRemoveId, setConfirmRemoveId] = useState<number | null>(null);
  const [toastMessage, setToastMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  function showToast(text: string, type: 'ok' | 'err' = 'ok') {
    setToastMessage({ type, text });
    setTimeout(() => {
      setToastMessage((cur) => (cur?.text === text ? null : cur));
    }, 4000);
  }

  async function loadFriends() {
    setLoading(true);
    try {
      const [res, followsRes] = await Promise.all([
        apiFetch<FriendsDataResponse>('/api/friends'),
        apiFetch<FollowsListResponse>('/api/follows'),
      ]);
      setData(res);
      setFollowsData(followsRes);
      if (onFriendsUpdated) onFriendsUpdated();
    } catch (err: any) {
      showToast(err.message || 'Unable to load friends.', 'err');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadFriends();
  }, []);

  // Debounced search for finding new friends
  useEffect(() => {
    if (!searchQuery.trim()) {
      setSearchResults([]);
      setSearching(false);
      return;
    }

    const timer = setTimeout(async () => {
      setSearching(true);
      try {
        const res = await apiFetch<{ users: SearchedUserItem[] }>(
          `/api/users/search?q=${encodeURIComponent(searchQuery.trim())}`,
        );
        // Exclude current user from results
        setSearchResults(res.users.filter((u) => u.id !== currentUser.id));
      } catch (err: any) {
        console.error('Search error:', err);
      } finally {
        setSearching(false);
      }
    }, 250);

    return () => clearTimeout(timer);
  }, [searchQuery, currentUser.id]);

  async function handleSendRequest(targetUsername: string, targetUserId: number) {
    setActionLoadingId(`req-${targetUserId}`);
    try {
      const res = await apiFetch<{ ok: boolean; message: string; status: string }>(
        '/api/friends/request',
        {
          method: 'POST',
          body: JSON.stringify({ targetUserId }),
        },
      );
      showToast(res.message || 'Friend request sent!');
      // Update local search results state
      setSearchResults((prev) =>
        prev.map((u) =>
          u.id === targetUserId
            ? { ...u, friendshipStatus: res.status === 'FRIENDS' ? 'FRIENDS' : 'PENDING_SENT' }
            : u,
        ),
      );
      loadFriends();
    } catch (err: any) {
      showToast(err.message || 'Unable to send friend request.', 'err');
    } finally {
      setActionLoadingId(null);
    }
  }

  async function handleRespondRequest(friendshipId: number, action: 'ACCEPT' | 'DECLINE') {
    setActionLoadingId(`resp-${friendshipId}`);
    try {
      const res = await apiFetch<{ ok: boolean; message: string }>('/api/friends/respond', {
        method: 'POST',
        body: JSON.stringify({ friendshipId, action }),
      });
      showToast(res.message);
      setSearchResults((prev) =>
        prev.map((u) =>
          u.friendshipId === friendshipId
            ? { ...u, friendshipStatus: action === 'ACCEPT' ? 'FRIENDS' : 'NONE' }
            : u,
        ),
      );
      loadFriends();
    } catch (err: any) {
      showToast(err.message || 'Unable to respond to request.', 'err');
    } finally {
      setActionLoadingId(null);
    }
  }

  async function handleRemoveFriend(targetUserId: number, username: string) {
    setActionLoadingId(`remove-${targetUserId}`);
    setConfirmRemoveId(null);
    try {
      await apiFetch('/api/friends/remove', {
        method: 'POST',
        body: JSON.stringify({ targetUserId }),
      });
      showToast(`Removed @${username} from friends.`);
      loadFriends();
    } catch (err: any) {
      showToast(err.message || 'Unable to remove friend.', 'err');
    } finally {
      setActionLoadingId(null);
    }
  }

  async function handleToggleFollow(targetUserId: number) {
    setActionLoadingId(`follow-${targetUserId}`);
    try {
      const res = await apiFetch<{ ok: boolean; following: boolean; message: string }>(
        '/api/follows/toggle',
        {
          method: 'POST',
          body: JSON.stringify({ targetUserId }),
        },
      );
      showToast(res.message);
      setSearchResults((prev) =>
        prev.map((u) =>
          u.id === targetUserId
            ? {
                ...u,
                isFollowing: res.following,
                followersCount: Math.max(0, (u.followersCount ?? 0) + (res.following ? 1 : -1)),
              }
            : u,
        ),
      );
      const followsRes = await apiFetch<FollowsListResponse>('/api/follows');
      setFollowsData(followsRes);
    } catch (err: any) {
      showToast(err.message || 'Unable to update follow status.', 'err');
    } finally {
      setActionLoadingId(null);
    }
  }

  const filteredFriends = data.friends.filter((f) =>
    f.username.toLowerCase().includes(friendsFilter.toLowerCase()) ||
    (f.bio && f.bio.toLowerCase().includes(friendsFilter.toLowerCase())),
  );

  const pendingRequestsCount = data.incomingRequests.length;

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      {/* Toast feedback */}
      <AnimatePresence>
        {toastMessage && (
          <motion.div
            initial={{ opacity: 0, y: -10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10 }}
            className={`flex items-center gap-2 p-3.5 rounded-xl border text-sm font-medium shadow-lg ${
              toastMessage.type === 'ok'
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-500'
                : 'bg-red-500/10 border-red-500/30 text-red-500'
            }`}
          >
            {toastMessage.type === 'ok' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <XCircle className="w-4 h-4 shrink-0" />
            )}
            <span>{toastMessage.text}</span>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white flex items-center gap-2.5">
            <Users className="w-6 h-6 text-[#8B5CF6]" />
            Friends &amp; Community
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Connect with friends, send coins, and discover other members on CoinPoll.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setActiveTab('find')}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] text-white text-xs font-semibold shadow-sm transition-colors cursor-pointer"
        >
          <UserPlus className="w-4 h-4" />
          Find People
        </button>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap border-b border-slate-200 dark:border-slate-800 gap-2">
        <button
          type="button"
          onClick={() => setActiveTab('friends')}
          className={`pb-3 px-4 text-sm font-semibold border-b-2 transition-colors cursor-pointer flex items-center gap-2 ${
            activeTab === 'friends'
              ? 'border-[#8B5CF6] text-[#8B5CF6]'
              : 'border-transparent text-slate-500 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          <Users className="w-4 h-4" />
          Friends ({data.friends.length})
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('following')}
          className={`pb-3 px-4 text-sm font-semibold border-b-2 transition-colors cursor-pointer flex items-center gap-2 ${
            activeTab === 'following'
              ? 'border-[#8B5CF6] text-[#8B5CF6]'
              : 'border-transparent text-slate-500 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          <UserCheck className="w-4 h-4" />
          Following ({followsData.followingCount ?? followsData.following.length})
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('followers')}
          className={`pb-3 px-4 text-sm font-semibold border-b-2 transition-colors cursor-pointer flex items-center gap-2 ${
            activeTab === 'followers'
              ? 'border-[#8B5CF6] text-[#8B5CF6]'
              : 'border-transparent text-slate-500 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          <Users className="w-4 h-4" />
          Followers ({followsData.followersCount ?? followsData.followers.length})
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('requests')}
          className={`pb-3 px-4 text-sm font-semibold border-b-2 transition-colors cursor-pointer flex items-center gap-2 relative ${
            activeTab === 'requests'
              ? 'border-[#8B5CF6] text-[#8B5CF6]'
              : 'border-transparent text-slate-500 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          <Clock className="w-4 h-4" />
          Requests
          {pendingRequestsCount > 0 && (
            <span className="px-1.5 py-0.5 rounded-full bg-[#8B5CF6] text-white text-[11px] font-mono font-bold leading-none">
              {pendingRequestsCount}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('find')}
          className={`pb-3 px-4 text-sm font-semibold border-b-2 transition-colors cursor-pointer flex items-center gap-2 ${
            activeTab === 'find'
              ? 'border-[#8B5CF6] text-[#8B5CF6]'
              : 'border-transparent text-slate-500 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          <Search className="w-4 h-4" />
          Find People
        </button>
      </div>

      {/* TAB 1: FRIENDS LIST */}
      {activeTab === 'friends' && (
        <div className="space-y-4">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={friendsFilter}
              onChange={(e) => setFriendsFilter(e.target.value)}
              placeholder="Search your friends..."
              className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 text-sm focus:outline-none focus:border-[#8B5CF6]"
            />
          </div>

          {loading ? (
            <div className="space-y-3">
              {[1, 2, 3].map((i) => (
                <div
                  key={i}
                  className="h-20 rounded-2xl bg-slate-100 dark:bg-[#151922] animate-pulse"
                />
              ))}
            </div>
          ) : filteredFriends.length === 0 ? (
            <div className="bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl p-10 text-center space-y-3">
              <Users className="w-10 h-10 text-slate-300 dark:text-slate-700 mx-auto" />
              <div className="font-display text-base font-bold text-slate-800 dark:text-slate-200">
                {friendsFilter ? 'No friends match your search' : 'No friends added yet'}
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-sm mx-auto">
                {friendsFilter
                  ? 'Try searching with a different nickname.'
                  : 'Search for other CoinPoll users to add them as friends, or send friend requests from their profiles.'}
              </p>
              {!friendsFilter && (
                <button
                  type="button"
                  onClick={() => setActiveTab('find')}
                  className="mt-2 inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] text-white text-xs font-semibold cursor-pointer"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  Find People on CoinPoll
                </button>
              )}
            </div>
          ) : (
            <div className="grid sm:grid-cols-2 gap-3">
              {filteredFriends.map((friend) => (
                <div
                  key={friend.id}
                  className="bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl p-4 flex flex-col justify-between gap-3 hover:border-[#8B5CF6]/40 transition-colors"
                >
                  <div className="flex items-start gap-3">
                    <UserAvatar
                      username={friend.username}
                      avatarUrl={friend.avatarUrl}
                      size="md"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => onOpenProfile(friend.username)}
                          className="font-display font-bold text-sm text-slate-900 dark:text-white hover:text-[#8B5CF6] truncate cursor-pointer"
                        >
                          {friend.username}
                        </button>
                        <RoleAndVerifiedBadges
                          role={friend.role}
                          emailVerified={friend.emailVerified}
                        />
                      </div>
                      {friend.bio ? (
                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 line-clamp-2">
                          {friend.bio}
                        </p>
                      ) : (
                        <p className="text-[11px] text-slate-400 mt-1">
                          Friends since {formatShortDate(friend.since)}
                        </p>
                      )}
                      {friend.dailyStreak > 0 && (
                        <div className="flex items-center gap-1 mt-1 text-[11px] text-amber-500 font-mono">
                          <Flame className="w-3 h-3 fill-amber-500" />
                          <span>{friend.dailyStreak} day streak</span>
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800/80">
                    <div className="flex items-center gap-1.5">
                      {onOpenSendCoins && (
                        <button
                          type="button"
                          onClick={() => onOpenSendCoins(friend.username)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-500 text-xs font-semibold cursor-pointer"
                          title="Send coins"
                        >
                          <Send className="w-3 h-3" />
                          Send Coins
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onOpenProfile(friend.username)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 text-xs font-medium cursor-pointer"
                      >
                        <ExternalLink className="w-3 h-3" />
                        Profile
                      </button>
                    </div>

                    {confirmRemoveId === friend.id ? (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={actionLoadingId === `remove-${friend.id}`}
                          onClick={() => handleRemoveFriend(friend.id, friend.username)}
                          className="px-2 py-1 rounded-lg bg-red-500 hover:bg-red-600 text-white text-[11px] font-semibold cursor-pointer"
                        >
                          Remove
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmRemoveId(null)}
                          className="px-2 py-1 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-500 text-[11px] font-medium cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        disabled={actionLoadingId === `remove-${friend.id}`}
                        onClick={() => setConfirmRemoveId(friend.id)}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-red-500 hover:bg-red-500/10 transition-colors cursor-pointer"
                        title="Remove Friend"
                      >
                        <UserMinus className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: REQUESTS */}
      {activeTab === 'requests' && (
        <div className="space-y-6">
          {/* Incoming */}
          <div>
            <h2 className="font-display text-sm font-bold text-slate-900 dark:text-white uppercase tracking-wider mb-3 flex items-center gap-2">
              <Clock className="w-4 h-4 text-[#8B5CF6]" />
              Incoming Friend Requests ({data.incomingRequests.length})
            </h2>

            {data.incomingRequests.length === 0 ? (
              <div className="bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl p-6 text-center text-xs text-slate-500">
                No pending incoming requests.
              </div>
            ) : (
              <div className="space-y-2.5">
                {data.incomingRequests.map((req) => (
                  <div
                    key={req.friendshipId}
                    className="bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-4"
                  >
                    <div className="flex items-center gap-3">
                      <UserAvatar
                        username={req.user.username}
                        avatarUrl={req.user.avatarUrl}
                        size="md"
                      />
                      <div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => onOpenProfile(req.user.username)}
                            className="font-display font-bold text-sm text-slate-900 dark:text-white hover:text-[#8B5CF6] cursor-pointer"
                          >
                            {req.user.username}
                          </button>
                          <RoleAndVerifiedBadges
                            role={req.user.role}
                            emailVerified={req.user.emailVerified}
                          />
                        </div>
                        {req.user.bio && (
                          <p className="text-xs text-slate-500 line-clamp-1">{req.user.bio}</p>
                        )}
                        <p className="text-[11px] text-slate-400 mt-0.5">
                          Sent {formatShortDate(req.createdAt)}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={actionLoadingId === `resp-${req.friendshipId}`}
                        onClick={() => handleRespondRequest(req.friendshipId, 'ACCEPT')}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                      >
                        <Check className="w-3.5 h-3.5" />
                        Accept
                      </button>
                      <button
                        type="button"
                        disabled={actionLoadingId === `resp-${req.friendshipId}`}
                        onClick={() => handleRespondRequest(req.friendshipId, 'DECLINE')}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 text-xs font-semibold cursor-pointer disabled:opacity-50"
                      >
                        <X className="w-3.5 h-3.5" />
                        Decline
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Outgoing */}
          <div>
            <h2 className="font-display text-sm font-bold text-slate-900 dark:text-white uppercase tracking-wider mb-3 flex items-center gap-2">
              <Send className="w-4 h-4 text-slate-400" />
              Outgoing Sent Requests ({data.outgoingRequests.length})
            </h2>

            {data.outgoingRequests.length === 0 ? (
              <div className="bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl p-6 text-center text-xs text-slate-500">
                No outgoing friend requests pending.
              </div>
            ) : (
              <div className="space-y-2.5">
                {data.outgoingRequests.map((req) => (
                  <div
                    key={req.friendshipId}
                    className="bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-4"
                  >
                    <div className="flex items-center gap-3">
                      <UserAvatar
                        username={req.user.username}
                        avatarUrl={req.user.avatarUrl}
                        size="md"
                      />
                      <div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => onOpenProfile(req.user.username)}
                            className="font-display font-bold text-sm text-slate-900 dark:text-white hover:text-[#8B5CF6] cursor-pointer"
                          >
                            {req.user.username}
                          </button>
                          <RoleAndVerifiedBadges
                            role={req.user.role}
                            emailVerified={req.user.emailVerified}
                          />
                        </div>
                        <p className="text-[11px] text-slate-400">
                          Sent {formatShortDate(req.createdAt)} · Pending response
                        </p>
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={actionLoadingId === `resp-${req.friendshipId}`}
                      onClick={() => handleRespondRequest(req.friendshipId, 'DECLINE')}
                      className="px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 hover:text-red-500 hover:border-red-500/40 text-xs font-medium cursor-pointer"
                    >
                      Cancel Request
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB: FOLLOWING & FOLLOWERS */}
      {(activeTab === 'following' || activeTab === 'followers') && (
        <div className="space-y-3">
          {(() => {
            const list = activeTab === 'following' ? followsData.following : followsData.followers;
            if (list.length === 0) {
              return (
                <div className="bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl p-10 text-center space-y-3">
                  <Users className="w-10 h-10 text-slate-300 dark:text-slate-700 mx-auto" />
                  <div className="font-display text-base font-bold text-slate-800 dark:text-slate-200">
                    {activeTab === 'following'
                      ? 'You are not following anyone yet'
                      : 'No followers yet'}
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 max-w-sm mx-auto">
                    {activeTab === 'following'
                      ? 'Follow members from People Search or their profile to see their polls in your Following feed.'
                      : 'When other CoinPoll members follow you, they will appear here.'}
                  </p>
                  {activeTab === 'following' && (
                    <button
                      type="button"
                      onClick={() => setActiveTab('find')}
                      className="mt-2 inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#3B82F6] hover:bg-blue-500 text-white text-xs font-semibold cursor-pointer"
                    >
                      <Search className="w-3.5 h-3.5" />
                      Find People to Follow
                    </button>
                  )}
                </div>
              );
            }
            return (
              <div className="grid sm:grid-cols-2 gap-3">
                {list.map((u) => (
                  <div
                    key={u.id}
                    className="bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl p-4 flex flex-col justify-between gap-3"
                  >
                    <div className="flex items-start gap-3">
                      <UserAvatar username={u.username} avatarUrl={u.avatarUrl} size="md" />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => onOpenProfile(u.username)}
                            className="font-display font-bold text-sm text-slate-900 dark:text-white hover:text-[#8B5CF6] truncate cursor-pointer"
                          >
                            {u.username}
                          </button>
                          <RoleAndVerifiedBadges role={u.role} emailVerified={u.emailVerified} />
                          {u.followsYou && activeTab === 'following' && (
                            <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[10px] font-semibold text-slate-500">
                              Follows you
                            </span>
                          )}
                        </div>
                        {u.bio ? (
                          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 line-clamp-2">
                            {u.bio}
                          </p>
                        ) : (
                          <p className="text-[11px] text-slate-400 mt-1">
                            Since {formatShortDate(u.followedAt)}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800/80">
                      <button
                        type="button"
                        onClick={() => onOpenProfile(u.username)}
                        className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                      >
                        <ExternalLink className="w-3 h-3" />
                        View Profile
                      </button>

                      <button
                        type="button"
                        disabled={actionLoadingId === `follow-${u.id}`}
                        onClick={() => handleToggleFollow(u.id)}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold cursor-pointer disabled:opacity-50 ${
                          u.isFollowing
                            ? 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:text-red-500'
                            : 'bg-[#3B82F6] hover:bg-blue-500 text-white'
                        }`}
                      >
                        {u.isFollowing ? (
                          <>
                            <UserCheck className="w-3.5 h-3.5" />
                            Following
                          </>
                        ) : (
                          <>
                            <UserPlus className="w-3.5 h-3.5" />
                            {activeTab === 'followers' ? 'Follow Back' : 'Follow'}
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            );
          })()}
        </div>
      )}

      {/* TAB 3: FIND FRIENDS (PEOPLE SEARCH) */}
      {activeTab === 'find' && (
        <div className="space-y-4">
          <div className="relative">
            <Search className="w-5 h-5 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search people by nickname or bio..."
              className="w-full pl-11 pr-4 py-3 rounded-2xl bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 text-sm focus:outline-none focus:border-[#8B5CF6]"
              autoFocus
            />
          </div>

          {searching ? (
            <div className="space-y-3">
              {[1, 2, 3].map((i) => (
                <div
                  key={i}
                  className="h-20 rounded-2xl bg-slate-100 dark:bg-[#151922] animate-pulse"
                />
              ))}
            </div>
          ) : searchQuery.trim() && searchResults.length === 0 ? (
            <div className="bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl p-10 text-center space-y-2">
              <Users className="w-10 h-10 text-slate-300 dark:text-slate-700 mx-auto" />
              <div className="font-display text-base font-bold text-slate-800 dark:text-slate-200">
                No users found matching &quot;{searchQuery}&quot;
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Check the spelling of the nickname or try searching for keywords in their bio.
              </p>
            </div>
          ) : !searchQuery.trim() ? (
            <div className="bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl p-10 text-center space-y-2">
              <Search className="w-10 h-10 text-slate-300 dark:text-slate-700 mx-auto" />
              <div className="font-display text-base font-bold text-slate-800 dark:text-slate-200">
                Search for any CoinPoll member
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-sm mx-auto">
                Type a nickname above to follow creators, add friends, or view their profiles and market achievements.
              </p>
            </div>
          ) : (
            <div className="grid sm:grid-cols-2 gap-3">
              {searchResults.map((user) => (
                <div
                  key={user.id}
                  className="bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl p-4 flex flex-col justify-between gap-3 hover:border-[#8B5CF6]/40 transition-colors"
                >
                  <div className="flex items-start gap-3">
                    <UserAvatar
                      username={user.username}
                      avatarUrl={user.avatarUrl}
                      size="md"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => onOpenProfile(user.username)}
                          className="font-display font-bold text-sm text-slate-900 dark:text-white hover:text-[#8B5CF6] truncate cursor-pointer"
                        >
                          {user.username}
                        </button>
                        <RoleAndVerifiedBadges
                          role={user.role}
                          emailVerified={user.emailVerified}
                        />
                      </div>
                      <div className="text-[11px] text-slate-400 mt-0.5">
                        {user.followersCount ?? 0} followers
                      </div>
                      {user.bio ? (
                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 line-clamp-2">
                          {user.bio}
                        </p>
                      ) : (
                        <p className="text-[11px] text-slate-400 mt-1">
                          Member since {formatShortDate(user.createdAt)}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800/80">
                    <button
                      type="button"
                      onClick={() => onOpenProfile(user.username)}
                      className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                    >
                      <ExternalLink className="w-3 h-3" />
                      Profile
                    </button>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={actionLoadingId === `follow-${user.id}`}
                        onClick={() => handleToggleFollow(user.id)}
                        className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-semibold cursor-pointer disabled:opacity-50 ${
                          user.isFollowing
                            ? 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:text-red-500'
                            : 'bg-[#3B82F6] hover:bg-blue-500 text-white'
                        }`}
                      >
                        {user.isFollowing ? 'Following' : 'Follow'}
                      </button>

                      {user.friendshipStatus === 'FRIENDS' ? (
                        <span className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-emerald-500/10 text-emerald-500 text-xs font-semibold">
                          <UserCheck className="w-3.5 h-3.5" />
                          Friends
                        </span>
                      ) : user.friendshipStatus === 'PENDING_SENT' ? (
                        <span className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-500 text-xs font-semibold">
                          <Clock className="w-3.5 h-3.5" />
                          Requested
                        </span>
                      ) : user.friendshipStatus === 'PENDING_RECEIVED' ? (
                        <button
                          type="button"
                          onClick={() => {
                            if (user.friendshipId) {
                              handleRespondRequest(user.friendshipId, 'ACCEPT');
                            }
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-white text-xs font-semibold cursor-pointer"
                        >
                          <Check className="w-3.5 h-3.5" />
                          Accept
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={actionLoadingId === `req-${user.id}`}
                          onClick={() => handleSendRequest(user.username, user.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                        >
                          <UserPlus className="w-3.5 h-3.5" />
                          Add Friend
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
