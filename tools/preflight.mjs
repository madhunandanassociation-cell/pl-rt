/**
 * WebSocket/auth preflight for a deployed realtime server.
 *
 * Usage:
 *   PL_REALTIME_JWT_SECRET=<shared secret> node tools/preflight.mjs [url]
 *
 * Defaults to wss://rt.themidwayjourney.org. Exits non-zero on failure.
 */
import { io } from 'socket.io-client';
import jwt from 'jsonwebtoken';

const url = (process.argv[2] || 'wss://rt.themidwayjourney.org').replace(/\/+$/, '');
const secret = process.env.PL_REALTIME_JWT_SECRET || '';
if (!secret) {
  console.error('PL_REALTIME_JWT_SECRET is required.');
  process.exit(2);
}

const token = jwt.sign(
  { sub: 'v-preflight', name: 'Preflight', user_type: 'powerloop' },
  secret,
  { expiresIn: '10m' },
);

const socket = io(url, {
  path: '/app/socket.io',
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
  console.log(`Connected: ${socket.id} (transport: ${socket.io.engine.transport.name})`);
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
