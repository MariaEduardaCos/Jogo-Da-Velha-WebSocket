'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { createEmptyBoard, evaluateBoard, WINNING_LINES } = require('../src/game');

test('createEmptyBoard returns nine independent empty cells', () => {
  const first = createEmptyBoard();
  const second = createEmptyBoard();

  assert.deepEqual(first, Array(9).fill(null));
  first[0] = 'X';
  assert.equal(second[0], null);
});

test('evaluateBoard keeps an unfinished board in PLAYING state', () => {
  const board = ['X', 'O', null, null, 'X', null, null, null, 'O'];

  assert.deepEqual(evaluateBoard(board), {
    status: 'PLAYING',
    winnerSymbol: null,
    winningLine: []
  });
});

for (const line of WINNING_LINES) {
  test(`evaluateBoard detects the winning line ${line.join('-')}`, () => {
    const board = createEmptyBoard();
    for (const position of line) board[position] = 'O';

    assert.deepEqual(evaluateBoard(board), {
      status: 'WIN',
      winnerSymbol: 'O',
      winningLine: line
    });
  });
}

test('evaluateBoard detects a draw when the board is full without a winner', () => {
  const board = [
    'X', 'O', 'X',
    'X', 'O', 'O',
    'O', 'X', 'X'
  ];

  assert.deepEqual(evaluateBoard(board), {
    status: 'DRAW',
    winnerSymbol: null,
    winningLine: []
  });
});
