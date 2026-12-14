import express from 'express';
import { log } from '../log.js';
import { roomOf } from '../presence.js';
import { secretMatches } from '../secret.js';

export function createAiNotifyRouter({ aiNotifySecret, teamIdDefault }) {
  const router = express.Router();

  router.post('/ai/notify', (req, res) => {
    if (!aiNotifySecret) {
      return res.status(503).json({ success: false, message: 'AI notify bridge is not configured' });
    }
    if (!secretMatches(req.get('x-ai-notify-secret'), aiNotifySecret)) {
      return res.status(401).json({ success: false, message: 'Unauthorized' });
    }

    const body = req.body || {};
    const volunteerId = String(body.volunteerId || '');
    const chatId = String(body.chatId || '');
    if (!volunteerId || !chatId) {
      return res.status(400).json({ success: false, message: 'Missing volunteerId or chatId' });
    }

    const teamId = String(body.teamId || '').trim() || teamIdDefault;
    const payload = {
      volunteerId,
      chatId,
      text: String(body.text || ''),
      status: String(body.status || 'writing'),
      updatedAt: String(body.updatedAt || ''),
    };

    const io = req.app.locals.io;
    if (io) {
      io.in(roomOf(teamId)).fetchSockets()
        .then((sockets) => {
          let delivered = 0;
          for (const socket of sockets) {
            if (socket.powerLoopAuth && socket.powerLoopAuth.volunteerId === volunteerId) {
              socket.emit('ai:update', payload);
              delivered += 1;
            }
          }
          log('ai-notify', { teamId, volunteerId, chatId, status: payload.status, delivered });
        })
        .catch(() => {});
    }

    return res.json({ success: true });
  });

  return router;
}
