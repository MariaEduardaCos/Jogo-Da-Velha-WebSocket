'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

// RoomManager normally persists through SQLite. These tests replace only the
// database module with an in-memory fake, keeping the room and game rules real
// while avoiding native dependencies and files on disk.
const databasePath = require.resolve('../src/database');
const calls = [];
let nextRoomId = 1;
let nextGameId = 1;

function record(name, args, result) {
  calls.push({ name, args });
  return result;
}

require.cache[databasePath] = {
  id: databasePath,
  filename: databasePath,
  loaded: true,
  exports: {
    createRoom: (...args) => record('createRoom', args, nextRoomId++),
    joinRoom: (...args) => record('joinRoom', args),
    finishRoom: (...args) => record('finishRoom', args),
    startGame: (...args) => record('startGame', args, nextGameId++),
    updateGameTurn: (...args) => record('updateGameTurn', args),
    finishGame: (...args) => record('finishGame', args),
    addMove: (...args) => record('addMove', args),
    addMessage: (...args) => record('addMessage', args),
    addWinLoss: (...args) => record('addWinLoss', args)
  }
};

const { RoomManager, TURN_SECONDS, RECONNECT_GRACE_MS } = require('../src/roomManager');

function resetFakeDatabase() {
  calls.length = 0;
  nextRoomId = 1;
  nextGameId = 1;
}

function user(id, nickname, isGuest = false) {
  return { id_jogador: id, nickname, is_guest: isGuest };
}

function socket() {
  return {
    readyState: 1,
    messages: [],
    send(raw) {
      this.messages.push(JSON.parse(raw));
    }
  };
}

function cleanup(room) {
  if (!room) return;
  if (room.turnTimer) clearTimeout(room.turnTimer);
  for (const player of room.players) {
    if (player?.reconnectTimer) clearTimeout(player.reconnectTimer);
  }
}

function startedRoom(t, { privateRoom = false } = {}) {
  resetFakeDatabase();
  const manager = new RoomManager();
  const hostSocket = socket();
  const guestSocket = socket();
  const created = manager.createRoom(user(1, 'Host'), hostSocket, privateRoom);
  const joined = manager.joinRoom(created.room.code, user(2, 'Guest'), guestSocket);

  assert.equal(joined.error, undefined);
  t.after(() => cleanup(created.room));

  return {
    manager,
    room: created.room,
    host: created.player,
    guest: joined.player,
    hostSocket,
    guestSocket
  };
}

function play(manager, room, socketsBySymbol, positions) {
  let result;
  for (const position of positions) {
    result = manager.move(room.code, socketsBySymbol[room.currentTurn], position);
    assert.equal(result.error, undefined);
    assert.equal(result.invalid, undefined);
  }
  return result;
}

test('public rooms are listed while private rooms stay hidden', (t) => {
  resetFakeDatabase();
  const manager = new RoomManager();
  const publicRoom = manager.createRoom(user(1, 'Host'), socket(), false);
  const privateRoom = manager.createRoom(user(2, 'Private host'), socket(), true);
  t.after(() => {
    cleanup(publicRoom.room);
    cleanup(privateRoom.room);
  });

  assert.match(publicRoom.room.code, /^[A-Z2-9]{6}$/);
  assert.deepEqual(manager.listPublicRooms(), [{
    roomCode: publicRoom.room.code,
    host: 'Host',
    occupancy: '1/2'
  }]);
});

test('quick match joins an open public room instead of creating another one', (t) => {
  resetFakeDatabase();
  const manager = new RoomManager();
  const hostSocket = socket();
  const guestSocket = socket();
  const waiting = manager.findQuickMatch(user(1, 'Host'), hostSocket);
  const matched = manager.findQuickMatch(user(2, 'Guest'), guestSocket);
  t.after(() => cleanup(waiting.room));

  assert.equal(matched.room, waiting.room);
  assert.equal(matched.room.status, 'EM_JOGO');
  assert.equal(matched.player.symbol, 'O');
  assert.equal(manager.rooms.size, 1);
});

