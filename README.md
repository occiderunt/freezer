# Freezer

**Use with Cloudflared CLI or Tailscale to let people outside of your network join your league.**

Head-to-head fantasy basketball for one league and the people in it. Live NBA box
scores land every twenty seconds, every league is rescored from the same raw stat
lines, and the leaderboard is pushed to open browsers over websockets.

```
                   ┌──────────────────────────────┐
   :8080  ────────▶ │  nginx  (reverse proxy)       │
                   │  /  /api/auth  /v1  /socket.io│
                   └───────┬──────────────┬───────┘
                           │              │
                    ┌──────▼─────┐  ┌─────▼──────┐
                    │  web       │  │  api       │
                    │  Next.js   │  │  NestJS    │
                    │  Auth.js   │  │  JWT + WS  │
                    └────────────┘  └──┬──────┬──┘
                                       │      │
                        ┌──────────────▼─┐  ┌─▼──────────────┐
                        │ postgres        │  │ redis          │
                        │ relational data │  │ BullMQ + ZSETs │
                        └──────────────▲─┘  └─▲──────────────┘
                                       │      │
                                  ┌────┴──────┴────┐
                                  │  worker        │──▶ ESPN public API
                                  │  polling+score │
                                  └────────────────┘
```

## Quick start

```bash
cp .env.example .env          # then set JWT_SECRET / AUTH_SECRET / POSTGRES_PASSWORD
docker compose up -d --build
open http://localhost:8080
```

Demo league: **demo@freezer.dev** / **freezer123**.

First boot is slow on purpose. The worker pulls the full NBA catalog (30 team
rosters, ~530 players), then ingests the last week of box scores so the demo
league has real numbers instead of zeros. Give it 30-60 seconds.

## Services

| Service    | Port  | What it does                                                                 |
| ---------- | ----- | ---------------------------------------------------------------------------- |
| `nginx`    | 8080  | Single entry point. `/` → web, `/v1/` → api, `/socket.io/` → api with upgrade |
| `web`      | 3000  | Next.js 15 App Router, Auth.js credentials + JWT sessions                     |
| `api`      | 4000  | NestJS (Express). Auth, leagues, draft, lineups, players, live gateway        |
| `worker`   | —     | BullMQ processors: ESPN polling, scoring, autopick, matchup rollover          |
| `postgres` | 5432  | Users, leagues, teams, rosters, lineups, stats, matchups, draft picks         |
| `redis`    | 6379  | BullMQ queues, live leaderboard ZSETs, pub/sub event bus                      |

## How live scoring works

1. `poll:live` fires every `POLL_INTERVAL_MS` (default 20s).
2. The worker fetches today's scoreboard, then the summary for each live game.
3. Box scores come back as parallel `labels` + `stats` arrays. They are parsed
   **by label** (`PTS`, `REB`, `3PT`, …), never by position, because ESPN shifts
   the column set between endpoints.
4. Only rows whose stat line changed are written to `PlayerGameStat`. A nine-game
   slate touches a handful of rows per tick, not a few hundred.
5. `score:league` recomputes each league from those raw lines using **that
   league's** scoring rules, so two leagues can score the same game differently.
6. Team totals are written to a Redis ZSET (`freezer:lb:{league}:{period}`),
   matchup rows are updated, and a `league:update` event is published.
7. The API's socket gateway is subscribed to the Redis channel, so every node
   relays the event to its clients in the `league:{id}` room.

Games that go final get one last ingest (box scores settle after the horn), then
are remembered in Redis and skipped for three days.

## Scoring

Default rules, editable per league in the database:

```
PTS 1.0   REB 1.2   AST 1.5   STL 3.0   BLK 3.0
TPM 0.5   TO −1.0   DD 1.5    TD 3.0
```

`DD` / `TD` are bonuses for reaching 10+ in two or three of points, rebounds,
assists, steals, blocks. Bench players score nothing.

## Roster model

Twelve slots per team, nine of them starters:

```
PG · SG · SF · PF · C · G · F · UTIL · UTIL · BN · BN · BN
```

Slots are written per day (`LineupEntry`), so a lineup change today does not
rewrite history for earlier games in the week. If a player has no entry for a
given day, their roster default slot applies.

Draft is a snake draft with autopick. Teams with `autoDraft` get a queued job
1.5s after they come on the clock; the draft engine itself lives in the API, so
the worker calls a signed internal endpoint (`x-worker-secret`) rather than
duplicating the pick logic.

