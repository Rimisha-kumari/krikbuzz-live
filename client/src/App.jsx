import { useEffect, useRef, useState } from 'react';

const API = import.meta.env.VITE_API_URL || 'http://localhost:4000';
const WS_URL = import.meta.env.VITE_WS_URL || 'ws://localhost:4000/ws';

function KrikbuzzLogo({ size = 'md' }) {
  const iconClass = size === 'lg' ? 'w-14 h-14' : 'w-9 h-9';
  return (
    <div className="inline-flex items-center gap-2.5 select-none">
      <div className={`${iconClass} relative flex items-center justify-center rounded-2xl bg-gradient-to-br from-emerald-400 via-cyan-500 to-indigo-600 p-2 shadow-lg shadow-emerald-500/20`}>
        <svg viewBox="0 0 64 64" className="w-full h-full" fill="none" xmlns="http://www.w3.org/2000/svg">
          {/* Cricket ball */}
          <circle cx="32" cy="32" r="24" fill="#0f172a" stroke="#f8fafc" strokeWidth="3" />
          {/* Seam */}
          <path d="M18 14C28 24 28 40 18 50" stroke="#fb7185" strokeWidth="3" strokeDasharray="3 3" strokeLinecap="round" />
          <path d="M46 14C36 24 36 40 46 50" stroke="#fb7185" strokeWidth="3" strokeDasharray="3 3" strokeLinecap="round" />
          {/* Live bolt */}
          <path d="M35 16L24 34H32L29 48L40 30H32L35 16Z" fill="#34d399" />
        </svg>
      </div>
      <div className="leading-none text-left">
        <span className={`${size === 'lg' ? 'text-3xl' : 'text-lg'} font-black tracking-tight bg-gradient-to-r from-white via-emerald-200 to-cyan-300 bg-clip-text text-transparent`}>
          Krikbuzz
        </span>
        <span className={`${size === 'lg' ? 'text-xs' : 'text-[10px]'} block font-bold tracking-[0.22em] text-emerald-400 uppercase mt-0.5`}>
          Live Arena
        </span>
      </div>
    </div>
  );
}

