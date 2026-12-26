import 'dotenv/config';
import express from 'express';
import http from 'http';
import { WebSocketServer } from 'ws';
import cors from 'cors';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import db, { getScorecard } from './db.js';
import { moderateChat, generateCommentary, askMatchAI } from './ai.js';

const PORT = process.env.PORT || 4000;
const JWT_SECRET = process.env.JWT_SECRET || 'krikbuzz-dev-secret-change-in-prod';

const app = express();
app.use(cors());
app.use(express.json());

// Auth middleware
function requireAuth(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'Missing bearer token' });
  try {
    req.user = jwt.verify(token, JWT_SECRET);
    next();
  } catch {
    return res.status(401).json({ error: 'Invalid token' });
  }
}

function requireAdmin(req, res, next) {
  requireAuth(req, res, () => {
    if (req.user.role !== 'admin') return res.status(403).json({ error: 'Admin role required' });
    next();
  });
}

// 1. Health Check
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok' });
});

// 2. Auth
app.post('/api/auth/signup', (req, res) => {
  const { email, password, name } = req.body;
  if (!email || !password || !name) return res.status(400).json({ error: 'Missing fields' });
  const hash = bcrypt.hashSync(password, 10);
  try {
    const info = db.prepare('INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, ?, ?)').run(
      name, email.toLowerCase(), hash, 'fan'
    );
    const user = { id: info.lastInsertRowid, name, email: email.toLowerCase(), role: 'fan' };
    const token = jwt.sign(user, JWT_SECRET, { expiresIn: '7d' });
    res.status(201).json({ token, user });
  } catch {
    res.status(409).json({ error: 'Email already exists' });
  }
});

app.post('/api/auth/login', (req, res) => {
  const { email, password } = req.body;
  if (!email || !password) return res.status(400).json({ error: 'Missing fields' });
  const row = db.prepare('SELECT * FROM users WHERE email = ?').get(email.toLowerCase());
  if (!row || !bcrypt.compareSync(password, row.password_hash)) {
    return res.status(401).json({ error: 'Invalid credentials' });
  }
  const user = { id: row.id, name: row.name, email: row.email, role: row.role };
  const token = jwt.sign(user, JWT_SECRET, { expiresIn: '7d' });
  res.json({ token, user });
});

// 3. Matches & Sequenced Balls
app.get('/api/matches', (req, res) => {
  const matches = db.prepare('SELECT * FROM matches').all();
  res.json({ matches: matches.map(m => ({ ...m, scorecard: getScorecard(m.id) })) });
});

app.get('/api/matches/:id/balls', (req, res) => {
  const since = Number.parseInt(req.query.since ?? '0', 10) || 0;
  const balls = db.prepare(
    'SELECT * FROM balls WHERE match_id = ? AND seq > ? ORDER BY seq ASC'
  ).all(req.params.id, since);
  res.json({ balls });
});

