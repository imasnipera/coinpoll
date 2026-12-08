import type { Server as HttpServer } from 'node:http';
import { eq } from 'drizzle-orm';
import { WebSocket, WebSocketServer } from 'ws';
import { db } from '../db/index.ts';
import { users } from '../db/schema.ts';
import { isAtLeast13, verifySessionToken } from './crypto.ts';

interface ArenaClientMeta {
  userId: number;
  username: string;
  subscribedMatchId: number | null;
}

const arenaClients = new Map<WebSocket, ArenaClientMeta>();

export function getArenaOnlineCount(): number {
  const uniqueUsers = new Set<number>();
  for (const meta of arenaClients.values()) {
    uniqueUsers.add(meta.userId);
  }
  return uniqueUsers.size;
}

function safeSend(ws: WebSocket, payload: unknown) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

export function broadcastArenaPresence() {
  const onlineCount = getArenaOnlineCount();
  for (const ws of arenaClients.keys()) {
    safeSend(ws, { type: 'arena:presence', onlineCount });
  }
}

export function broadcastLobbyUpdate() {
  const onlineCount = getArenaOnlineCount();
  for (const ws of arenaClients.keys()) {
    safeSend(ws, { type: 'arena:lobby_update', onlineCount });
  }
}

export function broadcastMatchUpdate(
  matchId: number,
  buildPayloadForViewer: (viewerUserId: number) => unknown,
) {
  for (const [ws, meta] of arenaClients.entries()) {
    if (meta.subscribedMatchId === matchId) {
      safeSend(ws, {
        type: 'arena:match_update',
        matchId,
        match: buildPayloadForViewer(meta.userId),
      });
    }
  }
}

export function attachArenaWebSocketServer(server: HttpServer) {
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (request, socket, head) => {
    const reqUrl = request.url || '';
    const pathname = reqUrl.split('?')[0];
    if (pathname !== '/ws/arena') {
      return; // Leave other upgrade paths (if any) untouched
    }

    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit('connection', ws, request);
    });
  });

  wss.on('connection', (ws) => {
    let authed = false;

    const authTimeout = setTimeout(() => {
      if (!authed) {
        ws.close(4001, 'Authentication timeout');
      }
    }, 8000);

    ws.on('message', async (raw) => {
      try {
        const msg = JSON.parse(raw.toString()) as {
          type?: string;
          token?: string;
          matchId?: number | null;
        };

        if (msg.type === 'auth') {
          if (typeof msg.token !== 'string' || !msg.token) {
            ws.close(4001, 'Missing token');
            return;
          }
          const session = verifySessionToken(msg.token);
          if (!session) {
            ws.close(4001, 'Invalid session');
            return;
          }

          const [user] = await db.select().from(users).where(eq(users.id, session.userId));
          if (
            !user ||
            user.status !== 'ACTIVE' ||
            !isAtLeast13(user.dateOfBirth).valid
          ) {
            ws.close(4003, 'Verified account required');
            return;
          }

          authed = true;
          clearTimeout(authTimeout);
          arenaClients.set(ws, {
            userId: user.id,
            username: user.username,
            subscribedMatchId: null,
          });
          safeSend(ws, {
            type: 'auth:ok',
            userId: user.id,
            onlineCount: getArenaOnlineCount(),
          });
          broadcastArenaPresence();
          return;
        }

        if (!authed) {
          ws.close(4001, 'Not authenticated');
          return;
        }

        const meta = arenaClients.get(ws);
        if (!meta) return;

        if (msg.type === 'subscribe') {
          meta.subscribedMatchId =
            typeof msg.matchId === 'number' && Number.isInteger(msg.matchId) ? msg.matchId : null;
        } else if (msg.type === 'ping') {
          safeSend(ws, { type: 'pong' });
        }
      } catch {
        // Ignore malformed frames
      }
    });

    ws.on('close', () => {
      clearTimeout(authTimeout);
      if (arenaClients.delete(ws)) {
        broadcastArenaPresence();
      }
    });
  });

  return wss;
}
