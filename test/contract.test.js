import assert from 'node:assert/strict';
import test from 'node:test';
import jwt from 'jsonwebtoken';
import { io } from 'socket.io-client';
import { loadConfig } from '../src/config.js';
import { createRealtimeServer } from '../src/server.js';

const JWT_SECRET = 'test-jwt-secret';
const NOTIFY_SECRET = 'test-notify-secret';
const SOCKET_PATH = '/app/socket.io';

const config = loadConfig({
  NODE_ENV: 'test',
  PORT: '0',
  PL_REALTIME_JWT_SECRET: JWT_SECRET,
  PL_POWERLOOP_NOTIFY_SECRET: NOTIFY_SECRET,
  PL_AI_NOTIFY_SECRET: NOTIFY_SECRET,
  PL_REALTIME_TEAM_ID: 'default',
});

let server;
let baseUrl;

test.before(async () => {
  server = createRealtimeServer(config);
  await new Promise((resolve) => server.httpServer.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.httpServer.address().port}`;
});

test.after(async () => {
  server.io.close();
  await new Promise((resolve) => server.httpServer.close(resolve));
});

function token(volunteerId, options = {}) {
  const payload = { sub: volunteerId, name: volunteerId, user_type: 'powerloop' };
  if (options.payload) Object.assign(payload, options.payload);
  return jwt.sign(payload, options.secret || JWT_SECRET, { expiresIn: options.expiresIn || '1h' });
}

function connectClient(volunteerId, options = {}) {
  const client = io(baseUrl, {
    path: SOCKET_PATH,
    transports: ['websocket'],
    auth: { token: options.token ?? token(volunteerId) },
    reconnection: false,
    timeout: 4000,
  });
  return new Promise((resolve, reject) => {
    client.once('connect', () => resolve(client));
    client.once('connect_error', (error) => {
      client.close();
      reject(error);
    });
  });
}

function connectRejected(options = {}) {
  const client = io(baseUrl, {
    path: SOCKET_PATH,
    transports: ['websocket'],
    auth: { token: options.token ?? '' },
    reconnection: false,
    timeout: 4000,
  });
  return new Promise((resolve) => {
    client.once('connect', () => {
      client.close();
      resolve(null);
    });
    client.once('connect_error', (error) => {
      client.close();
      resolve(error);
    });
  });
}

function once(emitter, event, timeoutMs = 2000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      emitter.off(event, handler);
      reject(new Error(`Timed out waiting for ${event}`));
    }, timeoutMs);
    const handler = (payload) => {
      clearTimeout(timer);
      resolve(payload);
    };
    emitter.once(event, handler);
  });
}

function subscribe(client, teamId = 'default') {
  const ack = once(client, 'powerloop:subscribed');
  client.emit('powerloop:subscribe', { teamId });
  return ack;
}

async function post(path, body, headers = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
  const json = await response.json().catch(() => null);
  return { status: response.status, body: json };
}

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function closeAll(clients) {
  for (const client of clients) client.close();
  return delay(50);
}

test('accepts a valid powerloop token and subscribes', async () => {
  const client = await connectClient('v-1001');
  try {
    const ack = await subscribe(client);
    assert.equal(ack.teamId, 'default');
    assert.equal(ack.online, 1);
    assert.ok(ack.volunteers.includes('v-1001'));
  } finally {
    await closeAll([client]);
  }
});

test('rejects chat tokens, expired tokens and wrong secrets', async () => {
  const chat = await connectRejected({ token: jwt.sign({ sub: '42', name: 'chat' }, JWT_SECRET) });
  assert.ok(chat);
  assert.equal(chat.data?.code, 'AUTH_REQUIRED');

  const expired = await connectRejected({
    token: jwt.sign(
      { sub: 'v-1', user_type: 'powerloop', exp: Math.floor(Date.now() / 1000) - 10 },
      JWT_SECRET,
    ),
  });
  assert.ok(expired);
  assert.equal(expired.data?.code, 'AUTH_REQUIRED');

  const wrongSecret = await connectRejected({ token: token('v-1', { secret: 'wrong-secret' }) });
  assert.ok(wrongSecret);
  assert.equal(wrongSecret.data?.code, 'AUTH_REQUIRED');

  const missing = await connectRejected({ token: '' });
  assert.ok(missing);
  assert.equal(missing.data?.code, 'AUTH_REQUIRED');
});

test('local-save broadcasts sanitized payload with server-authoritative updatedBy', async () => {
  const sender = await connectClient('v-2001');
  const peer = await connectClient('v-2002');
  try {
    await subscribe(sender);
    await subscribe(peer);

    const received = once(peer, 'powerloop:file-updated');
    sender.emit('powerloop:local-save', {
      collections: true,
      months: ['2026-12', 'bad-month', '2026-12'],
      updatedBy: 'spoofed-id',
      evil: true,
    });

    const event = await received;
    assert.equal(event.updatedBy, 'v-2001');
    assert.equal(event.teamId, 'default');
    assert.equal(event.collections, true);
    assert.deepEqual(event.months, ['2026-12']);
    assert.equal(event.evil, undefined);
    assert.equal(typeof event.timestamp, 'string');
  } finally {
    await closeAll([sender, peer]);
  }
});

test('presence counts distinct volunteers, not sockets', async () => {
  const a1 = await connectClient('v-3001');
  const a2 = await connectClient('v-3001');
  const b = await connectClient('v-3002');
  const observer = await connectClient('v-3003');
  try {
    await subscribe(a1);
    await subscribe(a2);
    await subscribe(b);
    const ack = await subscribe(observer);
    assert.equal(ack.online, 3);
    for (const id of ['v-3001', 'v-3002', 'v-3003']) {
      assert.ok(ack.volunteers.includes(id));
    }
  } finally {
    await closeAll([a1, a2, b, observer]);
  }
});

test('notify route: secret, validation, suppression and whitelist', async () => {
  const online = await connectClient('v-4001');
  try {
    await subscribe(online);

    const noSecret = await post('/app/powerloop/notify', { updatedBy: 'v-4001' });
    assert.equal(noSecret.status, 401);

    const badSecret = await post('/app/powerloop/notify', { updatedBy: 'v-4001' }, {
      'x-powerloop-notify-secret': 'wrong',
    });
    assert.equal(badSecret.status, 401);

    const missing = await post('/app/powerloop/notify', {}, {
      'x-powerloop-notify-secret': NOTIFY_SECRET,
    });
    assert.equal(missing.status, 400);

    const suppressed = await post('/app/powerloop/notify', {
      updatedBy: 'v-4001',
      payload: { collections: true },
    }, { 'x-powerloop-notify-secret': NOTIFY_SECRET });
    assert.equal(suppressed.status, 200);
    assert.equal(suppressed.body.broadcast, false);

    const received = once(online, 'powerloop:file-updated');
    const broadcast = await post('/app/powerloop/notify', {
      updatedBy: 'v-offline',
      payload: { payments: true, months: ['2026-11'], evil: true },
    }, { 'x-powerloop-notify-secret': NOTIFY_SECRET });
    assert.equal(broadcast.status, 200);
    assert.equal(broadcast.body.broadcast, true);

    const event = await received;
    assert.equal(event.updatedBy, 'v-offline');
    assert.equal(event.payments, true);
    assert.deepEqual(event.months, ['2026-11']);
    assert.equal(event.evil, undefined);
  } finally {
    await closeAll([online]);
  }
});

test('ai notify reaches only the target volunteer', async () => {
  const target = await connectClient('v-5001');
  const other = await connectClient('v-5002');
  try {
    await subscribe(target);
    await subscribe(other);

    let targetEvents = 0;
    let otherEvents = 0;
    target.on('ai:update', () => { targetEvents += 1; });
    other.on('ai:update', () => { otherEvents += 1; });

    const response = await post('/app/ai/notify', {
      volunteerId: 'v-5001',
      chatId: '000001',
      text: 'hello',
      status: 'done',
    }, { 'x-ai-notify-secret': NOTIFY_SECRET });
    assert.equal(response.status, 200);

    await delay(300);
    assert.equal(targetEvents, 1);
    assert.equal(otherEvents, 0);
  } finally {
    await closeAll([target, other]);
  }
});

test('health endpoint reports liveness', async () => {
  const response = await fetch(`${baseUrl}/healthz`);
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.ok, true);
  assert.equal(typeof body.uptimeSec, 'number');
  assert.equal(typeof body.sockets, 'number');
  assert.equal(typeof body.volunteers, 'number');
});
