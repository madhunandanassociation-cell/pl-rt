export const roomOf = (teamId) => `powerloop:team:${teamId}`;

export function createPresence() {
  const teamSockets = new Map();
  const teamVolunteers = new Map();

  function getTeamSocketCount(teamId) {
    return teamSockets.get(teamId)?.size || 0;
  }

  function getOnlineCount(teamId) {
    return teamVolunteers.get(teamId)?.size || 0;
  }

  function getOnlineVolunteers(teamId) {
    return Array.from(teamVolunteers.get(teamId)?.keys() || []);
  }

  function isVolunteerOnline(teamId, volunteerId) {
    return !!teamVolunteers.get(teamId)?.has(volunteerId);
  }

  function broadcastOnline(io, teamId) {
    io.to(roomOf(teamId)).emit('powerloop:online-count', {
      teamId,
      online: getOnlineCount(teamId),
      volunteers: getOnlineVolunteers(teamId),
    });
  }

  function join(io, socket, teamId) {
    socket.join(roomOf(teamId));
    if (!teamSockets.has(teamId)) teamSockets.set(teamId, new Set());
    teamSockets.get(teamId).add(socket.id);

    const volunteerId = socket.powerLoopAuth?.volunteerId;
    if (volunteerId) {
      if (!teamVolunteers.has(teamId)) teamVolunteers.set(teamId, new Map());
      const counts = teamVolunteers.get(teamId);
      counts.set(volunteerId, (counts.get(volunteerId) || 0) + 1);
    }
    broadcastOnline(io, teamId);
  }

  function leave(io, socket, teamId) {
    socket.leave(roomOf(teamId));
    const sockets = teamSockets.get(teamId);
    if (sockets) {
      sockets.delete(socket.id);
      if (sockets.size === 0) teamSockets.delete(teamId);
    }

    const volunteerId = socket.powerLoopAuth?.volunteerId;
    const counts = teamVolunteers.get(teamId);
    if (volunteerId && counts) {
      const remaining = (counts.get(volunteerId) || 1) - 1;
      if (remaining <= 0) counts.delete(volunteerId);
      else counts.set(volunteerId, remaining);
      if (counts.size === 0) teamVolunteers.delete(teamId);
    }
    broadcastOnline(io, teamId);
  }

  function stats() {
    let sockets = 0;
    let volunteers = 0;
    for (const set of teamSockets.values()) sockets += set.size;
    for (const map of teamVolunteers.values()) volunteers += map.size;
    return { sockets, volunteers };
  }

  return {
    join,
    leave,
    broadcastOnline,
    getTeamSocketCount,
    getOnlineCount,
    getOnlineVolunteers,
    isVolunteerOnline,
    stats,
  };
}
