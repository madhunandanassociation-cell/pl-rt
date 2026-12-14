# pl-rt — The Midway Journey Realtime Service

Shared realtime **notification** server for The Midway Journey apps.
Power Loop (Data Lab + Field) is the first app; every upcoming The Midway
Journey app can be added through environment variables — no server code changes.

- Socket.IO: `wss://rt.themidwayjourney.org/app/socket.io`
- Generic notify bridge: `POST /app/notify/:app`
- Power Loop bridges (compat): `POST /app/powerloop/notify`, `POST /app/ai/notify`
- Health: `GET /healthz`

The service never stores data. Source-of-truth stays in each app's own backend
(Power Loop: `pl.themidwayjourney.org/app/api.php` + MariaDB).

---

## Multi-app model (tenancy)

Each app gets:

| Per app | How |
|---|---|
| Identity | `RT_JWT_SECRET_<APP>` — socket JWTs are verified against its own secret |
| Server notify | `RT_NOTIFY_SECRET_<APP>` — only this secret can post `/app/notify/<app>` |
| Rooms | `rt:subscribe { room }` is scoped to `<app>:room:<room>` internally |
| Presence | counts/members are per app + room |

`<APP>` is `A-Z 0-9 _`; the app id is the suffix lowercased with `_` → `-`
(e.g. `RT_JWT_SECRET_MBOARD` → app `mboard`).

**Isolation rules:** a token only authenticates for the app whose secret signed
it; generic tokens must carry an `app` claim; a notify secret never works for
another app; identical room names in different apps never mix.

Power Loop also keeps its legacy aliases: `PL_REALTIME_JWT_SECRET`,
`PL_POWERLOOP_NOTIFY_SECRET`, `PL_AI_NOTIFY_SECRET` map to the `powerloop` app.

---

## Protocols

### Generic (`rt:*`) — for every app

