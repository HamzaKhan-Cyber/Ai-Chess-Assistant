import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

import ts from 'typescript';

const source = readFileSync(
  new URL('../src/core/skill-level.ts', import.meta.url),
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
  exports: testModule.exports,
  module: testModule,
});

const {
  DEFAULT_ELO,
  ELO_PRESETS,
  MAX_ELO,
  MIN_ELO,
  getEloConfig,
  selectEloMove,
} = testModule.exports;

function candidate(move, score, multipv, overrides = {}) {
  return {
    move,
    score,
    depth: 12,
    multipv,
    mate: null,
    ...overrides,
  };
}

test('getEloConfig clamps ratings and returns correct tier configurations', () => {
  // Test lower clamp
  const low = getEloConfig(400);
  assert.equal(low.rating, MIN_ELO);
  assert.equal(low.tier, 'beginner');
  assert.equal(low.skillLevel, 1);
  assert.equal(low.targetDepth, 6);
  assert.equal(low.blunderProbability, 0.15);

  // Test upper clamp
  const high = getEloConfig(4000);
  assert.equal(high.rating, MAX_ELO);
  assert.equal(high.tier, 'max');
  assert.equal(high.skillLevel, 20);
  assert.equal(high.targetDepth, 22);
  assert.equal(high.bestProbability, 1.0);

  // Test Club level (1500)
  const club = getEloConfig(1500);
  assert.equal(club.tier, 'club');
  assert.equal(club.skillLevel, 9);
  assert.equal(club.targetDepth, 12);
  assert.equal(club.maxLossCp, 85);

  // Test Grandmaster (2500)
  const gm = getEloConfig(2500);
  assert.equal(gm.tier, 'grandmaster');
  assert.equal(gm.skillLevel, 19);
  assert.equal(gm.targetDepth, 20);
  assert.equal(gm.blunderProbability, 0.0);
});

test('selectEloMove returns null for empty candidates and handles single candidate', () => {
  assert.equal(selectEloMove([], 1500), null);

  const single = candidate('e2e4', 50, 1);
  const picked = selectEloMove([single], 1500);
  assert.equal(picked.move, 'e2e4');
});

test('selectEloMove at 3000 Elo selects top engine move (PV1)', () => {
  const candidates = [
    candidate('e2e4', 150, 1),
    candidate('d2d4', 130, 2),
    candidate('g1f3', 100, 3),
  ];

  // Random generator returning 0.0 -> definitely best bucket
  const chosen = selectEloMove(candidates, 3000, () => 0.01);
  assert.equal(chosen.move, 'e2e4');
});

test('selectEloMove at Beginner (800 Elo) can pick inaccuracy when random dictates', () => {
  const candidates = [
    candidate('e2e4', 200, 1), // best
    candidate('g1f3', 180, 2), // near (loss: 20)
    candidate('b1c3', 50, 3),  // inaccuracy (loss: 150)
  ];

  // Beginner: best: 0.40, near: 0.25, inaccuracy: 0.20, blunder: 0.15
  // Roll 0.70 falls into inaccuracy bucket (0.40 + 0.25 = 0.65 to 0.85)
  const chosen = selectEloMove(candidates, 800, () => 0.70);
  assert.equal(chosen.move, 'b1c3');
});

test('selectEloMove preserves forced mate for 1500+ Elo players', () => {
  const candidates = [
    candidate('d1h5', 100, 1, { mate: 1 }), // Mate in 1
    candidate('a2a3', 900, 2),              // Huge material gain
  ];

  // Even with random set to pick a non-PV1 candidate, mate in 1 is preserved
  const chosen = selectEloMove(candidates, 1500, () => 0.85);
  assert.equal(chosen.move, 'd1h5');
});

test('ELO_PRESETS includes standard milestone ratings', () => {
  assert.deepEqual([...ELO_PRESETS], [1000, 1500, 2000, 2500, 3000]);
  assert.equal(DEFAULT_ELO, 1500);
});

test('Elo never exceeds its loss cap when every alternative is unsafe', () => {
  const candidates = [candidate('e2e4', 0, 1), candidate('d2d4', -100, 2), candidate('g1f3', -200, 3)];
  assert.equal(selectEloMove(candidates, 2500, () => 0.99).move, 'e2e4');
});

test('Elo ignores stale/invalid alternatives and requires a real PV1', () => {
  assert.equal(selectEloMove([candidate('d2d4', 80, 2)], 1500), null);
  const candidates = [candidate('e2e4', 50, 1), candidate('d2d4', 45, 2, { depth: 8 }), candidate('bad', 50, 3)];
  assert.equal(selectEloMove(candidates, 1500, () => 0.99).move, 'e2e4');
  assert.equal(getEloConfig(Number.NaN).rating, DEFAULT_ELO);
});
