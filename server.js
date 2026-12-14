'use strict';
// 牛一把 · 联机服务器（零依赖，Node 18+）
// 启动：node server.js     默认端口 3000，可用环境变量 PORT 修改
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = Number(process.env.PORT) || 3000;
const INDEX = fs.readFileSync([path.join(__dirname, 'index.html'), path.join(__dirname, 'public', 'index.html')].find(f => fs.existsSync(f)));
const MAX_ROOMS = 2000, MAX_SEATS = 10, SKIP_AFTER = 40000, STUCK_AFTER = 120000, ROOM_TTL = 6 * 3600e3;

/* ---------- 牌型规则（和页面里的一致） ---------- */
const MULT = { classic: [1,1,1,1,1,1,1,2,3,4,5,5,6,8,10], double: [1,1,2,3,4,5,6,7,8,9,10,11,12,13,15] };
const card = id => ({ r: id >> 2, s: id & 3, id });
const val = c => Math.min(c.r, 10);
const cmpC = (a, b) => a.r - b.r || a.s - b.s;
const cmpH = (a, b) => a.lv - b.lv || cmpC(a.hi, b.hi);
function evalHand(ids, special) {
  const cs = ids.map(card);
  let hi = cs[0]; for (const c of cs) if (cmpC(c, hi) > 0) hi = c;
  const vs = cs.map(val), sum = vs.reduce((a, b) => a + b, 0);
  if (special) {
    if (cs.every(c => c.r < 5) && sum <= 10) return { lv: 14, hi };
    const cnt = {}; cs.forEach(c => cnt[c.r] = (cnt[c.r] || 0) + 1);
    const b = Object.keys(cnt).find(k => cnt[k] == 4);
    if (b) { let h = null; cs.forEach(c => { if (c.r == b && (!h || c.s > h.s)) h = c }); return { lv: 13, hi: h }; }
    const face = cs.filter(c => c.r > 10).length;
    if (face == 5) return { lv: 12, hi };
    if (face == 4 && cs.some(c => c.r == 10)) return { lv: 11, hi };
  }
  let best = 0;
  for (let i = 0; i < 3; i++) for (let j = i + 1; j < 4; j++) for (let k = j + 1; k < 5; k++) {
    if ((vs[i] + vs[j] + vs[k]) % 10) continue;
    best = Math.max(best, (sum - vs[i] - vs[j] - vs[k]) % 10 || 10);
  }
  return { lv: best, hi };
}
function shuffled() {
  const d = []; for (let id = 4; id < 56; id++) d.push(id);
  for (let i = d.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [d[i], d[j]] = [d[j], d[i]]; }
  return d;
}

/* ---------- 房间 ---------- */
const rooms = new Map();
const pid = token => crypto.createHash('sha256').update(token).digest('hex').slice(0, 12);
const cleanName = n => (String(n || '').replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, 12)) || '玩家';

function view(r, p) {
  const show = r.phase === 'show';
  return {
    code: r.code, round: r.round, phase: r.phase, rules: r.rules, you: p.id, dealtAt: r.dealtAt, now: Date.now(),
    hand: r.phase !== 'wait' && p.seated ? p.hand : null,
    players: [...r.players.values()].filter(q => q.in).map(q => ({
      id: q.id, name: q.name, score: q.score, online: q.conns.size > 0, seated: q.seated,
      revealed: q.revealed, skipped: q.skipped,
      shown: q.seated ? q.shown : null,
      cards: q.seated && q.hand ? (q.revealed ? q.hand : q.hand.map((c, i) => q.shown[i] ? c : null)) : null,
      delta: show && q.seated ? q.delta : null, rank: show && q.seated ? q.rank : null,
    })),
  };
}
function broadcast(r) {
  r.touched = Date.now();
  for (const p of r.players.values()) {
    if (!p.conns.size) continue;
    const msg = `data: ${JSON.stringify(view(r, p))}\n\n`;
    for (const res of p.conns) res.write(msg);
  }
}
function checkDone(r) {
  if (r.phase !== 'play') return;
  const seated = [...r.players.values()].filter(p => p.seated);
  if (!seated.every(p => p.revealed || p.skipped)) return;
  const ok = seated.filter(p => p.revealed);
  const res = new Map(ok.map(p => [p, evalHand(p.hand, r.rules.special)]));
  ok.forEach(p => p.delta = 0);
  seated.filter(p => p.skipped).forEach(p => p.delta = 0);
  for (let i = 0; i < ok.length; i++) for (let j = i + 1; j < ok.length; j++) {
    const a = ok[i], b = ok[j], w = cmpH(res.get(a), res.get(b)) > 0 ? a : b, l = w === a ? b : a;
    const m = MULT[r.rules.scheme][res.get(w).lv];
    w.delta += m; l.delta -= m;
  }
  ok.slice().sort((a, b) => cmpH(res.get(b), res.get(a))).forEach((p, k) => p.rank = k + 1);
  ok.forEach(p => p.score += p.delta);
  r.phase = 'show';
}

