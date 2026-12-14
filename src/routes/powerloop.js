import express from 'express';
import { log } from '../log.js';
import { broadcastFileUpdated } from '../powerloop.js';
import { powerloopRoomKey } from '../powerloop.js';
import { secretMatches } from '../secret.js';

/**
 * Power Loop compatibility bridges (legacy URLs kept while its PHP deployment
 * migrates from api.mboard.in):
 *
 *   POST /app/powerloop/notify   (x-powerloop-notify-secret)
 *   POST /app/ai/notify          (x-ai-notify-secret)
 */
export function createPowerLoopNotifyRouter({ app, presence, teamIdDefault }) {
  const router = express.Router();

  router.post('/powerloop/notify', (req, res) => {
    if (!app.notifySecret) {
      return res.status(503).json({ success: false, message: 'Notify bridge is not configured' });
    }
    if (!secretMatches(req.get('x-powerloop-notify-secret'), app.notifySecret)) {
      return res.status(401).json({ success: false, message: 'Unauthorized' });
    }

    const body = req.body || {};
    const updatedBy = String(body.updatedBy || '');
    if (!updatedBy) {
      return res.status(400).json({ success: false, message: 'Missing updatedBy' });
    }

    const teamId = String(body.teamId || '').trim() || teamIdDefault;
    if (presence.isMemberOnline(powerloopRoomKey(teamId), updatedBy)) {
      log('powerloop-notify-suppressed', { teamId, updatedBy });
      return res.json({ success: true, broadcast: false });
    }

    const io = req.app.locals.io;
    broadcastFileUpdated(io, teamId, updatedBy, body.payload, presence);
    return res.json({ success: true, broadcast: true });
  });

  return router;
}

export function createPowerLoopAiRouter({ app, teamIdDefault }) {
  const router = express.Router();

  router.post('/ai/notify', (req, res) => {
    if (!app.aiNotifySecret) {
      return res.status(503).json({ success: false, message: 'AI notify bridge is not configured' });
    }
    if (!secretMatches(req.get('x-ai-notify-secret'), app.aiNotifySecret)) {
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
      io.in(powerloopRoomKey(teamId)).fetchSockets()
        .then((sockets) => {
          let delivered = 0;
          for (const socket of sockets) {
            if (socket.rtAuth && socket.rtAuth.appId === 'powerloop' && socket.rtAuth.memberId === volunteerId) {
              socket.emit('ai:update', payload);
              delivered += 1;
            }
          }
          log('powerloop-ai-notify', { teamId, volunteerId, chatId, status: payload.status, delivered });
        })
        .catch(() => {});
    }

    return res.json({ success: true });
  });

  return router;
}
