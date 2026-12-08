import { Router } from 'express';
import { and, desc, eq, inArray, ne, sql } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  commentLikes,
  comments,
  notifications,
  pollOptions,
  polls,
  reports,
  savedPolls,
  transactions,
  userBlocks,
  userFollows,
  users,
  votes,
  wallets,
} from '../../db/schema.ts';
import { filterContent, parsePositiveBigInt, validateSafeUrl } from '../crypto.ts';
import { type AuthRequest, rateLimit, requireAuth, requireVerified } from '../middleware.ts';
import { serializePublicUser } from '../serializers.ts';
import { settleExpiredPolls, settlePollIfNeeded } from '../settlement.ts';

const router = Router();

const VALID_CATEGORIES = [
  'Food',
  'Gaming',
  'Technology',
  'Sports',
  'Entertainment',
  'Lifestyle',
  'Music',
  'General',
];

async function hydratePolls(pollRows: Array<typeof polls.$inferSelect>, currentUserId?: number) {
  if (pollRows.length === 0) return [];

  const pollIds = pollRows.map((p) => p.id);
  const creatorIds = Array.from(new Set(pollRows.map((p) => p.creatorId)));

  const [creatorsList, optionsList, commentCounts, userVotesList, savedList] = await Promise.all([
    db.select().from(users).where(inArray(users.id, creatorIds)),
    db
      .select()
      .from(pollOptions)
      .where(inArray(pollOptions.pollId, pollIds))
      .orderBy(pollOptions.sortOrder, pollOptions.id),
    db
      .select({
        pollId: comments.pollId,
        count: sql<number>`COUNT(*)::int`,
      })
      .from(comments)
      .where(and(inArray(comments.pollId, pollIds), eq(comments.isDeleted, false)))
      .groupBy(comments.pollId),
    currentUserId
      ? db
          .select()
          .from(votes)
          .where(and(inArray(votes.pollId, pollIds), eq(votes.userId, currentUserId)))
      : Promise.resolve([]),
    currentUserId
      ? db
          .select()
          .from(savedPolls)
          .where(and(inArray(savedPolls.pollId, pollIds), eq(savedPolls.userId, currentUserId)))
      : Promise.resolve([]),
  ]);

  const creatorMap = new Map(creatorsList.map((c) => [c.id, serializePublicUser(c)]));
  const optionsByPoll = new Map<number, typeof optionsList>();
  for (const opt of optionsList) {
    const arr = optionsByPoll.get(opt.pollId) ?? [];
    arr.push(opt);
    optionsByPoll.set(opt.pollId, arr);
  }
  const commentMap = new Map(commentCounts.map((c) => [c.pollId, c.count]));
  const voteMap = new Map(userVotesList.map((v) => [v.pollId, v]));
  const savedSet = new Set(savedList.map((s) => s.pollId));

  return pollRows.map((p) => {
    const opts = optionsByPoll.get(p.id) ?? [];
    const totalPool = opts.reduce((acc, o) => acc + o.totalStaked, 0n);
    const totalVotes = opts.reduce((acc, o) => acc + o.voteCount, 0);
    const userVote = voteMap.get(p.id);

    return {
      id: p.id,
      question: p.question,
      description: p.description,
      category: p.category,
      imageUrl: p.imageUrl,
      status: p.status,
      winningOptionId: p.winningOptionId,
      totalPool: totalPool.toString(),
      totalVotes,
      closesAt: p.closesAt.toISOString(),
      closedAt: p.closedAt ? p.closedAt.toISOString() : null,
      createdAt: p.createdAt.toISOString(),
      creator: creatorMap.get(p.creatorId) ?? null,
      commentCount: commentMap.get(p.id) ?? 0,
      isSaved: savedSet.has(p.id),
      userVote: userVote
        ? {
            optionId: userVote.optionId,
            stakeAmount: userVote.stakeAmount.toString(),
            payoutAmount: userVote.payoutAmount ? userVote.payoutAmount.toString() : null,
            outcome: userVote.outcome,
          }
        : null,
      options: opts.map((o) => {
        const pctByCoins =
          totalPool > 0n ? Number((o.totalStaked * 1000n) / totalPool) / 10 : 0;
        const pctByVotes = totalVotes > 0 ? Math.round((o.voteCount / totalVotes) * 1000) / 10 : 0;
        return {
          id: o.id,
          label: o.label,
          totalStaked: o.totalStaked.toString(),
          voteCount: o.voteCount,
          percentage: totalPool > 0n ? pctByCoins : pctByVotes,
        };
      }),
    };
  });
}

