import type { Server as HttpServer } from 'node:http';
import { eq } from 'drizzle-orm';
import { WebSocket, WebSocketServer } from 'ws';
import { db } from '../db/index.ts';
import { users } from '../db/schema.ts';
import { verifySessionToken } from './crypto.ts';

interface ChatClientMeta {
  userId: number;
  username: string;
}

const chatClients = new Map<WebSocket, ChatClientMeta>();

export function getGlobalChatOnlineCount(): number {
  const uniqueUsers = new Set<number>();
  for (const meta of chatClients.values()) {
    uniqueUsers.add(meta.userId);
  }
  return uniqueUsers.size;
}

function safeSend(ws: WebSocket, payload: unknown) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

export function broadcastChatPresence() {
  const onlineCount = getGlobalChatOnlineCount();
  for (const ws of chatClients.keys()) {
    safeSend(ws, { type: 'chat:presence', onlineCount });
  }
}

export function broadcastGlobalChatMessage(messagePayload: unknown) {
  for (const ws of chatClients.keys()) {
    safeSend(ws, { type: 'chat:message', message: messagePayload });
  }
}

export function broadcastGlobalChatDelete(messageId: number) {
  for (const ws of chatClients.keys()) {
    safeSend(ws, { type: 'chat:deleted', messageId });
  }
}

export function attachChatWebSocketServer(server: HttpServer) {
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (request, socket, head) => {
    const reqUrl = request.url || '';
    const pathname = reqUrl.split('?')[0];
    if (pathname !== '/ws/chat') {
      return;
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
        const msg = JSON.parse(raw.toString()) as { type?: string; token?: string };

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
          if (!user || user.status !== 'ACTIVE') {
            ws.close(4003, 'Active account required');
            return;
          }

          authed = true;
          clearTimeout(authTimeout);
          chatClients.set(ws, { userId: user.id, username: user.username });
          safeSend(ws, {
            type: 'auth:ok',
            userId: user.id,
            onlineCount: getGlobalChatOnlineCount(),
          });
          broadcastChatPresence();
          return;
        }

        if (!authed) {
          ws.close(4001, 'Not authenticated');
          return;
        }

        if (msg.type === 'ping') {
          safeSend(ws, { type: 'pong' });
        }
      } catch {
        // Ignore malformed frames
      }
    });

    ws.on('close', () => {
      clearTimeout(authTimeout);
      if (chatClients.delete(ws)) {
        broadcastChatPresence();
      }
    });
  });

  return wss;
}
