import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const module = { exports: {} };
const source = readFileSync(new URL('../src/core/play-style.ts', import.meta.url), 'utf8');
vm.runInNewContext(
  ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText,
  { module, exports: module.exports }
);
const { selectMoveForMode, getStyleMoveFeatures, getAutoPlayDelayMs, getEloDelayMs } =
  module.exports;
const queenFen = '6k1/8/8/6p1/7Q/8/P7/1N4K1 w - - 0 1';
const candidate = (move, score = 100, multipv = 1, extras = {}) => ({
  move,
  score,
  multipv,
  depth: 12,
  mate: null,
  ...extras,
});

test('the same position produces direct checking pressure in Attack and piece coverage in Defensive', () => {
  const choices = [candidate('h4e1'), candidate('h4g5', 90, 2)];
  assert.equal(getStyleMoveFeatures(queenFen, choices[1]).givesCheck, true);
  assert.equal(getStyleMoveFeatures(queenFen, choices[1]).captureValue, 100);
  assert.equal(selectMoveForMode(choices, 'attack', queenFen).move, 'h4g5');
  assert.equal(selectMoveForMode(choices, 'defensive', queenFen).move, 'h4e1');
  assert.equal(selectMoveForMode(choices, 'normal', queenFen).move, 'h4e1');
});

test('Brilliant Mode enforces strict Win-Probability, Legal SEE, and zero Phase-1 drift', () => {
  const greekGiftFen = 'r1bq1rk1/ppp2ppp/2n1pn2/3p4/2PP4/2NBPN2/PP3PPP/R1BQK2R w KQ - 0 1';

  // 1. Nearly-tied sound sacrifice (+145 vs +155, ΔEP = 0.9% <= 1.5%, safe alt W < 78%) -> selects d3h7!!
  const tiedChoices = [candidate('e1g1', 155, 1), candidate('d3h7', 145, 2)];
  assert.equal(getStyleMoveFeatures(greekGiftFen, tiedChoices[1]).isSacrifice, true);
  assert.equal(selectMoveForMode(tiedChoices, 'brilliant', greekGiftFen).move, 'd3h7');

  // 2. +250 vs +205 (-45cp / 2.9% EP loss) -> REJECTED! Keeps Stockfish #1 PV1 (e1g1)
  const wideGapChoices = [candidate('e1g1', 250, 1), candidate('d3h7', 205, 2)];
  assert.equal(selectMoveForMode(wideGapChoices, 'brilliant', greekGiftFen).move, 'e1g1');

  // 3. Quiet position with no sacrifice -> ZERO Phase-1 drift! Strictly plays PV1 even if PV2 attacks
  const startFen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  const quietChoices = [candidate('e2e4', 35, 1), candidate('g1f3', 32, 2), candidate('b1c3', 28, 3)];
  assert.equal(selectMoveForMode(quietChoices, 'brilliant', startFen).move, 'e2e4');

  // 4. Shallow horizon (< depth 10) -> never overrides PV1
  const shallowChoices = [
    candidate('e1g1', 155, 1, { depth: 8 }),
    candidate('d3h7', 150, 2, { depth: 8 }),
  ];
  assert.equal(selectMoveForMode(shallowChoices, 'brilliant', greekGiftFen).move, 'e1g1');

  // 5. Sharp Theoretical Opening Book: steers into tactical Italian (Bc4) over quiet Bb5/d3 when within 1.2% EP
  const italianSetupFen = 'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3';
  const openingChoices = [candidate('f1b5', 32, 1), candidate('f1c4', 25, 2)];
  assert.equal(selectMoveForMode(openingChoices, 'brilliant', italianSetupFen).move, 'f1c4');
});

test('Black uses its own king/piece safety and attacks White, not hard-coded board zones', () => {
  const fen = '1n4k1/p7/8/7q/6P1/8/8/6K1 b - - 0 1';
  const choices = [candidate('h5e8'), candidate('h5g4', 90, 2)];
  assert.equal(selectMoveForMode(choices, 'attack', fen).move, 'h5g4');
  assert.equal(selectMoveForMode(choices, 'defensive', fen).move, 'h5e8');
});

test('Attack targets the actual queenside king rather than assuming kingside castling', () => {
  const fen = 'k7/8/8/8/8/8/1R5P/6K1 w - - 0 1';
  const choices = [candidate('h2h3'), candidate('b2a2', 80, 2)];
  assert.equal(selectMoveForMode(choices, 'attack', fen).move, 'b2a2');
  assert.equal(getStyleMoveFeatures(fen, choices[1]).givesCheck, true);
});

test('Defensive saves an attacked rook in the endgame and considers the strongest reply', () => {
  const fen = '6k1/8/8/8/8/8/1b5P/R5K1 w - - 0 1';
  const choices = [
    candidate('h2h3', 100, 1, { pv: ['h2h3', 'b2a1'] }),
    candidate('a1a2', 90, 2, { pv: ['a1a2', 'b2c3'] }),
  ];
  assert.equal(getStyleMoveFeatures(fen, choices[0]).replyMaterialLoss, 500);
  assert.equal(selectMoveForMode(choices, 'defensive', fen).move, 'a1a2');
});

test('Defensive can add a defender rather than needlessly retreat every attacked piece', () => {
  const fen = '2r3k1/8/8/8/8/2N5/7P/R5K1 w - - 0 1';
  const quiet = candidate('h2h3');
  const protect = candidate('a1c1', 90, 2);
  assert.ok(
    getStyleMoveFeatures(fen, protect).ownExposure < getStyleMoveFeatures(fen, quiet).ownExposure
  );
  assert.equal(selectMoveForMode([quiet, protect], 'defensive', fen).move, 'a1c1');
});