Token payload: `{ sub: "<memberId>", app: "<appId>", name?: "<name>" }` (HS256,
short-lived; mint it in the app's own backend).

| Direction | Event | Payload |
|---|---|---|
| C→S | `rt:subscribe` | `{ room }` |
| S→C | `rt:subscribed` | `{ app, room, sockets, online, members }` |
| S→C | `rt:presence` | `{ app, room, sockets, online, members }` |
| C→S | `rt:unsubscribe` | `{ room }` |
| S→C | `rt:event` | `{ app, room, event, data, by, at }` |
| S→C | `rt:error` | `{ code, message }` |

Room and event names: 1–64 chars from `A-Z a-z 0-9 . _ : -`.

Server-initiated events:

```http
POST /app/notify/<app>
x-rt-notify-secret: <RT_NOTIFY_SECRET_<APP>>
Content-Type: application/json

{ "room": "news", "event": "article.published", "data": { "id": "ART-1" }, "by": "system", "suppressIfOnline": false }
```

Delivery is `io.to("<app>:room:<room>")`. `suppressIfOnline: true` with `by`
skips the broadcast when that member is already in the room (useful when the
saver's own client emits a follow-up signal). Response:
`{ success, broadcast }`.

### Power Loop adapter (legacy, wire-compatible)

Token payload: `{ sub: "<volunteerId>", name, user_type: "powerloop" }`.

| Direction | Event | Payload |
|---|---|---|
| C→S | `powerloop:subscribe` | `{ teamId }` |
| S→C | `powerloop:subscribed` | `{ teamId, socketCount, online, volunteers }` |
| C→S | `powerloop:unsubscribe` | — |
| C→S | `powerloop:local-save` | flag payload; requires subscription |
| S→C | `powerloop:file-updated` | `{ teamId, updatedBy, timestamp, collections?, payments?, sops?, reports?, chat?, todo?, log?, restore?, months? }` |
| S→C | `powerloop:online-count` | `{ teamId, online, volunteers }` |
| C→S | `powerloop:request-pull` | → room broadcast `powerloop:pull-request` |
| S→C | `powerloop:error` | `{ code, message }` |
| S→C | `ai:update` | `{ volunteerId, chatId, text, status, updatedAt }` — target volunteer only |

`updatedBy`/`timestamp` are always set by the server; flags and `months` are
whitelisted/sanitized. Notify bridge returns `broadcast: false` when the saver
is online (their client emits its own `local-save` after the HTTP save).

All Power Loop volunteers share the room `powerloop:team:<teamId>`.

---

## Environment

| Variable | Required | Purpose |
|---|---|---|
| `RT_JWT_SECRET_<APP>` | per app | JWT verification secret |
| `RT_NOTIFY_SECRET_<APP>` | per app | generic notify secret |
| `RT_AI_NOTIFY_SECRET_<APP>` | no | separate AI bridge secret (Power Loop) |
| `PL_REALTIME_JWT_SECRET` | legacy | Power Loop alias |
| `PL_POWERLOOP_NOTIFY_SECRET` | legacy | Power Loop alias |
| `PL_AI_NOTIFY_SECRET` | legacy | Power Loop AI alias |
| `PL_REALTIME_TEAM_ID` | no | Power Loop default team (`default`) |
| `RT_BASE_PATH` | no | mount the service under a path (e.g. `/rt`); empty = root |
| `RT_ALLOWED_ORIGINS` | no | extra CORS origins, comma-separated |
| `PORT` | no | local 3000; cPanel/Passenger provides it |
| `NODE_ENV` | no | `production` on the server |

Generate secrets with `openssl rand -hex 32`. Never commit `.env`.

---

## Adding a new app (no code changes)

1. Generate two secrets.
2. Add env vars on the server:
   `RT_JWT_SECRET_<APP>`, `RT_NOTIFY_SECRET_<APP>`; restart.
3. In the app's backend, mint short-lived JWTs:
   `{ sub: memberId, app: "<appId>", name }` signed HS256 with the app secret.
4. Client connects to `wss://rt.themidwayjourney.org` path `/app/socket.io`,
   then `rt:subscribe { room }` and handles `rt:event`.
5. The app's server posts notifications with `x-rt-notify-secret`.

No rooms, apps or handlers need to be registered in code.

---

## Local run

```bash
npm install
cp .env.example .env      # fill secrets for at least one app
npm run dev               # http://localhost:3000
npm test                  # 10 contract tests (multi-app isolation included)
```

Health: `curl http://localhost:3000/healthz`
→ `{ ok, uptimeSec, apps, rooms, sockets, members }`.

---

## cPanel deployment (rt.themidwayjourney.org)

1. Subdomain `rt.themidwayjourney.org` + AutoSSL.
2. **Setup Node.js App**: application root = this repo, startup file `app.js`,
   Node 20+, application URL = the subdomain.
3. Add the env vars (at minimum the Power Loop three).
4. `npm install`, restart.
5. Verify:
   - `curl https://rt.themidwayjourney.org/healthz`
   - `RT_JWT_SECRET_POWERLOOP=<secret> node tools/preflight.mjs wss://rt.themidwayjourney.org`
     (expected: `Subscribe OK`).

Passenger may idle-restart the app; clients reconnect automatically. This is a
notification channel — no data is lost.

### Secrets on the MilesWeb panel (no env UI)

The panel has no Environment Variables screen. GitHub deploys replace
`deploys/current` on every push, so do **not** keep secrets inside the release
folder. This repo loads env files in this order:

1. `../.env` — the persistent `deploys/.env` (recommended)
2. `../../.env` — the website root
3. `.env` — the release folder (local/manual runs only)

Create `deploys/.env` via File Manager:

```
RT_BASE_PATH=/rt
RT_JWT_SECRET_POWERLOOP=<secret>
RT_NOTIFY_SECRET_POWERLOOP=<secret>
PL_REALTIME_TEAM_ID=default
NODE_ENV=production
```

Then restart the app from the panel. The file survives future deploys.

---

## Path-mounted deployment (current MilesWeb panel)

This hosting panel can only proxy a Node app on a URL path of the website's
domain, not on a separate subdomain. Current deployment:

- Panel: **Path `/rt`**, Port `3000`, WebSocket upgrade on.
- Env: `RT_BASE_PATH=/rt`.
- External URLs:
  - Health: `https://themidwayjourney.org/rt/healthz`
  - Sockets: `wss://themidwayjourney.org` + path `/rt/app/socket.io`
  - Power Loop notify: `https://themidwayjourney.org/rt/app/powerloop/notify`
    and `/rt/app/ai/notify`
  - Generic notify: `https://themidwayjourney.org/rt/app/notify/<app>`

The panel proxy **strips `/rt` for plain HTTP requests but keeps it for
WebSocket upgrades**. The server therefore keeps the socket path at
`/rt/app/socket.io` and mounts the HTTP notify routes at both `/rt/app` and
`/app`, so either proxy behaviour works. Health answers at both `/healthz` and
`/rt/healthz`.

---

## Power Loop PHP wiring

`socket-token.php` signs tokens with `PL_REALTIME_JWT_SECRET` (the old
M-Board audience was retired in December 2026; `?audience=realtime` is still
accepted and ignored). `api.php`, `register.php`, `ai-lib.php` read notify
targets from `PL_REALTIME_NOTIFY_URLS` / `PL_AI_NOTIFY_URLS` (comma-separated
overrides) and default to this service. See
`../../REALTIME-MIGRATION-PLAN.md`.

## Security

- HS256 pinned; secrets are per app; notify endpoints require constant-time
  shared-secret checks.
- Generic tokens must declare `app`; legacy Power Loop tokens must carry
  `user_type: "powerloop"`; anything else is rejected.
- Logs are JSON lines with ids/flags only — never tokens, keys or message text.
- Presence/rooms are in-memory; single instance by design. Multi-instance would
  need the Redis adapter for both presence and broadcasts.

## Troubleshooting

| Symptom | Check |
|---|---|
| `connect_error` AUTH_REQUIRED | Token format/secret mismatch (generic tokens need the `app` claim) |
| `connect_error` AUTH_UNAVAILABLE | No apps configured on the server |
| Health OK but clients offline | WebSocket blocked — run preflight; polling fallback still works |
| `/app/notify/<app>` 503 | `RT_NOTIFY_SECRET_<APP>` missing |
| `/app/notify/<app>` 401 | Secret mismatch, or using another app's secret |
| Empty presence | Client never called `rt:subscribe` / `powerloop:subscribe` |
