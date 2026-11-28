import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const source = readFileSync(
  new URL('../src/core/threat-radar.ts', import.meta.url),
  'utf8'
);

const transpiled = ts.transpileModule(source, {
  compilerOptions: {
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2022,
  },
}).outputText;

const testModule = { exports: {} };
vm.runInNewContext(transpiled, {
  console,
  exports: testModule.exports,
  module: testModule,
});

const {
  fenToGrid,
  coordsToSquare,
  isSquareAttackedBy,
  detectThreats,
} = testModule.exports;

test('coordsToSquare converts grid coordinates correctly', () => {
  assert.equal(coordsToSquare(0, 0), 'a8');
  assert.equal(coordsToSquare(0, 7), 'h8');
  assert.equal(coordsToSquare(7, 0), 'a1');
  assert.equal(coordsToSquare(7, 4), 'e1');
  assert.equal(coordsToSquare(4, 3), 'd4');
});

test('fenToGrid accurately converts FEN ranks to 8x8 matrix', () => {
  const startFen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR';
  const grid = fenToGrid(startFen);
  assert.equal(grid.length, 8);
  assert.equal(grid[0].length, 8);
  assert.equal(grid[0][0], 'r');
  assert.equal(grid[0][4], 'k');
  assert.equal(grid[7][4], 'K');
  assert.equal(grid[3][3], null);
});

test('isSquareAttackedBy detects attacks from all piece types', () => {
  // Knight attack: White Knight on f3 (row 5, col 5) attacking d4 (row 4, col 3)
  const knightFen = '8/8/8/8/3p4/5N2/8/8';
  const gridK = fenToGrid(knightFen);
  const knightAttack = isSquareAttackedBy(gridK, 4, 3, 'w');
  assert.equal(knightAttack.isAttacked, true);
  assert.equal(knightAttack.attackerPiece, 'N');
  assert.equal(knightAttack.attackerSquare, 'f3');

  // Pawn attack: Black Pawn on c5 attacking d4 (row 4, col 3 attacked by row 3, col 2)
  const pawnFen = '8/8/8/2p5/3P4/8/8/8';
  const gridP = fenToGrid(pawnFen);
  const pawnAttack = isSquareAttackedBy(gridP, 4, 3, 'b');
  assert.equal(pawnAttack.isAttacked, true);
  assert.equal(pawnAttack.attackerPiece, 'p');
  assert.equal(pawnAttack.attackerSquare, 'c5');

  // Rook sliding ray: Black Rook on d8 attacking d4
  const rookFen = '3r4/8/8/8/3P4/8/8/8';
  const gridR = fenToGrid(rookFen);
  const rookAttack = isSquareAttackedBy(gridR, 4, 3, 'b');
  assert.equal(rookAttack.isAttacked, true);
  assert.equal(rookAttack.attackerPiece, 'r');
  assert.equal(rookAttack.attackerSquare, 'd8');

  // Bishop sliding ray: White Bishop on c3 attacking e5
  const bishopFen = '8/8/8/4p3/8/2B5/8/8';
  const gridB = fenToGrid(bishopFen);
  const bishopAttack = isSquareAttackedBy(gridB, 3, 4, 'w');
  assert.equal(bishopAttack.isAttacked, true);
  assert.equal(bishopAttack.attackerPiece, 'B');
  assert.equal(bishopAttack.attackerSquare, 'c3');
});

test('detectThreats flags forced checkmate evaluations', () => {
  const startFen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR';
  // Opponent forced mate
  const losingThreat = detectThreats(startFen, 'w', -90005);
  assert.equal(losingThreat.type, 'mate');
  assert.equal(losingThreat.severity, 'danger');
  assert.match(losingThreat.message, /Opponent has forced Checkmate/i);

  // Player winning forced mate
  const winningThreat = detectThreats(startFen, 'w', 90003);
  assert.equal(winningThreat.type, 'mate');
  assert.equal(winningThreat.severity, 'safe');
  assert.match(winningThreat.message, /Forced Checkmate in hand/i);
});

test('detectThreats detects direct checks on King with danger severity', () => {
  // White King on e1 attacked by Black Rook on e8
  const checkFen = '4r3/8/8/8/8/8/8/4K3';
  const threat = detectThreats(checkFen, 'w', 0);
  assert.equal(threat.type, 'check');
  assert.equal(threat.severity, 'danger');
  assert.equal(threat.square, 'e1');
  assert.match(threat.message, /CHECK! Your King is attacked by Rook/i);

  // Black King on e8 attacked by White Knight on d6
  const blackCheckFen = '4k3/8/3N4/8/8/8/8/4K3';
  const blackThreat = detectThreats(blackCheckFen, 'b', 0);
  assert.equal(blackThreat.type, 'check');
  assert.equal(blackThreat.severity, 'danger');
  assert.equal(blackThreat.square, 'e8');
  assert.match(blackThreat.message, /CHECK! Your King is attacked by Knight/i);
});

test('detectThreats flags hanging or undefended high-value pieces', () => {
  // White Queen on d4 attacked by Black Rook on d8 with no defenders
  const hangingQueenFen = '3r4/8/8/8/3Q4/8/8/4K2k';
  const threat = detectThreats(hangingQueenFen, 'w', 0);
  assert.equal(threat.type, 'hanging');
  assert.equal(threat.severity, 'warning');
  assert.equal(threat.square, 'd4');
  assert.match(threat.message, /Threat: Queen on d4 is attacked/i);
});

test('detectThreats reports solid position when no checks or threats exist', () => {
  const startFen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR';
  const threat = detectThreats(startFen, 'w', 0);
  assert.equal(threat.type, 'safe');
  assert.equal(threat.severity, 'safe');
  assert.match(threat.message, /Position Solid/i);
});

test('detectThreats prioritizes higher value piece (Queen over Pawn) when multiple pieces are attacked', () => {
  // White Pawn on a7 attacked by Black Rook on a8
  // White Queen on d4 attacked by Black Rook on d8
  const dualAttackFen = 'r2r4/P7/8/8/3Q4/8/8/4K2k';
  const threat = detectThreats(dualAttackFen, 'w', 0);
  assert.equal(threat.type, 'hanging');
  assert.equal(threat.severity, 'warning');
  assert.equal(threat.square, 'd4');
  assert.match(threat.message, /Queen on d4 is attacked/i);
});

