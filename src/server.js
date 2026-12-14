import http from 'node:http';
import { Server } from 'socket.io';
import { createApp, corsOptions } from './app.js';
import { loadApps } from './apps.js';
import { createSocketAuth } from './auth.js';
import { loadConfig, socketPathFor } from './config.js';
import { registerGenericHandlers } from './generic.js';
import { log } from './log.js';
import { registerPowerLoopHandlers } from './powerloop.js';
import { createPresence } from './presence.js';

export function createRealtimeServer(config, apps) {
  const presence = createPresence();
  const app = createApp(config, presence, apps);
  const httpServer = http.createServer(app);
  const socketPath = socketPathFor(config.basePath || '');

  const io = new Server(httpServer, {
    path: socketPath,
    cors: corsOptions(config),
    maxHttpBufferSize: 64 * 1024,
  });
  io.use(createSocketAuth(apps));
  app.locals.io = io;

  registerPowerLoopHandlers(io, presence, apps.get('powerloop'));
  registerGenericHandlers(io, presence);
  io.on('connection', (socket) => {
    socket.on('disconnect', () => presence.leaveAll(socket));
  });

  return { app, httpServer, io, presence, apps, config, socketPath };
}

export function start() {
  const config = loadConfig();
  const apps = loadApps();

  if (apps.size === 0) {
    console.error('No apps configured. Set RT_JWT_SECRET_<APP> (or PL_REALTIME_JWT_SECRET for Power Loop).');
    process.exit(1);
  }
  log('apps', { apps: Array.from(apps.keys()) });

  for (const app of apps.values()) {
    if (!app.notifySecret) {
      log('warn', {
        app: app.id,
        message: `RT_NOTIFY_SECRET_${app.id.toUpperCase().replace(/-/g, '_')} is empty — /app/notify/${app.id} will return 503.`,
      });
    }
  }

  const server = createRealtimeServer(config, apps);
  server.httpServer.listen(config.port, () => {
    log('listening', {
      port: config.port,
      node: process.version,
      socketPath: server.socketPath,
      basePath: config.basePath || '/',
      nodeEnv: config.nodeEnv,
      apps: Array.from(apps.keys()),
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
