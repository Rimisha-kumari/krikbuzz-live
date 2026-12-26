# Krikbuzz Live

A real-time, mobile-first cricket match centre featuring a sequenced live scoreboard, WebSocket fan-out with reconnect replay, over-by-over run predictions with a live leaderboard, rate-limited & AI-moderated fan chat, and grounded AI commentary & Q&A.

## Tech Stack
- **Frontend:** React, Vite, Tailwind CSS v4
- **Backend:** Node.js, Express, native WebSockets (`ws`)
- **Database:** SQLite (`better-sqlite3` with WAL mode)
- **AI:** Google Gemini API (`@google/genai`) with strict DB-grounded guardrails and fallback logic
- **Auth:** JWT (Bearer token) + `bcryptjs` with server-enforced roles (`fan`, `admin`)

## Live Links
- **Frontend:** https://your-app.vercel.app (update after deploying)
- **Backend API:** https://your-server.onrender.com (update after deploying)

## Features
- **Always-Live Demo Match (`demo`):** Built-in ball simulator emits a delivery every ~2.8 seconds and loops cleanly across innings.
- **Realtime Scoreboard & Replay:** WebSocket endpoint at `/ws?matchId=demo&since=<seq>` replays all missed balls in order before streaming live deliveries.
- **Predictions & Leaderboard:** Fans predict the next over's runs (`0-5`, `6-10`, `11+`). Locked when the over begins, one prediction per fan per over, scored automatically (10 pts exact, 3 pts adjacent).
- **Fan Chat:** Realtime match chat with a rate limit (5 messages / 10 seconds) and AI moderation (returns HTTP `422` for abusive messages).
- **AI Commentary & Q&A:** Non-blocking one-line commentary per ball and grounded "Ask the match" answers derived strictly from stored ball data.

## API Contract
- `GET /api/health` (Public) - Health check (`{ "status": "ok" }`)
- `POST /api/auth/signup` (Public) - Create a fan account (`{ email, password, name }`)
- `POST /api/auth/login` (Public) - Login and receive JWT Bearer token
- `GET /api/matches` (Public) - List matches with computed scorecard
- `GET /api/matches/:id/balls?since=<seq>` (Public) - Fetch all balls after sequence number `seq`
- `WS /ws?matchId=<id>&since=<seq>` (Public) - Realtime ball & chat stream with replay
- `POST /api/matches/:id/predictions` (Fan) - Submit prediction (`{ innings, over, bucket }`)
- `GET /api/matches/:id/leaderboard` (Public) - Match prediction leaderboard
- `POST /api/matches/:id/chat` (Fan) - Send chat message (rate-limited & moderated)
- `POST /api/matches/:id/ask` (Public) - Grounded AI Q&A (`{ question }`)
- `POST /api/matches/:id/simulate` (Admin) - Manually emit a simulated delivery

## Local Setup

### 1. Backend (`server/`)
1. `cd server`
2. `npm install`
3. Create `.env` with `PORT=4000`, `JWT_SECRET=your-secret`, `GEMINI_API_KEY=your-key`
4. `npm start`

### 2. Frontend (`client/`)
1. `cd client`
2. `npm install`
3. `npm run dev`