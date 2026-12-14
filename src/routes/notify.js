import express from 'express';
import { log } from '../log.js';
import { cleanName } from '../names.js';
import { secretMatches } from '../secret.js';

/**
 * Generic notify bridge for every registered app:
 *
 *   POST /app/notify/:app
 *   header: x-rt-notify-secret: <RT_NOTIFY_SECRET_<APP>>
 *   body:   { room?, event, data?, by?, suppressIfOnline? }
 *
 * Emits `rt:event` to that app's room only. Apps are fully isolated by their
 * own secret and by the room namespace.
 */
export function createGenericNotifyRouter({ apps, presence }) {
  const router = express.Router();

  router.post('/notify/:appId', (req, res) => {
    const appId = String(req.params.appId || '').toLowerCase();
    const app = apps.get(appId);
    if (!app) {
      return res.status(404).json({ success: false, message: 'Unknown app' });
    }
    if (!app.notifySecret) {
      return res.status(503).json({ success: false, message: 'Notify bridge is not configured for this app' });
    }
    if (!secretMatches(req.get('x-rt-notify-secret'), app.notifySecret)) {
      return res.status(401).json({ success: false, message: 'Unauthorized' });
    }

    const body = req.body || {};
    const room = cleanName(body.room || 'default');
    if (!room) {
      return res.status(400).json({ success: false, message: 'Invalid room' });
    }
    const event = cleanName(body.event);
    if (!event) {
      return res.status(400).json({ success: false, message: 'Invalid event' });
    }

    const by = String(body.by || '');
    const data = body.data && typeof body.data === 'object' ? body.data : {};
    const roomKey = presence.roomKeyFor(appId, room);

    if (body.suppressIfOnline && by && presence.isMemberOnline(roomKey, by)) {
      log('rt-notify-suppressed', { appId, room, event, by });
      return res.json({ success: true, broadcast: false });
    }

    const io = req.app.locals.io;
    if (io) {
      io.to(roomKey).emit('rt:event', {
        app: appId,
        room,
        event,
        data,
        by,
        at: new Date().toISOString(),
      });
    }
    log('rt-notify', { appId, room, event, by });
    return res.json({ success: true, broadcast: true });
  });

  return router;
}