test('joinRoom rejects unknown rooms, the host, and a third player', (t) => {
  const { manager, room } = startedRoom(t);

  assert.match(manager.joinRoom('ZZZZZZ', user(3, 'Third'), socket()).error, /não encontrada/i);
  assert.match(manager.joinRoom(room.code, user(3, 'Third'), socket()).error, /2 participantes/i);

  resetFakeDatabase();
  const waitingManager = new RoomManager();
  const waiting = waitingManager.createRoom(user(1, 'Host'), socket(), false);
  t.after(() => cleanup(waiting.room));
  assert.match(
    waitingManager.joinRoom(waiting.room.code, user(1, 'Host'), socket()).error,
    /criador/i
  );
});

test('move enforces membership, turn, position, and occupied cells', (t) => {
  const { manager, room, hostSocket, guestSocket } = startedRoom(t);

  assert.match(manager.move(room.code, socket(), 0).error, /não pertence/i);
  assert.match(manager.move(room.code, guestSocket, 0).invalid, /Não é a sua vez/i);
  assert.match(manager.move(room.code, hostSocket, 9).invalid, /Posição inválida/i);
  assert.match(manager.move(room.code, hostSocket, 1.5).invalid, /Posição inválida/i);

  assert.equal(manager.move(room.code, hostSocket, 0).gameOver, null);
  assert.match(manager.move(room.code, guestSocket, 0).invalid, /ocupada/i);
  assert.deepEqual(room.board, ['X', null, null, null, null, null, null, null, null]);
});

test('a winning move finishes the game, updates the score, and persists the result', (t) => {
  const { manager, room, hostSocket, guestSocket } = startedRoom(t);

  const result = play(
    manager,
    room,
    { X: hostSocket, O: guestSocket },
    [0, 3, 1, 4, 2]
  );

  assert.deepEqual(result.gameOver, {
    result: 'WIN',
    winnerSymbol: 'X',
    winningLine: [0, 1, 2]
  });
  assert.equal(room.status, 'FINALIZADA');
  assert.deepEqual(room.scores, [1, 0]);
  assert.ok(calls.some(call => call.name === 'finishGame' && call.args[2] === 'VITORIA_HOST'));
  assert.ok(calls.some(call => call.name === 'addWinLoss' && call.args[0] === 1 && call.args[1] === 2));
});

test('a full board without a line finishes as a draw', (t) => {
  const { manager, room, hostSocket, guestSocket } = startedRoom(t);

  const result = play(
    manager,
    room,
    { X: hostSocket, O: guestSocket },
    [0, 1, 2, 4, 3, 5, 7, 6, 8]
  );

  assert.deepEqual(result.gameOver, {
    result: 'DRAW',
    winnerSymbol: null,
    winningLine: []
  });
  assert.equal(room.status, 'FINALIZADA');
  assert.deepEqual(room.scores, [0, 0]);
  assert.ok(calls.some(call => call.name === 'finishGame' && call.args[2] === 'EMPATE'));
});

test('rematch requires both players and swaps their symbols', (t) => {
  const { manager, room, host, guest, hostSocket, guestSocket } = startedRoom(t);
  play(manager, room, { X: hostSocket, O: guestSocket }, [0, 3, 1, 4, 2]);

  assert.equal(manager.requestRematch(room.code, hostSocket).error, undefined);
  assert.equal(manager.acceptRematch(room.code, hostSocket).started, false);
  assert.equal(room.status, 'FINALIZADA');

  assert.equal(manager.acceptRematch(room.code, guestSocket).started, true);
  assert.equal(room.status, 'EM_JOGO');
  assert.deepEqual(room.board, Array(9).fill(null));
  assert.equal(host.symbol, 'O');
  assert.equal(guest.symbol, 'X');
  assert.equal(room.currentTurn, 'X');
  assert.deepEqual(room.scores, [1, 0]);
});

