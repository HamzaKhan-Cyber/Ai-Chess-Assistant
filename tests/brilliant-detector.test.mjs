import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const playStyleSource = readFileSync(
  new URL('../src/core/play-style.ts', import.meta.url),
  'utf8'
);
const brilliantDetectorSource = readFileSync(
  new URL('../src/core/brilliant-detector.ts', import.meta.url),
  'utf8'
);

function transpile(source, fileName) {
  return ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
    fileName,
  }).outputText;
}

function evaluateCommonJs(source, fileName, requireModule, globals = {}) {
  const module = { exports: {} };
  vm.runInNewContext(transpile(source, fileName), {
    console,
    Math,
    Number,
    Map,
    Set,
    Array,
    exports: module.exports,
    module,
    require: requireModule,
    ...globals,
  });
  return module.exports;
}

const playStyleModule = evaluateCommonJs(playStyleSource, 'play-style.ts', () => {
  throw new Error('play-style.ts unexpectedly required another module');
});

const brilliantDetectorModule = evaluateCommonJs(
  brilliantDetectorSource,
  'brilliant-detector.ts',
  (specifier) => {
    if (specifier === './play-style') return playStyleModule;
    throw new Error(`Unexpected module request: ${specifier}`);
  }
);

const { classifyTacticalMove } = brilliantDetectorModule;

test('Greek Gift Bishop Sacrifice (PV1 +320 vs quiet O-O +40) is Brilliant (!!)', () => {
  const greekGiftFen = 'r1bq1rk1/ppp2ppp/2n1pn2/3p4/2PP4/2NBPN2/PP3PPP/R1BQK2R w KQ - 0 1';
  const candidates = [
    { move: 'd3h7', score: 320, depth: 16, multipv: 1, mate: null },
    { move: 'e1g1', score: 40, depth: 16, multipv: 2, mate: null },
  ];
  const result = classifyTacticalMove(greekGiftFen, 'd3h7', 320, 'w', null, 16, candidates);

  assert.equal(result.isBrilliant, true);
  assert.equal(result.sacrificeKind, 'direct');
  assert.equal(result.voluntarySeeLoss, 230); // Bishop (330) - Pawn (100)
  assert.equal(result.formattedStatus, '💎 !! Brilliant: d3h7 (+3.2)');
});

test('Point 1 Fix: Sacrifice losing 45cp (+250 vs +205) or in an already won (+420) position is NOT !!', () => {
  const greekGiftFen = 'r1bq1rk1/ppp2ppp/2n1pn2/3p4/2PP4/2NBPN2/PP3PPP/R1BQK2R w KQ - 0 1';

  // Case A: +250 quiet move vs +205 sacrifice (2.9% Expected Points loss > 1.5% limit) -> NOT !!
  const losingEpCandidates = [
    { move: 'e1g1', score: 250, depth: 16, multipv: 1, mate: null },
    { move: 'd3h7', score: 205, depth: 16, multipv: 2, mate: null },
  ];
  const badMargin = classifyTacticalMove(greekGiftFen, 'd3h7', 205, 'w', null, 16, losingEpCandidates);
  assert.equal(badMargin.isBrilliant, false);

  // Case B: Quiet move O-O ALREADY wins easily (+420 cp, W = 82.4% >= 78%) -> NOT !!
  const alreadyWonCandidates = [
    { move: 'd3h7', score: 430, depth: 16, multipv: 1, mate: null },
    { move: 'e1g1', score: 420, depth: 16, multipv: 2, mate: null },
  ];
  const alreadyWon = classifyTacticalMove(greekGiftFen, 'd3h7', 430, 'w', null, 16, alreadyWonCandidates);
  assert.equal(alreadyWon.isBrilliant, false);
});

test('Point 4 Fix: Pinned attacker, defended unprofitable capture, and Scholar Mate are NOT false-positive sacrifices', () => {
  // 1. Pinned pawn on c6 (pinned to Black King on c8 by White Rook on c1) CANNOT legally capture Nd5!
  const pinnedPawnFen = '2k5/8/2p5/8/8/2N5/8/2R3K1 w - - 0 1';
  const pinnedRes = classifyTacticalMove(pinnedPawnFen, 'c3d5', 220, 'w', null, 16);
  assert.equal(pinnedRes.isBrilliant, false);
  assert.equal(pinnedRes.voluntarySeeLoss, 0);

  // 2. Knight moves to g5 defended by Bc1, attacked ONLY by Black Queen on d8 (Qxg5 loses Queen -> SEE = 0)
  const defendedByBishopFen = '3q2k1/8/8/8/8/5N2/8/2B3K1 w - - 0 1';
  const defendedRes = classifyTacticalMove(defendedByBishopFen, 'f3g5', 180, 'w', null, 16);
  assert.equal(defendedRes.isBrilliant, false);
  assert.equal(defendedRes.voluntarySeeLoss, 0);

  // 3. Scholar's Mate Qxf7# (Kxf7 is illegal because Bc4 defends f7) -> Mate in 1, NOT a Queen Sacrifice!
  const scholarFen = 'r1bqkbnr/pppp1ppp/2n5/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 0 1';
  const scholarRes = classifyTacticalMove(scholarFen, 'h5f7', 100000, 'w', 1, 16);
  assert.equal(scholarRes.isBrilliant, false);
  assert.equal(scholarRes.isMate, true);
  assert.equal(scholarRes.formattedStatus, '💎 Mate in 1: h5f7');

  // 4. Morphy's Opera Game real Queen Sacrifice Qb8+!! Nxb8 Rd8# (Nxb8 legally wins +900!) -> TRUE !!
  const operaFen = '4kb1r/p2n1ppp/4q3/4p1B1/4P3/1Q6/PPP2PPP/2KR4 w k - 0 16';
  const operaRes = classifyTacticalMove(operaFen, 'b3b8', 100000, 'w', 2, 16);
  assert.equal(operaRes.isBrilliant, true);
  assert.equal(operaRes.sacrificeKind, 'direct');
  assert.match(operaRes.description, /Queen Sacrifice/);
  assert.equal(operaRes.formattedStatus, '💎 !! Brilliant: b3b8 (M2)');
});

