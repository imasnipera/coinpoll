import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertCircle,
  ArrowLeft,
  Award,
  Check,
  CheckCircle2,
  Clock,
  Coins,
  Gift,
  Package,
  ShoppingBag,
  Sparkles,
  Ticket,
} from 'lucide-react';
import { apiFetch, updateInMemoryUser } from '../lib/api';
import { formatCoins, formatCompactCoins, formatDateTime } from '../lib/format';
import type { AuthUser, ShopCatalogItem, ShopPurchaseItem } from '../types/coinpoll';
import { CoinIcon, UserAvatar } from './BrandMark';

interface CoinShopViewProps {
  currentUser: AuthUser;
  onUserUpdated: (user: AuthUser) => void;
  onBackHome: () => void;
}

type ShopTab = 'all' | 'packs' | 'cosmetics' | 'history';

const BADGE_LABELS: Record<string, string> = {
  badge_trend_hunter: 'Trend Hunter',
  badge_market_shark: 'Market Shark',
  badge_oracle_crown: 'Oracle Crown',
  badge_diamond_hands: 'Diamond Hands',
  badge_coin_tycoon: 'Coin Tycoon',
};

export function CoinShopView({ currentUser, onUserUpdated, onBackHome }: CoinShopViewProps) {
  const [tab, setTab] = useState<ShopTab>('all');
  const [items, setItems] = useState<ShopCatalogItem[]>([]);
  const [ownedKeys, setOwnedKeys] = useState<string[]>([]);
  const [equippedBadge, setEquippedBadge] = useState(currentUser.equippedBadge || '');
  const [equippedFrame, setEquippedFrame] = useState(currentUser.equippedFrame || '');
  const [dailyDropNextAt, setDailyDropNextAt] = useState<string | null>(null);
  const [history, setHistory] = useState<ShopPurchaseItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [chestReveal, setChestReveal] = useState<{
    name: string;
    cost: string;
    reward: string;
  } | null>(null);

  // Quick promo code redeem in shop
  const [promoCode, setPromoCode] = useState('');
  const [redeemingCode, setRedeemingCode] = useState(false);

  const loadShop = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiFetch<{
        items: ShopCatalogItem[];
        ownedKeys: string[];
        equippedBadge: string;
        equippedFrame: string;
        dailyDropNextAt: string | null;
        history: ShopPurchaseItem[];
      }>('/api/shop/catalog');
      setItems(data.items);
      setOwnedKeys(data.ownedKeys);
      setEquippedBadge(data.equippedBadge || '');
      setEquippedFrame(data.equippedFrame || '');
      setDailyDropNextAt(data.dailyDropNextAt);
      setHistory(data.history);
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message || 'Unable to load Coin Shop.' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadShop();
  }, [loadShop]);

  async function handleBuy(item: ShopCatalogItem) {
    setBusyKey(item.key);
    setFeedback(null);
    setChestReveal(null);
    try {
      const res = await apiFetch<{
        message: string;
        rewardCoins: string;
        user: AuthUser;
        purchase: ShopPurchaseItem;
      }>('/api/shop/buy', {
        method: 'POST',
        body: JSON.stringify({ itemKey: item.key }),
      });

      onUserUpdated(res.user);
      updateInMemoryUser(res.user);
      setEquippedBadge(res.user.equippedBadge || '');
      setEquippedFrame(res.user.equippedFrame || '');
      setHistory((prev) => [res.purchase, ...prev]);

      if (item.oneTime) {
        setOwnedKeys((prev) => (prev.includes(item.key) ? prev : [...prev, item.key]));
      }
      if (item.key === 'daily_vault_bonus') {
        setDailyDropNextAt(new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString());
      }
      if (item.category === 'CHEST') {
        setChestReveal({
          name: item.name,
          cost: item.priceCoins,
          reward: res.rewardCoins,
        });
      }
      setFeedback({ type: 'ok', text: res.message });
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message || 'Purchase failed.' });
    } finally {
      setBusyKey(null);
    }
  }

  async function handleEquip(category: 'BADGE' | 'FRAME', itemKey: string) {
    setBusyKey(`equip:${itemKey}`);
    setFeedback(null);
    try {
      const nextKey =
        (category === 'BADGE' ? equippedBadge : equippedFrame) === itemKey ? '' : itemKey;
      const res = await apiFetch<{ message: string; user: AuthUser }>('/api/shop/equip', {
        method: 'POST',
        body: JSON.stringify({ category, itemKey: nextKey }),
      });
      onUserUpdated(res.user);
      updateInMemoryUser(res.user);
      setEquippedBadge(res.user.equippedBadge || '');
      setEquippedFrame(res.user.equippedFrame || '');
      setFeedback({ type: 'ok', text: res.message });
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message || 'Unable to update cosmetic.' });
    } finally {
      setBusyKey(null);
    }
  }

  async function handleRedeemPromo(e: FormEvent) {
    e.preventDefault();
    if (!promoCode.trim()) return;
    setRedeemingCode(true);
    setFeedback(null);
    try {
      const res = await apiFetch<{ message: string; user: AuthUser }>('/api/auth/redeem-code', {
        method: 'POST',
        body: JSON.stringify({ code: promoCode.trim() }),
      });
      onUserUpdated(res.user);
      updateInMemoryUser(res.user);
      setPromoCode('');
      setFeedback({ type: 'ok', text: res.message });
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message || 'Invalid or expired code.' });
    } finally {
      setRedeemingCode(false);
    }
  }

  const availableCoins = BigInt(currentUser.wallet.availableBalance || '0');
  const packsAndChests = items.filter((i) => i.category === 'PACK' || i.category === 'CHEST');
  const badges = items.filter((i) => i.category === 'BADGE');
  const frames = items.filter((i) => i.category === 'FRAME');

  const showPacks = tab === 'all' || tab === 'packs';
  const showCosmetics = tab === 'all' || tab === 'cosmetics';
  const showHistory = tab === 'history';

  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
      className="space-y-6"
    >
      {/* Header & Balance Banner */}
      <div className="bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl p-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <UserAvatar
              username={currentUser.username}
              avatarUrl={currentUser.avatarUrl}
              frameKey={equippedFrame}
              size="lg"
            />
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white tracking-tight">
                  Coin Shop
                </h1>
                {equippedBadge && BADGE_LABELS[equippedBadge] && (
                  <span className="text-xs font-semibold text-[#8B5CF6]">
                    · {BADGE_LABELS[equippedBadge]}
                  </span>
                )}
              </div>
              <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
                Claim free coin packs, open mystery chests, and unlock profile titles & avatar frames.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <div className="px-4 py-2.5 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 text-right">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Available Coins</div>
              <div className="font-mono text-lg font-bold text-slate-900 dark:text-white tabular-nums flex items-center justify-end gap-1.5">
                <CoinIcon className="w-4 h-4" />
                {formatCompactCoins(currentUser.wallet.availableBalance)}
              </div>
            </div>
            <button
              type="button"
              onClick={onBackHome}
              className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800/70 text-xs font-medium text-slate-600 dark:text-slate-300 cursor-pointer whitespace-nowrap"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Home
            </button>
          </div>
        </div>

        {/* Navigation Tabs + Quick Redeem Code */}
        <div className="mt-6 pt-5 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-1.5 p-1 bg-slate-100 dark:bg-[#0B0D12] rounded-xl border border-slate-200 dark:border-slate-800">
            {(
              [
                { id: 'all', label: 'All Items' },
                { id: 'packs', label: 'Packs & Chests' },
                { id: 'cosmetics', label: 'Titles & Frames' },
                { id: 'history', label: `History (${history.length})` },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  tab === item.id
                    ? 'bg-[#8B5CF6] text-white'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          <form onSubmit={handleRedeemPromo} className="flex items-center gap-2">
            <div className="relative">
              <Ticket className="w-3.5 h-3.5 text-[#8B5CF6] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                maxLength={32}
                value={promoCode}
                onChange={(e) => setPromoCode(e.target.value.toUpperCase())}
                placeholder="Redeem promo code"
                className="pl-8 pr-3 py-2 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 text-xs font-mono uppercase tracking-wider w-44 sm:w-52 focus:outline-none focus:border-[#8B5CF6]"
              />
            </div>
            <button
              type="submit"
              disabled={redeemingCode || !promoCode.trim()}
              className="px-3.5 py-2 rounded-xl bg-[#3B82F6] hover:bg-[#2563EB] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
            >
              {redeemingCode ? 'Applying...' : 'Redeem'}
            </button>
          </form>
        </div>
      </div>

      {/* Feedback & Chest Opening Reveal */}
      <AnimatePresence>
        {feedback && (
          <motion.div
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.18 }}
            className={`flex items-start gap-2.5 p-3.5 rounded-xl border text-sm ${
              feedback.type === 'ok'
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-500 dark:text-emerald-400'
                : 'bg-red-500/10 border-red-500/30 text-red-500 dark:text-red-400'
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

        {chestReveal && (
          <motion.div
            initial={{ opacity: 0, scale: 0.96 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.96 }}
            transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
            className="bg-gradient-to-r from-[#8B5CF6]/15 via-[#3B82F6]/15 to-emerald-500/15 border border-[#8B5CF6]/40 rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4"
          >
            <div className="flex items-center gap-3.5">
              <div className="w-12 h-12 rounded-xl bg-[#8B5CF6]/20 border border-[#8B5CF6]/40 flex items-center justify-center text-[#A78BFA]">
                <Gift className="w-6 h-6" />
              </div>
              <div>
                <div className="text-xs font-medium text-slate-400">
                  {chestReveal.name} · Cost {formatCoins(chestReveal.cost)} coins
                </div>
                <div className="font-display text-xl font-bold text-slate-900 dark:text-white tabular-nums">
                  You won +{formatCoins(chestReveal.reward)} Coins!
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setChestReveal(null)}
              className="px-3 py-1.5 rounded-lg text-xs font-medium border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              Dismiss
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {loading ? (
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {[1, 2, 3, 4, 5, 6].map((n) => (
            <div
              key={n}
              className="h-44 rounded-2xl bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 animate-pulse"
            />
          ))}
        </div>
      ) : (
        <AnimatePresence mode="wait">
          <motion.div
            key={tab}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
            className="space-y-8"
          >
            {showPacks && (
              <section className="space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                      <Package className="w-4 h-4 text-[#8B5CF6]" />
                      Bonus Packs & Mystery Chests
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      Free starter drops and randomized coin chests settled instantly on the server.
                    </p>
                  </div>
                </div>

                <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
                  {packsAndChests.map((item, idx) => {
                    const price = BigInt(item.priceCoins);
                    const owned = item.oneTime && ownedKeys.includes(item.key);
                    const onCooldown =
                      item.key === 'daily_vault_bonus' && Boolean(dailyDropNextAt);
                    const canAfford = availableCoins >= price;
                    const isBusy = busyKey === item.key;

                    return (
                      <motion.div
                        key={item.key}
                        initial={{ opacity: 0, y: 8 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ duration: 0.2, delay: Math.min(idx * 0.04, 0.2) }}
                        whileHover={{ y: -2 }}
                        className="bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 flex flex-col justify-between gap-4"
                      >
                        <div>
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs text-slate-500 dark:text-slate-400">
                              {item.category === 'PACK' ? 'Bonus Pack' : 'Mystery Chest'}
                              {' · '}
                              {item.oneTime
                                ? 'One-time'
                                : item.cooldownHours
                                  ? `Every ${item.cooldownHours}h`
                                  : 'Repeatable'}
                            </span>
                            <div
                              className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0"
                              style={{ backgroundColor: `${item.accentColor}20`, color: item.accentColor }}
                            >
                              {item.category === 'PACK' ? (
                                <Coins className="w-4 h-4" />
                              ) : (
                                <Gift className="w-4 h-4" />
                              )}
                            </div>
                          </div>

                          <h3 className="font-display text-base font-bold text-slate-900 dark:text-white mt-2.5">
                            {item.name}
                          </h3>
                          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                            {item.description}
                          </p>
                        </div>

                        <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
                          <div className="font-mono text-sm font-bold text-slate-900 dark:text-white tabular-nums">
                            {price === 0n ? (
                              <span className="text-emerald-500">FREE</span>
                            ) : (
                              `${formatCompactCoins(item.priceCoins)} coins`
                            )}
                          </div>

                          {owned ? (
                            <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-500">
                              <Check className="w-3.5 h-3.5" />
                              Claimed
                            </span>
                          ) : onCooldown ? (
                            <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-400">
                              <Clock className="w-3.5 h-3.5" />
                              Cooldown
                            </span>
                          ) : (
                            <button
                              type="button"
                              disabled={isBusy || !canAfford}
                              onClick={() => handleBuy(item)}
                              className="px-4 py-2 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] disabled:opacity-45 disabled:cursor-not-allowed text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                            >
                              {isBusy
                                ? 'Processing...'
                                : item.category === 'PACK'
                                  ? 'Claim Pack'
                                  : 'Open Chest'}
                            </button>
                          )}
                        </div>
                      </motion.div>
                    );
                  })}
                </div>
              </section>
            )}

            {showCosmetics && (
              <>
                {/* Profile Titles */}
                <section className="space-y-4">
                  <div>
                    <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                      <Award className="w-4 h-4 text-[#3B82F6]" />
                      Profile Titles
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      Permanent titles you can equip and swap anytime on your CoinPoll identity.
                    </p>
                  </div>

                  <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
                    {badges.map((item, idx) => {
                      const price = BigInt(item.priceCoins);
                      const owned = ownedKeys.includes(item.key);
                      const equipped = equippedBadge === item.key;
                      const canAfford = availableCoins >= price;

                      return (
                        <motion.div
                          key={item.key}
                          initial={{ opacity: 0, y: 8 }}
                          animate={{ opacity: 1, y: 0 }}
                          transition={{ duration: 0.2, delay: Math.min(idx * 0.04, 0.2) }}
                          whileHover={{ y: -2 }}
                          className={`bg-white dark:bg-[#151922] border rounded-2xl p-5 flex flex-col justify-between gap-4 ${
                            equipped
                              ? 'border-[#8B5CF6]'
                              : 'border-slate-200 dark:border-slate-800'
                          }`}
                        >
                          <div>
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                                Profile Title · {owned ? (equipped ? 'Equipped' : 'Owned') : 'Unlockable'}
                              </span>
                              <Sparkles className="w-4 h-4" style={{ color: item.accentColor }} />
                            </div>
                            <h3 className="font-display text-base font-bold text-slate-900 dark:text-white mt-2">
                              {item.name}
                            </h3>
                            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                              {item.description}
                            </p>
                          </div>

                          <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
                            <div className="font-mono text-sm font-bold text-slate-900 dark:text-white tabular-nums">
                              {owned ? (
                                <span className="text-emerald-500">Unlocked</span>
                              ) : (
                                `${formatCompactCoins(item.priceCoins)} coins`
                              )}
                            </div>

                            {owned ? (
                              <button
                                type="button"
                                disabled={busyKey === `equip:${item.key}`}
                                onClick={() => handleEquip('BADGE', item.key)}
                                className={`px-4 py-2 rounded-xl text-xs font-semibold cursor-pointer whitespace-nowrap ${
                                  equipped
                                    ? 'border border-[#8B5CF6] text-[#8B5CF6] hover:bg-[#8B5CF6]/10'
                                    : 'bg-slate-900 dark:bg-slate-800 text-white hover:opacity-90'
                                }`}
                              >
                                {equipped ? 'Unequip' : 'Equip Title'}
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={busyKey === item.key || !canAfford}
                                onClick={() => handleBuy(item)}
                                className="px-4 py-2 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] disabled:opacity-45 disabled:cursor-not-allowed text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                              >
                                {busyKey === item.key ? 'Unlocking...' : 'Unlock'}
                              </button>
                            )}
                          </div>
                        </motion.div>
                      );
                    })}
                  </div>
                </section>

                {/* Avatar Frames */}
                <section className="space-y-4">
                  <div>
                    <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                      <ShoppingBag className="w-4 h-4 text-[#8B5CF6]" />
                      Avatar Frames
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      Custom borders rendered around your avatar across polls, leaderboards, and chat.
                    </p>
                  </div>

                  <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
                    {frames.map((item, idx) => {
                      const price = BigInt(item.priceCoins);
                      const owned = ownedKeys.includes(item.key);
                      const equipped = equippedFrame === item.key;
                      const canAfford = availableCoins >= price;

                      return (
                        <motion.div
                          key={item.key}
                          initial={{ opacity: 0, y: 8 }}
                          animate={{ opacity: 1, y: 0 }}
                          transition={{ duration: 0.2, delay: Math.min(idx * 0.04, 0.2) }}
                          whileHover={{ y: -2 }}
                          className={`bg-white dark:bg-[#151922] border rounded-2xl p-5 flex flex-col justify-between gap-4 ${
                            equipped
                              ? 'border-[#8B5CF6]'
                              : 'border-slate-200 dark:border-slate-800'
                          }`}
                        >
                          <div className="flex flex-col items-center text-center pt-1">
                            <UserAvatar
                              username={currentUser.username}
                              avatarUrl={currentUser.avatarUrl}
                              frameKey={item.key}
                              size="lg"
                            />
                            <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white mt-3">
                              {item.name}
                            </h3>
                            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                              {item.description}
                            </p>
                          </div>

                          <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                            <div className="font-mono text-xs font-bold text-slate-900 dark:text-white tabular-nums">
                              {owned ? (
                                <span className="text-emerald-500">Owned</span>
                              ) : (
                                `${formatCompactCoins(item.priceCoins)}`
                              )}
                            </div>

                            {owned ? (
                              <button
                                type="button"
                                disabled={busyKey === `equip:${item.key}`}
                                onClick={() => handleEquip('FRAME', item.key)}
                                className={`px-3 py-1.5 rounded-xl text-xs font-semibold cursor-pointer whitespace-nowrap ${
                                  equipped
                                    ? 'border border-[#8B5CF6] text-[#8B5CF6] hover:bg-[#8B5CF6]/10'
                                    : 'bg-slate-900 dark:bg-slate-800 text-white hover:opacity-90'
                                }`}
                              >
                                {equipped ? 'Unequip' : 'Equip'}
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={busyKey === item.key || !canAfford}
                                onClick={() => handleBuy(item)}
                                className="px-3 py-1.5 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] disabled:opacity-45 disabled:cursor-not-allowed text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                              >
                                {busyKey === item.key ? '...' : 'Unlock'}
                              </button>
                            )}
                          </div>
                        </motion.div>
                      );
                    })}
                  </div>
                </section>
              </>
            )}

            {showHistory && (
              <section className="bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl p-6">
                <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white mb-4">
                  Shop Purchase History
                </h2>

                {history.length === 0 ? (
                  <div className="text-center py-10 space-y-2">
                    <ShoppingBag className="w-8 h-8 text-slate-500 mx-auto" />
                    <p className="text-sm font-medium text-slate-600 dark:text-slate-300">
                      No Coin Shop activity yet
                    </p>
                    <p className="text-xs text-slate-500">
                      Claim the free Starter Coin Pack or unlock a title to get started.
                    </p>
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                          <th className="py-2.5 pr-4 font-medium">Item</th>
                          <th className="py-2.5 px-4 font-medium">Type</th>
                          <th className="py-2.5 px-4 font-medium text-right">Spent</th>
                          <th className="py-2.5 px-4 font-medium text-right">Won</th>
                          <th className="py-2.5 pl-4 font-medium text-right">Date</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70">
                        {history.map((h) => (
                          <tr key={h.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/30">
                            <td className="py-3 pr-4 font-semibold text-slate-900 dark:text-white">
                              {h.itemName}
                            </td>
                            <td className="py-3 px-4 text-slate-500 dark:text-slate-400">
                              {h.category}
                            </td>
                            <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300">
                              {BigInt(h.priceCoins) > 0n ? `-${formatCoins(h.priceCoins)}` : '0'}
                            </td>
                            <td className="py-3 px-4 text-right font-mono tabular-nums text-emerald-500">
                              {BigInt(h.rewardCoins) > 0n ? `+${formatCoins(h.rewardCoins)}` : '—'}
                            </td>
                            <td className="py-3 pl-4 text-right text-slate-500 dark:text-slate-400 whitespace-nowrap">
                              {formatDateTime(h.createdAt)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            )}
          </motion.div>
        </AnimatePresence>
      )}
    </motion.div>
  );
}
