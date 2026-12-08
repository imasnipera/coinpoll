import { and, eq, lte, sql } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { notifications, pollOptions, polls, transactions, votes, wallets } from '../db/schema.ts';

export async function settlePollIfNeeded(pollId: number): Promise<boolean> {
  return db.transaction(async (tx) => {
    const lockedPollRes = await tx.execute(
      sql`SELECT id, status, question, closes_at FROM polls WHERE id = ${pollId} FOR UPDATE`,
    );
    const lockedPoll = lockedPollRes.rows[0] as
      | { id: number; status: string; question: string; closes_at: Date }
      | undefined;

    if (!lockedPoll || lockedPoll.status !== 'OPEN') {
      return false;
    }

    const options = await tx
      .select()
      .from(pollOptions)
      .where(eq(pollOptions.pollId, pollId));

    const pollVotes = await tx.select().from(votes).where(eq(votes.pollId, pollId));

    // Determine winning option by highest total staked coins
    let maxStaked = -1n;
    let topOptions: typeof options = [];
    for (const opt of options) {
      if (opt.totalStaked > maxStaked) {
        maxStaked = opt.totalStaked;
        topOptions = [opt];
      } else if (opt.totalStaked === maxStaked) {
        topOptions.push(opt);
      }
    }

    const hasClearWinner = topOptions.length === 1 && maxStaked > 0n;
    const winningOption = hasClearWinner ? topOptions[0] : null;
    const totalWinningStake = winningOption ? winningOption.totalStaked : 0n;

    let totalPollPool = 0n;
    for (const opt of options) {
      totalPollPool += opt.totalStaked;
    }
    const losingPool = winningOption ? totalPollPool - totalWinningStake : 0n;

    // Refund everyone if no winner, tie at top, or zero losing pool
    const shouldRefundAll = !winningOption || totalWinningStake <= 0n || losingPool <= 0n;

    if (shouldRefundAll) {
      for (const vote of pollVotes) {
        await tx.execute(sql`SELECT id FROM wallets WHERE user_id = ${vote.userId} FOR UPDATE`);
        const [wallet] = await tx
          .select()
          .from(wallets)
          .where(eq(wallets.userId, vote.userId));

        if (wallet) {
          const newAvailable = wallet.availableBalance + vote.stakeAmount;
          const newLocked =
            wallet.lockedBalance >= vote.stakeAmount
              ? wallet.lockedBalance - vote.stakeAmount
              : 0n;

          await tx
            .update(wallets)
            .set({
              availableBalance: newAvailable,
              lockedBalance: newLocked,
              updatedAt: new Date(),
            })
            .where(eq(wallets.userId, vote.userId));

          await tx.insert(transactions).values({
            userId: vote.userId,
            pollId,
            type: 'POLL_REFUND',
            amount: vote.stakeAmount,
            taxAmount: 0n,
            balanceAfter: newAvailable,
            description: `Stake refunded for poll: ${lockedPoll.question}`,
          });

          await tx.insert(notifications).values({
            userId: vote.userId,
            type: 'POLL_CLOSED',
            title: 'Poll closed — stake refunded',
            body: `Your ${vote.stakeAmount.toLocaleString('en-US')} coin stake on "${lockedPoll.question}" has been refunded.`,
            linkPollId: pollId,
          });
        }

        await tx
          .update(votes)
          .set({ payoutAmount: vote.stakeAmount, outcome: 'REFUNDED' })
          .where(eq(votes.id, vote.id));
      }

      await tx
        .update(polls)
        .set({
          status: 'CLOSED',
          winningOptionId: winningOption ? winningOption.id : null,
          closedAt: new Date(),
        })
        .where(eq(polls.id, pollId));

      return true;
    }

    // Distribute losing pool proportionally among winning votes using exact BigInt largest-remainder math
    const winningVotes = pollVotes
      .filter((v) => v.optionId === winningOption.id)
      .sort((a, b) => {
        if (b.stakeAmount > a.stakeAmount) return 1;
        if (b.stakeAmount < a.stakeAmount) return -1;
        return a.id - b.id;
      });

    const bonuses = new Map<number, bigint>();
    let distributedBonus = 0n;

    for (const wv of winningVotes) {
      const share = (wv.stakeAmount * losingPool) / totalWinningStake;
      bonuses.set(wv.id, share);
      distributedBonus += share;
    }

    let remainder = losingPool - distributedBonus;
    let idx = 0;
    while (remainder > 0n && winningVotes.length > 0) {
      const target = winningVotes[idx % winningVotes.length];
      bonuses.set(target.id, (bonuses.get(target.id) ?? 0n) + 1n);
      remainder -= 1n;
      idx++;
    }

    for (const vote of pollVotes) {
      await tx.execute(sql`SELECT id FROM wallets WHERE user_id = ${vote.userId} FOR UPDATE`);
      const [wallet] = await tx
        .select()
        .from(wallets)
        .where(eq(wallets.userId, vote.userId));

      if (vote.optionId === winningOption.id) {
        const bonus = bonuses.get(vote.id) ?? 0n;
        const payout = vote.stakeAmount + bonus;

        if (wallet) {
          const newAvailable = wallet.availableBalance + payout;
          const newLocked =
            wallet.lockedBalance >= vote.stakeAmount
              ? wallet.lockedBalance - vote.stakeAmount
              : 0n;

          await tx
            .update(wallets)
            .set({
              availableBalance: newAvailable,
              lockedBalance: newLocked,
              totalEarned: wallet.totalEarned + bonus,
              updatedAt: new Date(),
            })
            .where(eq(wallets.userId, vote.userId));

          await tx.insert(transactions).values({
            userId: vote.userId,
            pollId,
            type: 'POLL_WINNINGS',
            amount: payout,
            taxAmount: 0n,
            balanceAfter: newAvailable,
            description: `Won ${payout.toLocaleString('en-US')} coins (+${bonus.toLocaleString('en-US')} reward) on "${lockedPoll.question}"`,
          });

          await tx.insert(notifications).values({
            userId: vote.userId,
            type: 'POLL_WIN',
            title: 'You won coins on a poll!',
            body: `You received ${payout.toLocaleString('en-US')} coins (+${bonus.toLocaleString('en-US')} reward) from "${lockedPoll.question}".`,
            linkPollId: pollId,
          });
        }

        await tx
          .update(votes)
          .set({ payoutAmount: payout, outcome: 'WON' })
          .where(eq(votes.id, vote.id));
      } else {
        if (wallet) {
          const newLocked =
            wallet.lockedBalance >= vote.stakeAmount
              ? wallet.lockedBalance - vote.stakeAmount
              : 0n;

          await tx
            .update(wallets)
            .set({
              lockedBalance: newLocked,
              updatedAt: new Date(),
            })
            .where(eq(wallets.userId, vote.userId));

          await tx.insert(notifications).values({
            userId: vote.userId,
            type: 'POLL_CLOSED',
            title: 'Poll closed',
            body: `"${lockedPoll.question}" has closed. Winning answer: ${winningOption.label}.`,
            linkPollId: pollId,
          });
        }

        await tx
          .update(votes)
          .set({ payoutAmount: 0n, outcome: 'LOST' })
          .where(eq(votes.id, vote.id));
      }
    }

    await tx
      .update(polls)
      .set({
        status: 'CLOSED',
        winningOptionId: winningOption.id,
        closedAt: new Date(),
      })
      .where(eq(polls.id, pollId));

    return true;
  });
}

export async function settleExpiredPolls(): Promise<void> {
  const now = new Date();
  const expired = await db
    .select({ id: polls.id })
    .from(polls)
    .where(and(eq(polls.status, 'OPEN'), lte(polls.closesAt, now)));

  for (const row of expired) {
    await settlePollIfNeeded(row.id);
  }
}