// List polls with filtering, search, and section sorting
router.get('/polls', async (req: AuthRequest, res) => {
  try {
    await settleExpiredPolls();

    const tab = typeof req.query.tab === 'string' ? req.query.tab : 'all';
    const category = typeof req.query.category === 'string' ? req.query.category : '';
    const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';
    const statusFilter = typeof req.query.status === 'string' ? req.query.status : 'ALL';

    let blockedIds: number[] = [];
    if (req.currentUser) {
      const blocks = await db
        .select({ blockedId: userBlocks.blockedId })
        .from(userBlocks)
        .where(eq(userBlocks.blockerId, req.currentUser.id));
      blockedIds = blocks.map((b) => b.blockedId);
    }

    let rows = await db
      .select()
      .from(polls)
      .where(ne(polls.status, 'REMOVED'))
      .orderBy(desc(polls.createdAt))
      .limit(500);

    if (blockedIds.length > 0) {
      const blockedSet = new Set(blockedIds);
      rows = rows.filter((p) => !blockedSet.has(p.creatorId));
    }

    if (category && category !== 'All') {
      rows = rows.filter((p) => p.category.toLowerCase() === category.toLowerCase());
    }

    if (statusFilter === 'OPEN' || statusFilter === 'CLOSED') {
      rows = rows.filter((p) => p.status === statusFilter);
    }

    if (search) {
      rows = rows.filter(
        (p) =>
          p.question.toLowerCase().includes(search) ||
          p.description.toLowerCase().includes(search) ||
          p.category.toLowerCase().includes(search),
      );
    }

    if (tab === 'mine' && req.currentUser) {
      rows = rows.filter((p) => p.creatorId === req.currentUser!.id);
    } else if (tab === 'following') {
      if (req.currentUser) {
        const followRows = await db
          .select({ followingId: userFollows.followingId })
          .from(userFollows)
          .where(eq(userFollows.followerId, req.currentUser.id));
        const followedSet = new Set(followRows.map((f) => f.followingId));
        rows = rows.filter((p) => followedSet.has(p.creatorId));
      } else {
        rows = [];
      }
    } else if (tab === 'saved' && req.currentUser) {
      const savedRows = await db
        .select({ pollId: savedPolls.pollId })
        .from(savedPolls)
        .where(eq(savedPolls.userId, req.currentUser.id));
      const savedSet = new Set(savedRows.map((s) => s.pollId));
      rows = rows.filter((p) => savedSet.has(p.id));
    } else if (tab === 'trending') {
      rows = rows
        .filter((p) => p.status === 'OPEN')
        .sort((a, b) => {
          if (b.totalPool > a.totalPool) return 1;
          if (b.totalPool < a.totalPool) return -1;
          return b.totalVotes - a.totalVotes;
        });
    } else if (tab === 'popular') {
      rows = rows.sort((a, b) => b.totalVotes - a.totalVotes);
    } else if (tab === 'ending') {
      rows = rows
        .filter((p) => p.status === 'OPEN')
        .sort((a, b) => a.closesAt.getTime() - b.closesAt.getTime());
    } else if (tab === 'new') {
      rows = rows.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    } else if (tab === 'recommended') {
      rows = rows
        .filter((p) => p.status === 'OPEN')
        .sort((a, b) => {
          const scoreA = a.totalPool / 100n + BigInt(a.totalVotes * 2);
          const scoreB = b.totalPool / 100n + BigInt(b.totalVotes * 2);
          if (scoreB > scoreA) return 1;
          if (scoreB < scoreA) return -1;
          return 0;
        });
    }

    const hydrated = await hydratePolls(rows.slice(0, 60), req.currentUser?.id);
    return res.json({ polls: hydrated });
  } catch (error) {
    console.error('List polls error:', error);
    return res.status(500).json({ error: 'Unable to load polls.' });
  }
});

