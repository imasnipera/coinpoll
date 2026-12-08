import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertCircle,
  Award,
  Ban,
  CheckCircle2,
  Clock,
  Coins,
  Crown,
  Flag,
  LogOut,
  Medal,
  Moon,
  Pencil,
  Plus,
  Save,
  Send,
  Shield,
  Sun,
  Trash2,
  TrendingUp,
  Trophy,
  UserCheck,
  UserMinus,
  UserPlus,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { formatCoins, formatCompactCoins, formatShortDate } from '../lib/format';
import type { AuthUser, FollowUserSummary, PublicProfileDetail } from '../types/coinpoll';
import { RoleAndVerifiedBadges, UserAvatar } from './BrandMark';

const BADGE_LABELS: Record<string, string> = {
  badge_trend_hunter: 'Trend Hunter',
  badge_market_shark: 'Market Shark',
  badge_oracle_crown: 'Oracle Crown',
  badge_diamond_hands: 'Diamond Hands',
  badge_coin_tycoon: 'Coin Tycoon',
};

const FRAME_OPTIONS = [
  { key: '', label: 'None (Default)' },
  { key: 'frame_violet_prism', label: 'Violet Prism Ring' },
  { key: 'frame_emerald_pulse', label: 'Emerald Pulse Ring' },
  { key: 'frame_cobalt_aura', label: 'Cobalt Aura Frame' },
  { key: 'frame_royal_gold', label: 'Royal Gold Frame' },
];

function formatEquippedBadge(key?: string) {
  if (!key) return '';
  return BADGE_LABELS[key] || key;
}

interface PublicProfileViewProps {
  username: string;
  currentUser: AuthUser;
  onOpenPoll: (pollId: number) => void;
  onReportUser: (userId: number) => void;
  onSendCoins: (username: string) => void;
  onOpenProfile?: (username: string) => void;
  onOpenCryptoWallet?: () => void;
  onProfileUpdated?: (newUsername?: string) => void;
}

