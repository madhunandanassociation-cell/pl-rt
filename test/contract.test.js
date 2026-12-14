import assert from 'node:assert/strict';
import test from 'node:test';
import jwt from 'jsonwebtoken';
import { io } from 'socket.io-client';
import { loadApps } from '../src/apps.js';
import { loadConfig } from '../src/config.js';
import { createRealtimeServer } from '../src/server.js';

const PL_SECRET = 'test-powerloop-secret';
const PL_NOTIFY = 'test-powerloop-notify';
const MB_SECRET = 'test-mboard-secret';
const MB_NOTIFY = 'test-mboard-notify';
const SOCKET_PATH = '/app/socket.io';

const env = {
  NODE_ENV: 'test',
  PORT: '0',
  RT_JWT_SECRET_POWERLOOP: PL_SECRET,
  RT_NOTIFY_SECRET_POWERLOOP: PL_NOTIFY,
  RT_AI_NOTIFY_SECRET_POWERLOOP: PL_NOTIFY,
  RT_JWT_SECRET_MBOARD: MB_SECRET,
  RT_NOTIFY_SECRET_MBOARD: MB_NOTIFY,
  PL_REALTIME_TEAM_ID: 'default',
};

const config = loadConfig(env);
const apps = loadApps(env);

let server;
let baseUrl;

