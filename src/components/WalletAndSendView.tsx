import { useEffect, useState, type FormEvent } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertCircle,
  ArrowDownLeft,
  ArrowUpRight,
  CheckCircle2,
  Gift,
  Lock,
  Send,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { calculateTaxBigInt, formatCoins, formatDateTime } from '../lib/format';
import type { AuthUser, PublicUser, TransactionItem, WalletSummary } from '../types/coinpoll';
import { CoinIcon, RoleAndVerifiedBadges, UserAvatar } from './BrandMark';

interface WalletAndSendViewProps {
  mode: 'wallet' | 'transactions';
  currentUser: AuthUser;
  initialRecipient?: string | null;
  onWalletUpdate: (wallet: WalletSummary) => void;
  onOpenProfile: (username: string) => void;
}

const TX_TYPE_FILTERS = [
  { value: 'ALL', label: 'All Types' },
  { value: 'POLL_STAKE', label: 'Poll Stake' },
  { value: 'POLL_WINNINGS', label: 'Poll Winnings' },
  { value: 'POLL_REFUND', label: 'Poll Refunds' },
  { value: 'COINS_RECEIVED', label: 'Coins Received' },
  { value: 'COINS_SENT', label: 'Coins Sent' },
  { value: 'TRANSFER_TAX', label: 'Transfer Tax' },
  { value: 'DAILY_REWARD', label: 'Daily Rewards' },
  { value: 'PROMO_CODE', label: 'Promo Codes' },
  { value: 'SHOP_PACK', label: 'Shop Packs' },
  { value: 'SHOP_CHEST', label: 'Mystery Chests' },
  { value: 'SHOP_PURCHASE', label: 'Shop Unlocks' },
  { value: 'CRYPTO_CREATE', label: 'Coin Launches' },
  { value: 'MARKET_BUY', label: 'Crypto Buys' },
  { value: 'MARKET_SELL', label: 'Crypto Sells' },
  { value: 'CRYPTO_SENT', label: 'Crypto Sent' },
  { value: 'CRYPTO_RECEIVED', label: 'Crypto Received' },
  { value: 'POLYMARKET_BET', label: 'Polymarket Bets' },
  { value: 'POLYMARKET_WIN', label: 'Polymarket Wins' },
  { value: 'POLYMARKET_REFUND', label: 'Polymarket Refunds' },
];

