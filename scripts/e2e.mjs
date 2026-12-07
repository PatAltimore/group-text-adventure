// Two-player smoke test over real WebSockets.
// Run against `npm run dev`, or set BASE to a deployed host name.

const BASE = process.env.BASE || 'localhost:8787';
const scheme = BASE.startsWith('localhost') ? 'ws' : 'wss';
const gameId = 'E2E' + Math.random().toString(36).slice(2, 7).toUpperCase();

function connect() {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${scheme}://${BASE}/api/ws?gameId=${gameId}`);
    ws.inbox = [];
    ws.say = (message) => ws.send(JSON.stringify(message));
    ws.onmessage = (e) => ws.inbox.push(JSON.parse(e.data));
    ws.onopen = () => resolve(ws);
    ws.onerror = () => reject(new Error('socket error'));
  });
}

async function next(ws, type, timeout = 5000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const i = ws.inbox.findIndex((m) => m.type === type);
    if (i >= 0) return ws.inbox.splice(i, 1)[0];
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`timed out waiting for "${type}"; got ${JSON.stringify(ws.inbox).slice(0, 300)}`);
}

async function step(name, run) {
  const started = Date.now();
  await run();
  console.log(`PASS  ${name} (${Date.now() - started} ms)`);
}

const expect = (ok, what) => { if (!ok) throw new Error(what); };

const http = scheme === 'wss' ? 'https' : 'http';
const get = (path) => fetch(`${http}://${BASE}${path}`);

try {
  await step('the page and API are served', async () => {
    expect((await (await get('/')).text()).includes('app.js'), 'no client page');
    const list = await (await get('/api/worlds')).json();
    expect(list.length === 16 && list.every((w) => w.id && w.name), 'bad world list');
    expect((await (await get('/api/health')).json()).status === 'ok', 'unhealthy');
    expect((await (await get('/api/worlds/alcatraz-ghosts')).json()).rooms, 'no world definition');
    expect((await get('/api/worlds/nope')).status === 404, 'unknown world not 404');
  });

  const host = await connect();
  let guest = await connect();
  let guestId;

  await step('joining a missing game is refused', async () => {
    guest.say({ type: 'join', playerName: 'Bob' });
    await next(guest, 'gameNotFound');
  });
  await step('host creates a game in the largest world', async () => {
    host.say({ type: 'join', playerName: 'Alice', worldId: 'alcatraz-ghosts' });
    await next(host, 'gameInfo');
  });
  await step('guest joins', async () => {
    guest.say({ type: 'join', playerName: 'Bob' });
    guestId = (await next(guest, 'gameInfo')).playerId;
  });
  await step('host starts the game', async () => {
    host.say({ type: 'startGame' });
    await next(host, 'gameStart');
    await next(guest, 'gameStart');
  });
  await step('a command reaches both players', async () => {
    host.say({ type: 'command', text: 'say hello' });
    expect((await next(guest, 'message')).text.includes('hello'), 'guest did not hear');
  });
  await step('closing a socket leaves a ghost', async () => {
    host.inbox.length = 0;
    guest.close();
    const event = await next(host, 'playerEvent');
    expect(event.event === 'disconnected', `got ${event.event}`);
  });
  await step('reconnecting restores the player', async () => {
    guest = await connect();
    guest.say({ type: 'join', playerName: 'Bob', rejoin: true, playerId: guestId });
    const info = await next(guest, 'gameInfo');
    expect(info.reconnected && info.room, 'not restored');
  });

  host.close();
  guest.close();
  console.log('\nAll checks passed');
  process.exit(0);
} catch (err) {
  console.log(`FAIL  ${err.message}`);
  process.exit(1);
}
