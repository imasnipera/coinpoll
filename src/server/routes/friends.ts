import { Router } from 'express';
import { and, desc, eq, ilike, inArray, or, sql } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import { friendships, notifications, userBlocks, userFollows, users } from '../../db/schema.ts';
import { type AuthRequest, requireAuth } from '../middleware.ts';
import { serializePublicUser } from '../serializers.ts';

const router = Router();

// Search users by nickname or bio with friendship status for people search
router.get('/users/search', async (req: AuthRequest, res) => {
  try {
    const query = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (!query || query.length < 1) {
      return res.json({ users: [] });
    }

    const currentUserId = req.currentUser?.id;
    const cleanQ = `%${query.replace(/[%_]/g, '')}%`;

    const matchedUsers = await db
      .select({
        id: users.id,
        username: users.username,
        role: users.role,
        emailVerified: users.emailVerified,
        avatarUrl: users.avatarUrl,
        bio: users.bio,
        equippedBadge: users.equippedBadge,
        equippedFrame: users.equippedFrame,
        createdAt: users.createdAt,
      })
      .from(users)
      .where(
        and(
          eq(users.status, 'ACTIVE'),
          or(
            ilike(users.username, cleanQ),
            ilike(users.bio, cleanQ),
          ),
        ),
      )
      .limit(20);

    if (matchedUsers.length === 0) {
      return res.json({ users: [] });
    }

    // Lookup friendship and follow relationships
    const targetUserIds = matchedUsers.map((u) => u.id);
    const friendshipMap = new Map<number, { status: string; requesterId: number; friendshipId: number }>();
    const followingSet = new Set<number>();
    const followerCountMap = new Map<number, number>();

    if (targetUserIds.length > 0) {
      const [relatedFriendships, followerCounts, myFollows] = await Promise.all([
        currentUserId
          ? db
              .select()
              .from(friendships)
              .where(
                or(
                  and(eq(friendships.requesterId, currentUserId), inArray(friendships.receiverId, targetUserIds)),
                  and(eq(friendships.receiverId, currentUserId), inArray(friendships.requesterId, targetUserIds)),
                ),
              )
          : Promise.resolve([]),
        db
          .select({
            followingId: userFollows.followingId,
            count: sql<number>`COUNT(*)::int`,
          })
          .from(userFollows)
          .where(inArray(userFollows.followingId, targetUserIds))
          .groupBy(userFollows.followingId),
        currentUserId
          ? db
              .select({ followingId: userFollows.followingId })
              .from(userFollows)
              .where(
                and(
                  eq(userFollows.followerId, currentUserId),
                  inArray(userFollows.followingId, targetUserIds),
                ),
              )
          : Promise.resolve([]),
      ]);

      for (const f of relatedFriendships) {
        const otherId = f.requesterId === currentUserId ? f.receiverId : f.requesterId;
        friendshipMap.set(otherId, {
          status: f.status,
          requesterId: f.requesterId,
          friendshipId: f.id,
        });
      }
      for (const fc of followerCounts) {
        followerCountMap.set(fc.followingId, fc.count);
      }
      for (const mf of myFollows) {
        followingSet.add(mf.followingId);
      }
    }

    const results = matchedUsers.map((u) => {
      let friendshipStatus: 'NONE' | 'PENDING_SENT' | 'PENDING_RECEIVED' | 'FRIENDS' = 'NONE';
      let friendshipId: number | undefined;

      if (currentUserId && u.id === currentUserId) {
        friendshipStatus = 'NONE';
      } else if (currentUserId && friendshipMap.has(u.id)) {
        const rel = friendshipMap.get(u.id)!;
        friendshipId = rel.friendshipId;
        if (rel.status === 'ACCEPTED') {
          friendshipStatus = 'FRIENDS';
        } else if (rel.status === 'PENDING') {
          friendshipStatus = rel.requesterId === currentUserId ? 'PENDING_SENT' : 'PENDING_RECEIVED';
        }
      }

      return {
        id: u.id,
        username: u.username,
        role: u.role,
        emailVerified: u.emailVerified,
        avatarUrl: u.avatarUrl,
        bio: u.bio,
        equippedBadge: u.equippedBadge || undefined,
        equippedFrame: u.equippedFrame || undefined,
        createdAt: u.createdAt.toISOString(),
        friendshipStatus,
        friendshipId,
        isFollowing: currentUserId ? followingSet.has(u.id) : false,
        followersCount: followerCountMap.get(u.id) ?? 0,
      };
    });

    return res.json({ users: results });
  } catch (error) {
    console.error('User search error:', error);
    return res.status(500).json({ error: 'Search failed.' });
  }
});

