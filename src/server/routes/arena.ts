import crypto from 'node:crypto';
import { Router } from 'express';
import { Chess } from 'chess.js';
import { and, desc, eq, inArray, or, sql } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import { arenaMatches, notifications, users, wallets } from '../../db/schema.ts';
import { transactions } from '../../db/schema.ts';
import {
  broadcastLobbyUpdate,
  broadcastMatchUpdate,
  getArenaOnlineCount,
} from '../arena-ws.ts';
import { parsePositiveBigInt } from '../crypto.ts';
import { type AuthRequest, rateLimit, requireAdult18Plus } from '../middleware.ts';
import { serializeOwnUser, serializePublicUser } from '../serializers.ts';

const router = Router();

// Protect Coin Arena endpoints
router.use('/arena', requireAdult18Plus);

const RED_NUMBERS = new Set([
  1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36,
]);

function getRouletteColor(n: number): 'GREEN' | 'RED' | 'BLACK' {
  if (n === 0) return 'GREEN';
  return RED_NUMBERS.has(n) ? 'RED' : 'BLACK';
}

// ======================== BLACKJACK HELPERS ========================
interface Card {
  rank: string;
  suit: 'S' | 'H' | 'D' | 'C';
}

function createShuffledDeck(): Card[] {
  const ranks = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
  const suits: Array<'S' | 'H' | 'D' | 'C'> = ['S', 'H', 'D', 'C'];
  const deck: Card[] = [];
  for (const suit of suits) {
    for (const rank of ranks) {
      deck.push({ rank, suit });
    }
  }
  for (let i = deck.length - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1);
    const tmp = deck[i];
    deck[i] = deck[j];
    deck[j] = tmp;
  }
  return deck;
}

function handScore(cards: Card[]): { total: number; soft: boolean } {
  let total = 0;
  let aces = 0;
  for (const c of cards) {
    if (c.rank === 'A') {
      aces += 1;
      total += 11;
    } else if (['K', 'Q', 'J'].includes(c.rank)) {
      total += 10;
    } else {
      total += Number(c.rank);
    }
  }
  while (total > 21 && aces > 0) {
    total -= 10;
    aces -= 1;
  }
  return { total, soft: aces > 0 };
}

function cardValueHighLow(card: Card): number {
  if (card.rank === 'A') return 14;
  if (card.rank === 'K') return 13;
  if (card.rank === 'Q') return 12;
  if (card.rank === 'J') return 11;
  return Number(card.rank);
}

// ======================== MINES & RPS HELPERS ========================
function generateMinesPositions(mineCount: number): number[] {
  const pool = Array.from({ length: 25 }, (_, i) => i);
  for (let i = pool.length - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1);
    const tmp = pool[i];
    pool[i] = pool[j];
    pool[j] = tmp;
  }
  return pool.slice(0, mineCount).sort((a, b) => a - b);
}

function calculateMinesMultiplierBps(revealedCount: number, mineCount: number): number {
  if (revealedCount <= 0) return 10000;
  let fair = 1;
  for (let i = 0; i < revealedCount; i++) {
    fair *= (25 - i) / (25 - mineCount - i);
  }
  // 2% house edge, minimum 1.08x on first safe pick
  const bps = Math.floor(fair * 0.98 * 10000);
  return Math.max(10800, bps);
}

type RpsMove = 'ROCK' | 'PAPER' | 'SCISSORS';

function evaluateRps(a: RpsMove, b: RpsMove): 'A' | 'B' | 'DRAW' {
  if (a === b) return 'DRAW';
  if (
    (a === 'ROCK' && b === 'SCISSORS') ||
    (a === 'PAPER' && b === 'ROCK') ||
    (a === 'SCISSORS' && b === 'PAPER')
  ) {
    return 'A';
  }
  return 'B';
}

// ======================== TACTICAL CHESS BOT ========================
const PIECE_VALUES: Record<string, number> = {
  p: 100,
  n: 320,
  b: 330,
  r: 500,
  q: 900,
  k: 20000,
};

function evaluateBoardForSide(chess: Chess, botColor: 'w' | 'b'): number {
  if (chess.isCheckmate()) {
    return chess.turn() === botColor ? -100000 : 100000;
  }
  if (chess.isDraw() || chess.isStalemate() || chess.isThreefoldRepetition()) {
    return 0;
  }

  let score = 0;
  const board = chess.board();
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const sq = board[r][c];
      if (!sq) continue;
      let val = PIECE_VALUES[sq.type] || 0;
      // Central control bonus for pawns & minor pieces
      const centerDist = Math.abs(3.5 - r) + Math.abs(3.5 - c);
      if (sq.type !== 'k') {
        val += Math.round((7 - centerDist) * 4);
      }
      score += sq.color === botColor ? val : -val;
    }
  }
  if (chess.inCheck()) {
    score += chess.turn() === botColor ? -35 : 35;
  }
  return score;
}

function chooseBotMove(chess: Chess, botColor: 'w' | 'b') {
  const moves = chess.moves({ verbose: true });
  if (moves.length === 0) return null;

  // Order captures and checks first for better alpha-beta pruning
  moves.sort((a, b) => {
    const aCap = a.captured ? PIECE_VALUES[a.captured] || 50 : 0;
    const bCap = b.captured ? PIECE_VALUES[b.captured] || 50 : 0;
    return bCap - aCap;
  });

  let bestScore = -Infinity;
  let bestMoves: typeof moves = [];

  for (const mv of moves) {
    chess.move(mv);
    let score: number;
    if (chess.isCheckmate()) {
      score = 100000;
    } else if (chess.isDraw()) {
      score = 0;
    } else {
      // 1-ply opponent reply (2-ply total)
      const replies = chess.moves({ verbose: true });
      let minReply = Infinity;
      const sampleReplies = replies.slice(0, 28);
      for (const rep of sampleReplies) {
        chess.move(rep);
        const evalVal = evaluateBoardForSide(chess, botColor);
        chess.undo();
        if (evalVal < minReply) minReply = evalVal;
      }
      score = sampleReplies.length > 0 ? minReply : evaluateBoardForSide(chess, botColor);
    }
    chess.undo();

    if (score > bestScore) {
      bestScore = score;
      bestMoves = [mv];
    } else if (score === bestScore) {
      bestMoves.push(mv);
    }
  }

  return bestMoves[crypto.randomInt(0, bestMoves.length)];
}

// ======================== STATE SERIALIZER ========================
function sanitizeMatchStateForViewer(
  row: typeof arenaMatches.$inferSelect,
  viewerUserId: number,
) {
  let parsed: any = {};
  try {
    parsed = JSON.parse(row.stateJson);
  } catch {
    parsed = {};
  }

  if (row.gameType === 'BLACKJACK') {
    const isFinished = row.status === 'FINISHED' || row.status === 'CANCELLED';
    if (row.mode === 'BOT') {
      const dealerCards: Card[] = Array.isArray(parsed.dealerCards) ? parsed.dealerCards : [];
      const playerCards: Card[] = Array.isArray(parsed.playerCards) ? parsed.playerCards : [];
      const visibleDealer = isFinished
        ? dealerCards
        : dealerCards.map((c, idx) => (idx === 1 ? { rank: '?', suit: 'S' as const } : c));
      return {
        playerCards,
        playerScore: handScore(playerCards).total,
        dealerCards: visibleDealer,
        dealerScore: isFinished ? handScore(dealerCards).total : handScore(dealerCards.slice(0, 1)).total,
        holeHidden: !isFinished,
        doubled: Boolean(parsed.doubled),
        outcome: parsed.outcome || null,
      };
    } else {
      // PVP Blackjack
      const p1Cards: Card[] = Array.isArray(parsed.p1Cards) ? parsed.p1Cards : [];
      const p2Cards: Card[] = Array.isArray(parsed.p2Cards) ? parsed.p2Cards : [];
      const isCreator = viewerUserId === row.creatorId;
      const isOpponent = viewerUserId === row.opponentId;

      const visibleP1 =
        isFinished || isCreator
          ? p1Cards
          : p1Cards.map((c, idx) => (idx > 0 ? { rank: '?', suit: 'S' as const } : c));
      const visibleP2 =
        isFinished || isOpponent
          ? p2Cards
          : p2Cards.map((c, idx) => (idx > 0 ? { rank: '?', suit: 'S' as const } : c));

      return {
        phase: parsed.phase || 'WAITING', // 'WAITING' | 'P1_TURN' | 'P2_TURN' | 'DONE'
        p1Cards: visibleP1,
        p1Score: isFinished || isCreator ? handScore(p1Cards).total : null,
        p1Status: parsed.p1Status || 'PLAYING',
        p2Cards: visibleP2,
        p2Score: isFinished || isOpponent ? handScore(p2Cards).total : null,
        p2Status: parsed.p2Status || 'PLAYING',
      };
    }
  }

  if (row.gameType === 'MINES') {
    const isFinished = row.status === 'FINISHED' || row.status === 'CANCELLED';
    return {
      mineCount: Number(parsed.mineCount || 3),
      revealed: Array.isArray(parsed.revealed) ? parsed.revealed : [],
      explodedTile: typeof parsed.explodedTile === 'number' ? parsed.explodedTile : null,
      multiplierBps: Number(parsed.multiplierBps || 10000),
      turnUserId: typeof parsed.turnUserId === 'number' ? parsed.turnUserId : null,
      mines: isFinished && Array.isArray(parsed.mines) ? parsed.mines : undefined,
    };
  }

  if (row.gameType === 'RPS' && row.mode === 'PVP') {
    const isFinished = row.status === 'FINISHED' || row.status === 'CANCELLED';
    if (!isFinished) {
      return {
        creatorHasChosen: true,
        creatorChoice: viewerUserId === row.creatorId ? parsed.creatorChoice : undefined,
      };
    }
  }

  return parsed;
}

async function hydrateMatches(
  rows: Array<typeof arenaMatches.$inferSelect>,
  viewerUserId: number,
) {
  const userIds = new Set<number>();
  for (const r of rows) {
    userIds.add(r.creatorId);
    if (r.opponentId) userIds.add(r.opponentId);
  }
  const userList =
    userIds.size > 0
      ? await db.select().from(users).where(inArray(users.id, Array.from(userIds)))
      : [];
  const userMap = new Map(userList.map((u) => [u.id, serializePublicUser(u)]));

  return rows.map((r) => ({
    id: r.id,
    gameType: r.gameType,
    mode: r.mode,
    status: r.status,
    stakeAmount: r.stakeAmount.toString(),
    creator: userMap.get(r.creatorId) ?? null,
    opponent: r.opponentId ? userMap.get(r.opponentId) ?? null : null,
    winnerId: r.winnerId,
    isDraw: r.isDraw,
    resultSummary: r.resultSummary,
    state: sanitizeMatchStateForViewer(r, viewerUserId),
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  }));
}

async function getHydratedMatch(matchId: number, viewerUserId: number) {
  const [row] = await db.select().from(arenaMatches).where(eq(arenaMatches.id, matchId));
  if (!row) return null;
  const [hydrated] = await hydrateMatches([row], viewerUserId);
  return hydrated;
}