// Single poll detail with comments tree
router.get('/polls/:id', async (req: AuthRequest, res) => {
  try {
    const pollId = Number(req.params.id);
    if (!Number.isInteger(pollId) || pollId <= 0) {
      return res.status(400).json({ error: 'Invalid poll ID.' });
    }

    const [pollCheck] = await db.select().from(polls).where(eq(polls.id, pollId));
    if (!pollCheck || pollCheck.status === 'REMOVED') {
      return res.status(404).json({ error: 'Poll not found.' });
    }

    if (pollCheck.status === 'OPEN' && pollCheck.closesAt <= new Date()) {
      await settlePollIfNeeded(pollId);
    }

    const [freshPoll] = await db.select().from(polls).where(eq(polls.id, pollId));
    const [hydrated] = await hydratePolls([freshPoll], req.currentUser?.id);

    const commentRows = await db
      .select()
      .from(comments)
      .where(and(eq(comments.pollId, pollId), eq(comments.isDeleted, false)))
      .orderBy(desc(comments.createdAt));

    let blockedSet = new Set<number>();
    let likedSet = new Set<number>();
    if (req.currentUser) {
      const [blocks, likes] = await Promise.all([
        db
          .select({ blockedId: userBlocks.blockedId })
          .from(userBlocks)
          .where(eq(userBlocks.blockerId, req.currentUser.id)),
        commentRows.length > 0
          ? db
              .select({ commentId: commentLikes.commentId })
              .from(commentLikes)
              .where(
                and(
                  eq(commentLikes.userId, req.currentUser.id),
                  inArray(
                    commentLikes.commentId,
                    commentRows.map((c) => c.id),
                  ),
                ),
              )
          : Promise.resolve([]),
      ]);
      blockedSet = new Set(blocks.map((b) => b.blockedId));
      likedSet = new Set(likes.map((l) => l.commentId));
    }

    const visibleComments = commentRows.filter((c) => !blockedSet.has(c.userId));
    const commentUserIds = Array.from(new Set(visibleComments.map((c) => c.userId)));
    const authors =
      commentUserIds.length > 0
        ? await db.select().from(users).where(inArray(users.id, commentUserIds))
        : [];
    const authorMap = new Map(authors.map((a) => [a.id, serializePublicUser(a)]));

    return res.json({
      poll: hydrated,
      comments: visibleComments.map((c) => ({
        id: c.id,
        pollId: c.pollId,
        parentId: c.parentId,
        content: c.content,
        likeCount: c.likeCount,
        isLiked: likedSet.has(c.id),
        author: authorMap.get(c.userId) ?? null,
        createdAt: c.createdAt.toISOString(),
      })),
    });
  } catch (error) {
    console.error('Poll detail error:', error);
    return res.status(500).json({ error: 'Unable to load poll details.' });
  }
});

