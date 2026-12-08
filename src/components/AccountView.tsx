import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { signInWithPopup } from 'firebase/auth';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertCircle,
  ArrowLeftRight,
  Camera,
  CheckCircle2,
  Eye,
  EyeOff,
  ExternalLink,
  Link2,
  LogOut,
  Plus,
  Settings,
  ShieldCheck,
  Ticket,
  Trash2,
  TrendingUp,
  Unlink,
  UserPlus,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import {
  apiFetch,
  getInMemorySavedAccounts,
  getInMemoryTokenForUser,
  rememberSessionInMemory,
  removeSessionInMemory,
  setSessionToken,
  updateInMemoryUser,
} from '../lib/api';
import { auth, googleAuthProvider } from '../lib/firebase';
import { formatCoins, formatCompactCoins, formatShortDate } from '../lib/format';
import type { AuthUser, PublicProfileDetail, SavedAccountSummary } from '../types/coinpoll';
import { CoinIcon, RoleAndVerifiedBadges, UserAvatar } from './BrandMark';

interface AccountViewProps {
  currentUser: AuthUser;
  onUserUpdated: (user: AuthUser) => void;
  onSwitchAccountSuccess: (
    user: AuthUser,
    token: string,
    previewVerificationUrl?: string,
  ) => void;
  onOpenPublicProfile: (username: string) => void;
  onOpenCryptoWallet?: () => void;
  onOpenSettings: () => void;
  onLogout: (logoutAll?: boolean) => void;
  onCreateNewAccount: () => void;
}

