import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const threatRadarSource = readFileSync(
  new URL('../src/core/threat-radar.ts', import.meta.url),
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
    exports: module.exports,
    module,
    require: requireModule,
    ...globals,
  });
  return module.exports;
}

const threatRadarModule = evaluateCommonJs(
  threatRadarSource,
  'threat-radar.ts',
  () => {
    throw new Error('threat-radar.ts unexpectedly required another module');
  }
);

const brilliantDetectorModule = evaluateCommonJs(
  brilliantDetectorSource,
  'brilliant-detector.ts',
  (specifier) => {
    if (specifier === './threat-radar') return threatRadarModule;
    throw new Error(`Unexpected module request: ${specifier}`);
  }
);

const { classifyTacticalMove } = brilliantDetectorModule;

test('Greek Gift Bishop Sacrifice is detected as Brilliant (!!) with clean minimal status', () => {
  const greekGiftFen = 'r1bq1rk1/ppp2ppp/2n1pn2/3p4/2PP4/2NBPN2/PP3PPP/R1BQK2R';
  const result = classifyTacticalMove(greekGiftFen, 'd3h7', 350, 'w', null, 20);

  assert.equal(result.isBrilliant, true);
  assert.equal(result.isDanger, true);
  assert.equal(result.badge, '💎 !! Brilliant');
  assert.match(result.description, /Bishop Sacrifice/);
  assert.equal(result.formattedStatus, '💎 !! Brilliant: d3h7 (+3.5)');
});

test('Knight Sacrifice tearing open defense is detected as Brilliant (!!)', () => {
  const friedLiverFen = 'r1bqk2r/pppp1ppp/2n5/4p1N1/2B1P3/8/PPPP1PPP/RNBQK2R';
  const result = classifyTacticalMove(friedLiverFen, 'g5f7', 280, 'w', null, 20);

  assert.equal(result.isBrilliant, true);
  assert.equal(result.isDanger, true);
  assert.equal(result.badge, '💎 !! Brilliant');
  assert.match(result.description, /Knight Sacrifice/);
});

test('Ignored threat / Counter-Sacrifice (leaving a Knight en prise to attack) is detected as Brilliant (!!)', () => {
  // White Knight on c3 is attacked by Black pawn on d4; instead of retreating Nc3, White plays Bc4! (+220)
  const counterSacFen = 'r1bqkbnr/ppp2ppp/2n5/4p3/3pP3/2N2N2/PPPP1PPP/R1BQKB1R';
  const result = classifyTacticalMove(counterSacFen, 'f1c4', 220, 'w', null, 20);

  assert.equal(result.isBrilliant, true);
  assert.match(result.description, /Knight Counter-Sacrifice/);
  assert.equal(result.formattedStatus, '💎 !! Brilliant: f1c4 (+2.2)');
});

test('Queen Sacrifice is recognized as Brilliant (!!)', () => {
  const scholarFen = 'r1bqkbnr/pppp1ppp/2n5/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR';
  const result = classifyTacticalMove(scholarFen, 'h5f7', 650, 'w', 1, 20);

  assert.equal(result.isBrilliant, true);
  assert.equal(result.isDanger, true);
  assert.match(result.description, /Queen Sacrifice/);
  assert.equal(result.formattedStatus, '💎 !! Brilliant: h5f7 (M1)');
});

test('Forced Checkmate on unattacked square is flagged cleanly without noisy caps', () => {
  const backRankFen = '6k1/5ppp/8/8/8/8/8/3R2K1';
  const result = classifyTacticalMove(backRankFen, 'd1d8', 100000, 'w', 1, 20);

  assert.equal(result.isBrilliant, false);
  assert.equal(result.isDanger, true);
  assert.equal(result.isMate, true);
  assert.equal(result.badge, '💎 Mate');
  assert.equal(result.formattedStatus, '💎 Mate in 1: d1d8');
});

test('Normal quiet moves from starting position are NOT flagged as brilliant and stay quiet', () => {
  const startFen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR';
  const result = classifyTacticalMove(startFen, 'e2e4', 35, 'w', null, 20);

  assert.equal(result.isBrilliant, false);
  assert.equal(result.isDanger, false);
  assert.equal(result.isMate, false);
  assert.equal(result.badge, '💎 Brilliant');
  assert.equal(result.formattedStatus, '💎 Move: e2e4 (+0.3)');
});

test('Piece blunders into enemy fire with negative evaluation are NOT brilliant', () => {
  const fen = 'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R';
  const result = classifyTacticalMove(fen, 'f3e5', -400, 'w', null, 20);

  assert.equal(result.isBrilliant, false);
});
