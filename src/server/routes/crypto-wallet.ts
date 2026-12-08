import { Router } from 'express';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  marketAssets,
  marketHoldings,
  notifications,
  transactions,
  users,
  wallets,
} from '../../db/schema.ts';
import { filterContent, parsePositiveBigInt } from '../crypto.ts';
import {
  CRYPTO_NETWORKS,
  CUSTOM_COIN_LAUNCH_FEE,
  executeMarketBuyOrder,
  executeMarketSellOrder,
  formatAssetPrice,
  loadSerializedMarketAssets,
} from '../market-engine.ts';
import { broadcastMarketTick } from '../market-ws.ts';
import { type AuthRequest, rateLimit, requireAuth, requireVerified } from '../middleware.ts';
import { serializeOwnUser } from '../serializers.ts';

const router = Router();

// Overview for Crypto Wallet: all networks, platform + user-created coins, holdings & recent investments
router.get('/crypto/overview', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = req.currentUser!;
    const [assets, holdingRows, activityRows] = await Promise.all([
      loadSerializedMarketAssets(),
      db.select().from(marketHoldings).where(eq(marketHoldings.userId, user.id)),
      db
        .select()
        .from(transactions)
        .where(
          inArray(transactions.type, [
            'CRYPTO_CREATE',
            'MARKET_BUY',
            'MARKET_SELL',
            'CRYPTO_SENT',
            'CRYPTO_RECEIVED',
          ]),
        )
        .orderBy(desc(transactions.createdAt))
        .limit(25),
    ]);

    const actorIds = Array.from(new Set(activityRows.map((a) => a.userId)));
    const actorRows =
      actorIds.length > 0
        ? await db
            .select({ id: users.id, username: users.username, isBot: users.isBot })
            .from(users)
            .where(inArray(users.id, actorIds))
        : [];
    const actorMap = new Map(actorRows.map((u) => [u.id, u]));

    return res.json({
      launchFeeCoins: CUSTOM_COIN_LAUNCH_FEE.toString(),
      networks: CRYPTO_NETWORKS,
      assets,
      holdings: holdingRows
        .filter((h) => Number(h.units) > 0.000001)
        .map((h) => ({
          symbol: h.symbol,
          units: h.units,
          costBasisCoins: h.costBasisCoins.toString(),
        })),
      recentActivity: activityRows.map((t) => {
        const actor = actorMap.get(t.userId);
        return {
          id: t.id,
          type: t.type,
          username: actor?.username || 'trader',
          isBot: Boolean(actor?.isBot),
          amount: t.amount.toString(),
          description: t.description,
          createdAt: t.createdAt.toISOString(),
        };
      }),
    });
  } catch (error) {
    console.error('Crypto wallet overview error:', error);
    return res.status(500).json({ error: 'Unable to load Crypto Wallet.' });
  }
});