async function resizeImageToDataUrl(file: File): Promise<string> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Invalid image file.'));
      el.src = objectUrl;
    });

    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas is unavailable in this browser.');

    // Center square crop
    const minSide = Math.min(img.width, img.height);
    const sx = Math.max(0, (img.width - minSide) / 2);
    const sy = Math.max(0, (img.height - minSide) / 2);
    ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, size, size);

    let dataUrl = canvas.toDataURL('image/webp', 0.84);
    if (!dataUrl.startsWith('data:image/webp')) {
      dataUrl = canvas.toDataURL('image/jpeg', 0.84);
    }
    if (dataUrl.length >= 280_000) {
      dataUrl = canvas.toDataURL('image/jpeg', 0.65);
    }
    if (dataUrl.length >= 295_000) {
      throw new Error('Selected image is too large. Please pick a smaller image.');
    }
    return dataUrl;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export function AccountView({
  currentUser,
  onUserUpdated,
  onSwitchAccountSuccess,
  onOpenPublicProfile,
  onOpenCryptoWallet,
  onOpenSettings,
  onLogout,
  onCreateNewAccount,
}: AccountViewProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Profile / Bio / PFP edit state
  const [username, setUsername] = useState(currentUser.username);
  const [avatarUrl, setAvatarUrl] = useState(currentUser.avatarUrl);
  const [bio, setBio] = useState(currentUser.bio);
  const [savingProfile, setSavingProfile] = useState(false);

  // Google linking state
  const [googleLoading, setGoogleLoading] = useState(false);
  const [confirmUnlinkGoogle, setConfirmUnlinkGoogle] = useState(false);

  // Multi-account switcher state
  const [savedAccounts, setSavedAccounts] = useState<SavedAccountSummary[]>([]);
  const [loadingAccounts, setLoadingAccounts] = useState(true);
  const [switchingId, setSwitchingId] = useState<number | null>(null);
  const [showAddAccount, setShowAddAccount] = useState(false);
  const [addEmail, setAddEmail] = useState('');
  const [addPassword, setAddPassword] = useState('');
  const [showAddPw, setShowAddPw] = useState(false);
  const [addingAccount, setAddingAccount] = useState(false);

  // Promo code redemption state
  const [promoCodeInput, setPromoCodeInput] = useState('');
  const [redeemingCode, setRedeemingCode] = useState(false);

  const [portfolioStats, setPortfolioStats] = useState<PublicProfileDetail | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    setUsername(currentUser.username);
    setAvatarUrl(currentUser.avatarUrl);
    setBio(currentUser.bio);
  }, [currentUser.id, currentUser.username, currentUser.avatarUrl, currentUser.bio]);

  useEffect(() => {
    apiFetch<{ profile: PublicProfileDetail }>(
      `/api/users/${encodeURIComponent(currentUser.username)}`,
    )
      .then((res) => setPortfolioStats(res.profile))
      .catch(() => {});
  }, [currentUser.username, currentUser.wallet.availableBalance]);

  const loadSavedAccounts = useCallback(async () => {
    setLoadingAccounts(true);
    try {
      const data = await apiFetch<{ accounts: SavedAccountSummary[] }>('/api/auth/saved-accounts');
      const merged = new Map<number, SavedAccountSummary>();
      for (const acc of getInMemorySavedAccounts(currentUser.id)) {
        merged.set(acc.id, acc);
      }
      for (const acc of data.accounts) {
        merged.set(acc.id, { ...acc, isCurrent: acc.id === currentUser.id });
      }
      setSavedAccounts(
        Array.from(merged.values()).sort((a, b) => Number(b.isCurrent) - Number(a.isCurrent)),
      );
    } catch {
      setSavedAccounts(getInMemorySavedAccounts(currentUser.id));
    } finally {
      setLoadingAccounts(false);
    }
  }, [currentUser.id]);

  useEffect(() => {
    loadSavedAccounts();
  }, [loadSavedAccounts]);

  async function handleFileSelect(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setFeedback(null);
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setFeedback({ type: 'err', text: 'Please upload a PNG, JPG, or WebP image.' });
      return;
    }
    try {
      const dataUrl = await resizeImageToDataUrl(file);
      setAvatarUrl(dataUrl);
      setFeedback({
        type: 'ok',
        text: 'Profile picture loaded! Click "Save Profile Changes" to apply.',
      });
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message || 'Unable to process selected image.' });
    } finally {
      e.target.value = '';
    }
  }

  async function handleSaveAccountProfile(e: FormEvent) {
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
        }),
      });
      onUserUpdated(data.user);
      updateInMemoryUser(data.user);
      setFeedback({ type: 'ok', text: 'Your bio and profile picture have been updated.' });
      loadSavedAccounts();
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message || 'Unable to save profile changes.' });
    } finally {
      setSavingProfile(false);
    }
  }

  async function handleSwitchAccount(target: SavedAccountSummary) {
    if (target.isCurrent) return;
    setSwitchingId(target.id);
    setFeedback(null);
    try {
      const data = await apiFetch<{ token: string; user: AuthUser }>('/api/auth/switch-account', {
        method: 'POST',
        body: JSON.stringify({ targetUserId: target.id }),
      });
      rememberSessionInMemory(data.user, data.token);
      setSessionToken(data.token);
      onSwitchAccountSuccess(data.user, data.token);
      setFeedback({ type: 'ok', text: `Switched to ${data.user.username}.` });
    } catch (err: any) {
      // Fallback to in-memory session token if cookie vault is unavailable in an iframe
      const memToken = getInMemoryTokenForUser(target.id);
      if (memToken) {
        try {
          setSessionToken(memToken);
          const me = await apiFetch<{ user: AuthUser; previewVerificationUrl?: string }>(
            '/api/auth/me',
          );
          rememberSessionInMemory(me.user, memToken);
          onSwitchAccountSuccess(me.user, memToken, me.previewVerificationUrl);
          setFeedback({ type: 'ok', text: `Switched to ${me.user.username}.` });
          return;
        } catch {
          removeSessionInMemory(target.id);
        }
      }
      setFeedback({
        type: 'err',
        text: err.message || 'Session expired. Sign in to this account again below.',
      });
    } finally {
      setSwitchingId(null);
    }
  }

  async function handleRemoveSavedAccount(targetId: number) {
    setFeedback(null);
    try {
      await apiFetch('/api/auth/remove-saved-account', {
        method: 'POST',
        body: JSON.stringify({ targetUserId: targetId }),
      });
    } catch {
      // ignore if only in-memory
    }
    removeSessionInMemory(targetId);
    if (targetId === currentUser.id) {
      onLogout(false);
      return;
    }
    loadSavedAccounts();
  }

  function mapGoogleAuthError(err: any, fallback: string) {
    const code = err?.code;
    if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
      return 'Google sign-in popup was closed before completing.';
    }
    if (code === 'auth/popup-blocked') {
      return 'Your browser blocked the Google sign-in popup. Please allow popups for this site and try again.';
    }
    if (code === 'auth/unauthorized-domain') {
      const host = typeof window !== 'undefined' ? window.location.hostname : 'this domain';
      return `Google sign-in is not authorized on ${host} yet. Please open CoinPoll from the main app URL.`;
    }
    if (code === 'auth/network-request-failed') {
      return 'Network error while connecting to Google. Please try again.';
    }
    if (code === 'auth/operation-not-supported-in-this-environment' || code === 'auth/internal-error') {
      return 'Your browser blocked embedded Google authentication storage. Allow popups/cookies or open CoinPoll in a standalone browser tab.';
    }
    return err?.message || fallback;
  }

  async function handleLinkGoogle() {
    setGoogleLoading(true);
    setConfirmUnlinkGoogle(false);
    setFeedback(null);
    try {
      const cred = await signInWithPopup(auth, googleAuthProvider);
      const idToken = await cred.user.getIdToken();
      const data = await apiFetch<{
        user: AuthUser;
        welcomeBonusJustAwarded?: boolean;
        message?: string;
      }>('/api/auth/link-google', {
        method: 'POST',
        body: JSON.stringify({ idToken }),
      });
      onUserUpdated(data.user);
      updateInMemoryUser(data.user);
      loadSavedAccounts();
      setFeedback({
        type: 'ok',
        text: data.welcomeBonusJustAwarded
          ? "Google account linked & verified! Welcome to CoinPoll! You've received 500,000 coins."
          : data.message || 'Google account linked successfully.',
      });
    } catch (err: any) {
      setFeedback({
        type: 'err',
        text: mapGoogleAuthError(err, 'Unable to link Google account.'),
      });
    } finally {
      setGoogleLoading(false);
    }
  }

  async function handleUnlinkGoogle() {
    setGoogleLoading(true);
    setFeedback(null);
    try {
      const data = await apiFetch<{ user: AuthUser; message?: string }>('/api/auth/unlink-google', {
        method: 'POST',
      });
      onUserUpdated(data.user);
      updateInMemoryUser(data.user);
      setConfirmUnlinkGoogle(false);
      setFeedback({
        type: 'ok',
        text: data.message || 'Google account unlinked.',
      });
    } catch (err: any) {
      setFeedback({
        type: 'err',
        text: err.message || 'Unable to unlink Google account.',
      });
    } finally {
      setGoogleLoading(false);
    }
  }

  async function handleAddAndSwitchWithGoogle() {
    setAddingAccount(true);
    setFeedback(null);
    try {
      const cred = await signInWithPopup(auth, googleAuthProvider);
      const idToken = await cred.user.getIdToken();
      const data = await apiFetch<{
        needsOnboarding?: boolean;
        email?: string;
        token?: string;
        user?: AuthUser;
      }>('/api/auth/firebase', {
        method: 'POST',
        body: JSON.stringify({ idToken }),
      });
      if (data.needsOnboarding || !data.token || !data.user) {
        setFeedback({
          type: 'err',
          text: `No CoinPoll account is linked to ${data.email || 'that Google account'} yet. Use "Log out & create a new account" or link it here first.`,
        });
        return;
      }
      rememberSessionInMemory(data.user, data.token);
      setSessionToken(data.token);
      onSwitchAccountSuccess(data.user, data.token);
      setShowAddAccount(false);
      setFeedback({ type: 'ok', text: `Signed in and switched to ${data.user.username}.` });
    } catch (err: any) {
      setFeedback({
        type: 'err',
        text: mapGoogleAuthError(err, 'Unable to sign in with Google.'),
      });
    } finally {
      setAddingAccount(false);
    }
  }

  async function handleAddAndSwitchAccount(e: FormEvent) {
    e.preventDefault();
    setAddingAccount(true);
    setFeedback(null);
    try {
      const data = await apiFetch<{
        token: string;
        user: AuthUser;
        previewVerificationUrl?: string;
      }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({
          email: addEmail.trim(),
          password: addPassword,
          rememberMe: true,
        }),
      });
      rememberSessionInMemory(data.user, data.token);
      setSessionToken(data.token);
      onSwitchAccountSuccess(data.user, data.token, data.previewVerificationUrl);
      setAddEmail('');
      setAddPassword('');
      setShowAddAccount(false);
      setFeedback({ type: 'ok', text: `Signed in and switched to ${data.user.username}.` });
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message || 'Unable to sign in to account.' });
    } finally {
      setAddingAccount(false);
    }
  }

  async function handleRedeemPromoCode(e: FormEvent) {
    e.preventDefault();
    const cleaned = promoCodeInput.trim().toUpperCase();
    if (!cleaned) return;
    setRedeemingCode(true);
    setFeedback(null);
    try {
      const data = await apiFetch<{
        message: string;
        rewardCoins: string;
        user: AuthUser;
      }>('/api/auth/redeem-code', {
        method: 'POST',
        body: JSON.stringify({ code: cleaned }),
      });
      onUserUpdated(data.user);
      updateInMemoryUser(data.user);
      setPromoCodeInput('');
      setFeedback({ type: 'ok', text: data.message });
      loadSavedAccounts();
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message || 'Unable to redeem promo code.' });
    } finally {
      setRedeemingCode(false);
    }
  }

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
            My Account
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Customize your profile picture and bio, switch between accounts, or log out.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onOpenPublicProfile(currentUser.username)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-[#151922] text-xs font-semibold cursor-pointer"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            Public Profile
          </button>
          <button
            type="button"
            onClick={onOpenSettings}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-[#151922] text-xs font-semibold cursor-pointer"
          >
            <Settings className="w-3.5 h-3.5" />
            Security &amp; Email
          </button>
          <button
            type="button"
            onClick={() => onLogout(false)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-red-500/40 text-red-500 hover:bg-red-500/10 text-xs font-semibold cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            Log Out
          </button>
        </div>
      </div>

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

      {/* Active Account Overview Card */}
      <motion.div
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.2 }}
        className="bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-6">
          <div className="flex items-center gap-4 min-w-0">
            <UserAvatar
              username={username || currentUser.username}
              avatarUrl={avatarUrl}
              size="xl"
            />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white truncate">
                  {currentUser.username}
                </h2>
                <RoleAndVerifiedBadges
                  role={currentUser.role}
                  emailVerified={currentUser.emailVerified}
                />
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 truncate">
                {currentUser.email} · Joined {formatShortDate(currentUser.createdAt)}
              </p>
              {bio && (
                <p className="text-sm text-slate-600 dark:text-slate-300 mt-2 max-w-xl break-words">
                  {bio}
                </p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-3 font-mono tabular-nums">
            <div className="px-4 py-2.5 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800">
              <div className="text-[11px] font-sans text-slate-400">Available Coins</div>
              <div
                className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-1.5 mt-0.5"
                title={`${formatCoins(currentUser.wallet.availableBalance)} Coins`}
              >
                <CoinIcon className="w-4 h-4" />
                {formatCompactCoins(currentUser.wallet.availableBalance)}
              </div>
            </div>
          </div>
        </div>

        {/* Crypto Wallet Net Worth & Invested Strip */}
        <div className="pt-4 border-t border-slate-200 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-3 gap-3 font-mono tabular-nums">
          <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-[#8B5CF6]/25">
            <div className="text-[11px] font-sans text-slate-400 flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1">
                <Wallet className="w-3.5 h-3.5 text-[#8B5CF6]" />
                Crypto Wallet Net Worth
              </span>
              {onOpenCryptoWallet && (
                <button
                  type="button"
                  onClick={onOpenCryptoWallet}
                  className="text-[#A78BFA] hover:underline font-semibold cursor-pointer"
                >
                  Open
                </button>
              )}
            </div>
            <div
              className="text-base font-bold text-[#A78BFA] mt-1"
              title={`${formatCoins(portfolioStats?.cryptoWalletValueCoins || '0')} Coins`}
            >
              {formatCompactCoins(portfolioStats?.cryptoWalletValueCoins || '0')} Coins
            </div>
            {portfolioStats && (
              <div
                className={`text-[11px] mt-0.5 ${
                  !String(portfolioStats.cryptoPnlCoins || '0').startsWith('-')
                    ? 'text-emerald-500'
                    : 'text-red-500'
                }`}
                title={`${!String(portfolioStats.cryptoPnlCoins || '0').startsWith('-') ? '+' : ''}${formatCoins(portfolioStats.cryptoPnlCoins || '0')} Coins`}
              >
                P&amp;L: {!String(portfolioStats.cryptoPnlCoins || '0').startsWith('-') ? '+' : ''}
                {formatCompactCoins(portfolioStats.cryptoPnlCoins || '0')} Coins
              </div>
            )}
          </div>

          <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800">
            <div className="text-[11px] font-sans text-slate-400 flex items-center gap-1">
              <TrendingUp className="w-3.5 h-3.5 text-emerald-500" />
              Crypto Invested
            </div>
            <div
              className="text-base font-bold text-emerald-500 mt-1"
              title={`${formatCoins(portfolioStats?.cryptoInvestedCoins || '0')} Coins`}
            >
              {formatCompactCoins(portfolioStats?.cryptoInvestedCoins || '0')} Coins
            </div>
            <div className="text-[11px] font-sans text-slate-500 mt-0.5">
              Total invested: {formatCompactCoins(portfolioStats?.totalInvestedCoins || '0')}
            </div>
          </div>

          <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800">
            <div className="text-[11px] font-sans text-slate-400">Total Account Net Worth</div>
            <div
              className="text-base font-bold text-slate-900 dark:text-white mt-1"
              title={`${formatCoins(portfolioStats?.totalNetWorthCoins || currentUser.wallet.totalBalance)} Coins`}
            >
              {formatCompactCoins(
                portfolioStats?.totalNetWorthCoins || currentUser.wallet.totalBalance,
              )}{' '}
              Coins
            </div>
            <div className="text-[11px] font-sans text-slate-500 mt-0.5">
              Coin Wallet + Crypto Wallet
            </div>
          </div>
        </div>
      </motion.div>

      {/* Redeem Promo / Gift Code */}
      <motion.form
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.22, delay: 0.04 }}
        onSubmit={handleRedeemPromoCode}
        className="bg-white dark:bg-[#151922] border border-[#8B5CF6]/35 rounded-2xl p-6 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Ticket className="w-5 h-5 text-[#8B5CF6]" />
              Redeem Promo Code
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Enter a CoinPoll reward code issued by the Owner to instantly add coins to your wallet.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap sm:flex-nowrap items-center gap-3">
          <input
            type="text"
            required
            maxLength={32}
            value={promoCodeInput}
            onChange={(e) => setPromoCodeInput(e.target.value.toUpperCase())}
            placeholder="Enter promo code (e.g. WELCOME500)"
            className="flex-1 min-w-[200px] px-4 py-2.5 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 text-sm font-mono uppercase tracking-wide focus:outline-none focus:border-[#8B5CF6]"
          />
          <button
            type="submit"
            disabled={redeemingCode || !promoCodeInput.trim()}
            className="px-5 py-2.5 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] text-white text-sm font-semibold disabled:opacity-45 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            {redeemingCode ? 'Redeeming...' : 'Redeem Code'}
          </button>
        </div>
      </motion.form>

      {/* Custom Bio & PFP Editor */}
      <form
        onSubmit={handleSaveAccountProfile}
        className="bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-5"
      >
        <div className="flex items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
              Custom Profile Picture &amp; Bio
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Upload a custom profile photo from your device or link an image URL.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-4 p-4 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800">
          <UserAvatar
            username={username || currentUser.username}
            avatarUrl={avatarUrl}
            size="lg"
          />

          <div className="flex-1 min-w-[220px] space-y-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={handleFileSelect}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] text-white text-xs font-semibold cursor-pointer"
              >
                <Camera className="w-3.5 h-3.5" />
                Upload Custom PFP
              </button>
              {avatarUrl && (
                <button
                  type="button"
                  onClick={() => setAvatarUrl('')}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-500 hover:text-red-500 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Remove PFP
                </button>
              )}
            </div>

            <input
              type="text"
              value={avatarUrl.startsWith('data:') ? '' : avatarUrl}
              onChange={(e) => setAvatarUrl(e.target.value)}
              placeholder={
                avatarUrl.startsWith('data:')
                  ? 'Custom uploaded image ready (or paste https:// URL to replace)'
                  : 'Or paste an image URL (https://...)'
              }
              className="w-full px-3.5 py-2 rounded-xl bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 text-xs focus:outline-none focus:border-[#8B5CF6]"
            />
          </div>
        </div>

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
              minLength={3}
              maxLength={24}
              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 text-sm disabled:opacity-60 focus:outline-none focus:border-[#8B5CF6]"
            />
          </div>
          <div className="flex items-end">
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {currentUser.role === 'OWNER'
                ? 'Main Owner nickname is locked for platform verification.'
                : 'Your nickname is shown publicly on polls, comments, and leaderboards.'}
            </p>
          </div>
        </div>

        <div>
          <div className="flex items-center justify-between mb-1.5">
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
              Custom Bio
            </label>
            <span className="text-[11px] font-mono text-slate-400 tabular-nums">
              {bio.length}/280
            </span>
          </div>
          <textarea
            rows={3}
            maxLength={280}
            value={bio}
            onChange={(e) => setBio(e.target.value)}
            placeholder="Write a custom bio about your predictions, interests, or strategy..."
            className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 text-sm focus:outline-none focus:border-[#8B5CF6]"
          />
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={savingProfile}
            className="px-5 py-2.5 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] text-white text-sm font-semibold disabled:opacity-50 cursor-pointer"
          >
            {savingProfile ? 'Saving...' : 'Save Profile Changes'}
          </button>
        </div>
      </form>

      {/* Google Account Linking */}
      <div className="bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-slate-100 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 flex items-center justify-center shrink-0">
              <svg className="w-5 h-5" viewBox="0 0 24 24" aria-hidden="true">
                <path
                  fill="#4285F4"
                  d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                />
                <path
                  fill="#34A853"
                  d="M12 24c3.3 0 6.08-1.09 8.1-2.96l-3.88-3.05c-1.1.74-2.51 1.18-4.22 1.18-3.24 0-5.99-2.19-6.97-5.13H1.02v3.14C3.03 21.18 7.2 24 12 24Z"
                />
                <path
                  fill="#FBBC05"
                  d="M5.03 14.04A7.18 7.18 0 0 1 4.65 12c0-.71.13-1.4.38-2.04V6.82H1.02A11.98 11.98 0 0 0 0 12c0 1.93.46 3.76 1.02 5.18l4.01-3.14Z"
                />
                <path
                  fill="#EA4335"
                  d="M12 4.75c1.8 0 3.41.62 4.68 1.83l3.51-3.51C18.07 1.19 15.3 0 12 0 7.2 0 3.03 2.82 1.02 6.82l4.01 3.14c.98-2.94 3.73-5.21 6.97-5.21Z"
                />
              </svg>
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                  Google Account
                </h2>
                {currentUser.googleLinked ? (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold bg-emerald-500/15 text-emerald-500 border border-emerald-500/30">
                    <ShieldCheck className="w-3 h-3" />
                    Linked
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold bg-slate-500/10 text-slate-500 dark:text-slate-400 border border-slate-300 dark:border-slate-700">
                    Not Linked
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-xl">
                {currentUser.googleLinked
                  ? 'Your Google account is linked to this CoinPoll profile. You can log in with one click using Google while keeping your nickname and coins private.'
                  : 'Link your Google account for fast one-click sign-in. Your existing CoinPoll email and public nickname stay intact.'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {currentUser.googleLinked ? (
              <>
                <button
                  type="button"
                  disabled={googleLoading}
                  onClick={handleLinkGoogle}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-[#0B0D12] text-xs font-semibold disabled:opacity-50 cursor-pointer"
                >
                  <Link2 className="w-3.5 h-3.5" />
                  {googleLoading ? 'Working...' : 'Change Linked Google'}
                </button>
                <button
                  type="button"
                  disabled={googleLoading || !currentUser.hasPassword}
                  onClick={() => setConfirmUnlinkGoogle(true)}
                  title={
                    currentUser.hasPassword
                      ? 'Unlink Google account'
                      : 'Set a password in Security & Email before unlinking'
                  }
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-red-500/40 text-red-500 hover:bg-red-500/10 text-xs font-semibold disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
                >
                  <Unlink className="w-3.5 h-3.5" />
                  Unlink Google
                </button>
              </>
            ) : (
              <button
                type="button"
                disabled={googleLoading}
                onClick={handleLinkGoogle}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white dark:bg-[#0B0D12] border border-slate-300 dark:border-slate-700 hover:border-[#8B5CF6] text-slate-900 dark:text-white text-xs font-semibold shadow-sm disabled:opacity-50 transition-colors cursor-pointer"
              >
                <Link2 className="w-3.5 h-3.5 text-[#8B5CF6]" />
                {googleLoading ? 'Connecting Google...' : 'Link Google Account'}
              </button>
            )}
          </div>
        </div>

        {currentUser.googleLinked && !currentUser.hasPassword && (
          <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-500">
            <span>
              You signed up with Google and haven&apos;t set a backup password yet. Set a password first before unlinking Google.
            </span>
            <button
              type="button"
              onClick={onOpenSettings}
              className="font-semibold underline hover:text-amber-400 cursor-pointer"
            >
              Set Password in Security &amp; Email
            </button>
          </div>
        )}

        {confirmUnlinkGoogle && (
          <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-xl bg-red-500/10 border border-red-500/30 text-xs">
            <span className="text-red-500 font-medium">
              Unlink Google from your account? You will still be able to sign in with your email and password.
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setConfirmUnlinkGoogle(false)}
                className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={googleLoading}
                onClick={handleUnlinkGoogle}
                className="px-3 py-1.5 rounded-lg bg-red-500 hover:bg-red-600 text-white font-semibold disabled:opacity-50 cursor-pointer"
              >
                {googleLoading ? 'Unlinking...' : 'Confirm Unlink'}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Account Switcher */}
      <div className="bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Users className="w-5 h-5 text-[#3B82F6]" />
              Switch Account
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Quickly switch between your signed-in CoinPoll accounts or add another account.
            </p>
          </div>

          <button
            type="button"
            onClick={() => setShowAddAccount(!showAddAccount)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#3B82F6] hover:bg-blue-500 text-white text-xs font-semibold cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Add Another Account
          </button>
        </div>

        {showAddAccount && (
          <form
            onSubmit={handleAddAndSwitchAccount}
            className="p-4 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-[#3B82F6]/40 space-y-3"
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-900 dark:text-white">
                Sign in to add &amp; switch to another account
              </span>
              <button
                type="button"
                onClick={() => setShowAddAccount(false)}
                className="p-1 text-slate-400 hover:text-slate-200 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid sm:grid-cols-2 gap-3">
              <input
                type="email"
                required
                value={addEmail}
                onChange={(e) => setAddEmail(e.target.value)}
                placeholder="Account email address"
                className="px-3.5 py-2.5 rounded-xl bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 text-sm focus:outline-none focus:border-[#3B82F6]"
              />
              <div className="relative">
                <input
                  type={showAddPw ? 'text' : 'password'}
                  required
                  value={addPassword}
                  onChange={(e) => setAddPassword(e.target.value)}
                  placeholder="Account password"
                  className="w-full px-3.5 py-2.5 pr-10 rounded-xl bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 text-sm focus:outline-none focus:border-[#3B82F6]"
                />
                <button
                  type="button"
                  onClick={() => setShowAddPw(!showAddPw)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 cursor-pointer"
                  aria-label="Toggle password visibility"
                >
                  {showAddPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <button
                type="button"
                disabled={addingAccount}
                onClick={handleAddAndSwitchWithGoogle}
                className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#151922] hover:border-[#3B82F6] text-xs font-semibold text-slate-800 dark:text-slate-200 disabled:opacity-50 cursor-pointer"
              >
                <Link2 className="w-3.5 h-3.5 text-[#3B82F6]" />
                Sign In &amp; Switch with Google
              </button>
              <button
                type="submit"
                disabled={addingAccount}
                className="px-4 py-2 rounded-xl bg-[#3B82F6] hover:bg-blue-500 text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
              >
                {addingAccount ? 'Signing in...' : 'Sign In & Switch'}
              </button>
            </div>
          </form>
        )}

        {loadingAccounts ? (
          <div className="h-20 rounded-xl bg-slate-100 dark:bg-[#0B0D12] animate-pulse" />
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800 rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
            {savedAccounts.map((acc) => (
              <div
                key={acc.id}
                className={`p-4 flex flex-wrap items-center justify-between gap-4 ${
                  acc.isCurrent ? 'bg-[#8B5CF6]/5' : ''
                }`}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <UserAvatar username={acc.username} avatarUrl={acc.avatarUrl} size="md" />
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-display font-semibold text-sm text-slate-900 dark:text-white truncate">
                        {acc.username}
                      </span>
                      <RoleAndVerifiedBadges
                        role={acc.role}
                        emailVerified={acc.emailVerified}
                      />
                      {acc.isCurrent && (
                        <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-emerald-500/15 text-emerald-500 border border-emerald-500/30">
                          Active
                        </span>
                      )}
                    </div>
                    <div
                      className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums mt-0.5"
                      title={`${formatCoins(acc.availableBalance)} coins`}
                    >
                      {formatCompactCoins(acc.availableBalance)} coins
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  {!acc.isCurrent && (
                    <button
                      type="button"
                      disabled={switchingId === acc.id}
                      onClick={() => handleSwitchAccount(acc)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
                    >
                      <ArrowLeftRight className="w-3.5 h-3.5" />
                      {switchingId === acc.id ? 'Switching...' : 'Switch'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => handleRemoveSavedAccount(acc.id)}
                    title={acc.isCurrent ? 'Log out of this account' : 'Remove from switcher'}
                    className="p-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-400 hover:text-red-500 hover:border-red-500/40 cursor-pointer"
                  >
                    {acc.isCurrent ? <LogOut className="w-3.5 h-3.5" /> : <X className="w-3.5 h-3.5" />}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="pt-2 flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 dark:border-slate-800">
          <button
            type="button"
            onClick={onCreateNewAccount}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#8B5CF6] hover:underline cursor-pointer"
          >
            <UserPlus className="w-3.5 h-3.5" />
            Log out &amp; create a new account
          </button>

          {savedAccounts.length > 1 && (
            <button
              type="button"
              onClick={() => onLogout(true)}
              className="text-xs font-medium text-red-500 hover:underline cursor-pointer"
            >
              Log out of all accounts
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
