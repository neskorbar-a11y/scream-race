'use strict';

const express = require('express');
const http = require('http');
const path = require('path');
const { WebSocketServer } = require('ws');
const QRCode = require('qrcode');

const PORT = process.env.PORT || 3000;
const RACE_DURATION = Number(process.env.RACE_DURATION) || 30; // секунд гонки
const COUNTDOWN = Number(process.env.COUNTDOWN) || 5;          // секунд отсчёта
const SPEED = Number(process.env.SPEED) || 0.03;               // прогресс/сек при мощности 100%

const TEAM_NAMES = ['Олени', 'Снеговики', 'Эльфы', 'Пингвины', 'Медведи', 'Снежинки', 'Пряники', 'Мандарины', 'Хлопушки', 'Гномы'];
const TEAM_EMOJI = ['🦌', '⛄', '🧝', '🐧', '🐻', '❄️', '🍪', '🍊', '🎉', '🧙'];

const app = express();
app.set('trust proxy', 1);
app.use(express.static(path.join(__dirname, 'public')));

// Публичный адрес для QR. Если задана переменная PUBLIC_URL — берём её
// (например https://scream-race-xxxx.onrender.com), иначе строим по адресу запроса.
const PUBLIC_URL = (process.env.PUBLIC_URL || '').replace(/\/+$/, '');
function guestUrl(req) {
  if (req.query && req.query.u) return String(req.query.u);
  if (PUBLIC_URL) return PUBLIC_URL + '/';
  return `${req.protocol}://${req.get('host')}/`;
}

// Текущее состояние
app.get('/api/state', (req, res) => res.json(snapshot()));

// Итоги со списками имён по командам (для экрана и пульта)
function resultsData() {
  const teams = state.teams.map((t) => {
    const names = [];
    for (const pid of t.members) {
      const p = participants.get(pid);
      if (p) names.push(p.name);
    }
    names.sort((a, b) => a.localeCompare(b, 'ru'));
    return {
      id: t.id,
      table: t.id + 1,
      name: t.name,
      emoji: t.emoji,
      progress: +t.progress.toFixed(4),
      members: t.members.size,
      names,
    };
  });
  const winner = state.winnerTeamId != null ? teams.find((x) => x.id === state.winnerTeamId) : null;
  return { phase: state.phase, winnerTeamId: state.winnerTeamId, winner, teams };
}
app.get('/api/results', (req, res) => res.json(resultsData()));

// Текст ссылки для экрана (чтобы было видно, куда ведёт QR)
app.get('/api/url', (req, res) => {
  res.json({ url: guestUrl(req) });
});

// QR-код со ссылкой на страницу гостя
app.get('/api/qr.png', async (req, res) => {
  try {
    const url = guestUrl(req);
    const buf = await QRCode.toBuffer(String(url), { width: 720, margin: 1, errorCorrectionLevel: 'M' });
    res.type('png').send(buf);
  } catch (err) {
    res.status(500).end();
  }
});

const server = http.createServer(app);
const wss = new WebSocketServer({ server });

const participants = new Map(); // id -> { id, name, teamId, level, lastLevelAt, ws }
const state = {
  phase: 'lobby', // lobby | countdown | race | results
  teams: [],
  countdownEndsAt: 0,
  raceEndsAt: 0,
  winnerTeamId: null,
};

function makeTeams(n) {
  state.teams = [];
  for (let i = 0; i < n; i++) {
    state.teams.push({
      id: i,
      name: TEAM_NAMES[i % TEAM_NAMES.length],
      emoji: TEAM_EMOJI[i % TEAM_EMOJI.length],
      progress: 0,
      power: 0,
      online: 0,
      members: new Set(),
    });
  }
}
makeTeams(7);

function snapshot() {
  const now = Date.now();
  let timeLeft = 0;
  if (state.phase === 'race') timeLeft = Math.max(0, (state.raceEndsAt - now) / 1000);
  else if (state.phase === 'countdown') timeLeft = Math.max(0, (state.countdownEndsAt - now) / 1000);
  return {
    type: 'state',
    phase: state.phase,
    timeLeft: +timeLeft.toFixed(2),
    duration: RACE_DURATION,
    winnerTeamId: state.winnerTeamId,
    teams: state.teams.map((t) => ({
      id: t.id,
      table: t.id + 1,
      name: t.name,
      emoji: t.emoji,
      progress: +t.progress.toFixed(4),
      power: +t.power.toFixed(3),
      members: t.members.size,
      online: t.online,
    })),
  };
}

function broadcast() {
  const data = JSON.stringify(snapshot());
  for (const ws of wss.clients) {
    if (ws.readyState === 1) ws.send(data);
  }
}

function notifyJoined(p) {
  const t = state.teams[p.teamId];
  if (!t) return;
  if (p.ws && p.ws.readyState === 1) {
    p.ws.send(JSON.stringify({
      type: 'joined', id: p.id, name: p.name,
      teamId: t.id, table: t.id + 1, teamName: t.name, emoji: t.emoji,
    }));
  }
}