async function emitMatchToSubscribers(matchId: number) {
  const [row] = await db.select().from(arenaMatches).where(eq(arenaMatches.id, matchId));
  if (!row) return;
  const userIds = [row.creatorId, ...(row.opponentId ? [row.opponentId] : [])];
  const userList = await db.select().from(users).where(inArray(users.id, userIds));
  const userMap = new Map(userList.map((u) => [u.id, serializePublicUser(u)]));

  broadcastMatchUpdate(matchId, (viewerUserId) => ({
    id: row.id,
    gameType: row.gameType,
    mode: row.mode,
    status: row.status,
    stakeAmount: row.stakeAmount.toString(),
    creator: userMap.get(row.creatorId) ?? null,
    opponent: row.opponentId ? userMap.get(row.opponentId) ?? null : null,
    winnerId: row.winnerId,
    isDraw: row.isDraw,
    resultSummary: row.resultSummary,
    state: sanitizeMatchStateForViewer(row, viewerUserId),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }));
}

// Helper for atomic two-player escrow settlement
async function settlePvpInTx(
  tx: any,
  match: typeof arenaMatches.$inferSelect,
  winnerId: number | null,
  isDraw: boolean,
  nextState: any,
  resultSummary: string,
) {
  const creatorId = match.creatorId;
  const opponentId = match.opponentId!;
  const firstId = Math.min(creatorId, opponentId);
  const secondId = Math.max(creatorId, opponentId);

  await tx.execute(sql`SELECT id FROM wallets WHERE user_id = ${firstId} FOR UPDATE`);
  await tx.execute(sql`SELECT id FROM wallets WHERE user_id = ${secondId} FOR UPDATE`);

  const walletRows = await tx
    .select()
    .from(wallets)
    .where(inArray(wallets.userId, [creatorId, opponentId]));
  const wCreator = walletRows.find((w: any) => w.userId === creatorId)!;
  const wOpponent = walletRows.find((w: any) => w.userId === opponentId)!;

  const stake = match.stakeAmount;
  const totalPot = stake * 2n;

  if (isDraw || !winnerId) {
    // Refund both players
    for (const [uid, w] of [
      [creatorId, wCreator],
      [opponentId, wOpponent],
    ] as const) {
      const newAvail = w.availableBalance + stake;
      const newLocked = w.lockedBalance >= stake ? w.lockedBalance - stake : 0n;
      await tx
        .update(wallets)
        .set({ availableBalance: newAvail, lockedBalance: newLocked, updatedAt: new Date() })
        .where(eq(wallets.userId, uid));
      await tx.insert(transactions).values({
        userId: uid,
        type: 'ARENA_REFUND',
        amount: stake,
        taxAmount: 0n,
        balanceAfter: newAvail,
        description: `${match.gameType} draw refund`,
      });
    }
  } else {
    const loserId = winnerId === creatorId ? opponentId : creatorId;
    const wWinner = winnerId === creatorId ? wCreator : wOpponent;
    const wLoser = loserId === creatorId ? wCreator : wOpponent;

    const winAvail = wWinner.availableBalance + totalPot;
    const winLocked = wWinner.lockedBalance >= stake ? wWinner.lockedBalance - stake : 0n;
    await tx
      .update(wallets)
      .set({
        availableBalance: winAvail,
        lockedBalance: winLocked,
        totalEarned: wWinner.totalEarned + totalPot,
        updatedAt: new Date(),
      })
      .where(eq(wallets.userId, winnerId));

    await tx.insert(transactions).values({
      userId: winnerId,
      counterpartyId: loserId,
      type: 'ARENA_WIN',
      amount: totalPot,
      taxAmount: 0n,
      balanceAfter: winAvail,
      description: `Won ${match.gameType} PvP duel (+${totalPot.toLocaleString('en-US')} coins)`,
    });

    const loseLocked = wLoser.lockedBalance >= stake ? wLoser.lockedBalance - stake : 0n;
    await tx
      .update(wallets)
      .set({ lockedBalance: loseLocked, updatedAt: new Date() })
      .where(eq(wallets.userId, loserId));

    await tx.insert(notifications).values({
      userId: winnerId,
      type: 'ARENA',
      title: `${match.gameType} PvP Victory!`,
      body: `You won ${totalPot.toLocaleString('en-US')} coins (${resultSummary}).`,
    });
  }

  const [updated] = await tx
    .update(arenaMatches)
    .set({
      status: 'FINISHED',
      winnerId: isDraw ? null : winnerId,
      isDraw,
      stateJson: JSON.stringify(nextState),
      resultSummary,
      updatedAt: new Date(),
    })
    .where(eq(arenaMatches.id, match.id))
    .returning();

  return updated;
}

// ======================== LOBBY & MATCH DETAILS ========================
router.get('/arena/lobby', async (req: AuthRequest, res) => {
  try {
    const user = req.currentUser!;
    const [openRows, myRows, recentRows] = await Promise.all([
      db
        .select()
        .from(arenaMatches)
        .where(and(eq(arenaMatches.mode, 'PVP'), eq(arenaMatches.status, 'WAITING')))
        .orderBy(desc(arenaMatches.createdAt))
        .limit(30),
      db
        .select()
        .from(arenaMatches)
        .where(or(eq(arenaMatches.creatorId, user.id), eq(arenaMatches.opponentId, user.id)))
        .orderBy(desc(arenaMatches.updatedAt))
        .limit(20),
      db
        .select()
        .from(arenaMatches)
        .where(eq(arenaMatches.status, 'FINISHED'))
        .orderBy(desc(arenaMatches.updatedAt))
        .limit(12),
    ]);

    const [openRooms, myMatches, recentResults] = await Promise.all([
      hydrateMatches(openRows, user.id),
      hydrateMatches(myRows, user.id),
      hydrateMatches(recentRows, user.id),
    ]);

    return res.json({
      onlineCount: getArenaOnlineCount(),
      openRooms,
      myMatches,
      recentResults,
    });
  } catch (error) {
    console.error('Arena lobby error:', error);
    return res.status(500).json({ error: 'Unable to load Coin Arena lobby.' });
  }
});

router.get('/arena/matches/:id', async (req: AuthRequest, res) => {
  try {
    const matchId = Number(req.params.id);
    if (!Number.isInteger(matchId) || matchId <= 0) {
      return res.status(400).json({ error: 'Invalid match ID.' });
    }
    const match = await getHydratedMatch(matchId, req.currentUser!.id);
    if (!match) return res.status(404).json({ error: 'Match not found.' });
    return res.json({ match });
  } catch (error) {
    console.error('Get match error:', error);
    return res.status(500).json({ error: 'Unable to load match.' });
  }
});

// ======================== INSTANT BOT GAMES ========================
// 1. Coin Flip vs Bot (2x)
router.post('/arena/coinflip/bot', rateLimit('arena_flip', 40, 60_000), async (req: AuthRequest, res) => {
  try {
    const user = req.currentUser!;
    const { stake: rawStake, choice } = req.body ?? {};
    const stake = parsePositiveBigInt(rawStake);
    if (!stake) return res.status(400).json({ error: 'Stake must be a positive coin amount.' });
    if (choice !== 'HEADS' && choice !== 'TAILS') {
      return res.status(400).json({ error: 'Choose HEADS or TAILS.' });
    }

    const result = await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT id FROM wallets WHERE user_id = ${user.id} FOR UPDATE`);
      const [w] = await tx.select().from(wallets).where(eq(wallets.userId, user.id));
      if (!w || w.availableBalance < stake) {
        return { error: 'Insufficient available coin balance.', status: 400 as const };
      }

      const flipResult = crypto.randomInt(0, 2) === 0 ? 'HEADS' : 'TAILS';
      const won = flipResult === choice;
      const payout = won ? stake * 2n : 0n;
      const newAvail = w.availableBalance - stake + payout;

      await tx
        .update(wallets)
        .set({
          availableBalance: newAvail,
          totalSpent: w.totalSpent + stake,
          totalEarned: won ? w.totalEarned + payout : w.totalEarned,
          updatedAt: new Date(),
        })
        .where(eq(wallets.userId, user.id));

      await tx.insert(transactions).values({
        userId: user.id,
        type: 'ARENA_STAKE',
        amount: -stake,
        taxAmount: 0n,
        balanceAfter: w.availableBalance - stake,
        description: `Coin Flip vs Bot (${choice})`,
      });

      if (won) {
        await tx.insert(transactions).values({
          userId: user.id,
          type: 'ARENA_WIN',
          amount: payout,
          taxAmount: 0n,
          balanceAfter: newAvail,
          description: `Coin Flip 2x win (${flipResult})`,
        });
      }

      const [created] = await tx
        .insert(arenaMatches)
        .values({
          gameType: 'COINFLIP',
          mode: 'BOT',
          status: 'FINISHED',
          stakeAmount: stake,
          creatorId: user.id,
          winnerId: won ? user.id : null,
          isDraw: false,
          stateJson: JSON.stringify({ choice, result: flipResult, won }),
          resultSummary: won
            ? `Landed ${flipResult} — Won ${payout.toLocaleString('en-US')} coins (2x)!`
            : `Landed ${flipResult} — Bot won`,
        })
        .returning();

      const [updatedWallet] = await tx.select().from(wallets).where(eq(wallets.userId, user.id));
      return { status: 200 as const, matchRow: created, wallet: updatedWallet };
    });

    if ('error' in result) return res.status(result.status).json({ error: result.error });
    const [match] = await hydrateMatches([result.matchRow], user.id);
    return res.json({ match, wallet: serializeOwnUser(user, result.wallet).wallet });
  } catch (error) {
    console.error('Bot coinflip error:', error);
    return res.status(500).json({ error: 'Unable to complete Coin Flip.' });
  }
});

// 2. European Roulette vs Bot (2x Red/Black/Even/Odd/Low/High, 36x Green 0)
router.post('/arena/roulette/bot', rateLimit('arena_roul', 40, 60_000), async (req: AuthRequest, res) => {
  try {
    const user = req.currentUser!;
    const { stake: rawStake, betType } = req.body ?? {};
    const stake = parsePositiveBigInt(rawStake);
    if (!stake) return res.status(400).json({ error: 'Stake must be a positive coin amount.' });
    if (!['RED', 'BLACK', 'EVEN', 'ODD', 'LOW', 'HIGH', 'GREEN'].includes(betType)) {
      return res.status(400).json({ error: 'Invalid roulette bet type.' });
    }

    const result = await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT id FROM wallets WHERE user_id = ${user.id} FOR UPDATE`);
      const [w] = await tx.select().from(wallets).where(eq(wallets.userId, user.id));
      if (!w || w.availableBalance < stake) {
        return { error: 'Insufficient available coin balance.', status: 400 as const };
      }

      const spinNumber = crypto.randomInt(0, 37);
      const color = getRouletteColor(spinNumber);
      let multiplier = 0n;
      if (betType === 'GREEN' && spinNumber === 0) multiplier = 36n;
      else if (betType === 'RED' && color === 'RED') multiplier = 2n;
      else if (betType === 'BLACK' && color === 'BLACK') multiplier = 2n;
      else if (betType === 'EVEN' && spinNumber !== 0 && spinNumber % 2 === 0) multiplier = 2n;
      else if (betType === 'ODD' && spinNumber % 2 === 1) multiplier = 2n;
      else if (betType === 'LOW' && spinNumber >= 1 && spinNumber <= 18) multiplier = 2n;
      else if (betType === 'HIGH' && spinNumber >= 19 && spinNumber <= 36) multiplier = 2n;

      const won = multiplier > 0n;
      const payout = won ? stake * multiplier : 0n;
      const newAvail = w.availableBalance - stake + payout;

      await tx
        .update(wallets)
        .set({
          availableBalance: newAvail,
          totalSpent: w.totalSpent + stake,
          totalEarned: won ? w.totalEarned + payout : w.totalEarned,
          updatedAt: new Date(),
        })
        .where(eq(wallets.userId, user.id));

      await tx.insert(transactions).values({
        userId: user.id,
        type: 'ARENA_STAKE',
        amount: -stake,
        taxAmount: 0n,
        balanceAfter: w.availableBalance - stake,
        description: `Roulette bet on ${betType}`,
      });

      if (won) {
        await tx.insert(transactions).values({
          userId: user.id,
          type: 'ARENA_WIN',
          amount: payout,
          taxAmount: 0n,
          balanceAfter: newAvail,
          description: `Roulette ${multiplier}x win (#${spinNumber} ${color})`,
        });
      }

      const [created] = await tx
        .insert(arenaMatches)
        .values({
          gameType: 'ROULETTE',
          mode: 'BOT',
          status: 'FINISHED',
          stakeAmount: stake,
          creatorId: user.id,
          winnerId: won ? user.id : null,
          isDraw: false,
          stateJson: JSON.stringify({
            betType,
            spinNumber,
            color,
            won,
            multiplier: multiplier.toString(),
          }),
          resultSummary: won
            ? `Wheel landed #${spinNumber} (${color}) — Won ${payout.toLocaleString('en-US')} coins (${multiplier}x)!`
            : `Wheel landed #${spinNumber} (${color}) — House won`,
        })
        .returning();

      const [updatedWallet] = await tx.select().from(wallets).where(eq(wallets.userId, user.id));
      return { status: 200 as const, matchRow: created, wallet: updatedWallet };
    });

    if ('error' in result) return res.status(result.status).json({ error: result.error });
    const [match] = await hydrateMatches([result.matchRow], user.id);
    return res.json({ match, wallet: serializeOwnUser(user, result.wallet).wallet });
  } catch (error) {
    console.error('Bot roulette error:', error);
    return res.status(500).json({ error: 'Unable to spin Roulette wheel.' });
  }
});

