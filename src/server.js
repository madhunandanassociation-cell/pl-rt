import http from 'node:http';
import { Server } from 'socket.io';
import { createApp, corsOptions } from './app.js';
import { createSocketAuth } from './auth.js';
import { loadConfig, SOCKET_PATH } from './config.js';
import { log } from './log.js';
import { createPresence } from './presence.js';
import { registerSocketHandlers } from './socket.js';

export function createRealtimeServer(config = loadConfig()) {
  const presence = createPresence();
  const app = createApp(config, presence);
  const httpServer = http.createServer(app);

  const io = new Server(httpServer, {
    path: SOCKET_PATH,
    cors: corsOptions(config),
    maxHttpBufferSize: 64 * 1024,
  });
  io.use(createSocketAuth(config.jwtSecret));
  app.locals.io = io;
  registerSocketHandlers(io, presence);

  return { app, httpServer, io, presence, config };
}

export function start() {
  const config = loadConfig();

  if (!config.jwtSecret) {
    console.error('PL_REALTIME_JWT_SECRET is required.');
    process.exit(1);
  }
  if (!config.notifySecret) {
    log('warn', { message: 'PL_POWERLOOP_NOTIFY_SECRET is empty — notify endpoints will return 503.' });
  }

  const server = createRealtimeServer(config);
  server.httpServer.listen(config.port, () => {
    log('listening', {
      port: config.port,
      node: process.version,
      socketPath: SOCKET_PATH,
      nodeEnv: config.nodeEnv,
    });
  });

  const shutdown = (signal) => {
    log('shutdown', { signal });
    server.io.close();
    server.httpServer.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));

  return server;
}
