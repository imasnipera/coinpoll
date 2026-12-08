import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import {
  Activity,
  AlertCircle,
  BarChart3,
  Bell,
  Bot,
  CheckCircle2,
  Clock,
  Compass,
  Crown,
  Gift,
  History,
  Home,
  Layers,
  Lock,
  Menu,
  MessageSquare,
  Moon,
  PlusCircle,
  Search,
  Settings as SettingsIcon,
  ShoppingBag,
  Sun,
  Swords,
  Trophy,
  User as UserIcon,
  UserCheck,
  UserCog,
  UserPlus,
  Users,
  Vote,
  Wallet,
  X,
} from 'lucide-react';
import {
  apiFetch,
  getSessionToken,
  rememberSessionInMemory,
  removeSessionInMemory,
  setSessionToken,
  updateInMemoryUser,
} from './lib/api';
import { formatCompactCoins, formatDateTime } from './lib/format';
import type {
  AuthUser,
  NavSection,
  NotificationItem,
  PollItem,
  SearchedUserItem,
  WalletSummary,
} from './types/coinpoll';
import { AccountView } from './components/AccountView';
import { ArenaView } from './components/ArenaView';
import { CoinIcon, CoinPollLogo, RoleAndVerifiedBadges, UserAvatar } from './components/BrandMark';
import { CoinShopView } from './components/CoinShopView';
import { CreatePollView } from './components/CreatePollView';
import { CryptoWalletView } from './components/CryptoWalletView';
import { FriendsView } from './components/FriendsView';
import { GiveawayView } from './components/GiveawayView';
import { GlobalChatDrawer } from './components/GlobalChatDrawer';
import { LeaderboardView } from './components/LeaderboardView';
import { MarketView } from './components/MarketView';
import { OwnerAdminView } from './components/OwnerAdminView';
import { PollCard } from './components/PollCard';
import { PollDetailModal } from './components/PollDetailModal';
import { PolymarketView } from './components/PolymarketView';
import { PublicProfileView, SettingsView } from './components/ProfileAndSettingsView';
import { UserBotsView } from './components/UserBotsView';
import { WalletAndSendView } from './components/WalletAndSendView';
import { WelcomeAndAuth } from './components/WelcomeAndAuth';

const CATEGORIES = [
  'All',
  'Food',
  'Gaming',
  'Technology',
  'Sports',
  'Entertainment',
  'Lifestyle',
  'Music',
  'General',
];

const HOME_SECTIONS = [
  { id: 'trending', label: 'Trending Polls' },
  { id: 'following', label: 'Following' },
  { id: 'new', label: 'New Polls' },
  { id: 'popular', label: 'Popular Polls' },
  { id: 'ending', label: 'Ending Soon' },
  { id: 'recommended', label: 'Recommended Polls' },
] as const;

