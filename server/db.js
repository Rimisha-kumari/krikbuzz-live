import Database from 'better-sqlite3';

const db = new Database('krikbuzz.db');
db.pragma('journal_mode = WAL');

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    email TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'fan',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS matches (
    id TEXT PRIMARY KEY,
    team_a TEXT NOT NULL,
    team_b TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'live',
    current_innings INTEGER NOT NULL DEFAULT 1,
    target INTEGER DEFAULT NULL,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS balls (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    match_id TEXT NOT NULL,
    seq INTEGER NOT NULL,
    innings INTEGER NOT NULL,
    over_num INTEGER NOT NULL,
    ball_in_over INTEGER NOT NULL,
    runs INTEGER NOT NULL,
    extra_type TEXT, -- NULL, 'wide', 'noball'
    is_legal INTEGER NOT NULL DEFAULT 1,
    is_wicket INTEGER NOT NULL DEFAULT 0,
    wicket_type TEXT,
    batter TEXT NOT NULL,
    bowler TEXT NOT NULL,
    commentary TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(match_id, seq)
  );

  CREATE TABLE IF NOT EXISTS predictions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    match_id TEXT NOT NULL,
    user_id INTEGER NOT NULL,
    innings INTEGER NOT NULL,
    over_num INTEGER NOT NULL,
    bucket TEXT NOT NULL, -- '0-5', '6-10', '11+'
    points INTEGER DEFAULT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(match_id, user_id, innings, over_num)
  );

  CREATE TABLE IF NOT EXISTS chat_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    match_id TEXT NOT NULL,
    user_id INTEGER NOT NULL,
    user_name TEXT NOT NULL,
    text TEXT NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );
`);

// Seed demo match
db.prepare(`
  INSERT OR IGNORE INTO matches (id, team_a, team_b, status, current_innings)
  VALUES ('demo', 'IND', 'AUS', 'live', 1)
`).run();

export function getScorecard(matchId) {
  const match = db.prepare('SELECT * FROM matches WHERE id = ?').get(matchId);
  if (!match) return null;

  const balls = db.prepare('SELECT * FROM balls WHERE match_id = ? ORDER BY seq ASC').all(matchId);
  const currentBalls = balls.filter(b => b.innings === match.current_innings);

  const runs = currentBalls.reduce((sum, b) => sum + b.runs, 0);
  const wickets = currentBalls.filter(b => b.is_wicket).length;
  const legalBalls = currentBalls.filter(b => b.is_legal).length;
  const completedOvers = Math.floor(legalBalls / 6);
  const ballsInCurrentOver = legalBalls % 6;
  const oversStr = `${completedOvers}.${ballsInCurrentOver}`;
  const runRate = legalBalls > 0 ? ((runs / legalBalls) * 6).toFixed(2) : '0.00';
  const lastSeq = balls.length > 0 ? balls[balls.length - 1].seq : 0;

  // Batter & bowler stats for grounded AI Q&A
  const batters = {};
  const bowlers = {};
  for (const b of currentBalls) {
    if (!batters[b.batter]) batters[b.batter] = { runs: 0, balls: 0, fours: 0, sixes: 0 };
    if (b.extra_type !== 'wide') batters[b.batter].balls += 1;
    if (b.extra_type === null) batters[b.batter].runs += b.runs;
    if (b.runs === 4 && !b.extra_type) batters[b.batter].fours += 1;
    if (b.runs === 6 && !b.extra_type) batters[b.batter].sixes += 1;

    if (!bowlers[b.bowler]) bowlers[b.bowler] = { runs: 0, wickets: 0, legalBalls: 0 };
    bowlers[b.bowler].runs += b.runs;
    if (b.is_wicket) bowlers[b.bowler].wickets += 1;
    if (b.is_legal) bowlers[b.bowler].legalBalls += 1;
  }

  return {
    matchId: match.id,
    teamA: match.team_a,
    teamB: match.team_b,
    innings: match.current_innings,
    runs,
    wickets,
    overs: oversStr,
    legalBalls,
    currentOver: completedOvers + 1,
    runRate,
    lastSeq,
    batters,
    bowlers
  };
}

export default db;