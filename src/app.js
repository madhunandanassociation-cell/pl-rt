import express from 'express';
import cors from 'cors';
import { createAiNotifyRouter } from './routes/ai.js';
import { createHealthRouter } from './routes/health.js';
import { createPowerLoopNotifyRouter } from './routes/notify.js';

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

export function createApp(config, presence) {
  const app = express();
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    res.set('X-Content-Type-Options', 'nosniff');
    next();
  });
  app.use(cors(corsOptions(config)));
  app.use(express.json({ limit: '64kb' }));

  app.use('/', createHealthRouter({ presence }));
  app.use('/app', createPowerLoopNotifyRouter({
    notifySecret: config.notifySecret,
    presence,
    teamIdDefault: config.teamId,
  }));
  app.use('/app', createAiNotifyRouter({
    aiNotifySecret: config.aiNotifySecret,
    teamIdDefault: config.teamId,
  }));

  app.use((req, res) => {
    res.status(404).json({ success: false, message: 'Route not found' });
  });

  return app;
}