// 3. Blackjack vs Dealer Bot
router.post('/arena/blackjack/bot/start', rateLimit('arena_bj', 30, 60_000), async (req: AuthRequest, res) => {
  try {
    const user = req.currentUser!;
    const stake = parsePositiveBigInt(req.body?.stake);
    if (!stake) return res.status(400).json({ error: 'Stake must be a positive coin amount.' });

    const result = await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT id FROM wallets WHERE user_id = ${user.id} FOR UPDATE`);
      const [w] = await tx.select().from(wallets).where(eq(wallets.userId, user.id));
      if (!w || w.availableBalance < stake) {
        return { error: 'Insufficient available coin balance.', status: 400 as const };
      }

      const deck = createShuffledDeck();
      const playerCards = [deck.pop()!, deck.pop()!];
      const dealerCards = [deck.pop()!, deck.pop()!];

      const pTotal = handScore(playerCards).total;
      const dTotal = handScore(dealerCards).total;

      const afterStakeAvail = w.availableBalance - stake;
      await tx.insert(transactions).values({
        userId: user.id,
        type: 'ARENA_STAKE',
        amount: -stake,
        taxAmount: 0n,
        balanceAfter: afterStakeAvail,
        description: 'Blackjack hand stake',
      });

      // Natural Blackjack immediate check
      if (pTotal === 21 || dTotal === 21) {
        let status: 'FINISHED' = 'FINISHED';
        let winnerId: number | null = null;
        let isDraw = false;
        let payout = 0n;
        let outcome = 'LOSS';
        let summary = '';

        if (pTotal === 21 && dTotal === 21) {
          isDraw = true;
          payout = stake;
          outcome = 'PUSH';
          summary = 'Double Blackjack — Push (stake refunded)';
        } else if (pTotal === 21) {
          winnerId = user.id;
          payout = (stake * 5n) / 2n;
          if (payout < stake * 2n) payout = stake * 2n;
          outcome = 'BLACKJACK';
          summary = `Natural Blackjack! Won ${payout.toLocaleString('en-US')} coins!`;
        } else {
          outcome = 'DEALER_BLACKJACK';
          summary = 'Dealer hit Natural Blackjack — Dealer won';
        }

        const newAvail = afterStakeAvail + payout;
        await tx
          .update(wallets)
          .set({
            availableBalance: newAvail,
            totalSpent: w.totalSpent + stake,
            totalEarned: winnerId ? w.totalEarned + payout : w.totalEarned,
            updatedAt: new Date(),
          })
          .where(eq(wallets.userId, user.id));

        if (payout > 0n) {
          await tx.insert(transactions).values({
            userId: user.id,
            type: isDraw ? 'ARENA_REFUND' : 'ARENA_WIN',
            amount: payout,
            taxAmount: 0n,
            balanceAfter: newAvail,
            description: summary,
          });
        }

        const [created] = await tx
          .insert(arenaMatches)
          .values({
            gameType: 'BLACKJACK',
            mode: 'BOT',
            status,
            stakeAmount: stake,
            creatorId: user.id,
            winnerId,
            isDraw,
            stateJson: JSON.stringify({ deck, playerCards, dealerCards, doubled: false, outcome }),
            resultSummary: summary,
          })
          .returning();

        const [updatedWallet] = await tx.select().from(wallets).where(eq(wallets.userId, user.id));
        return { status: 200 as const, matchRow: created, wallet: updatedWallet };
      }

      // Active hand — lock stake
      await tx
        .update(wallets)
        .set({
          availableBalance: afterStakeAvail,
          lockedBalance: w.lockedBalance + stake,
          totalSpent: w.totalSpent + stake,
          updatedAt: new Date(),
        })
        .where(eq(wallets.userId, user.id));

      const [created] = await tx
        .insert(arenaMatches)
        .values({
          gameType: 'BLACKJACK',
          mode: 'BOT',
          status: 'ACTIVE',
          stakeAmount: stake,
          creatorId: user.id,
          stateJson: JSON.stringify({ deck, playerCards, dealerCards, doubled: false, outcome: null }),
          resultSummary: 'Hand in progress',
        })
        .returning();

      const [updatedWallet] = await tx.select().from(wallets).where(eq(wallets.userId, user.id));
      return { status: 200 as const, matchRow: created, wallet: updatedWallet };
    });

    if ('error' in result) return res.status(result.status).json({ error: result.error });
    const [match] = await hydrateMatches([result.matchRow], user.id);
    return res.json({ match, wallet: serializeOwnUser(user, result.wallet).wallet });
  } catch (error) {
    console.error('Start blackjack error:', error);
    return res.status(500).json({ error: 'Unable to start Blackjack hand.' });
  }
});

// Blackjack Action (works for both Bot & IRL PVP!)
router.post('/arena/blackjack/:id/action', rateLimit('arena_bj_act', 60, 60_000), async (req: AuthRequest, res) => {
  try {
    const user = req.currentUser!;
    const matchId = Number(req.params.id);
    const { action } = req.body ?? {};
    if (!['HIT', 'STAND', 'DOUBLE'].includes(action)) {
      return res.status(400).json({ error: 'Invalid action (HIT, STAND, DOUBLE).' });
    }

    const result = await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT id FROM arena_matches WHERE id = ${matchId} FOR UPDATE`);
      const [match] = await tx.select().from(arenaMatches).where(eq(arenaMatches.id, matchId));
      if (!match || match.gameType !== 'BLACKJACK') {
        return { error: 'Blackjack match not found.', status: 404 as const };
      }
      if (match.status !== 'ACTIVE') {
        return { error: 'This Blackjack hand has already finished.', status: 400 as const };
      }

      const state = JSON.parse(match.stateJson);

      if (match.mode === 'BOT') {
        if (match.creatorId !== user.id) return { error: 'Forbidden.', status: 403 as const };

        await tx.execute(sql`SELECT id FROM wallets WHERE user_id = ${user.id} FOR UPDATE`);
        const [w] = await tx.select().from(wallets).where(eq(wallets.userId, user.id));
        if (!w) return { error: 'Wallet not found.', status: 404 as const };

        let stake = match.stakeAmount;
        let doubled = Boolean(state.doubled);
        const deck: Card[] = state.deck;
        const playerCards: Card[] = state.playerCards;
        const dealerCards: Card[] = state.dealerCards;

        if (action === 'DOUBLE') {
          if (playerCards.length !== 2) {
            return { error: 'Double Down is only allowed on your initial 2 cards.', status: 400 as const };
          }
          if (w.availableBalance < stake) {
            return { error: 'Insufficient available coins to Double Down.', status: 400 as const };
          }
          const extraStake = stake;
          stake = stake * 2n;
          doubled = true;
          await tx
            .update(wallets)
            .set({
              availableBalance: w.availableBalance - extraStake,
              lockedBalance: w.lockedBalance + extraStake,
              totalSpent: w.totalSpent + extraStake,
              updatedAt: new Date(),
            })
            .where(eq(wallets.userId, user.id));
          await tx.insert(transactions).values({
            userId: user.id,
            type: 'ARENA_STAKE',
            amount: -extraStake,
            taxAmount: 0n,
            balanceAfter: w.availableBalance - extraStake,
            description: 'Blackjack Double Down extra stake',
          });
          playerCards.push(deck.pop()!);
        } else if (action === 'HIT') {
          playerCards.push(deck.pop()!);
        }

        const pScore = handScore(playerCards).total;
        const mustFinish = action === 'STAND' || action === 'DOUBLE' || pScore >= 21;

        if (!mustFinish) {
          const [updatedMatch] = await tx
            .update(arenaMatches)
            .set({
              stakeAmount: stake,
              stateJson: JSON.stringify({ deck, playerCards, dealerCards, doubled, outcome: null }),
              updatedAt: new Date(),
            })
            .where(eq(arenaMatches.id, match.id))
            .returning();
          const [latestW] = await tx.select().from(wallets).where(eq(wallets.userId, user.id));
          return { status: 200 as const, matchRow: updatedMatch, wallet: latestW };
        }

        // Resolve dealer & settle
        if (pScore <= 21) {
          while (handScore(dealerCards).total < 17) {
            dealerCards.push(deck.pop()!);
          }
        }
        const dScore = handScore(dealerCards).total;

        let winnerId: number | null = null;
        let isDraw = false;
        let payout = 0n;
        let outcome = 'LOSS';
        let summary = '';

        if (pScore > 21) {
          outcome = 'BUST';
          summary = `You busted with ${pScore} — Dealer won`;
        } else if (dScore > 21 || pScore > dScore) {
          winnerId = user.id;
          payout = stake * 2n;
          outcome = 'WIN';
          summary =
            dScore > 21
              ? `Dealer busted (${dScore})! Won ${payout.toLocaleString('en-US')} coins (2x)!`
              : `You beat Dealer ${pScore} vs ${dScore} — Won ${payout.toLocaleString('en-US')} coins (2x)!`;
        } else if (pScore === dScore) {
          isDraw = true;
          payout = stake;
          outcome = 'PUSH';
          summary = `Push (${pScore} vs ${dScore}) — Stake refunded`;
        } else {
          outcome = 'LOSS';
          summary = `Dealer won ${dScore} vs ${pScore}`;
        }

        const [freshW] = await tx.select().from(wallets).where(eq(wallets.userId, user.id));
        const newAvail = freshW!.availableBalance + payout;
        const newLocked = freshW!.lockedBalance >= stake ? freshW!.lockedBalance - stake : 0n;
        await tx
          .update(wallets)
          .set({
            availableBalance: newAvail,
            lockedBalance: newLocked,
            totalEarned: winnerId ? freshW!.totalEarned + payout : freshW!.totalEarned,
            updatedAt: new Date(),
          })
          .where(eq(wallets.userId, user.id));

        if (payout > 0n) {
          await tx.insert(transactions).values({
            userId: user.id,
            type: isDraw ? 'ARENA_REFUND' : 'ARENA_WIN',
            amount: payout,
            taxAmount: 0n,
            balanceAfter: newAvail,
            description: summary,
          });
        }

        const [updatedMatch] = await tx
          .update(arenaMatches)
          .set({
            status: 'FINISHED',
            stakeAmount: stake,
            winnerId,
            isDraw,
            stateJson: JSON.stringify({ deck, playerCards, dealerCards, doubled, outcome }),
            resultSummary: summary,
            updatedAt: new Date(),
          })
          .where(eq(arenaMatches.id, match.id))
          .returning();

        const [latestW] = await tx.select().from(wallets).where(eq(wallets.userId, user.id));
        return { status: 200 as const, matchRow: updatedMatch, wallet: latestW };
      }

      // IRL PVP Blackjack (no Double Down so stakes remain balanced 1:1)
      if (action === 'DOUBLE') {
        return { error: 'Double Down is only available in Bot mode.', status: 400 as const };
      }
      const isP1 = user.id === match.creatorId;
      const isP2 = user.id === match.opponentId;
      if (!isP1 && !isP2) return { error: 'You are not a player in this match.', status: 403 as const };

      if (state.phase === 'P1_TURN' && !isP1) {
        return { error: 'Waiting for Player 1 to finish their hand.', status: 400 as const };
      }
      if (state.phase === 'P2_TURN' && !isP2) {
        return { error: 'Waiting for Player 2 to finish their hand.', status: 400 as const };
      }

      const deck: Card[] = state.deck;
      const activeCards: Card[] = isP1 ? state.p1Cards : state.p2Cards;

      if (action === 'HIT') {
        activeCards.push(deck.pop()!);
        const sc = handScore(activeCards).total;
        if (sc >= 21) {
          if (isP1) {
            state.p1Status = sc > 21 ? 'BUST' : 'STOOD';
            state.phase = 'P2_TURN';
          } else {
            state.p2Status = sc > 21 ? 'BUST' : 'STOOD';
            state.phase = 'DONE';
          }
        }
      } else {
        if (isP1) {
          state.p1Status = 'STOOD';
          state.phase = 'P2_TURN';
        } else {
          state.p2Status = 'STOOD';
          state.phase = 'DONE';
        }
      }

      if (state.phase !== 'DONE') {
        const [updatedMatch] = await tx
          .update(arenaMatches)
          .set({ stateJson: JSON.stringify(state), updatedAt: new Date() })
          .where(eq(arenaMatches.id, match.id))
          .returning();
        const [latestW] = await tx.select().from(wallets).where(eq(wallets.userId, user.id));
        return { status: 200 as const, matchRow: updatedMatch, wallet: latestW };
      }

      // Both players finished -> Compare hands!
      const s1 = handScore(state.p1Cards).total;
      const s2 = handScore(state.p2Cards).total;
      const v1 = s1 <= 21 ? s1 : -1;
      const v2 = s2 <= 21 ? s2 : -1;

      let winnerId: number | null = null;
      let isDraw = false;
      let summary = '';
      if (v1 === v2) {
        isDraw = true;
        summary =
          v1 === -1
            ? `Both players busted (${s1} & ${s2}) — Stakes refunded`
            : `Tie at ${s1} — Stakes refunded`;
      } else if (v1 > v2) {
        winnerId = match.creatorId;
        summary = `Player 1 won (${s1} vs ${s2 > 21 ? 'BUST' : s2})`;
      } else {
        winnerId = match.opponentId!;
        summary = `Player 2 won (${s2} vs ${s1 > 21 ? 'BUST' : s1})`;
      }

      const settled = await settlePvpInTx(tx, match, winnerId, isDraw, state, summary);
      const [latestW] = await tx.select().from(wallets).where(eq(wallets.userId, user.id));
      return { status: 200 as const, matchRow: settled, wallet: latestW };
    });

    if ('error' in result) return res.status(result.status).json({ error: result.error });
    if (result.matchRow.mode === 'PVP') {
      await emitMatchToSubscribers(result.matchRow.id);
      if (result.matchRow.status === 'FINISHED') broadcastLobbyUpdate();
    }
    const [match] = await hydrateMatches([result.matchRow], user.id);
    return res.json({ match, wallet: serializeOwnUser(user, result.wallet).wallet });
  } catch (error) {
    console.error('Blackjack action error:', error);
    return res.status(500).json({ error: 'Unable to execute Blackjack action.' });
  }
});

