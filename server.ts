import 'dotenv/config';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cookieParser from 'cookie-parser';
import { attachArenaWebSocketServer } from './src/server/arena-ws.ts';
import { startBotEngineLoop } from './src/server/bot-engine.ts';
import { attachChatWebSocketServer } from './src/server/chat-ws.ts';
import { startMarketSimulatorLoop } from './src/server/market-engine.ts';
import { attachMarketWebSocketServer } from './src/server/market-ws.ts';
import { initDatabaseMiddleware, optionalAuth } from './src/server/middleware.ts';
import adminRoutes from './src/server/routes/admin.ts';
import arenaRoutes from './src/server/routes/arena.ts';
import authRoutes from './src/server/routes/auth.ts';
import chatRoutes from './src/server/routes/chat.ts';
import cryptoWalletRoutes from './src/server/routes/crypto-wallet.ts';
import marketRoutes from './src/server/routes/market.ts';
import pollRoutes from './src/server/routes/polls.ts';
import polymarketRoutes from './src/server/routes/polymarket.ts';
import giveawayRoutes from './src/server/routes/giveaway.ts';
import friendsRoutes from './src/server/routes/friends.ts';
import shopRoutes from './src/server/routes/shop.ts';
import userBotsRoutes from './src/server/routes/user-bots.ts';
import walletRoutes from './src/server/routes/wallet.ts';
import { startUserBotEngineLoop } from './src/server/user-bot-engine.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  const app = express();
  const PORT = Number(process.env.PORT || 3000);

  app.set('trust proxy', 1);
  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', service: 'coinpoll' });
  });

  // Lazy database initialization + authentication context on all /api routes
  app.use('/api', initDatabaseMiddleware, optionalAuth);
  app.use('/api', authRoutes);
  app.use('/api', pollRoutes);
  app.use('/api', friendsRoutes);
  app.use('/api', walletRoutes);
  app.use('/api', adminRoutes);
  app.use('/api', arenaRoutes);
  app.use('/api', chatRoutes);
  app.use('/api', cryptoWalletRoutes);
  app.use('/api', marketRoutes);
  app.use('/api', polymarketRoutes);
  app.use('/api', shopRoutes);
  app.use('/api', userBotsRoutes);
  app.use('/api', giveawayRoutes);
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    const indexHtmlPath = path.join(distDir, 'index.html');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      if (!fs.existsSync(indexHtmlPath)) {
        return res.status(503).send('Application build is not ready. Run npm run build first.');
      }
      return res.sendFile(indexHtmlPath);
    });
  }

  const server = http.createServer(app);
  attachArenaWebSocketServer(server);
  attachChatWebSocketServer(server);
  attachMarketWebSocketServer(server);

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`CoinPoll server listening on port ${PORT}`);
    startMarketSimulatorLoop();
    startBotEngineLoop();
    startUserBotEngineLoop();
  });
}

startServer();