function join(ws, name, id, table) {
  name = String(name || '').trim().slice(0, 20) || 'Гость';

  // переподключение уже зарегистрированного гостя
  let p = id && participants.get(id);
  if (p) {
    p.ws = ws;
    p.name = name;
    ws.participantId = p.id;
    const team = state.teams.find((t) => t.id === p.teamId) || state.teams[0];
    p.teamId = team.id;
    p.table = team.id + 1;
    notifyJoined(p);
    broadcast();
    return;
  }

  // гость выбрал стол (1 = «Стол 1») — ставим в команду этого стола
  let team = null;
  const tn = Number(table) | 0;
  if (tn >= 1 && tn <= state.teams.length) team = state.teams[tn - 1];

  // стол не выбран — в команду с наименьшим числом участников
  if (!team) {
    team = state.teams[0];
    for (const t of state.teams) {
      if (t.members.size < team.members.size) team = t;
    }
  }
  const pid = Math.random().toString(36).slice(2, 10);
  p = { id: pid, name, teamId: team.id, table: team.id + 1, level: 0, lastLevelAt: 0, ws };
  team.members.add(pid);
  participants.set(pid, p);
  ws.participantId = pid;
  notifyJoined(p);
  broadcast();
}

function start() {
  if (state.phase === 'countdown' || state.phase === 'race') return;
  for (const t of state.teams) { t.progress = 0; t.power = 0; }
  state.winnerTeamId = null;
  state.phase = 'countdown';
  state.countdownEndsAt = Date.now() + COUNTDOWN * 1000;
  broadcast();
}

function finish() {
  let best = null;
  for (const t of state.teams) {
    if (!best || t.progress > best.progress) best = t;
  }
  state.winnerTeamId = best ? best.id : null;
  state.phase = 'results';
  broadcast();
}

function reset() {
  state.phase = 'lobby';
  state.winnerTeamId = null;
  for (const t of state.teams) { t.progress = 0; t.power = 0; }
  for (const p of participants.values()) p.level = 0;
  broadcast();
}

function setTeams(n) {
  if (state.phase !== 'lobby') return;
  n = Math.max(2, Math.min(10, n | 0));
  makeTeams(n);
  const counts = new Array(n).fill(0);
  const rest = [];
  for (const p of participants.values()) {
    if (p.table >= 1 && p.table <= n) {
      const t = state.teams[p.table - 1];
      p.teamId = t.id;
      t.members.add(p.id);
      counts[t.id]++;
      notifyJoined(p);
    } else rest.push(p);
  }
  for (const p of rest) {
    let best = 0;
    for (let k = 1; k < n; k++) if (counts[k] < counts[best]) best = k;
    const t = state.teams[best];
    p.teamId = t.id;
    p.table = t.id + 1;
    t.members.add(p.id);
    counts[t.id]++;
    notifyJoined(p);
  }
  broadcast();
}

// Главный цикл: 20 раз в секунду считаем мощности и двигаем бегунков
let lastTick = Date.now();
setInterval(() => {
  const now = Date.now();
  const dt = Math.min(0.2, (now - lastTick) / 1000);
  lastTick = now;

  // если гость замолчал — его вклад обнуляется
  for (const p of participants.values()) {
    if (now - p.lastLevelAt > 500) p.level = 0;
  }

  for (const t of state.teams) {
    let sum = 0;
    let online = 0;
    for (const pid of t.members) {
      const p = participants.get(pid);
      if (p && p.ws && p.ws.readyState === 1) {
        online++;
        if (now - p.lastLevelAt < 1000) sum += p.level;
      }
    }
    t.online = online;
    // мощность команды: сумма уровней / (состав * 0.7), чтобы не требовалось 100% состава
    t.power = Math.min(1, sum / Math.max(1, t.members.size * 0.7));
  }

  if (state.phase === 'countdown' && now >= state.countdownEndsAt) {
    state.phase = 'race';
    state.raceEndsAt = now + RACE_DURATION * 1000;
  } else if (state.phase === 'race') {
    for (const t of state.teams) {
      t.progress = Math.min(1, t.progress + t.power * SPEED * dt);
    }
    if (state.teams.some((t) => t.progress >= 1) || now >= state.raceEndsAt) {
      finish();
      return;
    }
  }
  broadcast();
}, 50);

wss.on('connection', (ws) => {
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  ws.send(JSON.stringify(snapshot()));

  ws.on('message', (raw) => {
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    switch (m.type) {
      case 'join':
        join(ws, m.name, m.id, m.table);
        break;
      case 'level': {
        const p = participants.get(ws.participantId);
        if (p) {
          p.level = Math.max(0, Math.min(1, Number(m.v) || 0));
          p.lastLevelAt = Date.now();
        }
        break;
      }
      case 'admin':
        if (m.cmd === 'start') start();
        else if (m.cmd === 'reset') reset();
        else if (m.cmd === 'finish') { if (state.phase === 'race') finish(); }
        else if (m.cmd === 'teams') setTeams(Number(m.n) || 7);
        break;
    }
  });

  ws.on('close', () => {
    const p = participants.get(ws.participantId);
    if (p && p.ws === ws) p.ws = null;
  });
});

// keep-alive пинги
setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) { ws.terminate(); continue; }
    ws.isAlive = false;
    try { ws.ping(); } catch (e) { /* ignore */ }
  }
}, 30000);

server.listen(PORT, () => {
  console.log(`Scream race server: http://localhost:${PORT}`);
  console.log(`Экран:  http://localhost:${PORT}/screen.html`);
  console.log(`Админ:  http://localhost:${PORT}/admin.html`);
});