// ======================== CHESS VS BOT ========================
router.post('/arena/chess/bot/start', rateLimit('arena_chess', 20, 60_000), async (req: AuthRequest, res) => {
  try {
    const user = req.currentUser!;
    const { stake: rawStake, playerColor } = req.body ?? {};
    const stake = parsePositiveBigInt(rawStake);
    if (!stake) return res.status(400).json({ error: 'Stake must be a positive coin amount.' });
    const color: 'w' | 'b' = playerColor === 'b' ? 'b' : 'w';

    const result = await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT id FROM wallets WHERE user_id = ${user.id} FOR UPDATE`);
      const [w] = await tx.select().from(wallets).where(eq(wallets.userId, user.id));
      if (!w || w.availableBalance < stake) {
        return { error: 'Insufficient available coin balance.', status: 400 as const };
      }

      const newAvail = w.availableBalance - stake;
      await tx
        .update(wallets)
        .set({
          availableBalance: newAvail,
          lockedBalance: w.lockedBalance + stake,
          totalSpent: w.totalSpent + stake,
          updatedAt: new Date(),
        })
        .where(eq(wallets.userId, user.id));

      await tx.insert(transactions).values({
        userId: user.id,
        type: 'ARENA_STAKE',
        amount: -stake,
        taxAmount: 0n,
        balanceAfter: newAvail,
        description: 'Chess vs Bot match stake',
      });

      const chess = new Chess();
      let lastMove: { from: string; to: string; san: string } | null = null;
      if (color === 'b') {
        const botMv = chooseBotMove(chess, 'w');
        if (botMv) {
          const played = chess.move(botMv);
          lastMove = { from: played.from, to: played.to, san: played.san };
        }
      }

      const [created] = await tx
        .insert(arenaMatches)
        .values({
          gameType: 'CHESS',
          mode: 'BOT',
          status: 'ACTIVE',
          stakeAmount: stake,
          creatorId: user.id,
          stateJson: JSON.stringify({
            fen: chess.fen(),
            playerColor: color,
            history: lastMove ? [lastMove.san] : [],
            lastMove,
            inCheck: chess.inCheck(),
            turn: chess.turn(),
          }),
          resultSummary: 'Chess vs Bot in progress',
        })
        .returning();

      const [latestW] = await tx.select().from(wallets).where(eq(wallets.userId, user.id));
      return { status: 200 as const, matchRow: created, wallet: latestW };
    });

    if ('error' in result) return res.status(result.status).json({ error: result.error });
    const [match] = await hydrateMatches([result.matchRow], user.id);
    return res.json({ match, wallet: serializeOwnUser(user, result.wallet).wallet });
  } catch (error) {
    console.error('Start chess bot error:', error);
    return res.status(500).json({ error: 'Unable to start Chess match.' });
  }
});

// ======================== CREATE & JOIN IRL PVP ROOMS ========================
router.post('/arena/matches', rateLimit('arena_create', 20, 60_000), async (req: AuthRequest, res) => {
  try {
    const user = req.currentUser!;
    const { gameType, stake: rawStake, side, mineCount } = req.body ?? {};
    if (
      !['CHESS', 'BLACKJACK', 'ROULETTE', 'COINFLIP', 'MINES', 'DICE', 'HILO', 'RPS'].includes(
        gameType,
      )
    ) {
      return res.status(400).json({ error: 'Invalid Arena game type.' });
    }
    const stake = parsePositiveBigInt(rawStake);
    if (!stake) return res.status(400).json({ error: 'Stake must be a positive coin amount.' });

    let initialState: any = {};
    if (gameType === 'CHESS') {
      const chess = new Chess();
      initialState = {
        fen: chess.fen(),
        history: [],
        lastMove: null,
        inCheck: false,
        turn: 'w',
        drawOfferBy: null,
      };
    } else if (gameType === 'COINFLIP') {
      const chosen = side === 'TAILS' ? 'TAILS' : 'HEADS';
      initialState = { creatorChoice: chosen, opponentChoice: chosen === 'HEADS' ? 'TAILS' : 'HEADS' };
    } else if (gameType === 'ROULETTE') {
      const chosen = side === 'BLACK' ? 'BLACK' : 'RED';
      initialState = { creatorBet: chosen, opponentBet: chosen === 'RED' ? 'BLACK' : 'RED' };
    } else if (gameType === 'BLACKJACK') {
      initialState = { phase: 'WAITING', p1Cards: [], p2Cards: [], p1Status: 'WAITING', p2Status: 'WAITING' };
    } else if (gameType === 'MINES') {
      const validMines = [3, 5, 10].includes(Number(mineCount)) ? Number(mineCount) : 5;
      initialState = {
        mineCount: validMines,
        mines: generateMinesPositions(validMines),
        revealed: [],
        explodedTile: null,
        multiplierBps: 10000,
        turnUserId: user.id,
      };
    } else if (gameType === 'DICE') {
      initialState = { awaitingOpponent: true };
    } else if (gameType === 'HILO') {
      initialState = { awaitingOpponent: true };
    } else if (gameType === 'RPS') {
      const chosen: RpsMove =
        side === 'PAPER' || side === 'SCISSORS' ? side : 'ROCK';
      initialState = { creatorChoice: chosen };
    }

    const result = await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT id FROM wallets WHERE user_id = ${user.id} FOR UPDATE`);
      const [w] = await tx.select().from(wallets).where(eq(wallets.userId, user.id));
      if (!w || w.availableBalance < stake) {
        return { error: 'Insufficient available coin balance.', status: 400 as const };
      }

      const newAvail = w.availableBalance - stake;
      await tx
        .update(wallets)
        .set({
          availableBalance: newAvail,
          lockedBalance: w.lockedBalance + stake,
          totalSpent: w.totalSpent + stake,
          updatedAt: new Date(),
        })
        .where(eq(wallets.userId, user.id));

      await tx.insert(transactions).values({
        userId: user.id,
        type: 'ARENA_STAKE',
        amount: -stake,
        taxAmount: 0n,
        balanceAfter: newAvail,
        description: `Created ${gameType} IRL PvP room`,
      });

      const [created] = await tx
        .insert(arenaMatches)
        .values({
          gameType,
          mode: 'PVP',
          status: 'WAITING',
          stakeAmount: stake,
          creatorId: user.id,
          stateJson: JSON.stringify(initialState),
          resultSummary: 'Waiting for IRL opponent...',
        })
        .returning();

      const [latestW] = await tx.select().from(wallets).where(eq(wallets.userId, user.id));
      return { status: 201 as const, matchRow: created, wallet: latestW };
    });

    if ('error' in result) return res.status(result.status).json({ error: result.error });
    broadcastLobbyUpdate();
    const [match] = await hydrateMatches([result.matchRow], user.id);
    return res.status(201).json({ match, wallet: serializeOwnUser(user, result.wallet).wallet });
  } catch (error) {
    console.error('Create PvP match error:', error);
    return res.status(500).json({ error: 'Unable to create IRL match.' });
  }
});

