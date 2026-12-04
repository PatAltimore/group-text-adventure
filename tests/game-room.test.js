import { describe, test, expect, jest } from '@jest/globals';
import { readFileSync } from 'node:fs';

const { GameRoom, IDLE_EXPIRY_MS } = await import('../worker/game-room.js');
const testWorld = JSON.parse(readFileSync(new URL('./test-world.json', import.meta.url), 'utf8'));

function fakeSocket(connectionId) {
  let attachment = { connectionId, gameId: 'ABCD', member: false };
  return {
    connectionId,
    sent: [],
    send(text) { this.sent.push(JSON.parse(text)); },
    close() {},
    serializeAttachment(value) { attachment = structuredClone(value); },
    deserializeAttachment: () => structuredClone(attachment),
  };
}

function setup() {
  const sockets = [];
  const data = new Map();
  let alarm = null;
  const storage = {
    get: async (key) => structuredClone(data.get(key)),
    put: async (key, value) => { data.set(key, structuredClone(value)); },
    getAlarm: async () => alarm,
    setAlarm: jest.fn(async (time) => { alarm = time; }),
    deleteAll: jest.fn(async () => data.clear()),
  };
  const ctx = {
    storage,
    getWebSockets: (tag) => sockets.filter((s) => !tag || s.connectionId === tag),
  };
  class TestRoom extends GameRoom {
    loadWorldJson() { return testWorld; }
  }
  const room = new TestRoom(ctx, {});
  const open = (id) => { const ws = fakeSocket(id); sockets.push(ws); return ws; };
  const say = (ws, message) => room.webSocketMessage(ws, JSON.stringify(message));
  const close = async (ws) => { await room.webSocketClose(ws); sockets.splice(sockets.indexOf(ws), 1); };
  return { room, storage, data, open, say, close };
}

describe('GameRoom', () => {
  test('saves the session and broadcasts only to joined sockets', async () => {
    const { data, open, say } = setup();
    const host = open('c1');
    const lurker = open('c2');
    await say(host, { type: 'join', playerName: 'Alice', worldId: 'x' });

    expect(data.get('session').players.c1.name).toBe('Alice');
    expect(host.sent.map((m) => m.type)).toEqual(['gameInfo', 'playerEvent']);
    expect(lurker.sent).toEqual([]);
  });

  test('simultaneous joins are handled one at a time, losing neither', async () => {
    const { data, open, say } = setup();
    const host = open('c1');
    await say(host, { type: 'join', playerName: 'Alice', worldId: 'x' });
    await Promise.all(
      ['c2', 'c3'].map((id) => say(open(id), { type: 'join', playerName: id }))
    );
    expect(Object.keys(data.get('session').players).sort()).toEqual(['c1', 'c2', 'c3']);
  });

  test('accepts binary messages', async () => {
    const { room, open } = setup();
    const ws = open('c1');
    await room.webSocketMessage(ws, new TextEncoder().encode('{"type":"nope"}').buffer);
    expect(ws.sent[0].text).toMatch(/Unknown message type/);
  });

  test('closing a socket leaves a ghost', async () => {
    const { data, open, say, close } = setup();
    const host = open('c1');
    const guest = open('c2');
    await say(host, { type: 'join', playerName: 'Alice', worldId: 'x' });
    await say(guest, { type: 'join', playerName: 'Bob' });
    await close(guest);

    expect(data.get('session').ghosts.Bob).toBeDefined();
    expect(host.sent.some((m) => m.event === 'disconnected')).toBe(true);
  });

  test('sets the expiry alarm once, not on every save', async () => {
    const { storage, open, say } = setup();
    const host = open('c1');
    await say(host, { type: 'join', playerName: 'Alice', worldId: 'x' });
    await say(host, { type: 'command', text: 'look' });
    await say(host, { type: 'command', text: 'look' });

    expect(storage.setAlarm).toHaveBeenCalledTimes(1);
    expect(storage.setAlarm.mock.calls[0][0]).toBeGreaterThan(Date.now() + IDLE_EXPIRY_MS - 5000);
  });

  test('the alarm deletes an abandoned game but not an occupied one', async () => {
    const { room, storage, open, say, close } = setup();
    const host = open('c1');
    await say(host, { type: 'join', playerName: 'Alice', worldId: 'x' });

    await room.alarm();
    expect(storage.deleteAll).not.toHaveBeenCalled();

    await close(host);
    await room.alarm();
    expect(storage.deleteAll).toHaveBeenCalled();
  });
});