// Create a brand new coin for 15,000,000 coins + optional initial creator investment (e.g. 23M)
router.post(
  '/crypto/create',
  requireVerified,
  rateLimit('crypto_create', 6, 60_000),
  async (req: AuthRequest, res) => {
    try {
      const user = req.currentUser!;
      const { symbol, name, tagline, network, initialInvestmentCoins } = req.body ?? {};

      if (typeof symbol !== 'string') {
        return res.status(400).json({ error: 'Coin ticker symbol is required.' });
      }
      const cleanSymbol = symbol.trim().toUpperCase();
      if (!/^[A-Z0-9]{2,8}$/.test(cleanSymbol)) {
        return res.status(400).json({
          error: 'Ticker symbol must be 2–8 uppercase letters or numbers (e.g. NOVA).',
        });
      }

      if (typeof name !== 'string' || name.trim().length < 2 || name.trim().length > 32) {
        return res.status(400).json({ error: 'Coin name must be between 2 and 32 characters.' });
      }
      const cleanName = name.trim();
      const nameCheck = filterContent(cleanName);
      if (!nameCheck.ok) {
        return res.status(400).json({ error: nameCheck.reason || 'Invalid coin name.' });
      }
      const rawTagline = typeof tagline === 'string' ? tagline.trim().slice(0, 100) : '';
      if (rawTagline) {
        const tagCheck = filterContent(rawTagline);
        if (!tagCheck.ok) {
          return res.status(400).json({ error: tagCheck.reason || 'Invalid coin tagline.' });
        }
      }
      const cleanTagline = rawTagline || `Community token on ${network}`;

      const validNetworks = new Set<string>(CRYPTO_NETWORKS.map((n) => n.id));
      if (typeof network !== 'string' || !validNetworks.has(network)) {
        return res.status(400).json({ error: 'Please choose a valid network.' });
      }

      let initialInvest = 0n;
      if (
        initialInvestmentCoins !== undefined &&
        initialInvestmentCoins !== null &&
        String(initialInvestmentCoins).trim() !== '' &&
        String(initialInvestmentCoins).trim() !== '0'
      ) {
        const parsed = parsePositiveBigInt(initialInvestmentCoins);
        if (!parsed) {
          return res.status(400).json({
            error: 'Initial investment must be a positive whole number of coins (or 0).',
          });
        }
        initialInvest = parsed;
      }

      const totalCost = CUSTOM_COIN_LAUNCH_FEE + initialInvest;

      const result = await db.transaction(async (tx) => {
        const existing = await tx
          .select({ symbol: marketAssets.symbol })
          .from(marketAssets)
          .where(eq(marketAssets.symbol, cleanSymbol));
        if (existing.length > 0) {
          return {
            error: `Ticker symbol ${cleanSymbol} already exists. Pick a unique symbol.`,
            status: 409 as const,
          };
        }

        await tx.execute(sql`SELECT id FROM wallets WHERE user_id = ${user.id} FOR UPDATE`);
        const [w] = await tx.select().from(wallets).where(eq(wallets.userId, user.id));
        if (!w || w.availableBalance < totalCost) {
          return {
            error: `Insufficient coins. Creating this coin requires ${totalCost.toLocaleString('en-US')} coins (${CUSTOM_COIN_LAUNCH_FEE.toLocaleString('en-US')} launch fee${
              initialInvest > 0n
                ? ` + ${initialInvest.toLocaleString('en-US')} initial investment`
                : ''
            }).`,
            status: 400 as const,
          };
        }

        const startPrice = 10.0;
        let currentPrice = startPrice;
        let unitsMinted = 0;
        const nowMs = Date.now();
        const points: Array<{ t: number; p: number }> = [
          { t: nowMs - 3000, p: startPrice },
        ];

        if (initialInvest > 0n) {
          const impact = Math.min(0.25, Number(initialInvest) / Number(CUSTOM_COIN_LAUNCH_FEE));
          const avgExecPrice = startPrice * (1 + impact * 0.5);
          unitsMinted = Number(initialInvest) / avgExecPrice;
          currentPrice = Number(formatAssetPrice(startPrice * (1 + impact), startPrice));
        }

        points.push({ t: nowMs, p: currentPrice });
        const priceStr = formatAssetPrice(currentPrice, startPrice);
        const totalPool = CUSTOM_COIN_LAUNCH_FEE + initialInvest;

        const [createdAsset] = await tx
          .insert(marketAssets)
          .values({
            symbol: cleanSymbol,
            name: cleanName,
            tagline: cleanTagline,
            network,
            creatorId: user.id,
            isCustom: true,
            launchFeeCoins: CUSTOM_COIN_LAUNCH_FEE,
            investedPoolCoins: totalPool,
            price: priceStr,
            openPrice: formatAssetPrice(startPrice, startPrice),
            highPrice: priceStr,
            lowPrice: formatAssetPrice(startPrice, startPrice),
            volatility: '0.018',
            historyJson: JSON.stringify(points),
            createdAt: new Date(nowMs),
            updatedAt: new Date(nowMs),
          })
          .returning();

        const afterFeeAvail = w.availableBalance - CUSTOM_COIN_LAUNCH_FEE;
        const finalAvail = afterFeeAvail - initialInvest;

        await tx
          .update(wallets)
          .set({
            availableBalance: finalAvail,
            totalSpent: w.totalSpent + totalCost,
            updatedAt: new Date(nowMs),
          })
          .where(eq(wallets.userId, user.id));

        await tx.insert(transactions).values({
          userId: user.id,
          type: 'CRYPTO_CREATE',
          amount: -CUSTOM_COIN_LAUNCH_FEE,
          taxAmount: 0n,
          balanceAfter: afterFeeAvail,
          description: `Launched custom coin ${cleanName} (${cleanSymbol}) on ${network}`,
        });

        if (initialInvest > 0n && unitsMinted > 0) {
          await tx.insert(marketHoldings).values({
            userId: user.id,
            symbol: cleanSymbol,
            units: unitsMinted.toFixed(6),
            costBasisCoins: initialInvest,
          });

          await tx.insert(transactions).values({
            userId: user.id,
            type: 'MARKET_BUY',
            amount: -initialInvest,
            taxAmount: 0n,
            balanceAfter: finalAvail,
            description: `Creator initial investment of ${initialInvest.toLocaleString('en-US')} coins in ${cleanSymbol} (${network})`,
          });
        }

        const [latestW] = await tx.select().from(wallets).where(eq(wallets.userId, user.id));
        const allHoldings = await tx
          .select()
          .from(marketHoldings)
          .where(eq(marketHoldings.userId, user.id));

        return {
          status: 201 as const,
          asset: createdAsset,
          wallet: latestW,
          holdings: allHoldings,
        };
      });

      if ('error' in result) return res.status(result.status).json({ error: result.error });

      const updatedAssets = await loadSerializedMarketAssets();
      broadcastMarketTick(updatedAssets);

      return res.status(201).json({
        message: `${result.asset.name} (${result.asset.symbol}) launched on ${result.asset.network}!`,
        assets: updatedAssets,
        wallet: serializeOwnUser(user, result.wallet).wallet,
        holdings: result.holdings
          .filter((h) => Number(h.units) > 0.000001)
          .map((h) => ({
            symbol: h.symbol,
            units: h.units,
            costBasisCoins: h.costBasisCoins.toString(),
          })),
      });
    } catch (error) {
      console.error('Create custom crypto error:', error);
      return res.status(500).json({ error: 'Unable to create custom coin.' });
    }
  },
);