// Get user's friends list and pending requests
router.get('/friends', requireAuth, async (req: AuthRequest, res) => {
  try {
    const currentUserId = req.currentUser!.id;

    // Fetch all friendship records where user is involved
    const rows = await db
      .select()
      .from(friendships)
      .where(
        or(
          eq(friendships.requesterId, currentUserId),
          eq(friendships.receiverId, currentUserId),
        ),
      )
      .orderBy(desc(friendships.createdAt));

    const otherUserIds = Array.from(
      new Set(
        rows.map((r) => (r.requesterId === currentUserId ? r.receiverId : r.requesterId)),
      ),
    );

    const relatedUsers = otherUserIds.length > 0
      ? await db.select().from(users).where(inArray(users.id, otherUserIds))
      : [];
    const userMap = new Map(relatedUsers.map((u) => [u.id, u]));

    const friends: Array<{
      id: number;
      friendshipId: number;
      username: string;
      role: any;
      emailVerified: boolean;
      avatarUrl: string;
      bio: string;
      equippedBadge?: string;
      equippedFrame?: string;
      since: string;
      dailyStreak: number;
    }> = [];

    const incomingRequests: Array<{
      friendshipId: number;
      user: any;
      createdAt: string;
    }> = [];

    const outgoingRequests: Array<{
      friendshipId: number;
      user: any;
      createdAt: string;
    }> = [];

    for (const r of rows) {
      const otherId = r.requesterId === currentUserId ? r.receiverId : r.requesterId;
      const otherUser = userMap.get(otherId);
      if (!otherUser || otherUser.status !== 'ACTIVE') continue;

      if (r.status === 'ACCEPTED') {
        friends.push({
          id: otherUser.id,
          friendshipId: r.id,
          username: otherUser.username,
          role: otherUser.role,
          emailVerified: otherUser.emailVerified,
          avatarUrl: otherUser.avatarUrl,
          bio: otherUser.bio,
          equippedBadge: otherUser.equippedBadge || undefined,
          equippedFrame: otherUser.equippedFrame || undefined,
          since: r.updatedAt.toISOString(),
          dailyStreak: otherUser.dailyStreak,
        });
      } else if (r.status === 'PENDING') {
        if (r.receiverId === currentUserId) {
          incomingRequests.push({
            friendshipId: r.id,
            user: serializePublicUser(otherUser),
            createdAt: r.createdAt.toISOString(),
          });
        } else {
          outgoingRequests.push({
            friendshipId: r.id,
            user: serializePublicUser(otherUser),
            createdAt: r.createdAt.toISOString(),
          });
        }
      }
    }

    return res.json({
      friends,
      incomingRequests,
      outgoingRequests,
    });
  } catch (error) {
    console.error('Get friends error:', error);
    return res.status(500).json({ error: 'Unable to load friends.' });
  }
});

// Check friendship status with a specific user
router.get('/friends/status/:username', requireAuth, async (req: AuthRequest, res) => {
  try {
    const currentUserId = req.currentUser!.id;
    const targetUsername = req.params.username.trim();

    const [target] = await db
      .select({ id: users.id })
      .from(users)
      .where(sql`LOWER(${users.username}) = ${targetUsername.toLowerCase()}`);

    if (!target) {
      return res.status(404).json({ error: 'User not found.' });
    }

    if (target.id === currentUserId) {
      return res.json({ status: 'SELF', friendshipId: null });
    }

    const [record] = await db
      .select()
      .from(friendships)
      .where(
        or(
          and(eq(friendships.requesterId, currentUserId), eq(friendships.receiverId, target.id)),
          and(eq(friendships.requesterId, target.id), eq(friendships.receiverId, currentUserId)),
        ),
      );

    if (!record) {
      return res.json({ status: 'NONE', friendshipId: null });
    }

    if (record.status === 'ACCEPTED') {
      return res.json({ status: 'FRIENDS', friendshipId: record.id });
    }
    if (record.status === 'PENDING') {
      return res.json({
        status: record.requesterId === currentUserId ? 'PENDING_SENT' : 'PENDING_RECEIVED',
        friendshipId: record.id,
      });
    }

    return res.json({ status: 'NONE', friendshipId: null });
  } catch (error) {
    console.error('Friendship status error:', error);
    return res.status(500).json({ error: 'Unable to check friendship status.' });
  }
});