// 4. Predictions
const BUCKET_ORDER = ['0-5', '6-10', '11+'];
function getBucketForRuns(runs) {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

app.post('/api/matches/:id/predictions', requireAuth, (req, res) => {
  const { innings, over, bucket } = req.body;
  if (!BUCKET_ORDER.includes(bucket) || !innings || !over) {
    return res.status(400).json({ error: 'Invalid prediction payload' });
  }
  const sc = getScorecard(req.params.id);
  if (!sc) return res.status(404).json({ error: 'Match not found' });

  // Lock once over has started
  if (innings < sc.innings || (innings === sc.innings && over <= sc.currentOver)) {
    return res.status(409).json({ error: 'Over has already started or passed' });
  }

  try {
    db.prepare(`
      INSERT INTO predictions (match_id, user_id, innings, over_num, bucket)
      VALUES (?, ?, ?, ?, ?)
    `).run(req.params.id, req.user.id, innings, over, bucket);
    res.status(201).json({ ok: true, innings, over, bucket });
  } catch {
    res.status(409).json({ error: 'Prediction already submitted for this over' });
  }
});

app.get('/api/matches/:id/leaderboard', (req, res) => {
  const rows = db.prepare(`
    SELECT u.id as userId, u.name, COALESCE(SUM(p.points), 0) as points, COUNT(p.id) as predictions
    FROM predictions p
    JOIN users u ON u.id = p.user_id
    WHERE p.match_id = ?
    GROUP BY u.id
    ORDER BY points DESC
    LIMIT 20
  `).all(req.params.id);
  res.json({ leaderboard: rows });
});

// 5. Chat (Rate limit: 5 msg / 10s + AI Moderation -> 422)
const chatRateMap = new Map();
app.post('/api/matches/:id/chat', requireAuth, async (req, res) => {
  const { text } = req.body;
  if (!text || !text.trim()) return res.status(400).json({ error: 'Empty message' });

  const now = Date.now();
  const timestamps = (chatRateMap.get(req.user.id) || []).filter(t => now - t < 10_000);
  if (timestamps.length >= 5) {
    return res.status(429).json({ error: 'Rate limit exceeded: max 5 messages per 10 seconds' });
  }

  const mod = await moderateChat(text);
  if (!mod.allowed) {
    return res.status(422).json({ error: mod.reason });
  }

  timestamps.push(now);
  chatRateMap.set(req.user.id, timestamps);

  const info = db.prepare(
    'INSERT INTO chat_messages (match_id, user_id, user_name, text) VALUES (?, ?, ?, ?)'
  ).run(req.params.id, req.user.id, req.user.name, text.trim());

  const msg = {
    type: 'chat',
    id: info.lastInsertRowid,
    matchId: req.params.id,
    userName: req.user.name,
    text: text.trim(),
    createdAt: new Date().toISOString()
  };
  broadcastToMatch(req.params.id, msg);
  res.status(201).json(msg);
});

// 6. Ask the Match
app.post('/api/matches/:id/ask', async (req, res) => {
  const { question } = req.body;
  if (!question) return res.status(400).json({ error: 'Question required' });
  const sc = getScorecard(req.params.id);
  if (!sc) return res.status(404).json({ error: 'Match not found' });
  const answer = await askMatchAI(question, sc);
  res.json({ answer });
});

// 7. Admin Simulate Endpoint
app.post('/api/matches/:id/simulate', requireAdmin, (req, res) => {
  const ball = emitSimulatedBall(req.params.id);
  res.json({ ok: true, ball });
});

// --- WebSocket Hub ---
const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });
const matchClients = new Map(); // matchId -> Set<ws>

function broadcastToMatch(matchId, payload) {
  const clients = matchClients.get(matchId);
  if (!clients) return;
  const data = JSON.stringify(payload);
  for (const ws of clients) {
    if (ws.readyState === 1) ws.send(data);
  }
}

wss.on('connection', (ws, req) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const matchId = url.searchParams.get('matchId') || 'demo';
  const since = Number.parseInt(url.searchParams.get('since') ?? '0', 10) || 0;

  if (!matchClients.has(matchId)) matchClients.set(matchId, new Set());
  matchClients.get(matchId).add(ws);

  // Replay missed balls in order before live stream
  const missed = db.prepare(
    'SELECT * FROM balls WHERE match_id = ? AND seq > ? ORDER BY seq ASC'
  ).all(matchId, since);

  for (const b of missed) {
    ws.send(JSON.stringify({ type: 'ball', ...b }));
  }

  ws.on('close', () => {
    matchClients.get(matchId)?.delete(ws);
  });
});