test('both styles respect their loss caps and keep a winning position winning', () => {
  for (const mode of ['attack', 'defensive']) {
    assert.equal(
      selectMoveForMode([candidate('h4e1'), candidate('h4g5', 0, 2)], mode, queenFen).move,
      'h4e1'
    );
    assert.equal(
      selectMoveForMode([candidate('h4e1'), candidate('h4g5', 49, 2)], mode, queenFen).move,
      'h4e1'
    );
  }
  // 60cp is acceptable in Attack, but exceeds the Defensive 35cp safety window.
  assert.equal(
    selectMoveForMode([candidate('h4e1', 150), candidate('h4g5', 90, 2)], 'attack', queenFen).move,
    'h4g5'
  );
  assert.equal(
    selectMoveForMode([candidate('h4e1', 150), candidate('h4g5', 90, 2)], 'defensive', queenFen)
      .move,
    'h4e1'
  );
});

test('both styles prioritize the fastest proven mate and resist longer when every line loses by mate', () => {
  for (const mode of ['attack', 'defensive']) {
    const mates = [
      candidate('h4e1', 100000, 1, { mate: 5 }),
      candidate('h4g5', 100000, 2, { mate: 2 }),
    ];
    assert.equal(selectMoveForMode(mates, mode, queenFen).move, 'h4g5');
    const losses = [
      candidate('h4e1', -100000, 1, { mate: -2 }),
      candidate('h4g5', -100000, 2, { mate: -5 }),
    ];
    assert.equal(selectMoveForMode(losses, mode, queenFen).move, 'h4g5');
    const safe = [candidate('h4e1'), candidate('h4g5', -100000, 2, { mate: -2 })];
    assert.equal(selectMoveForMode(safe, mode, queenFen).move, 'h4e1');
  }
});

test('stale, invalid and duplicate candidates cannot override a fresh PV1', () => {
  const best = candidate('h4e1');
  const stale = candidate('h4g5', 90, 2, { depth: 8 });
  for (const mode of ['attack', 'defensive']) {
    assert.equal(selectMoveForMode([best, stale], mode, queenFen).move, best.move);
    assert.equal(
      selectMoveForMode([best, { ...stale, depth: 11 }], mode, queenFen).move,
      best.move
    );
    assert.equal(selectMoveForMode([stale], mode, queenFen), null);
    assert.equal(
      selectMoveForMode([best, candidate('h4g5', NaN, 2)], mode, queenFen).move,
      best.move
    );
    assert.equal(
      selectMoveForMode([best, candidate('h4g5', 90, 2, { depth: 20 })], mode, queenFen).move,
      best.move
    );
    assert.equal(
      selectMoveForMode([best, candidate('h4e1', 90, 2)], mode, queenFen).move,
      best.move
    );
    assert.equal(
      selectMoveForMode([best, candidate('h4g5', 90, 1, { depth: 11 })], mode, queenFen).move,
      best.move
    );
    assert.equal(selectMoveForMode([best], mode, 'bad fen').move, best.move);
  }
});

test('move inspection rejects empty/wrong-color sources, blocked paths and moves leaving the king in check', () => {
  for (const move of ['a1a8', 'g5g4', 'b1b4', 'h4e2', 'b1c3q']) {
    assert.equal(getStyleMoveFeatures(queenFen, candidate(move)), null, move);
  }
  const check = '4r1k1/8/8/8/8/8/P7/4K3 w - - 0 1';
  assert.equal(getStyleMoveFeatures(check, candidate('a2a3')), null);
  assert.notEqual(getStyleMoveFeatures(check, candidate('e1d1')), null);
});

test('castling relocates the rook, improves king shelter and never crosses an attacked square', () => {
  const fen = 'r3k2r/8/8/8/8/8/6PP/R3K2R w KQkq - 0 1';
  const features = getStyleMoveFeatures(fen, candidate('e1g1'));
  assert.ok(features);
  assert.equal(features.shelter, 2);
  assert.ok(features.ownCoverage >= 200, 'the castled king protects its pawn shelter');
  assert.equal(getStyleMoveFeatures('5rk1/8/8/8/8/8/6PP/4K2R w K - 0 1', candidate('e1g1')), null);
});

test('en passant removes the captured pawn and requires the actual FEN target', () => {
  const fen = '6k1/8/8/3pP3/8/8/8/6K1 w - d6 0 1';
  assert.equal(getStyleMoveFeatures(fen, candidate('e5d6')).captureValue, 100);
  assert.equal(getStyleMoveFeatures(fen.replace('d6', '-'), candidate('e5d6')), null);
});

test('promotion changes attack geometry and missing/spurious promotion suffixes are rejected', () => {
  const fen = '6k1/P7/8/8/8/8/8/6K1 w - - 0 1';
  assert.equal(getStyleMoveFeatures(fen, candidate('a7a8q')).givesCheck, true);
  assert.equal(getStyleMoveFeatures(fen, candidate('a7a8n')).givesCheck, false);
  assert.equal(getStyleMoveFeatures(fen, candidate('a7a8')), null);
});

test('new modes add no Auto wait while retained Elo pacing still spans 1–10 seconds', () => {
  for (const mode of ['normal', 'brilliant', 'attack', 'defensive'])
    assert.equal(getAutoPlayDelayMs(mode), 0);
  let sequence = [0, 0];
  assert.equal(
    getEloDelayMs(() => sequence.shift()),
    1000
  );
  sequence = [0.99999, 0.99999];
  assert.equal(
    getEloDelayMs(() => sequence.shift()),
    10000
  );
  assert.equal(
    getAutoPlayDelayMs('elo', () => NaN),
    1000
  );
});
