import { randomInt } from 'node:crypto';
import { Router } from 'express';
import { and, desc, eq, sql } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import { notifications, shopPurchases, transactions, users, wallets } from '../../db/schema.ts';
import { type AuthRequest, rateLimit, requireAuth } from '../middleware.ts';
import { serializeOwnUser } from '../serializers.ts';

const router = Router();

export type ShopCategory = 'PACK' | 'CHEST' | 'BADGE' | 'FRAME';

export interface ShopCatalogItem {
  key: string;
  name: string;
  description: string;
  category: ShopCategory;
  priceCoins: bigint;
  rewardCoins?: bigint;
  minRewardCoins?: number;
  maxRewardCoins?: number;
  oneTime?: boolean;
  cooldownHours?: number;
  accentColor: string;
  badgeLabel?: string;
}

export const SHOP_CATALOG: ShopCatalogItem[] = [
  {
    key: 'starter_boost',
    name: 'Starter Coin Pack',
    description: 'One-time 1,000,000 Coin welcome boost for your CoinPoll wallet.',
    category: 'PACK',
    priceCoins: 0n,
    rewardCoins: 1_000_000n,
    oneTime: true,
    accentColor: '#10B981',
  },
  {
    key: 'daily_vault_bonus',
    name: 'Daily Shop Drop',
    description: 'Free 150,000 Coin bonus drop you can claim every 24 hours.',
    category: 'PACK',
    priceCoins: 0n,
    rewardCoins: 150_000n,
    cooldownHours: 24,
    accentColor: '#3B82F6',
  },
  {
    key: 'bronze_chest',
    name: 'Bronze Mystery Chest',
    description: 'Open for a randomized payout between 100,000 and 650,000 coins.',
    category: 'CHEST',
    priceCoins: 250_000n,
    minRewardCoins: 100_000,
    maxRewardCoins: 650_000,
    accentColor: '#F59E0B',
  },
  {
    key: 'violet_chest',
    name: 'Violet Vault Chest',
    description: 'High-tier chest rolling between 1,000,000 and 7,500,000 coins.',
    category: 'CHEST',
    priceCoins: 2_500_000n,
    minRewardCoins: 1_000_000,
    maxRewardCoins: 7_500_000,
    accentColor: '#8B5CF6',
  },
  {
    key: 'whale_chest',
    name: 'Whale Mega Chest',
    description: 'VIP chest rolling between 10,000,000 and 75,000,000 coins.',
    category: 'CHEST',
    priceCoins: 25_000_000n,
    minRewardCoins: 10_000_000,
    maxRewardCoins: 75_000_000,
    accentColor: '#06B6D4',
  },
  {
    key: 'badge_trend_hunter',
    name: 'Trend Hunter Title',
    description: 'Equippable profile title displayed next to your username.',
    category: 'BADGE',
    priceCoins: 1_500_000n,
    oneTime: true,
    accentColor: '#3B82F6',
    badgeLabel: 'Trend Hunter',
  },
  {
    key: 'badge_market_shark',
    name: 'Market Shark Title',
    description: 'Stand out in polls and Crypto Wallet feeds as a sharp trader.',
    category: 'BADGE',
    priceCoins: 15_000_000n,
    oneTime: true,
    accentColor: '#10B981',
    badgeLabel: 'Market Shark',
  },
  {
    key: 'badge_oracle_crown',
    name: 'Oracle Crown Title',
    description: 'Prestigious predictor badge for top community analysts.',
    category: 'BADGE',
    priceCoins: 100_000_000n,
    oneTime: true,
    accentColor: '#8B5CF6',
    badgeLabel: 'Oracle Crown',
  },
  {
    key: 'badge_diamond_hands',
    name: 'Diamond Hands Title',
    description: 'Elite badge for long-conviction coin holders.',
    category: 'BADGE',
    priceCoins: 1_000_000_000n,
    oneTime: true,
    accentColor: '#06B6D4',
    badgeLabel: 'Diamond Hands',
  },
  {
    key: 'badge_coin_tycoon',
    name: 'Coin Tycoon Title',
    description: 'Ultra-rare executive title for 15B+ coin collectors.',
    category: 'BADGE',
    priceCoins: 15_000_000_000n,
    oneTime: true,
    accentColor: '#F59E0B',
    badgeLabel: 'Coin Tycoon',
  },
  {
    key: 'frame_violet_prism',
    name: 'Violet Prism Ring',
    description: 'Signature glowing violet border around your avatar.',
    category: 'FRAME',
    priceCoins: 1_000_000n,
    oneTime: true,
    accentColor: '#8B5CF6',
  },
  {
    key: 'frame_emerald_pulse',
    name: 'Emerald Pulse Ring',
    description: 'Crisp emerald aura frame for your profile avatar.',
    category: 'FRAME',
    priceCoins: 5_000_000n,
    oneTime: true,
    accentColor: '#10B981',
  },
  {
    key: 'frame_cobalt_aura',
    name: 'Cobalt Aura Frame',
    description: 'Electric cobalt border visible across polls and chat.',
    category: 'FRAME',
    priceCoins: 25_000_000n,
    oneTime: true,
    accentColor: '#3B82F6',
  },
  {
    key: 'frame_royal_gold',
    name: 'Royal Gold Frame',
    description: 'Prestigious gold rim reserved for top CoinPoll collectors.',
    category: 'FRAME',
    priceCoins: 250_000_000n,
    oneTime: true,
    accentColor: '#F59E0B',
  },
];

