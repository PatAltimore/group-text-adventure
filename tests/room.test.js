import { describe, test, expect } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { createRoom } from '../worker/room.js';

const testWorld = JSON.parse(readFileSync(new URL('./test-world.json', import.meta.url), 'utf8'));
const trapWorld = {
  name: 'Trap World',
  startRoom: 'hall',
  rooms: { hall: { name: 'Hall', description: 'A hall.', exits: {}, items: ['bomb'], hazards: [] } },
  items: { bomb: { name: 'Bomb', description: 'Ticking.', portable: true, hazardItem: true, deathText: 'Boom.' } },
  puzzles: {},
};
const worlds = { 'test-world': testWorld, trap: trapWorld, broken: { name: 'Broken' } };

/** A room wired to in-memory fakes. `stored` is JSON, as real storage would be. */
function setup() {
  const inbox = {};
  const members = new Set();
  let stored = null;
  let ids = 0;

  const send = (id, message) => (inbox[id] ||= []).push(structuredClone(message));
  const io = {
    gameId: 'ABCD',
    send,
    broadcast: (message) => members.forEach((id) => send(id, message)),
    isMember: (id) => members.has(id),
    addMember: (id) => members.add(id),
    removeMember: (id) => members.delete(id),
    load: async () => (stored ? JSON.parse(stored) : null),
    save: async (session) => { stored = JSON.stringify(session); },
    loadWorldJson: (worldId) => {
      if (!Object.hasOwn(worlds, worldId)) throw new Error('unknown world');
      return worlds[worldId];
    },
    newId: () => `uuid-${++ids}`,
    log: { error: () => {} },
  };

  // A fresh room per message proves nothing depends on in-memory state,
  // which a hibernating Durable Object would lose.
  const say = (id, data) => createRoom(io).message(id, JSON.stringify(data));

  return {
    say,
    raw: (id, text) => createRoom(io).message(id, text),
    drop: (id) => createRoom(io).disconnect(id),
    join: (id, playerName, extra = {}) => say(id, { type: 'join', playerName, ...extra }),
    command: (id, text) => say(id, { type: 'command', text }),
    session: () => JSON.parse(stored),
    members,
    got: (id, type) => (inbox[id] || []).filter((m) => !type || m.type === type),
    last: (id) => (inbox[id] || []).at(-1),
    clear: () => Object.keys(inbox).forEach((k) => delete inbox[k]),
  };
}

async function twoPlayers(worldId = 'test-world') {
  const game = setup();
  await game.join('c1', 'Alice', { worldId });
  await game.join('c2', 'Bob');
  game.clear();
  return game;
}

describe('join', () => {
  test('a non-host joining a game that does not exist gets gameNotFound', async () => {
    const game = setup();
    await game.join('c1', 'Alice');

    expect(game.got('c1')).toHaveLength(1);
    expect(game.last('c1')).toMatchObject({ type: 'gameNotFound', gameId: 'ABCD' });
    expect(game.last('c1').text).toMatch(/no longer exists/i);
    expect(game.session()).toBeNull();
    expect(game.members.size).toBe(0);
  });

  test('a host with a worldId creates the game', async () => {
    const game = setup();
    await game.join('c1', 'Alice', { worldId: 'test-world' });

    expect(game.got('c1', 'gameInfo')[0]).toMatchObject({ playerId: 'uuid-1', players: ['Alice'], reconnected: false });
    expect(game.session().hostPlayerId).toBe('c1');
    expect(game.members.has('c1')).toBe(true);
  });

  test('an unknown or invalid world reports an error and creates nothing', async () => {
    const game = setup();
    await game.join('c1', 'Alice', { worldId: 'nope' });
    expect(game.last('c1').text).toMatch(/Could not load/);
    await game.join('c1', 'Alice', { worldId: 'broken' });
    expect(game.last('c1').text).toMatch(/configuration errors/);
    expect(game.session()).toBeNull();
  });

  test('a name is required', async () => {
    const game = setup();
    await game.join('c1', '   ', { worldId: 'test-world' });
    expect(game.last('c1').text).toBe('Player name is required.');
  });

  test('duplicate names are changed and everyone hears about the arrival', async () => {
    const game = setup();
    await game.join('c1', 'Alice', { worldId: 'test-world' });
    game.clear();
    await game.join('c2', 'Alice');

    expect(game.got('c2', 'message')[0].text).toMatch(/already taken/);
    expect(game.got('c1', 'playerEvent')[0].event).toBe('joined');
  });
});