// Send a friend request
router.post('/friends/request', requireAuth, async (req: AuthRequest, res) => {
  try {
    const currentUser = req.currentUser!;
    const { targetUsername, targetUserId } = req.body ?? {};

    let target: { id: number; username: string; status: string } | undefined;

    if (targetUserId && Number.isInteger(Number(targetUserId))) {
      [target] = await db
        .select({ id: users.id, username: users.username, status: users.status })
        .from(users)
        .where(eq(users.id, Number(targetUserId)));
    } else if (typeof targetUsername === 'string' && targetUsername.trim()) {
      [target] = await db
        .select({ id: users.id, username: users.username, status: users.status })
        .from(users)
        .where(sql`LOWER(${users.username}) = ${targetUsername.trim().toLowerCase()}`);
    }

    if (!target || target.status !== 'ACTIVE') {
      return res.status(404).json({ error: 'User not found or inactive.' });
    }

    if (target.id === currentUser.id) {
      return res.status(400).json({ error: 'You cannot send a friend request to yourself.' });
    }

    // Check block list
    const [isBlocked] = await db
      .select()
      .from(userBlocks)
      .where(
        or(
          and(eq(userBlocks.blockerId, currentUser.id), eq(userBlocks.blockedId, target.id)),
          and(eq(userBlocks.blockerId, target.id), eq(userBlocks.blockedId, currentUser.id)),
        ),
      );
    if (isBlocked) {
      return res.status(403).json({ error: 'Unable to send friend request to this user.' });
    }

    // Check existing friendship
    const [existing] = await db
      .select()
      .from(friendships)
      .where(
        or(
          and(eq(friendships.requesterId, currentUser.id), eq(friendships.receiverId, target.id)),
          and(eq(friendships.requesterId, target.id), eq(friendships.receiverId, currentUser.id)),
        ),
      );

    if (existing) {
      if (existing.status === 'ACCEPTED') {
        return res.status(400).json({ error: 'You are already friends with this user.' });
      }
      if (existing.status === 'PENDING') {
        if (existing.requesterId === currentUser.id) {
          return res.status(400).json({ error: 'Friend request already sent and pending.' });
        } else {
          // The other user already sent a request to us -> Auto-accept!
          const [updated] = await db
            .update(friendships)
            .set({ status: 'ACCEPTED', updatedAt: new Date() })
            .where(eq(friendships.id, existing.id))
            .returning();

          await db.insert(notifications).values({
            userId: target.id,
            type: 'FRIENDS',
            title: 'Friend request accepted!',
            body: `@${currentUser.username} accepted your friend request. You are now friends!`,
          });

          return res.json({
            ok: true,
            status: 'FRIENDS',
            friendshipId: updated.id,
            message: `You and @${target.username} are now friends!`,
          });
        }
      }
      // Was declined or cancelled, restart request
      const [reopened] = await db
        .update(friendships)
        .set({
          requesterId: currentUser.id,
          receiverId: target.id,
          status: 'PENDING',
          updatedAt: new Date(),
        })
        .where(eq(friendships.id, existing.id))
        .returning();

      await db.insert(notifications).values({
        userId: target.id,
        type: 'FRIENDS',
        title: 'New friend request',
        body: `@${currentUser.username} sent you a friend request.`,
      });

      return res.json({
        ok: true,
        status: 'PENDING_SENT',
        friendshipId: reopened.id,
        message: `Friend request sent to @${target.username}!`,
      });
    }

    const [created] = await db
      .insert(friendships)
      .values({
        requesterId: currentUser.id,
        receiverId: target.id,
        status: 'PENDING',
      })
      .returning();

    await db.insert(notifications).values({
      userId: target.id,
      type: 'FRIENDS',
      title: 'New friend request',
      body: `@${currentUser.username} sent you a friend request.`,
    });

    return res.status(201).json({
      ok: true,
      status: 'PENDING_SENT',
      friendshipId: created.id,
      message: `Friend request sent to @${target.username}!`,
    });
  } catch (error) {
    console.error('Send friend request error:', error);
    return res.status(500).json({ error: 'Failed to send friend request.' });
  }
});