const SHOP_BY_KEY = new Map(SHOP_CATALOG.map((item) => [item.key, item]));

function serializeCatalogItem(item: ShopCatalogItem) {
  return {
    key: item.key,
    name: item.name,
    description: item.description,
    category: item.category,
    priceCoins: item.priceCoins.toString(),
    rewardCoins: item.rewardCoins ? item.rewardCoins.toString() : null,
    minRewardCoins: item.minRewardCoins ?? null,
    maxRewardCoins: item.maxRewardCoins ?? null,
    oneTime: Boolean(item.oneTime),
    cooldownHours: item.cooldownHours ?? null,
    accentColor: item.accentColor,
    badgeLabel: item.badgeLabel ?? null,
  };
}

router.get('/shop/catalog', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = req.currentUser!;
    const [purchases, [wallet]] = await Promise.all([
      db
        .select()
        .from(shopPurchases)
        .where(eq(shopPurchases.userId, user.id))
        .orderBy(desc(shopPurchases.createdAt))
        .limit(100),
      db.select().from(wallets).where(eq(wallets.userId, user.id)),
    ]);

    const ownedKeys = Array.from(
      new Set(
        purchases
          .filter((p) => {
            const def = SHOP_BY_KEY.get(p.itemKey);
            return Boolean(def?.oneTime);
          })
          .map((p) => p.itemKey),
      ),
    );

    const lastDailyDrop = purchases.find((p) => p.itemKey === 'daily_vault_bonus');
    let dailyDropNextAt: string | null = null;
    if (lastDailyDrop) {
      const nextMs = lastDailyDrop.createdAt.getTime() + 24 * 60 * 60 * 1000;
      if (nextMs > Date.now()) {
        dailyDropNextAt = new Date(nextMs).toISOString();
      }
    }

    return res.json({
      items: SHOP_CATALOG.map(serializeCatalogItem),
      ownedKeys,
      equippedBadge: user.equippedBadge,
      equippedFrame: user.equippedFrame,
      dailyDropNextAt,
      history: purchases.slice(0, 25).map((p) => ({
        id: p.id,
        itemKey: p.itemKey,
        itemName: SHOP_BY_KEY.get(p.itemKey)?.name || p.itemKey,
        category: p.category,
        priceCoins: p.priceCoins.toString(),
        rewardCoins: p.rewardCoins.toString(),
        createdAt: p.createdAt.toISOString(),
      })),
      wallet: wallet
        ? {
            availableBalance: wallet.availableBalance.toString(),
            lockedBalance: wallet.lockedBalance.toString(),
            totalBalance: (wallet.availableBalance + wallet.lockedBalance).toString(),
          }
        : null,
    });
  } catch (error) {
    console.error('Shop catalog error:', error);
    return res.status(500).json({ error: 'Unable to load Coin Shop.' });
  }
});

