// room.js — Game room logic, independent of any hosting platform.
// One room serves one game. Ported from api/src/functions/gameHub.js.

import {
  loadWorld,
  createGameSession,
  addPlayer,
  processCommand,
  getPlayerView,
  resolvePlayerName,
  disconnectPlayer,
  findGhostByPlayerId,
  reconnectPlayer,
  respawnPlayer,
} from '../api/src/game-engine.js';

/**
 * Create the logic for one game room.
 *
 * A "member" is a connection that has joined the game. Membership outlasts
 * death, so a dead player still receives broadcasts and can revive. A player's
 * key in session.players is always their connection ID.
 *
 * @param {object} io
 * @param {string} io.gameId
 * @param {(connectionId: string, message: object) => void} io.send
 * @param {(message: object) => void} io.broadcast - Send to every member.
 * @param {(connectionId: string) => boolean} io.isMember
 * @param {(connectionId: string) => void} io.addMember
 * @param {(connectionId: string) => void} io.removeMember
 * @param {() => Promise<object|null>} io.load - Load the saved session.
 * @param {(session: object) => Promise<void>} io.save
 * @param {(worldId: string) => object|Promise<object>} io.loadWorldJson - Throws if unknown.
 * @param {() => string} [io.newId]
 * @param {Pick<Console, 'error'>} [io.log]
 */