export default function App() {
  const [token, setToken] = useState(localStorage.getItem('kb_token') || '');
  const [user, setUser] = useState(JSON.parse(localStorage.getItem('kb_user') || 'null'));
  const [authForm, setAuthForm] = useState({ name: '', email: '', password: '' });
  const [authMode, setAuthMode] = useState('login');

  const [balls, setBalls] = useState([]);
  const [chat, setChat] = useState([]);
  const [chatInput, setChatInput] = useState('');
  const [leaderboard, setLeaderboard] = useState([]);
  const [askInput, setAskInput] = useState('');
  const [askAnswer, setAskAnswer] = useState('');
  const [status, setStatus] = useState('connecting');
  const [error, setError] = useState('');
  const lastSeqRef = useRef(0);
  const matchRef = useRef(null);

  // Derived scoreboard from sequenced balls
  const latest = balls[0];
  const currentInnings = latest?.innings || 1;
  const innBalls = balls.filter(b => b.innings === currentInnings);
  const runs = innBalls.reduce((s, b) => s + b.runs, 0);
  const wickets = innBalls.filter(b => b.is_wicket).length;
  const legalBalls = innBalls.filter(b => b.is_legal).length;
  const overs = `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;
  const runRate = legalBalls > 0 ? ((runs / legalBalls) * 6).toFixed(2) : '0.00';
  const nextOver = Math.floor(legalBalls / 6) + 2;

  useEffect(() => {
    let ws;
    let reconnectTimer;

    function connect() {
      setStatus('connecting');
      ws = new WebSocket(`${WS_URL}?matchId=demo&since=${lastSeqRef.current}`);

      ws.onopen = () => setStatus('live');
      ws.onmessage = (e) => {
        const msg = JSON.parse(e.data);
        if (msg.type === 'ball') {
          if (msg.seq > lastSeqRef.current) lastSeqRef.current = msg.seq;
          setBalls(prev => {
            if (prev.some(b => b.seq === msg.seq)) return prev;
            return [msg, ...prev].sort((a, b) => b.seq - a.seq).slice(0, 60);
          });
        } else if (msg.type === 'commentary') {
          setBalls(prev => prev.map(b => (b.seq === msg.seq ? { ...b, commentary: msg.commentary } : b)));
        } else if (msg.type === 'chat') {
          setChat(prev => [msg, ...prev].slice(0, 40));
        }
      };
      ws.onclose = () => {
        setStatus('reconnecting');
        reconnectTimer = setTimeout(connect, 2000);
      };
    }

    connect();
    const lbTimer = setInterval(fetchLeaderboard, 5000);
    fetchLeaderboard();

    return () => {
      clearTimeout(reconnectTimer);
      clearInterval(lbTimer);
      ws?.close();
    };
  }, []);

  async function fetchLeaderboard() {
    try {
      const res = await fetch(`${API}/api/matches/demo/leaderboard`);
      const data = await res.json();
      setLeaderboard(data.leaderboard || []);
    } catch {}
  }

  async function handleAuth(e) {
    e.preventDefault();
    setError('');
    const endpoint = authMode === 'login' ? '/api/auth/login' : '/api/auth/signup';
    const res = await fetch(`${API}${endpoint}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(authForm)
    });
    const data = await res.json();
    if (!res.ok) return setError(data.error || 'Auth failed');
    setToken(data.token);
    setUser(data.user);
    localStorage.setItem('kb_token', data.token);
    localStorage.setItem('kb_user', JSON.stringify(data.user));
  }

  async function submitPrediction(bucket) {
    if (!token) return setError('Please log in to predict');
    setError('');
    const res = await fetch(`${API}/api/matches/demo/predictions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ innings: currentInnings, over: nextOver, bucket })
    });
    const data = await res.json();
    if (!res.ok) setError(data.error);
  }

  async function sendChat(e) {
    e.preventDefault();
    if (!token) return setError('Please log in to chat');
    setError('');
    const res = await fetch(`${API}/api/matches/demo/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ text: chatInput })
    });
    const data = await res.json();
    if (!res.ok) return setError(data.error);
    setChatInput('');
  }

  async function askMatch(e) {
    e.preventDefault();
    const res = await fetch(`${API}/api/matches/demo/ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question: askInput })
    });
    const data = await res.json();
    setAskAnswer(data.answer);
  }

  const scrollToMatch = () => {
    matchRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 font-sans overflow-x-hidden">
      {/* Top Navbar */}
      <nav className="sticky top-0 z-50 backdrop-blur-xl bg-slate-950/75 border-b border-white/10">
        <div className="max-w-4xl mx-auto px-4 py-3 flex items-center justify-between">
          <KrikbuzzLogo size="sm" />
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-bold px-2.5 py-1 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
              <span className={`w-2 h-2 rounded-full bg-emerald-400 ${status === 'live' ? 'animate-live-dot' : ''}`} />
              {status.toUpperCase()}
            </span>
            <button onClick={scrollToMatch} className="text-xs font-semibold bg-white/10 hover:bg-white/20 px-3 py-1.5 rounded-lg transition">
              Match Centre
            </button>
          </div>
        </div>
      </nav>

      {/* HERO SECTION */}
      <section className="relative min-h-[82vh] flex flex-col items-center justify-center px-4 py-14 text-center overflow-hidden">
        {/* Background Stadium Glow */}
        <div className="absolute -top-24 left-1/2 -translate-x-1/2 w-[520px] h-[520px] rounded-full bg-emerald-500/15 blur-3xl animate-pitch-glow pointer-events-none" />
        <div className="absolute bottom-0 right-1/4 w-[380px] h-[380px] rounded-full bg-indigo-600/20 blur-3xl pointer-events-none" />

        {/* Animated Floating Cricket Ball + Stumps Graphic */}
        <div className="relative mb-6 flex items-center justify-center">
          <div className="w-28 h-28 rounded-full border border-emerald-400/25 flex items-center justify-center bg-slate-900/50 backdrop-blur-md shadow-2xl">
            <div className="animate-float-ball">
              <svg viewBox="0 0 80 80" className="w-16 h-16 drop-shadow-[0_0_18px_rgba(251,113,133,0.45)]" fill="none">
                <circle cx="40" cy="40" r="30" fill="url(#ballGrad)" />
                <path d="M22 18C34 30 34 50 22 62" stroke="#fff" strokeWidth="3.2" strokeDasharray="4 4" strokeLinecap="round" />
                <path d="M58 18C46 30 46 50 58 62" stroke="#fff" strokeWidth="3.2" strokeDasharray="4 4" strokeLinecap="round" />
                <defs>
                  <radialGradient id="ballGrad" cx="0" cy="0" r="1" gradientUnits="userSpaceOnUse" gradientTransform="translate(28 24) rotate(50) scale(55)">
                    <stop stopColor="#fb7185" />
                    <stop offset="0.6" stopColor="#be123c" />
                    <stop offset="1" stopColor="#4c0519" />
                  </radialGradient>
                </defs>
              </svg>
            </div>
          </div>
        </div>

        <div className="mb-4">
          <KrikbuzzLogo size="lg" />
        </div>

        <h1 className="max-w-xl text-3xl sm:text-5xl font-black tracking-tight leading-tight">
          Every Ball. <span className="bg-gradient-to-r from-emerald-400 via-cyan-300 to-indigo-400 bg-clip-text text-transparent">Under 1 Second.</span>
        </h1>
        <p className="max-w-md text-sm sm:text-base text-slate-400 mt-3 leading-relaxed">
          Real-time WebSocket cricket match centre with auto-replay, over predictions, moderated fan chat, and grounded AI commentary.
        </p>

        {/* Mini Live Score Pill */}
        <div className="mt-6 inline-flex items-center gap-4 px-5 py-2.5 rounded-2xl bg-slate-900/80 border border-white/10 backdrop-blur-md">
          <span className="text-xs font-bold text-slate-400">IND vs AUS</span>
          <span className="text-lg font-extrabold text-white">{runs}/{wickets}</span>
          <span className="text-xs font-semibold text-emerald-400">({overs} ov)</span>
        </div>

        <button
          onClick={scrollToMatch}
          className="mt-7 px-7 py-3.5 rounded-2xl bg-gradient-to-r from-emerald-500 to-cyan-500 hover:from-emerald-400 hover:to-cyan-400 text-slate-950 font-extrabold text-sm tracking-wide shadow-lg shadow-emerald-500/25 transition transform hover:scale-[1.03] active:scale-95"
        >
          Enter Live Match Centre ↓
        </button>
      </section>

      {/* LIVE MATCH CENTRE (Existing Functionality) */}
      <main ref={matchRef} className="max-w-md mx-auto px-4 pb-16 pt-6 space-y-4">
        {/* Live Scoreboard Header */}
        <header className="rounded-2xl bg-gradient-to-br from-indigo-900/70 to-slate-900 border border-white/10 p-4 shadow-xl">
          <div className="flex justify-between items-center text-xs mb-2">
            <span className="font-bold tracking-wider text-emerald-400">
              ● {status.toUpperCase()}
            </span>
            <span className="text-slate-400">IND vs AUS · Inn {currentInnings}</span>
          </div>
          <div className="text-4xl font-extrabold">{runs}/{wickets}</div>
          <div className="text-sm text-slate-300 mt-1">Overs: {overs} · Run Rate: {runRate}</div>
        </header>

        {error && (
          <div role="alert" className="text-xs bg-rose-950/70 border border-rose-500/40 text-rose-200 p-2 rounded-lg">
            {error}
          </div>
        )}

        {/* Auth Box */}
        {!user ? (
          <form onSubmit={handleAuth} className="rounded-xl bg-slate-900 border border-white/10 p-3 space-y-2">
            <div className="flex justify-between text-xs font-semibold">
              <span>{authMode === 'login' ? 'Sign In' : 'Create Fan Account'}</span>
              <button type="button" onClick={() => setAuthMode(m => (m === 'login' ? 'signup' : 'login'))} className="text-indigo-400">
                {authMode === 'login' ? 'Need an account?' : 'Have an account?'}
              </button>
            </div>
            {authMode === 'signup' && (
              <input placeholder="Name" required className="w-full bg-slate-800 rounded p-2 text-sm" value={authForm.name} onChange={e => setAuthForm({ ...authForm, name: e.target.value })} />
            )}
            <input placeholder="Email" type="email" required className="w-full bg-slate-800 rounded p-2 text-sm" value={authForm.email} onChange={e => setAuthForm({ ...authForm, email: e.target.value })} />
            <input placeholder="Password" type="password" required className="w-full bg-slate-800 rounded p-2 text-sm" value={authForm.password} onChange={e => setAuthForm({ ...authForm, password: e.target.value })} />
            <button className="w-full bg-indigo-600 hover:bg-indigo-500 rounded p-2 text-sm font-semibold">
              {authMode === 'login' ? 'Log In' : 'Sign Up'}
            </button>
          </form>
        ) : (
          <div className="flex justify-between items-center text-xs bg-slate-900/70 px-3 py-2 rounded-lg border border-white/10">
            <span>Signed in as <b>{user.name}</b> ({user.role})</span>
            <button onClick={() => { setUser(null); setToken(''); localStorage.clear(); }} className="text-slate-400">Logout</button>
          </div>
        )}

        {/* Predict Next Over */}
        <section className="rounded-xl bg-slate-900 border border-white/10 p-3 space-y-2">
          <h2 className="text-sm font-semibold">Predict Over {nextOver} Runs</h2>
          <div className="grid grid-cols-3 gap-2">
            {['0-5', '6-10', '11+'].map(bucket => (
              <button key={bucket} onClick={() => submitPrediction(bucket)} className="bg-slate-800 hover:bg-indigo-600 rounded-lg py-2 text-xs font-bold border border-white/10 transition">
                {bucket}
              </button>
            ))}
          </div>
        </section>

        {/* Ask the Match (AI) */}
        <section className="rounded-xl bg-slate-900 border border-white/10 p-3 space-y-2">
          <h2 className="text-sm font-semibold">Ask the Match (Grounded AI)</h2>
          <form onSubmit={askMatch} className="flex gap-2">
            <input value={askInput} onChange={e => setAskInput(e.target.value)} placeholder="Who is the top scorer?" className="flex-1 bg-slate-800 rounded p-2 text-xs" />
            <button className="bg-emerald-600 rounded px-3 text-xs font-semibold">Ask</button>
          </form>
          {askAnswer && <p className="text-xs text-emerald-200 bg-slate-800/70 p-2 rounded">{askAnswer}</p>}
        </section>

        {/* Ball-by-Ball Feed */}
        <section className="rounded-xl bg-slate-900 border border-white/10 p-3 space-y-2">
          <h2 className="text-sm font-semibold">Live Ball-by-Ball</h2>
          <div className="max-h-56 overflow-y-auto space-y-2">
            {balls.length === 0 && <p className="text-xs text-slate-400">Waiting for first ball...</p>}
            {balls.map(b => (
              <div key={b.seq} className="text-xs border-b border-white/5 pb-2">
                <div className="flex justify-between font-bold">
                  <span>Over {b.over_num}.{b.ball_in_over} · #{b.seq}</span>
                  <span className={b.is_wicket ? 'text-rose-400' : 'text-amber-300'}>
                    {b.is_wicket ? 'WICKET' : b.extra_type ? b.extra_type.toUpperCase() : `${b.runs} run(s)`}
                  </span>
                </div>
                <div className="text-slate-300 mt-0.5">{b.commentary || `${b.batter} vs ${b.bowler}`}</div>
              </div>
            ))}
          </div>
        </section>

        {/* Fan Chat */}
        <section className="rounded-xl bg-slate-900 border border-white/10 p-3 space-y-2">
          <h2 className="text-sm font-semibold">Fan Chat</h2>
          <form onSubmit={sendChat} className="flex gap-2">
            <input value={chatInput} onChange={e => setChatInput(e.target.value)} placeholder="Say something..." className="flex-1 bg-slate-800 rounded p-2 text-xs" />
            <button className="bg-indigo-600 rounded px-3 text-xs font-semibold">Send</button>
          </form>
          <div className="max-h-36 overflow-y-auto space-y-1 text-xs">
            {chat.map(m => (
              <div key={m.id}><span className="font-bold text-indigo-300">{m.userName}:</span> {m.text}</div>
            ))}
          </div>
        </section>

        {/* Leaderboard */}
        <section className="rounded-xl bg-slate-900 border border-white/10 p-3">
          <h2 className="text-sm font-semibold mb-2">Leaderboard</h2>
          {leaderboard.length === 0 ? (
            <p className="text-xs text-slate-400">No predictions scored yet.</p>
          ) : (
            <ul className="space-y-1 text-xs">
              {leaderboard.map((row, idx) => (
                <li key={row.userId} className="flex justify-between">
                  <span>#{idx + 1} {row.name}</span>
                  <span className="font-bold text-emerald-400">{row.points} pts</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </main>
    </div>
  );
}