router.post('/arena/matches/:id/cancel', async (req: AuthRequest, res) => {
  try {
    const user = req.currentUser!;
    const matchId = Number(req.params.id);
    const result = await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT id FROM arena_matches WHERE id = ${matchId} FOR UPDATE`);
      const [match] = await tx.select().from(arenaMatches).where(eq(arenaMatches.id, matchId));
      if (!match) return { error: 'Match not found.', status: 404 as const };
      if (match.creatorId !== user.id) return { error: 'Only the creator can cancel.', status: 403 as const };
      if (match.status !== 'WAITING') {
        return { error: 'Only waiting rooms can be cancelled.', status: 400 as const };
      }

      await tx.execute(sql`SELECT id FROM wallets WHERE user_id = ${user.id} FOR UPDATE`);
      const [w] = await tx.select().from(wallets).where(eq(wallets.userId, user.id));
      const stake = match.stakeAmount;
      const newAvail = w!.availableBalance + stake;
      const newLocked = w!.lockedBalance >= stake ? w!.lockedBalance - stake : 0n;

      await tx
        .update(wallets)
        .set({ availableBalance: newAvail, lockedBalance: newLocked, updatedAt: new Date() })
        .where(eq(wallets.userId, user.id));

      await tx.insert(transactions).values({
        userId: user.id,
        type: 'ARENA_REFUND',
        amount: stake,
        taxAmount: 0n,
        balanceAfter: newAvail,
        description: `Cancelled ${match.gameType} room refund`,
      });

      const [updated] = await tx
        .update(arenaMatches)
        .set({ status: 'CANCELLED', resultSummary: 'Cancelled by creator', updatedAt: new Date() })
        .where(eq(arenaMatches.id, matchId))
        .returning();

      const [latestW] = await tx.select().from(wallets).where(eq(wallets.userId, user.id));
      return { status: 200 as const, matchRow: updated, wallet: latestW };
    });

    if ('error' in result) return res.status(result.status).json({ error: result.error });
    broadcastLobbyUpdate();
    await emitMatchToSubscribers(matchId);
    const [match] = await hydrateMatches([result.matchRow], user.id);
    return res.json({ match, wallet: serializeOwnUser(user, result.wallet).wallet });
  } catch (error) {
    console.error('Cancel match error:', error);
    return res.status(500).json({ error: 'Unable to cancel room.' });
  }
});

router.post('/arena/matches/:id/join', rateLimit('arena_join', 20, 60_000), async (req: AuthRequest, res) => {
  try {
    const user = req.currentUser!;
    const matchId = Number(req.params.id);

    const result = await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT id FROM arena_matches WHERE id = ${matchId} FOR UPDATE`);
      const [match] = await tx.select().from(arenaMatches).where(eq(arenaMatches.id, matchId));
      if (!match || match.mode !== 'PVP') {
        return { error: 'IRL match room not found.', status: 404 as const };
      }
      if (match.status !== 'WAITING') {
        return { error: 'This match already started or closed.', status: 400 as const };
      }
      if (match.creatorId === user.id) {
        return { error: 'You cannot join your own PvP room.', status: 400 as const };
      }

      await tx.execute(sql`SELECT id FROM wallets WHERE user_id = ${user.id} FOR UPDATE`);
      const [w] = await tx.select().from(wallets).where(eq(wallets.userId, user.id));
      const stake = match.stakeAmount;
      if (!w || w.availableBalance < stake) {
        return { error: 'Insufficient available coin balance to match this stake.', status: 400 as const };
      }

      const newAvail = w.availableBalance - stake;
      await tx
        .update(wallets)
        .set({
          availableBalance: newAvail,
          lockedBalance: w.lockedBalance + stake,
          totalSpent: w.totalSpent + stake,
          updatedAt: new Date(),
        })
        .where(eq(wallets.userId, user.id));

      await tx.insert(transactions).values({
        userId: user.id,
        type: 'ARENA_STAKE',
        amount: -stake,
        taxAmount: 0n,
        balanceAfter: newAvail,
        description: `Joined ${match.gameType} IRL PvP match #${match.id}`,
      });

      const state = JSON.parse(match.stateJson);

      if (match.gameType === 'CHESS') {
        const [updated] = await tx
          .update(arenaMatches)
          .set({
            status: 'ACTIVE',
            opponentId: user.id,
            resultSummary: 'Live Chess Duel in progress',
            updatedAt: new Date(),
          })
          .where(eq(arenaMatches.id, matchId))
          .returning();
        const [latestW] = await tx.select().from(wallets).where(eq(wallets.userId, user.id));
        return { status: 200 as const, matchRow: updated, wallet: latestW };
      }

      if (match.gameType === 'BLACKJACK') {
        const deck = createShuffledDeck();
        const p1Cards = [deck.pop()!, deck.pop()!];
        const p2Cards = [deck.pop()!, deck.pop()!];
        const nextState = {
          deck,
          phase: 'P1_TURN',
          p1Cards,
          p2Cards,
          p1Status: 'PLAYING',
          p2Status: 'PLAYING',
        };
        const [updated] = await tx
          .update(arenaMatches)
          .set({
            status: 'ACTIVE',
            opponentId: user.id,
            stateJson: JSON.stringify(nextState),
            resultSummary: 'PvP Blackjack — Player 1 turn',
            updatedAt: new Date(),
          })
          .where(eq(arenaMatches.id, matchId))
          .returning();
        const [latestW] = await tx.select().from(wallets).where(eq(wallets.userId, user.id));
        return { status: 200 as const, matchRow: updated, wallet: latestW };
      }

      // MINES PVP (turn-based survival on shared 5x5 minefield)
      if (match.gameType === 'MINES') {
        const nextState = { ...state, turnUserId: match.creatorId };
        const [updated] = await tx
          .update(arenaMatches)
          .set({
            status: 'ACTIVE',
            opponentId: user.id,
            stateJson: JSON.stringify(nextState),
            resultSummary: `Minefield Duel started (${state.mineCount} bombs) — Creator picks first`,
            updatedAt: new Date(),
          })
          .where(eq(arenaMatches.id, matchId))
          .returning();
        const [latestW] = await tx.select().from(wallets).where(eq(wallets.userId, user.id));
        return { status: 200 as const, matchRow: updated, wallet: latestW };
      }

      // Instant resolution PvP duels: COINFLIP, ROULETTE, DICE, HILO, RPS
      const attached = { ...match, opponentId: user.id };
      if (match.gameType === 'COINFLIP') {
        const flipResult = crypto.randomInt(0, 2) === 0 ? 'HEADS' : 'TAILS';
        const winnerId = flipResult === state.creatorChoice ? match.creatorId : user.id;
        const nextState = { ...state, result: flipResult };
        const settled = await settlePvpInTx(
          tx,
          attached,
          winnerId,
          false,
          nextState,
          `Coin landed ${flipResult}!`,
        );
        const [latestW] = await tx.select().from(wallets).where(eq(wallets.userId, user.id));
        return { status: 200 as const, matchRow: settled, wallet: latestW };
      }

      if (match.gameType === 'DICE') {
        const cD1 = crypto.randomInt(1, 7);
        const cD2 = crypto.randomInt(1, 7);
        const oD1 = crypto.randomInt(1, 7);
        const oD2 = crypto.randomInt(1, 7);
        const cSum = cD1 + cD2;
        const oSum = oD1 + oD2;
        const isDraw = cSum === oSum;
        const winnerId = isDraw ? null : cSum > oSum ? match.creatorId : user.id;
        const nextState = { creatorDice: [cD1, cD2], opponentDice: [oD1, oD2], cSum, oSum };
        const summary = isDraw
          ? `Dice tied ${cSum} vs ${oSum} — Both stakes refunded`
          : `Dice rolled ${cSum} vs ${oSum}!`;
        const settled = await settlePvpInTx(tx, attached, winnerId, isDraw, nextState, summary);
        const [latestW] = await tx.select().from(wallets).where(eq(wallets.userId, user.id));
        return { status: 200 as const, matchRow: settled, wallet: latestW };
      }

      if (match.gameType === 'HILO') {
        const deck = createShuffledDeck();
        const creatorCard = deck.pop()!;
        const opponentCard = deck.pop()!;
        const cVal = cardValueHighLow(creatorCard);
        const oVal = cardValueHighLow(opponentCard);
        const isDraw = cVal === oVal;
        const winnerId = isDraw ? null : cVal > oVal ? match.creatorId : user.id;
        const nextState = { creatorCard, opponentCard, cVal, oVal };
        const summary = isDraw
          ? `Card tie (${creatorCard.rank} vs ${opponentCard.rank}) — Both stakes refunded`
          : `High Card: ${creatorCard.rank} vs ${opponentCard.rank}!`;
        const settled = await settlePvpInTx(tx, attached, winnerId, isDraw, nextState, summary);
        const [latestW] = await tx.select().from(wallets).where(eq(wallets.userId, user.id));
        return { status: 200 as const, matchRow: settled, wallet: latestW };
      }

      if (match.gameType === 'RPS') {
        const rawSide = req.body?.side;
        const opponentChoice: RpsMove =
          rawSide === 'PAPER' || rawSide === 'SCISSORS' ? rawSide : 'ROCK';
        const creatorChoice: RpsMove = state.creatorChoice;
        const outcome = evaluateRps(creatorChoice, opponentChoice);
        const isDraw = outcome === 'DRAW';
        const winnerId = isDraw ? null : outcome === 'A' ? match.creatorId : user.id;
        const nextState = { creatorChoice, opponentChoice };
        const summary = isDraw
          ? `RPS Draw (${creatorChoice} vs ${opponentChoice}) — Stakes refunded`
          : `${creatorChoice} vs ${opponentChoice}!`;
        const settled = await settlePvpInTx(tx, attached, winnerId, isDraw, nextState, summary);
        const [latestW] = await tx.select().from(wallets).where(eq(wallets.userId, user.id));
        return { status: 200 as const, matchRow: settled, wallet: latestW };
      }

      // ROULETTE PVP
      const spinNumber = crypto.randomInt(0, 37);
      const color = getRouletteColor(spinNumber);
      const isDraw = color === 'GREEN';
      const winnerId = isDraw ? null : color === state.creatorBet ? match.creatorId : user.id;
      const nextState = { ...state, spinNumber, color };
      const summary = isDraw
        ? `Wheel landed #0 (GREEN) — Both players refunded`
        : `Wheel landed #${spinNumber} (${color})!`;
      const settled = await settlePvpInTx(tx, attached, winnerId, isDraw, nextState, summary);
      const [latestW] = await tx.select().from(wallets).where(eq(wallets.userId, user.id));
      return { status: 200 as const, matchRow: settled, wallet: latestW };
    });

    if ('error' in result) return res.status(result.status).json({ error: result.error });
    broadcastLobbyUpdate();
    await emitMatchToSubscribers(matchId);
    const [match] = await hydrateMatches([result.matchRow], user.id);
    return res.json({ match, wallet: serializeOwnUser(user, result.wallet).wallet });
  } catch (error) {
    console.error('Join match error:', error);
    return res.status(500).json({ error: 'Unable to join match.' });
  }
});

