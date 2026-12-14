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

  app.use(base || '/', createHealthRouter({ presence, apps }));
  if (base) app.use('/', createHealthRouter({ presence, apps }));
  app.use(`${base}/app`, createGenericNotifyRouter({ apps, presence }));

  const powerloop = apps.get('powerloop');
  if (powerloop) {
    app.use(`${base}/app`, createPowerLoopNotifyRouter({
      app: powerloop,
      presence,
      teamIdDefault: config.teamIdDefault,
    }));
    app.use(`${base}/app`, createPowerLoopAiRouter({
      app: powerloop,
      teamIdDefault: config.teamIdDefault,
    }));
  }

  app.use((req, res) => {
    res.status(404).json({ success: false, message: 'Route not found' });
  });

  return app;
}
