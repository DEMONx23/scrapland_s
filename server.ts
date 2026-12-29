import 'dotenv/config';
import express from 'express';
import http from 'http';
import path from 'path';
import { Server, matchMaker } from 'colyseus';
import { WebSocketTransport } from '@colyseus/ws-transport';
import { GameRoom } from './server/rooms/GameRoom';
import { closeWorldDb } from './server/db';

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production' || process.argv.includes('--prod');

async function startServer() {
  const app = express();
  app.use(express.json());

  const httpServer = http.createServer(app);

  const gameServer = new Server({
    transport: new WebSocketTransport({
      server: httpServer,
    }),
  });

  // Shared persistent multiplayer world room, filtered by privateRoomId
  gameServer.define('world', GameRoom).filterBy(['privateRoomId']);

  app.get('/api/health', async (_req, res) => {
    try {
      const rooms = await matchMaker.query({ name: 'world' });
      const onlinePlayers = rooms.reduce((acc, r) => acc + (r.clients || 0), 0);
      res.json({
        ok: true,
        room: 'world',
        onlinePlayers,
        storage: 'world.db',
      });
    } catch {
      res.json({ ok: true, room: 'world', onlinePlayers: 0, storage: 'world.db' });
    }
  });

  if (IS_PROD) {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  await gameServer.listen(PORT, '0.0.0.0');
  console.log(`[Wildreach] Express + Colyseus server listening on http://0.0.0.0:${PORT} (room: "world")`);

  const shutdown = async () => {
    console.log('[Wildreach] Shutting down server and flushing world.db...');
    try {
      await gameServer.gracefullyShutdown(false);
    } catch {
      // ignore shutdown race
    }
    closeWorldDb();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

startServer().catch((err) => {
  console.error('[Wildreach] Fatal server startup error:', err);
  closeWorldDb();
  process.exit(1);
});
