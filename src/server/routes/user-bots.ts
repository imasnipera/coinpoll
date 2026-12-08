import { Router } from 'express';
import { and, desc, eq, sql } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import { transactions, userBotLogs, userBots, users, wallets } from '../../db/schema.ts';
import { filterContent, parsePositiveBigInt } from '../crypto.ts';
import { type AuthRequest, rateLimit, requireAuth, requireVerified } from '../middleware.ts';
import { serializeOwnUser } from '../serializers.ts';
import {
  BLUEPRINT_MAP,
  PERSONAL_BOT_BLUEPRINTS,
  PERSONAL_BOT_MAX_BUDGET,
  PERSONAL_BOT_MIN_BUDGET,
  PERSONAL_BOT_PRICE_COINS,
  executeUserBotCycle,
} from '../user-bot-engine.ts';
import type { PersonalBotType } from '../../types/coinpoll.ts';

const router = Router();

function serializeBot(b: typeof userBots.$inferSelect) {
  return {
    id: b.id,
    botType: b.botType as PersonalBotType,
    name: b.name,
    isActive: b.isActive,
    pricePaidCoins: b.pricePaidCoins.toString(),
    budgetPerAction: b.budgetPerAction.toString(),
    runsCount: b.runsCount,
    totalProfitCoins: b.totalProfitCoins.toString(),
    lastActionSummary: b.lastActionSummary,
    lastRunAt: b.lastRunAt ? b.lastRunAt.toISOString() : null,
    createdAt: b.createdAt.toISOString(),
  };
}

router.get('/bots/catalog', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = req.currentUser!;
    const [botRows, logRows] = await Promise.all([
      db
        .select()
        .from(userBots)
        .where(eq(userBots.userId, user.id))
        .orderBy(desc(userBots.createdAt)),
      db
        .select()
        .from(userBotLogs)
        .where(eq(userBotLogs.userId, user.id))
        .orderBy(desc(userBotLogs.createdAt))
        .limit(40),
    ]);

    const botMap = new Map(botRows.map((b) => [b.id, b]));

    return res.json({
      blueprints: PERSONAL_BOT_BLUEPRINTS,
      bots: botRows.map(serializeBot),
      logs: logRows.map((l) => {
        const bot = botMap.get(l.botId);
        return {
          id: l.id,
          botId: l.botId,
          botName: bot?.name || 'Personal Bot',
          botType: (bot?.botType || 'COIN_MINER') as PersonalBotType,
          actionType: l.actionType,
          summary: l.summary,
          deltaCoins: l.deltaCoins.toString(),
          createdAt: l.createdAt.toISOString(),
        };
      }),
    });
  } catch (error) {
    console.error('Load bots catalog error:', error);
    return res.status(500).json({ error: 'Unable to load Personal Bots.' });
  }
});

router.post(
  '/bots/buy',
  requireVerified,
  rateLimit('buy_personal_bot', 10, 60_000),
  async (req: AuthRequest, res) => {
    try {
      const user = req.currentUser!;
      const { botType, name, budgetPerAction } = req.body ?? {};
      const blueprint = BLUEPRINT_MAP.get(String(botType) as PersonalBotType);
      if (!blueprint) {
        return res.status(400).json({ error: 'Invalid bot type selected.' });
      }

      let customName = typeof name === 'string' ? name.trim().slice(0, 32) : '';
      if (customName) {
        const check = filterContent(customName);
        if (!check.ok) return res.status(400).json({ error: check.reason });
      }

      let budget = BigInt(blueprint.defaultBudgetCoins);
      if (budgetPerAction !== undefined && budgetPerAction !== null && String(budgetPerAction).trim() !== '') {
        const parsed = parsePositiveBigInt(budgetPerAction);
        if (!parsed || parsed < PERSONAL_BOT_MIN_BUDGET || parsed > PERSONAL_BOT_MAX_BUDGET) {
          return res.status(400).json({
            error: `Per-action budget must be between ${PERSONAL_BOT_MIN_BUDGET.toLocaleString()} and ${PERSONAL_BOT_MAX_BUDGET.toLocaleString()} coins.`,
          });
        }
        budget = parsed;
      }

      const txResult = await db.transaction(async (tx) => {
        await tx.execute(sql`SELECT id FROM wallets WHERE user_id = ${user.id} FOR UPDATE`);
        const [w] = await tx.select().from(wallets).where(eq(wallets.userId, user.id));
        if (!w || w.availableBalance < PERSONAL_BOT_PRICE_COINS) {
          return {
            error: `You need ${PERSONAL_BOT_PRICE_COINS.toLocaleString('en-US')} coins (120M) to hire this bot.`,
            status: 400 as const,
          };
        }

        const existingCountRows = await tx
          .select({ count: sql<number>`COUNT(*)::int` })
          .from(userBots)
          .where(eq(userBots.userId, user.id));
        const nextIdx = (existingCountRows[0]?.count ?? 0) + 1;
        const botName = customName || `${blueprint.name} #${nextIdx}`;

        const newAvail = w.availableBalance - PERSONAL_BOT_PRICE_COINS;
        await tx
          .update(wallets)
          .set({
            availableBalance: newAvail,
            totalSpent: w.totalSpent + PERSONAL_BOT_PRICE_COINS,
            updatedAt: new Date(),
          })
          .where(eq(wallets.userId, user.id));

        const [createdBot] = await tx
          .insert(userBots)
          .values({
            userId: user.id,
            botType: blueprint.botType,
            name: botName,
            isActive: true,
            pricePaidCoins: PERSONAL_BOT_PRICE_COINS,
            budgetPerAction: budget,
            runsCount: 0,
            totalProfitCoins: 0n,
            lastActionSummary: 'Activated and queued for initial cycle.',
          })
          .returning();

        await tx.insert(transactions).values({
          userId: user.id,
          type: 'BOT_PURCHASE',
          amount: -PERSONAL_BOT_PRICE_COINS,
          taxAmount: 0n,
          balanceAfter: newAvail,
          description: `Hired ${botName} (${blueprint.roleLabel})`,
        });

        await tx.insert(userBotLogs).values({
          botId: createdBot.id,
          userId: user.id,
          actionType: 'HIRED',
          summary: `Hired ${botName} for ${PERSONAL_BOT_PRICE_COINS.toLocaleString('en-US')} coins.`,
          deltaCoins: 0n,
        });

        return { status: 200 as const, bot: createdBot };
      });

      if ('error' in txResult) {
        return res.status(txResult.status).json({ error: txResult.error });
      }

      // Immediately execute the bot's first real cycle so the user sees live action right away
      const firstRun = await executeUserBotCycle(txResult.bot.id);
      const [freshUser] = await db.select().from(users).where(eq(users.id, user.id));
      const [freshWallet] = await db.select().from(wallets).where(eq(wallets.userId, user.id));

      return res.json({
        message: `${txResult.bot.name} hired for 120,000,000 coins and completed its first action!`,
        bot: serializeBot(firstRun?.bot || txResult.bot),
        user: serializeOwnUser(freshUser, freshWallet),
      });
    } catch (error) {
      console.error('Buy personal bot error:', error);
      return res.status(500).json({ error: 'Unable to hire personal bot.' });
    }
  },
);

