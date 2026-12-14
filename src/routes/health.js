import express from 'express';

export function createHealthRouter({ presence, apps, basePath = '' }) {
  const router = express.Router();

  router.get('/healthz', (req, res) => {
    const counts = presence.stats();
    res.json({
      ok: true,
      uptimeSec: Math.round(process.uptime()),
      apps: apps.size,
      rooms: counts.rooms,
      sockets: counts.sockets,
      members: counts.members,
      basePath: basePath || '/',
      notifyMounts: basePath ? [`${basePath}/app`, '/app'] : ['/app'],
      release: 'multi-app-v1',
    });
  });

  return router;
}