**Update: added two IL slots per roster.**

## API

All routes are under `/v1` and require `Authorization: Bearer <jwt>` except
register/login/health.

```
POST   /auth/register            POST /auth/login            GET /auth/me
GET    /leagues                  POST /leagues
POST   /leagues/join
GET    /leagues/:id              GET  /leagues/:id/standings
GET    /leagues/:id/leaderboard  GET  /leagues/:id/matchups
PATCH  /leagues/:id/settings
GET    /leagues/:id/waivers      POST /leagues/:id/waivers/claims
DELETE /leagues/:id/waivers/claims/:claimId
POST   /leagues/:id/waivers/process
GET    /leagues/:id/trades       POST /leagues/:id/trades
POST   /leagues/:id/trades/:tradeId/accept
POST   /leagues/:id/trades/:tradeId/reject
POST   /leagues/:id/trades/:tradeId/cancel
POST   /leagues/:id/trades/:tradeId/veto
GET    /leagues/:id/draft        POST /leagues/:id/draft/start
POST   /leagues/:id/draft/pick
GET    /teams/:id                PATCH /teams/:id
POST   /teams/:id/players        DELETE /teams/:id/players/:playerId
PUT    /teams/:id/lineup         POST /teams/:id/lineup/auto
GET    /players?leagueId=&q=&position=&limit=
GET    /players/:id
GET    /games/scoreboard
GET    /health
```

## Waivers, trades, settings

Dropped players do not hit the open wire. A drop stamps `Player.waiverUntil`
(league `waiverHours`, default 24), and anyone in the league can file a blind
FAAB claim instead. Claims carry an optional drop of their own, so a 2-for-1 add
is a single atomic move.

The worker sweeps the wire every minute by calling
`POST /v1/internal/waivers/process`. Awards go to the highest bid, ties to the
earlier claim; the winner pays only if he lands. The commissioner can settle the
wire early from the Waivers tab.

Trades are offers with a 48 hour life. Accepting does not move players: it opens
a veto window (`tradeVetoHours`, default 24) and sets `executeAt`. The same sweep
executes due trades, expires stale offers, and resets traded players to the bench
because lineups are per-day. The commissioner can veto inside the window.

Commissioners can edit scoring rules, roster slots, the FAAB budget, and both
window lengths from the Settings tab. Changing a scoring rule requeues
`score:league`, and because every league rescores from the stored raw stat lines,
history is rewritten rather than lost.

Websocket: connect to `/socket.io` with `auth.token`, emit `join` with
`{ leagueId }`, then listen for `league:update` and `draft:update`.

## Dates and weeks

Basketball slates are Eastern time, and a 7:30pm ET tip is already "tomorrow" in
UTC. Every day label in Freezer is an **ET calendar date stored as midnight UTC**
(`etDateKey`), and weeks run Monday-Sunday on those labels. `period` is
`isoYear * 100 + isoWeek`.

## Environment

| Variable                            | Notes                                        |
| ----------------------------------- | -------------------------------------------- |
| `JWT_SECRET`                        | Signs user tokens and the internal worker key |
| `AUTH_SECRET`                       | Auth.js session encryption                    |
| `DATABASE_URL`                      | Must use the `postgres` hostname inside compose |
| `REDIS_URL`                         | `redis://redis:6379`                          |
| `API_URL`                           | `http://api:4000`, used by web and worker     |
| `POLL_INTERVAL_MS`                  | Live poll cadence, floor 5000                 |
| `SEED_DEMO`                         | Seeds demo users/league on an empty database  |
| `NGINX_PORT`                        | Host port for the proxy, default 8080         |

`NEXT_PUBLIC_*` values are baked at build time. The app only uses relative
paths (`/v1`, `/socket.io`), so nothing needs rebuilding for a different host.

## Repo layout

```
apps/api       NestJS API + socket gateway
apps/worker    BullMQ processors, ESPN ingest, scoring
apps/web       Next.js frontend
packages/db    Prisma schema + client
packages/shared  Scoring, ESPN client, roster rules, week math, shared types
docker/        Dockerfiles and nginx config
```

## Notes

- Schema is applied with `prisma db push` on API boot. That is fine for v0.1 and
  for a single-instance app; move to `prisma migrate` before running this for a
  real season with data you cannot lose.
- Redis leaderboard keys carry a 21 day TTL. Standings are always recomputed
  from finalized matchups, never from cache.
- The worker is stateless. Kill it mid-poll and the next tick picks up.
