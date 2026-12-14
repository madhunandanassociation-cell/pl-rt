/**
 * WebSocket/auth preflight for a deployed realtime service (Power Loop app).
 *
 * Usage:
 *   RT_JWT_SECRET_POWERLOOP=<secret> node tools/preflight.mjs [url]
 *   PL_REALTIME_JWT_SECRET=<secret>  node tools/preflight.mjs [url]
 *
 * Set RT_BASE_PATH when the service is mounted under a path
 * (e.g. RT_BASE_PATH=/rt). Exits non-zero on failure.
 */
import { io } from 'socket.io-client';
import jwt from 'jsonwebtoken';

const url = (process.argv[2] || 'wss://rt.themidwayjourney.org').replace(/\/+$/, '');
const base = (process.env.RT_BASE_PATH || '').replace(/\/+$/, '');
const secret = process.env.RT_JWT_SECRET_POWERLOOP || process.env.PL_REALTIME_JWT_SECRET || '';
if (!secret) {
  console.error('RT_JWT_SECRET_POWERLOOP (or PL_REALTIME_JWT_SECRET) is required.');
  process.exit(2);
}

const token = jwt.sign(
  { sub: 'v-preflight', name: 'Preflight', user_type: 'powerloop' },
  secret,
  { expiresIn: '10m' },
);

const socket = io(url, {
  path: `${base}/app/socket.io`,
  transports: ['websocket'],
  auth: { token },
  reconnection: false,
  timeout: 10000,
});

const timer = setTimeout(() => {
  console.error('FAIL: no connection within 10s (WebSocket blocked or server down).');
  socket.close();
  process.exit(1);
}, 10000);

socket.on('connect', () => {
  console.log(`Connected: ${socket.id} (transport: ${socket.io.engine.transport.name}, path: ${base || ''}/app/socket.io)`);
  socket.emit('powerloop:subscribe', { teamId: 'default' });
});

socket.on('powerloop:subscribed', (ack) => {
  clearTimeout(timer);
  console.log('Subscribe OK:', JSON.stringify(ack));
  socket.emit('powerloop:unsubscribe');
  socket.disconnect();
  process.exit(0);
});

socket.on('connect_error', (err) => {
  clearTimeout(timer);
  console.error(`FAIL: ${err.message}`, err.data ? JSON.stringify(err.data) : '');
  process.exit(1);
});