export function createRoom(io) {
  const {
    gameId,
    send,
    broadcast,
    isMember,
    addMember,
    removeMember,
    load,
    save,
    loadWorldJson,
    newId = () => crypto.randomUUID(),
    log = console,
  } = io;

  const sendError = (connectionId, text) => send(connectionId, { type: 'error', text });

  /** The saved session for a member, or null after telling them why not. */
  async function memberSession(connectionId, notJoinedText = 'You need to join a game first.') {
    if (!isMember(connectionId)) {
      sendError(connectionId, notJoinedText);
      return null;
    }
    const session = await load();
    if (!session) sendError(connectionId, 'Game session not found.');
    return session;
  }

  const playerNames = (session) => Object.values(session.players).map((p) => p.name);
  const ghostNames = (session) => Object.values(session.ghosts || {}).map((g) => g.playerName);

  async function createSession(connectionId, worldId) {
    let worldJson;
    try {
      worldJson = await loadWorldJson(worldId);
    } catch (err) {
      log.error(`[JOIN] Failed to load world "${worldId}": ${err.message}`);
      sendError(connectionId, `Could not load adventure "${worldId}". Please try another.`);
      return null;
    }
    try {
      const session = createGameSession(loadWorld(worldJson));
      session.hostPlayerId = connectionId;
      return session;
    } catch (err) {
      log.error(`[JOIN] World "${worldId}" failed validation: ${err.message}`);
      sendError(connectionId, `Adventure "${worldId}" has configuration errors. Please try another.`);
      return null;
    }
  }

  /** Restore a returning player from their ghost or their stale connection. */
  async function rejoin(session, connectionId, clientPlayerId) {
    const ghostMatch = findGhostByPlayerId(session, clientPlayerId);
    if (ghostMatch) {
      reconnectPlayer(session, ghostMatch.ghostName, connectionId);
    } else {
      // New connection arrived before the old one reported closing
      const entry = Object.entries(session.players).find(
        ([id, p]) => p.playerId === clientPlayerId && id !== connectionId
      );
      if (!entry) return false;
      const [oldId, oldPlayer] = entry;
      session.players[connectionId] = {
        name: oldPlayer.name,
        playerId: oldPlayer.playerId,
        room: oldPlayer.room,
        inventory: [...oldPlayer.inventory],
        hp: oldPlayer.hp,
        visitedRooms: oldPlayer.visitedRooms,
      };
      delete session.players[oldId];
      removeMember(oldId);
    }

    const player = session.players[connectionId];
    player.connectionId = connectionId;
    if (!session.players[session.hostPlayerId]) session.hostPlayerId = connectionId;

    await save(session);
    addMember(connectionId);

    const players = playerNames(session);
    const info = {
      type: 'gameInfo',
      gameId,
      playerId: player.playerId,
      playerCount: players.length,
      players,
      reconnected: true,
      inventory: player.inventory.map((itemId) => {
        const item = session.world.items[itemId];
        return item ? { name: item.name, description: item.description } : { name: itemId };
      }),
      ghosts: ghostNames(session),
      adventureName: session.world?.name || '',
      gameCode: gameId,
    };
    if (session.started) info.room = getPlayerView(session, connectionId);
    send(connectionId, info);

    broadcast({
      type: 'playerEvent',
      event: 'reconnected',
      playerName: player.name,
      text: `${player.name}'s ghost stirs... ${player.name} has reconnected!`,
    });
    return true;
  }

  async function join(connectionId, data) {
    const playerName = (data.playerName || '').trim();
    if (!playerName) {
      sendError(connectionId, 'Player name is required.');
      return;
    }

    let session = await load();
    if (!session) {
      // Only the host (who provides a worldId) creates games
      if (!data.worldId) {
        send(connectionId, {
          type: 'gameNotFound',
          text: 'This game no longer exists. It may have expired or been deleted.',
          gameId,
        });
        return;
      }
      session = await createSession(connectionId, data.worldId);
      if (!session) return;
    }

    if (data.rejoin === true && data.playerId) {
      if (await rejoin(session, connectionId, data.playerId)) return;
    }

    const resolved = resolvePlayerName(session, playerName);
    const playerId = newId(); // persistent identity, kept by the client

    addPlayer(session, connectionId, resolved.name);
    session.players[connectionId].connectionId = connectionId;
    session.players[connectionId].playerId = playerId;

    await save(session);
    addMember(connectionId);

    const players = playerNames(session);
    const info = {
      type: 'gameInfo',
      gameId,
      playerId,
      playerCount: players.length,
      players,
      reconnected: false,
      ghosts: ghostNames(session),
      adventureName: session.world?.name || '',
      gameCode: gameId,
    };
    if (session.started) info.room = getPlayerView(session, connectionId);
    send(connectionId, info);

    if (resolved.wasChanged) {
      send(connectionId, {
        type: 'message',
        text: `The name '${resolved.originalName}' is already taken. You are now known as '${resolved.name}'!`,
      });
    }

    broadcast({ type: 'playerEvent', event: 'joined', playerName: resolved.name });
  }

  async function startGame(connectionId, data) {
    const session = await memberSession(connectionId);
    if (!session) return;
    if (session.hostPlayerId !== connectionId) {
      sendError(connectionId, 'Only the host can start the game.');
      return;
    }
    if (session.started) {
      sendError(connectionId, 'Game has already started.');
      return;
    }

    session.started = true;
    const isTrue = (value) => value === true || value === 'true';
    if (data.deathTimeout) {
      session.deathTimeout = Math.max(5, Math.min(60, parseInt(data.deathTimeout) || 30));
    }
    if (data.hazardHintsEnabled !== undefined) {
      session.hazardHintsEnabled = isTrue(data.hazardHintsEnabled);
    }
    if (data.sayScope) {
      session.sayScope = ['room', 'global'].includes(data.sayScope) ? data.sayScope : 'room';
    }
    if (data.hintsEnabled !== undefined) {
      session.hintsEnabled = isTrue(data.hintsEnabled);
    }
    await save(session);

    // Each player gets their own view, so this is not a broadcast
    for (const [playerId, player] of Object.entries(session.players)) {
      if (!player.connectionId) continue;
      const view = getPlayerView(session, playerId);
      if (!view) continue;
      send(player.connectionId, {
        type: 'gameStart',
        room: view,
        deathTimeout: session.deathTimeout || 30,
        hazardHintsEnabled: session.hazardHintsEnabled !== false,
        sayScope: session.sayScope || 'room',
        hintsEnabled: session.hintsEnabled !== false,
        adventureName: session.world?.name || '',
        gameCode: gameId,
        shareHint: 'Invite others to join by selecting the Share button! 📤',
      });
    }
  }

  async function command(connectionId, data) {
    const text = (data.text || '').trim();
    if (!text) {
      sendError(connectionId, 'Empty command.');
      return;
    }
    const session = await memberSession(
      connectionId,
      'You need to join a game first. Send { "type": "join", "playerName": "YourName" }.'
    );
    if (!session) return;

    const result = processCommand(session, connectionId, text);
    await save(result.session);

    for (const response of result.responses) {
      if (response.playerId === 'all') {
        broadcast(response.message);
      } else if (response.playerId === connectionId) {
        // Direct, because a player who just died is no longer in the session
        send(connectionId, response.message);
      } else {
        const target = result.session.players[response.playerId];
        if (target?.connectionId) send(target.connectionId, response.message);
      }
    }
  }

  /** A host-only lobby setting. `apply` returns the confirmation or an error. */
  function hostSetting({ hostError, startedError, apply }) {
    return async (connectionId, data) => {
      const session = await memberSession(connectionId);
      if (!session) return;
      if (session.hostPlayerId !== connectionId) {
        sendError(connectionId, hostError);
        return;
      }
      if (session.started) {
        sendError(connectionId, startedError);
        return;
      }
      const { text, error } = apply(session, data);
      if (error) {
        sendError(connectionId, error);
        return;
      }
      await save(session);
      send(connectionId, { type: 'message', text });
    };
  }

  const setDeathTimeout = hostSetting({
    hostError: 'Only the host can set the death timeout.',
    startedError: 'Cannot change death timeout after the game has started.',
    apply(session, data) {
      session.deathTimeout = Math.min(60, Math.max(5, Number(data.timeout) || 30));
      return { text: `Death timeout set to ${session.deathTimeout} seconds.` };
    },
  });

  const setHazardHints = hostSetting({
    hostError: 'Only the host can toggle hazard hints.',
    startedError: 'Cannot change hazard hints after the game has started.',
    apply(session, data) {
      session.hazardHintsEnabled = !!data.value;
      return { text: `Hazard hints ${session.hazardHintsEnabled ? 'enabled' : 'disabled'}.` };
    },
  });

  const setSayScope = hostSetting({
    hostError: 'Only the host can set the say scope.',
    startedError: 'Cannot change say scope after the game has started.',
    apply(session, data) {
      if (data.scope !== 'room' && data.scope !== 'global') {
        return { error: 'Invalid say scope. Use "room" or "global".' };
      }
      session.sayScope = data.scope;
      return { text: `Say scope set to ${data.scope === 'global' ? 'Global (all players)' : 'Room only'}.` };
    },
  });

  const setHintsEnabled = hostSetting({
    hostError: 'Only the host can toggle hints.',
    startedError: 'Cannot change hints after the game has started.',
    apply(session, data) {
      session.hintsEnabled = data.enabled === true || data.enabled === 'true';
      return { text: `Puzzle hints ${session.hintsEnabled ? 'enabled' : 'disabled'}.` };
    },
  });

  async function revive(connectionId, data) {
    const session = await memberSession(connectionId);
    if (!session) return;

    const ghostMatch = data.playerId ? findGhostByPlayerId(session, data.playerId) : null;
    if (!ghostMatch) {
      sendError(connectionId, 'No ghost found to revive.');
      return;
    }

    const reviveRoom = ghostMatch.ghost.room;
    respawnPlayer(session, ghostMatch.ghostName, connectionId);
    const player = session.players[connectionId];
    player.connectionId = connectionId;
    await save(session);

    send(connectionId, { type: 'revived', room: getPlayerView(session, connectionId) });

    for (const other of Object.values(session.players)) {
      if (other.connectionId && other.connectionId !== connectionId && other.room === reviveRoom) {
        send(other.connectionId, {
          type: 'playerEvent',
          event: 'revived',
          playerName: player.name,
          text: `${player.name} has returned from the dead!`,
        });
      }
    }
  }

  const handlers = {
    join,
    command,
    startGame,
    setDeathTimeout,
    setHazardHints,
    setSayScope,
    setHintsEnabled,
    revive,
  };

  return {
    /** Handle one raw text message from a connection. */
    async message(connectionId, raw) {
      let data;
      try {
        data = JSON.parse(raw);
        if (!data || typeof data !== 'object') throw new Error('not an object');
      } catch {
        sendError(connectionId, 'Invalid message format. Send JSON.');
        return;
      }

      if (!Object.hasOwn(handlers, data.type)) {
        sendError(connectionId, `Unknown message type: "${data.type}". Send "join", "command", or "startGame".`);
        return;
      }

      try {
        await handlers[data.type](connectionId, data);
      } catch (err) {
        log.error(`[MSG] Unhandled error in ${data.type} handler: ${err.stack || err.message}`);
        sendError(connectionId, `Server error: ${err.message}`);
      }
    },

    /** A connection closed: leave a ghost behind and tell the others. */
    async disconnect(connectionId) {
      if (!isMember(connectionId)) return;
      removeMember(connectionId);

      const session = await load();
      const player = session?.players[connectionId];
      if (!player) return;

      const { name, room } = player;
      disconnectPlayer(session, connectionId);
      await save(session);

      broadcast({ type: 'playerEvent', event: 'disconnected', playerName: name });

      for (const other of Object.values(session.players)) {
        if (other.room === room && other.connectionId) {
          send(other.connectionId, { type: 'message', text: `${name}'s ghost lingers here.` });
        }
      }

      const players = playerNames(session);
      broadcast({ type: 'gameInfo', gameId, playerCount: players.length, players });
    },
  };
}