// --- Scoring completed overs ---
function scoreOverIfComplete(matchId, innings, overNum) {
  const balls = db.prepare(
    'SELECT * FROM balls WHERE match_id = ? AND innings = ? AND over_num = ?'
  ).all(matchId, innings, overNum);
  const totalRuns = balls.reduce((sum, b) => sum + b.runs, 0);
  const actualBucket = getBucketForRuns(totalRuns);
  const actualIdx = BUCKET_ORDER.indexOf(actualBucket);

  const pending = db.prepare(
    'SELECT * FROM predictions WHERE match_id = ? AND innings = ? AND over_num = ? AND points IS NULL'
  ).all(matchId, innings, overNum);

  const updateStmt = db.prepare('UPDATE predictions SET points = ? WHERE id = ?');
  for (const p of pending) {
    const predIdx = BUCKET_ORDER.indexOf(p.bucket);
    const diff = Math.abs(predIdx - actualIdx);
    const pts = diff === 0 ? 10 : diff === 1 ? 3 : 0;
    updateStmt.run(pts, p.id);
  }
}

// --- Always-Live Ball Simulator (demo match) ---
const BATTERS = ['V. Kohli', 'R. Sharma', 'S. Gill', 'S. Iyer', 'KL Rahul', 'H. Pandya'];
const BOWLERS = ['P. Cummins', 'M. Starc', 'J. Hazlewood', 'A. Zampa'];

function emitSimulatedBall(matchId = 'demo') {
  const sc = getScorecard(matchId);
  const nextSeq = sc.lastSeq + 1;

  // Reset after 10 wickets or 20 overs so demo loops forever
  if (sc.wickets >= 10 || sc.legalBalls >= 120) {
    const nextInnings = sc.innings === 1 ? 2 : 1;
    if (nextInnings === 1) {
      db.prepare('DELETE FROM balls WHERE match_id = ?').run(matchId);
      db.prepare('DELETE FROM predictions WHERE match_id = ?').run(matchId);
    }
    db.prepare('UPDATE matches SET current_innings = ? WHERE id = ?').run(nextInnings, matchId);
  }

  const freshSc = getScorecard(matchId);
  const outcomes = [0, 1, 1, 2, 4, 6, 'W', 'WD'];
  const pick = outcomes[Math.floor(Math.random() * outcomes.length)];
  const isWicket = pick === 'W' ? 1 : 0;
  const isWide = pick === 'WD';
  const runs = isWide ? 1 : isWicket ? 0 : pick;
  const extraType = isWide ? 'wide' : null;
  const isLegal = isWide ? 0 : 1;

  const overNum = Math.floor(freshSc.legalBalls / 6) + 1;
  const ballInOver = (freshSc.legalBalls % 6) + (isLegal ? 1 : 0);
  const batter = BATTERS[Math.floor(Math.random() * BATTERS.length)];
  const bowler = BOWLERS[Math.floor(Math.random() * BOWLERS.length)];

  db.prepare(`
    INSERT INTO balls (match_id, seq, innings, over_num, ball_in_over, runs, extra_type, is_legal, is_wicket, batter, bowler)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(matchId, nextSeq, freshSc.innings, overNum, ballInOver, runs, extraType, isLegal, isWicket, batter, bowler);

  const ball = {
    type: 'ball',
    match_id: matchId,
    seq: nextSeq,
    innings: freshSc.innings,
    over_num: overNum,
    ball_in_over: ballInOver,
    runs,
    extra_type: extraType,
    is_legal: isLegal,
    is_wicket: isWicket,
    batter,
    bowler,
    commentary: ''
  };

  // Emit immediately so live feed is never blocked by LLM latency
  broadcastToMatch(matchId, ball);

  if (isLegal && ballInOver === 6) {
    scoreOverIfComplete(matchId, freshSc.innings, overNum);
  }

  // Non-blocking AI commentary patch
  generateCommentary(ball).then(text => {
    db.prepare('UPDATE balls SET commentary = ? WHERE match_id = ? AND seq = ?').run(text, matchId, nextSeq);
    broadcastToMatch(matchId, { type: 'commentary', matchId, seq: nextSeq, commentary: text });
  });

  return ball;
}

server.listen(PORT, () => {
  console.log(`Krikbuzz Live server running on :${PORT}`);
  setInterval(() => emitSimulatedBall('demo'), 2800);
});