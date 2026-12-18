// Симуляция: 70 гостей + админ + экран
const WebSocket = require('ws');
const URL = process.env.URL || 'ws://localhost:3777';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function client() {
  return new Promise((res) => { const ws = new WebSocket(URL); ws.on('open', () => res(ws)); });
}
(async () => {
  const screen = await client();
  let last = null;
  screen.on('message', (d) => { const m = JSON.parse(d); if (m.type === 'state') last = m; });
  const phones = [];
  const teamOf = new Map();
  for (let i = 0; i < 70; i++) {
    const ws = await client();
    ws.on('message', (d) => { const m = JSON.parse(d); if (m.type === 'joined') teamOf.set(ws, m.teamId); });
    ws.send(JSON.stringify({ type: 'join', name: 'Гость ' + i }));
    phones.push(ws);
  }
  await sleep(300);
  console.log('Команды:', last.teams.map((t) => t.name + ':' + t.members).join(', '));
  const admin = await client();
  admin.send(JSON.stringify({ type: 'admin', cmd: 'start' }));
  await sleep(300);
  console.log('Фаза после старта:', last.phase);
  const int = setInterval(() => {
    phones.forEach((ws) => {
      const tid = teamOf.get(ws) ?? 0;
      const v = tid === 0 ? 0.95 : tid === 1 ? 0.15 : 0.55;
      ws.send(JSON.stringify({ type: 'level', v }));
    });
  }, 50);
  const t0 = Date.now();
  while (last.phase !== 'results' && Date.now() - t0 < 10000) await sleep(100);
  clearInterval(int);
  console.log('Итог:', last.phase, 'победитель:', last.teams[last.winnerTeamId].name);
  console.log(last.teams.map((t) => `${t.emoji} ${t.name}: ${Math.round(t.progress * 100)}%`).join(' | '));
  admin.send(JSON.stringify({ type: 'admin', cmd: 'reset' }));
  await sleep(300);
  console.log('После сброса:', last.phase);
  process.exit(0);
})();
