import type { Server as HttpServer } from 'node:http';
import { eq } from 'drizzle-orm';
import { WebSocket, WebSocketServer } from 'ws';
import { db } from '../db/index.ts';
import { users } from '../db/schema.ts';
import { verifySessionToken } from './crypto.ts';

interface MarketClientMeta {
  userId: number;
}

const marketClients = new Map<WebSocket, MarketClientMeta>();

function safeSend(ws: WebSocket, payload: unknown) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

export function broadcastMarketTick(assetsPayload: unknown) {
  for (const ws of marketClients.keys()) {
    safeSend(ws, { type: 'market:tick', assets: assetsPayload });
  }
}

export function notifyUserPredictionSettled(userId: number, prediction: unknown) {
  for (const [ws, meta] of marketClients.entries()) {
    if (meta.userId === userId) {
      safeSend(ws, { type: 'market:prediction_settled', prediction });
    }
  }
}

export function attachMarketWebSocketServer(server: HttpServer) {
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (request, socket, head) => {
    const reqUrl = request.url || '';
    const pathname = reqUrl.split('?')[0];
    if (pathname !== '/ws/market') {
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
          marketClients.set(ws, { userId: user.id });
          safeSend(ws, { type: 'auth:ok', userId: user.id });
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
        // ignore malformed frames
      }
    });

    ws.on('close', () => {
      clearTimeout(authTimeout);
      marketClients.delete(ws);
    });
  });

  return wss;
}