router.post('/shop/buy', requireAuth, rateLimit('shop_buy', 30, 60_000), async (req: AuthRequest, res) => {
  try {
    const user = req.currentUser!;
    const itemKey = typeof req.body?.itemKey === 'string' ? req.body.itemKey.trim() : '';
    const item = SHOP_BY_KEY.get(itemKey);
    if (!item) {
      return res.status(404).json({ error: 'Shop item not found.' });
    }

    const result = await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT id FROM users WHERE id = ${user.id} FOR UPDATE`);
      await tx.execute(sql`SELECT id FROM wallets WHERE user_id = ${user.id} FOR UPDATE`);

      const [wallet] = await tx.select().from(wallets).where(eq(wallets.userId, user.id));
      if (!wallet) {
        return { error: 'Wallet not found.', status: 404 as const };
      }

      if (item.oneTime) {
        const existing = await tx
          .select({ id: shopPurchases.id })
          .from(shopPurchases)
          .where(and(eq(shopPurchases.userId, user.id), eq(shopPurchases.itemKey, item.key)));
        if (existing.length > 0) {
          return { error: `You already own or claimed ${item.name}.`, status: 409 as const };
        }
      }

      if (item.cooldownHours) {
        const [latest] = await tx
          .select()
          .from(shopPurchases)
          .where(and(eq(shopPurchases.userId, user.id), eq(shopPurchases.itemKey, item.key)))
          .orderBy(desc(shopPurchases.createdAt))
          .limit(1);
        if (latest) {
          const nextAllowed = latest.createdAt.getTime() + item.cooldownHours * 60 * 60 * 1000;
          if (nextAllowed > Date.now()) {
            return {
              error: `${item.name} is on cooldown until ${new Date(nextAllowed).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.`,
              status: 429 as const,
            };
          }
        }
      }

      if (wallet.availableBalance < item.priceCoins) {
        return {
          error: `Insufficient coins. ${item.name} costs ${item.priceCoins.toLocaleString('en-US')} coins.`,
          status: 400 as const,
        };
      }

      let rewardCoins = item.rewardCoins ?? 0n;
      if (item.category === 'CHEST' && item.minRewardCoins !== undefined && item.maxRewardCoins !== undefined) {
        rewardCoins = BigInt(randomInt(item.minRewardCoins, item.maxRewardCoins + 1));
      }

      const newAvail = wallet.availableBalance - item.priceCoins + rewardCoins;
      const newSpent = wallet.totalSpent + item.priceCoins;
      const newEarned = wallet.totalEarned + rewardCoins;

      const [updatedWallet] = await tx
        .update(wallets)
        .set({
          availableBalance: newAvail,
          totalSpent: newSpent,
          totalEarned: newEarned,
          updatedAt: new Date(),
        })
        .where(eq(wallets.userId, user.id))
        .returning();

      let updatedUser = user;
      if (item.category === 'BADGE') {
        const [u] = await tx
          .update(users)
          .set({ equippedBadge: item.key })
          .where(eq(users.id, user.id))
          .returning();
        if (u) updatedUser = u;
      } else if (item.category === 'FRAME') {
        const [u] = await tx
          .update(users)
          .set({ equippedFrame: item.key })
          .where(eq(users.id, user.id))
          .returning();
        if (u) updatedUser = u;
      }

      const [purchase] = await tx
        .insert(shopPurchases)
        .values({
          userId: user.id,
          itemKey: item.key,
          category: item.category,
          priceCoins: item.priceCoins,
          rewardCoins,
          metadataJson: JSON.stringify({ name: item.name }),
        })
        .returning();

      const txType =
        item.category === 'PACK'
          ? 'SHOP_PACK'
          : item.category === 'CHEST'
            ? 'SHOP_CHEST'
            : 'SHOP_PURCHASE';

      const netDelta = rewardCoins - item.priceCoins;
      await tx.insert(transactions).values({
        userId: user.id,
        type: txType,
        amount: netDelta,
        taxAmount: 0n,
        balanceAfter: newAvail,
        description:
          item.category === 'CHEST'
            ? `Opened ${item.name} (${item.priceCoins.toLocaleString('en-US')} cost -> +${rewardCoins.toLocaleString('en-US')} won)`
            : item.category === 'PACK'
              ? `Claimed ${item.name} (+${rewardCoins.toLocaleString('en-US')} coins)`
              : `Unlocked ${item.name} in Coin Shop`,
      });

      if (rewardCoins > 0n) {
        await tx.insert(notifications).values({
          userId: user.id,
          type: 'COINS',
          title: item.category === 'CHEST' ? `${item.name} opened!` : `${item.name} claimed!`,
          body: `You received ${rewardCoins.toLocaleString('en-US')} coins in Coin Shop.`,
        });
      }

      return {
        status: 200 as const,
        user: updatedUser,
        wallet: updatedWallet,
        purchase,
        rewardCoins,
      };
    });

    if ('error' in result) {
      return res.status(result.status).json({ error: result.error });
    }

    return res.json({
      message:
        item.category === 'CHEST'
          ? `Opened ${item.name} and won ${result.rewardCoins.toLocaleString('en-US')} coins!`
          : item.category === 'PACK'
            ? `Claimed ${item.name}: +${result.rewardCoins.toLocaleString('en-US')} coins added!`
            : `Unlocked and equipped ${item.name}!`,
      rewardCoins: result.rewardCoins.toString(),
      item: serializeCatalogItem(item),
      user: serializeOwnUser(result.user, result.wallet),
      purchase: {
        id: result.purchase.id,
        itemKey: result.purchase.itemKey,
        itemName: item.name,
        category: result.purchase.category,
        priceCoins: result.purchase.priceCoins.toString(),
        rewardCoins: result.purchase.rewardCoins.toString(),
        createdAt: result.purchase.createdAt.toISOString(),
      },
    });
  } catch (error) {
    console.error('Shop buy error:', error);
    return res.status(500).json({ error: 'Unable to process Coin Shop purchase.' });
  }
});

router.post('/shop/equip', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = req.currentUser!;
    const category = req.body?.category === 'FRAME' ? 'FRAME' : req.body?.category === 'BADGE' ? 'BADGE' : null;
    const itemKey = typeof req.body?.itemKey === 'string' ? req.body.itemKey.trim() : '';

    if (!category) {
      return res.status(400).json({ error: 'Invalid cosmetic category.' });
    }

    if (itemKey !== '') {
      const def = SHOP_BY_KEY.get(itemKey);
      if (!def || def.category !== category) {
        return res.status(404).json({ error: 'Shop cosmetic item not found.' });
      }
      const owned = await db
        .select({ id: shopPurchases.id })
        .from(shopPurchases)
        .where(and(eq(shopPurchases.userId, user.id), eq(shopPurchases.itemKey, itemKey)));
      if (owned.length === 0) {
        return res.status(403).json({ error: 'You must unlock this item in Coin Shop first.' });
      }
    }

    const [updated] = await db
      .update(users)
      .set(category === 'BADGE' ? { equippedBadge: itemKey } : { equippedFrame: itemKey })
      .where(eq(users.id, user.id))
      .returning();

    const [wallet] = await db.select().from(wallets).where(eq(wallets.userId, user.id));
    return res.json({
      message: itemKey ? 'Cosmetic equipped!' : 'Cosmetic unequipped.',
      user: serializeOwnUser(updated, wallet),
    });
  } catch (error) {
    console.error('Shop equip error:', error);
    return res.status(500).json({ error: 'Unable to update equipped item.' });
  }
});

export default router;
