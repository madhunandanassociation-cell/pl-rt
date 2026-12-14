import express from 'express';

export function createHealthRouter({ presence }) {
  const router = express.Router();

  router.get('/healthz', (req, res) => {
    const counts = presence.stats();
    res.json({
      ok: true,
      uptimeSec: Math.round(process.uptime()),
      sockets: counts.sockets,
      volunteers: counts.volunteers,
    });
  });

  return router;
}
