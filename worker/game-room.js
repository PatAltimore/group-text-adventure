// game-room.js — Durable Object shell around the room logic. One instance per
// game: it owns the game's WebSockets, its saved session and its expiry alarm.

import { DurableObject } from 'cloudflare:workers';
import { createRoom } from './room.js';

const DAY_MS = 24 * 60 * 60 * 1000;
export const IDLE_EXPIRY_MS = 30 * DAY_MS;

export class GameRoom extends DurableObject {
  // Messages are handled one at a time, in arrival order
  queue = Promise.resolve();

  /** Subclasses supply the worlds. Throws if the world is unknown. */
  loadWorldJson(worldId) {
    throw new Error(`No worlds configured (asked for "${worldId}")`);
  }

  async fetch(request) {
    const gameId = new URL(request.url).searchParams.get('gameId');
    const [client, server] = Object.values(new WebSocketPair());
    const connectionId = crypto.randomUUID();

    // Hibernation API: tags and attachments survive eviction from memory
    this.ctx.acceptWebSocket(server, [connectionId]);
    server.serializeAttachment({ connectionId, gameId, member: false });

    return new Response(null, { status: 101, webSocket: client });
  }

  webSocketMessage(ws, message) {
    const text = typeof message === 'string' ? message : new TextDecoder().decode(message);
    const { connectionId, gameId } = ws.deserializeAttachment();
    return this.enqueue(() => this.room(gameId).message(connectionId, text));
  }

  async webSocketClose(ws) {
    await this.drop(ws);
    try {
      ws.close(1000);
    } catch {
      // Already closed
    }
  }

  webSocketError(ws) {
    return this.drop(ws);
  }

  async alarm() {
    // Someone is still connected, so the game is not abandoned yet
    if (this.ctx.getWebSockets().length > 0) {
      await this.ctx.storage.setAlarm(Date.now() + IDLE_EXPIRY_MS);
      return;
    }
    await this.ctx.storage.deleteAll();
  }

  drop(ws) {
    const { connectionId, gameId } = ws.deserializeAttachment();
    return this.enqueue(() => this.room(gameId).disconnect(connectionId));
  }

  enqueue(task) {
    const result = this.queue.then(task);
    this.queue = result.catch((err) => console.error(err.stack || err.message));
    return this.queue;
  }

  /** Push the expiry back, writing at most once a day to spare the quota. */
  async touch() {
    const expiry = Date.now() + IDLE_EXPIRY_MS;
    const current = await this.ctx.storage.getAlarm();
    if (current === null || current < expiry - DAY_MS) {
      await this.ctx.storage.setAlarm(expiry);
    }
  }

  socket(connectionId) {
    return this.ctx.getWebSockets(connectionId)[0];
  }

  setMember(connectionId, member) {
    const ws = this.socket(connectionId);
    if (ws) ws.serializeAttachment({ ...ws.deserializeAttachment(), member });
  }

  deliver(ws, message) {
    try {
      ws.send(JSON.stringify(message));
    } catch (err) {
      // The connection may have dropped; its close event will tidy up
      console.warn(`Failed to send: ${err.message}`);
    }
  }

  room(gameId) {
    return createRoom({
      gameId,
      send: (connectionId, message) => {
        const ws = this.socket(connectionId);
        if (ws) this.deliver(ws, message);
      },
      broadcast: (message) => {
        for (const ws of this.ctx.getWebSockets()) {
          if (ws.deserializeAttachment().member) this.deliver(ws, message);
        }
      },
      isMember: (connectionId) => !!this.socket(connectionId)?.deserializeAttachment().member,
      addMember: (connectionId) => this.setMember(connectionId, true),
      removeMember: (connectionId) => this.setMember(connectionId, false),
      load: async () => (await this.ctx.storage.get('session')) ?? null,
      save: async (session) => {
        await this.ctx.storage.put('session', session);
        await this.touch();
      },
      loadWorldJson: (worldId) => this.loadWorldJson(worldId),
    });
  }
}