// Accept or decline friend request
router.post('/friends/respond', requireAuth, async (req: AuthRequest, res) => {
  try {
    const currentUserId = req.currentUser!.id;
    const { friendshipId, action } = req.body ?? {};

    if (!friendshipId || (action !== 'ACCEPT' && action !== 'DECLINE')) {
      return res.status(400).json({ error: 'Valid friendship ID and action (ACCEPT/DECLINE) required.' });
    }

    const [record] = await db
      .select()
      .from(friendships)
      .where(
        action === 'ACCEPT'
          ? and(eq(friendships.id, Number(friendshipId)), eq(friendships.receiverId, currentUserId))
          : and(
              eq(friendships.id, Number(friendshipId)),
              or(eq(friendships.receiverId, currentUserId), eq(friendships.requesterId, currentUserId)),
            ),
      );

    if (!record) {
      return res.status(404).json({ error: 'Pending friend request not found.' });
    }

    if (action === 'ACCEPT') {
      const [updated] = await db
        .update(friendships)
        .set({ status: 'ACCEPTED', updatedAt: new Date() })
        .where(eq(friendships.id, record.id))
        .returning();

      const [requester] = await db.select().from(users).where(eq(users.id, record.requesterId));

      await db.insert(notifications).values({
        userId: record.requesterId,
        type: 'FRIENDS',
        title: 'Friend request accepted!',
        body: `@${req.currentUser!.username} accepted your friend request. You are now friends!`,
      });

      return res.json({
        ok: true,
        status: 'FRIENDS',
        message: requester ? `You are now friends with @${requester.username}!` : 'Friend request accepted!',
      });
    } else {
      // DECLINE
      await db.delete(friendships).where(eq(friendships.id, record.id));
      return res.json({ ok: true, status: 'NONE', message: 'Friend request declined.' });
    }
  } catch (error) {
    console.error('Respond to friend request error:', error);
    return res.status(500).json({ error: 'Unable to respond to friend request.' });
  }
});

// Remove friend or cancel request
router.post('/friends/remove', requireAuth, async (req: AuthRequest, res) => {
  try {
    const currentUserId = req.currentUser!.id;
    const { friendshipId, targetUserId } = req.body ?? {};

    if (friendshipId) {
      await db
        .delete(friendships)
        .where(
          and(
            eq(friendships.id, Number(friendshipId)),
            or(eq(friendships.requesterId, currentUserId), eq(friendships.receiverId, currentUserId)),
          ),
        );
      return res.json({ ok: true, message: 'Friendship removed.' });
    }

    if (targetUserId) {
      const otherId = Number(targetUserId);
      await db
        .delete(friendships)
        .where(
          or(
            and(eq(friendships.requesterId, currentUserId), eq(friendships.receiverId, otherId)),
            and(eq(friendships.requesterId, otherId), eq(friendships.receiverId, currentUserId)),
          ),
        );
      return res.json({ ok: true, message: 'Friendship removed.' });
    }

    return res.status(400).json({ error: 'Friendship ID or target user ID is required.' });
  } catch (error) {
    console.error('Remove friend error:', error);
    return res.status(500).json({ error: 'Unable to remove friend.' });
  }
});

