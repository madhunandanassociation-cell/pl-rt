import { log } from './log.js';
import { sanitizePayload } from './payload.js';

export const POWERLOOP_APP_ID = 'powerloop';
export const powerloopRoomKey = (teamId) => `powerloop:team:${teamId}`;

export function broadcastFileUpdated(io, teamId, updatedBy, rawPayload, presence) {
  const payload = sanitizePayload(rawPayload);
  const event = {
    teamId,
    updatedBy,
    timestamp: new Date().toISOString(),
    ...payload,
  };
  io.to(powerloopRoomKey(teamId)).emit('powerloop:file-updated', event);
  log('powerloop-broadcast', {
    teamId,
    updatedBy,
    flags: Object.keys(payload),
    sockets: presence ? presence.counts(powerloopRoomKey(teamId)).sockets : 0,
  });
}

/**
 * Power Loop wire-compatible adapter. It only handles sockets authenticated
 * for the `powerloop` app; every other app uses the generic rt:* protocol.
 */
export function registerPowerLoopHandlers(io, presence, app) {
  if (!app) return;

  function broadcastOnline(teamId) {
    const counts = presence.counts(powerloopRoomKey(teamId));
    io.to(powerloopRoomKey(teamId)).emit('powerloop:online-count', {
      teamId,
      online: counts.online,
      volunteers: counts.members,
    });
  }

  io.on('connection', (socket) => {
    const auth = socket.rtAuth;
    if (!auth || auth.appId !== POWERLOOP_APP_ID) return;

    const volunteerId = auth.memberId;
    let currentTeamId = null;
    log('powerloop-connect', { socketId: socket.id, volunteerId });

    socket.on('powerloop:subscribe', (payload = {}) => {
      const teamId = String(payload?.teamId || '').trim();
      if (!teamId) {
        socket.emit('powerloop:error', { code: 'INVALID_TEAM', message: 'teamId required' });
        return;
      }
      if (currentTeamId) {
        presence.leave(socket, powerloopRoomKey(currentTeamId));
        broadcastOnline(currentTeamId);
      }
      currentTeamId = teamId;
      presence.join(socket, powerloopRoomKey(teamId), volunteerId);
      broadcastOnline(teamId);

      const counts = presence.counts(powerloopRoomKey(teamId));
      socket.emit('powerloop:subscribed', {
        teamId,
        socketCount: counts.sockets,
        online: counts.online,
        volunteers: counts.members,
      });
      log('powerloop-subscribe', { volunteerId, teamId });
    });

    socket.on('powerloop:unsubscribe', () => {
      if (!currentTeamId) return;
      presence.leave(socket, powerloopRoomKey(currentTeamId));
      broadcastOnline(currentTeamId);
      currentTeamId = null;
      log('powerloop-unsubscribe', { volunteerId });
    });

    socket.on('powerloop:local-save', (payload = {}) => {
      if (!currentTeamId) {
        socket.emit('powerloop:error', { code: 'NOT_SUBSCRIBED', message: 'Subscribe to a team first' });
        return;
      }
      broadcastFileUpdated(io, currentTeamId, volunteerId, payload, presence);
    });

    socket.on('powerloop:request-pull', () => {
      if (!currentTeamId) return;
      io.to(powerloopRoomKey(currentTeamId)).emit('powerloop:pull-request', {
        teamId: currentTeamId,
        requestedBy: volunteerId,
        timestamp: new Date().toISOString(),
      });
      log('powerloop-pull-request', { volunteerId, teamId: currentTeamId });
    });

    socket.on('disconnect', (reason) => {
      if (currentTeamId) {
        presence.leave(socket, powerloopRoomKey(currentTeamId));
        broadcastOnline(currentTeamId);
        currentTeamId = null;
      }
      log('powerloop-disconnect', { socketId: socket.id, volunteerId, reason });
    });
  });
}
