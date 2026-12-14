import { log } from './log.js';
import { sanitizePayload } from './payload.js';
import { roomOf } from './presence.js';

export function broadcastFileUpdated(io, teamId, updatedBy, rawPayload, presence) {
  const payload = sanitizePayload(rawPayload);
  const event = {
    teamId,
    updatedBy,
    timestamp: new Date().toISOString(),
    ...payload,
  };
  io.to(roomOf(teamId)).emit('powerloop:file-updated', event);
  log('broadcast', {
    teamId,
    updatedBy,
    flags: Object.keys(payload),
    sockets: presence ? presence.getTeamSocketCount(teamId) : 0,
  });
}

export function registerSocketHandlers(io, presence) {
  io.on('connection', (socket) => {
    const volunteerId = socket.powerLoopAuth?.volunteerId || '';
    if (!volunteerId) return;

    let currentTeamId = null;
    log('connect', { socketId: socket.id, volunteerId });

    socket.on('powerloop:subscribe', (payload = {}) => {
      const teamId = String(payload?.teamId || '').trim();
      if (!teamId) {
        socket.emit('powerloop:error', { code: 'INVALID_TEAM', message: 'teamId required' });
        return;
      }
      if (currentTeamId) presence.leave(io, socket, currentTeamId);
      currentTeamId = teamId;
      presence.join(io, socket, teamId);
      socket.emit('powerloop:subscribed', {
        teamId,
        socketCount: presence.getTeamSocketCount(teamId),
        online: presence.getOnlineCount(teamId),
        volunteers: presence.getOnlineVolunteers(teamId),
      });
      log('subscribe', { volunteerId, teamId });
    });

    socket.on('powerloop:unsubscribe', () => {
      if (!currentTeamId) return;
      presence.leave(io, socket, currentTeamId);
      currentTeamId = null;
      log('unsubscribe', { volunteerId });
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
      io.to(roomOf(currentTeamId)).emit('powerloop:pull-request', {
        teamId: currentTeamId,
        requestedBy: volunteerId,
        timestamp: new Date().toISOString(),
      });
      log('pull-request', { volunteerId, teamId: currentTeamId });
    });

    socket.on('disconnect', (reason) => {
      if (currentTeamId) presence.leave(io, socket, currentTeamId);
      log('disconnect', { socketId: socket.id, volunteerId, reason });
    });
  });
}
