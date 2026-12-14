/**
 * Presence is keyed by internal room id. Adapters decide room naming:
 *   - generic apps: `${appId}:room:${room}`
 *   - powerloop:    `powerloop:team:${teamId}`
 *
 * A member with N sockets counts once; counts are exposed per room so each
 * protocol can emit its own presence event shape.
 */
export function createPresence() {
  const rooms = new Map();
  const socketRooms = new Map();

  function ensure(roomKey) {
    if (!rooms.has(roomKey)) {
      rooms.set(roomKey, { sockets: new Set(), members: new Map() });
    }
    return rooms.get(roomKey);
  }

  function roomKeyFor(appId, room) {
    return `${appId}:room:${room}`;
  }

  function join(socket, roomKey, memberId) {
    const room = ensure(roomKey);
    room.sockets.add(socket.id);

    if (!socketRooms.has(socket.id)) socketRooms.set(socket.id, new Set());
    socketRooms.get(socket.id).add(roomKey);

    if (memberId) {
      room.members.set(memberId, (room.members.get(memberId) || 0) + 1);
    }

    socket.join(roomKey);
  }

  function leave(socket, roomKey) {
    const joined = socketRooms.get(socket.id);
    if (!joined || !joined.has(roomKey)) return false;

    joined.delete(roomKey);
    if (joined.size === 0) socketRooms.delete(socket.id);

    socket.leave(roomKey);

    const room = rooms.get(roomKey);
    if (!room) return true;
    room.sockets.delete(socket.id);

    const memberId = socket.rtAuth?.memberId;
    if (memberId) {
      const remaining = (room.members.get(memberId) || 1) - 1;
      if (remaining <= 0) room.members.delete(memberId);
      else room.members.set(memberId, remaining);
    }

    if (room.sockets.size === 0) rooms.delete(roomKey);
    return true;
  }

  function keysFor(socketId) {
    return Array.from(socketRooms.get(socketId) || []);
  }

  function leaveAll(socket) {
    for (const roomKey of keysFor(socket.id)) leave(socket, roomKey);
  }

  function counts(roomKey) {
    const room = rooms.get(roomKey);
    if (!room) return { sockets: 0, online: 0, members: [] };
    return {
      sockets: room.sockets.size,
      online: room.members.size,
      members: Array.from(room.members.keys()),
    };
  }

  function isMemberOnline(roomKey, memberId) {
    return !!rooms.get(roomKey)?.members.has(memberId);
  }

  function stats() {
    let sockets = 0;
    let members = 0;
    for (const room of rooms.values()) {
      sockets += room.sockets.size;
      members += room.members.size;
    }
    return { rooms: rooms.size, sockets, members };
  }

  return {
    roomKeyFor,
    join,
    leave,
    leaveAll,
    keysFor,
    counts,
    isMemberOnline,
    stats,
  };
}