router.patch('/bots/:id', requireVerified, async (req: AuthRequest, res) => {
  try {
    const user = req.currentUser!;
    const botId = Number(req.params.id);
    if (!Number.isInteger(botId) || botId <= 0) {
      return res.status(400).json({ error: 'Invalid bot ID.' });
    }

    const [bot] = await db
      .select()
      .from(userBots)
      .where(and(eq(userBots.id, botId), eq(userBots.userId, user.id)));
    if (!bot) {
      return res.status(404).json({ error: 'Bot not found.' });
    }

    const { name, isActive, budgetPerAction } = req.body ?? {};
    const updates: Partial<typeof userBots.$inferInsert> = {};

    if (typeof name === 'string' && name.trim() !== bot.name) {
      const clean = name.trim().slice(0, 32);
      if (clean.length < 2) {
        return res.status(400).json({ error: 'Bot name must be at least 2 characters.' });
      }
      const check = filterContent(clean);
      if (!check.ok) return res.status(400).json({ error: check.reason });
      updates.name = clean;
    }

    if (typeof isActive === 'boolean') {
      updates.isActive = isActive;
    }

    if (budgetPerAction !== undefined && budgetPerAction !== null && String(budgetPerAction).trim() !== '') {
      const parsed = parsePositiveBigInt(budgetPerAction);
      if (!parsed || parsed < PERSONAL_BOT_MIN_BUDGET || parsed > PERSONAL_BOT_MAX_BUDGET) {
        return res.status(400).json({
          error: `Per-action budget must be between ${PERSONAL_BOT_MIN_BUDGET.toLocaleString()} and ${PERSONAL_BOT_MAX_BUDGET.toLocaleString()} coins.`,
        });
      }
      updates.budgetPerAction = parsed;
    }

    if (Object.keys(updates).length === 0) {
      return res.json({ bot: serializeBot(bot), message: 'No changes saved.' });
    }

    const [updated] = await db
      .update(userBots)
      .set(updates)
      .where(and(eq(userBots.id, bot.id), eq(userBots.userId, user.id)))
      .returning();

    return res.json({ bot: serializeBot(updated), message: `Updated ${updated.name}.` });
  } catch (error) {
    console.error('Update bot error:', error);
    return res.status(500).json({ error: 'Unable to update bot settings.' });
  }
});

router.post(
  '/bots/:id/run-now',
  requireVerified,
  rateLimit('run_personal_bot_now', 12, 60_000),
  async (req: AuthRequest, res) => {
    try {
      const user = req.currentUser!;
      const botId = Number(req.params.id);
      if (!Number.isInteger(botId) || botId <= 0) {
        return res.status(400).json({ error: 'Invalid bot ID.' });
      }

      const [bot] = await db
        .select()
        .from(userBots)
        .where(and(eq(userBots.id, botId), eq(userBots.userId, user.id)));
      if (!bot) {
        return res.status(404).json({ error: 'Bot not found.' });
      }
      if (!bot.isActive) {
        return res.status(400).json({ error: 'Resume this bot before running a manual cycle.' });
      }
      if (bot.lastRunAt && Date.now() - bot.lastRunAt.getTime() < 15_000) {
        const waitSec = Math.ceil((15_000 - (Date.now() - bot.lastRunAt.getTime())) / 1000);
        return res.status(429).json({
          error: `Cooldown active. Wait ${waitSec}s before triggering ${bot.name} again.`,
        });
      }

      const result = await executeUserBotCycle(bot.id);
      const [freshUser] = await db.select().from(users).where(eq(users.id, user.id));
      const [freshWallet] = await db.select().from(wallets).where(eq(wallets.userId, user.id));

      return res.json({
        bot: serializeBot(result?.bot || bot),
        logSummary: result?.bot.lastActionSummary || 'Cycle completed.',
        user: serializeOwnUser(freshUser, freshWallet),
      });
    } catch (error) {
      console.error('Run bot now error:', error);
      return res.status(500).json({ error: 'Unable to run bot cycle.' });
    }
  },
);

export default router;
