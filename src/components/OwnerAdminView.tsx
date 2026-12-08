import { useEffect, useState, type FormEvent } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertCircle,
  Award,
  CheckCircle2,
  Coins,
  Crown,
  Gift,
  KeyRound,
  Pencil,
  Plus,
  RefreshCw,
  Shield,
  Ticket,
  Trash2,
  Users,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { formatCoins, formatCompactCoins, formatDateTime } from '../lib/format';
import type {
  AchievementPreset,
  AuthUser,
  GiveawayDetail,
  GrantedAchievementItem,
  PromoCodeItem,
  TransactionItem,
} from '../types/coinpoll';

interface OwnerAdminViewProps {
  currentUser: AuthUser;
  onRefreshCurrentUser: () => void;
  onOpenProfile?: (username: string) => void;
}

interface SubAccountRow {
  id: number;
  username: string;
  email: string;
  role: string;
  status: string;
  emailVerified: boolean;
  availableBalance: string;
  lockedBalance: string;
  totalBalance: string;
  pollCount: number;
  createdAt: string;
  recentActivity: TransactionItem[];
}

export function OwnerAdminView({
  currentUser,
  onRefreshCurrentUser,
  onOpenProfile,
}: OwnerAdminViewProps) {
  const [tab, setTab] = useState<
    'overview' | 'sub-accounts' | 'coins' | 'codes' | 'achievements' | 'giveaway'
  >('overview');
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string; sub?: string } | null>(
    null,
  );

  // Giveaway state
  const [giveawayActive, setGiveawayActive] = useState(true);
  const [giveawayRewardCoins, setGiveawayRewardCoins] = useState('50000000');
  const [giveawayTitle, setGiveawayTitle] = useState('Owner Mega Coin Giveaway');
  const [giveawayDescription, setGiveawayDescription] = useState('Claim free coins set by the Owner right now!');
  const [giveawayStats, setGiveawayStats] = useState<{ totalClaimsCount: number; totalCoinsDistributed: string } | null>(null);
  const [savingGiveaway, setSavingGiveaway] = useState(false);

  // Overview state
  const [overview, setOverview] = useState<any>(null);
  const [allUsers, setAllUsers] = useState<any[]>([]);

  // Sub-accounts state
  const [subStats, setSubStats] = useState<{
    total: number;
    active: number;
    suspended: number;
    totalCoinsAssigned: string;
  } | null>(null);
  const [subAccounts, setSubAccounts] = useState<SubAccountRow[]>([]);
  const [showCreateSub, setShowCreateSub] = useState(false);
  const [subUsername, setSubUsername] = useState('');
  const [subEmail, setSubEmail] = useState('');
  const [subPassword, setSubPassword] = useState('');
  const [confirmingCreateSub, setConfirmingCreateSub] = useState(false);
  const [creatingSub, setCreatingSub] = useState(false);
  const [createdPreviewVerifyUrl, setCreatedPreviewVerifyUrl] = useState<string | null>(null);
  const [expandedSubId, setExpandedSubId] = useState<number | null>(null);
  const [resetSubTarget, setResetSubTarget] = useState<SubAccountRow | null>(null);
  const [resetSubPw, setResetSubPw] = useState('');

  // Coin Management state
  const [coinSummary, setCoinSummary] = useState<any>(null);
  const [coinLedger, setCoinLedger] = useState<TransactionItem[]>([]);
  const [ownerAddAmount, setOwnerAddAmount] = useState('');
  const [ownerAddReason, setOwnerAddReason] = useState('Owner treasury balance top-up');
  const [ownerAddConfirmed, setOwnerAddConfirmed] = useState(false);
  const [addingOwnerCoins, setAddingOwnerCoins] = useState(false);
  const [adjTarget, setAdjTarget] = useState('');
  const [adjDirection, setAdjDirection] = useState<'CREDIT' | 'DEBIT'>('CREDIT');
  const [adjAmount, setAdjAmount] = useState('');
  const [adjReason, setAdjReason] = useState('');
  const [adjConfirmed, setAdjConfirmed] = useState(false);
  const [submittingAdj, setSubmittingAdj] = useState(false);
  const [roleUpdatingId, setRoleUpdatingId] = useState<number | null>(null);

  // Settings
  const [dailyLimitInput, setDailyLimitInput] = useState('');
  const [dailyRewardInput, setDailyRewardInput] = useState('');

  // Promo Codes state
  const [promoCodes, setPromoCodes] = useState<PromoCodeItem[]>([]);
  const [newCode, setNewCode] = useState('');
  const [newCodeReward, setNewCodeReward] = useState('250000');
  const [newCodeMaxUses, setNewCodeMaxUses] = useState('100');
  const [newCodeExpiresHours, setNewCodeExpiresHours] = useState('');
  const [newCodeNote, setNewCodeNote] = useState('');
  const [creatingCode, setCreatingCode] = useState(false);

  // Achievements state
  const [achPresets, setAchPresets] = useState<AchievementPreset[]>([]);
  const [grantedAchs, setGrantedAchs] = useState<GrantedAchievementItem[]>([]);
  const [achTargetUser, setAchTargetUser] = useState(currentUser.username);
  const [achPresetKey, setAchPresetKey] = useState<string>('owner');
  const [achCustomLabel, setAchCustomLabel] = useState('');
  const [achCustomDesc, setAchCustomDesc] = useState('');
  const [achCustomColor, setAchCustomColor] = useState('#F59E0B');
  const [grantingAch, setGrantingAch] = useState(false);

  if (currentUser.role !== 'OWNER' || !currentUser.emailVerified || currentUser.mustChangePassword) {
    return (
      <div className="max-w-xl mx-auto bg-white dark:bg-[#151922] border border-red-500/30 rounded-2xl p-8 text-center">
        <Crown className="w-10 h-10 text-amber-400 mx-auto mb-3" />
        <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white">
          Verified Main Owner Access Required
        </h2>
        <p className="text-sm text-slate-500 dark:text-slate-400 mt-2">
          Administrative controls require the verified Main Owner account with updated credentials.
        </p>
      </div>
    );
  }

  async function loadOverview() {
    setLoading(true);
    try {
      const [ov, us] = await Promise.all([
        apiFetch('/api/admin/overview'),
        apiFetch('/api/admin/users'),
      ]);
      setOverview(ov);
      setAllUsers(us.users);
      setDailyLimitInput(ov.settings?.daily_transfer_limit || '100000000000');
      setDailyRewardInput(ov.settings?.daily_reward_amount || '25000');
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message });
    } finally {
      setLoading(false);
    }
  }

  async function loadSubAccounts() {
    setLoading(true);
    try {
      const data = await apiFetch('/api/admin/sub-accounts');
      setSubStats(data.stats);
      setSubAccounts(data.subAccounts);
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message });
    } finally {
      setLoading(false);
    }
  }

  async function loadCoinLedger() {
    setLoading(true);
    try {
      const data = await apiFetch('/api/admin/coin-ledger');
      setCoinSummary(data.summary);
      setCoinLedger(data.ledger);
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message });
    } finally {
      setLoading(false);
    }
  }

  async function loadPromoCodes() {
    setLoading(true);
    try {
      const data = await apiFetch<{ codes: PromoCodeItem[] }>('/api/admin/codes');
      setPromoCodes(data.codes);
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message });
    } finally {
      setLoading(false);
    }
  }

  async function loadAchievements() {
    setLoading(true);
    try {
      const data = await apiFetch<{
        presets: AchievementPreset[];
        granted: GrantedAchievementItem[];
      }>('/api/admin/achievements');
      setAchPresets(data.presets);
      setGrantedAchs(data.granted);
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message });
    } finally {
      setLoading(false);
    }
  }

  async function loadGiveawaySettings() {
    setLoading(true);
    try {
      const data = await apiFetch<{ giveaway: GiveawayDetail }>('/api/giveaway');
      setGiveawayActive(data.giveaway.active);
      setGiveawayRewardCoins(data.giveaway.rewardCoins);
      setGiveawayTitle(data.giveaway.title);
      setGiveawayDescription(data.giveaway.description);
      setGiveawayStats({
        totalClaimsCount: data.giveaway.totalClaimsCount,
        totalCoinsDistributed: data.giveaway.totalCoinsDistributed,
      });
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message || 'Unable to load giveaway settings.' });
    } finally {
      setLoading(false);
    }
  }

  async function handleSaveGiveaway(e: FormEvent) {
    e.preventDefault();
    setFeedback(null);
    setSavingGiveaway(true);
    const cleanedCoins = giveawayRewardCoins.replace(/[\s,._]/g, '');
    if (!/^\d+$/.test(cleanedCoins) || cleanedCoins === '0') {
      setFeedback({ type: 'err', text: 'Enter a valid positive coin reward amount.' });
      setSavingGiveaway(false);
      return;
    }

    try {
      const data = await apiFetch<{ message: string; giveaway: GiveawayDetail }>('/api/admin/giveaway', {
        method: 'PATCH',
        body: JSON.stringify({
          active: giveawayActive,
          rewardCoins: cleanedCoins,
          title: giveawayTitle.trim(),
          description: giveawayDescription.trim(),
        }),
      });
      setFeedback({ type: 'ok', text: data.message });
      setGiveawayRewardCoins(data.giveaway.rewardCoins);
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message || 'Unable to update giveaway.' });
    } finally {
      setSavingGiveaway(false);
    }
  }

  useEffect(() => {
    if (tab === 'overview') loadOverview();
    else if (tab === 'sub-accounts') loadSubAccounts();
    else if (tab === 'coins') loadCoinLedger();
    else if (tab === 'codes') loadPromoCodes();
    else if (tab === 'achievements') loadAchievements();
    else if (tab === 'giveaway') loadGiveawaySettings();
  }, [tab]);

  function generateRandomPassword() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%';
    let pw = '';
    const arr = new Uint32Array(14);
    crypto.getRandomValues(arr);
    for (let i = 0; i < arr.length; i++) {
      pw += chars[arr[i] % chars.length];
    }
    setSubPassword(pw);
  }

  async function handleConfirmCreateSub() {
    setCreatingSub(true);
    setFeedback(null);
    setCreatedPreviewVerifyUrl(null);
    try {
      const data = await apiFetch('/api/admin/sub-accounts', {
        method: 'POST',
        body: JSON.stringify({
          username: subUsername.trim(),
          email: subEmail.trim(),
          initialPassword: subPassword,
        }),
      });
      setFeedback({
        type: 'ok',
        text: data.message,
        sub: data.subMessage,
      });
      if (data.previewVerificationUrl) {
        setCreatedPreviewVerifyUrl(data.previewVerificationUrl);
      }
      setShowCreateSub(false);
      setConfirmingCreateSub(false);
      setSubUsername('');
      setSubEmail('');
      setSubPassword('');
      loadSubAccounts();
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message || 'Unable to create sub-account.' });
      setConfirmingCreateSub(false);
    } finally {
      setCreatingSub(false);
    }
  }

  async function handleSubStatus(id: number, status: 'ACTIVE' | 'SUSPENDED') {
    try {
      await apiFetch(`/api/admin/sub-accounts/${id}/status`, {
        method: 'POST',
        body: JSON.stringify({ status }),
      });
      loadSubAccounts();
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message });
    }
  }

  async function handleDeleteSub(id: number) {
    try {
      await apiFetch(`/api/admin/sub-accounts/${id}`, { method: 'DELETE' });
      setFeedback({ type: 'ok', text: 'Sub-account deleted.' });
      loadSubAccounts();
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message });
    }
  }

  async function handleResetSubPassword(e: FormEvent) {
    e.preventDefault();
    if (!resetSubTarget) return;
    try {
      const data = await apiFetch(`/api/admin/sub-accounts/${resetSubTarget.id}/reset-password`, {
        method: 'POST',
        body: JSON.stringify({ newPassword: resetSubPw }),
      });
      setFeedback({ type: 'ok', text: data.message });
      setResetSubTarget(null);
      setResetSubPw('');
      loadSubAccounts();
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message });
    }
  }

  async function handleUserStatus(id: number, status: 'ACTIVE' | 'SUSPENDED' | 'BANNED') {
    try {
      await apiFetch(`/api/admin/users/${id}/status`, {
        method: 'POST',
        body: JSON.stringify({ status }),
      });
      loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message });
    }
  }

  async function handleUserRole(id: number, nextRole: 'USER' | 'SUB_OWNER') {
    setRoleUpdatingId(id);
    setFeedback(null);
    try {
      const data = await apiFetch<{ message: string }>(`/api/admin/users/${id}/role`, {
        method: 'POST',
        body: JSON.stringify({ role: nextRole }),
      });
      setFeedback({ type: 'ok', text: data.message });
      loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message || 'Unable to update user role.' });
    } finally {
      setRoleUpdatingId(null);
    }
  }

  async function handleReportAction(reportId: number, status: 'REVIEWED' | 'DISMISSED' | 'ACTION_TAKEN') {
    try {
      await apiFetch(`/api/admin/reports/${reportId}`, {
        method: 'POST',
        body: JSON.stringify({ status }),
      });
      loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message });
    }
  }

  async function handleRemovePoll(pollId: number) {
    try {
      await apiFetch(`/api/admin/polls/${pollId}`, { method: 'DELETE' });
      setFeedback({ type: 'ok', text: `Poll #${pollId} removed and open stakes refunded.` });
      loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message });
    }
  }

  async function handleCoinAdjustment(e: FormEvent) {
    e.preventDefault();
    setFeedback(null);
    setSubmittingAdj(true);
    try {
      const data = await apiFetch('/api/admin/coin-adjustment', {
        method: 'POST',
        body: JSON.stringify({
          targetUsername: adjTarget.trim(),
          direction: adjDirection,
          amount: adjAmount,
          reason: adjReason.trim(),
          confirmed: adjConfirmed,
        }),
      });
      setFeedback({ type: 'ok', text: data.message });
      setAdjTarget('');
      setAdjAmount('');
      setAdjReason('');
      setAdjConfirmed(false);
      loadCoinLedger();
      onRefreshCurrentUser();
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message || 'Adjustment failed.' });
    } finally {
      setSubmittingAdj(false);
    }
  }

  async function handleOwnerAddCoins(e: FormEvent) {
    e.preventDefault();
    setFeedback(null);
    const cleanedAmount = ownerAddAmount.replace(/[\s,._]/g, '');
    if (!/^\d+$/.test(cleanedAmount) || cleanedAmount === '0') {
      setFeedback({ type: 'err', text: 'Enter a valid positive whole coin amount.' });
      return;
    }
    setAddingOwnerCoins(true);
    try {
      const data = await apiFetch<{ message: string; newBalance: string }>(
        '/api/admin/coin-adjustment',
        {
          method: 'POST',
          body: JSON.stringify({
            targetUsername: currentUser.username,
            direction: 'CREDIT',
            amount: cleanedAmount,
            reason: ownerAddReason.trim(),
            confirmed: ownerAddConfirmed,
          }),
        },
      );
      setFeedback({
        type: 'ok',
        text: `Added ${formatCoins(cleanedAmount)} coins to your Owner balance!`,
        sub: `New Owner available balance: ${formatCoins(data.newBalance)} coins`,
      });
      setOwnerAddAmount('');
      setOwnerAddConfirmed(false);
      loadCoinLedger();
      onRefreshCurrentUser();
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message || 'Unable to add coins to Owner balance.' });
    } finally {
      setAddingOwnerCoins(false);
    }
  }

  async function handleSaveSettings(e: FormEvent) {
    e.preventDefault();
    try {
      const data = await apiFetch('/api/admin/settings', {
        method: 'POST',
        body: JSON.stringify({
          dailyTransferLimit: dailyLimitInput,
          dailyRewardAmount: dailyRewardInput,
        }),
      });
      setFeedback({ type: 'ok', text: data.message });
      loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message });
    }
  }

  function generateRandomPromoCode() {
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const arr = new Uint32Array(6);
    crypto.getRandomValues(arr);
    let suffix = '';
    for (let i = 0; i < arr.length; i++) {
      suffix += alphabet[arr[i] % alphabet.length];
    }
    setNewCode(`COIN-${suffix}`);
  }

  async function handleCreatePromoCode(e: FormEvent) {
    e.preventDefault();
    setFeedback(null);
    setCreatingCode(true);
    try {
      const data = await apiFetch<{ message: string; code: PromoCodeItem }>('/api/admin/codes', {
        method: 'POST',
        body: JSON.stringify({
          code: newCode.trim().toUpperCase(),
          rewardCoins: newCodeReward.replace(/[\s,._]/g, ''),
          maxUses: Number(newCodeMaxUses || 100),
          expiresInHours: newCodeExpiresHours.trim() || undefined,
          note: newCodeNote.trim(),
        }),
      });
      setPromoCodes((prev) => [data.code, ...prev]);
      setNewCode('');
      setNewCodeNote('');
      setFeedback({ type: 'ok', text: data.message });
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message || 'Unable to create promo code.' });
    } finally {
      setCreatingCode(false);
    }
  }

  async function handleTogglePromoCode(id: number) {
    try {
      const res = await apiFetch<{ isActive: boolean }>(`/api/admin/codes/${id}/toggle`, {
        method: 'POST',
      });
      setPromoCodes((prev) =>
        prev.map((c) => (c.id === id ? { ...c, isActive: res.isActive } : c)),
      );
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message });
    }
  }

  async function handleDeletePromoCode(id: number) {
    try {
      await apiFetch(`/api/admin/codes/${id}`, { method: 'DELETE' });
      setPromoCodes((prev) => prev.filter((c) => c.id !== id));
      setFeedback({ type: 'ok', text: 'Promo code deleted.' });
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message });
    }
  }

  async function handleGrantAchievement(e: FormEvent) {
    e.preventDefault();
    setGrantingAch(true);
    setFeedback(null);
    try {
      const payload =
        achPresetKey !== 'custom'
          ? { targetUsername: achTargetUser.trim(), presetKey: achPresetKey }
          : {
              targetUsername: achTargetUser.trim(),
              label: achCustomLabel.trim(),
              description: achCustomDesc.trim(),
              accentColor: achCustomColor,
            };
      const res = await apiFetch<{ message: string; achievement: GrantedAchievementItem }>(
        '/api/admin/achievements',
        {
          method: 'POST',
          body: JSON.stringify(payload),
        },
      );
      setGrantedAchs((prev) => [
        res.achievement,
        ...prev.filter((item) => item.id !== res.achievement.id),
      ]);
      setAchCustomLabel('');
      setAchCustomDesc('');
      setFeedback({ type: 'ok', text: res.message });
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message || 'Unable to grant achievement.' });
    } finally {
      setGrantingAch(false);
    }
  }

  async function handleRemoveAchievement(id: number) {
    try {
      await apiFetch(`/api/admin/achievements/${id}`, { method: 'DELETE' });
      setGrantedAchs((prev) => prev.filter((a) => a.id !== id));
      setFeedback({ type: 'ok', text: 'Achievement removed.' });
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message });
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white flex items-center gap-2.5">
            <Crown className="w-6 h-6 text-amber-400" />
            Owner Admin Dashboard
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Platform governance, Sub-Account management, immutable coin ledger, and moderation.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-[#151922] border border-slate-200 dark:border-slate-800">
          <button
            type="button"
            onClick={() => setTab('overview')}
            className={`px-3.5 py-2 rounded-lg text-xs font-semibold cursor-pointer whitespace-nowrap ${
              tab === 'overview' ? 'bg-[#8B5CF6] text-white' : 'text-slate-500 dark:text-slate-300'
            }`}
          >
            Overview &amp; Moderation
          </button>
          <button
            type="button"
            onClick={() => setTab('sub-accounts')}
            className={`px-3.5 py-2 rounded-lg text-xs font-semibold cursor-pointer whitespace-nowrap ${
              tab === 'sub-accounts'
                ? 'bg-[#8B5CF6] text-white'
                : 'text-slate-500 dark:text-slate-300'
            }`}
          >
            Sub-Accounts
          </button>
          <button
            type="button"
            onClick={() => setTab('coins')}
            className={`px-3.5 py-2 rounded-lg text-xs font-semibold cursor-pointer whitespace-nowrap ${
              tab === 'coins' ? 'bg-[#8B5CF6] text-white' : 'text-slate-500 dark:text-slate-300'
            }`}
          >
            Coins &amp; Owner Balance
          </button>
          <button
            type="button"
            onClick={() => setTab('codes')}
            className={`px-3.5 py-2 rounded-lg text-xs font-semibold cursor-pointer whitespace-nowrap ${
              tab === 'codes' ? 'bg-[#8B5CF6] text-white' : 'text-slate-500 dark:text-slate-300'
            }`}
          >
            Promo Codes
          </button>
          <button
            type="button"
            onClick={() => setTab('achievements')}
            className={`px-3.5 py-2 rounded-lg text-xs font-semibold cursor-pointer whitespace-nowrap ${
              tab === 'achievements'
                ? 'bg-[#8B5CF6] text-white'
                : 'text-slate-500 dark:text-slate-300'
            }`}
          >
            Achievements
          </button>
          <button
            type="button"
            onClick={() => setTab('giveaway')}
            className={`px-3.5 py-2 rounded-lg text-xs font-semibold cursor-pointer whitespace-nowrap ${
              tab === 'giveaway' ? 'bg-[#8B5CF6] text-white' : 'text-slate-500 dark:text-slate-300'
            }`}
          >
            Giveaway Manager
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
            className={`p-4 rounded-xl border text-sm space-y-1 ${
              feedback.type === 'ok'
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-500'
                : 'bg-red-500/10 border-red-500/30 text-red-500'
            }`}
          >
            <div className="flex items-center gap-2 font-semibold">
              {feedback.type === 'ok' ? (
                <CheckCircle2 className="w-4 h-4 shrink-0" />
              ) : (
                <AlertCircle className="w-4 h-4 shrink-0" />
              )}
              <span>{feedback.text}</span>
            </div>
            {feedback.sub && <div className="pl-6 text-xs">{feedback.sub}</div>}
            {createdPreviewVerifyUrl && (
              <div className="pl-6 text-xs">
                Verification link:{' '}
                <a
                  href={createdPreviewVerifyUrl}
                  className="underline font-mono break-all"
                >
                  {createdPreviewVerifyUrl}
                </a>
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>

      {/* TAB 1: OVERVIEW & MODERATION */}
      {tab === 'overview' && overview && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4 font-mono tabular-nums">
            <div className="bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl p-5">
              <div className="text-xs font-sans text-slate-500">Registered Users</div>
              <div className="text-2xl font-bold text-slate-900 dark:text-white mt-1">
                {overview.stats.totalUsers}
              </div>
              <div className="text-xs font-sans text-emerald-500 mt-1">
                {overview.stats.verifiedUsers} verified
              </div>
            </div>
            <div className="bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl p-5">
              <div className="text-xs font-sans text-slate-500">Total Polls</div>
              <div className="text-2xl font-bold text-slate-900 dark:text-white mt-1">
                {overview.stats.totalPolls}
              </div>
              <div className="text-xs font-sans text-[#3B82F6] mt-1">
                {overview.stats.activePolls} active
              </div>
            </div>
            <div className="bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl p-5">
              <div className="text-xs font-sans text-slate-500">Total Tax Collected</div>
              <div className="text-2xl font-bold text-amber-400 mt-1 break-all">
                {formatCoins(overview.stats.totalTaxCollected)}
              </div>
              <div className="text-xs font-sans text-slate-400 mt-1">0.3% gift fee</div>
            </div>
            <div className="bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl p-5">
              <div className="text-xs font-sans text-slate-500">Sub-Accounts</div>
              <div className="text-2xl font-bold text-[#8B5CF6] mt-1">
                {overview.stats.subAccountsTotal}
              </div>
              <div className="text-xs font-sans text-slate-400 mt-1">
                {overview.stats.subAccountsActive} active · {overview.stats.subAccountsSuspended}{' '}
                suspended
              </div>
            </div>
          </div>

          {/* Reported Content Queue */}
          <div className="bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl p-6">
            <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white mb-4">
              Reported Content ({overview.reports.length})
            </h2>
            {overview.reports.length === 0 ? (
              <p className="text-sm text-slate-500">No reports in queue.</p>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {overview.reports.map((r: any) => (
                  <div key={r.id} className="py-3.5 flex flex-wrap items-center justify-between gap-4">
                    <div>
                      <div className="text-sm font-semibold text-slate-900 dark:text-white">
                        {r.targetType} #{r.targetId} — {r.reason}
                      </div>
                      <div className="text-xs text-slate-500 mt-0.5">
                        Reported by {r.reporterUsername} · Status: {r.status} ·{' '}
                        {formatDateTime(r.createdAt)}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      {r.targetType === 'POLL' && (
                        <button
                          type="button"
                          onClick={() => handleRemovePoll(r.targetId)}
                          className="px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-500 text-white text-xs font-semibold cursor-pointer"
                        >
                          Remove Poll
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleReportAction(r.id, 'REVIEWED')}
                        className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium cursor-pointer"
                      >
                        Mark Reviewed
                      </button>
                      <button
                        type="button"
                        onClick={() => handleReportAction(r.id, 'DISMISSED')}
                        className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium cursor-pointer"
                      >
                        Dismiss
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Account Moderation Table */}
          <div className="bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800">
              <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Users className="w-4 h-4 text-[#8B5CF6]" />
                User Accounts ({allUsers.length})
              </h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500">
                    <th className="py-3 px-6">User</th>
                    <th className="py-3 px-4">Role</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4 text-right">Available Coins</th>
                    <th className="py-3 px-6 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                  {allUsers.map((u) => (
                    <tr key={u.id}>
                      <td className="py-3 px-6">
                        <div className="font-medium text-slate-900 dark:text-white">
                          {u.username}
                        </div>
                        <div className="text-xs text-slate-400">{u.email}</div>
                      </td>
                      <td className="py-3 px-4 text-xs font-semibold">
                        {u.role === 'OWNER' ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-500/15 text-amber-400 border border-amber-500/30">
                            <Crown className="w-3 h-3" />
                            OWNER
                          </span>
                        ) : u.role === 'SUB_OWNER' ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#8B5CF6]/15 text-[#A78BFA] border border-[#8B5CF6]/30">
                            <Shield className="w-3 h-3" />
                            ADMIN (SUB_OWNER)
                          </span>
                        ) : (
                          <span className="text-slate-500 dark:text-slate-400">USER</span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-xs">
                        <span
                          className={
                            u.status === 'ACTIVE'
                              ? 'text-emerald-500'
                              : u.status === 'SUSPENDED'
                                ? 'text-amber-400'
                                : 'text-red-500'
                          }
                        >
                          {u.status}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums">
                        {formatCoins(u.availableBalance)}
                      </td>
                      <td className="py-3 px-6 text-right space-x-2 whitespace-nowrap">
                        {onOpenProfile && (
                          <button
                            type="button"
                            onClick={() => onOpenProfile(u.username)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-amber-400 text-xs font-medium cursor-pointer"
                          >
                            <Pencil className="w-3 h-3" />
                            Edit Profile
                          </button>
                        )}
                        {u.role !== 'OWNER' && (
                          <>
                            {u.role === 'USER' ? (
                              <button
                                type="button"
                                disabled={roleUpdatingId === u.id}
                                onClick={() => handleUserRole(u.id, 'SUB_OWNER')}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#8B5CF6]/15 hover:bg-[#8B5CF6]/25 border border-[#8B5CF6]/40 text-[#A78BFA] text-xs font-medium cursor-pointer disabled:opacity-50"
                              >
                                <Shield className="w-3 h-3" />
                                Make Admin
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={roleUpdatingId === u.id}
                                onClick={() => handleUserRole(u.id, 'USER')}
                                className="px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-500 dark:text-slate-300 text-xs font-medium cursor-pointer disabled:opacity-50"
                              >
                                Remove Admin
                              </button>
                            )}
                            {u.status !== 'ACTIVE' ? (
                              <button
                                type="button"
                                onClick={() => handleUserStatus(u.id, 'ACTIVE')}
                                className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-xs cursor-pointer"
                              >
                                Activate
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => handleUserStatus(u.id, 'SUSPENDED')}
                                className="px-2.5 py-1 rounded-lg border border-amber-500/40 text-amber-400 text-xs cursor-pointer"
                              >
                                Suspend
                              </button>
                            )}
                            {u.status !== 'BANNED' && (
                              <button
                                type="button"
                                onClick={() => handleUserStatus(u.id, 'BANNED')}
                                className="px-2.5 py-1 rounded-lg border border-red-500/40 text-red-500 text-xs cursor-pointer"
                              >
                                Ban
                              </button>
                            )}
                          </>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Admin Audit Log */}
          <div className="bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl p-6">
            <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white mb-4">
              Administrative Action Log
            </h2>
            <div className="space-y-2 text-xs">
              {overview.adminLogs.map((log: any) => (
                <div
                  key={log.id}
                  className="p-3 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2"
                >
                  <div>
                    <span className="font-mono font-semibold text-[#8B5CF6]">{log.action}</span>{' '}
                    <span className="text-slate-600 dark:text-slate-300">— {log.details}</span>
                  </div>
                  <span className="text-slate-400 font-mono">
                    {log.actorUsername} · {formatDateTime(log.createdAt)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: SUB-ACCOUNTS */}
      {tab === 'sub-accounts' && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 font-mono tabular-nums">
            <div className="bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl p-5">
              <div className="text-xs font-sans text-slate-500">Total Sub-Accounts</div>
              <div className="text-2xl font-bold text-slate-900 dark:text-white mt-1">
                {subStats?.total ?? 0}
              </div>
            </div>
            <div className="bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl p-5">
              <div className="text-xs font-sans text-slate-500">Active Sub-Accounts</div>
              <div className="text-2xl font-bold text-emerald-500 mt-1">
                {subStats?.active ?? 0}
              </div>
            </div>
            <div className="bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl p-5">
              <div className="text-xs font-sans text-slate-500">Suspended Sub-Accounts</div>
              <div className="text-2xl font-bold text-amber-400 mt-1">
                {subStats?.suspended ?? 0}
              </div>
            </div>
            <div className="bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl p-5">
              <div className="text-xs font-sans text-slate-500">Total Coins Assigned</div>
              <div className="text-xl font-bold text-[#8B5CF6] mt-1 break-all">
                {formatCoins(subStats?.totalCoinsAssigned ?? '0')}
              </div>
            </div>
          </div>

          <div className="flex items-center justify-between gap-4">
            <p className="text-sm text-slate-500 dark:text-slate-400">
              Every new sub-account receives the <span className="text-[#A78BFA] font-semibold">SUB_OWNER</span> role and{' '}
              <span className="font-mono font-semibold text-slate-900 dark:text-white">
                124,000,000,000 coins
              </span>{' '}
              automatically.
            </p>
            <button
              type="button"
              onClick={() => {
                setShowCreateSub(!showCreateSub);
                setConfirmingCreateSub(false);
              }}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] text-white font-semibold text-sm transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4" />+ Create Sub-Account
            </button>
          </div>

          {showCreateSub && (
            <div className="bg-white dark:bg-[#151922] border border-[#8B5CF6]/40 rounded-2xl p-6 space-y-4">
              <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                New Sub-Owner Account
              </h2>

              {!confirmingCreateSub ? (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    setConfirmingCreateSub(true);
                  }}
                  className="space-y-4"
                >
                  <div className="grid sm:grid-cols-3 gap-4">
                    <div>
                      <label className="block text-xs font-medium text-slate-500 mb-1.5">
                        Unique Username
                      </label>
                      <input
                        type="text"
                        required
                        minLength={3}
                        maxLength={24}
                        value={subUsername}
                        onChange={(e) => setSubUsername(e.target.value)}
                        placeholder="e.g. sub_operator_1"
                        className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-500 mb-1.5">
                        Email Address
                      </label>
                      <input
                        type="email"
                        required
                        value={subEmail}
                        onChange={(e) => setSubEmail(e.target.value)}
                        placeholder="sub@example.com"
                        className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-500 mb-1.5">
                        Initial Password
                      </label>
                      <div className="flex gap-2">
                        <input
                          type="text"
                          required
                          minLength={8}
                          value={subPassword}
                          onChange={(e) => setSubPassword(e.target.value)}
                          placeholder="Min 8 chars"
                          className="flex-1 px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 text-sm font-mono"
                        />
                        <button
                          type="button"
                          onClick={generateRandomPassword}
                          className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium cursor-pointer"
                          title="Generate secure password"
                        >
                          <RefreshCw className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  </div>
                  <div className="flex justify-end gap-3">
                    <button
                      type="button"
                      onClick={() => setShowCreateSub(false)}
                      className="px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-sm cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      className="px-5 py-2 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] text-white text-sm font-semibold cursor-pointer"
                    >
                      Review Sub-Account
                    </button>
                  </div>
                </form>
              ) : (
                <div className="p-5 rounded-xl bg-[#8B5CF6]/10 border border-[#8B5CF6]/40 space-y-4">
                  <div className="text-sm font-semibold text-slate-900 dark:text-white">
                    Confirm Sub-Account Provisioning
                  </div>
                  <div className="grid sm:grid-cols-4 gap-3 text-xs">
                    <div>
                      <span className="text-slate-400">Username</span>
                      <div className="font-semibold mt-0.5">{subUsername}</div>
                    </div>
                    <div>
                      <span className="text-slate-400">Email</span>
                      <div className="font-semibold mt-0.5">{subEmail}</div>
                    </div>
                    <div>
                      <span className="text-slate-400">Role</span>
                      <div className="font-semibold text-[#A78BFA] mt-0.5">SUB_OWNER</div>
                    </div>
                    <div>
                      <span className="text-slate-400">Automatic Credit</span>
                      <div className="font-mono font-bold text-emerald-500 mt-0.5">
                        124,000,000,000 coins
                      </div>
                    </div>
                  </div>
                  <div className="flex justify-end gap-3">
                    <button
                      type="button"
                      onClick={() => setConfirmingCreateSub(false)}
                      className="px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-sm cursor-pointer"
                    >
                      Back
                    </button>
                    <button
                      type="button"
                      disabled={creatingSub}
                      onClick={handleConfirmCreateSub}
                      className="px-5 py-2 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] text-white text-sm font-semibold cursor-pointer"
                    >
                      {creatingSub ? 'Creating...' : 'Confirm & Credit 124B Coins'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Reset password inline panel */}
          {resetSubTarget && (
            <form
              onSubmit={handleResetSubPassword}
              className="bg-white dark:bg-[#151922] border border-amber-500/40 rounded-2xl p-5 flex flex-wrap items-center gap-3"
            >
              <span className="text-sm font-semibold">
                Reset password for {resetSubTarget.username}:
              </span>
              <input
                type="password"
                required
                minLength={8}
                value={resetSubPw}
                onChange={(e) => setResetSubPw(e.target.value)}
                placeholder="New password (min 8 chars)"
                className="flex-1 min-w-48 px-3.5 py-2 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 text-sm"
              />
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-[#8B5CF6] text-white text-xs font-semibold cursor-pointer"
              >
                Save New Password
              </button>
              <button
                type="button"
                onClick={() => setResetSubTarget(null)}
                className="px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs cursor-pointer"
              >
                Cancel
              </button>
            </form>
          )}

          {/* Sub-Accounts List */}
          <div className="bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
            {subAccounts.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-500">
                No sub-accounts created yet. Click "+ Create Sub-Account" to provision one.
              </div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {subAccounts.map((sub) => (
                  <div key={sub.id} className="p-5 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-4">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-display font-bold text-slate-900 dark:text-white">
                            {sub.username}
                          </span>
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold bg-[#8B5CF6]/20 text-[#A78BFA] border border-[#8B5CF6]/35">
                            <Shield className="w-3 h-3" />
                            SUB-OWNER
                          </span>
                          <span
                            className={`text-xs font-medium ${
                              sub.status === 'ACTIVE' ? 'text-emerald-500' : 'text-amber-400'
                            }`}
                          >
                            · {sub.status}
                          </span>
                          <span className="text-xs text-slate-400">
                            · {sub.emailVerified ? 'Verified' : 'Unverified'}
                          </span>
                        </div>
                        <div className="text-xs text-slate-500 mt-1">
                          {sub.email} · Polls: {sub.pollCount} · Balance:{' '}
                          <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">
                            {formatCoins(sub.totalBalance)} coins
                          </span>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedSubId(expandedSubId === sub.id ? null : sub.id)
                          }
                          className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium cursor-pointer"
                        >
                          {expandedSubId === sub.id ? 'Hide Activity' : 'Activity'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setResetSubTarget(sub)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium cursor-pointer"
                        >
                          <KeyRound className="w-3 h-3" />
                          Reset PW
                        </button>
                        {sub.status === 'ACTIVE' ? (
                          <button
                            type="button"
                            onClick={() => handleSubStatus(sub.id, 'SUSPENDED')}
                            className="px-3 py-1.5 rounded-lg border border-amber-500/40 text-amber-400 text-xs font-medium cursor-pointer"
                          >
                            Suspend
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => handleSubStatus(sub.id, 'ACTIVE')}
                            className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-medium cursor-pointer"
                          >
                            Activate
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleDeleteSub(sub.id)}
                          className="p-1.5 rounded-lg border border-red-500/30 text-red-500 hover:bg-red-500/10 cursor-pointer"
                          title="Delete sub-account"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    {expandedSubId === sub.id && (
                      <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-1.5 text-xs">
                        {sub.recentActivity.length === 0 ? (
                          <p className="text-slate-400">No transactions yet.</p>
                        ) : (
                          sub.recentActivity.map((act) => (
                            <div
                              key={act.id}
                              className="flex items-center justify-between text-slate-600 dark:text-slate-300"
                            >
                              <span>
                                {act.type}: {act.description}
                              </span>
                              <span className="font-mono tabular-nums">
                                {formatCoins(act.amount)} coins
                              </span>
                            </div>
                          ))
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: COIN MANAGEMENT */}
      {tab === 'coins' && coinSummary && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4 font-mono tabular-nums">
            <div className="bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl p-5">
              <div className="text-xs font-sans text-slate-500">Main Owner Balance</div>
              <div className="text-lg font-bold text-amber-400 mt-1 break-all">
                {formatCoins(coinSummary.ownerBalance)}
              </div>
            </div>
            <div className="bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl p-5">
              <div className="text-xs font-sans text-slate-500">Sub-Account Balances</div>
              <div className="text-lg font-bold text-[#8B5CF6] mt-1 break-all">
                {formatCoins(coinSummary.subAccountBalances)}
              </div>
            </div>
            <div className="bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl p-5">
              <div className="text-xs font-sans text-slate-500">User Coin Circulation</div>
              <div className="text-lg font-bold text-[#3B82F6] mt-1 break-all">
                {formatCoins(coinSummary.userCirculation)}
              </div>
            </div>
            <div className="bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl p-5">
              <div className="text-xs font-sans text-slate-500">Total Transferred</div>
              <div className="text-lg font-bold text-slate-900 dark:text-white mt-1 break-all">
                {formatCoins(coinSummary.totalTransferred)}
              </div>
            </div>
            <div className="bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl p-5">
              <div className="text-xs font-sans text-slate-500">Transfer Tax Collected</div>
              <div className="text-lg font-bold text-emerald-500 mt-1 break-all">
                {formatCoins(coinSummary.totalTaxCollected)}
              </div>
            </div>
          </div>

          {/* Dedicated Owner Self-Balance Top-Up */}
          <form
            onSubmit={handleOwnerAddCoins}
            className="bg-white dark:bg-[#151922] border border-amber-500/35 rounded-2xl p-6 space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <Crown className="w-5 h-5 text-amber-400" />
                  Add Coins to Owner Balance ({currentUser.username})
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Directly mint and credit virtual coins to your Main Owner wallet with a permanent ledger record.
                </p>
              </div>
              <div className="text-right font-mono tabular-nums">
                <div className="text-[11px] font-sans text-slate-400">Current Available</div>
                <div className="text-sm font-bold text-amber-400">
                  {formatCoins(currentUser.wallet.availableBalance)} coins
                </div>
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              {[
                { label: '+1,000,000', value: '1000000' },
                { label: '+100,000,000', value: '100000000' },
                { label: '+1,000,000,000', value: '1000000000' },
                { label: '+100,000,000,000', value: '100000000000' },
              ].map((preset) => (
                <button
                  key={preset.value}
                  type="button"
                  onClick={() => setOwnerAddAmount(preset.value)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-mono font-semibold border transition-colors cursor-pointer ${
                    ownerAddAmount === preset.value
                      ? 'bg-amber-500/20 border-amber-400 text-amber-400'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-amber-500/40'
                  }`}
                >
                  {preset.label}
                </button>
              ))}
            </div>

            <div className="grid sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-500 mb-1.5">
                  Coins to Add
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  required
                  value={ownerAddAmount}
                  onChange={(e) => setOwnerAddAmount(e.target.value)}
                  placeholder="Enter coin amount (e.g. 5000000000)"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 text-sm font-mono tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-500 mb-1.5">
                  Audit Note
                </label>
                <input
                  type="text"
                  required
                  minLength={5}
                  value={ownerAddReason}
                  onChange={(e) => setOwnerAddReason(e.target.value)}
                  placeholder="Reason for Owner balance addition"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 text-sm"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-4">
              <label className="flex items-center gap-2.5 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={ownerAddConfirmed}
                  onChange={(e) => setOwnerAddConfirmed(e.target.checked)}
                  className="h-4 w-4 accent-amber-400"
                />
                I confirm crediting these coins to my Main Owner balance.
              </label>

              <button
                type="submit"
                disabled={!ownerAddConfirmed || addingOwnerCoins || !ownerAddAmount.trim()}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-sm font-bold disabled:opacity-40 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                {addingOwnerCoins ? 'Adding Coins...' : 'Add Coins to My Balance'}
              </button>
            </div>
          </form>

          <div className="grid lg:grid-cols-2 gap-6">
            {/* Authorized Balance Adjustment */}
            <form
              onSubmit={handleCoinAdjustment}
              className="bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4"
            >
              <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Coins className="w-4 h-4 text-[#8B5CF6]" />
                Authorized Balance Adjustment
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Historical transactions are immutable. Adjustments append a permanent audited entry
                attributed to {currentUser.username}.
              </p>

              <div className="grid sm:grid-cols-3 gap-3">
                <input
                  type="text"
                  required
                  value={adjTarget}
                  onChange={(e) => setAdjTarget(e.target.value)}
                  placeholder="Username"
                  className="px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 text-sm"
                />
                <select
                  value={adjDirection}
                  onChange={(e) => setAdjDirection(e.target.value as 'CREDIT' | 'DEBIT')}
                  className="px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 text-sm"
                >
                  <option value="CREDIT">Credit (+)</option>
                  <option value="DEBIT">Debit (-)</option>
                </select>
                <input
                  type="text"
                  inputMode="numeric"
                  required
                  value={adjAmount}
                  onChange={(e) => setAdjAmount(e.target.value)}
                  placeholder="Coin amount"
                  className="px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 text-sm font-mono tabular-nums"
                />
              </div>

              <input
                type="text"
                required
                minLength={5}
                value={adjReason}
                onChange={(e) => setAdjReason(e.target.value)}
                placeholder="Mandatory audit reason (min 5 chars)"
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 text-sm"
              />

              <label className="flex items-center gap-2.5 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={adjConfirmed}
                  onChange={(e) => setAdjConfirmed(e.target.checked)}
                  className="h-4 w-4 accent-[#8B5CF6]"
                />
                I confirm this balance adjustment and permanent ledger attribution.
              </label>

              <button
                type="submit"
                disabled={!adjConfirmed || submittingAdj}
                className="px-5 py-2.5 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] text-white text-sm font-semibold disabled:opacity-40 cursor-pointer"
              >
                {submittingAdj ? 'Recording...' : 'Execute Audited Adjustment'}
              </button>
            </form>

            {/* Platform Settings */}
            <form
              onSubmit={handleSaveSettings}
              className="bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4"
            >
              <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                Economy Parameters
              </h2>
              <div>
                <label className="block text-xs font-medium text-slate-500 mb-1.5">
                  Daily User Transfer Limit (coins)
                </label>
                <input
                  type="text"
                  value={dailyLimitInput}
                  onChange={(e) => setDailyLimitInput(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 text-sm font-mono tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-500 mb-1.5">
                  Base Daily Login Reward (coins)
                </label>
                <input
                  type="text"
                  value={dailyRewardInput}
                  onChange={(e) => setDailyRewardInput(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 text-sm font-mono tabular-nums"
                />
              </div>
              <button
                type="submit"
                className="px-5 py-2.5 rounded-xl bg-[#3B82F6] hover:bg-blue-500 text-white text-sm font-semibold cursor-pointer"
              >
                Save Settings
              </button>
            </form>
          </div>

          {/* Immutable Platform Coin Ledger */}
          <div className="bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800">
              <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                Platform Transaction Ledger (Immutable)
              </h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500">
                    <th className="py-3 px-6">User</th>
                    <th className="py-3 px-4">Type</th>
                    <th className="py-3 px-4">Description</th>
                    <th className="py-3 px-4 text-right">Amount</th>
                    <th className="py-3 px-4">Admin</th>
                    <th className="py-3 px-6 text-right">Timestamp</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                  {coinLedger.map((tx) => (
                    <tr key={tx.id}>
                      <td className="py-3 px-6 font-medium text-slate-900 dark:text-white">
                        {tx.username}
                      </td>
                      <td className="py-3 px-4 text-xs font-mono">{tx.type}</td>
                      <td className="py-3 px-4 text-xs text-slate-500 dark:text-slate-300 max-w-md truncate">
                        {tx.description}
                      </td>
                      <td
                        className={`py-3 px-4 text-right font-mono tabular-nums font-semibold ${
                          tx.amount.startsWith('-') ? 'text-red-500' : 'text-emerald-500'
                        }`}
                      >
                        {formatCoins(tx.amount)}
                      </td>
                      <td className="py-3 px-4 text-xs text-amber-400">
                        {tx.performedByUsername || '—'}
                      </td>
                      <td className="py-3 px-6 text-right text-xs text-slate-400 whitespace-nowrap">
                        {formatDateTime(tx.createdAt)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: PROMO / REDEEM CODES */}
      {tab === 'codes' && (
        <motion.div
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.18 }}
          className="space-y-6"
        >
          <form
            onSubmit={handleCreatePromoCode}
            className="bg-white dark:bg-[#151922] border border-[#8B5CF6]/35 rounded-2xl p-6 space-y-5"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <Ticket className="w-5 h-5 text-[#8B5CF6]" />
                  Create Promo / Redeem Code
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Users can enter these codes on their Account page to claim coin rewards once per account.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              {[
                { label: '50,000 (50K)', value: '50000' },
                { label: '250,000 (250K)', value: '250000' },
                { label: '1,000,000 (1M)', value: '1000000' },
                { label: '15,000,000 (15M)', value: '15000000' },
                { label: '50,000,000 (50M)', value: '50000000' },
              ].map((preset) => (
                <button
                  key={preset.value}
                  type="button"
                  onClick={() => setNewCodeReward(preset.value)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-mono font-semibold border transition-colors cursor-pointer ${
                    newCodeReward === preset.value
                      ? 'bg-[#8B5CF6]/20 border-[#8B5CF6] text-[#A78BFA]'
                      : 'border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-300'
                  }`}
                >
                  {preset.label} coins
                </button>
              ))}
            </div>

            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-500 mb-1.5">
                  Code String (3–32 chars)
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    required
                    minLength={3}
                    maxLength={32}
                    value={newCode}
                    onChange={(e) =>
                      setNewCode(e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, ''))
                    }
                    placeholder="e.g. BONUS15M"
                    className="flex-1 min-w-0 px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 text-sm font-mono uppercase"
                  />
                  <button
                    type="button"
                    onClick={generateRandomPromoCode}
                    title="Generate random code"
                    className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:border-[#8B5CF6] cursor-pointer shrink-0"
                  >
                    <RefreshCw className="w-4 h-4" />
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-500 mb-1.5">
                  Reward Coins
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  required
                  value={newCodeReward}
                  onChange={(e) => setNewCodeReward(e.target.value)}
                  placeholder="10000"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 text-sm font-mono tabular-nums"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-500 mb-1.5">
                  Max Redemptions
                </label>
                <input
                  type="number"
                  min={1}
                  max={1000000}
                  required
                  value={newCodeMaxUses}
                  onChange={(e) => setNewCodeMaxUses(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 text-sm font-mono tabular-nums"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-500 mb-1.5">
                  Expires In Hours (optional)
                </label>
                <input
                  type="number"
                  min={1}
                  max={87600}
                  value={newCodeExpiresHours}
                  onChange={(e) => setNewCodeExpiresHours(e.target.value)}
                  placeholder="Never expires"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 text-sm font-mono tabular-nums"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-4">
              <input
                type="text"
                maxLength={120}
                value={newCodeNote}
                onChange={(e) => setNewCodeNote(e.target.value)}
                placeholder="Optional admin note (e.g. Weekend livestream giveaway)"
                className="flex-1 min-w-[240px] px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 text-sm"
              />
              <button
                type="submit"
                disabled={creatingCode || !newCode.trim()}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] text-white text-sm font-semibold disabled:opacity-45 cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-4 h-4" />
                {creatingCode ? 'Creating...' : 'Create Promo Code'}
              </button>
            </div>
          </form>

          {/* Existing Promo Codes Table */}
          <div className="bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                Promo Codes ({promoCodes.length})
              </h2>
            </div>
            {promoCodes.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                No promo codes created yet. Create one above so users can redeem it on their Account page.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500">
                      <th className="py-3 px-6">Code</th>
                      <th className="py-3 px-4 text-right">Reward Coins</th>
                      <th className="py-3 px-4 text-right">Claims</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-4">Note / Expiry</th>
                      <th className="py-3 px-6 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                    {promoCodes.map((c) => (
                      <tr key={c.id} className="hover:bg-slate-50 dark:hover:bg-[#0B0D12]/50">
                        <td className="py-3 px-6 font-mono font-bold text-[#8B5CF6]">
                          {c.code}
                        </td>
                        <td className="py-3 px-4 text-right font-mono font-semibold tabular-nums text-emerald-500">
                          +{formatCoins(c.rewardCoins)}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300">
                          {c.usedCount} / {c.maxUses}
                        </td>
                        <td className="py-3 px-4 text-xs font-semibold">
                          <span className={c.isActive ? 'text-emerald-500' : 'text-slate-400'}>
                            {c.isActive ? 'Active' : 'Disabled'}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-400 max-w-xs truncate">
                          {c.note || '—'}
                          {c.expiresAt ? ` · Exp ${formatDateTime(c.expiresAt)}` : ''}
                        </td>
                        <td className="py-3 px-6 text-right space-x-2 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => handleTogglePromoCode(c.id)}
                            className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:border-[#8B5CF6] cursor-pointer"
                          >
                            {c.isActive ? 'Disable' : 'Enable'}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeletePromoCode(c.id)}
                            className="p-1.5 rounded-lg border border-red-500/30 text-red-500 hover:bg-red-500/10 cursor-pointer"
                            title="Delete code"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </motion.div>
      )}

      {/* TAB 5: ACHIEVEMENTS */}
      {tab === 'achievements' && (
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.2 }}
          className="space-y-6"
        >
          <form
            onSubmit={handleGrantAchievement}
            className="bg-white dark:bg-[#151922] border border-amber-500/35 rounded-2xl p-6 space-y-5"
          >
            <div>
              <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Award className="w-5 h-5 text-amber-400" />
                Grant Profile Achievement
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Award special titles like Owner or Richest — or custom achievements — to your own
                profile or any user&apos;s profile.
              </p>
            </div>

            <div className="flex flex-wrap gap-2">
              {achPresets.map((p) => (
                <button
                  key={p.key}
                  type="button"
                  onClick={() => setAchPresetKey(p.key)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer ${
                    achPresetKey === p.key
                      ? 'bg-amber-500/20 border-amber-400 text-amber-300'
                      : 'border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-300'
                  }`}
                >
                  {p.label}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setAchPresetKey('custom')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer ${
                  achPresetKey === 'custom'
                    ? 'bg-[#8B5CF6]/20 border-[#8B5CF6] text-[#A78BFA]'
                    : 'border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-300'
                }`}
              >
                + Custom Achievement
              </button>
            </div>

            <div className="grid sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-500 mb-1.5">
                  Target Username (e.g. {currentUser.username} or any user)
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    required
                    value={achTargetUser}
                    onChange={(e) => setAchTargetUser(e.target.value)}
                    placeholder="Username"
                    className="flex-1 px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 text-sm focus:outline-none focus:border-[#8B5CF6]"
                  />
                  <button
                    type="button"
                    onClick={() => setAchTargetUser(currentUser.username)}
                    className="px-3 py-2 rounded-xl border border-amber-500/40 text-amber-400 text-xs font-semibold cursor-pointer whitespace-nowrap"
                  >
                    Self ({currentUser.username})
                  </button>
                </div>
              </div>

              {achPresetKey === 'custom' && (
                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1.5">
                    Custom Title &amp; Color
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      required
                      minLength={2}
                      maxLength={48}
                      value={achCustomLabel}
                      onChange={(e) => setAchCustomLabel(e.target.value)}
                      placeholder="e.g. High Roller"
                      className="flex-1 px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 text-sm"
                    />
                    <input
                      type="color"
                      value={achCustomColor}
                      onChange={(e) => setAchCustomColor(e.target.value)}
                      className="h-10 w-12 rounded-xl cursor-pointer bg-transparent border-0"
                    />
                  </div>
                </div>
              )}
            </div>

            {achPresetKey === 'custom' && (
              <div>
                <label className="block text-xs font-medium text-slate-500 mb-1.5">
                  Description
                </label>
                <input
                  type="text"
                  maxLength={180}
                  value={achCustomDesc}
                  onChange={(e) => setAchCustomDesc(e.target.value)}
                  placeholder="Describe why this achievement was awarded"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 text-sm"
                />
              </div>
            )}

            <button
              type="submit"
              disabled={grantingAch}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-sm font-bold disabled:opacity-50 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              {grantingAch ? 'Granting...' : 'Grant Achievement'}
            </button>
          </form>

          <div className="bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800">
              <h3 className="font-display font-bold text-slate-900 dark:text-white">
                Owner-Granted Achievements
              </h3>
            </div>
            {grantedAchs.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                No custom achievements granted yet. Built-in Owner and Richest badges still appear
                automatically on eligible profiles.
              </div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {grantedAchs.map((g) => (
                  <div
                    key={g.id}
                    className="px-6 py-4 flex flex-wrap items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span
                          className="font-semibold text-sm"
                          style={{ color: g.accentColor }}
                        >
                          {g.label}
                        </span>
                        <span className="text-xs text-slate-500">· @{g.username}</span>
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        {g.description}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRemoveAchievement(g.id)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-red-500/30 text-red-500 hover:bg-red-500/10 text-xs font-semibold cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Remove
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </motion.div>
      )}

      {tab === 'giveaway' && (
        <motion.div
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.16 }}
          className="bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl p-6 sm:p-8 space-y-6"
        >
          <div className="flex items-center justify-between gap-4">
            <div>
              <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Gift className="w-5 h-5 text-[#8B5CF6]" />
                Owner Giveaway Manager
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Configure how many coins users can claim from the public Giveaway page.
              </p>
            </div>
            {giveawayStats && (
              <div className="text-right font-mono tabular-nums">
                <div className="text-xs text-slate-500">Total Claims</div>
                <div className="text-sm font-bold text-emerald-500">
                  {giveawayStats.totalClaimsCount.toLocaleString()} users ({formatCompactCoins(giveawayStats.totalCoinsDistributed)})
                </div>
              </div>
            )}
          </div>

          <form onSubmit={handleSaveGiveaway} className="space-y-4 pt-2">
            <div className="grid sm:grid-cols-2 gap-4">
              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Giveaway Reward Amount (Coins per user)
                </span>
                <input
                  type="text"
                  required
                  value={giveawayRewardCoins}
                  onChange={(e) => setGiveawayRewardCoins(e.target.value)}
                  placeholder="e.g. 50000000"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 text-sm font-mono tabular-nums focus:outline-none focus:border-[#8B5CF6]"
                />
                <span className="text-[11px] text-slate-400">
                  Current reward: {formatCoins(giveawayRewardCoins)} coins
                </span>
              </label>

              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Giveaway Title
                </span>
                <input
                  type="text"
                  required
                  maxLength={80}
                  value={giveawayTitle}
                  onChange={(e) => setGiveawayTitle(e.target.value)}
                  placeholder="Owner Mega Coin Giveaway"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 text-sm focus:outline-none focus:border-[#8B5CF6]"
                />
              </label>
            </div>

            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Giveaway Description
              </span>
              <textarea
                rows={3}
                maxLength={280}
                value={giveawayDescription}
                onChange={(e) => setGiveawayDescription(e.target.value)}
                placeholder="Claim free coins set by the Owner right now!"
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 text-sm focus:outline-none focus:border-[#8B5CF6]"
              />
            </label>

            <div className="flex items-center gap-2 pt-1">
              <input
                type="checkbox"
                id="giveawayActiveToggle"
                checked={giveawayActive}
                onChange={(e) => setGiveawayActive(e.target.checked)}
                className="rounded border-slate-400 w-4 h-4 text-[#8B5CF6]"
              />
              <label htmlFor="giveawayActiveToggle" className="text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer">
                Giveaway is Active (users can claim)
              </label>
            </div>

            <div className="pt-3">
              <button
                type="submit"
                disabled={savingGiveaway}
                className="inline-flex items-center gap-2 px-6 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-sm font-bold disabled:opacity-50 cursor-pointer shadow"
              >
                {savingGiveaway ? 'Saving Settings...' : 'Save Giveaway Settings'}
              </button>
            </div>
          </form>
        </motion.div>
      )}
    </div>
  );
}