export function WalletAndSendView({
  mode,
  currentUser,
  initialRecipient = null,
  onWalletUpdate,
  onOpenProfile,
}: WalletAndSendViewProps) {
  const [wallet, setWallet] = useState<WalletSummary>(currentUser.wallet);
  const [transactions, setTransactions] = useState<TransactionItem[]>([]);
  const [typeFilter, setTypeFilter] = useState('ALL');
  const [dailyClaimable, setDailyClaimable] = useState(false);
  const [nextRewardAt, setNextRewardAt] = useState<string | null>(null);
  const [dailyStreak, setDailyStreak] = useState(currentUser.dailyStreak);
  const [loading, setLoading] = useState(true);

  // Send Coins state
  const [receiverUsername, setReceiverUsername] = useState(initialRecipient || '');
  const [lookupUser, setLookupUser] = useState<PublicUser | null>(null);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [sendAmount, setSendAmount] = useState('');
  const [sendMessage, setSendMessage] = useState('');
  const [confirmingSend, setConfirmingSend] = useState(false);
  const [sending, setSending] = useState(false);

  useEffect(() => {
    if (initialRecipient) {
      setReceiverUsername(initialRecipient);
      handleLookupRecipient(initialRecipient);
    }
  }, [initialRecipient]);

  const [claimingDaily, setClaimingDaily] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  async function loadWallet(filter = typeFilter) {
    setLoading(true);
    try {
      const data = await apiFetch<{
        wallet: WalletSummary;
        dailyRewardClaimable: boolean;
        nextRewardAt: string | null;
        dailyStreak: number;
        transactions: TransactionItem[];
      }>(`/api/wallet?type=${encodeURIComponent(filter)}`);
      setWallet(data.wallet);
      setTransactions(data.transactions);
      setDailyClaimable(data.dailyRewardClaimable);
      setNextRewardAt(data.nextRewardAt);
      setDailyStreak(data.dailyStreak);
      onWalletUpdate(data.wallet);
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message || 'Unable to load wallet.' });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadWallet(typeFilter);
  }, [typeFilter]);

  async function handleClaimDaily() {
    setFeedback(null);
    setClaimingDaily(true);
    try {
      const data = await apiFetch<{
        wallet: WalletSummary;
        streak: number;
        message: string;
      }>('/api/wallet/daily-reward', { method: 'POST' });
      setWallet(data.wallet);
      onWalletUpdate(data.wallet);
      setDailyClaimable(false);
      setDailyStreak(data.streak);
      setFeedback({ type: 'ok', text: data.message });
      loadWallet(typeFilter);
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message || 'Unable to claim daily reward.' });
    } finally {
      setClaimingDaily(false);
    }
  }

  async function handleLookupRecipient(name: string) {
    setLookupError(null);
    setLookupUser(null);
    const trimmed = name.trim();
    if (!trimmed) return;
    if (trimmed.toLowerCase() === currentUser.username.toLowerCase()) {
      setLookupError('You cannot send coins to yourself.');
      return;
    }
    try {
      const data = await apiFetch<{ user: PublicUser }>(
        `/api/users/lookup?username=${encodeURIComponent(trimmed)}`,
      );
      setLookupUser(data.user);
    } catch (err: any) {
      setLookupError(err.message || 'User not found.');
    }
  }

  const taxPreview = calculateTaxBigInt(sendAmount);
  const availBig = BigInt(wallet.availableBalance || '0');
  const canSubmitSend =
    currentUser.emailVerified &&
    taxPreview.valid &&
    taxPreview.amount <= availBig &&
    receiverUsername.trim().length > 0 &&
    receiverUsername.trim().toLowerCase() !== currentUser.username.toLowerCase();

  function handleReviewSend(e: FormEvent) {
    e.preventDefault();
    setFeedback(null);
    if (!canSubmitSend) {
      setFeedback({
        type: 'err',
        text: 'Check recipient username, minimum amount (2 coins), and available balance.',
      });
      return;
    }
    setConfirmingSend(true);
  }

  async function handleConfirmSend() {
    setSending(true);
    setFeedback(null);
    try {
      const data = await apiFetch<{ message: string; wallet: WalletSummary }>(
        '/api/wallet/send',
        {
          method: 'POST',
          body: JSON.stringify({
            receiverUsername: receiverUsername.trim(),
            amount: taxPreview.amount.toString(),
            message: sendMessage.trim(),
          }),
        },
      );
      setWallet(data.wallet);
      onWalletUpdate(data.wallet);
      setFeedback({ type: 'ok', text: data.message });
      setReceiverUsername('');
      setLookupUser(null);
      setSendAmount('');
      setSendMessage('');
      setConfirmingSend(false);
      loadWallet(typeFilter);
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message || 'Transfer failed.' });
      setConfirmingSend(false);
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
            {mode === 'wallet' ? 'Wallet & Coin Gifting' : 'Transaction Ledger'}
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            {mode === 'wallet'
              ? 'Manage your CoinPoll balances, claim daily rewards, and send coins to other users.'
              : 'Permanent record of every coin stake, reward payout, gift transfer, and tax.'}
          </p>
        </div>

        {mode === 'wallet' && currentUser.emailVerified && (
          <button
            type="button"
            disabled={!dailyClaimable || claimingDaily}
            onClick={handleClaimDaily}
            className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap ${
              dailyClaimable
                ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
                : 'bg-slate-200 dark:bg-[#151922] border border-slate-300 dark:border-slate-800 text-slate-500 dark:text-slate-400 cursor-not-allowed'
            }`}
          >
            <Gift className="w-4 h-4" />
            {claimingDaily
              ? 'Claiming...'
              : dailyClaimable
                ? `Claim Daily Reward (${dailyStreak > 0 ? `Day ${dailyStreak + 1}` : '25K+ Coins'})`
                : nextRewardAt
                  ? `Next Reward: ${formatDateTime(nextRewardAt)}`
                  : 'Daily Reward Claimed'}
          </button>
        )}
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

      {mode === 'wallet' && (
        <>
          {/* Large Coin Balance & Metrics Grid */}
          <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.2 }}
            className="bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl p-6 sm:p-8"
          >
            <div className="flex flex-wrap items-end justify-between gap-6 pb-6 border-b border-slate-200 dark:border-slate-800">
              <div>
                <div className="text-xs font-medium text-slate-500 dark:text-slate-400 flex items-center gap-2">
                  <CoinIcon className="w-4 h-4" />
                  Total Coin Balance
                </div>
                <div className="mt-2 font-mono text-3xl sm:text-4xl font-bold text-slate-900 dark:text-white tabular-nums tracking-tight break-all">
                  {formatCoins(wallet.totalBalance)}{' '}
                  <span className="text-base font-sans font-medium text-[#8B5CF6]">coins</span>
                </div>
              </div>
              <div className="text-right font-mono tabular-nums">
                <div className="text-xs font-sans text-slate-500 dark:text-slate-400">
                  Daily Reward Streak
                </div>
                <div className="text-lg font-bold text-emerald-500">{dailyStreak} days</div>
              </div>
            </div>

            <div className="mt-6 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-5 font-mono tabular-nums">
              <div>
                <div className="text-xs font-sans text-slate-500 dark:text-slate-400">
                  Available Coins
                </div>
                <div className="mt-1 text-base font-bold text-emerald-500 break-all">
                  {formatCoins(wallet.availableBalance)}
                </div>
              </div>
              <div>
                <div className="text-xs font-sans text-slate-500 dark:text-slate-400">
                  Locked Coins
                </div>
                <div className="mt-1 text-base font-bold text-[#3B82F6] break-all">
                  {formatCoins(wallet.lockedBalance)}
                </div>
              </div>
              <div>
                <div className="text-xs font-sans text-slate-500 dark:text-slate-400">
                  Total Earned
                </div>
                <div className="mt-1 text-base font-bold text-slate-900 dark:text-white break-all">
                  {formatCoins(wallet.totalEarned)}
                </div>
              </div>
              <div>
                <div className="text-xs font-sans text-slate-500 dark:text-slate-400">
                  Total Spent
                </div>
                <div className="mt-1 text-base font-bold text-slate-900 dark:text-white break-all">
                  {formatCoins(wallet.totalSpent)}
                </div>
              </div>
              <div>
                <div className="text-xs font-sans text-slate-500 dark:text-slate-400">
                  Coins Received
                </div>
                <div className="mt-1 text-base font-bold text-emerald-500 break-all">
                  {formatCoins(wallet.coinsReceived)}
                </div>
              </div>
              <div>
                <div className="text-xs font-sans text-slate-500 dark:text-slate-400">
                  Coins Sent
                </div>
                <div className="mt-1 text-base font-bold text-slate-900 dark:text-white break-all">
                  {formatCoins(wallet.coinsSent)}
                </div>
              </div>
            </div>
          </motion.div>

          {/* Send Coins Section */}
          <div className="bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl p-6 sm:p-8">
            <div className="flex items-center justify-between gap-4 mb-5">
              <div>
                <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <Send className="w-4 h-4 text-[#8B5CF6]" />
                  Send Coins to User
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Every transfer carries a 0.3% transaction tax rounded up to the nearest integer coin.
                </p>
              </div>
            </div>

            {!currentUser.emailVerified ? (
              <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-400 text-sm flex items-center gap-2">
                <Lock className="w-4 h-4 shrink-0" />
                Verify your email address before sending coins to other users.
              </div>
            ) : !confirmingSend ? (
              <form onSubmit={handleReviewSend} className="space-y-4">
                <div className="grid sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                      Receiver Username
                    </label>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        required
                        value={receiverUsername}
                        onChange={(e) => {
                          setReceiverUsername(e.target.value);
                          setLookupUser(null);
                          setLookupError(null);
                        }}
                        placeholder="e.g. alex_vega"
                        className="flex-1 px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 text-sm focus:outline-none focus:border-[#8B5CF6]"
                      />
                      <button
                        type="button"
                        onClick={() => handleLookupRecipient(receiverUsername)}
                        className="px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap"
                      >
                        Check
                      </button>
                    </div>
                    {lookupError && (
                      <p className="mt-1 text-xs text-red-500">{lookupError}</p>
                    )}
                    {lookupUser && (
                      <div className="mt-2 flex items-center gap-2 text-xs text-emerald-500">
                        <UserAvatar
                          username={lookupUser.username}
                          avatarUrl={lookupUser.avatarUrl}
                          size="xs"
                        />
                        <span className="font-semibold">{lookupUser.username}</span>
                        <RoleAndVerifiedBadges
                          role={lookupUser.role}
                          emailVerified={lookupUser.emailVerified}
                        />
                      </div>
                    )}
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                      Coin Amount (Available: {formatCoins(wallet.availableBalance)})
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      required
                      value={sendAmount}
                      onChange={(e) => setSendAmount(e.target.value)}
                      placeholder="e.g. 1000"
                      className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 text-sm font-mono tabular-nums focus:outline-none focus:border-[#8B5CF6]"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                    Optional Message
                  </label>
                  <input
                    type="text"
                    maxLength={240}
                    value={sendMessage}
                    onChange={(e) => setSendMessage(e.target.value)}
                    placeholder="Thanks for the great poll!"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 text-sm focus:outline-none focus:border-[#8B5CF6]"
                  />
                </div>

                {taxPreview.valid && (
                  <div className="p-4 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 grid sm:grid-cols-3 gap-4 text-xs font-mono tabular-nums">
                    <div>
                      <span className="font-sans text-slate-500">Sending</span>
                      <div className="text-sm font-bold text-slate-900 dark:text-white mt-0.5">
                        {formatCoins(taxPreview.amount)} coins
                      </div>
                    </div>
                    <div>
                      <span className="font-sans text-slate-500">Transfer tax (0.3% ceil)</span>
                      <div className="text-sm font-bold text-amber-400 mt-0.5">
                        {formatCoins(taxPreview.tax)} coins
                      </div>
                    </div>
                    <div>
                      <span className="font-sans text-slate-500">Receiver receives</span>
                      <div className="text-sm font-bold text-emerald-500 mt-0.5">
                        {formatCoins(taxPreview.received)} coins
                      </div>
                    </div>
                  </div>
                )}

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={!canSubmitSend}
                    className="px-5 py-2.5 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] text-white text-sm font-semibold disabled:opacity-40 cursor-pointer"
                  >
                    Review Transfer
                  </button>
                </div>
              </form>
            ) : (
              /* Transfer Confirmation Screen */
              <div className="p-5 rounded-xl bg-[#8B5CF6]/10 border border-[#8B5CF6]/40 space-y-4">
                <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
                  Confirm Coin Transfer
                </h3>
                <div className="grid sm:grid-cols-2 lg:grid-cols-5 gap-3 text-sm font-mono tabular-nums">
                  <div className="p-3 rounded-lg bg-white/80 dark:bg-[#0B0D12]/80">
                    <div className="text-xs font-sans text-slate-500">Sender</div>
                    <div className="font-sans font-semibold mt-0.5">{currentUser.username}</div>
                  </div>
                  <div className="p-3 rounded-lg bg-white/80 dark:bg-[#0B0D12]/80">
                    <div className="text-xs font-sans text-slate-500">Receiver</div>
                    <div className="font-sans font-semibold text-[#8B5CF6] mt-0.5">
                      {receiverUsername.trim()}
                    </div>
                  </div>
                  <div className="p-3 rounded-lg bg-white/80 dark:bg-[#0B0D12]/80">
                    <div className="text-xs font-sans text-slate-500">Amount</div>
                    <div className="font-semibold mt-0.5">{formatCoins(taxPreview.amount)}</div>
                  </div>
                  <div className="p-3 rounded-lg bg-white/80 dark:bg-[#0B0D12]/80">
                    <div className="text-xs font-sans text-slate-500">Tax (0.3%)</div>
                    <div className="font-semibold text-amber-400 mt-0.5">
                      {formatCoins(taxPreview.tax)}
                    </div>
                  </div>
                  <div className="p-3 rounded-lg bg-white/80 dark:bg-[#0B0D12]/80">
                    <div className="text-xs font-sans text-slate-500">Final Received</div>
                    <div className="font-semibold text-emerald-500 mt-0.5">
                      {formatCoins(taxPreview.received)}
                    </div>
                  </div>
                </div>
                <div className="flex justify-end gap-3">
                  <button
                    type="button"
                    onClick={() => setConfirmingSend(false)}
                    className="px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-sm font-medium cursor-pointer"
                  >
                    Back
                  </button>
                  <button
                    type="button"
                    disabled={sending}
                    onClick={handleConfirmSend}
                    className="px-5 py-2 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] text-white text-sm font-semibold cursor-pointer"
                  >
                    {sending ? 'Sending Coins...' : 'Confirm & Send Coins'}
                  </button>
                </div>
              </div>
            )}
          </div>
        </>
      )}

      {/* Transaction History Table */}
      <div className="bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-4">
          <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
            Transaction History
          </h2>
          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            className="px-3 py-1.5 rounded-lg bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 text-xs font-medium"
          >
            {TX_TYPE_FILTERS.map((f) => (
              <option key={f.value} value={f.value}>
                {f.label}
              </option>
            ))}
          </select>
        </div>

        {loading ? (
          <div className="p-6 space-y-3 animate-pulse">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="h-10 bg-slate-200 dark:bg-slate-800 rounded" />
            ))}
          </div>
        ) : transactions.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
            No transactions recorded for this filter yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-6 font-medium">Type</th>
                  <th className="py-3 px-4 font-medium">Description</th>
                  <th className="py-3 px-4 font-medium text-right">Amount</th>
                  <th className="py-3 px-4 font-medium text-right">Balance After</th>
                  <th className="py-3 px-6 font-medium text-right">Date</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 text-sm">
                {transactions.map((tx) => {
                  const isNegative = tx.amount.startsWith('-');
                  return (
                    <tr
                      key={tx.id}
                      className="hover:bg-slate-50 dark:hover:bg-[#0B0D12]/50 transition-colors"
                    >
                      <td className="py-3 px-6 whitespace-nowrap">
                        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-200">
                          {isNegative ? (
                            <ArrowUpRight className="w-3.5 h-3.5 text-red-500" />
                          ) : (
                            <ArrowDownLeft className="w-3.5 h-3.5 text-emerald-500" />
                          )}
                          {tx.type.replace(/_/g, ' ')}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-slate-600 dark:text-slate-300 max-w-md">
                        <div className="truncate">{tx.description}</div>
                        {tx.counterpartyUsername && (
                          <button
                            type="button"
                            onClick={() => onOpenProfile(tx.counterpartyUsername!)}
                            className="text-xs text-[#8B5CF6] hover:underline cursor-pointer"
                          >
                            @{tx.counterpartyUsername}
                          </button>
                        )}
                      </td>
                      <td
                        className={`py-3 px-4 text-right font-mono font-semibold tabular-nums whitespace-nowrap ${
                          isNegative ? 'text-red-500' : 'text-emerald-500'
                        }`}
                      >
                        {isNegative ? '' : '+'}
                        {formatCoins(tx.amount)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-slate-700 dark:text-slate-300 tabular-nums whitespace-nowrap">
                        {formatCoins(tx.balanceAfter)}
                      </td>
                      <td className="py-3 px-6 text-right text-xs text-slate-400 whitespace-nowrap">
                        {formatDateTime(tx.createdAt)}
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