// ======================== CHESS MOVES, RESIGN & DRAW ========================
router.post('/arena/chess/:id/move', rateLimit('arena_chess_mv', 120, 60_000), async (req: AuthRequest, res) => {
  try {
    const user = req.currentUser!;
    const matchId = Number(req.params.id);
    const { from, to, promotion } = req.body ?? {};
    if (typeof from !== 'string' || typeof to !== 'string') {
      return res.status(400).json({ error: 'Invalid move coordinates.' });
    }

    const result = await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT id FROM arena_matches WHERE id = ${matchId} FOR UPDATE`);
      const [match] = await tx.select().from(arenaMatches).where(eq(arenaMatches.id, matchId));
      if (!match || match.gameType !== 'CHESS') {
        return { error: 'Chess match not found.', status: 404 as const };
      }
      if (match.status !== 'ACTIVE') {
        return { error: 'This Chess match is not active.', status: 400 as const };
      }

      const state = JSON.parse(match.stateJson);
      const chess = new Chess(state.fen);

      if (match.mode === 'BOT') {
        if (match.creatorId !== user.id) return { error: 'Forbidden.', status: 403 as const };
        const playerColor: 'w' | 'b' = state.playerColor === 'b' ? 'b' : 'w';
        if (chess.turn() !== playerColor) {
          return { error: 'Wait for the bot to move.', status: 400 as const };
        }

        let played;
        try {
          played = chess.move({ from, to, promotion: promotion || 'q' });
        } catch {
          return { error: 'Illegal chess move.', status: 400 as const };
        }

        const history: string[] = Array.isArray(state.history) ? [...state.history, played.san] : [played.san];
        let lastMove = { from: played.from, to: played.to, san: played.san };

        // Check if player ended game
        if (!chess.isGameOver()) {
          const botColor = playerColor === 'w' ? 'b' : 'w';
          const botMv = chooseBotMove(chess, botColor);
          if (botMv) {
            const bPlayed = chess.move(botMv);
            history.push(bPlayed.san);
            lastMove = { from: bPlayed.from, to: bPlayed.to, san: bPlayed.san };
          }
        }

        const nextState = {
          ...state,
          fen: chess.fen(),
          history,
          lastMove,
          inCheck: chess.inCheck(),
          turn: chess.turn(),
        };

        if (!chess.isGameOver()) {
          const [updated] = await tx
            .update(arenaMatches)
            .set({ stateJson: JSON.stringify(nextState), updatedAt: new Date() })
            .where(eq(arenaMatches.id, matchId))
            .returning();
          const [latestW] = await tx.select().from(wallets).where(eq(wallets.userId, user.id));
          return { status: 200 as const, matchRow: updated, wallet: latestW };
        }

        // Bot chess finished -> settle
        await tx.execute(sql`SELECT id FROM wallets WHERE user_id = ${user.id} FOR UPDATE`);
        const [w] = await tx.select().from(wallets).where(eq(wallets.userId, user.id));
        const stake = match.stakeAmount;
        let winnerId: number | null = null;
        let isDraw = false;
        let payout = 0n;
        let summary = '';

        if (chess.isCheckmate()) {
          // Whoever's turn it is has been checkmated
          const playerWon = chess.turn() !== playerColor;
          if (playerWon) {
            winnerId = user.id;
            payout = stake * 2n;
            summary = `Checkmate! You beat the Chess Bot and won ${payout.toLocaleString('en-US')} coins (2x)!`;
          } else {
            summary = 'Checkmate! The Chess Bot won this match.';
          }
        } else {
          isDraw = true;
          payout = stake;
          summary = 'Chess draw / stalemate — Stake refunded.';
        }

        const newAvail = w!.availableBalance + payout;
        const newLocked = w!.lockedBalance >= stake ? w!.lockedBalance - stake : 0n;
        await tx
          .update(wallets)
          .set({
            availableBalance: newAvail,
            lockedBalance: newLocked,
            totalEarned: winnerId ? w!.totalEarned + payout : w!.totalEarned,
            updatedAt: new Date(),
          })
          .where(eq(wallets.userId, user.id));

        if (payout > 0n) {
          await tx.insert(transactions).values({
            userId: user.id,
            type: isDraw ? 'ARENA_REFUND' : 'ARENA_WIN',
            amount: payout,
            taxAmount: 0n,
            balanceAfter: newAvail,
            description: summary,
          });
        }

        const [updated] = await tx
          .update(arenaMatches)
          .set({
            status: 'FINISHED',
            winnerId,
            isDraw,
            stateJson: JSON.stringify(nextState),
            resultSummary: summary,
            updatedAt: new Date(),
          })
          .where(eq(arenaMatches.id, matchId))
          .returning();
        const [latestW] = await tx.select().from(wallets).where(eq(wallets.userId, user.id));
        return { status: 200 as const, matchRow: updated, wallet: latestW };
      }

      // IRL PVP Chess
      const isWhite = user.id === match.creatorId;
      const isBlack = user.id === match.opponentId;
      if (!isWhite && !isBlack) return { error: 'Not a participant.', status: 403 as const };
      const expectedTurn = isWhite ? 'w' : 'b';
      if (chess.turn() !== expectedTurn) {
        return { error: 'Not your turn.', status: 400 as const };
      }

      let played;
      try {
        played = chess.move({ from, to, promotion: promotion || 'q' });
      } catch {
        return { error: 'Illegal chess move.', status: 400 as const };
      }

      const history: string[] = Array.isArray(state.history) ? [...state.history, played.san] : [played.san];
      const nextState = {
        fen: chess.fen(),
        history,
        lastMove: { from: played.from, to: played.to, san: played.san },
        inCheck: chess.inCheck(),
        turn: chess.turn(),
        drawOfferBy: null,
      };

      if (!chess.isGameOver()) {
        const [updated] = await tx
          .update(arenaMatches)
          .set({ stateJson: JSON.stringify(nextState), updatedAt: new Date() })
          .where(eq(arenaMatches.id, matchId))
          .returning();
        const [latestW] = await tx.select().from(wallets).where(eq(wallets.userId, user.id));
        return { status: 200 as const, matchRow: updated, wallet: latestW };
      }

      let winnerId: number | null = null;
      let isDraw = false;
      let summary = '';
      if (chess.isCheckmate()) {
        winnerId = chess.turn() === 'w' ? match.opponentId! : match.creatorId;
        summary = `Checkmate (${played.san})!`;
      } else {
        isDraw = true;
        summary = 'Draw / Stalemate — Both stakes refunded';
      }

      const settled = await settlePvpInTx(tx, match, winnerId, isDraw, nextState, summary);
      const [latestW] = await tx.select().from(wallets).where(eq(wallets.userId, user.id));
      return { status: 200 as const, matchRow: settled, wallet: latestW };
    });

    if ('error' in result) return res.status(result.status).json({ error: result.error });
    if (result.matchRow.mode === 'PVP') {
      await emitMatchToSubscribers(matchId);
      if (result.matchRow.status === 'FINISHED') broadcastLobbyUpdate();
    }
    const [match] = await hydrateMatches([result.matchRow], user.id);
    return res.json({ match, wallet: serializeOwnUser(user, result.wallet).wallet });
  } catch (error) {
    console.error('Chess move error:', error);
    return res.status(500).json({ error: 'Unable to make chess move.' });
  }
});

router.post('/arena/chess/:id/resign', async (req: AuthRequest, res) => {
  try {
    const user = req.currentUser!;
    const matchId = Number(req.params.id);

    const result = await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT id FROM arena_matches WHERE id = ${matchId} FOR UPDATE`);
      const [match] = await tx.select().from(arenaMatches).where(eq(arenaMatches.id, matchId));
      if (!match || match.gameType !== 'CHESS' || match.status !== 'ACTIVE') {
        return { error: 'Active chess match not found.', status: 404 as const };
      }
      if (user.id !== match.creatorId && user.id !== match.opponentId) {
        return { error: 'Forbidden.', status: 403 as const };
      }

      const state = JSON.parse(match.stateJson);

      if (match.mode === 'BOT') {
        await tx.execute(sql`SELECT id FROM wallets WHERE user_id = ${user.id} FOR UPDATE`);
        const [w] = await tx.select().from(wallets).where(eq(wallets.userId, user.id));
        const newLocked = w!.lockedBalance >= match.stakeAmount ? w!.lockedBalance - match.stakeAmount : 0n;
        await tx
          .update(wallets)
          .set({ lockedBalance: newLocked, updatedAt: new Date() })
          .where(eq(wallets.userId, user.id));
        const [updated] = await tx
          .update(arenaMatches)
          .set({
            status: 'FINISHED',
            winnerId: null,
            resultSummary: 'You resigned against the Chess Bot.',
            updatedAt: new Date(),
          })
          .where(eq(arenaMatches.id, matchId))
          .returning();
        const [latestW] = await tx.select().from(wallets).where(eq(wallets.userId, user.id));
        return { status: 200 as const, matchRow: updated, wallet: latestW };
      }

      const winnerId = user.id === match.creatorId ? match.opponentId! : match.creatorId;
      const settled = await settlePvpInTx(
        tx,
        match,
        winnerId,
        false,
        state,
        `${user.username} resigned`,
      );
      const [latestW] = await tx.select().from(wallets).where(eq(wallets.userId, user.id));
      return { status: 200 as const, matchRow: settled, wallet: latestW };
    });

    if ('error' in result) return res.status(result.status).json({ error: result.error });
    if (result.matchRow.mode === 'PVP') {
      await emitMatchToSubscribers(matchId);
      broadcastLobbyUpdate();
    }
    const [match] = await hydrateMatches([result.matchRow], user.id);
    return res.json({ match, wallet: serializeOwnUser(user, result.wallet).wallet });
  } catch (error) {
    console.error('Resign chess error:', error);
    return res.status(500).json({ error: 'Unable to resign match.' });
  }
});