export default function App() {
  const [theme, setTheme] = useState<'dark' | 'light'>('dark');
  const [booting, setBooting] = useState(true);
  const [currentUser, setCurrentUser] = useState<AuthUser | null>(null);
  const [ownerSetupStatus, setOwnerSetupStatus] = useState<{
    needsClaim: boolean;
    ownerEmail: string;
  } | null>(null);

  // URL tokens
  const [initialAuthView, setInitialAuthView] = useState<'welcome' | 'login' | 'register' | 'reset'>('welcome');
  const [resetTokenFromUrl, setResetTokenFromUrl] = useState('');
  const [previewVerifyUrl, setPreviewVerifyUrl] = useState<string | null>(null);
  const [bannerMessage, setBannerMessage] = useState<string | null>(null);
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Navigation & layout
  const [nav, setNav] = useState<NavSection>('home');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [viewingProfileUsername, setViewingProfileUsername] = useState<string | null>(null);
  const [sendRecipient, setSendRecipient] = useState<string | null>(null);

  // Polls state
  const [homeTab, setHomeTab] = useState<'trending' | 'following' | 'new' | 'popular' | 'ending' | 'recommended'>(
    'trending',
  );
  const [exploreTab, setExploreTab] = useState<'all' | 'saved'>('all');
  const [categoryFilter, setCategoryFilter] = useState('All');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'OPEN' | 'CLOSED'>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [searchFilterMode, setSearchFilterMode] = useState<'all' | 'polls' | 'people'>('all');
  const [peopleSearchResults, setPeopleSearchResults] = useState<SearchedUserItem[]>([]);
  const [searchingPeople, setSearchingPeople] = useState(false);
  const [searchDropdownOpen, setSearchDropdownOpen] = useState(false);
  const [pendingFriendRequestsCount, setPendingFriendRequestsCount] = useState(0);
  const [friendsInitialTab, setFriendsInitialTab] = useState<
    'friends' | 'requests' | 'find' | 'following' | 'followers'
  >('friends');
  const searchBoxRef = useRef<HTMLDivElement | null>(null);
  const [polls, setPolls] = useState<PollItem[]>([]);
  const [loadingPolls, setLoadingPolls] = useState(false);
  const [activePollId, setActivePollId] = useState<number | null>(null);

  // Notifications
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [notifOpen, setNotifOpen] = useState(false);

  // Global Chat right-side drawer (open by default on wide desktop, dismissible anytime)
  const [chatOpen, setChatOpen] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1280 : true,
  );
  const [chatUnread, setChatUnread] = useState(0);
  const [chatOnlineCount, setChatOnlineCount] = useState(1);

  // Report Modal
  const [reportTarget, setReportTarget] = useState<{
    targetType: 'POLL' | 'COMMENT' | 'USER';
    targetId: number;
  } | null>(null);
  const [reportReason, setReportReason] = useState('Spam or manipulation');
  const [reportDetails, setReportDetails] = useState('');

  // Mandatory password change modal
  const [forceNewPw, setForceNewPw] = useState('');
  const [forceCurrentPw, setForceCurrentPw] = useState('');
  const [changingForcedPw, setChangingForcedPw] = useState(false);

  // Sync Tailwind dark class on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [theme]);

  const showToast = useCallback((type: 'ok' | 'err', text: string) => {
    setToast({ type, text });
    setTimeout(() => {
      setToast((curr) => (curr?.text === text ? null : curr));
    }, 4500);
  }, []);

  const refreshMe = useCallback(async () => {
    try {
      const data = await apiFetch<{
        user: AuthUser;
        token?: string;
        previewVerificationUrl?: string;
      }>('/api/auth/me');
      setCurrentUser(data.user);
      const activeToken = data.token || getSessionToken();
      if (data.token) {
        setSessionToken(data.token);
      }
      if (activeToken) {
        rememberSessionInMemory(data.user, activeToken);
      }
      if (data.user.themePreference === 'light' || data.user.themePreference === 'dark') {
        setTheme(data.user.themePreference);
      }
      if (data.previewVerificationUrl) {
        setPreviewVerifyUrl(data.previewVerificationUrl);
      }
    } catch {
      // Not signed in
    }
  }, []);

  const loadNotifications = useCallback(async () => {
    try {
      const data = await apiFetch<{ unreadCount: number; notifications: NotificationItem[] }>(
        '/api/notifications',
      );
      setUnreadCount(data.unreadCount);
      setNotifications(data.notifications);
    } catch {
      // ignore
    }
  }, []);

  // Initial app boot: check URL tokens (verifyToken, resetToken, poll), owner setup, and Remember Me session
  useEffect(() => {
    async function boot() {
      const params = new URLSearchParams(window.location.search);
      const verifyToken = params.get('verifyToken');
      const resetToken = params.get('resetToken');
      const pollParam = params.get('poll');

      if (pollParam && /^\d+$/.test(pollParam)) {
        setActivePollId(Number(pollParam));
      }

      if (resetToken) {
        setResetTokenFromUrl(resetToken);
        setInitialAuthView('reset');
        window.history.replaceState({}, '', '/');
      }

      try {
        const ownerStatus = await apiFetch<{ needsClaim: boolean; ownerEmail: string }>(
          '/api/auth/owner-setup-status',
        );
        setOwnerSetupStatus(ownerStatus);
      } catch {
        // ignore
      }

      if (verifyToken) {
        try {
          const verified = await apiFetch<{
            token: string;
            user: AuthUser;
            message: string;
          }>('/api/auth/verify-email', {
            method: 'POST',
            body: JSON.stringify({ token: verifyToken }),
          });
          setSessionToken(verified.token);
          rememberSessionInMemory(verified.user, verified.token);
          setCurrentUser(verified.user);
          setPreviewVerifyUrl(null);
          setBannerMessage(verified.message);
          window.history.replaceState({}, '', '/');
          setBooting(false);
          return;
        } catch (err: any) {
          showToast('err', err.message || 'Email verification failed.');
          window.history.replaceState({}, '', '/');
        }
      }

      await refreshMe();
      setBooting(false);
    }
    boot();
  }, [refreshMe, showToast]);

  const loadPolls = useCallback(async () => {
    if (!currentUser) return;
    setLoadingPolls(true);
    try {
      const tabParam =
        nav === 'home'
          ? homeTab
          : nav === 'my-polls'
            ? 'mine'
            : exploreTab === 'saved'
              ? 'saved'
              : 'all';
      const qs = new URLSearchParams({
        tab: tabParam,
        category: categoryFilter,
        status: statusFilter,
        search: searchQuery,
      });
      const data = await apiFetch<{ polls: PollItem[] }>(`/api/polls?${qs.toString()}`);
      setPolls(data.polls);
    } catch (err: any) {
      showToast('err', err.message || 'Unable to load polls.');
    } finally {
      setLoadingPolls(false);
    }
  }, [currentUser, nav, homeTab, exploreTab, categoryFilter, statusFilter, searchQuery, showToast]);

  useEffect(() => {
    if (currentUser && (nav === 'home' || nav === 'explore' || nav === 'my-polls')) {
      loadPolls();
    }
  }, [currentUser, nav, loadPolls]);

  useEffect(() => {
    if (currentUser) {
      loadNotifications();
    }
  }, [currentUser, loadNotifications]);

  const refreshFriendRequestsCount = useCallback(async () => {
    if (!currentUser) return;
    try {
      const data = await apiFetch<{ incomingRequests: any[] }>('/api/friends');
      setPendingFriendRequestsCount(data.incomingRequests.length);
    } catch {
      // ignore
    }
  }, [currentUser]);

  useEffect(() => {
    refreshFriendRequestsCount();
  }, [refreshFriendRequestsCount]);

  useEffect(() => {
    if (!searchQuery.trim()) {
      setPeopleSearchResults([]);
      setSearchingPeople(false);
      return;
    }

    const timer = setTimeout(async () => {
      setSearchingPeople(true);
      try {
        const res = await apiFetch<{ users: SearchedUserItem[] }>(
          `/api/users/search?q=${encodeURIComponent(searchQuery.trim())}`,
        );
        setPeopleSearchResults(res.users);
      } catch {
        setPeopleSearchResults([]);
      } finally {
        setSearchingPeople(false);
      }
    }, 200);

    return () => clearTimeout(timer);
  }, [searchQuery]);

  useEffect(() => {
    function handleOutsideClick(e: MouseEvent) {
      if (searchBoxRef.current && !searchBoxRef.current.contains(e.target as Node)) {
        setSearchDropdownOpen(false);
      }
    }
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, []);

  async function handleQuickFriendAction(targetUserId: number, currentStatus: string, friendshipId?: number) {
    try {
      if (currentStatus === 'NONE') {
        const res = await apiFetch<{ ok: boolean; status: string; friendshipId: number }>(
          '/api/friends/request',
          { method: 'POST', body: JSON.stringify({ targetUserId }) },
        );
        setPeopleSearchResults((prev) =>
          prev.map((u) => (u.id === targetUserId ? { ...u, friendshipStatus: res.status as any, friendshipId: res.friendshipId } : u)),
        );
        showToast('ok', 'Friend request sent!');
      } else if (currentStatus === 'PENDING_RECEIVED' && friendshipId) {
        await apiFetch<{ ok: boolean }>('/api/friends/respond', {
          method: 'POST',
          body: JSON.stringify({ friendshipId, action: 'ACCEPT' }),
        });
        setPeopleSearchResults((prev) =>
          prev.map((u) => (u.id === targetUserId ? { ...u, friendshipStatus: 'FRIENDS' } : u)),
        );
        showToast('ok', 'Friend request accepted!');
        refreshFriendRequestsCount();
      }
    } catch (err: any) {
      showToast('err', err.message || 'Action failed.');
    }
  }

  async function handleQuickToggleFollow(targetUserId: number) {
    try {
      const res = await apiFetch<{
        ok: boolean;
        following: boolean;
        followersCount: number;
        message: string;
      }>('/api/follows/toggle', {
        method: 'POST',
        body: JSON.stringify({ targetUserId }),
      });
      setPeopleSearchResults((prev) =>
        prev.map((u) =>
          u.id === targetUserId
            ? { ...u, isFollowing: res.following, followersCount: res.followersCount }
            : u,
        ),
      );
      showToast('ok', res.message);
      if (nav === 'home' && homeTab === 'following') {
        loadPolls();
      }
    } catch (err: any) {
      showToast('err', err.message || 'Unable to update follow status.');
    }
  }

  async function handleLogout(
    logoutAll = false,
    nextView: 'login' | 'register' = 'login',
  ) {
    await apiFetch('/api/auth/logout', {
      method: 'POST',
      body: JSON.stringify({ logoutAll }),
    }).catch(() => {});
    removeSessionInMemory(logoutAll ? undefined : currentUser?.id);
    setSessionToken(null);
    setCurrentUser(null);
    setPreviewVerifyUrl(null);
    setBannerMessage(null);
    setNav('home');
    setInitialAuthView(nextView);
  }

  async function handleVerifyTokenDirect(verifyUrl: string) {
    try {
      const u = new URL(verifyUrl);
      const token = u.searchParams.get('verifyToken');
      if (!token) return;
      const res = await apiFetch<{ token: string; user: AuthUser; message: string }>(
        '/api/auth/verify-email',
        {
          method: 'POST',
          body: JSON.stringify({ token }),
        },
      );
      setSessionToken(res.token);
      rememberSessionInMemory(res.user, res.token);
      setCurrentUser(res.user);
      setPreviewVerifyUrl(null);
      setBannerMessage(res.message);
      loadNotifications();
    } catch (err: any) {
      showToast('err', err.message || 'Verification failed.');
    }
  }

  async function handleResendVerification() {
    try {
      const res = await apiFetch<{ message: string; previewVerificationUrl?: string }>(
        '/api/auth/resend-verification',
        { method: 'POST' },
      );
      if (res.previewVerificationUrl) {
        setPreviewVerifyUrl(res.previewVerificationUrl);
      }
      showToast('ok', res.message);
    } catch (err: any) {
      showToast('err', err.message || 'Unable to resend verification email.');
    }
  }

  async function handleToggleSavePoll(pollId: number) {
    try {
      const res = await apiFetch<{ saved: boolean }>(`/api/polls/${pollId}/save`, {
        method: 'POST',
      });
      setPolls((prev) =>
        prev.map((p) => (p.id === pollId ? { ...p, isSaved: res.saved } : p)),
      );
      showToast('ok', res.saved ? 'Poll saved to bookmarks.' : 'Removed from saved polls.');
    } catch (err: any) {
      showToast('err', err.message);
    }
  }

  function handleSharePoll(poll: PollItem) {
    const shareUrl = `${window.location.origin}/?poll=${poll.id}`;
    if (navigator.clipboard) {
      navigator.clipboard.writeText(shareUrl).catch(() => {});
    }
    showToast('ok', `Share link copied: ${shareUrl}`);
  }

  async function handleSubmitReport(e: FormEvent) {
    e.preventDefault();
    if (!reportTarget) return;
    try {
      const res = await apiFetch<{ message: string }>('/api/reports', {
        method: 'POST',
        body: JSON.stringify({
          targetType: reportTarget.targetType,
          targetId: reportTarget.targetId,
          reason: reportReason,
          details: reportDetails,
        }),
      });
      setReportTarget(null);
      setReportDetails('');
      showToast('ok', res.message);
    } catch (err: any) {
      showToast('err', err.message || 'Unable to submit report.');
    }
  }

  async function handleForcedPasswordChange(e: FormEvent) {
    e.preventDefault();
    setChangingForcedPw(true);
    try {
      const res = await apiFetch<{ user: AuthUser; message: string }>(
        '/api/auth/change-password',
        {
          method: 'POST',
          body: JSON.stringify({
            currentPassword: forceCurrentPw,
            newPassword: forceNewPw,
          }),
        },
      );
      setCurrentUser(res.user);
      setForceCurrentPw('');
      setForceNewPw('');
      showToast('ok', res.message);
    } catch (err: any) {
      showToast('err', err.message || 'Unable to update password.');
    } finally {
      setChangingForcedPw(false);
    }
  }

  async function handleMarkNotificationsRead(id?: number) {
    await apiFetch('/api/notifications/read', {
      method: 'POST',
      body: JSON.stringify(id ? { notificationId: id } : {}),
    }).catch(() => {});
    loadNotifications();
  }

  function handleWalletUpdate(wallet: WalletSummary) {
    setCurrentUser((prev) => {
      if (!prev) return prev;
      const updated = { ...prev, wallet };
      updateInMemoryUser(updated);
      return updated;
    });
  }

  function handleOpenProfile(username: string) {
    setViewingProfileUsername(username);
    setNav('profile');
    setMobileMenuOpen(false);
  }

  if (booting) {
    return (
      <div className="min-h-screen bg-[#0B0D12] flex items-center justify-center">
        <CoinPollLogo size={42} />
      </div>
    );
  }

  if (!currentUser) {
    return (
      <WelcomeAndAuth
        theme={theme}
        onToggleTheme={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
        ownerSetupStatus={ownerSetupStatus}
        initialView={initialAuthView}
        resetTokenFromUrl={resetTokenFromUrl}
        onAuthSuccess={(user, extras) => {
          setCurrentUser(user);
          if (extras?.previewVerificationUrl) {
            setPreviewVerifyUrl(extras.previewVerificationUrl);
          }
          if (extras?.welcomeMessage) {
            setBannerMessage(extras.welcomeMessage);
          }
        }}
      />
    );
  }

  const isVerifiedOwner =
    currentUser.role === 'OWNER' &&
    currentUser.emailVerified &&
    !currentUser.mustChangePassword;

  type NavItem = { id: NavSection; label: string; icon: any; ownerOnly?: boolean };
  const navGroups: Array<{ title: string; items: NavItem[] }> = [
    {
      title: 'Community',
      items: [
        { id: 'home', label: 'Home Feed', icon: Home },
        { id: 'explore', label: 'Explore Polls', icon: Compass },
        { id: 'create', label: 'Create Poll', icon: PlusCircle },
        { id: 'my-polls', label: 'My Polls', icon: Vote },
        { id: 'friends', label: 'Friends', icon: Users },
        { id: 'leaderboard', label: 'Leaderboard', icon: Trophy },
      ],
    },
    {
      title: 'Markets & Games',
      items: [
        { id: 'polymarket', label: 'Polymarket', icon: BarChart3 },
        { id: 'arena', label: 'Coin Arena', icon: Swords },
        { id: 'market', label: 'Market Sim', icon: Activity },
      ],
    },
    {
      title: 'Economy & Bots',
      items: [
        { id: 'wallet', label: 'Coin Wallet', icon: Wallet },
        { id: 'crypto-wallet', label: 'Crypto Wallet', icon: Layers },
        { id: 'coin-shop', label: 'Coin Shop', icon: ShoppingBag },
        { id: 'bots', label: 'Personal Bots', icon: Bot },
        { id: 'giveaway', label: 'Giveaway', icon: Gift },
        { id: 'transactions', label: 'Transactions', icon: History },
      ],
    },
    {
      title: 'Account',
      items: [
        { id: 'profile', label: 'Profile', icon: UserIcon },
        { id: 'account', label: 'Account', icon: UserCog },
        { id: 'settings', label: 'Settings', icon: SettingsIcon },
        ...(isVerifiedOwner
          ? [{ id: 'owner-admin' as NavSection, label: 'Owner Admin', icon: Crown, ownerOnly: true }]
          : []),
      ],
    },
  ];

  return (
    <MotionConfig reducedMotion="user">
    <div className="min-h-screen bg-[#F8FAFC] dark:bg-[#0B0D12] text-slate-900 dark:text-slate-100 flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 border-r border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0B0D12] z-30">
        <div className="px-6 py-5 border-b border-slate-200 dark:border-slate-800/80">
          <button
            type="button"
            onClick={() => setNav('home')}
            className="cursor-pointer text-left"
          >
            <CoinPollLogo size={32} />
          </button>
        </div>

        <nav className="flex-1 px-3 py-4 space-y-5 overflow-y-auto">
          {navGroups.map((group) => (
            <div key={group.title} className="space-y-1">
              <div className="px-3.5 pb-1 text-[11px] font-medium text-slate-400 dark:text-slate-500">
                {group.title}
              </div>
              {group.items.map((item) => {
                const Icon = item.icon;
                const active = nav === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      if (item.id === 'profile') {
                        setViewingProfileUsername(currentUser.username);
                      }
                      if (item.id === 'friends') {
                        setFriendsInitialTab(pendingFriendRequestsCount > 0 ? 'requests' : 'friends');
                      }
                      setNav(item.id);
                    }}
                    className={`relative w-full flex items-center gap-3 px-3.5 py-2 rounded-xl text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
                      active
                        ? 'text-[#8B5CF6] font-semibold'
                        : item.ownerOnly
                          ? 'text-amber-400 hover:bg-amber-500/10'
                          : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#151922]'
                    }`}
                  >
                    {active && (
                      <motion.span
                        layoutId="sidebarActiveNav"
                        transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                        className="absolute inset-0 rounded-xl bg-[#8B5CF6]/15"
                      />
                    )}
                    <Icon className="w-4 h-4 shrink-0 relative z-10" />
                    <span className="relative z-10 flex-1 text-left">{item.label}</span>
                    {item.id === 'friends' && pendingFriendRequestsCount > 0 && (
                      <span className="relative z-10 min-w-5 h-5 px-1.5 rounded-full bg-[#8B5CF6] text-white text-[10px] font-mono font-bold flex items-center justify-center">
                        {pendingFriendRequestsCount > 9 ? '9+' : pendingFriendRequestsCount}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          ))}
        </nav>

        <div className="p-4 border-t border-slate-200 dark:border-slate-800/80">
          <div className="text-[11px] text-slate-400 leading-relaxed">
            Your Opinion. Your Coins. Your Poll.
          </div>
        </div>
      </aside>

      {/* Mobile Drawer */}
      <AnimatePresence>
        {mobileMenuOpen && (
          <div className="fixed inset-0 z-50 lg:hidden flex">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.16 }}
              className="fixed inset-0 bg-black/60"
              onClick={() => setMobileMenuOpen(false)}
            />
            <motion.aside
              initial={{ x: '-100%' }}
              animate={{ x: 0 }}
              exit={{ x: '-100%' }}
              transition={{ type: 'spring', stiffness: 360, damping: 34 }}
              className="relative w-72 max-w-[85vw] bg-white dark:bg-[#0B0D12] border-r border-slate-200 dark:border-slate-800 flex flex-col z-10"
            >
              <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                <CoinPollLogo size={30} />
                <button
                  type="button"
                  onClick={() => setMobileMenuOpen(false)}
                  className="p-2 rounded-lg text-slate-400"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <nav className="flex-1 p-3 space-y-4 overflow-y-auto">
                {navGroups.map((group) => (
                  <div key={group.title} className="space-y-1">
                    <div className="px-3.5 pb-1 text-[11px] font-medium text-slate-400 dark:text-slate-500">
                      {group.title}
                    </div>
                    {group.items.map((item) => {
                      const Icon = item.icon;
                      const active = nav === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => {
                            if (item.id === 'profile') {
                              setViewingProfileUsername(currentUser.username);
                            }
                            if (item.id === 'friends') {
                              setFriendsInitialTab(pendingFriendRequestsCount > 0 ? 'requests' : 'friends');
                            }
                            setNav(item.id);
                            setMobileMenuOpen(false);
                          }}
                          className={`w-full flex items-center gap-3 px-3.5 py-2 rounded-xl text-sm font-medium cursor-pointer ${
                            active
                              ? 'bg-[#8B5CF6]/15 text-[#8B5CF6] font-semibold'
                              : item.ownerOnly
                                ? 'text-amber-400'
                                : 'text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          <Icon className="w-4 h-4 shrink-0" />
                          <span className="flex-1 text-left">{item.label}</span>
                          {item.id === 'friends' && pendingFriendRequestsCount > 0 && (
                            <span className="min-w-5 h-5 px-1.5 rounded-full bg-[#8B5CF6] text-white text-[10px] font-mono font-bold flex items-center justify-center">
                              {pendingFriendRequestsCount > 9 ? '9+' : pendingFriendRequestsCount}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                ))}
              </nav>
            </motion.aside>
          </div>
        )}
      </AnimatePresence>

      {/* Main Content Shell */}
      <div className="flex-1 lg:pl-64 flex flex-col min-w-0">
        {/* Top Bar */}
        <header className="sticky top-0 z-20 bg-white/90 dark:bg-[#0B0D12]/90 backdrop-blur-md border-b border-slate-200 dark:border-slate-800/80 px-4 sm:px-6 py-3 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 flex-1 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 rounded-lg border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 cursor-pointer"
              aria-label="Open navigation menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="lg:hidden">
              <CoinPollLogo size={26} showWordmark={false} />
            </div>
            <div ref={searchBoxRef} className="relative flex-1 max-w-md">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={searchQuery}
                onFocus={() => setSearchDropdownOpen(true)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    setSearchDropdownOpen(false);
                  }
                }}
                onChange={(e) => {
                  const val = e.target.value;
                  setSearchQuery(val);
                  setSearchDropdownOpen(true);
                  if (searchFilterMode === 'polls' && nav !== 'home' && nav !== 'explore') {
                    setNav('explore');
                  }
                }}
                placeholder={
                  searchFilterMode === 'people'
                    ? 'Search people by nickname or bio...'
                    : 'Search polls or people...'
                }
                className="w-full pl-10 pr-24 py-2 rounded-xl bg-slate-100 dark:bg-[#151922] border border-slate-200 dark:border-slate-800 text-sm focus:outline-none focus:border-[#8B5CF6]"
              />

              {/* Quick mode toggle inside search bar */}
              <div className="absolute right-1.5 top-1/2 -translate-y-1/2 flex items-center gap-0.5 bg-white dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 rounded-lg p-0.5">
                {(['all', 'people', 'polls'] as const).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => {
                      setSearchFilterMode(mode);
                      setSearchDropdownOpen(true);
                      if (mode === 'polls' && nav !== 'home' && nav !== 'explore') {
                        setNav('explore');
                      }
                    }}
                    className={`px-1.5 py-0.5 rounded-md text-[10px] font-semibold capitalize transition-colors cursor-pointer ${
                      searchFilterMode === mode
                        ? 'bg-[#8B5CF6] text-white'
                        : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {mode}
                  </button>
                ))}
              </div>

              {/* Live People Search Dropdown */}
              {searchDropdownOpen && searchQuery.trim().length > 0 && searchFilterMode !== 'polls' && (
                <div className="absolute left-0 right-0 mt-2 bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl overflow-hidden z-40">
                  <div className="px-3.5 py-2 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                      <Users className="w-3.5 h-3.5 text-[#8B5CF6]" />
                      People Search
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setSearchDropdownOpen(false);
                        setFriendsInitialTab('find');
                        setNav('friends');
                      }}
                      className="text-[11px] font-semibold text-[#8B5CF6] hover:underline cursor-pointer"
                    >
                      Open People Directory
                    </button>
                  </div>

                  <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/70">
                    {searchingPeople ? (
                      <div className="p-4 text-center text-xs text-slate-500">Searching users...</div>
                    ) : peopleSearchResults.filter((u) => u.id !== currentUser.id).length === 0 ? (
                      <div className="p-4 text-center text-xs text-slate-500">
                        No people found matching &quot;{searchQuery.trim()}&quot;
                      </div>
                    ) : (
                      peopleSearchResults
                        .filter((u) => u.id !== currentUser.id)
                        .slice(0, 8)
                        .map((u) => (
                          <div
                            key={u.id}
                            className="px-3.5 py-2.5 flex items-center justify-between gap-2.5 hover:bg-slate-50 dark:hover:bg-[#0B0D12]/60"
                          >
                            <button
                              type="button"
                              onClick={() => {
                                setSearchDropdownOpen(false);
                                handleOpenProfile(u.username);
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

                            <div className="shrink-0 flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => handleQuickToggleFollow(u.id)}
                                className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold transition-colors cursor-pointer ${
                                  u.isFollowing
                                    ? 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-red-500/10 hover:text-red-400'
                                    : 'border border-[#8B5CF6]/40 text-[#8B5CF6] hover:bg-[#8B5CF6]/10'
                                }`}
                              >
                                {u.isFollowing ? 'Following' : 'Follow'}
                              </button>
                              {u.friendshipStatus === 'FRIENDS' ? (
                                <span className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-emerald-500/10 text-emerald-500 text-[11px] font-semibold">
                                  <UserCheck className="w-3 h-3" />
                                  Friends
                                </span>
                              ) : u.friendshipStatus === 'PENDING_SENT' ? (
                                <span className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-500 text-[11px] font-semibold">
                                  <Clock className="w-3 h-3" />
                                  Sent
                                </span>
                              ) : u.friendshipStatus === 'PENDING_RECEIVED' ? (
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleQuickFriendAction(u.id, u.friendshipStatus, u.friendshipId)
                                  }
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-500 hover:bg-emerald-600 text-white text-[11px] font-semibold cursor-pointer"
                                >
                                  <UserCheck className="w-3 h-3" />
                                  Accept
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleQuickFriendAction(u.id, u.friendshipStatus, u.friendshipId)
                                  }
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#8B5CF6] hover:bg-[#7C3AED] text-white text-[11px] font-semibold cursor-pointer"
                                >
                                  <UserPlus className="w-3 h-3" />
                                  Add
                                </button>
                              )}
                            </div>
                          </div>
                        ))
                    )}
                  </div>

                  {nav !== 'home' && nav !== 'explore' && (
                    <button
                      type="button"
                      onClick={() => {
                        setSearchDropdownOpen(false);
                        setNav('explore');
                      }}
                      className="w-full px-3.5 py-2 bg-slate-50 dark:bg-[#0B0D12] border-t border-slate-100 dark:border-slate-800 text-left text-xs font-medium text-[#8B5CF6] hover:underline flex items-center justify-between cursor-pointer"
                    >
                      <span>Search polls for &quot;{searchQuery.trim()}&quot;</span>
                      <Search className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2.5 sm:gap-3 shrink-0">
            <button
              type="button"
              onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
              className="p-2 rounded-xl border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-[#151922] text-slate-600 dark:text-slate-300 cursor-pointer"
              aria-label="Toggle theme"
            >
              {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>

            {/* Global Chat Toggle */}
            <button
              type="button"
              onClick={() => setChatOpen((o) => !o)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-2 rounded-xl border text-xs font-semibold relative transition-colors cursor-pointer ${
                chatOpen
                  ? 'bg-[#8B5CF6]/15 border-[#8B5CF6]/50 text-[#A78BFA]'
                  : 'border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-[#151922] text-slate-600 dark:text-slate-300'
              }`}
              title={chatOpen ? 'Hide Global Chat' : `Open Global Chat (${chatOnlineCount} online)`}
              aria-label="Toggle Global Chat"
            >
              <MessageSquare className="w-4 h-4" />
              <span className="hidden sm:inline">Chat</span>
              {!chatOpen && chatUnread > 0 && (
                <span className="min-w-4 h-4 px-1 rounded-md bg-[#8B5CF6] text-white text-[10px] font-mono font-bold flex items-center justify-center">
                  {chatUnread > 9 ? '9+' : chatUnread}
                </span>
              )}
            </button>

            {/* Notifications */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setNotifOpen(!notifOpen)}
                className="p-2 rounded-xl border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-[#151922] text-slate-600 dark:text-slate-300 relative cursor-pointer"
                aria-label="Notifications"
              >
                <Bell className="w-4 h-4" />
                {unreadCount > 0 && (
                  <span className="absolute -top-1 -right-1 min-w-4 h-4 px-1 rounded-full bg-[#8B5CF6] text-white text-[10px] font-mono font-bold flex items-center justify-center">
                    {unreadCount > 9 ? '9+' : unreadCount}
                  </span>
                )}
              </button>

              {notifOpen && (
                <div className="absolute right-0 mt-2 w-80 sm:w-96 bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl shadow-xl overflow-hidden z-40">
                  <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                    <span className="font-display font-bold text-sm">Notifications</span>
                    {unreadCount > 0 && (
                      <button
                        type="button"
                        onClick={() => handleMarkNotificationsRead()}
                        className="text-xs text-[#8B5CF6] hover:underline cursor-pointer"
                      >
                        Mark all read
                      </button>
                    )}
                  </div>
                  <div className="max-h-80 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                    {notifications.length === 0 ? (
                      <div className="p-6 text-center text-xs text-slate-500">
                        No notifications yet.
                      </div>
                    ) : (
                      notifications.map((n) => (
                        <button
                          key={n.id}
                          type="button"
                          onClick={() => {
                            handleMarkNotificationsRead(n.id);
                            setNotifOpen(false);
                            if (n.linkPollId) {
                              setActivePollId(n.linkPollId);
                            } else if (n.type === 'FOLLOW') {
                              const match = n.body.match(/^@([a-zA-Z0-9_]+)/);
                              if (match?.[1]) {
                                handleOpenProfile(match[1]);
                              } else {
                                setFriendsInitialTab('followers');
                                setNav('friends');
                              }
                            } else if (n.type === 'FRIENDS') {
                              setFriendsInitialTab('requests');
                              setNav('friends');
                              refreshFriendRequestsCount();
                            }
                          }}
                          className={`w-full text-left p-3.5 hover:bg-slate-50 dark:hover:bg-[#0B0D12]/60 cursor-pointer ${
                            !n.isRead ? 'bg-[#8B5CF6]/5' : ''
                          }`}
                        >
                          <div className="text-xs font-semibold text-slate-900 dark:text-white">
                            {n.title}
                          </div>
                          <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                            {n.body}
                          </div>
                          <div className="text-[10px] text-slate-400 mt-1">
                            {formatDateTime(n.createdAt)}
                          </div>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Balance Chip */}
            <button
              type="button"
              onClick={() => setNav('wallet')}
              className="hidden sm:inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-[#151922] border border-slate-200 dark:border-slate-800 hover:border-[#8B5CF6]/50 transition-colors cursor-pointer"
              title={`Available: ${currentUser.wallet.availableBalance} coins`}
            >
              <CoinIcon className="w-4 h-4" />
              <span className="font-mono text-xs font-bold tabular-nums text-slate-900 dark:text-white">
                {formatCompactCoins(currentUser.wallet.availableBalance)}
              </span>
            </button>

            {/* User Account Button */}
            <button
              type="button"
              onClick={() => setNav('account')}
              title="Open Account, Bio/PFP & Switch Accounts"
              className="inline-flex items-center gap-2 pl-1.5 pr-2.5 py-1 rounded-xl hover:bg-slate-100 dark:hover:bg-[#151922] transition-colors cursor-pointer"
            >
              <UserAvatar
                username={currentUser.username}
                avatarUrl={currentUser.avatarUrl}
                frameKey={currentUser.equippedFrame}
                size="sm"
              />
              <span className="hidden md:inline text-sm font-medium text-slate-800 dark:text-slate-200">
                {currentUser.username}
              </span>
              <RoleAndVerifiedBadges
                role={currentUser.role}
                emailVerified={currentUser.emailVerified}
              />
            </button>
          </div>
        </header>

        {/* Verification & Welcome Banners */}
        <div className="px-4 sm:px-6 pt-4 space-y-3">
          {!currentUser.emailVerified && (
            <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/35 flex flex-wrap items-center justify-between gap-3 text-sm">
              <div className="flex items-start gap-2.5 text-amber-300">
                <Lock className="w-4 h-4 mt-0.5 shrink-0" />
                <div>
                  <span className="font-semibold">Email verification required.</span>{' '}
                  <span className="text-amber-200/80">
                    Your 500,000 starting coins are already in your wallet. Verify your email ({currentUser.email}) to unlock creating polls, voting, sending coins, and commenting.
                  </span>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {previewVerifyUrl && (
                  <button
                    type="button"
                    onClick={() => handleVerifyTokenDirect(previewVerifyUrl)}
                    className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold cursor-pointer"
                  >
                    Verify Email Now
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleResendVerification}
                  className="px-3.5 py-1.5 rounded-lg border border-amber-500/40 text-amber-300 text-xs font-semibold hover:bg-amber-500/10 cursor-pointer"
                >
                  Resend Verification Email
                </button>
                <button
                  type="button"
                  onClick={() => setNav('settings')}
                  className="px-3 py-1.5 rounded-lg text-xs text-slate-300 hover:underline cursor-pointer"
                >
                  Change Email
                </button>
              </div>
            </div>
          )}

          {bannerMessage && (
            <div className="p-4 rounded-2xl bg-emerald-500/10 border border-emerald-500/35 flex items-center justify-between gap-3 text-sm text-emerald-400">
              <div className="flex items-center gap-2.5 font-semibold">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>{bannerMessage}</span>
              </div>
              <button
                type="button"
                onClick={() => setBannerMessage(null)}
                className="p-1 text-emerald-400/70 hover:text-emerald-300 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}
        </div>

        {/* Main Viewport */}
        <main className="flex-1 p-4 sm:p-6 max-w-7xl w-full mx-auto">
          <AnimatePresence mode="wait">
          <motion.div
            key={nav}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
          >
          {(nav === 'home' || nav === 'explore' || nav === 'my-polls') && (
            <div className="space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
                    {nav === 'home'
                      ? 'CoinPoll Feed'
                      : nav === 'my-polls'
                        ? 'My Polls'
                        : 'Explore Polls'}
                  </h1>
                  <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
                    Stake virtual coins on community predictions and win proportional pool payouts.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setNav('create')}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] text-white text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap"
                >
                  <PlusCircle className="w-4 h-4" />
                  Create Poll
                </button>
              </div>

              {nav === 'home' && (
                <div className="grid md:grid-cols-3 gap-4">
                  <div className="p-5 rounded-2xl bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 flex flex-col justify-between gap-4 hover:border-emerald-500/40 transition-colors">
                    <div className="space-y-1.5">
                      <div className="text-xs text-slate-500 dark:text-slate-400">
                        120M Coins Each · Automated 24/7
                      </div>
                      <h2 className="font-display text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                        <Bot className="w-4 h-4 text-emerald-500" />
                        Personal Automation Bots
                      </h2>
                      <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                        Hire Miner, Crypto Trader, Poll Voter, and Polymarket Sniper bots that earn and trade coins on your account automatically.
                      </p>
                    </div>
                    <div className="flex items-center justify-between gap-3 pt-2 border-t border-slate-100 dark:border-slate-800/80">
                      <span className="font-mono text-xs font-semibold tabular-nums text-emerald-500">
                        {formatCompactCoins(currentUser.wallet.availableBalance)} available
                      </span>
                      <button
                        type="button"
                        onClick={() => setNav('bots')}
                        className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                      >
                        Open Bots
                      </button>
                    </div>
                  </div>

                  <div className="p-5 rounded-2xl bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 flex flex-col justify-between gap-4 hover:border-[#8B5CF6]/40 transition-colors">
                    <div className="space-y-1.5">
                      <div className="text-xs text-slate-500 dark:text-slate-400">
                        Instant Payouts · Free Coins
                      </div>
                      <h2 className="font-display text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                        <Swords className="w-4 h-4 text-[#8B5CF6]" />
                        Coin Arena
                      </h2>
                      <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                        Play Roulette, Blackjack, Chess, Mines, Dice, Hi-Lo, and Coinflip against house bots or live players.
                      </p>
                    </div>
                    <div className="flex items-center justify-between gap-3 pt-2 border-t border-slate-100 dark:border-slate-800/80">
                      <span className="text-xs text-slate-500 dark:text-slate-400">
                        8 live games
                      </span>
                      <button
                        type="button"
                        onClick={() => setNav('arena')}
                        className="px-3.5 py-2 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                      >
                        Enter Arena
                      </button>
                    </div>
                  </div>

                  <div className="p-5 rounded-2xl bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 flex flex-col justify-between gap-4 hover:border-[#3B82F6]/40 transition-colors">
                    <div className="space-y-1.5">
                      <div className="text-xs text-slate-500 dark:text-slate-400">
                        Verified · Live 3s Feed
                      </div>
                      <h2 className="font-display text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                        <Activity className="w-4 h-4 text-[#3B82F6]" />
                        Crypto &amp; Market Sim
                      </h2>
                      <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                        Trade community tokens in Crypto Wallet or predict UP/DOWN moves on PollCoin (PTC), EthosMint (ETM) &amp; more.
                      </p>
                    </div>
                    <div className="flex items-center justify-between gap-3 pt-2 border-t border-slate-100 dark:border-slate-800/80">
                      <span className="text-xs text-slate-500 dark:text-slate-400">
                        Up to 2x predictions
                      </span>
                      <button
                        type="button"
                        onClick={() => setNav('market')}
                        className="px-3.5 py-2 rounded-xl bg-[#3B82F6] hover:bg-blue-500 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                      >
                        Open Market
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* Section / Filter Controls */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                {nav === 'home' ? (
                  <div className="flex flex-wrap items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-[#151922] border border-slate-200 dark:border-slate-800">
                    {HOME_SECTIONS.map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => setHomeTab(s.id)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                          homeTab === s.id
                            ? 'bg-[#8B5CF6] text-white'
                            : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                        }`}
                      >
                        {s.label}
                      </button>
                    ))}
                  </div>
                ) : nav === 'explore' ? (
                  <div className="flex items-center gap-2">
                    <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-[#151922] border border-slate-200 dark:border-slate-800">
                      <button
                        type="button"
                        onClick={() => setExploreTab('all')}
                        className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                          exploreTab === 'all' ? 'bg-[#8B5CF6] text-white' : 'text-slate-500'
                        }`}
                      >
                        All Polls
                      </button>
                      <button
                        type="button"
                        onClick={() => setExploreTab('saved')}
                        className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                          exploreTab === 'saved' ? 'bg-[#8B5CF6] text-white' : 'text-slate-500'
                        }`}
                      >
                        Saved Polls
                      </button>
                    </div>
                    <select
                      value={statusFilter}
                      onChange={(e) => setStatusFilter(e.target.value as any)}
                      className="px-3 py-2 rounded-xl bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 text-xs font-medium"
                    >
                      <option value="ALL">All Status</option>
                      <option value="OPEN">Open Only</option>
                      <option value="CLOSED">Closed Only</option>
                    </select>
                  </div>
                ) : (
                  <div />
                )}

                {/* Categories */}
                <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                  {CATEGORIES.map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setCategoryFilter(cat)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
                        categoryFilter === cat
                          ? 'bg-[#3B82F6] text-white'
                          : 'bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700'
                      }`}
                    >
                      {cat}
                    </button>
                  ))}
                </div>
              </div>

              {/* Polls Grid */}
              {loadingPolls ? (
                <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-5">
                  {[1, 2, 3].map((i) => (
                    <div
                      key={i}
                      className="h-72 rounded-2xl bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 animate-pulse"
                    />
                  ))}
                </div>
              ) : polls.length === 0 ? (
                <div className="bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl p-12 text-center">
                  <p className="font-display text-lg font-semibold text-slate-900 dark:text-white">
                    No matching polls found
                  </p>
                  <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
                    Try adjusting your category filter or start a new poll for the community.
                  </p>
                  <button
                    type="button"
                    onClick={() => setNav('create')}
                    className="mt-5 px-5 py-2.5 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] text-white text-sm font-semibold cursor-pointer"
                  >
                    Create First Poll
                  </button>
                </div>
              ) : (
                <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-5">
                  {polls.map((poll) => (
                    <PollCard
                      key={poll.id}
                      poll={poll}
                      onOpenPoll={(id) => setActivePollId(id)}
                      onOpenProfile={handleOpenProfile}
                      onToggleSave={handleToggleSavePoll}
                      onShare={handleSharePoll}
                      onReport={(id) => setReportTarget({ targetType: 'POLL', targetId: id })}
                    />
                  ))}
                </div>
              )}
            </div>
          )}

          {nav === 'create' && (
            <CreatePollView
              currentUser={currentUser}
              onCreated={(poll) => {
                showToast('ok', 'Poll published!');
                setNav('home');
                setActivePollId(poll.id);
              }}
            />
          )}

          {nav === 'polymarket' && (
            <PolymarketView
              currentUser={currentUser}
              onWalletUpdate={handleWalletUpdate}
              onRefreshCurrentUser={refreshMe}
              onOpenProfile={handleOpenProfile}
            />
          )}

          {nav === 'friends' && (
            <FriendsView
              currentUser={currentUser}
              initialTab={friendsInitialTab}
              onOpenProfile={handleOpenProfile}
              onOpenSendCoins={(targetUsername) => {
                setSendRecipient(targetUsername);
                setNav('wallet');
              }}
              onFriendsUpdated={refreshFriendRequestsCount}
            />
          )}

          {nav === 'leaderboard' && (
            <LeaderboardView onOpenProfile={handleOpenProfile} />
          )}

          {(nav === 'wallet' || nav === 'transactions') && (
            <WalletAndSendView
              mode={nav}
              currentUser={currentUser}
              initialRecipient={sendRecipient}
              onWalletUpdate={handleWalletUpdate}
              onOpenProfile={handleOpenProfile}
            />
          )}

          {nav === 'crypto-wallet' && (
            <CryptoWalletView
              currentUser={currentUser}
              onWalletUpdate={handleWalletUpdate}
              onRefreshCurrentUser={refreshMe}
              onOpenProfile={handleOpenProfile}
            />
          )}

          {nav === 'coin-shop' && (
            <CoinShopView
              currentUser={currentUser}
              onUserUpdated={(u) => {
                setCurrentUser(u);
                updateInMemoryUser(u);
              }}
              onBackHome={() => setNav('home')}
            />
          )}

          {nav === 'giveaway' && (
            <GiveawayView
              currentUser={currentUser}
              onUserUpdated={(u) => {
                setCurrentUser(u);
                updateInMemoryUser(u);
              }}
              onBackHome={() => setNav('home')}
              onOpenOwnerAdmin={() => setNav('owner-admin')}
            />
          )}

          {nav === 'bots' && (
            <UserBotsView
              currentUser={currentUser}
              onUserUpdated={(u) => {
                setCurrentUser(u);
                updateInMemoryUser(u);
              }}
              onBackHome={() => setNav('home')}
            />
          )}

          {nav === 'arena' && (
            <ArenaView
              currentUser={currentUser}
              onWalletUpdate={handleWalletUpdate}
              onRefreshCurrentUser={refreshMe}
              onBackHome={() => setNav('home')}
            />
          )}

          {nav === 'market' && (
            <MarketView
              currentUser={currentUser}
              onWalletUpdate={handleWalletUpdate}
              onRefreshCurrentUser={refreshMe}
              onBackHome={() => setNav('home')}
            />
          )}

          {nav === 'profile' && (
            <PublicProfileView
              username={viewingProfileUsername || currentUser.username}
              currentUser={currentUser}
              onOpenPoll={(id) => setActivePollId(id)}
              onReportUser={(uid) => setReportTarget({ targetType: 'USER', targetId: uid })}
              onSendCoins={(targetUsername) => {
                setSendRecipient(targetUsername);
                setNav('wallet');
              }}
              onOpenProfile={handleOpenProfile}
              onOpenCryptoWallet={() => setNav('crypto-wallet')}
              onProfileUpdated={(nextUsername) => {
                if (nextUsername) {
                  setViewingProfileUsername(nextUsername);
                }
                refreshMe();
              }}
            />
          )}

          {nav === 'account' && (
            <AccountView
              currentUser={currentUser}
              onUserUpdated={(u) => {
                setCurrentUser(u);
                updateInMemoryUser(u);
              }}
              onSwitchAccountSuccess={(u, token, previewUrl) => {
                setSessionToken(token);
                setCurrentUser(u);
                setPreviewVerifyUrl(previewUrl || null);
                setBannerMessage(null);
                if (u.themePreference === 'light' || u.themePreference === 'dark') {
                  setTheme(u.themePreference);
                }
                loadNotifications();
                showToast('ok', `Switched account to ${u.username}.`);
              }}
              onOpenPublicProfile={handleOpenProfile}
              onOpenCryptoWallet={() => setNav('crypto-wallet')}
              onOpenSettings={() => setNav('settings')}
              onLogout={(logoutAll) => handleLogout(Boolean(logoutAll), 'login')}
              onCreateNewAccount={() => handleLogout(false, 'register')}
            />
          )}

          {nav === 'settings' && (
            <SettingsView
              currentUser={currentUser}
              theme={theme}
              onToggleTheme={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
              onUserUpdated={(u, previewUrl) => {
                setCurrentUser(u);
                updateInMemoryUser(u);
                if (previewUrl) setPreviewVerifyUrl(previewUrl);
              }}
              onLogout={() => handleLogout(false, 'login')}
            />
          )}

          {nav === 'owner-admin' && (
            <OwnerAdminView
              currentUser={currentUser}
              onRefreshCurrentUser={refreshMe}
              onOpenProfile={handleOpenProfile}
            />
          )}
          </motion.div>
          </AnimatePresence>
        </main>
      </div>

      {/* Collapsible Right-Side Global Chat */}
      <GlobalChatDrawer
        open={chatOpen}
        currentUser={currentUser}
        onClose={() => setChatOpen(false)}
        onOpenProfile={handleOpenProfile}
        onUnreadChange={setChatUnread}
        onOnlineCountChange={setChatOnlineCount}
      />

      {!chatOpen && (
        <button
          type="button"
          onClick={() => setChatOpen(true)}
          className="fixed right-0 top-1/2 -translate-y-1/2 z-30 hidden sm:flex items-center gap-1.5 px-2.5 py-3 rounded-l-xl bg-white dark:bg-[#151922] border border-r-0 border-slate-200 dark:border-slate-800 shadow-lg hover:border-[#8B5CF6]/60 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
          title="Open Global Chat"
        >
          <MessageSquare className="w-4 h-4 text-[#8B5CF6]" />
          <span className="font-mono text-[11px]">{chatOnlineCount}</span>
          {chatUnread > 0 && (
            <span className="w-2 h-2 rounded-full bg-[#8B5CF6]" />
          )}
        </button>
      )}

      {/* Poll Detail & Voting Modal */}
      {activePollId !== null && (
        <PollDetailModal
          pollId={activePollId}
          currentUser={currentUser}
          onClose={() => setActivePollId(null)}
          onWalletUpdate={handleWalletUpdate}
          onPollUpdated={(updated) =>
            setPolls((prev) => prev.map((p) => (p.id === updated.id ? updated : p)))
          }
          onOpenProfile={handleOpenProfile}
          onShare={handleSharePoll}
          onReport={(targetType, targetId) => setReportTarget({ targetType, targetId })}
        />
      )}

      {/* Report Modal */}
      {reportTarget && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <form
            onSubmit={handleSubmitReport}
            className="w-full max-w-md bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-lg font-bold">
                Report {reportTarget.targetType.toLowerCase()}
              </h3>
              <button
                type="button"
                onClick={() => setReportTarget(null)}
                className="p-1 text-slate-400 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <select
              value={reportReason}
              onChange={(e) => setReportReason(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 text-sm"
            >
              <option>Spam or manipulation</option>
              <option>Harassment or abuse</option>
              <option>Impersonation or scam</option>
              <option>Inappropriate content</option>
            </select>
            <textarea
              rows={3}
              value={reportDetails}
              onChange={(e) => setReportDetails(e.target.value)}
              placeholder="Optional additional context..."
              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 text-sm"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setReportTarget(null)}
                className="px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-sm cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-white text-sm font-semibold cursor-pointer"
              >
                Submit Report
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Mandatory First-Login Password Change Modal */}
      {currentUser.mustChangePassword && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleForcedPasswordChange}
            className="w-full max-w-md bg-white dark:bg-[#151922] border border-amber-500/40 rounded-2xl p-6 space-y-4"
          >
            <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white">
              Password Update Required
            </h2>
            <p className="text-sm text-slate-500 dark:text-slate-400">
              For security, please replace your initial password before continuing.
            </p>
            <input
              type="password"
              required
              value={forceCurrentPw}
              onChange={(e) => setForceCurrentPw(e.target.value)}
              placeholder="Current password"
              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 text-sm"
            />
            <input
              type="password"
              required
              minLength={currentUser.role === 'OWNER' ? 10 : 8}
              value={forceNewPw}
              onChange={(e) => setForceNewPw(e.target.value)}
              placeholder={`New password (min ${currentUser.role === 'OWNER' ? 10 : 8} chars)`}
              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 text-sm"
            />
            <button
              type="submit"
              disabled={changingForcedPw}
              className="w-full py-2.5 px-4 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] text-white font-semibold text-sm cursor-pointer"
            >
              {changingForcedPw ? 'Updating...' : 'Update Password & Continue'}
            </button>
          </form>
        </div>
      )}

      {/* Toast Notification */}
      <AnimatePresence>
        {toast && (
          <motion.div
            initial={{ opacity: 0, y: 16, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.96 }}
            transition={{ duration: 0.18 }}
            className={`fixed bottom-5 right-5 z-50 max-w-sm px-4 py-3 rounded-xl border shadow-lg flex items-center gap-2.5 text-sm ${
              toast.type === 'ok'
                ? 'bg-[#151922] border-emerald-500/40 text-emerald-400'
                : 'bg-[#151922] border-red-500/40 text-red-400'
            }`}
          >
            {toast.type === 'ok' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0" />
            )}
            <span>{toast.text}</span>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
    </MotionConfig>
  );
}