describe('start and lobby settings', () => {
  test('only the host can start, and only once', async () => {
    const game = await twoPlayers();
    await game.say('c2', { type: 'startGame' });
    expect(game.last('c2').text).toBe('Only the host can start the game.');

    await game.say('c1', { type: 'startGame', deathTimeout: 999, sayScope: 'global', hintsEnabled: 'true' });
    expect(game.got('c1', 'gameStart')).toHaveLength(1);
    expect(game.got('c2', 'gameStart')[0].room.players).toEqual(['Alice']);
    expect(game.session()).toMatchObject({ started: true, deathTimeout: 60, sayScope: 'global', hintsEnabled: true });

    await game.say('c1', { type: 'startGame' });
    expect(game.last('c1').text).toBe('Game has already started.');
  });

  test.each([
    [{ type: 'setDeathTimeout', timeout: 15 }, 'deathTimeout', 15],
    [{ type: 'setHazardHints', value: true }, 'hazardHintsEnabled', true],
    [{ type: 'setSayScope', scope: 'global' }, 'sayScope', 'global'],
    [{ type: 'setHintsEnabled', enabled: false }, 'hintsEnabled', false],
  ])('%o is applied for the host only, before the start', async (message, key, value) => {
    const game = await twoPlayers();
    await game.say('c2', message);
    expect(game.last('c2').type).toBe('error');

    await game.say('c1', message);
    expect(game.session()[key]).toBe(value);

    await game.say('c1', { type: 'startGame' });
    await game.say('c1', message);
    expect(game.last('c1').text).toMatch(/after the game has started/);
  });

  test('an invalid say scope is rejected', async () => {
    const game = await twoPlayers();
    await game.say('c1', { type: 'setSayScope', scope: 'galaxy' });
    expect(game.last('c1').text).toMatch(/Invalid say scope/);
  });
});

describe('commands', () => {
  test('a connection that never joined is refused', async () => {
    const game = await twoPlayers();
    await game.command('stranger', 'look');
    expect(game.last('stranger').text).toMatch(/join a game first/);
  });

  test('responses reach the right players', async () => {
    const game = await twoPlayers();
    await game.command('c1', 'say hello');
    expect(game.got('c2', 'message')[0].text).toContain('hello');
    expect(game.got('c1', 'message')[0].text).toContain('hello');
  });

  test('empty commands are rejected', async () => {
    const game = await twoPlayers();
    await game.command('c1', '  ');
    expect(game.last('c1').text).toBe('Empty command.');
  });
});

describe('death and revival', () => {
  test('a dead player gets the death message, stays a member and can revive', async () => {
    const game = await twoPlayers('trap');
    const { playerId } = game.session().players.c1;
    await game.command('c1', 'take bomb');

    expect(game.got('c1', 'death')[0].deathText).toBe('Boom.');
    expect(game.got('c2', 'playerEvent')[0].event).toBe('died');
    expect(game.members.has('c1')).toBe(true);

    game.clear();
    await game.say('c1', { type: 'revive', playerId });
    expect(game.got('c1', 'revived')).toHaveLength(1);
    expect(game.session().players.c1.hp).toBe(3);
    expect(game.got('c2', 'playerEvent')[0].event).toBe('revived');
  });

  test('reviving with no ghost is an error', async () => {
    const game = await twoPlayers();
    await game.say('c1', { type: 'revive', playerId: 'uuid-1' });
    expect(game.last('c1').text).toBe('No ghost found to revive.');
  });
});

describe('disconnect and reconnect', () => {
  test('disconnecting leaves a ghost and tells the others', async () => {
    const game = await twoPlayers();
    await game.drop('c2');

    expect(game.session().ghosts.Bob).toBeDefined();
    expect(game.members.has('c2')).toBe(false);
    expect(game.got('c1', 'playerEvent')[0].event).toBe('disconnected');
    expect(game.got('c1', 'message')[0].text).toBe("Bob's ghost lingers here.");
    expect(game.got('c1', 'gameInfo')[0].players).toEqual(['Alice']);
  });

  test('rejoining with the same playerId restores the player', async () => {
    const game = await twoPlayers();
    await game.drop('c2');
    game.clear();
    await game.join('c3', 'Bob', { rejoin: true, playerId: 'uuid-2' });

    expect(game.got('c3', 'gameInfo')[0]).toMatchObject({ reconnected: true, playerId: 'uuid-2' });
    expect(game.session().players.c3.name).toBe('Bob');
    expect(game.got('c1', 'playerEvent')[0].event).toBe('reconnected');
  });

  test('a rejoin that beats the old disconnect takes over without a ghost', async () => {
    const game = await twoPlayers();
    await game.join('c3', 'Alice', { rejoin: true, playerId: 'uuid-1' });
    await game.drop('c1'); // the stale connection closes late

    const session = game.session();
    expect(Object.keys(session.players).sort()).toEqual(['c2', 'c3']);
    expect(session.ghosts?.Alice).toBeUndefined();
    expect(session.hostPlayerId).toBe('c3');
  });

  test('closing a connection that never joined does nothing', async () => {
    const game = await twoPlayers();
    await game.drop('stranger');
    expect(game.got('c1')).toHaveLength(0);
  });
});

describe('bad input', () => {
  test.each(['not json', 'null', '5'])('%s is rejected', async (text) => {
    const game = setup();
    await game.raw('c1', text);
    expect(game.last('c1').text).toBe('Invalid message format. Send JSON.');
  });

  test.each(['dance', 'toString', '__proto__'])('message type %s is unknown', async (type) => {
    const game = setup();
    await game.say('c1', { type });
    expect(game.last('c1').text).toMatch(/Unknown message type/);
  });
});