// Invest / Buy any coin from Crypto Wallet (available to all verified users)
router.post(
  '/crypto/buy',
  requireVerified,
  rateLimit('crypto_trade', 40, 60_000),
  async (req: AuthRequest, res) => {
    try {
      const user = req.currentUser!;
      const { symbol, spendCoins: rawSpend } = req.body ?? {};
      if (typeof symbol !== 'string' || !symbol.trim()) {
        return res.status(400).json({ error: 'Select a coin symbol.' });
      }
      const spendCoins = parsePositiveBigInt(rawSpend);
      if (!spendCoins) {
        return res.status(400).json({ error: 'Enter a positive CoinPoll coin amount to invest.' });
      }

      const result = await executeMarketBuyOrder({
        userId: user.id,
        symbol,
        spendCoins,
      });

      if ('error' in result) return res.status(result.status).json({ error: result.error });

      const updatedAssets = await loadSerializedMarketAssets();
      broadcastMarketTick(updatedAssets);

      return res.json({
        message: `Invested ${spendCoins.toLocaleString('en-US')} coins in ${result.asset.symbol}!`,
        assets: updatedAssets,
        wallet: serializeOwnUser(user, result.wallet).wallet,
        holdings: result.holdings
          .filter((h) => Number(h.units) > 0.000001)
          .map((h) => ({
            symbol: h.symbol,
            units: h.units,
            costBasisCoins: h.costBasisCoins.toString(),
          })),
      });
    } catch (error) {
      console.error('Crypto buy error:', error);
      return res.status(500).json({ error: 'Unable to complete coin investment.' });
    }
  },
);