router.post('/arena/chess/:id/draw', async (req: AuthRequest, res) => {
  try {
    const user = req.currentUser!;
    const matchId = Number(req.params.id);

    const result = await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT id FROM arena_matches WHERE id = ${matchId} FOR UPDATE`);
      const [match] = await tx.select().from(arenaMatches).where(eq(arenaMatches.id, matchId));
      if (!match || match.gameType !== 'CHESS' || match.mode !== 'PVP' || match.status !== 'ACTIVE') {
        return { error: 'Active PvP chess match not found.', status: 404 as const };
      }
      if (user.id !== match.creatorId && user.id !== match.opponentId) {
        return { error: 'Forbidden.', status: 403 as const };
      }

      const state = JSON.parse(match.stateJson);
      if (state.drawOfferBy && state.drawOfferBy !== user.id) {
        const settled = await settlePvpInTx(
          tx,
          match,
          null,
          true,
          { ...state, drawOfferBy: null },
          'Mutual draw agreed — Stakes refunded',
        );
        const [latestW] = await tx.select().from(wallets).where(eq(wallets.userId, user.id));
        return { status: 200 as const, matchRow: settled, wallet: latestW };
      }

      const [updated] = await tx
        .update(arenaMatches)
        .set({
          stateJson: JSON.stringify({ ...state, drawOfferBy: user.id }),
          updatedAt: new Date(),
        })
        .where(eq(arenaMatches.id, matchId))
        .returning();
      const [latestW] = await tx.select().from(wallets).where(eq(wallets.userId, user.id));
      return { status: 200 as const, matchRow: updated, wallet: latestW };
    });

    if ('error' in result) return res.status(result.status).json({ error: result.error });
    await emitMatchToSubscribers(matchId);
    if (result.matchRow.status === 'FINISHED') broadcastLobbyUpdate();
    const [match] = await hydrateMatches([result.matchRow], user.id);
    return res.json({ match, wallet: serializeOwnUser(user, result.wallet).wallet });
  } catch (error) {
    console.error('Draw chess error:', error);
    return res.status(500).json({ error: 'Unable to process draw offer.' });
  }
});

// ======================== NEW ARENA GAMES (DICE, HILO, RPS, MINES) ========================
// 4. Dice Duel vs Bot (UNDER7 2x, OVER7 2x, LUCKY7 5x)
router.post('/arena/dice/bot', rateLimit('arena_dice', 40, 60_000), async (req: AuthRequest, res) => {
  try {
    const user = req.currentUser!;
    const { stake: rawStake, betType } = req.body ?? {};
    const stake = parsePositiveBigInt(rawStake);
    if (!stake) return res.status(400).json({ error: 'Stake must be a positive coin amount.' });
    if (!['UNDER7', 'OVER7', 'LUCKY7'].includes(betType)) {
      return res.status(400).json({ error: 'Choose UNDER7, OVER7, or LUCKY7.' });
    }

    const result = await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT id FROM wallets WHERE user_id = ${user.id} FOR UPDATE`);
      const [w] = await tx.select().from(wallets).where(eq(wallets.userId, user.id));
      if (!w || w.availableBalance < stake) {
        return { error: 'Insufficient available coin balance.', status: 400 as const };
      }

      const d1 = crypto.randomInt(1, 7);
      const d2 = crypto.randomInt(1, 7);
      const sum = d1 + d2;
      let multiplier = 0n;
      if (betType === 'UNDER7' && sum < 7) multiplier = 2n;
      else if (betType === 'OVER7' && sum > 7) multiplier = 2n;
      else if (betType === 'LUCKY7' && sum === 7) multiplier = 5n;

      const won = multiplier > 0n;
      const payout = won ? stake * multiplier : 0n;
      const newAvail = w.availableBalance - stake + payout;

      await tx
        .update(wallets)
        .set({
          availableBalance: newAvail,
          totalSpent: w.totalSpent + stake,
          totalEarned: won ? w.totalEarned + payout : w.totalEarned,
          updatedAt: new Date(),
        })
        .where(eq(wallets.userId, user.id));

      await tx.insert(transactions).values({
        userId: user.id,
        type: 'ARENA_STAKE',
        amount: -stake,
        taxAmount: 0n,
        balanceAfter: w.availableBalance - stake,
        description: `Dice Duel vs Bot (${betType})`,
      });

      if (won) {
        await tx.insert(transactions).values({
          userId: user.id,
          type: 'ARENA_WIN',
          amount: payout,
          taxAmount: 0n,
          balanceAfter: newAvail,
          description: `Dice Duel ${multiplier}x win (rolled ${sum})`,
        });
      }

      const [created] = await tx
        .insert(arenaMatches)
        .values({
          gameType: 'DICE',
          mode: 'BOT',
          status: 'FINISHED',
          stakeAmount: stake,
          creatorId: user.id,
          winnerId: won ? user.id : null,
          isDraw: false,
          stateJson: JSON.stringify({ betType, dice: [d1, d2], sum, won, multiplier: multiplier.toString() }),
          resultSummary: won
            ? `Rolled ${d1} + ${d2} = ${sum} — Won ${payout.toLocaleString('en-US')} coins (${multiplier}x)!`
            : `Rolled ${d1} + ${d2} = ${sum} — Bot won`,
        })
        .returning();

      const [latestW] = await tx.select().from(wallets).where(eq(wallets.userId, user.id));
      return { status: 200 as const, matchRow: created, wallet: latestW };
    });

    if ('error' in result) return res.status(result.status).json({ error: result.error });
    const [match] = await hydrateMatches([result.matchRow], user.id);
    return res.json({ match, wallet: serializeOwnUser(user, result.wallet).wallet });
  } catch (error) {
    console.error('Bot dice error:', error);
    return res.status(500).json({ error: 'Unable to roll dice.' });
  }
});

// 5. Hi-Lo Card vs Bot (LOW 2-7 = 2x, HIGH 9-A = 2x, 8 = Push/Refund)
router.post('/arena/hilo/bot', rateLimit('arena_hilo', 40, 60_000), async (req: AuthRequest, res) => {
  try {
    const user = req.currentUser!;
    const { stake: rawStake, guess } = req.body ?? {};
    const stake = parsePositiveBigInt(rawStake);
    if (!stake) return res.status(400).json({ error: 'Stake must be a positive coin amount.' });
    if (guess !== 'LOW' && guess !== 'HIGH') {
      return res.status(400).json({ error: 'Choose LOW (2–7) or HIGH (9–A).' });
    }

    const result = await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT id FROM wallets WHERE user_id = ${user.id} FOR UPDATE`);
      const [w] = await tx.select().from(wallets).where(eq(wallets.userId, user.id));
      if (!w || w.availableBalance < stake) {
        return { error: 'Insufficient available coin balance.', status: 400 as const };
      }

      const deck = createShuffledDeck();
      const card = deck.pop()!;
      const value = cardValueHighLow(card);
      const isDraw = value === 8;
      const won = !isDraw && ((guess === 'LOW' && value < 8) || (guess === 'HIGH' && value > 8));
      const payout = isDraw ? stake : won ? stake * 2n : 0n;
      const newAvail = w.availableBalance - stake + payout;

      await tx
        .update(wallets)
        .set({
          availableBalance: newAvail,
          totalSpent: w.totalSpent + stake,
          totalEarned: won ? w.totalEarned + payout : w.totalEarned,
          updatedAt: new Date(),
        })
        .where(eq(wallets.userId, user.id));

      await tx.insert(transactions).values({
        userId: user.id,
        type: 'ARENA_STAKE',
        amount: -stake,
        taxAmount: 0n,
        balanceAfter: w.availableBalance - stake,
        description: `Hi-Lo Card (${guess})`,
      });

      if (payout > 0n) {
        await tx.insert(transactions).values({
          userId: user.id,
          type: isDraw ? 'ARENA_REFUND' : 'ARENA_WIN',
          amount: payout,
          taxAmount: 0n,
          balanceAfter: newAvail,
          description: isDraw
            ? `Hi-Lo drew 8 — Stake refunded`
            : `Hi-Lo 2x win (drew ${card.rank})`,
        });
      }

      const [created] = await tx
        .insert(arenaMatches)
        .values({
          gameType: 'HILO',
          mode: 'BOT',
          status: 'FINISHED',
          stakeAmount: stake,
          creatorId: user.id,
          winnerId: won ? user.id : null,
          isDraw,
          stateJson: JSON.stringify({ guess, card, value, won }),
          resultSummary: isDraw
            ? `Drew ${card.rank} (8) — Push! Stake refunded`
            : won
              ? `Drew ${card.rank} — Won ${payout.toLocaleString('en-US')} coins (2x)!`
              : `Drew ${card.rank} — House won`,
        })
        .returning();

      const [latestW] = await tx.select().from(wallets).where(eq(wallets.userId, user.id));
      return { status: 200 as const, matchRow: created, wallet: latestW };
    });

    if ('error' in result) return res.status(result.status).json({ error: result.error });
    const [match] = await hydrateMatches([result.matchRow], user.id);
    return res.json({ match, wallet: serializeOwnUser(user, result.wallet).wallet });
  } catch (error) {
    console.error('Bot hilo error:', error);
    return res.status(500).json({ error: 'Unable to draw Hi-Lo card.' });
  }
});

// 6. Rock Paper Scissors vs Bot (Win 2x, Draw 1x refund)
router.post('/arena/rps/bot', rateLimit('arena_rps', 40, 60_000), async (req: AuthRequest, res) => {
  try {
    const user = req.currentUser!;
    const { stake: rawStake, choice } = req.body ?? {};
    const stake = parsePositiveBigInt(rawStake);
    if (!stake) return res.status(400).json({ error: 'Stake must be a positive coin amount.' });
    if (!['ROCK', 'PAPER', 'SCISSORS'].includes(choice)) {
      return res.status(400).json({ error: 'Choose ROCK, PAPER, or SCISSORS.' });
    }

    const result = await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT id FROM wallets WHERE user_id = ${user.id} FOR UPDATE`);
      const [w] = await tx.select().from(wallets).where(eq(wallets.userId, user.id));
      if (!w || w.availableBalance < stake) {
        return { error: 'Insufficient available coin balance.', status: 400 as const };
      }

      const moves: RpsMove[] = ['ROCK', 'PAPER', 'SCISSORS'];
      const botChoice = moves[crypto.randomInt(0, 3)];
      const outcome = evaluateRps(choice as RpsMove, botChoice);
      const isDraw = outcome === 'DRAW';
      const won = outcome === 'A';
      const payout = isDraw ? stake : won ? stake * 2n : 0n;
      const newAvail = w.availableBalance - stake + payout;

      await tx
        .update(wallets)
        .set({
          availableBalance: newAvail,
          totalSpent: w.totalSpent + stake,
          totalEarned: won ? w.totalEarned + payout : w.totalEarned,
          updatedAt: new Date(),
        })
        .where(eq(wallets.userId, user.id));

      await tx.insert(transactions).values({
        userId: user.id,
        type: 'ARENA_STAKE',
        amount: -stake,
        taxAmount: 0n,
        balanceAfter: w.availableBalance - stake,
        description: `Rock Paper Scissors vs Bot (${choice})`,
      });

      if (payout > 0n) {
        await tx.insert(transactions).values({
          userId: user.id,
          type: isDraw ? 'ARENA_REFUND' : 'ARENA_WIN',
          amount: payout,
          taxAmount: 0n,
          balanceAfter: newAvail,
          description: isDraw
            ? `RPS tie (${choice} vs ${botChoice})`
            : `RPS 2x win (${choice} beats ${botChoice})`,
        });
      }

      const [created] = await tx
        .insert(arenaMatches)
        .values({
          gameType: 'RPS',
          mode: 'BOT',
          status: 'FINISHED',
          stakeAmount: stake,
          creatorId: user.id,
          winnerId: won ? user.id : null,
          isDraw,
          stateJson: JSON.stringify({ choice, botChoice, won }),
          resultSummary: isDraw
            ? `Tie (${choice} vs ${botChoice}) — Stake refunded`
            : won
              ? `${choice} beats ${botChoice} — Won ${payout.toLocaleString('en-US')} coins (2x)!`
              : `Bot threw ${botChoice} and beat ${choice}`,
        })
        .returning();

      const [latestW] = await tx.select().from(wallets).where(eq(wallets.userId, user.id));
      return { status: 200 as const, matchRow: created, wallet: latestW };
    });

    if ('error' in result) return res.status(result.status).json({ error: result.error });
    const [match] = await hydrateMatches([result.matchRow], user.id);
    return res.json({ match, wallet: serializeOwnUser(user, result.wallet).wallet });
  } catch (error) {
    console.error('Bot RPS error:', error);
    return res.status(500).json({ error: 'Unable to play Rock Paper Scissors.' });
  }
});