// Create poll (verified users only)
router.post(
  '/polls',
  requireVerified,
  rateLimit('create_poll', 10, 60_000),
  async (req: AuthRequest, res) => {
    try {
      const user = req.currentUser!;
      const { question, description, category, imageUrl, options, closesAt, durationMinutes } =
        req.body ?? {};

      if (typeof question !== 'string' || question.trim().length < 5 || question.trim().length > 220) {
        return res.status(400).json({ error: 'Poll question must be 5 to 220 characters.' });
      }
      const qCheck = filterContent(question);
      if (!qCheck.ok) return res.status(400).json({ error: qCheck.reason });

      const descStr = typeof description === 'string' ? description.trim().slice(0, 1000) : '';
      if (descStr) {
        const dCheck = filterContent(descStr);
        if (!dCheck.ok) return res.status(400).json({ error: dCheck.reason });
      }

      if (typeof category !== 'string' || !VALID_CATEGORIES.includes(category)) {
        return res.status(400).json({ error: 'Please select a valid category.' });
      }

      const imgStr = typeof imageUrl === 'string' ? imageUrl.trim() : '';
      if (imgStr && !validateSafeUrl(imgStr)) {
        return res.status(400).json({ error: 'Invalid image URL.' });
      }

      if (!Array.isArray(options) || options.length < 2 || options.length > 8) {
        return res.status(400).json({ error: 'Provide between 2 and 8 answer options.' });
      }

      const cleanOptions: string[] = [];
      for (const opt of options) {
        if (typeof opt !== 'string' || opt.trim().length < 1 || opt.trim().length > 100) {
          return res.status(400).json({ error: 'Each answer option must be 1 to 100 characters.' });
        }
        const oCheck = filterContent(opt);
        if (!oCheck.ok) return res.status(400).json({ error: oCheck.reason });
        cleanOptions.push(opt.trim());
      }

      let closeDate: Date;
      if (typeof closesAt === 'string' && closesAt) {
        closeDate = new Date(closesAt);
      } else if (typeof durationMinutes === 'number' && Number.isFinite(durationMinutes)) {
        closeDate = new Date(Date.now() + durationMinutes * 60_000);
      } else {
        closeDate = new Date(Date.now() + 24 * 3600_000);
      }

      if (Number.isNaN(closeDate.getTime()) || closeDate.getTime() <= Date.now() + 60_000) {
        return res.status(400).json({ error: 'Closing time must be at least 1 minute in the future.' });
      }
      if (closeDate.getTime() > Date.now() + 90 * 24 * 3600_000) {
        return res.status(400).json({ error: 'Poll duration cannot exceed 90 days.' });
      }

      const createdPoll = await db.transaction(async (tx) => {
        const [p] = await tx
          .insert(polls)
          .values({
            creatorId: user.id,
            question: question.trim(),
            description: descStr,
            category,
            imageUrl: imgStr,
            status: 'OPEN',
            closesAt: closeDate,
          })
          .returning();

        for (let i = 0; i < cleanOptions.length; i++) {
          await tx.insert(pollOptions).values({
            pollId: p.id,
            label: cleanOptions[i],
            sortOrder: i,
          });
        }
        return p;
      });

      const [hydrated] = await hydratePolls([createdPoll], user.id);
      return res.status(201).json({ poll: hydrated });
    } catch (error) {
      console.error('Create poll error:', error);
      return res.status(500).json({ error: 'Unable to create poll.' });
    }
  },
);

