import assert from 'node:assert/strict';
import test from 'node:test';
import jwt from 'jsonwebtoken';
import { io } from 'socket.io-client';
import { loadApps } from '../src/apps.js';
import { loadConfig } from '../src/config.js';
import { createRealtimeServer } from '../src/server.js';

const PL_SECRET = 'basepath-powerloop-secret';
const PL_NOTIFY = 'basepath-powerloop-notify';
const MB_SECRET = 'basepath-mboard-secret';
const MB_NOTIFY = 'basepath-mboard-notify';
const BASE = '/rt';

const env = {
  NODE_ENV: 'test',
  PORT: '0',
  RT_BASE_PATH: BASE,
  RT_JWT_SECRET_POWERLOOP: PL_SECRET,
  RT_NOTIFY_SECRET_POWERLOOP: PL_NOTIFY,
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

function connect(path, token) {
  const client = io(baseUrl, {
    path,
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

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test('socket and notify live under the configured base path', async () => {
  const token = jwt.sign(
    { app: 'mboard', sub: 'member-base', name: 'Base' },
    MB_SECRET,
    { expiresIn: '1h' },
  );
  const client = await connect(`${BASE}/app/socket.io`, token);
  try {
    const subscribed = once(client, 'rt:subscribed');
    client.emit('rt:subscribe', { room: 'ping' });
    const ack = await subscribed;
    assert.equal(ack.app, 'mboard');

    const received = once(client, 'rt:event');
    const response = await fetch(`${baseUrl}${BASE}/app/notify/mboard`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-rt-notify-secret': MB_NOTIFY,
      },
      body: JSON.stringify({ room: 'ping', event: 'hello' }),
    });
    assert.equal(response.status, 200);

    const event = await received;
    assert.equal(event.event, 'hello');
    assert.equal(event.app, 'mboard');
  } finally {
    client.close();
    await delay(50);
  }
});

test('health answers both under the base path and at the root', async () => {
  for (const path of ['/healthz', `${BASE}/healthz`]) {
    const response = await fetch(`${baseUrl}${path}`);
    assert.equal(response.status, 200, path);
    const body = await response.json();
    assert.equal(body.ok, true);
    assert.equal(body.apps, 2);
  }
});

test('powerloop adapter keeps its path under the base', async () => {
  const token = jwt.sign(
    { sub: 'v-base', name: 'Base', user_type: 'powerloop' },
    PL_SECRET,
    { expiresIn: '1h' },
  );
  const client = await connect(`${BASE}/app/socket.io`, token);
  try {
    const subscribed = once(client, 'powerloop:subscribed');
    client.emit('powerloop:subscribe', { teamId: 'default' });
    const ack = await subscribed;
    assert.equal(ack.teamId, 'default');
    assert.equal(ack.online, 1);

    const received = once(client, 'powerloop:file-updated');
    const response = await fetch(`${baseUrl}${BASE}/app/powerloop/notify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-powerloop-notify-secret': PL_NOTIFY,
      },
      body: JSON.stringify({ updatedBy: 'v-offline', payload: { log: true } }),
    });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.success, true);
    assert.equal(body.broadcast, true);
    const event = await received;
    assert.equal(event.updatedBy, 'v-offline');
    assert.equal(event.log, true);

    // The hosting proxy may strip the base path for plain HTTP requests, so
    // the notify routes must also answer at the un-prefixed path.
    const stripped = await fetch(`${baseUrl}/app/powerloop/notify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-powerloop-notify-secret': PL_NOTIFY,
      },
      body: JSON.stringify({ updatedBy: 'v-offline-2', payload: { log: true } }),
    });
    assert.equal(stripped.status, 200);
    assert.equal((await stripped.json()).broadcast, true);

    // The AI bridge defaults to the notify secret when no separate AI secret
    // is configured (the production RT_* env style).
    const aiEvent = once(client, 'ai:update');
    const aiResponse = await fetch(`${baseUrl}${BASE}/app/ai/notify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-ai-notify-secret': PL_NOTIFY,
      },
      body: JSON.stringify({ volunteerId: 'v-base', chatId: '000001', text: 'hi', status: 'done' }),
    });
    assert.equal(aiResponse.status, 200);
    const aiUpdate = await aiEvent;
    assert.equal(aiUpdate.chatId, '000001');
    assert.equal(aiUpdate.status, 'done');
  } finally {
    client.close();
    await delay(50);
  }
});
