import { log } from './log.js';
import { cleanName } from './names.js';

/**
 * Generic multi-app protocol. Any authenticated app can use it, isolated to
 * its own namespace:
 *
 *   C->S  rt:subscribe { room }
 *   S->C  rt:subscribed { app, room, sockets, online, members }
 *   S->C  rt:presence   { app, room, sockets, online, members }
 *   C->S  rt:unsubscribe { room }
 *   S->C  rt:event      { app, room, event, data, by, at }
 *   S->C  rt:error      { code, message }
 *
 * Server-initiated rt:event messages come from POST /app/notify/:app.
 */
export function registerGenericHandlers(io, presence) {
  io.on('connection', (socket) => {
    const auth = socket.rtAuth;
    if (!auth) return;

    const appId = auth.appId;
    const memberId = auth.memberId;
    const subscribed = new Set();

    socket.on('rt:subscribe', (payload = {}) => {
      const room = cleanName(payload?.room);
      if (!room) {
        socket.emit('rt:error', { code: 'INVALID_ROOM', message: 'room required (1-64 chars: A-Z a-z 0-9 . _ : -)' });
        return;
      }
      const roomKey = presence.roomKeyFor(appId, room);
      subscribed.add(room);
      presence.join(socket, roomKey, memberId);

      const counts = presence.counts(roomKey);
      socket.emit('rt:subscribed', { app: appId, room, ...counts });
      io.to(roomKey).emit('rt:presence', { app: appId, room, ...counts });
      log('rt-subscribe', { appId, room, memberId });
    });

    socket.on('rt:unsubscribe', (payload = {}) => {
      const room = cleanName(payload?.room);
      if (!room) return;
      subscribed.delete(room);
      const roomKey = presence.roomKeyFor(appId, room);
      presence.leave(socket, roomKey);
      const counts = presence.counts(roomKey);
      io.to(roomKey).emit('rt:presence', { app: appId, room, ...counts });
      log('rt-unsubscribe', { appId, room, memberId });
    });

    socket.on('disconnect', () => {
      for (const room of subscribed) {
        const roomKey = presence.roomKeyFor(appId, room);
        presence.leave(socket, roomKey);
        const counts = presence.counts(roomKey);
        io.to(roomKey).emit('rt:presence', { app: appId, room, ...counts });
      }
      subscribed.clear();
      log('rt-disconnect', { appId, memberId, socketId: socket.id });
    });
  });
}
