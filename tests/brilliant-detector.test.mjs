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

test('Greek Gift Bishop Sacrifice is detected as Brilliant (!!)', () => {
  // Classic Greek gift position: White Bishop on d3 attacks h7, Black has King on g8 and pawn on h7
  // r1bq1rk1/ppp2ppp/2n1pn2/3p4/2PP4/2NBPN2/PP3PPP/R1BQK2R w KQ - 0 1
  const greekGiftFen = 'r1bq1rk1/ppp2ppp/2n1pn2/3p4/2PP4/2NBPN2/PP3PPP/R1BQK2R';
  // Move: d3h7 (Bxh7+)
  const result = classifyTacticalMove(greekGiftFen, 'd3h7', 350, 'w', null, 26);

  assert.equal(result.isBrilliant, true);
  assert.equal(result.isDanger, true);
  assert.match(result.badge, /BRILLIANT/);
  assert.match(result.description, /Bishop.*Sacrifice/);
  assert.match(result.formattedStatus, /💎 !! BRILLIANT MOVE: d3h7/);
});

test('Knight Sacrifice tearing open defense is detected as Brilliant (!!)', () => {
  // White Knight on g5 jumps to f7 (Nxf7), attacked by Black King on e8/g8, score is winning (+280)
  // r1bqk2r/pppp1ppp/2n5/4p1N1/2B1P3/8/PPPP1PPP/RNBQK2R w KQkq - 0 1
  const friedLiverFen = 'r1bqk2r/pppp1ppp/2n5/4p1N1/2B1P3/8/PPPP1PPP/RNBQK2R';
  const result = classifyTacticalMove(friedLiverFen, 'g5f7', 280, 'w', null, 26);

  assert.equal(result.isBrilliant, true);
  assert.equal(result.isDanger, true);
  assert.match(result.badge, /BRILLIANT.*SACRIFICE/);
  assert.match(result.description, /Knight/);
});

test('Queen Sacrifice is recognized as Legendary Queen Sacrifice (!!)', () => {
  // White Queen on h5 captures on f7 with Black King defending, winning eval (+650)
  // r1bqkbnr/pppp1ppp/2n5/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 0 1
  const scholarFen = 'r1bqkbnr/pppp1ppp/2n5/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR';
  const result = classifyTacticalMove(scholarFen, 'h5f7', 650, 'w', 1, 26);

  assert.equal(result.isBrilliant, true);
  assert.equal(result.isDanger, true);
  assert.match(result.badge, /QUEEN SACRIFICE/);
  assert.match(result.description, /Queen Sacrifice/);
});

test('Forced Checkmate sequence is flagged as Lethal Strike', () => {
  // Back rank checkmate: White Rook moves to d8 delivering mate in 1 on unattacked square
  const backRankFen = '6k1/5ppp/8/8/8/8/8/3R2K1';
  const result = classifyTacticalMove(backRankFen, 'd1d8', 100000, 'w', 1, 26);

  assert.equal(result.isBrilliant, false);
  assert.equal(result.isDanger, true);
  assert.equal(result.isMate, true);
  assert.match(result.badge, /10K FORCED CHECKMATE/);
  assert.match(result.formattedStatus, /Mate in 1/);
});

test('Normal quiet moves from starting position are NOT flagged as brilliant', () => {
  const startFen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR';
  const result = classifyTacticalMove(startFen, 'e2e4', 35, 'w', null, 26);

  assert.equal(result.isBrilliant, false);
  assert.equal(result.isDanger, false);
  assert.equal(result.isMate, false);
  assert.match(result.badge, /10K ELO PRECISION/);
  assert.match(result.formattedStatus, /⚡ 10K ELO: e2e4/);
});

test('Piece blunders into enemy fire with negative evaluation are NOT brilliant', () => {
  // White moves Knight to e5 where it is captured, but score is -400 (a true blunder, not a sacrifice)
  const fen = 'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R';
  const result = classifyTacticalMove(fen, 'f3e5', -400, 'w', null, 26);

  assert.equal(result.isBrilliant, false);
});
