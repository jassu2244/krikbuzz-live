# Krikbuzz Live architecture

```mermaid
flowchart LR
    Fan[Browser + service worker] -->|HTTPS| API[Express API]
    Fan <-->|WS + since| Hub[Primary hub]
    Clock[2.6 s simulator] --> Queue[Serialized writer]
    API --> Queue
    Queue --> DB[(PostgreSQL or SQLite)]
    Queue -->|after commit| Hub
    Queue -->|async| AI[Constrained model adapter]
    API <-->|Ask and moderation| AI
    AI -->|validated line or recap| Queue
    Queue -->|wicket| Push[Web Push]
    Hub -.-> Redis[(Optional Redis)]
    Redis -.-> Relay[Subscriber hub]
    Relay -->|history + HTTP| API
    Relay <-->|WS| Fan2[Other fans]
```

## One ordered source of truth

The app serves a single logical match named demo. A game is one pair of innings in this continuous stream. The sequence never resets. Each game starts with India batting. After 120 legal balls or ten wickets, Australia chase one above India's total. A successful chase ends immediately. The next game starts on the next tick.

[server/domain/game.js](server/domain/game.js) implements a deterministic reducer. Its inputs are previous state, delivery outcome and timestamp. Singles and triples change ends. A sixth legal ball changes ends again. Wides and no-balls add one extra without consuming a ball. The display uses completed overs plus legal remainder. Run rate is six times runs divided by legal balls, zero before the first legal ball. The simulation simplifies cricket to bowled wickets, one-run extras and a fixed five-bowler rotation. It omits free hits, byes, leg byes, run-outs, rain and super overs.

[server/database.js](server/database.js) uses a single connection and a promise queue. No request can interleave a prediction with a delivery transaction. An over-ending delivery and point awards commit together. A primary-key collision during an overlapping deploy causes the replacement to adopt stored events. This handles brief overlap. It is not a general multi-writer election protocol.

## Data model

PostgreSQL uses a private krikbuzz schema with a session search path. SQLite uses the same logical tables in a local file with WAL enabled.

| Table | Identifier | Stored facts |
| --- | --- | --- |
| users | id, unique email | name, salted password hash, server role |
| sessions | SHA-256 digest of random bearer | user ID, absolute expiry |
| balls | seq | game, innings, outcome, epoch milliseconds, current commentary |
| predictions | uid + game + innings + ov | bucket and nullable points |
| chat | id | uid, text and timestamp |
| summaries | game + innings | serialized highlights |
| push_config | singleton | VAPID key pair |
| alerts | uid | subscribed game and browser subscription |

Batter and bowler are derived from fixed rosters and previous outcomes. Changing the reducer or rosters for old sequences would change history. Version these inputs before adding real line-ups. A restart reads the latest game and folds its rows in order. The archive remains addressable by seq. At one delivery per 2.6 seconds, continuous running produces roughly 33,231 events per day. Measure table and index size before extending retention.

## Socket ordering

1. The client loads a current snapshot or restores the last saved match. Its cursor is the last applied score sequence.
2. The hub registers a socket with a pending queue before reading the high-water mark H. It replays the interval (since, H] in ascending order. Recent replay uses committed memory. Older history is folded in batches of four games so strike and innings are reconstructed correctly.
3. Events arriving during replay wait in the socket queue. The primary drains it, drops duplicate ball sequences and sends sync. The client rejects gaps, ignores duplicates and reconnects from its previous applied score.
4. A live delivery is a top-level ball message followed by a state message. Commentary revisions use the original seq. Leaderboards, chat and summaries have separate types. The client refreshes recent chat and standings on reconnect.
5. Ping/pong detects dead connections. Replay pauses for backpressure. A slow consumer over the buffer ceiling is disconnected and can replay.

The optional [relay](server/realtime/relay.js) subscribes before collecting history and filters by sequence. Redis pub/sub is transient. Subscriber loss closes the relay's sockets so clients replay. A gap on a later delivery also forces a reconnect. The relay fetches a complete missed interval over HTTP, which is expensive for very old cursors. Route normal first visits through snapshot.

## Contract

All bodies are JSON. Protected calls require an Authorization header with Bearer followed by the token. Replace :id with demo.

| Method and path | Request or return shape |
| --- | --- |
| GET /api/health | {"status":"ok"} after a SQL check |
| POST /api/auth/signup | email, password, name → token and user. Always fan |
| POST /api/auth/login | email, password → token and user |
| POST /api/auth/logout | Revoke current session |
| GET /api/matches | matches array including seq, score, innings, round and nextOver |
| GET /api/matches/:id/balls?since=42 | balls array with seq greater than 42 |
| WS /ws?matchId=demo&since=42 | ball messages with type, seq, innings, over, ball, runs, legal, wicket, score, commentary, at |
| POST /api/matches/:id/predictions | Fan token. One-based innings and over, bucket 0-5, 6-10 or 11+. Optional round protects against old forms |
| GET /api/matches/:id/leaderboard | leaderboard sorted by cumulative points, top 100 |
| POST /api/matches/:id/chat | Fan token and text. 422 for abuse, 429 on the sixth attempt in ten seconds |
| POST /api/matches/:id/ask | question → answer and source seq |
| POST /api/matches/:id/simulate | Admin token. Advances one random delivery |

Additional endpoints provide snapshot, recent chat, signed-in prediction history and notification preferences. Invalid input returns 400, missing auth 401, forbidden role 403, missing match 404 and late or duplicate picks 409.

## Prediction and AI boundaries

Only the over immediately after the current one is open. There is no pre-game lobby for over one. The first delivery of the predicted over locks it even if illegal. A completed or innings-ending partial over receives 10 points for the right bucket, 3 for a neighbour, 0 otherwise. Unplayed overs are void. Identity comes from the session.

The score path never awaits inference. The first line is assembled from the delivery. A model selects two indexes in a ball-specific grammar to compose a refined line. The process reuses editorial decisions across 27 outcome and voice combinations and eight innings profiles. It regenerates names and figures from each event. Warm-start deliveries use templates. Ask computes aggregates from an immutable state snapshot and the recorded game. A model can choose the fact key or refuse. It cannot supply the final text or numbers. Fan input decisions are cached by digest for ten minutes. Local fallback recognizes a limited set of English questions. Intent classification can still be wrong. Model moderation runs after rate and pattern checks, before storage. No raw model response is placed into HTML.

## Capacity and failure modes

One Node process serializes writes and sends a shared JSON string to every socket. At 100,000 viewers, socket memory, network egress, reconnect storms and repeated serialization of history become limiting. A 1 KB update alone is roughly 100 MB per broadcast. Push fan-out and serial chat writes also require separate queues. Scale with multiple relay hubs, shared immutable replay segments, jittered reconnects and Redis-based distributed chat throttles. Keep one sequencer per match. Add an outbox for recovery between database commit and publication, and track p99 commit-to-receipt time, replay depth and dropped sockets.

The default free deployment can sleep. The availability workflow exercises health and progress and cannot guarantee uptime. A DB disconnect exits the process for supervisor restart. Provider failures preserve the live score. SQL writes and socket delivery depend on host capacity and network quality. The browser saves only match data for offline reading and keeps its bearer in local storage. For a higher-risk production app consider short sessions with carefully scoped secure cookies and stronger identity verification.
