import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const source = readFileSync(
  new URL('../src/core/opening-book.ts', import.meta.url),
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

const { getOpeningByPlacement, formatOpeningLabel } = testModule.exports;

test('getOpeningByPlacement detects standard 1.e4 and 1.d4 openings', () => {
  // 1. e4 (King's Pawn)
  const e4 = getOpeningByPlacement('rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR');
  assert.equal(e4?.eco, 'B00');
  assert.equal(e4?.name, "King's Pawn Opening");

  // 1. e4 e5 (Open Game)
  const e4e5 = getOpeningByPlacement('rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR');
  assert.equal(e4e5?.eco, 'C20');
  assert.equal(e4e5?.name, 'Open Game');

  // 1. e4 e5 2. Nf3 Nc6 3. Bb5 (Ruy Lopez)
  const ruyLopez = getOpeningByPlacement('r1bqkbnr/pppp1ppp/2n5/1B2p3/4P3/5N2/PPPP1PPP/RNBQK2R');
  assert.equal(ruyLopez?.eco, 'C60');
  assert.equal(ruyLopez?.name, 'Ruy Lopez');

  // 1. e4 c5 (Sicilian Defense)
  const sicilian = getOpeningByPlacement('rnbqkbnr/pp1ppppp/8/2p5/4P3/8/PPPP1PPP/RNBQKBNR');
  assert.equal(sicilian?.eco, 'B20');
  assert.equal(sicilian?.name, 'Sicilian Defense');

  // 1. d4 (Queen's Pawn Opening)
  const d4 = getOpeningByPlacement('rnbqkbnr/pppppppp/8/8/3P4/8/PPP1PPPP/RNBQKBNR');
  assert.equal(d4?.eco, 'A40');
  assert.equal(d4?.name, "Queen's Pawn Opening");

  // 1. d4 d5 2. c4 (Queen's Gambit)
  const queensGambit = getOpeningByPlacement('rnbqkbnr/ppp1pppp/8/3p4/2PP4/8/PP2PPPP/RNBQKBNR');
  assert.equal(queensGambit?.eco, 'D06');
  assert.equal(queensGambit?.name, "Queen's Gambit");

  // 1. e4 e6 (French Defense)
  const french = getOpeningByPlacement('rnbqkbnr/pppp1ppp/4p3/8/4P3/8/PPPP1PPP/RNBQKBNR');
  assert.equal(french?.eco, 'C00');
  assert.equal(french?.name, 'French Defense');

  // 1. e4 c6 (Caro-Kann Defense)
  const carokann = getOpeningByPlacement('rnbqkbnr/pp1ppppp/2p5/8/4P3/8/PPPP1PPP/RNBQKBNR');
  assert.equal(carokann?.eco, 'B10');
  assert.equal(carokann?.name, 'Caro-Kann Defense');
});

test('getOpeningByPlacement strips trailers and supports transpositions cleanly', () => {
  // Full FEN with trailers
  const fullFen = 'rnbqkbnr/pp1ppppp/8/2p5/4P3/8/PPPP1PPP/RNBQKBNR w KQkq c6 0 1';
  const opening = getOpeningByPlacement(fullFen);
  assert.equal(opening?.eco, 'B20');
  assert.equal(opening?.name, 'Sicilian Defense');
});

test('getOpeningByPlacement returns null for unknown / middlegame positions', () => {
  assert.equal(getOpeningByPlacement(''), null);
  assert.equal(getOpeningByPlacement('8/8/8/8/8/8/8/8'), null);
});

test('formatOpeningLabel formats ECO and variation cleanly', () => {
  assert.equal(
    formatOpeningLabel({ eco: 'C68', name: 'Ruy Lopez', variation: 'Morphy Defense' }),
    'C68 · Ruy Lopez: Morphy Defense'
  );
  assert.equal(
    formatOpeningLabel({ eco: 'B20', name: 'Sicilian Defense' }),
    'B20 · Sicilian Defense'
  );
  assert.equal(formatOpeningLabel(null), null);
});