export function PublicProfileView({
  username,
  currentUser,
  onOpenPoll,
  onReportUser,
  onSendCoins,
  onOpenProfile,
  onOpenCryptoWallet,
  onProfileUpdated,
}: PublicProfileViewProps) {
  const [profile, setProfile] = useState<PublicProfileDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Owner inline achievement granting
  const [showGrantAch, setShowGrantAch] = useState(false);
  const [presetKey, setPresetKey] = useState<string>('custom');
  const [customLabel, setCustomLabel] = useState('');
  const [customDesc, setCustomDesc] = useState('');
  const [customColor, setCustomColor] = useState('#8B5CF6');
  const [achBusy, setAchBusy] = useState(false);
  const [achFeedback, setAchFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Owner inline full profile editor
  const [showEditProfile, setShowEditProfile] = useState(false);
  const [editUsername, setEditUsername] = useState('');
  const [editBio, setEditBio] = useState('');
  const [editAvatarUrl, setEditAvatarUrl] = useState('');
  const [editEquippedBadge, setEditEquippedBadge] = useState('');
  const [editEquippedFrame, setEditEquippedFrame] = useState('');
  const [editRole, setEditRole] = useState<'USER' | 'SUB_OWNER' | 'OWNER'>('USER');
  const [editStatus, setEditStatus] = useState<'ACTIVE' | 'SUSPENDED'>('ACTIVE');
  const [editEmailVerified, setEditEmailVerified] = useState(true);
  const [editProfilePublic, setEditProfilePublic] = useState(true);
  const [editDailyStreak, setEditDailyStreak] = useState('0');
  const [editAvailableBalance, setEditAvailableBalance] = useState('0');
  const [editTotalEarned, setEditTotalEarned] = useState('0');
  const [editBusy, setEditBusy] = useState(false);
  const [editFeedback, setEditFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const isVerifiedOwner =
    currentUser.role === 'OWNER' &&
    currentUser.emailVerified &&
    !currentUser.mustChangePassword;

  const syncEditorFromProfile = useCallback((p: PublicProfileDetail) => {
    setEditUsername(p.username);
    setEditBio(p.bio || '');
    setEditAvatarUrl(p.avatarUrl || '');
    setEditEquippedBadge(p.equippedBadge || '');
    setEditEquippedFrame(p.equippedFrame || '');
    setEditRole(p.role);
    setEditStatus(p.status === 'SUSPENDED' ? 'SUSPENDED' : 'ACTIVE');
    setEditEmailVerified(Boolean(p.emailVerified));
    setEditProfilePublic(Boolean(p.profilePublic));
    setEditDailyStreak(String(p.dailyStreak ?? 0));
    setEditAvailableBalance(p.walletAvailableCoins || '0');
    setEditTotalEarned(p.totalCoinsEarned || '0');
  }, []);

  // Friendship & Follow state
  const [friendshipStatus, setFriendshipStatus] = useState<
    'NONE' | 'PENDING_SENT' | 'PENDING_RECEIVED' | 'FRIENDS'
  >('NONE');
  const [friendshipId, setFriendshipId] = useState<number | null>(null);
  const [friendshipBusy, setFriendshipBusy] = useState(false);
  const [followBusy, setFollowBusy] = useState(false);
  const [followModalTab, setFollowModalTab] = useState<'followers' | 'following' | null>(null);
  const [followListData, setFollowListData] = useState<{
    followersCount?: number;
    followingCount?: number;
    followers: FollowUserSummary[];
    following: FollowUserSummary[];
  } | null>(null);
  const [loadingFollowList, setLoadingFollowList] = useState(false);

  const loadProfile = useCallback(() => {
    setLoading(true);
    setError(null);
    setFollowModalTab(null);
    setFollowListData(null);
    return apiFetch<{ profile: PublicProfileDetail }>(`/api/users/${encodeURIComponent(username)}`)
      .then((data) => {
        setProfile(data.profile);
        syncEditorFromProfile(data.profile);
        if (data.profile.username.toLowerCase() !== currentUser.username.toLowerCase()) {
          apiFetch<{ status: string; friendshipId: number | null }>(
            `/api/friends/status/${encodeURIComponent(data.profile.username)}`,
          )
            .then((res) => {
              setFriendshipStatus((res.status as any) || 'NONE');
              setFriendshipId(res.friendshipId);
            })
            .catch(() => {});
        }
      })
      .catch((err) => {
        setError(err.message || 'Unable to load profile.');
      })
      .finally(() => {
        setLoading(false);
      });
  }, [username, syncEditorFromProfile, currentUser.username]);

  async function handleSendFriendRequest() {
    if (!profile) return;
    setFriendshipBusy(true);
    setEditFeedback(null);
    try {
      const res = await apiFetch<{ ok: boolean; status: string; friendshipId: number }>(
        '/api/friends/request',
        {
          method: 'POST',
          body: JSON.stringify({ targetUserId: profile.id }),
        },
      );
      setFriendshipStatus(res.status as any);
      setFriendshipId(res.friendshipId);
      setEditFeedback({ type: 'ok', text: `Friend request sent to @${profile.username}.` });
    } catch (err: any) {
      setEditFeedback({ type: 'err', text: err.message || 'Unable to send friend request.' });
    } finally {
      setFriendshipBusy(false);
    }
  }

  async function handleAcceptFriendRequest() {
    if (!friendshipId) return;
    setFriendshipBusy(true);
    setEditFeedback(null);
    try {
      await apiFetch<{ ok: boolean; status: string }>('/api/friends/respond', {
        method: 'POST',
        body: JSON.stringify({ friendshipId, action: 'ACCEPT' }),
      });
      setFriendshipStatus('FRIENDS');
      setEditFeedback({ type: 'ok', text: `You and @${profile?.username} are now friends!` });
    } catch (err: any) {
      setEditFeedback({ type: 'err', text: err.message || 'Unable to accept friend request.' });
    } finally {
      setFriendshipBusy(false);
    }
  }

  async function handleRemoveFriend() {
    if (!profile) return;
    setFriendshipBusy(true);
    setEditFeedback(null);
    try {
      await apiFetch('/api/friends/remove', {
        method: 'POST',
        body: JSON.stringify({ targetUserId: profile.id }),
      });
      setFriendshipStatus('NONE');
      setFriendshipId(null);
      setEditFeedback({ type: 'ok', text: `Updated friendship with @${profile.username}.` });
    } catch (err: any) {
      setEditFeedback({ type: 'err', text: err.message || 'Unable to remove friend.' });
    } finally {
      setFriendshipBusy(false);
    }
  }

  async function handleToggleFollow() {
    if (!profile) return;
    setFollowBusy(true);
    setEditFeedback(null);
    try {
      const res = await apiFetch<{
        ok: boolean;
        following: boolean;
        followersCount: number;
        followingCount: number;
        message: string;
      }>('/api/follows/toggle', {
        method: 'POST',
        body: JSON.stringify({ targetUserId: profile.id }),
      });
      setProfile((prev) =>
        prev
          ? {
              ...prev,
              isFollowing: res.following,
              followersCount: res.followersCount,
              followingCount: res.followingCount,
            }
          : prev,
      );
      setEditFeedback({ type: 'ok', text: res.message });
      if (followModalTab) {
        loadFollowList(followModalTab);
      }
    } catch (err: any) {
      setEditFeedback({ type: 'err', text: err.message || 'Unable to update follow status.' });
    } finally {
      setFollowBusy(false);
    }
  }

  async function loadFollowList(tab: 'followers' | 'following') {
    if (!profile) return;
    if (followModalTab === tab && followListData) {
      setFollowModalTab(null);
      return;
    }
    setFollowModalTab(tab);
    setLoadingFollowList(true);
    try {
      const res = await apiFetch<{
        followersCount?: number;
        followingCount?: number;
        followers: FollowUserSummary[];
        following: FollowUserSummary[];
      }>(`/api/follows/${encodeURIComponent(profile.username)}`);
      setFollowListData({
        followersCount: res.followersCount,
        followingCount: res.followingCount,
        followers: res.followers,
        following: res.following,
      });
    } catch {
      // ignore
    } finally {
      setLoadingFollowList(false);
    }
  }

  async function handleToggleFollowInList(targetId: number) {
    try {
      const res = await apiFetch<{ ok: boolean; following: boolean }>('/api/follows/toggle', {
        method: 'POST',
        body: JSON.stringify({ targetUserId: targetId }),
      });
      setFollowListData((prev) => {
        if (!prev) return prev;
        const patch = (arr: FollowUserSummary[]) =>
          arr.map((u) => (u.id === targetId ? { ...u, isFollowing: res.following } : u));
        return { followers: patch(prev.followers), following: patch(prev.following) };
      });
      if (profile && currentUser.id === profile.id) {
        setProfile((prev) =>
          prev
            ? {
                ...prev,
                followingCount: Math.max(0, prev.followingCount + (res.following ? 1 : -1)),
              }
            : prev,
        );
      }
    } catch (err: any) {
      setEditFeedback({ type: 'err', text: err.message || 'Unable to update follow status.' });
    }
  }

  useEffect(() => {
    setShowEditProfile(false);
    setEditFeedback(null);
    loadProfile();
  }, [loadProfile]);

  async function handleSaveOwnerProfile(e: FormEvent) {
    e.preventDefault();
    if (!profile) return;
    setEditBusy(true);
    setEditFeedback(null);
    try {
      const payload: Record<string, unknown> = {
        username: editUsername.trim(),
        bio: editBio.trim(),
        avatarUrl: editAvatarUrl.trim(),
        equippedBadge: editEquippedBadge.trim(),
        equippedFrame: editEquippedFrame,
        profilePublic: editProfilePublic,
        dailyStreak: Number(editDailyStreak || 0),
        availableBalance: editAvailableBalance.trim() || '0',
        totalEarned: editTotalEarned.trim() || '0',
      };
      if (profile.role !== 'OWNER') {
        payload.role = editRole;
        payload.status = editStatus;
        payload.emailVerified = editEmailVerified;
      }

      const res = await apiFetch<{ message: string; user: { username: string } }>(
        `/api/admin/users/${encodeURIComponent(profile.username)}/profile`,
        {
          method: 'PATCH',
          body: JSON.stringify(payload),
        },
      );

      setEditFeedback({ type: 'ok', text: res.message });
      setShowEditProfile(false);
      const nextUsername = res.user?.username || profile.username;
      onProfileUpdated?.(nextUsername);
      if (nextUsername.toLowerCase() === profile.username.toLowerCase()) {
        await loadProfile();
      }
    } catch (err: any) {
      setEditFeedback({ type: 'err', text: err.message || 'Failed to save profile changes.' });
    } finally {
      setEditBusy(false);
    }
  }

  async function handleGrantAchievement(e: FormEvent) {
    e.preventDefault();
    if (!profile) return;
    setAchBusy(true);
    setAchFeedback(null);
    try {
      const payload =
        presetKey !== 'custom'
          ? { targetUsername: profile.username, presetKey }
          : {
              targetUsername: profile.username,
              label: customLabel.trim(),
              description: customDesc.trim(),
              accentColor: customColor,
            };
      const res = await apiFetch<{ message: string }>('/api/admin/achievements', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setAchFeedback({ type: 'ok', text: res.message });
      setCustomLabel('');
      setCustomDesc('');
      setShowGrantAch(false);
      await loadProfile();
    } catch (err: any) {
      setAchFeedback({ type: 'err', text: err.message || 'Failed to add achievement.' });
    } finally {
      setAchBusy(false);
    }
  }

  async function handleRemoveAchievement(dbId: number) {
    setAchBusy(true);
    setAchFeedback(null);
    try {
      await apiFetch(`/api/admin/achievements/${dbId}`, { method: 'DELETE' });
      setAchFeedback({ type: 'ok', text: 'Achievement removed from profile.' });
      await loadProfile();
    } catch (err: any) {
      setAchFeedback({ type: 'err', text: err.message || 'Failed to remove achievement.' });
    } finally {
      setAchBusy(false);
    }
  }

  async function handleToggleBlock() {
    if (!profile) return;
    try {
      const res = await apiFetch<{ blocked: boolean }>(
        `/api/users/${encodeURIComponent(profile.username)}/block`,
        { method: 'POST' },
      );
      setProfile({ ...profile, isBlocked: res.blocked });
    } catch (err: any) {
      setError(err.message);
    }
  }

  if (loading) {
    return (
      <div className="max-w-4xl mx-auto p-8 bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl animate-pulse space-y-4">
        <div className="h-16 bg-slate-200 dark:bg-slate-800 rounded-xl w-1/2" />
        <div className="h-24 bg-slate-200 dark:bg-slate-800 rounded-xl" />
      </div>
    );
  }

  if (error || !profile) {
    return (
      <div className="max-w-3xl mx-auto p-6 bg-red-500/10 border border-red-500/30 rounded-2xl text-red-500 text-sm">
        {error || 'Profile not found.'}
      </div>
    );
  }

  const isOwn = profile.id === currentUser.id;
  const badgeText = formatEquippedBadge(profile.equippedBadge);

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <div className="bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl p-6 sm:p-8">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-center gap-4">
            <UserAvatar
              username={profile.username}
              avatarUrl={profile.avatarUrl}
              frameKey={profile.equippedFrame}
              size="xl"
            />
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
                  {profile.username}
                </h1>
                <RoleAndVerifiedBadges
                  role={profile.role}
                  emailVerified={profile.emailVerified}
                />
                {badgeText && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold bg-[#8B5CF6]/15 text-[#A78BFA] border border-[#8B5CF6]/35">
                    {badgeText}
                  </span>
                )}
                {profile.status === 'SUSPENDED' && (
                  <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-semibold bg-amber-500/15 text-amber-400 border border-amber-500/30">
                    SUSPENDED
                  </span>
                )}
                {profile.placementRank && profile.placementLabel && (
                  <span
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-bold border ${
                      profile.placementRank === 1
                        ? 'bg-amber-500/15 border-amber-400/50 text-amber-400'
                        : profile.placementRank === 2
                          ? 'bg-slate-400/15 border-slate-300/50 text-slate-300'
                          : 'bg-orange-500/15 border-orange-400/50 text-orange-400'
                    }`}
                  >
                    {profile.placementRank === 1 ? (
                      <Trophy className="w-3.5 h-3.5" />
                    ) : (
                      <Medal className="w-3.5 h-3.5" />
                    )}
                    {profile.placementLabel}
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500 dark:text-slate-400 mt-1">
                <span>
                  Joined {formatShortDate(profile.createdAt)} · Streak {profile.dailyStreak ?? 0}d
                </span>
                <span className="text-slate-300 dark:text-slate-700">·</span>
                <button
                  type="button"
                  onClick={() => loadFollowList('followers')}
                  className="hover:text-[#8B5CF6] transition-colors cursor-pointer"
                >
                  <strong className="font-mono text-slate-900 dark:text-white">
                    {profile.followersCount ?? 0}
                  </strong>{' '}
                  Followers
                </button>
                <button
                  type="button"
                  onClick={() => loadFollowList('following')}
                  className="hover:text-[#8B5CF6] transition-colors cursor-pointer"
                >
                  <strong className="font-mono text-slate-900 dark:text-white">
                    {profile.followingCount ?? 0}
                  </strong>{' '}
                  Following
                </button>
                {!isOwn && profile.followsYou && (
                  <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[10px] font-semibold text-slate-500 dark:text-slate-300">
                    Follows you
                  </span>
                )}
              </div>
              {profile.bio && (
                <p className="mt-2.5 text-sm text-slate-600 dark:text-slate-300 max-w-xl">
                  {profile.bio}
                </p>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {isVerifiedOwner && (
              <button
                type="button"
                onClick={() => {
                  syncEditorFromProfile(profile);
                  setEditFeedback(null);
                  setShowEditProfile((v) => !v);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-amber-400 text-xs font-semibold cursor-pointer"
              >
                {showEditProfile ? <X className="w-3.5 h-3.5" /> : <Pencil className="w-3.5 h-3.5" />}
                {showEditProfile ? 'Close Editor' : 'Edit Profile (Owner)'}
              </button>
            )}
            {!isOwn && (
              <>
                <button
                  type="button"
                  disabled={followBusy}
                  onClick={handleToggleFollow}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
                    profile.isFollowing
                      ? 'bg-slate-100 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-red-500/40 hover:text-red-500'
                      : 'bg-[#3B82F6] hover:bg-blue-500 text-white'
                  }`}
                >
                  {profile.isFollowing ? (
                    <>
                      <UserCheck className="w-3.5 h-3.5" />
                      Following
                    </>
                  ) : (
                    <>
                      <UserPlus className="w-3.5 h-3.5" />
                      Follow
                    </>
                  )}
                </button>

                {friendshipStatus === 'FRIENDS' ? (
                  <button
                    type="button"
                    disabled={friendshipBusy}
                    onClick={handleRemoveFriend}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-500/15 border border-emerald-500/35 text-emerald-500 hover:bg-red-500/15 hover:border-red-500/35 hover:text-red-500 text-xs font-semibold transition-colors cursor-pointer"
                    title="Click to remove friend"
                  >
                    <UserCheck className="w-3.5 h-3.5" />
                    Friends
                  </button>
                ) : friendshipStatus === 'PENDING_SENT' ? (
                  <button
                    type="button"
                    disabled={friendshipBusy}
                    onClick={handleRemoveFriend}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 hover:border-red-500/40 hover:text-red-500 text-slate-500 text-xs font-medium cursor-pointer"
                    title="Click to cancel request"
                  >
                    <Clock className="w-3.5 h-3.5" />
                    Request Sent
                  </button>
                ) : friendshipStatus === 'PENDING_RECEIVED' ? (
                  <button
                    type="button"
                    disabled={friendshipBusy}
                    onClick={handleAcceptFriendRequest}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-white text-xs font-semibold cursor-pointer"
                  >
                    <UserCheck className="w-3.5 h-3.5" />
                    Accept Request
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={friendshipBusy}
                    onClick={handleSendFriendRequest}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#8B5CF6]/50 bg-[#8B5CF6]/10 hover:bg-[#8B5CF6]/20 text-[#8B5CF6] text-xs font-semibold cursor-pointer"
                  >
                    <UserPlus className="w-3.5 h-3.5" />
                    Add Friend
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => onSendCoins(profile.username)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] text-white text-xs font-semibold cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5" />
                  Send Coins
                </button>
                <button
                  type="button"
                  onClick={handleToggleBlock}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <Ban className="w-3.5 h-3.5" />
                  {profile.isBlocked ? 'Unblock' : 'Block'}
                </button>
                <button
                  type="button"
                  onClick={() => onReportUser(profile.id)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium hover:text-red-500 cursor-pointer"
                >
                  <Flag className="w-3.5 h-3.5" />
                  Report
                </button>
              </>
            )}
          </div>
        </div>

        {/* Followers / Following Inline List */}
        <AnimatePresence>
          {followModalTab && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              className="mt-5 overflow-hidden"
            >
              <div className="p-4 rounded-2xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setFollowModalTab('followers')}
                      className={`px-3 py-1 rounded-lg text-xs font-semibold cursor-pointer ${
                        followModalTab === 'followers'
                          ? 'bg-[#8B5CF6] text-white'
                          : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      Followers ({followListData?.followersCount ?? followListData?.followers.length ?? profile.followersCount ?? 0})
                    </button>
                    <button
                      type="button"
                      onClick={() => setFollowModalTab('following')}
                      className={`px-3 py-1 rounded-lg text-xs font-semibold cursor-pointer ${
                        followModalTab === 'following'
                          ? 'bg-[#8B5CF6] text-white'
                          : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      Following ({followListData?.followingCount ?? followListData?.following.length ?? profile.followingCount ?? 0})
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => setFollowModalTab(null)}
                    className="p-1 text-slate-400 hover:text-slate-200 cursor-pointer"
                    aria-label="Close list"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {loadingFollowList ? (
                  <div className="py-4 text-center text-xs text-slate-500">Loading...</div>
                ) : (() => {
                    const list =
                      followModalTab === 'followers'
                        ? followListData?.followers || []
                        : followListData?.following || [];
                    if (list.length === 0) {
                      return (
                        <div className="py-4 text-center text-xs text-slate-500">
                          {followModalTab === 'followers'
                            ? 'No followers yet.'
                            : 'Not following anyone yet.'}
                        </div>
                      );
                    }
                    return (
                      <div className="grid sm:grid-cols-2 gap-2 max-h-64 overflow-y-auto">
                        {list.map((u) => (
                          <div
                            key={u.id}
                            className="p-2.5 rounded-xl bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2"
                          >
                            <button
                              type="button"
                              onClick={() => {
                                setFollowModalTab(null);
                                onOpenProfile?.(u.username);
                              }}
                              className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer"
                            >
                              <UserAvatar username={u.username} avatarUrl={u.avatarUrl} size="sm" />
                              <div className="min-w-0">
                                <div className="flex items-center gap-1">
                                  <span className="font-display font-bold text-xs text-slate-900 dark:text-white truncate">
                                    {u.username}
                                  </span>
                                  <RoleAndVerifiedBadges
                                    role={u.role}
                                    emailVerified={u.emailVerified}
                                  />
                                </div>
                                {u.bio && (
                                  <div className="text-[11px] text-slate-500 truncate">{u.bio}</div>
                                )}
                              </div>
                            </button>
                            {u.id !== currentUser.id && (
                              <button
                                type="button"
                                onClick={() => handleToggleFollowInList(u.id)}
                                className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold shrink-0 cursor-pointer ${
                                  u.isFollowing
                                    ? 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:text-red-500'
                                    : 'bg-[#3B82F6] hover:bg-blue-500 text-white'
                                }`}
                              >
                                {u.isFollowing ? 'Following' : 'Follow'}
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    );
                  })()}
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {editFeedback && (
          <div
            className={`mt-4 p-3 rounded-xl border text-xs flex items-center gap-2 ${
              editFeedback.type === 'ok'
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-500'
                : 'bg-red-500/10 border-red-500/30 text-red-500'
            }`}
          >
            {editFeedback.type === 'ok' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0" />
            )}
            <span>{editFeedback.text}</span>
          </div>
        )}

        {/* Owner Full Profile Editor */}
        <AnimatePresence>
          {isVerifiedOwner && showEditProfile && (
            <motion.form
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              transition={{ duration: 0.2 }}
              onSubmit={handleSaveOwnerProfile}
              className="mt-5 overflow-hidden"
            >
              <div className="p-5 rounded-2xl bg-slate-50 dark:bg-[#0B0D12] border border-amber-500/35 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-bold text-amber-400">
                    <Crown className="w-4 h-4" />
                    Owner Profile Control — Editing {profile.username}
                  </div>
                  <span className="text-[11px] text-slate-400">
                    All edits apply immediately & log to audit trail
                  </span>
                </div>

                <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  <label className="block space-y-1">
                    <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      Username
                    </span>
                    <input
                      type="text"
                      required
                      minLength={3}
                      maxLength={24}
                      value={editUsername}
                      onChange={(e) => setEditUsername(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 text-xs"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      Avatar URL (https:// or /)
                    </span>
                    <input
                      type="text"
                      value={editAvatarUrl}
                      onChange={(e) => setEditAvatarUrl(e.target.value)}
                      placeholder="https://... or leave empty"
                      className="w-full px-3 py-2 rounded-xl bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 text-xs"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      Avatar Frame
                    </span>
                    <select
                      value={editEquippedFrame}
                      onChange={(e) => setEditEquippedFrame(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 text-xs"
                    >
                      {FRAME_OPTIONS.map((f) => (
                        <option key={f.key} value={f.key}>
                          {f.label}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                <div className="grid sm:grid-cols-2 gap-3">
                  <label className="block space-y-1">
                    <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      Bio
                    </span>
                    <input
                      type="text"
                      maxLength={280}
                      value={editBio}
                      onChange={(e) => setEditBio(e.target.value)}
                      placeholder="Profile bio..."
                      className="w-full px-3 py-2 rounded-xl bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 text-xs"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      Equipped Title / Badge (preset key or custom text)
                    </span>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        maxLength={48}
                        value={editEquippedBadge}
                        onChange={(e) => setEditEquippedBadge(e.target.value)}
                        placeholder="e.g. Market King or badge_oracle_crown"
                        className="flex-1 px-3 py-2 rounded-xl bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 text-xs"
                      />
                      <select
                        value={BADGE_LABELS[editEquippedBadge] ? editEquippedBadge : ''}
                        onChange={(e) => setEditEquippedBadge(e.target.value)}
                        className="px-2.5 py-2 rounded-xl bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 text-xs"
                      >
                        <option value="">Presets...</option>
                        {Object.entries(BADGE_LABELS).map(([k, v]) => (
                          <option key={k} value={k}>
                            {v}
                          </option>
                        ))}
                      </select>
                    </div>
                  </label>
                </div>

                <div className="grid sm:grid-cols-3 gap-3">
                  <label className="block space-y-1">
                    <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      Available Coin Balance
                    </span>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={editAvailableBalance}
                      onChange={(e) => setEditAvailableBalance(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 text-xs font-mono tabular-nums"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      Total Coins Earned
                    </span>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={editTotalEarned}
                      onChange={(e) => setEditTotalEarned(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 text-xs font-mono tabular-nums"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      Daily Streak (Days)
                    </span>
                    <input
                      type="number"
                      min={0}
                      max={99999}
                      step={1}
                      value={editDailyStreak}
                      onChange={(e) => setEditDailyStreak(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 text-xs font-mono tabular-nums"
                    />
                  </label>
                </div>

                <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 items-center">
                  <label className="block space-y-1">
                    <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      Role
                    </span>
                    <select
                      value={editRole}
                      disabled={profile.role === 'OWNER'}
                      onChange={(e) => setEditRole(e.target.value as 'USER' | 'SUB_OWNER')}
                      className="w-full px-3 py-2 rounded-xl bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 text-xs disabled:opacity-60"
                    >
                      {profile.role === 'OWNER' ? (
                        <option value="OWNER">OWNER (Protected)</option>
                      ) : (
                        <>
                          <option value="USER">USER</option>
                          <option value="SUB_OWNER">ADMIN (SUB_OWNER)</option>
                        </>
                      )}
                    </select>
                  </label>
                  <label className="block space-y-1">
                    <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      Account Status
                    </span>
                    <select
                      value={editStatus}
                      disabled={profile.role === 'OWNER'}
                      onChange={(e) => setEditStatus(e.target.value as 'ACTIVE' | 'SUSPENDED')}
                      className="w-full px-3 py-2 rounded-xl bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 text-xs disabled:opacity-60"
                    >
                      <option value="ACTIVE">ACTIVE</option>
                      {profile.role !== 'OWNER' && <option value="SUSPENDED">SUSPENDED</option>}
                    </select>
                  </label>
                  <label className="flex items-center gap-2 pt-4 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={editEmailVerified}
                      disabled={profile.role === 'OWNER'}
                      onChange={(e) => setEditEmailVerified(e.target.checked)}
                      className="rounded border-slate-400"
                    />
                    <span>Verified Badge</span>
                  </label>
                  <label className="flex items-center gap-2 pt-4 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={editProfilePublic}
                      onChange={(e) => setEditProfilePublic(e.target.checked)}
                      className="rounded border-slate-400"
                    />
                    <span>Public Profile</span>
                  </label>
                </div>

                <div className="flex items-center justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setShowEditProfile(false)}
                    className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={editBusy}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold disabled:opacity-50 cursor-pointer"
                  >
                    <Save className="w-3.5 h-3.5" />
                    {editBusy ? 'Saving...' : 'Save Profile Changes'}
                  </button>
                </div>
              </div>
            </motion.form>
          )}
        </AnimatePresence>

        {/* Top 3 Podium Showcase (strictly shown ONLY for #1, #2, #3) */}
        {profile.placementRank && profile.placementLabel && (
          <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.22 }}
            className={`mt-5 p-4 rounded-xl border flex items-center justify-between gap-4 ${
              profile.placementRank === 1
                ? 'bg-amber-500/10 border-amber-500/35 text-amber-300'
                : profile.placementRank === 2
                  ? 'bg-slate-400/10 border-slate-400/35 text-slate-300'
                  : 'bg-orange-500/10 border-orange-500/35 text-orange-300'
            }`}
          >
            <div className="flex items-center gap-3">
              {profile.placementRank === 1 ? (
                <Trophy className="w-6 h-6 text-amber-400 shrink-0" />
              ) : (
                <Medal
                  className={`w-6 h-6 shrink-0 ${
                    profile.placementRank === 2 ? 'text-slate-300' : 'text-orange-400'
                  }`}
                />
              )}
              <div>
                <div className="font-display font-bold text-sm">{profile.placementLabel}</div>
                <div className="text-xs opacity-80">
                  Top 3 CoinPoll Wealth Leaderboard Podium (#{profile.placementRank})
                </div>
              </div>
            </div>
            <span className="font-mono text-lg font-bold tabular-nums">
              #{profile.placementRank}
            </span>
          </motion.div>
        )}

        {/* Core Activity Stats Row */}
        <div className="mt-6 pt-6 border-t border-slate-200 dark:border-slate-800 grid grid-cols-2 sm:grid-cols-4 gap-4 font-mono tabular-nums">
          <div>
            <div className="text-xs font-sans text-slate-500 dark:text-slate-400">
              Polls Created
            </div>
            <div className="text-xl font-bold text-slate-900 dark:text-white mt-0.5">
              {profile.totalPollsCreated}
            </div>
          </div>
          <div>
            <div className="text-xs font-sans text-slate-500 dark:text-slate-400">Total Votes</div>
            <div className="text-xl font-bold text-slate-900 dark:text-white mt-0.5">
              {profile.totalVotes}
            </div>
          </div>
          <div>
            <div className="text-xs font-sans text-slate-500 dark:text-slate-400">
              Total Coins Earned
            </div>
            <div
              className="text-xl font-bold text-[#8B5CF6] mt-0.5"
              title={`${formatCoins(profile.totalCoinsEarned)} Coins`}
            >
              {formatCompactCoins(profile.totalCoinsEarned)}
            </div>
          </div>
          <div>
            <div className="text-xs font-sans text-slate-500 dark:text-slate-400">
              Win Percentage
            </div>
            <div className="text-xl font-bold text-emerald-500 mt-0.5">
              {profile.winPercentage}%
            </div>
          </div>
        </div>
      </div>

      {/* Crypto Wallet Net Worth & Invested Overview */}
      <div className="bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Wallet className="w-5 h-5 text-[#8B5CF6]" />
              Crypto Wallet Net Worth &amp; Invested
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Live valuation across Crypto Wallet holdings, Coin Wallet balance, and active investments
            </p>
          </div>
          {isOwn && onOpenCryptoWallet && (
            <button
              type="button"
              onClick={onOpenCryptoWallet}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#8B5CF6]/15 hover:bg-[#8B5CF6]/25 border border-[#8B5CF6]/35 text-[#A78BFA] text-xs font-semibold cursor-pointer"
            >
              <Wallet className="w-3.5 h-3.5" />
              Open Crypto Wallet
            </button>
          )}
        </div>

        {(() => {
          const pnlBig = BigInt(profile.cryptoPnlCoins || '0');
          const pnlPositive = pnlBig >= 0n;
          const lockedBig = BigInt(profile.walletLockedCoins || '0');
          return (
            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4 font-mono tabular-nums">
              <div className="p-4 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-[#8B5CF6]/30">
                <div className="text-xs font-sans text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                  <Crown className="w-3.5 h-3.5 text-[#8B5CF6]" />
                  Total Net Worth
                </div>
                <div
                  className="text-xl font-bold text-slate-900 dark:text-white mt-1.5"
                  title={`${formatCoins(profile.totalNetWorthCoins || '0')} Coins`}
                >
                  {formatCompactCoins(profile.totalNetWorthCoins || '0')} Coins
                </div>
                <div className="text-[11px] font-sans text-slate-500 dark:text-slate-400 mt-1">
                  Coin Wallet: {formatCompactCoins(profile.walletAvailableCoins || '0')}
                  {lockedBig > 0n
                    ? ` (+${formatCompactCoins(profile.walletLockedCoins)} locked)`
                    : ''}
                </div>
              </div>

              <div className="p-4 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800">
                <div className="text-xs font-sans text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                  <Wallet className="w-3.5 h-3.5 text-[#A78BFA]" />
                  Crypto Wallet Net Worth
                </div>
                <div
                  className="text-xl font-bold text-[#A78BFA] mt-1.5"
                  title={`${formatCoins(profile.cryptoWalletValueCoins || '0')} Coins`}
                >
                  {formatCompactCoins(profile.cryptoWalletValueCoins || '0')} Coins
                </div>
                <div className="text-[11px] font-sans mt-1 flex flex-wrap items-center gap-1.5">
                  <span className="text-slate-500 dark:text-slate-400">
                    {profile.cryptoHoldings?.length || 0} coins held
                  </span>
                  <span
                    className={`font-mono font-semibold ${
                      pnlPositive ? 'text-emerald-500' : 'text-red-500'
                    }`}
                    title={`${pnlPositive ? '+' : ''}${formatCoins(profile.cryptoPnlCoins || '0')} Coins P&L`}
                  >
                    ({pnlPositive ? '+' : ''}
                    {formatCompactCoins(profile.cryptoPnlCoins || '0')} P&amp;L)
                  </span>
                </div>
              </div>

              <div className="p-4 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800">
                <div className="text-xs font-sans text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                  <TrendingUp className="w-3.5 h-3.5 text-emerald-500" />
                  Crypto Invested
                </div>
                <div
                  className="text-xl font-bold text-emerald-500 mt-1.5"
                  title={`${formatCoins(profile.cryptoInvestedCoins || '0')} Coins`}
                >
                  {formatCompactCoins(profile.cryptoInvestedCoins || '0')} Coins
                </div>
                <div className="text-[11px] font-sans text-slate-500 dark:text-slate-400 mt-1">
                  Active cost basis in Crypto Wallet
                </div>
              </div>

              <div className="p-4 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800">
                <div className="text-xs font-sans text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                  <Coins className="w-3.5 h-3.5 text-amber-400" />
                  Total Invested
                </div>
                <div
                  className="text-xl font-bold text-amber-400 mt-1.5"
                  title={`${formatCoins(profile.totalInvestedCoins || '0')} Coins`}
                >
                  {formatCompactCoins(profile.totalInvestedCoins || '0')} Coins
                </div>
                <div className="text-[11px] font-sans text-slate-500 dark:text-slate-400 mt-1">
                  Polls &amp; Markets: {formatCompactCoins(profile.pollsAndMarketsInvestedCoins || '0')}
                </div>
              </div>
            </div>
          );
        })()}

        {profile.cryptoHoldings && profile.cryptoHoldings.length > 0 ? (
          <div className="pt-2">
            <div className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-2.5">
              Crypto Wallet Holdings ({profile.cryptoHoldings.length})
            </div>
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {profile.cryptoHoldings.map((h) => {
                const itemPnlBig =
                  BigInt(h.currentValueCoins || '0') - BigInt(h.costBasisCoins || '0');
                return (
                  <div
                    key={h.symbol}
                    className="p-3 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                        <span>{h.symbol}</span>
                        <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-[#8B5CF6]/15 text-[#A78BFA]">
                          {h.network}
                        </span>
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                        {Number(h.units).toLocaleString(undefined, { maximumFractionDigits: 4 })} {h.symbol} · {h.name}
                      </div>
                    </div>
                    <div className="text-right font-mono tabular-nums shrink-0">
                      <div
                        className="text-xs font-bold text-slate-900 dark:text-white"
                        title={`${formatCoins(h.currentValueCoins)} Coins`}
                      >
                        {formatCompactCoins(h.currentValueCoins)} Coins
                      </div>
                      <div
                        className="text-[11px] text-slate-500"
                        title={`Invested: ${formatCoins(h.costBasisCoins)} Coins`}
                      >
                        Invested: {formatCompactCoins(h.costBasisCoins)}
                      </div>
                      <div
                        className={`text-[10px] font-semibold ${
                          itemPnlBig >= 0n ? 'text-emerald-500' : 'text-red-500'
                        }`}
                      >
                        {itemPnlBig >= 0n ? '+' : ''}
                        {formatCompactCoins(itemPnlBig.toString())}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ) : (
          <div className="p-4 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-dashed border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400 text-center">
            No active crypto holdings yet. Coins bought in Crypto Wallet or Market Sim will show their live net worth and invested amount here.
          </div>
        )}
      </div>

      {/* Achievements */}
      <div className="bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <Award className="w-5 h-5 text-[#8B5CF6]" />
            Achievements
          </h2>
          {isVerifiedOwner && (
            <button
              type="button"
              onClick={() => setShowGrantAch((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-amber-500/15 border border-amber-500/40 text-amber-400 text-xs font-semibold hover:bg-amber-500/25 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              {showGrantAch ? 'Cancel' : `Add Achievement to ${profile.username}`}
            </button>
          )}
        </div>

        {achFeedback && (
          <div
            className={`p-3 rounded-xl border text-xs ${
              achFeedback.type === 'ok'
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-500'
                : 'bg-red-500/10 border-red-500/30 text-red-500'
            }`}
          >
            {achFeedback.text}
          </div>
        )}

        {isVerifiedOwner && showGrantAch && (
          <form
            onSubmit={handleGrantAchievement}
            className="p-4 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-amber-500/35 space-y-3"
          >
            <div className="flex items-center gap-2 text-xs font-semibold text-amber-400">
              <Crown className="w-4 h-4" />
              Grant Achievement to {profile.username}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {[
                { key: 'owner', label: 'Owner' },
                { key: 'richest', label: 'Richest' },
                { key: 'polymarket_oracle', label: 'Polymarket Oracle' },
                { key: 'whale_investor', label: 'Whale Investor' },
                { key: 'community_legend', label: 'Community Legend' },
                { key: 'custom', label: 'Custom Badge' },
              ].map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => setPresetKey(opt.key)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer ${
                    presetKey === opt.key
                      ? 'bg-[#8B5CF6]/20 border-[#8B5CF6] text-[#A78BFA]'
                      : 'border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-300'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {presetKey === 'custom' && (
              <div className="grid sm:grid-cols-3 gap-3">
                <input
                  type="text"
                  required
                  minLength={2}
                  maxLength={48}
                  value={customLabel}
                  onChange={(e) => setCustomLabel(e.target.value)}
                  placeholder="Badge Title (e.g. Alpha King)"
                  className="px-3 py-2 rounded-xl bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 text-xs"
                />
                <input
                  type="text"
                  maxLength={180}
                  value={customDesc}
                  onChange={(e) => setCustomDesc(e.target.value)}
                  placeholder="Short description"
                  className="px-3 py-2 rounded-xl bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 text-xs"
                />
                <div className="flex items-center gap-2">
                  <input
                    type="color"
                    value={customColor}
                    onChange={(e) => setCustomColor(e.target.value)}
                    className="h-9 w-12 rounded cursor-pointer bg-transparent border-0"
                  />
                  <span className="text-xs font-mono text-slate-500">{customColor}</span>
                </div>
              </div>
            )}

            <button
              type="submit"
              disabled={achBusy}
              className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold disabled:opacity-50 cursor-pointer"
            >
              {achBusy ? 'Granting...' : 'Save Achievement'}
            </button>
          </form>
        )}

        {profile.achievements.length === 0 ? (
          <p className="text-sm text-slate-500 dark:text-slate-400">
            No achievements unlocked yet.
          </p>
        ) : (
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {profile.achievements.map((ach) => (
              <motion.div
                key={ach.id}
                initial={{ opacity: 0, scale: 0.97 }}
                animate={{ opacity: 1, scale: 1 }}
                transition={{ duration: 0.18 }}
                style={
                  ach.accentColor
                    ? { borderColor: `${ach.accentColor}55` }
                    : undefined
                }
                className="p-3.5 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 flex items-start justify-between gap-2"
              >
                <div className="min-w-0">
                  <div
                    className="text-sm font-semibold flex items-center gap-1.5"
                    style={ach.accentColor ? { color: ach.accentColor } : undefined}
                  >
                    {(ach.id === 'owner' || ach.id === 'richest') && (
                      <Crown className="w-3.5 h-3.5 shrink-0" />
                    )}
                    <span className="truncate">{ach.label}</span>
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    {ach.description}
                  </div>
                </div>
                {isVerifiedOwner && ach.dbId && (
                  <button
                    type="button"
                    disabled={achBusy}
                    onClick={() => handleRemoveAchievement(ach.dbId!)}
                    title="Remove achievement"
                    className="p-1 rounded-lg text-slate-400 hover:text-red-500 cursor-pointer shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </motion.div>
            ))}
          </div>
        )}
      </div>

      {/* Recent Polls */}
      <div className="bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl p-6">
        <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white mb-4">
          Recent Polls
        </h2>
        {profile.recentPolls.length === 0 ? (
          <p className="text-sm text-slate-500 dark:text-slate-400">No polls created yet.</p>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {profile.recentPolls.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => onOpenPoll(p.id)}
                className="w-full py-3.5 flex items-center justify-between gap-4 text-left hover:opacity-80 cursor-pointer"
              >
                <div className="min-w-0">
                  <div className="text-sm font-medium text-slate-900 dark:text-white truncate">
                    {p.question}
                  </div>
                  <div className="text-xs text-slate-500 mt-0.5">
                    {p.category} · {p.status} · {p.totalVotes} votes
                  </div>
                </div>
                <span
                  className="font-mono text-xs font-semibold text-[#8B5CF6] tabular-nums shrink-0"
                  title={`${formatCoins(p.totalPool)} coins`}
                >
                  {formatCompactCoins(p.totalPool)} coins
                </span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

interface SettingsViewProps {
  currentUser: AuthUser;
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
  onUserUpdated: (user: AuthUser, previewVerificationUrl?: string) => void;
  onLogout: () => void;
}

export function SettingsView({
  currentUser,
  theme,
  onToggleTheme,
  onUserUpdated,
  onLogout,
}: SettingsViewProps) {
  const [username, setUsername] = useState(currentUser.username);
  const [avatarUrl, setAvatarUrl] = useState(currentUser.avatarUrl);
  const [bio, setBio] = useState(currentUser.bio);
  const [profilePublic, setProfilePublic] = useState(currentUser.profilePublic);

  const [newEmail, setNewEmail] = useState(currentUser.email);
  const [emailPassword, setEmailPassword] = useState('');

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');

  const [savingProfile, setSavingProfile] = useState(false);
  const [savingEmail, setSavingEmail] = useState(false);
  const [savingPassword, setSavingPassword] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    setUsername(currentUser.username);
    setAvatarUrl(currentUser.avatarUrl);
    setBio(currentUser.bio);
    setProfilePublic(currentUser.profilePublic);
    setNewEmail(currentUser.email);
  }, [
    currentUser.id,
    currentUser.username,
    currentUser.avatarUrl,
    currentUser.bio,
    currentUser.profilePublic,
    currentUser.email,
  ]);

  async function handleSaveProfile(e: FormEvent) {
    e.preventDefault();
    setSavingProfile(true);
    setFeedback(null);
    try {
      const data = await apiFetch<{ user: AuthUser }>('/api/profile', {
        method: 'PATCH',
        body: JSON.stringify({
          username,
          avatarUrl,
          bio,
          profilePublic,
          themePreference: theme,
        }),
      });
      onUserUpdated(data.user);
      setFeedback({ type: 'ok', text: 'Profile preferences saved.' });
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message || 'Unable to update profile.' });
    } finally {
      setSavingProfile(false);
    }
  }

  async function handleChangeEmail(e: FormEvent) {
    e.preventDefault();
    setSavingEmail(true);
    setFeedback(null);
    try {
      const data = await apiFetch<{
        user: AuthUser;
        message: string;
        previewVerificationUrl?: string;
      }>('/api/auth/change-email', {
        method: 'POST',
        body: JSON.stringify({ newEmail, currentPassword: emailPassword }),
      });
      onUserUpdated(data.user, data.previewVerificationUrl);
      setEmailPassword('');
      setFeedback({ type: 'ok', text: data.message });
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message || 'Unable to change email.' });
    } finally {
      setSavingEmail(false);
    }
  }

  async function handleChangePassword(e: FormEvent) {
    e.preventDefault();
    setSavingPassword(true);
    setFeedback(null);
    try {
      const data = await apiFetch<{ user: AuthUser; message: string }>(
        '/api/auth/change-password',
        {
          method: 'POST',
          body: JSON.stringify({ currentPassword, newPassword }),
        },
      );
      onUserUpdated(data.user);
      setCurrentPassword('');
      setNewPassword('');
      setFeedback({ type: 'ok', text: data.message });
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message || 'Unable to change password.' });
    } finally {
      setSavingPassword(false);
    }
  }

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      <div className="flex items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
            Account Settings
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Manage your public profile, email verification, password, and display preferences.
          </p>
        </div>
        <button
          type="button"
          onClick={onLogout}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-red-500/40 text-red-500 hover:bg-red-500/10 text-sm font-semibold cursor-pointer"
        >
          <LogOut className="w-4 h-4" />
          Log Out
        </button>
      </div>

      {feedback && (
        <div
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
        </div>
      )}

      {/* Profile Settings */}
      <form
        onSubmit={handleSaveProfile}
        className="bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4"
      >
        <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
          Public Profile & Appearance
        </h2>

        <div className="grid sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
              Public Nickname (7-day change cooldown)
            </label>
            <input
              type="text"
              disabled={currentUser.role === 'OWNER'}
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 text-sm disabled:opacity-60"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
              Profile Picture URL
            </label>
            <input
              type="text"
              value={avatarUrl}
              onChange={(e) => setAvatarUrl(e.target.value)}
              placeholder="https://..."
              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 text-sm"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
            Biography
          </label>
          <textarea
            rows={2}
            maxLength={280}
            value={bio}
            onChange={(e) => setBio(e.target.value)}
            placeholder="Tell the community about your predictions..."
            className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 text-sm"
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4 pt-2">
          <label className="inline-flex items-center gap-2.5 text-sm text-slate-700 dark:text-slate-200 cursor-pointer">
            <input
              type="checkbox"
              checked={profilePublic}
              onChange={(e) => setProfilePublic(e.target.checked)}
              className="h-4 w-4 accent-[#8B5CF6]"
            />
            Show profile on public leaderboards
          </label>

          <button
            type="button"
            onClick={onToggleTheme}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold cursor-pointer"
          >
            {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            Theme: {theme === 'dark' ? 'Dark Mode' : 'Light Mode'}
          </button>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={savingProfile}
            className="px-5 py-2.5 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] text-white text-sm font-semibold cursor-pointer"
          >
            {savingProfile ? 'Saving...' : 'Save Profile'}
          </button>
        </div>
      </form>

      {/* Email Management */}
      <form
        onSubmit={handleChangeEmail}
        className="bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4"
      >
        <div className="flex items-center justify-between gap-4">
          <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
            Private Email Address
          </h2>
          <span
            className={`text-xs font-semibold ${
              currentUser.emailVerified ? 'text-emerald-500' : 'text-amber-400'
            }`}
          >
            {currentUser.emailVerified ? 'Verified' : 'Unverified'}
          </span>
        </div>

        <div className="grid sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
              Email Address
            </label>
            <input
              type="email"
              required
              value={newEmail}
              onChange={(e) => setNewEmail(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
              Current Password (to confirm)
            </label>
            <input
              type="password"
              value={emailPassword}
              onChange={(e) => setEmailPassword(e.target.value)}
              placeholder="Enter current password"
              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 text-sm"
            />
          </div>
        </div>
        <div className="flex justify-end">
          <button
            type="submit"
            disabled={savingEmail}
            className="px-5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-sm font-semibold cursor-pointer"
          >
            {savingEmail ? 'Updating...' : 'Update Email'}
          </button>
        </div>
      </form>

      {/* Password Management */}
      <form
        onSubmit={handleChangePassword}
        className="bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4"
      >
        <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
          Change Password
        </h2>
        <div className="grid sm:grid-cols-2 gap-4">
          <input
            type="password"
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
            placeholder="Current password"
            className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 text-sm"
          />
          <input
            type="password"
            required
            minLength={8}
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            placeholder="New password (min 8 chars)"
            className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 text-sm"
          />
        </div>
        <div className="flex justify-end">
          <button
            type="submit"
            disabled={savingPassword}
            className="px-5 py-2.5 rounded-xl bg-[#3B82F6] hover:bg-blue-500 text-white text-sm font-semibold cursor-pointer"
          >
            {savingPassword ? 'Updating...' : 'Update Password'}
          </button>
        </div>
      </form>
    </div>
  );
}
