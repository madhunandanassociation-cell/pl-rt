# Power Loop Realtime

Standalone realtime notification service for the Power Loop Data Lab and Field
apps. It replaces the Power Loop handlers that previously lived inside the
M-Board chat server (`api.mboard.in`).

- Socket.IO server: `wss://rt.themidwayjourney.org/app/socket.io`
- Notify bridge for the PHP API: `POST /app/powerloop/notify`
- Notify bridge for the AI gateway: `POST /app/ai/notify`
- Health: `GET /healthz`

This service carries **notifications only**. All data reads/writes still go
through `https://pl.themidwayjourney.org/app/api.php` (PHP + MariaDB). No
database, no files, no business logic.

---

## Requirements

- Node.js 20–24 (cPanel Node.js app or pm2/systemd)
- Shared secrets with the PHP deployment (see Environment)
- TLS/WSS via the hosting proxy (AutoSSL on cPanel)

---

## Environment

| Variable | Required | Purpose |
|---|---|---|
| `PL_REALTIME_JWT_SECRET` | yes | Verifies socket JWTs minted by `socket-token.php`. Must match the PHP env value. |
| `PL_POWERLOOP_NOTIFY_SECRET` | yes | Shared secret for `/app/powerloop/notify`. Must match PHP `PL_POWERLOOP_NOTIFY_SECRET`. |
| `PL_AI_NOTIFY_SECRET` | no | Separate secret for `/app/ai/notify`; falls back to the powerloop secret. |
| `PL_REALTIME_TEAM_ID` | no | Default team room (`default`). |
| `PL_REALTIME_ALLOWED_ORIGINS` | no | Extra CORS origins (comma-separated). localhost on any port is always allowed. |
| `PORT` | no | Local default 4100; cPanel/Passenger sets it automatically. |
| `NODE_ENV` | no | `production` on the server. |

Generate secrets with `openssl rand -hex 32`. Never commit `.env`.

---

## Event contract

Clients authenticate with a short-lived HS256 JWT from
`https://pl.themidwayjourney.org/app/socket-token.php` containing
`{ sub: <volunteerId>, name, user_type: "powerloop", iat, exp }`.

All volunteers share one room per team: `powerloop:team:<teamId>`.

| Direction | Event | Payload |
|---|---|---|
| C→S | `powerloop:subscribe` | `{ teamId }` |
| S→C | `powerloop:subscribed` | `{ teamId, socketCount, online, volunteers }` |
| C→S | `powerloop:unsubscribe` | — |
| C→S | `powerloop:local-save` | flags (see below); requires subscription |
| S→C | `powerloop:file-updated` | `{ teamId, updatedBy, timestamp, collections?, payments?, sops?, reports?, chat?, todo?, log?, restore?, months? }` |
| S→C | `powerloop:online-count` | `{ teamId, online, volunteers }` |
| C→S | `powerloop:request-pull` | → room broadcast `powerloop:pull-request` |
| S→C | `powerloop:error` | `{ code: "INVALID_TEAM" \| "NOT_SUBSCRIBED", message }` |
| S→C | `ai:update` | `{ volunteerId, chatId, text, status, updatedAt }` — only to that volunteer |

`updatedBy` and `timestamp` are always set by the server (client values are
ignored). Flags and `months` are whitelisted/sanitized on both broadcast paths.

### Notify endpoints

`POST /app/powerloop/notify` — header `x-powerloop-notify-secret`:

```json
{ "teamId": "default", "updatedBy": "v-0001", "payload": { "collections": true, "months": ["2026-12"] } }
```

`POST /app/ai/notify` — header `x-ai-notify-secret`:

```json
{ "volunteerId": "v-0001", "chatId": "000001", "text": "partial answer", "status": "writing", "updatedAt": "..." }
```

The powerloop notify route returns `{ "success": true, "broadcast": false }`
when the saving volunteer already has an online socket (the client emits its own
`local-save` after the HTTP save), and `broadcast: true` otherwise.

---

## Local run

```bash
npm install
cp .env.example .env      # fill the secrets
npm run dev               # http://localhost:4100
npm test                  # node:test contract suite
```

Health check: `curl http://localhost:4100/healthz`.

---

## cPanel deployment (rt.themidwayjourney.org)

1. Create the subdomain `rt.themidwayjourney.org` and enable AutoSSL.
2. In **Setup Node.js App**: create an app
   - Application root: this repo's folder (for example `pl-realtime`)
   - Application URL: `rt.themidwayjourney.org`
   - Application startup file: `app.js`
   - Node version: 20 or newer
3. Add the environment variables from the table above (cPanel UI or `.env` in
   the app root).
4. Run `npm install` (cPanel button or SSH) and restart the app.
5. Verify:
   - `curl https://rt.themidwayjourney.org/healthz`
   - WebSocket preflight:

     ```bash
     PL_REALTIME_JWT_SECRET=<same secret> node tools/preflight.mjs wss://rt.themidwayjourney.org
     ```

     Expected: `Subscribe OK: {...}`.

If the app idles out or restarts, clients reconnect automatically; this is a
notification channel, so no data is lost.

---

## Wiring the PHP app

`socket-token.php` must sign realtime tokens with `PL_REALTIME_JWT_SECRET`
(requested with `?audience=realtime`) while old client builds keep using the
legacy audience. `api.php`, `register.php` and `ai-lib.php` read their notify
targets from `PL_REALTIME_NOTIFY_URLS` / `PL_AI_NOTIFY_URLS`
(comma-separated) so production can dual-notify during the migration window.

See `../REALTIME-MIGRATION-PLAN.md` for the cutover sequence.

## Wiring the clients

- Data Lab: `app/js/config.js` → `SOCKET_URL` (`wss://rt.themidwayjourney.org`),
  token request adds `?audience=realtime`.
- Field: `src/lib/api.ts` → `SOCKET_URL` (`VITE_SOCKET_URL` override) and the
  same token audience parameter.

Socket path stays `/app/socket.io` — no other client change.

---

## Security notes

- Only `user_type: "powerloop"` HS256 tokens are accepted; the algorithm is
  pinned.
- Notify endpoints require shared secrets (constant-time compare) and are the
  only write surface.
- Logs are JSON lines with ids/flags only — never tokens, keys or message text.
- Presence is in-memory. This service is single-instance by design; if a second
  instance is ever needed, replace room/presence broadcasting with the Redis
  adapter.

## Troubleshooting

| Symptom | Check |
|---|---|
| `connect_error` AUTH_REQUIRED | Token audience/secret mismatch between PHP and this app |
| `connect_error` AUTH_UNAVAILABLE | `PL_REALTIME_JWT_SECRET` not set on the server |
| Health OK but clients offline | WebSocket blocked by proxy — preflight; polling fallback still works |
| Notify returns 503 | Notify secret not configured |
| Notify returns 401 | Secret mismatch with PHP env |
| Empty online counts | Client never subscribed (check `powerloop:subscribe`) |
