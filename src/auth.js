import jwt from 'jsonwebtoken';

function bearer(header) {
  const match = String(header || '').match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : '';
}

function authError(message, status, code) {
  const error = new Error(message);
  error.data = { status, code };
  return error;
}

export function createSocketAuth(jwtSecret) {
  return (socket, next) => {
    if (!jwtSecret) {
      return next(authError('Realtime is not available right now.', 503, 'AUTH_UNAVAILABLE'));
    }

    const handshakeAuth = socket.handshake.auth && typeof socket.handshake.auth.token === 'string'
      ? socket.handshake.auth.token
      : '';
    const token = handshakeAuth || bearer(socket.handshake.headers.authorization);

    try {
      const payload = jwt.verify(token, jwtSecret, { algorithms: ['HS256'] });
      if (payload.user_type !== 'powerloop') throw new Error('Not a Power Loop token.');
      const volunteerId = String(payload.sub || '');
      if (!volunteerId) throw new Error('Missing volunteer id.');
      socket.powerLoopAuth = {
        volunteerId,
        name: String(payload.name || ''),
        payload,
      };
      return next();
    } catch {
      return next(authError('Please sign in again to continue.', 401, 'AUTH_REQUIRED'));
    }
  };
}
