import { Router } from 'express';
import { and, desc, eq, sql } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import { giveawayRedemptions, platformSettings, transactions, wallets } from '../../db/schema.ts';
import { parsePositiveBigInt } from '../crypto.ts';
import { type AuthRequest, rateLimit, requireAuth, requireOwner, requireVerified } from '../middleware.ts';
import { serializeOwnUser } from '../serializers.ts';

const router = Router();

async function getGiveawayConfig() {
  const settings = await db.select().from(platformSettings);
  const map = new Map(settings.map((s) => [s.key, s.value]));
  return {
    active: map.get('giveaway_active') !== 'false', // default true
    rewardCoins: map.get('giveaway_reward_coins') || '50000000', // default 50M coins
    title: map.get('giveaway_title') || 'Owner Mega Coin Giveaway',
    description: map.get('giveaway_description') || 'Claim free coins set by the Owner right now!',
  };
}

router.get('/giveaway', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = req.currentUser!;
    const config = await getGiveawayConfig();

    const [redemption] = await db
      .select()
      .from(giveawayRedemptions)
      .where(eq(giveawayRedemptions.userId, user.id));

    const [stats] = await db
      .select({
        totalClaims: sql<number>`COUNT(*)::int`,
        totalDistributed: sql<string>`COALESCE(SUM(${giveawayRedemptions.rewardCoins}), 0)::text`,
      })
      .from(giveawayRedemptions);

    return res.json({
      giveaway: {
        active: config.active,
        rewardCoins: config.rewardCoins,
        title: config.title,
        description: config.description,
        totalClaimsCount: stats?.totalClaims ?? 0,
        totalCoinsDistributed: stats?.totalDistributed ?? '0',
        userClaimed: Boolean(redemption),
        lastClaimedAt: redemption ? redemption.redeemedAt.toISOString() : null,
      },
    });
  } catch (error) {
    console.error('Fetch giveaway error:', error);
    return res.status(500).json({ error: 'Unable to load giveaway.' });
  }
});

router.post(
  '/giveaway/claim',
  requireVerified,
  rateLimit('claim_giveaway', 5, 60_000),
  async (req: AuthRequest, res) => {
    try {
      const user = req.currentUser!;
      const config = await getGiveawayConfig();
      if (!config.active) {
        return res.status(400).json({ error: 'The giveaway is currently paused by the Owner.' });
      }

      const rewardBig = parsePositiveBigInt(config.rewardCoins) || 50_000_000n;

      const result = await db.transaction(async (tx) => {
        const [existing] = await tx
          .select()
          .from(giveawayRedemptions)
          .where(eq(giveawayRedemptions.userId, user.id));
        if (existing) {
          return { error: 'You have already claimed this giveaway.', status: 400 as const };
        }

        await tx.execute(sql`SELECT id FROM wallets WHERE user_id = ${user.id} FOR UPDATE`);
        const [w] = await tx.select().from(wallets).where(eq(wallets.userId, user.id));
        if (!w) {
          return { error: 'Wallet not found.', status: 404 as const };
        }

        const newAvail = w.availableBalance + rewardBig;
        await tx
          .update(wallets)
          .set({
            availableBalance: newAvail,
            totalEarned: w.totalEarned + rewardBig,
            updatedAt: new Date(),
          })
          .where(eq(wallets.userId, user.id));

        await tx.insert(giveawayRedemptions).values({
          userId: user.id,
          rewardCoins: rewardBig,
        });

        await tx.insert(transactions).values({
          userId: user.id,
          type: 'GIVEAWAY_CLAIM',
          amount: rewardBig,
          taxAmount: 0n,
          balanceAfter: newAvail,
          description: `Claimed Owner Giveaway (+${rewardBig.toLocaleString('en-US')} coins)`,
        });

        const [updatedWallet] = await tx.select().from(wallets).where(eq(wallets.userId, user.id));
        return { status: 200 as const, wallet: updatedWallet };
      });

      if ('error' in result) {
        return res.status(result.status).json({ error: result.error });
      }

      return res.json({
        message: `Successfully claimed ${rewardBig.toLocaleString('en-US')} coins from the giveaway!`,
        rewardCoins: rewardBig.toString(),
        user: serializeOwnUser(user, result.wallet),
      });
    } catch (error) {
      console.error('Claim giveaway error:', error);
      return res.status(500).json({ error: 'Unable to claim giveaway.' });
    }
  },
);

// Owner route to configure giveaway
router.patch('/admin/giveaway', requireOwner, async (req: AuthRequest, res) => {
  try {
    const { active, rewardCoins, title, description } = req.body ?? {};
    const updates: Array<{ key: string; value: string }> = [];

    if (typeof active === 'boolean') {
      updates.push({ key: 'giveaway_active', value: active ? 'true' : 'false' });
    }

    if (rewardCoins !== undefined && rewardCoins !== null && String(rewardCoins).trim() !== '') {
      const parsed = parsePositiveBigInt(rewardCoins);
      if (!parsed || parsed <= 0n) {
        return res.status(400).json({ error: 'Giveaway reward must be a positive integer.' });
      }
      updates.push({ key: 'giveaway_reward_coins', value: parsed.toString() });
    }

    if (typeof title === 'string' && title.trim().length > 0) {
      updates.push({ key: 'giveaway_title', value: title.trim().slice(0, 80) });
    }

    if (typeof description === 'string') {
      updates.push({ key: 'giveaway_description', value: description.trim().slice(0, 280) });
    }

    if (updates.length > 0) {
      await db.transaction(async (tx) => {
        for (const u of updates) {
          await tx
            .insert(platformSettings)
            .values({ key: u.key, value: u.value, updatedAt: new Date() })
            .onConflictDoUpdate({
              target: platformSettings.key,
              set: { value: u.value, updatedAt: new Date() },
            });
        }
      });
    }

    const config = await getGiveawayConfig();
    return res.json({
      message: 'Giveaway configuration updated successfully.',
      giveaway: config,
    });
  } catch (error) {
    console.error('Update giveaway error:', error);
    return res.status(500).json({ error: 'Unable to update giveaway settings.' });
  }
});

export default router;