// 7. Mines (5x5 Bomb Grid — Bot Cashout Ladder + IRL PvP Turn-Based Duel)
router.post('/arena/mines/bot/start', rateLimit('arena_mines', 30, 60_000), async (req: AuthRequest, res) => {
  try {
    const user = req.currentUser!;
    const { stake: rawStake, mineCount: rawMines } = req.body ?? {};
    const stake = parsePositiveBigInt(rawStake);
    if (!stake) return res.status(400).json({ error: 'Stake must be a positive coin amount.' });
    const mineCount = [3, 5, 10].includes(Number(rawMines)) ? Number(rawMines) : 3;

    const result = await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT id FROM wallets WHERE user_id = ${user.id} FOR UPDATE`);
      const [w] = await tx.select().from(wallets).where(eq(wallets.userId, user.id));
      if (!w || w.availableBalance < stake) {
        return { error: 'Insufficient available coin balance.', status: 400 as const };
      }

      const newAvail = w.availableBalance - stake;
      await tx
        .update(wallets)
        .set({
          availableBalance: newAvail,
          lockedBalance: w.lockedBalance + stake,
          totalSpent: w.totalSpent + stake,
          updatedAt: new Date(),
        })
        .where(eq(wallets.userId, user.id));

      await tx.insert(transactions).values({
        userId: user.id,
        type: 'ARENA_STAKE',
        amount: -stake,
        taxAmount: 0n,
        balanceAfter: newAvail,
        description: `Mines (${mineCount} bombs) stake`,
      });

      const [created] = await tx
        .insert(arenaMatches)
        .values({
          gameType: 'MINES',
          mode: 'BOT',
          status: 'ACTIVE',
          stakeAmount: stake,
          creatorId: user.id,
          stateJson: JSON.stringify({
            mineCount,
            mines: generateMinesPositions(mineCount),
            revealed: [],
            explodedTile: null,
            multiplierBps: 10000,
          }),
          resultSummary: `Mines (${mineCount} bombs) active — pick a tile`,
        })
        .returning();

      const [latestW] = await tx.select().from(wallets).where(eq(wallets.userId, user.id));
      return { status: 200 as const, matchRow: created, wallet: latestW };
    });

    if ('error' in result) return res.status(result.status).json({ error: result.error });
    const [match] = await hydrateMatches([result.matchRow], user.id);
    return res.json({ match, wallet: serializeOwnUser(user, result.wallet).wallet });
  } catch (error) {
    console.error('Start mines error:', error);
    return res.status(500).json({ error: 'Unable to start Mines game.' });
  }
});

router.post('/arena/mines/:id/pick', rateLimit('arena_mines_pick', 120, 60_000), async (req: AuthRequest, res) => {
  try {
    const user = req.currentUser!;
    const matchId = Number(req.params.id);
    const tileIndex = Number(req.body?.tileIndex);
    if (!Number.isInteger(tileIndex) || tileIndex < 0 || tileIndex > 24) {
      return res.status(400).json({ error: 'Choose a valid tile (0–24).' });
    }

    const result = await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT id FROM arena_matches WHERE id = ${matchId} FOR UPDATE`);
      const [match] = await tx.select().from(arenaMatches).where(eq(arenaMatches.id, matchId));
      if (!match || match.gameType !== 'MINES' || match.status !== 'ACTIVE') {
        return { error: 'Active Mines game not found.', status: 404 as const };
      }

      const state = JSON.parse(match.stateJson);
      const mines: number[] = Array.isArray(state.mines) ? state.mines : [];
      const revealed: number[] = Array.isArray(state.revealed) ? [...state.revealed] : [];
      const mineCount = Number(state.mineCount || mines.length || 3);

      if (revealed.includes(tileIndex)) {
        return { error: 'Tile already revealed.', status: 400 as const };
      }

      if (match.mode === 'BOT') {
        if (match.creatorId !== user.id) return { error: 'Forbidden.', status: 403 as const };
        const isBomb = mines.includes(tileIndex);

        if (isBomb) {
          await tx.execute(sql`SELECT id FROM wallets WHERE user_id = ${user.id} FOR UPDATE`);
          const [w] = await tx.select().from(wallets).where(eq(wallets.userId, user.id));
          const newLocked = w!.lockedBalance >= match.stakeAmount ? w!.lockedBalance - match.stakeAmount : 0n;
          await tx
            .update(wallets)
            .set({ lockedBalance: newLocked, updatedAt: new Date() })
            .where(eq(wallets.userId, user.id));

          const [updated] = await tx
            .update(arenaMatches)
            .set({
              status: 'FINISHED',
              winnerId: null,
              stateJson: JSON.stringify({ ...state, explodedTile: tileIndex }),
              resultSummary: `Hit a bomb on tile #${tileIndex + 1} after ${revealed.length} gems!`,
              updatedAt: new Date(),
            })
            .where(eq(arenaMatches.id, matchId))
            .returning();
          const [latestW] = await tx.select().from(wallets).where(eq(wallets.userId, user.id));
          return { status: 200 as const, matchRow: updated, wallet: latestW };
        }

        revealed.push(tileIndex);
        const multiplierBps = calculateMinesMultiplierBps(revealed.length, mineCount);
        const clearedAllSafe = revealed.length >= 25 - mineCount;

        if (!clearedAllSafe) {
          const [updated] = await tx
            .update(arenaMatches)
            .set({
              stateJson: JSON.stringify({ ...state, revealed, multiplierBps }),
              resultSummary: `${revealed.length} safe gems (${(multiplierBps / 10000).toFixed(2)}x)`,
              updatedAt: new Date(),
            })
            .where(eq(arenaMatches.id, matchId))
            .returning();
          const [latestW] = await tx.select().from(wallets).where(eq(wallets.userId, user.id));
          return { status: 200 as const, matchRow: updated, wallet: latestW };
        }

        // Cleared every safe tile -> auto-cashout!
        await tx.execute(sql`SELECT id FROM wallets WHERE user_id = ${user.id} FOR UPDATE`);
        const [w] = await tx.select().from(wallets).where(eq(wallets.userId, user.id));
        const payout = (match.stakeAmount * BigInt(multiplierBps)) / 10000n;
        const newAvail = w!.availableBalance + payout;
        const newLocked = w!.lockedBalance >= match.stakeAmount ? w!.lockedBalance - match.stakeAmount : 0n;

        await tx
          .update(wallets)
          .set({
            availableBalance: newAvail,
            lockedBalance: newLocked,
            totalEarned: w!.totalEarned + payout,
            updatedAt: new Date(),
          })
          .where(eq(wallets.userId, user.id));

        await tx.insert(transactions).values({
          userId: user.id,
          type: 'ARENA_WIN',
          amount: payout,
          taxAmount: 0n,
          balanceAfter: newAvail,
          description: `Mines full clear ${(multiplierBps / 10000).toFixed(2)}x`,
        });

        const [updated] = await tx
          .update(arenaMatches)
          .set({
            status: 'FINISHED',
            winnerId: user.id,
            stateJson: JSON.stringify({ ...state, revealed, multiplierBps }),
            resultSummary: `Cleared all ${revealed.length} gems! Won ${payout.toLocaleString('en-US')} coins (${(multiplierBps / 10000).toFixed(2)}x)!`,
            updatedAt: new Date(),
          })
          .where(eq(arenaMatches.id, matchId))
          .returning();
        const [latestW] = await tx.select().from(wallets).where(eq(wallets.userId, user.id));
        return { status: 200 as const, matchRow: updated, wallet: latestW };
      }

      // IRL PVP MINES (turn-based survival)
      if (user.id !== match.creatorId && user.id !== match.opponentId) {
        return { error: 'Not a participant.', status: 403 as const };
      }
      if (state.turnUserId !== user.id) {
        return { error: 'Wait for your opponent to pick a tile.', status: 400 as const };
      }

      const isBomb = mines.includes(tileIndex);
      if (isBomb) {
        const winnerId = user.id === match.creatorId ? match.opponentId! : match.creatorId;
        const settled = await settlePvpInTx(
          tx,
          match,
          winnerId,
          false,
          { ...state, explodedTile: tileIndex },
          `${user.username} triggered a bomb on tile #${tileIndex + 1}!`,
        );
        const [latestW] = await tx.select().from(wallets).where(eq(wallets.userId, user.id));
        return { status: 200 as const, matchRow: settled, wallet: latestW };
      }

      revealed.push(tileIndex);
      const nextTurn = user.id === match.creatorId ? match.opponentId! : match.creatorId;
      if (revealed.length >= 25 - mineCount) {
        const settled = await settlePvpInTx(
          tx,
          match,
          null,
          true,
          { ...state, revealed },
          'All safe tiles cleared — Stakes refunded',
        );
        const [latestW] = await tx.select().from(wallets).where(eq(wallets.userId, user.id));
        return { status: 200 as const, matchRow: settled, wallet: latestW };
      }

      const [updated] = await tx
        .update(arenaMatches)
        .set({
          stateJson: JSON.stringify({ ...state, revealed, turnUserId: nextTurn }),
          resultSummary: `${revealed.length} safe tiles cleared — next player's turn`,
          updatedAt: new Date(),
        })
        .where(eq(arenaMatches.id, matchId))
        .returning();
      const [latestW] = await tx.select().from(wallets).where(eq(wallets.userId, user.id));
      return { status: 200 as const, matchRow: updated, wallet: latestW };
    });

    if ('error' in result) return res.status(result.status).json({ error: result.error });
    if (result.matchRow.mode === 'PVP') {
      await emitMatchToSubscribers(matchId);
      if (result.matchRow.status === 'FINISHED') broadcastLobbyUpdate();
    }
    const [match] = await hydrateMatches([result.matchRow], user.id);
    return res.json({ match, wallet: serializeOwnUser(user, result.wallet).wallet });
  } catch (error) {
    console.error('Mines pick error:', error);
    return res.status(500).json({ error: 'Unable to reveal tile.' });
  }
});

router.post('/arena/mines/:id/cashout', async (req: AuthRequest, res) => {
  try {
    const user = req.currentUser!;
    const matchId = Number(req.params.id);

    const result = await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT id FROM arena_matches WHERE id = ${matchId} FOR UPDATE`);
      const [match] = await tx.select().from(arenaMatches).where(eq(arenaMatches.id, matchId));
      if (!match || match.gameType !== 'MINES' || match.mode !== 'BOT' || match.status !== 'ACTIVE') {
        return { error: 'Active solo Mines game not found.', status: 404 as const };
      }
      if (match.creatorId !== user.id) return { error: 'Forbidden.', status: 403 as const };

      const state = JSON.parse(match.stateJson);
      const revealed: number[] = Array.isArray(state.revealed) ? state.revealed : [];
      if (revealed.length < 1) {
        return { error: 'Reveal at least 1 safe gem before cashing out.', status: 400 as const };
      }

      const multiplierBps = Number(state.multiplierBps || 10000);
      const payout = (match.stakeAmount * BigInt(multiplierBps)) / 10000n;

      await tx.execute(sql`SELECT id FROM wallets WHERE user_id = ${user.id} FOR UPDATE`);
      const [w] = await tx.select().from(wallets).where(eq(wallets.userId, user.id));
      const newAvail = w!.availableBalance + payout;
      const newLocked = w!.lockedBalance >= match.stakeAmount ? w!.lockedBalance - match.stakeAmount : 0n;

      await tx
        .update(wallets)
        .set({
          availableBalance: newAvail,
          lockedBalance: newLocked,
          totalEarned: w!.totalEarned + payout,
          updatedAt: new Date(),
        })
        .where(eq(wallets.userId, user.id));

      const summary = `Cashed out ${revealed.length} gems at ${(multiplierBps / 10000).toFixed(2)}x — Won ${payout.toLocaleString('en-US')} coins!`;
      await tx.insert(transactions).values({
        userId: user.id,
        type: 'ARENA_WIN',
        amount: payout,
        taxAmount: 0n,
        balanceAfter: newAvail,
        description: summary,
      });

      const [updated] = await tx
        .update(arenaMatches)
        .set({
          status: 'FINISHED',
          winnerId: user.id,
          resultSummary: summary,
          updatedAt: new Date(),
        })
        .where(eq(arenaMatches.id, matchId))
        .returning();

      const [latestW] = await tx.select().from(wallets).where(eq(wallets.userId, user.id));
      return { status: 200 as const, matchRow: updated, wallet: latestW };
    });

    if ('error' in result) return res.status(result.status).json({ error: result.error });
    const [match] = await hydrateMatches([result.matchRow], user.id);
    return res.json({ match, wallet: serializeOwnUser(user, result.wallet).wallet });
  } catch (error) {
    console.error('Mines cashout error:', error);
    return res.status(500).json({ error: 'Unable to cash out Mines game.' });
  }
});

export default router;