// Get current user's following and followers lists
router.get('/follows', requireAuth, async (req: AuthRequest, res) => {
  try {
    const currentUserId = req.currentUser!.id;
    const [followingRows, followerRows, followingCountRows, followersCountRows] = await Promise.all([
      db
        .select()
        .from(userFollows)
        .where(eq(userFollows.followerId, currentUserId))
        .orderBy(desc(userFollows.createdAt))
        .limit(100),
      db
        .select()
        .from(userFollows)
        .where(eq(userFollows.followingId, currentUserId))
        .orderBy(desc(userFollows.createdAt))
        .limit(100),
      db
        .select({ count: sql<number>`COUNT(*)::int` })
        .from(userFollows)
        .where(eq(userFollows.followerId, currentUserId)),
      db
        .select({ count: sql<number>`COUNT(*)::int` })
        .from(userFollows)
        .where(eq(userFollows.followingId, currentUserId)),
    ]);

    const otherIds = Array.from(
      new Set([
        ...followingRows.map((r) => r.followingId),
        ...followerRows.map((r) => r.followerId),
      ]),
    );
    const [otherUsers, reverseFollowRows, forwardFollowRows] = await Promise.all([
      otherIds.length > 0 ? db.select().from(users).where(inArray(users.id, otherIds)) : Promise.resolve([]),
      otherIds.length > 0
        ? db
            .select({ followerId: userFollows.followerId })
            .from(userFollows)
            .where(and(eq(userFollows.followingId, currentUserId), inArray(userFollows.followerId, otherIds)))
        : Promise.resolve([]),
      otherIds.length > 0
        ? db
            .select({ followingId: userFollows.followingId })
            .from(userFollows)
            .where(and(eq(userFollows.followerId, currentUserId), inArray(userFollows.followingId, otherIds)))
        : Promise.resolve([]),
    ]);
    const userMap = new Map(otherUsers.map((u) => [u.id, u]));
    const myFollowerIds = new Set(reverseFollowRows.map((r) => r.followerId));
    const myFollowingIds = new Set(forwardFollowRows.map((r) => r.followingId));

    const following = followingRows
      .map((r) => {
        const u = userMap.get(r.followingId);
        if (!u || u.status !== 'ACTIVE') return null;
        return {
          ...serializePublicUser(u),
          followedAt: r.createdAt.toISOString(),
          isFollowing: true,
          followsYou: myFollowerIds.has(u.id),
        };
      })
      .filter(Boolean);

    const followers = followerRows
      .map((r) => {
        const u = userMap.get(r.followerId);
        if (!u || u.status !== 'ACTIVE') return null;
        return {
          ...serializePublicUser(u),
          followedAt: r.createdAt.toISOString(),
          isFollowing: myFollowingIds.has(u.id),
          followsYou: true,
        };
      })
      .filter(Boolean);

    return res.json({
      followersCount: followersCountRows[0]?.count ?? followers.length,
      followingCount: followingCountRows[0]?.count ?? following.length,
      following,
      followers,
    });
  } catch (error) {
    console.error('Get follows error:', error);
    return res.status(500).json({ error: 'Unable to load follows.' });
  }
});

// Get followers and following lists for any public user profile
router.get('/follows/:username', async (req: AuthRequest, res) => {
  try {
    const username = req.params.username.trim();
    const [target] = await db
      .select({ id: users.id, status: users.status })
      .from(users)
      .where(sql`LOWER(${users.username}) = ${username.toLowerCase()}`);

    if (!target || target.status === 'BANNED') {
      return res.status(404).json({ error: 'User not found.' });
    }

    const currentUserId = req.currentUser?.id;
    const [followingRows, followerRows, followingCountRows, followersCountRows] = await Promise.all([
      db
        .select()
        .from(userFollows)
        .where(eq(userFollows.followerId, target.id))
        .orderBy(desc(userFollows.createdAt))
        .limit(100),
      db
        .select()
        .from(userFollows)
        .where(eq(userFollows.followingId, target.id))
        .orderBy(desc(userFollows.createdAt))
        .limit(100),
      db
        .select({ count: sql<number>`COUNT(*)::int` })
        .from(userFollows)
        .where(eq(userFollows.followerId, target.id)),
      db
        .select({ count: sql<number>`COUNT(*)::int` })
        .from(userFollows)
        .where(eq(userFollows.followingId, target.id)),
    ]);

    const otherIds = Array.from(
      new Set([
        ...followingRows.map((r) => r.followingId),
        ...followerRows.map((r) => r.followerId),
      ]),
    );
    const [otherUsers, myFollows] = await Promise.all([
      otherIds.length > 0 ? db.select().from(users).where(inArray(users.id, otherIds)) : Promise.resolve([]),
      currentUserId && otherIds.length > 0
        ? db
            .select({ followingId: userFollows.followingId })
            .from(userFollows)
            .where(
              and(
                eq(userFollows.followerId, currentUserId),
                inArray(userFollows.followingId, otherIds),
              ),
            )
        : Promise.resolve([]),
    ]);

    const userMap = new Map(otherUsers.map((u) => [u.id, u]));
    const myFollowingSet = new Set(myFollows.map((f) => f.followingId));

    const following = followingRows
      .map((r) => {
        const u = userMap.get(r.followingId);
        if (!u || u.status !== 'ACTIVE') return null;
        return {
          ...serializePublicUser(u),
          followedAt: r.createdAt.toISOString(),
          isFollowing: myFollowingSet.has(u.id),
        };
      })
      .filter(Boolean);

    const followers = followerRows
      .map((r) => {
        const u = userMap.get(r.followerId);
        if (!u || u.status !== 'ACTIVE') return null;
        return {
          ...serializePublicUser(u),
          followedAt: r.createdAt.toISOString(),
          isFollowing: myFollowingSet.has(u.id),
        };
      })
      .filter(Boolean);

    return res.json({
      followersCount: followersCountRows[0]?.count ?? followers.length,
      followingCount: followingCountRows[0]?.count ?? following.length,
      following,
      followers,
    });
  } catch (error) {
    console.error('Get user follows error:', error);
    return res.status(500).json({ error: 'Unable to load followers.' });
  }
});

