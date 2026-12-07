// Cloudflare Worker entry point.

import { GameRoom as BaseGameRoom } from './game-room.js';
import { worlds } from './worlds.generated.js';

export class GameRoom extends BaseGameRoom {
  loadWorldJson(worldId) {
    if (!Object.hasOwn(worlds, worldId)) throw new Error(`Unknown world "${worldId}"`);
    return worlds[worldId];
  }
}

const GAME_ID = /^[A-Za-z0-9_-]{1,32}$/;

const worldList = Object.entries(worlds)
  .map(([id, world]) => ({
    id,
    name: world.name || id,
    description: world.description || '',
    synopsis: world.synopsis || '',
    displayOrder: world.displayOrder,
  }))
  .sort((a, b) => (a.displayOrder ?? Infinity) - (b.displayOrder ?? Infinity));

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === '/api/ws') {
      if (request.headers.get('Upgrade') !== 'websocket') {
        return new Response('Expected a WebSocket upgrade', { status: 426 });
      }
      const gameId = url.searchParams.get('gameId') || '';
      if (!GAME_ID.test(gameId)) return new Response('Missing or invalid gameId', { status: 400 });
      return env.GAME_ROOM.get(env.GAME_ROOM.idFromName(gameId)).fetch(request);
    }

    if (url.pathname === '/api/worlds') return Response.json(worldList);

    // A full world definition, for the world editor's presets.
    const world = url.pathname.match(/^\/api\/worlds\/([A-Za-z0-9_-]+)$/);
    if (world) {
      return Object.hasOwn(worlds, world[1])
        ? Response.json(worlds[world[1]])
        : new Response('Unknown world', { status: 404 });
    }

    if (url.pathname === '/api/health') {
      return Response.json({ status: 'ok', worlds: worldList.length, time: new Date().toISOString() });
    }

    // Everything else that is not a static file in client/
    return new Response('Not found', { status: 404 });
  },
};
