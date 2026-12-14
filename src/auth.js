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

/**
 * Verifies a socket JWT against every configured app secret (small registry,
 * so a linear scan is fine) and tags the socket with its app + member.
 *
 * Accepted token shapes:
 *   - Power Loop (legacy, wire-compatible):
 *       { sub: "<volunteerId>", name, user_type: "powerloop" }
 *   - Generic apps:
 *       { sub: "<memberId>", name?, app?: "<appId>" }
 *
 * A token is only accepted for the app whose secret verified it; an explicit
 * `app` claim must match that app. Cross-app tokens are rejected.
 */
export function createSocketAuth(apps) {
  return (socket, next) => {
    if (!apps || apps.size === 0) {
      return next(authError('Realtime is not available right now.', 503, 'AUTH_UNAVAILABLE'));
    }

    const handshakeAuth = socket.handshake.auth && typeof socket.handshake.auth.token === 'string'
      ? socket.handshake.auth.token
      : '';
    const token = handshakeAuth || bearer(socket.handshake.headers.authorization);

    for (const app of apps.values()) {
      let payload;
      try {
        payload = jwt.verify(token, app.jwtSecret, { algorithms: ['HS256'] });
      } catch {
        continue;
      }

      if (payload.user_type === 'powerloop') {
        if (app.id !== 'powerloop') {
          return next(authError('Please sign in again to continue.', 401, 'AUTH_REQUIRED'));
        }
      } else {
        // Generic app tokens must declare their app; this also stops unrelated
        // JWTs signed with the same secret (e.g. chat tokens) from being read
        // as realtime member tokens.
        if (!payload.app || String(payload.app) !== app.id) {
          return next(authError('Please sign in again to continue.', 401, 'AUTH_REQUIRED'));
        }
      }

      const memberId = String(payload.sub || '');
      if (!memberId) {
        return next(authError('Please sign in again to continue.', 401, 'AUTH_REQUIRED'));
      }

      socket.rtAuth = {
        appId: app.id,
        memberId,
        name: String(payload.name || ''),
        payload,
      };
      return next();
    }

    return next(authError('Please sign in again to continue.', 401, 'AUTH_REQUIRED'));
  };
}
