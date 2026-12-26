# Krikbuzz Live — Architecture

## Overview
Krikbuzz Live uses a decoupled client-server architecture optimized for low-latency live sports updates, reliable reconnect recovery, and hallucination-free AI features.

Flow:
React Client <-- HTTP REST + WS --> Express + ws Server <--> SQLite (WAL)
                                          |
                                          +--> Gemini API (Async)

## 1. Sequenced Data Model & Reconnect Replay
Every delivery stored in the `balls` table is assigned a strictly increasing integer `seq` per match (`UNIQUE(match_id, seq)`).

When a client loses connectivity and reconnects, it connects to:
`/ws?matchId=demo&since=<lastSeq>`

1. The server immediately queries SQLite: `SELECT * FROM balls WHERE match_id = ? AND seq > ? ORDER BY seq ASC`.
2. Every missed ball is pushed to that socket in strict sequence order.
3. The socket is then registered in the in-memory `matchClients` fan-out set to receive live broadcasts.
4. On the client, deliveries are deduplicated by `seq` so no ball is ever dropped or rendered twice.

## 2. Non-Blocking, Grounded AI
- **Commentary (Never blocks live feed):** When a ball is generated, the server inserts it and broadcasts it to all WebSocket clients immediately. Gemini generates a one-line commentary asynchronously in the background, updates the DB row, and pushes a `{ type: "commentary", seq, commentary }` patch event.
- **Ask the Match (Zero invented stats):** `getScorecard()` aggregates runs, wickets, legal balls, run rate, batter stats, and bowler stats strictly from stored `balls` rows. Only that computed JSON snapshot is sent to Gemini with a strict instruction to refuse any question not answerable from the provided data.
- **Moderation:** Incoming chat messages pass a fast keyword check and Gemini classification before persistence; abusive messages are rejected with HTTP `422`.

## 3. Predictions & Consistency
- Enforced at the database level via `UNIQUE(match_id, user_id, innings, over_num)` to prevent duplicate predictions per over.
- Server validates the target over has not already started (`over > currentOver`).
- When the 6th legal ball of an over completes, `scoreOverIfComplete()` awards 10 points for an exact bucket match and 3 points for an adjacent bucket.

## 4. What Breaks First at 100,000 Concurrent Fans (Scaling Plan)
1. **Single Node.js Process & WebSocket Memory:** Holding 100k open sockets on one instance exhausts RAM and CPU.
   - Fix: Scale horizontally across multiple WebSocket server instances behind a load balancer (ALB / Nginx) and use Redis Pub/Sub to fan out each ball event across all nodes.
2. **SQLite Write Locks:** SQLite handles single-node concurrency well via WAL mode, but cannot scale across multiple backend instances.
   - Fix: Migrate persistent storage to PostgreSQL with read replicas for leaderboard/ball replay queries, and cache hot reads (`leaderboard`, latest `scorecard`) in Redis.
3. **In-Memory Rate Limiter:** The current `Map`-based chat rate limiter only tracks limits per instance.
   - Fix: Move rate limiting to Redis sliding-window counters (`INCR` + `EXPIRE`).