// Vote on poll with atomic server-side coin staking
router.post(
  '/polls/:id/vote',
  requireVerified,
  rateLimit('vote', 20, 60_000),
  async (req: AuthRequest, res) => {
    try {
      const user = req.currentUser!;
      const pollId = Number(req.params.id);
      const { optionId, stakeAmount } = req.body ?? {};

      if (!Number.isInteger(pollId) || pollId <= 0) {
        return res.status(400).json({ error: 'Invalid poll ID.' });
      }
      const parsedOptionId = Number(optionId);
      if (!Number.isInteger(parsedOptionId) || parsedOptionId <= 0) {
        return res.status(400).json({ error: 'Please select an answer option.' });
      }

      const stake = parsePositiveBigInt(stakeAmount);
      if (!stake || stake < 1n) {
        return res.status(400).json({ error: 'Minimum stake is 1 coin.' });
      }

      const result = await db.transaction(async (tx) => {
        const lockedPollRes = await tx.execute(
          sql`SELECT id, status, question, closes_at FROM polls WHERE id = ${pollId} FOR UPDATE`,
        );
        const poll = lockedPollRes.rows[0] as
          | { id: number; status: string; question: string; closes_at: Date }
          | undefined;

        if (!poll || poll.status === 'REMOVED') {
          return { error: 'Poll not found.', status: 404 as const };
        }
        if (poll.status !== 'OPEN' || new Date(poll.closes_at) <= new Date()) {
          return { error: 'This poll is already closed.', status: 400 as const };
        }

        const [opt] = await tx
          .select()
          .from(pollOptions)
          .where(and(eq(pollOptions.id, parsedOptionId), eq(pollOptions.pollId, pollId)));

        if (!opt) {
          return { error: 'Invalid answer option for this poll.', status: 400 as const };
        }

        const existingVote = await tx
          .select({ id: votes.id })
          .from(votes)
          .where(and(eq(votes.pollId, pollId), eq(votes.userId, user.id)));

        if (existingVote.length > 0) {
          return { error: 'You have already voted on this poll.', status: 409 as const };
        }

        await tx.execute(sql`SELECT id FROM wallets WHERE user_id = ${user.id} FOR UPDATE`);
        const [wallet] = await tx.select().from(wallets).where(eq(wallets.userId, user.id));

        if (!wallet || wallet.availableBalance < stake) {
          return {
            error: 'Insufficient spendable coin balance for this stake.',
            status: 400 as const,
          };
        }

        const newAvailable = wallet.availableBalance - stake;
        const newLocked = wallet.lockedBalance + stake;
        const newSpent = wallet.totalSpent + stake;

        await tx
          .update(wallets)
          .set({
            availableBalance: newAvailable,
            lockedBalance: newLocked,
            totalSpent: newSpent,
            updatedAt: new Date(),
          })
          .where(eq(wallets.userId, user.id));

        await tx.insert(votes).values({
          pollId,
          optionId: parsedOptionId,
          userId: user.id,
          stakeAmount: stake,
          outcome: 'PENDING',
        });

        await tx
          .update(pollOptions)
          .set({
            totalStaked: opt.totalStaked + stake,
            voteCount: opt.voteCount + 1,
          })
          .where(eq(pollOptions.id, parsedOptionId));

        await tx
          .update(polls)
          .set({
            totalPool: sql`${polls.totalPool} + ${stake}`,
            totalVotes: sql`${polls.totalVotes} + 1`,
          })
          .where(eq(polls.id, pollId));

        await tx.insert(transactions).values({
          userId: user.id,
          pollId,
          type: 'POLL_STAKE',
          amount: -stake,
          taxAmount: 0n,
          balanceAfter: newAvailable,
          description: `Staked ${stake.toLocaleString('en-US')} coins on "${opt.label}" in "${poll.question}"`,
        });

        return {
          status: 200 as const,
          wallet: {
            availableBalance: newAvailable.toString(),
            lockedBalance: newLocked.toString(),
            totalBalance: (newAvailable + newLocked).toString(),
            totalEarned: wallet.totalEarned.toString(),
            totalSpent: newSpent.toString(),
            coinsReceived: wallet.coinsReceived.toString(),
            coinsSent: wallet.coinsSent.toString(),
          },
        };
      });

      if ('error' in result) {
        return res.status(result.status).json({ error: result.error });
      }

      const [freshPoll] = await db.select().from(polls).where(eq(polls.id, pollId));
      const [hydrated] = await hydratePolls([freshPoll], user.id);

      return res.json({
        poll: hydrated,
        wallet: result.wallet,
        message: `Vote submitted with ${stake.toLocaleString('en-US')} coins!`,
      });
    } catch (error) {
      console.error('Vote error:', error);
      return res.status(500).json({ error: 'Unable to submit vote.' });
    }
  },
);