test('chat trims, limits, and rejects empty messages', (t) => {
  const { manager, room, hostSocket } = startedRoom(t);

  assert.match(manager.addChat(room.code, hostSocket, '   ').error, /vazia/i);

  const result = manager.addChat(room.code, hostSocket, `  ${'a'.repeat(600)}  `);
  assert.equal(result.error, undefined);
  assert.equal(result.text.length, 500);
  assert.ok(calls.some(call => call.name === 'addMessage' && call.args[2] === result.text));
});

test('disconnect pauses the game and resume requires the same player session', (t) => {
  const { manager, room, host, hostSocket, guestSocket } = startedRoom(t);
  manager.move(room.code, hostSocket, 0);

  const disconnected = manager.disconnect(hostSocket, () => {
    throw new Error('forfeit should not run before the grace period');
  });

  assert.equal(disconnected.player, host);
  assert.equal(room.pausedForDisconnect, true);
  assert.match(manager.move(room.code, guestSocket, 1).invalid, /pausada/i);
  assert.match(
    manager.resume(room.code, host.token, socket(), 999).error,
    /inválida ou expirada/i
  );

  const resumedSocket = socket();
  const resumed = manager.resume(room.code, host.token, resumedSocket, host.id);
  assert.equal(resumed.error, undefined);
  assert.equal(resumed.player, host);
  assert.equal(host.socket, resumedSocket);
  assert.equal(host.connected, true);
  assert.equal(room.pausedForDisconnect, false);
  assert.ok(room.turnDeadline > Date.now());
});

test('turn timeout passes the turn without marking a cell', (t) => {
  resetFakeDatabase();
  t.mock.timers.enable({ apis: ['setTimeout'] });

  const manager = new RoomManager();
  const hostSocket = socket();
  const guestSocket = socket();
  const created = manager.createRoom(user(1, 'Host'), hostSocket, false);
  manager.joinRoom(created.room.code, user(2, 'Guest'), guestSocket);

  try {
    assert.equal(TURN_SECONDS, 15);
    t.mock.timers.tick(TURN_SECONDS * 1000);

    assert.equal(created.room.currentTurn, 'O');
    assert.deepEqual(created.room.board, Array(9).fill(null));
    assert.ok(hostSocket.messages.some(message => (
      message.type === 'BOARD_UPDATE' && message.reason === 'TURN_TIMEOUT'
    )));
    assert.ok(guestSocket.messages.some(message => (
      message.type === 'BOARD_UPDATE' && message.nextTurn === 'O'
    )));
  } finally {
    cleanup(created.room);
    t.mock.timers.reset();
  }
});

test('disconnect forfeits only after the reconnect grace period', (t) => {
  resetFakeDatabase();
  t.mock.timers.enable({ apis: ['setTimeout'] });

  const manager = new RoomManager();
  const hostSocket = socket();
  const guestSocket = socket();
  const created = manager.createRoom(user(1, 'Host'), hostSocket, false);
  const joined = manager.joinRoom(created.room.code, user(2, 'Guest'), guestSocket);
  let forfeit = null;

  try {
    manager.disconnect(hostSocket, (room, loser, winner) => {
      forfeit = { room, loser, winner };
    });

    t.mock.timers.tick(RECONNECT_GRACE_MS - 1);
    assert.equal(forfeit, null);
    assert.equal(created.room.status, 'EM_JOGO');

    t.mock.timers.tick(1);
    assert.equal(created.room.status, 'FINALIZADA');
    assert.deepEqual(created.room.scores, [0, 1]);
    assert.equal(forfeit.loser, created.player);
    assert.equal(forfeit.winner, joined.player);
    assert.ok(calls.some(call => (
      call.name === 'finishGame' && call.args[2] === 'VITORIA_VISITANTE'
    )));
  } finally {
    cleanup(created.room);
    t.mock.timers.reset();
  }
});