const actions = {
  deal(r, p, body) {
    if (r.phase === 'play' && Date.now() - r.dealtAt < STUCK_AFTER) throw '这一局还没结束';
    const seats = [...r.players.values()].filter(q => q.in && q.conns.size > 0).slice(0, MAX_SEATS);
    if (seats.length < 2) throw '至少要两个人在线才能开局';
    const ru = body.rules || {};
    r.rules = { scheme: MULT[ru.scheme] ? ru.scheme : 'classic', special: ru.special !== false };
    const deck = shuffled();
    for (const q of r.players.values()) Object.assign(q, { seated: false, hand: null, shown: [false, false, false, false, false], revealed: false, skipped: false, delta: null, rank: null });
    for (const q of seats) Object.assign(q, { seated: true, hand: deck.splice(0, 5) });
    r.round++; r.phase = 'play'; r.dealtAt = Date.now();
  },
  // 每开一张就告诉服务器，其他人马上能看到；五张都开了就算亮牌
  open(r, p, body) {
    if (r.phase !== 'play' || !p.seated || p.skipped) throw '现在不能开牌';
    for (const i of Array.isArray(body.idx) ? body.idx : []) if (Number.isInteger(i) && i >= 0 && i < 5) p.shown[i] = true;
    if (p.shown.every(Boolean)) { p.revealed = true; checkDone(r); }
  },
  reveal(r, p) {
    if (r.phase !== 'play' || !p.seated || p.skipped) throw '现在不能亮牌';
    p.shown = [true, true, true, true, true]; p.revealed = true; checkDone(r);
  },
  skip(r) {
    if (r.phase !== 'play') return;
    if (Date.now() - r.dealtAt < SKIP_AFTER) throw '再等一会儿';
    for (const q of r.players.values()) if (q.seated && !q.revealed) q.skipped = true;
    checkDone(r);
  },
  leave(r, p) {
    p.in = false;
    if (r.phase === 'play' && p.seated && !p.revealed) { p.skipped = true; checkDone(r); }
  },
};

function joinRoom(r, token, name) {
  const id = pid(token);
  let p = r.players.get(id);
  if (!p) {
    if ([...r.players.values()].filter(q => q.in).length >= MAX_SEATS) throw '房间满了（最多 10 人）';
    p = { id, score: 0, conns: new Set(), seated: false, hand: null, shown: [false, false, false, false, false], revealed: false, skipped: false, delta: null, rank: null };
    r.players.set(id, p);
  }
  p.in = true; p.name = cleanName(name);
  return p;
}

/* ---------- HTTP ---------- */
function send(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}
function readBody(req) {
  return new Promise((ok, bad) => {
    let s = '';
    req.on('data', d => { s += d; if (s.length > 4096) { bad('请求太大'); req.destroy(); } });
    req.on('end', () => { try { ok(s ? JSON.parse(s) : {}); } catch (e) { bad('格式不对'); } });
    req.on('error', () => bad('网络出错'));
  });
}
const okToken = t => typeof t === 'string' && /^[a-f0-9]{32}$/.test(t);

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  try {
    if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' });
      return res.end(INDEX);
    }
    if (req.method === 'GET' && url.pathname === '/api/events') {
      const r = rooms.get(url.searchParams.get('code') || ''), t = url.searchParams.get('token');
      const p = r && okToken(t) && r.players.get(pid(t));
      if (!p || !p.in) { res.writeHead(410, { 'Content-Type': 'text/plain' }); return res.end('gone'); }
      res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache', 'Connection': 'keep-alive', 'X-Accel-Buffering': 'no' });
      res.write('retry: 2000\n\n');
      p.conns.add(res);
      broadcast(r);
      const ping = setInterval(() => res.write(': ping\n\n'), 25000);
      req.on('close', () => { clearInterval(ping); p.conns.delete(res); broadcast(r); });
      return;
    }
    if (req.method === 'POST' && url.pathname.startsWith('/api/')) {
      const body = await readBody(req);
      if (!okToken(body.token)) return send(res, 400, { error: '身份信息不对，刷新一下页面' });
      const what = url.pathname.slice(5);
      if (what === 'create') {
        if (rooms.size >= MAX_ROOMS) return send(res, 503, { error: '服务器房间满了，稍后再试' });
        let code; do code = String(crypto.randomInt(1000, 10000)); while (rooms.has(code));
        const r = { code, round: 0, phase: 'wait', rules: { scheme: 'classic', special: true }, dealtAt: 0, players: new Map(), touched: Date.now() };
        rooms.set(code, r);
        joinRoom(r, body.token, body.name);
        return send(res, 200, { code });
      }
      const r = rooms.get(String(body.code || ''));
      if (!r) return send(res, 404, { error: '没有这个房间，检查一下房间号' });
      if (what === 'join') { joinRoom(r, body.token, body.name); broadcast(r); return send(res, 200, { code: r.code }); }
      if (what === 'act') {
        const p = r.players.get(pid(body.token));
        if (!p || !p.in) return send(res, 403, { error: '你不在这个房间里' });
        const fn = actions[body.action];
        if (!fn) return send(res, 400, { error: '不认识的操作' });
        fn(r, p, body); broadcast(r);
        return send(res, 200, { ok: true });
      }
    }
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('not found');
  } catch (e) {
    if (typeof e === 'string') return send(res, 400, { error: e });
    console.error(e); send(res, 500, { error: '服务器出错了' });
  }
});

// 清理很久没人用的房间
setInterval(() => {
  const now = Date.now();
  for (const [code, r] of rooms) {
    const live = [...r.players.values()].some(p => p.conns.size);
    if (!live && now - r.touched > ROOM_TTL) rooms.delete(code);
  }
}, 600e3).unref();

server.listen(PORT, () => console.log(`牛一把已启动：http://localhost:${PORT}`));