// Sell any held coin back into CoinPoll Coins from Crypto Wallet
router.post(
  '/crypto/sell',
  requireVerified,
  rateLimit('crypto_trade', 40, 60_000),
  async (req: AuthRequest, res) => {
    try {
      const user = req.currentUser!;
      const { symbol, units: rawUnits, sellAll } = req.body ?? {};
      if (typeof symbol !== 'string' || !symbol.trim()) {
        return res.status(400).json({ error: 'Select a coin symbol.' });
      }

      const result = await executeMarketSellOrder({
        userId: user.id,
        symbol,
        requestedUnits: Number(rawUnits),
        sellAll: Boolean(sellAll),
      });

      if ('error' in result) return res.status(result.status).json({ error: result.error });

      const updatedAssets = await loadSerializedMarketAssets();
      broadcastMarketTick(updatedAssets);

      return res.json({
        message: `Sold ${result.asset.symbol} for ${BigInt(result.proceeds).toLocaleString('en-US')} coins!`,
        proceeds: result.proceeds,
        assets: updatedAssets,
        wallet: serializeOwnUser(user, result.wallet).wallet,
        holdings: result.holdings
          .filter((h) => Number(h.units) > 0.000001)
          .map((h) => ({
            symbol: h.symbol,
            units: h.units,
            costBasisCoins: h.costBasisCoins.toString(),
          })),
      });
    } catch (error) {
      console.error('Crypto sell error:', error);
      return res.status(500).json({ error: 'Unable to complete sell order.' });
    }
  },
);