test.before(async () => {
  server = createRealtimeServer(config, apps);
  await new Promise((resolve) => server.httpServer.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.httpServer.address().port}`;
});

test.after(async () => {
  server.io.close();
  await new Promise((resolve) => server.httpServer.close(resolve));
});

function powerloopToken(volunteerId, options = {}) {
  const payload = { sub: volunteerId, name: volunteerId, user_type: 'powerloop' };
  return jwt.sign(payload, options.secret || PL_SECRET, { expiresIn: options.expiresIn || '1h' });
}

function genericToken(appId, memberId, options = {}) {
  return jwt.sign(
    { app: appId, sub: memberId, name: memberId },
    options.secret || (appId === 'mboard' ? MB_SECRET : PL_SECRET),
    { expiresIn: '1h' },
  );
}

function connectClient(token) {
  const client = io(baseUrl, {
    path: SOCKET_PATH,
    transports: ['websocket'],
    auth: { token },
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

function connectRejected(token) {
  const client = io(baseUrl, {
    path: SOCKET_PATH,
    transports: ['websocket'],
    auth: { token },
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

function subscribePowerLoop(client, teamId = 'default') {
  const ack = once(client, 'powerloop:subscribed');
  client.emit('powerloop:subscribe', { teamId });
  return ack;
}

function subscribeGeneric(client, room) {
  const ack = once(client, 'rt:subscribed');
  client.emit('rt:subscribe', { room });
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

async function closeAll(clients) {
  for (const client of clients) client.close();
  await delay(50);
}

test('powerloop: valid token connects, subscribes, presence counts distinct volunteers', async () => {
  const a1 = await connectClient(powerloopToken('v-1001'));
  const a2 = await connectClient(powerloopToken('v-1001'));
  const b = await connectClient(powerloopToken('v-1002'));
  try {
    const ack1 = await subscribePowerLoop(a1);
    assert.equal(ack1.teamId, 'default');
    await subscribePowerLoop(a2);
    const ack = await subscribePowerLoop(b);
    assert.equal(ack.online, 2);
    assert.ok(ack.volunteers.includes('v-1001'));
    assert.ok(ack.volunteers.includes('v-1002'));
  } finally {
    await closeAll([a1, a2, b]);
  }
});

test('auth: rejects chat tokens, expired tokens, wrong secrets and cross-app claims', async () => {
  const chat = await connectRejected(jwt.sign({ sub: '42', name: 'chat' }, PL_SECRET));
  assert.equal(chat.data?.code, 'AUTH_REQUIRED');

  const expired = await connectRejected(jwt.sign(
    { sub: 'v-1', user_type: 'powerloop', exp: Math.floor(Date.now() / 1000) - 10 },
    PL_SECRET,
  ));
  assert.equal(expired.data?.code, 'AUTH_REQUIRED');

  const wrongSecret = await connectRejected(powerloopToken('v-1', { secret: 'wrong-secret' }));
  assert.equal(wrongSecret.data?.code, 'AUTH_REQUIRED');

  const missing = await connectRejected('');
  assert.equal(missing.data?.code, 'AUTH_REQUIRED');

  const crossApp = await connectRejected(jwt.sign(
    { app: 'powerloop', sub: 'v-1' },
    MB_SECRET,
  ));
  assert.equal(crossApp.data?.code, 'AUTH_REQUIRED');
});

test('powerloop: local-save broadcasts sanitized payload with server-authoritative updatedBy', async () => {
  const sender = await connectClient(powerloopToken('v-2001'));
  const peer = await connectClient(powerloopToken('v-2002'));
  try {
    await subscribePowerLoop(sender);
    await subscribePowerLoop(peer);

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

test('powerloop: notify bridge secret, validation and suppression', async () => {
  const online = await connectClient(powerloopToken('v-4001'));
  try {
    await subscribePowerLoop(online);

    const noSecret = await post('/app/powerloop/notify', { updatedBy: 'v-4001' });
    assert.equal(noSecret.status, 401);

    const missing = await post('/app/powerloop/notify', {}, {
      'x-powerloop-notify-secret': PL_NOTIFY,
    });
    assert.equal(missing.status, 400);

    const suppressed = await post('/app/powerloop/notify', {
      updatedBy: 'v-4001',
      payload: { collections: true },
    }, { 'x-powerloop-notify-secret': PL_NOTIFY });
    assert.equal(suppressed.status, 200);
    assert.equal(suppressed.body.broadcast, false);

    const received = once(online, 'powerloop:file-updated');
    const broadcast = await post('/app/powerloop/notify', {
      updatedBy: 'v-offline',
      payload: { payments: true, months: ['2026-11'], evil: true },
    }, { 'x-powerloop-notify-secret': PL_NOTIFY });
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

test('powerloop: ai notify reaches only the target volunteer', async () => {
  const target = await connectClient(powerloopToken('v-5001'));
  const other = await connectClient(powerloopToken('v-5002'));
  try {
    await subscribePowerLoop(target);
    await subscribePowerLoop(other);

    let targetEvents = 0;
    let otherEvents = 0;
    target.on('ai:update', () => { targetEvents += 1; });
    other.on('ai:update', () => { otherEvents += 1; });

    const response = await post('/app/ai/notify', {
      volunteerId: 'v-5001',
      chatId: '000001',
      text: 'hello',
      status: 'done',
    }, { 'x-ai-notify-secret': PL_NOTIFY });
    assert.equal(response.status, 200);

    await delay(300);
    assert.equal(targetEvents, 1);
    assert.equal(otherEvents, 0);
  } finally {
    await closeAll([target, other]);
  }
});

test('generic: app token subscribes to its own room and notify reaches the room', async () => {
  const client = await connectClient(genericToken('mboard', 'member-1'));
  try {
    const ack = await subscribeGeneric(client, 'news');
    assert.equal(ack.app, 'mboard');
    assert.equal(ack.room, 'news');
    assert.equal(ack.online, 1);

    const received = once(client, 'rt:event');
    const response = await post('/app/notify/mboard', {
      room: 'news',
      event: 'article.published',
      data: { id: 'ART-1' },
      by: 'system',
    }, { 'x-rt-notify-secret': MB_NOTIFY });
    assert.equal(response.status, 200);
    assert.equal(response.body.broadcast, true);

    const event = await received;
    assert.equal(event.app, 'mboard');
    assert.equal(event.room, 'news');
    assert.equal(event.event, 'article.published');
    assert.deepEqual(event.data, { id: 'ART-1' });
    assert.equal(event.by, 'system');
  } finally {
    await closeAll([client]);
  }
});

test('generic: apps are isolated (same room name, different app)', async () => {
  const plClient = await connectClient(powerloopToken('v-6001'));
  const mbClient = await connectClient(genericToken('mboard', 'member-2'));
  let plEvents = 0;
  try {
    await subscribeGeneric(plClient, 'shared');
    await subscribeGeneric(mbClient, 'shared');
    plClient.on('rt:event', () => { plEvents += 1; });

    const received = once(mbClient, 'rt:event');
    const response = await post('/app/notify/mboard', {
      room: 'shared',
      event: 'ping',
    }, { 'x-rt-notify-secret': MB_NOTIFY });
    assert.equal(response.status, 200);

    await received;
    await delay(250);
    assert.equal(plEvents, 0);
  } finally {
    await closeAll([plClient, mbClient]);
  }
});

test('generic: notify secret is per-app (powerloop secret cannot post to mboard)', async () => {
  const wrongApp = await post('/app/notify/mboard', { event: 'ping' }, {
    'x-rt-notify-secret': PL_NOTIFY,
  });
  assert.equal(wrongApp.status, 401);

  const unknown = await post('/app/notify/nope', { event: 'ping' }, {
    'x-rt-notify-secret': MB_NOTIFY,
  });
  assert.equal(unknown.status, 404);

  const missingEvent = await post('/app/notify/mboard', { room: 'news' }, {
    'x-rt-notify-secret': MB_NOTIFY,
  });
  assert.equal(missingEvent.status, 400);
});

test('generic: suppressIfOnline skips when the sender is in the room', async () => {
  const client = await connectClient(genericToken('mboard', 'member-3'));
  try {
    await subscribeGeneric(client, 'jobs');

    const suppressed = await post('/app/notify/mboard', {
      room: 'jobs',
      event: 'job.updated',
      by: 'member-3',
      suppressIfOnline: true,
    }, { 'x-rt-notify-secret': MB_NOTIFY });
    assert.equal(suppressed.status, 200);
    assert.equal(suppressed.body.broadcast, false);

    const broadcast = await post('/app/notify/mboard', {
      room: 'jobs',
      event: 'job.updated',
      by: 'member-offline',
      suppressIfOnline: true,
    }, { 'x-rt-notify-secret': MB_NOTIFY });
    assert.equal(broadcast.body.broadcast, true);
  } finally {
    await closeAll([client]);
  }
});

test('health endpoint reports liveness and app count', async () => {
  const response = await fetch(`${baseUrl}/healthz`);
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.ok, true);
  assert.equal(body.apps, 2);
  assert.equal(typeof body.rooms, 'number');
  assert.equal(typeof body.sockets, 'number');
  assert.equal(typeof body.members, 'number');
});
