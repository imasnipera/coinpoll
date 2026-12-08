import { Router } from 'express';
import { desc, eq, inArray } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import { globalChatMessages, userBlocks, users } from '../../db/schema.ts';
import {
  broadcastGlobalChatDelete,
  broadcastGlobalChatMessage,
  getGlobalChatOnlineCount,
} from '../chat-ws.ts';
import { type AuthRequest, rateLimit, requireAuth, requireVerified } from '../middleware.ts';
import { serializePublicUser } from '../serializers.ts';

const router = Router();

router.get('/chat/messages', requireAuth, async (req: AuthRequest, res) => {
  try {
    const viewer = req.currentUser!;
    const rows = await db
      .select()
      .from(globalChatMessages)
      .orderBy(desc(globalChatMessages.id))
      .limit(75);

    const blocks = await db
      .select()
      .from(userBlocks)
      .where(eq(userBlocks.blockerId, viewer.id));
    const blockedSet = new Set(blocks.map((b) => b.blockedId));

    const visibleRows = rows.filter((r) => !blockedSet.has(r.userId)).reverse();
    const userIds = Array.from(new Set(visibleRows.map((r) => r.userId)));
    const userList =
      userIds.length > 0 ? await db.select().from(users).where(inArray(users.id, userIds)) : [];
    const userMap = new Map(userList.map((u) => [u.id, serializePublicUser(u)]));

    const messages = visibleRows.map((r) => ({
      id: r.id,
      message: r.message,
      createdAt: r.createdAt.toISOString(),
      author: userMap.get(r.userId) ?? null,
    }));

    return res.json({
      onlineCount: Math.max(1, getGlobalChatOnlineCount()),
      messages,
    });
  } catch (error) {
    console.error('Load global chat error:', error);
    return res.status(500).json({ error: 'Unable to load global chat.' });
  }
});

router.post(
  '/chat/messages',
  requireVerified,
  rateLimit('global_chat', 25, 30_000),
  async (req: AuthRequest, res) => {
    try {
      const user = req.currentUser!;
      const raw = req.body?.message;
      if (typeof raw !== 'string') {
        return res.status(400).json({ error: 'Message text is required.' });
      }
      const cleaned = raw.replace(/\s+/g, ' ').trim();
      if (!cleaned) {
        return res.status(400).json({ error: 'Message cannot be empty.' });
      }
      if (cleaned.length > 400) {
        return res.status(400).json({ error: 'Message cannot exceed 400 characters.' });
      }

      const [inserted] = await db
        .insert(globalChatMessages)
        .values({
          userId: user.id,
          message: cleaned,
        })
        .returning();

      const hydrated = {
        id: inserted.id,
        message: inserted.message,
        createdAt: inserted.createdAt.toISOString(),
        author: serializePublicUser(user),
      };

      broadcastGlobalChatMessage(hydrated);
      return res.status(201).json({ message: hydrated });
    } catch (error) {
      console.error('Send global chat error:', error);
      return res.status(500).json({ error: 'Unable to send chat message.' });
    }
  },
);

router.delete('/chat/messages/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = req.currentUser!;
    const msgId = Number(req.params.id);
    if (!Number.isInteger(msgId) || msgId <= 0) {
      return res.status(400).json({ error: 'Invalid message ID.' });
    }

    const [existing] = await db
      .select()
      .from(globalChatMessages)
      .where(eq(globalChatMessages.id, msgId));
    if (!existing) {
      return res.status(404).json({ error: 'Message not found.' });
    }

    const isModerator = user.role === 'OWNER' || user.role === 'SUB_OWNER';
    if (existing.userId !== user.id && !isModerator) {
      return res.status(403).json({ error: 'You cannot delete this message.' });
    }

    await db.delete(globalChatMessages).where(eq(globalChatMessages.id, msgId));
    broadcastGlobalChatDelete(msgId);
    return res.json({ ok: true });
  } catch (error) {
    console.error('Delete chat message error:', error);
    return res.status(500).json({ error: 'Unable to delete chat message.' });
  }
});

export default router;