// Send / Gift crypto coin units directly to another user
router.post(
  '/crypto/send',
  requireVerified,
  rateLimit('crypto_send', 20, 60_000),
  async (req: AuthRequest, res) => {
    try {
      const sender = req.currentUser!;
      const { symbol, receiverUsername, units: rawUnits, message } = req.body ?? {};

      if (typeof symbol !== 'string' || !symbol.trim()) {
        return res.status(400).json({ error: 'Select which crypto coin to send.' });
      }
      if (typeof receiverUsername !== 'string' || !receiverUsername.trim()) {
        return res.status(400).json({ error: 'Enter the recipient username.' });
      }
      const sendUnits = Number(rawUnits);
      if (!Number.isFinite(sendUnits) || sendUnits < 0.0001) {
        return res.status(400).json({ error: 'Enter a valid unit amount (minimum 0.0001).' });
      }

      const cleanSymbol = symbol.trim().toUpperCase();
      const cleanRecipient = receiverUsername.trim().toLowerCase();
      const cleanMessage = typeof message === 'string' ? message.trim().slice(0, 140) : '';
      if (cleanMessage) {
        const msgCheck = filterContent(cleanMessage);
        if (!msgCheck.ok) {
          return res.status(400).json({ error: msgCheck.reason || 'Invalid transfer note.' });
        }
      }

      const result = await db.transaction(async (tx) => {
        const [asset] = await tx
          .select()
          .from(marketAssets)
          .where(eq(marketAssets.symbol, cleanSymbol));
        if (!asset) {
          return { error: 'Selected crypto coin not found.', status: 404 as const };
        }

        const [receiver] = await tx
          .select()
          .from(users)
          .where(sql`LOWER(${users.username}) = ${cleanRecipient}`);
        if (!receiver || receiver.status !== 'ACTIVE') {
          return { error: 'Recipient user not found or inactive.', status: 404 as const };
        }
        if (receiver.id === sender.id) {
          return { error: 'You cannot send crypto to yourself.', status: 400 as const };
        }

        await tx.execute(
          sql`SELECT id FROM market_holdings WHERE user_id IN (${sender.id}, ${receiver.id}) AND symbol = ${asset.symbol} FOR UPDATE`,
        );

        const [senderHolding] = await tx
          .select()
          .from(marketHoldings)
          .where(and(eq(marketHoldings.userId, sender.id), eq(marketHoldings.symbol, asset.symbol)));

        const senderUnits = senderHolding ? Number(senderHolding.units) : 0;
        if (!senderHolding || senderUnits < sendUnits) {
          return {
            error: `Insufficient ${asset.symbol} balance. You currently hold ${senderUnits.toFixed(4)} ${asset.symbol}.`,
            status: 400 as const,
          };
        }

        const actualSend = Math.min(senderUnits, sendUnits);
        const remainingSender = Math.max(0, senderUnits - actualSend);
        const transferRatioMicro = senderUnits > 0 ? Math.min(1_000_000, Math.max(0, Math.round((actualSend / senderUnits) * 1_000_000))) : 0;
        const transferredCost = (senderHolding.costBasisCoins * BigInt(transferRatioMicro)) / 1_000_000n;
        const senderRemainingCost =
          senderHolding.costBasisCoins > transferredCost
            ? senderHolding.costBasisCoins - transferredCost
            : 0n;

        await tx
          .update(marketHoldings)
          .set({
            units: remainingSender < 0.000001 ? '0' : remainingSender.toFixed(6),
            costBasisCoins: senderRemainingCost,
            updatedAt: new Date(),
          })
          .where(eq(marketHoldings.id, senderHolding.id));

        const [receiverHolding] = await tx
          .select()
          .from(marketHoldings)
          .where(
            and(eq(marketHoldings.userId, receiver.id), eq(marketHoldings.symbol, asset.symbol)),
          );

        if (receiverHolding) {
          const nextRecUnits = (Number(receiverHolding.units) + actualSend).toFixed(6);
          await tx
            .update(marketHoldings)
            .set({
              units: nextRecUnits,
              costBasisCoins: receiverHolding.costBasisCoins + transferredCost,
              updatedAt: new Date(),
            })
            .where(eq(marketHoldings.id, receiverHolding.id));
        } else {
          await tx.insert(marketHoldings).values({
            userId: receiver.id,
            symbol: asset.symbol,
            units: actualSend.toFixed(6),
            costBasisCoins: transferredCost,
          });
        }

        const [senderWallet] = await tx
          .select()
          .from(wallets)
          .where(eq(wallets.userId, sender.id));
        const [receiverWallet] = await tx
          .select()
          .from(wallets)
          .where(eq(wallets.userId, receiver.id));

        await tx.insert(transactions).values([
          {
            userId: sender.id,
            counterpartyId: receiver.id,
            type: 'CRYPTO_SENT',
            amount: 0n,
            taxAmount: 0n,
            balanceAfter: senderWallet?.availableBalance ?? 0n,
            description: `Sent ${actualSend.toFixed(4)} ${asset.symbol} (${asset.network}) to ${receiver.username}`,
            message: cleanMessage,
          },
          {
            userId: receiver.id,
            counterpartyId: sender.id,
            type: 'CRYPTO_RECEIVED',
            amount: 0n,
            taxAmount: 0n,
            balanceAfter: receiverWallet?.availableBalance ?? 0n,
            description: `Received ${actualSend.toFixed(4)} ${asset.symbol} (${asset.network}) from ${sender.username}`,
            message: cleanMessage,
          },
        ]);

        if (!receiver.isBot) {
          await tx.insert(notifications).values({
            userId: receiver.id,
            type: 'COINS',
            title: `Received ${actualSend.toFixed(4)} ${asset.symbol}`,
            body: `${sender.username} sent you ${actualSend.toFixed(4)} ${asset.symbol} on ${asset.network}${cleanMessage ? `: "${cleanMessage}"` : '.'}`,
          });
        }

        const updatedHoldings = await tx
          .select()
          .from(marketHoldings)
          .where(eq(marketHoldings.userId, sender.id));

        return {
          status: 200 as const,
          holdings: updatedHoldings,
          receiverUsername: receiver.username,
          symbol: asset.symbol,
          sentUnits: actualSend,
          network: asset.network,
        };
      });

      if ('error' in result) return res.status(result.status).json({ error: result.error });

      return res.json({
        message: `Sent ${result.sentUnits.toFixed(4)} ${result.symbol} on ${result.network} to ${result.receiverUsername}!`,
        holdings: result.holdings
          .filter((h) => Number(h.units) > 0.000001)
          .map((h) => ({
            symbol: h.symbol,
            units: h.units,
            costBasisCoins: h.costBasisCoins.toString(),
          })),
      });
    } catch (error) {
      console.error('Send crypto error:', error);
      return res.status(500).json({ error: 'Unable to transfer crypto coins.' });
    }
  },
);

export default router;
