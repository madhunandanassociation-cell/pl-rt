import express from 'express';
import cors from 'cors';
import { createHealthRouter } from './routes/health.js';
import { createGenericNotifyRouter } from './routes/notify.js';
import { createPowerLoopAiRouter, createPowerLoopNotifyRouter } from './routes/powerloop.js';

export function corsOptions(config) {
  return {
    origin(origin, callback) {
      if (!origin) return callback(null, true);
      if (config.allowedOrigins.includes(origin)) return callback(null, true);
      if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) return callback(null, true);
      return callback(null, false);
    },
    credentials: true,
  };
}

export function createApp(config, presence, apps) {
  const app = express();
  const base = config.basePath || '';
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    res.set('X-Content-Type-Options', 'nosniff');
    next();
  });
  app.use(cors(corsOptions(config)));
  app.use(express.json({ limit: '64kb' }));

  app.use(base || '/', createHealthRouter({ presence, apps, basePath: base }));
  if (base) app.use('/', createHealthRouter({ presence, apps, basePath: base }));

  // The hosting proxy strips the mount path for plain HTTP requests while
  // WebSocket upgrades keep it. Mount the HTTP notify routes under BOTH the
  // prefixed and the stripped path so either proxy behaviour works.
  const httpMounts = base ? [`${base}/app`, '/app'] : ['/app'];
  const genericNotify = createGenericNotifyRouter({ apps, presence });
  for (const mount of httpMounts) app.use(mount, genericNotify);

  const powerloop = apps.get('powerloop');
  if (powerloop) {
    const powerloopNotify = createPowerLoopNotifyRouter({
      app: powerloop,
      presence,
      teamIdDefault: config.teamIdDefault,
    });
    const powerloopAi = createPowerLoopAiRouter({
      app: powerloop,
      teamIdDefault: config.teamIdDefault,
    });
    for (const mount of httpMounts) {
      app.use(mount, powerloopNotify);
      app.use(mount, powerloopAi);
    }
  }

  app.use((req, res) => {
    res.status(404).json({ success: false, message: 'Route not found' });
  });

  return app;
}