// Close poll early (poll creator or verified OWNER) and settle coin rewards
router.post('/polls/:id/close', requireVerified, async (req: AuthRequest, res) => {
  try {
    const user = req.currentUser!;
    const pollId = Number(req.params.id);
    if (!Number.isInteger(pollId) || pollId <= 0) {
      return res.status(400).json({ error: 'Invalid poll ID.' });
    }

    const [poll] = await db.select().from(polls).where(eq(polls.id, pollId));
    if (!poll || poll.status === 'REMOVED') {
      return res.status(404).json({ error: 'Poll not found.' });
    }
    const isOwner = user.role === 'OWNER' && !user.mustChangePassword;
    if (poll.creatorId !== user.id && !isOwner) {
      return res.status(403).json({ error: 'Only the poll creator or platform Owner can close this poll.' });
    }
    if (poll.status !== 'OPEN') {
      return res.status(400).json({ error: 'Poll is already closed.' });
    }

    await settlePollIfNeeded(pollId);
    const [freshPoll] = await db.select().from(polls).where(eq(polls.id, pollId));
    const [hydrated] = await hydratePolls([freshPoll], user.id);
    const [wallet] = await db.select().from(wallets).where(eq(wallets.userId, user.id));

    return res.json({
      poll: hydrated,
      wallet: wallet
        ? {
            availableBalance: wallet.availableBalance.toString(),
            lockedBalance: wallet.lockedBalance.toString(),
            totalBalance: (wallet.availableBalance + wallet.lockedBalance).toString(),
            totalEarned: wallet.totalEarned.toString(),
            totalSpent: wallet.totalSpent.toString(),
            coinsReceived: wallet.coinsReceived.toString(),
            coinsSent: wallet.coinsSent.toString(),
          }
        : null,
      message: 'Poll closed and rewards distributed!',
    });
  } catch (error) {
    console.error('Close poll error:', error);
    return res.status(500).json({ error: 'Unable to close poll.' });
  }
});

// Toggle saved poll
router.post('/polls/:id/save', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = req.currentUser!;
    const pollId = Number(req.params.id);
    if (!Number.isInteger(pollId) || pollId <= 0) {
      return res.status(400).json({ error: 'Invalid poll ID.' });
    }

    const existing = await db
      .select()
      .from(savedPolls)
      .where(and(eq(savedPolls.pollId, pollId), eq(savedPolls.userId, user.id)));

    if (existing.length > 0) {
      await db.delete(savedPolls).where(eq(savedPolls.id, existing[0].id));
      return res.json({ saved: false });
    }

    await db.insert(savedPolls).values({ pollId, userId: user.id });
    return res.json({ saved: true });
  } catch (error) {
    console.error('Save poll error:', error);
    return res.status(500).json({ error: 'Unable to update saved poll.' });
  }
});

// Post comment or reply
router.post(
  '/polls/:id/comments',
  requireVerified,
  rateLimit('comment', 15, 60_000),
  async (req: AuthRequest, res) => {
    try {
      const user = req.currentUser!;
      const pollId = Number(req.params.id);
      const { content, parentId } = req.body ?? {};

      if (!Number.isInteger(pollId) || pollId <= 0) {
        return res.status(400).json({ error: 'Invalid poll ID.' });
      }
      if (typeof content !== 'string' || content.trim().length < 1 || content.trim().length > 600) {
        return res.status(400).json({ error: 'Comment must be 1 to 600 characters.' });
      }

      const check = filterContent(content);
      if (!check.ok) {
        return res.status(400).json({ error: check.reason });
      }

      const [poll] = await db.select().from(polls).where(eq(polls.id, pollId));
      if (!poll || poll.status === 'REMOVED') {
        return res.status(404).json({ error: 'Poll not found.' });
      }

      let parentComment: typeof comments.$inferSelect | undefined;
      if (parentId !== undefined && parentId !== null) {
        const pid = Number(parentId);
        if (!Number.isInteger(pid) || pid <= 0) {
          return res.status(400).json({ error: 'Invalid parent comment ID.' });
        }
        const [found] = await db
          .select()
          .from(comments)
          .where(and(eq(comments.id, pid), eq(comments.pollId, pollId)));
        if (!found || found.isDeleted) {
          return res.status(404).json({ error: 'Parent comment not found.' });
        }
        parentComment = found;
      }

      const [inserted] = await db
        .insert(comments)
        .values({
          pollId,
          userId: user.id,
          parentId: parentComment ? parentComment.id : null,
          content: content.trim(),
        })
        .returning();

      if (parentComment && parentComment.userId !== user.id) {
        await db.insert(notifications).values({
          userId: parentComment.userId,
          type: 'REPLY',
          title: `${user.username} replied to your comment`,
          body: content.trim().slice(0, 120),
          linkPollId: pollId,
        });
      } else if (poll.creatorId !== user.id) {
        await db.insert(notifications).values({
          userId: poll.creatorId,
          type: 'COMMENT',
          title: `${user.username} commented on your poll`,
          body: content.trim().slice(0, 120),
          linkPollId: pollId,
        });
      }

      return res.status(201).json({
        comment: {
          id: inserted.id,
          pollId: inserted.pollId,
          parentId: inserted.parentId,
          content: inserted.content,
          likeCount: 0,
          isLiked: false,
          author: serializePublicUser(user),
          createdAt: inserted.createdAt.toISOString(),
        },
      });
    } catch (error) {
      console.error('Create comment error:', error);
      return res.status(500).json({ error: 'Unable to post comment.' });
    }
  },
);