test('Point 4 Fix: Unavoidable material loss from an existing fork is NOT misclassified as a sacrifice', () => {
  // Black Knight on d3 forks White Rooks on b2 and f4 (Kc7 sheltered by b7,c6,d7 so no checks exist); every legal move loses >= 400
  const forkedFen = '8/ppkp4/2p5/8/1P3R2/3n4/1R3P2/6K1 w - - 0 1';
  const res = classifyTacticalMove(forkedFen, 'b2d2', 120, 'w', null, 16);
  assert.equal(res.isBrilliant, false);
  assert.equal(res.voluntarySeeLoss, 0);
});

test('Point 4 & 6 Fix: Voluntary Counter-Sacrifice and strict #1-only Exchange Sacrifice are disjoint', () => {
  // 1. Voluntary Counter-Sacrifice: White could safely retreat Nc3-b1, instead plays Bc4!! leaving Nc3 to dxc3 (+220 SEE)
  const counterSacFen = 'r1bqkbnr/ppp2ppp/2n5/4p3/3pP3/2N2N2/PPPP1PPP/R1BQKB1R w KQkq - 0 1';
  const counterRes = classifyTacticalMove(counterSacFen, 'f1c4', 180, 'w', null, 16);
  assert.equal(counterRes.isBrilliant, true);
  assert.equal(counterRes.sacrificeKind, 'counter');
  assert.equal(counterRes.voluntarySeeLoss, 220);

  // 2. Exchange Sacrifice (Rook=500 captures Knight=320 defended by pawn -> voluntarySeeLoss = 180):
  // Accepted when #1 best move (0 EP loss), rejected if 1.2% EP worse than PV1!
  const exchangeFen = '6k1/5ppp/4p3/3n4/8/8/5PPP/3R2K1 w - - 0 1';
  const exBest = classifyTacticalMove(exchangeFen, 'd1d5', 160, 'w', null, 16, [
    { move: 'd1d5', score: 160, depth: 16, multipv: 1, mate: null },
    { move: 'g1f1', score: 30, depth: 16, multipv: 2, mate: null },
  ]);
  assert.equal(exBest.isBrilliant, true);
  assert.equal(exBest.sacrificeKind, 'exchange');

  const exSuboptimal = classifyTacticalMove(exchangeFen, 'd1d5', 140, 'w', null, 16, [
    { move: 'g1f1', score: 155, depth: 16, multipv: 1, mate: null },
    { move: 'd1d5', score: 140, depth: 16, multipv: 2, mate: null },
  ]);
  assert.equal(exSuboptimal.isBrilliant, false);
});

test('Point 5 Fix: Shallow horizon (< depth 10) never triggers premature !! labels', () => {
  const greekGiftFen = 'r1bq1rk1/ppp2ppp/2n1pn2/3p4/2PP4/2NBPN2/PP3PPP/R1BQK2R w KQ - 0 1';
  const shallow = classifyTacticalMove(greekGiftFen, 'd3h7', 320, 'w', null, 6);
  assert.equal(shallow.isBrilliant, false);
});

test('Audit Fixes: 0.00 draw-saving sacrifice is !!, uncovered Queen trap is NOT sacrifice, spite-check fork is NOT sacrifice', () => {
  // 1. Saving a lost position (-450 safe move) into a 0.00 stalemate/perpetual draw via Rook sacrifice Rxg7+!
  const fortressFen = '6k1/6pp/8/8/8/6R1/q6P/7K w - - 0 1';
  const savingRes = classifyTacticalMove(fortressFen, 'g3g7', 0, 'w', null, 14, [
    { move: 'g3g7', score: 0, depth: 14, multipv: 1, mate: null },
    { move: 'h2h3', score: -450, depth: 14, multipv: 2, mate: null },
  ]);
  assert.equal(savingRes.isBrilliant, true);
  assert.equal(savingRes.sacrificeKind, 'direct');

  // 2. Uncovered Queen Trap: White plays Nxd5 where e6xd5 opens the e-file for Re1xe8(Q)!
  // Capturing on d5 loses Black's Queen, so Nxd5 is a trap (0 net loss), NOT a sacrifice!
  const uncoveredQueenFen = '4q1k1/5ppp/4p3/3p4/8/2N5/5PPP/4R1K1 w - - 0 1';
  const trapRes = classifyTacticalMove(uncoveredQueenFen, 'c3d5', 280, 'w', null, 14);
  assert.equal(trapRes.voluntarySeeLoss, 0);
  assert.equal(trapRes.isBrilliant, false);

  // 3. Spite-check baseline filter: White has a corner spite-check h6xg7+ Kg8
  // while Nd3 still forks Rb2 and Rf4 on the next move -> b2d2 is NOT a Brilliant sacrifice!
  const spiteCheckForkFen = '7k/6p1/5p1P/8/1P3R2/3n4/1R3P2/6K1 w - - 0 1';
  const spiteRes = classifyTacticalMove(spiteCheckForkFen, 'b2d2', 120, 'w', null, 14);
  assert.equal(spiteRes.sacrificeKind, 'none');
  assert.equal(spiteRes.isBrilliant, false);
});
