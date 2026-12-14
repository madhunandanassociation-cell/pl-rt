import express from 'express';
import { log } from '../log.js';
import { secretMatches } from '../secret.js';
import { broadcastFileUpdated } from '../socket.js';

export function createPowerLoopNotifyRouter({ notifySecret, presence, teamIdDefault }) {
  const router = express.Router();

  router.post('/powerloop/notify', (req, res) => {
    if (!notifySecret) {
      return res.status(503).json({ success: false, message: 'Notify bridge is not configured' });
    }
    if (!secretMatches(req.get('x-powerloop-notify-secret'), notifySecret)) {
      return res.status(401).json({ success: false, message: 'Unauthorized' });
    }

    const body = req.body || {};
    const updatedBy = String(body.updatedBy || '');
    if (!updatedBy) {
      return res.status(400).json({ success: false, message: 'Missing updatedBy' });
    }

    const teamId = String(body.teamId || '').trim() || teamIdDefault;

    if (presence.isVolunteerOnline(teamId, updatedBy)) {
      log('notify-suppressed', { teamId, updatedBy });
      return res.json({ success: true, broadcast: false });
    }

    const io = req.app.locals.io;
    broadcastFileUpdated(io, teamId, updatedBy, body.payload, presence);
    return res.json({ success: true, broadcast: true });
  });

  return router;
}