router.post('/comments/:id/like', requireVerified, async (req: AuthRequest, res) => {
  try {
    const user = req.currentUser!;
    const commentId = Number(req.params.id);
    if (!Number.isInteger(commentId) || commentId <= 0) {
      return res.status(400).json({ error: 'Invalid comment ID.' });
    }

    const result = await db.transaction(async (tx) => {
      const existing = await tx
        .select()
        .from(commentLikes)
        .where(and(eq(commentLikes.commentId, commentId), eq(commentLikes.userId, user.id)));

      if (existing.length > 0) {
        await tx.delete(commentLikes).where(eq(commentLikes.id, existing[0].id));
        const [updated] = await tx
          .update(comments)
          .set({ likeCount: sql`GREATEST(0, ${comments.likeCount} - 1)` })
          .where(eq(comments.id, commentId))
          .returning();
        return { liked: false, likeCount: updated?.likeCount ?? 0 };
      }

      await tx.insert(commentLikes).values({ commentId, userId: user.id });
      const [updated] = await tx
        .update(comments)
        .set({ likeCount: sql`${comments.likeCount} + 1` })
        .where(eq(comments.id, commentId))
        .returning();
      return { liked: true, likeCount: updated?.likeCount ?? 1 };
    });

    return res.json(result);
  } catch (error) {
    console.error('Like comment error:', error);
    return res.status(500).json({ error: 'Unable to like comment.' });
  }
});

router.delete('/comments/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = req.currentUser!;
    const commentId = Number(req.params.id);
    if (!Number.isInteger(commentId) || commentId <= 0) {
      return res.status(400).json({ error: 'Invalid comment ID.' });
    }

    const [comment] = await db.select().from(comments).where(eq(comments.id, commentId));
    if (!comment) return res.status(404).json({ error: 'Comment not found.' });

    const isOwner = user.role === 'OWNER' && !user.mustChangePassword;
    if (comment.userId !== user.id && !isOwner) {
      return res.status(403).json({ error: 'You can only delete your own comments.' });
    }

    await db.update(comments).set({ isDeleted: true }).where(eq(comments.id, commentId));
    return res.json({ deleted: true });
  } catch (error) {
    console.error('Delete comment error:', error);
    return res.status(500).json({ error: 'Unable to delete comment.' });
  }
});

router.post(
  '/reports',
  requireVerified,
  rateLimit('report', 10, 60_000),
  async (req: AuthRequest, res) => {
    try {
      const user = req.currentUser!;
      const { targetType, targetId, reason, details } = req.body ?? {};
      if (!['POLL', 'COMMENT', 'USER'].includes(targetType)) {
        return res.status(400).json({ error: 'Invalid report target type.' });
      }
      const tid = Number(targetId);
      if (!Number.isInteger(tid) || tid <= 0) {
        return res.status(400).json({ error: 'Invalid target ID.' });
      }
      if (typeof reason !== 'string' || reason.trim().length < 3 || reason.trim().length > 120) {
        return res.status(400).json({ error: 'Please specify a report reason.' });
      }

      await db.insert(reports).values({
        reporterId: user.id,
        targetType,
        targetId: tid,
        reason: reason.trim(),
        details: typeof details === 'string' ? details.trim().slice(0, 500) : '',
      });

      return res.status(201).json({ message: 'Report submitted for review. Thank you.' });
    } catch (error) {
      console.error('Report error:', error);
      return res.status(500).json({ error: 'Unable to submit report.' });
    }
  },
);

export default router;