// Follow or unfollow a user
router.post('/follows/toggle', requireAuth, async (req: AuthRequest, res) => {
  try {
    const currentUser = req.currentUser!;
    const { targetUserId, targetUsername } = req.body ?? {};

    let target: { id: number; username: string; status: string } | undefined;
    if (targetUserId && Number.isInteger(Number(targetUserId))) {
      [target] = await db
        .select({ id: users.id, username: users.username, status: users.status })
        .from(users)
        .where(eq(users.id, Number(targetUserId)));
    } else if (typeof targetUsername === 'string' && targetUsername.trim()) {
      [target] = await db
        .select({ id: users.id, username: users.username, status: users.status })
        .from(users)
        .where(sql`LOWER(${users.username}) = ${targetUsername.trim().toLowerCase()}`);
    }

    if (!target || target.status !== 'ACTIVE') {
      return res.status(404).json({ error: 'User not found or inactive.' });
    }
    if (target.id === currentUser.id) {
      return res.status(400).json({ error: 'You cannot follow yourself.' });
    }

    const [existing] = await db
      .select()
      .from(userFollows)
      .where(
        and(eq(userFollows.followerId, currentUser.id), eq(userFollows.followingId, target.id)),
      );

    let following = false;
    if (existing) {
      await db.delete(userFollows).where(eq(userFollows.id, existing.id));
      following = false;
    } else {
      const [isBlocked] = await db
        .select()
        .from(userBlocks)
        .where(
          or(
            and(eq(userBlocks.blockerId, currentUser.id), eq(userBlocks.blockedId, target.id)),
            and(eq(userBlocks.blockerId, target.id), eq(userBlocks.blockedId, currentUser.id)),
          ),
        );
      if (isBlocked) {
        return res.status(403).json({ error: 'Unable to follow this user.' });
      }

      await db
        .insert(userFollows)
        .values({
          followerId: currentUser.id,
          followingId: target.id,
        })
        .onConflictDoNothing();

      await db.insert(notifications).values({
        userId: target.id,
        type: 'FOLLOW',
        title: 'New follower',
        body: `@${currentUser.username} started following you.`,
      });
      following = true;
    }

    const [followerCountRows, followingCountRows] = await Promise.all([
      db
        .select({ count: sql<number>`COUNT(*)::int` })
        .from(userFollows)
        .where(eq(userFollows.followingId, target.id)),
      db
        .select({ count: sql<number>`COUNT(*)::int` })
        .from(userFollows)
        .where(eq(userFollows.followerId, target.id)),
    ]);

    return res.json({
      ok: true,
      following,
      followersCount: followerCountRows[0]?.count ?? 0,
      followingCount: followingCountRows[0]?.count ?? 0,
      message: following ? `Now following @${target.username}` : `Unfollowed @${target.username}`,
    });
  } catch (error) {
    console.error('Toggle follow error:', error);
    return res.status(500).json({ error: 'Unable to update follow status.' });
  }
});

export default router;
