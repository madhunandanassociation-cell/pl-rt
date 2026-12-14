import express from 'express';

export function createHealthRouter({ presence, apps }) {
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
    });
  });

  return router;
}
