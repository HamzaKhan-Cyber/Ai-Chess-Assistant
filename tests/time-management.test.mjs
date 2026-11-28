import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

import ts from 'typescript';

function transpile(source, fileName) {
  return ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
    fileName,
  }).outputText;
}

const playStyleSource = readFileSync(
  new URL('../src/core/play-style.ts', import.meta.url),
  'utf8'
);
const timeManagementSource = readFileSync(
  new URL('../src/core/time-management.ts', import.meta.url),
  'utf8'
);

const playStyleModule = { exports: {} };
vm.runInNewContext(transpile(playStyleSource, 'play-style.ts'), {
  exports: playStyleModule.exports,
  module: playStyleModule,
});

function requireModule(specifier) {
  if (specifier === './play-style' || specifier === '@/core/play-style') {
    return playStyleModule.exports;
  }
  throw new Error(`Unexpected require in test: ${specifier}`);
}

const timeModule = { exports: {} };
vm.runInNewContext(transpile(timeManagementSource, 'time-management.ts'), {
  exports: timeModule.exports,
  module: timeModule,
  require: requireModule,
});

const {
  buildClockState,
  classifyTimeControl,
  formatClockTime,
  getAdaptiveClockDepth,
  getSmartBlitzDelay,
  parseClockText,
  scrapeClockFromDOM,
} = timeModule.exports;

test('parseClockText correctly parses different chess time formats', () => {
  // m:ss
  assert.equal(parseClockText('3:45'), 225_000);
  assert.equal(parseClockText('0:30'), 30_000);

  // m:ss.t (tenth of a second)
  assert.equal(parseClockText('0:09.4'), 9_400);

  // h:mm:ss
  assert.equal(parseClockText('1:02:15'), 3_735_000);

  // ss and ss.t with optional trailing s
  assert.equal(parseClockText('45'), 45_000);
  assert.equal(parseClockText('12.5s'), 12_500);

  // invalid
  assert.equal(parseClockText(''), null);
  assert.equal(parseClockText(null), null);
  assert.equal(parseClockText('abc:def'), null);
});

test('invalid clocks cannot trigger panic mode and tenths never round up to 010', () => {
  for (const text of ['-1', '1:99', '1:60:00', '2:45garbage', 'NaN']) {
    assert.equal(parseClockText(text), null);
  }
  assert.equal(parseClockText(' 0 : 09.4 '), 9400);
  assert.equal(formatClockTime(9999), '0:09.9');
});

test('formatClockTime formats milliseconds to readable clock representations', () => {
  assert.equal(formatClockTime(225_000), '3:45');
  assert.equal(formatClockTime(9_400), '0:09.4');
  assert.equal(formatClockTime(4_000), '0:04.0');
  assert.equal(formatClockTime(null), '--:--');
  assert.equal(formatClockTime(-500), '--:--');
});

test('classifyTimeControl accurately categorizes time controls', () => {
  assert.equal(classifyTimeControl(60_000), 'bullet');     // 1 min
  assert.equal(classifyTimeControl(300_000), 'blitz');     // 5 min
  assert.equal(classifyTimeControl(900_000), 'rapid');     // 15 min
  assert.equal(classifyTimeControl(3_600_000), 'classical');// 60 min
  assert.equal(classifyTimeControl(null), 'unknown');
});

test('buildClockState properly flags panic and scramble time troubles', () => {
  const panic = buildClockState(7_500);
  assert.equal(panic.isPanicTime, true);
  assert.equal(panic.isTimeTrouble, true);
  assert.equal(panic.formattedPlayerTime, '0:07.5');

  const scramble = buildClockState(22_000);
  assert.equal(scramble.isPanicTime, false);
  assert.equal(scramble.isTimeTrouble, true);

  const comfortable = buildClockState(180_000);
  assert.equal(comfortable.isPanicTime, false);
  assert.equal(comfortable.isTimeTrouble, false);
});

test('getAdaptiveClockDepth caps engine search depth during time pressure', () => {
  const panicState = buildClockState(6_000);
  // Panic time (<10s) must cap search depth at 6 to guarantee <30ms calculation
  assert.equal(getAdaptiveClockDepth(panicState, 18), 6);
  assert.equal(getAdaptiveClockDepth(panicState, 26), 6);

  const troubleState = buildClockState(20_000);
  // Time trouble (<30s) must cap search depth at 10
  assert.equal(getAdaptiveClockDepth(troubleState, 18), 10);

  const relaxedState = buildClockState(120_000);
  // Normal time retains standard search depth
  assert.equal(getAdaptiveClockDepth(relaxedState, 18), 18);
  assert.equal(getAdaptiveClockDepth(relaxedState, 26), 26);
});

test('getSmartBlitzDelay enforces rapid response in panic (<10s) and scramble (<30s)', () => {
  const panicState = buildClockState(5_000);

  // Minimum bound (random 0.0) -> 50ms
  const minPanic = getSmartBlitzDelay(panicState, 'normal', false, () => 0.0);
  assert.equal(minPanic, 50);

  // Maximum bound (random 1.0) -> 200ms
  const maxPanic = getSmartBlitzDelay(panicState, 'normal', false, () => 0.999);
  assert.ok(maxPanic <= 200 && maxPanic >= 195);

  const scrambleState = buildClockState(25_000);
  const minScramble = getSmartBlitzDelay(scrambleState, 'normal', false, () => 0.0);
  assert.equal(minScramble, 250);
  const maxScramble = getSmartBlitzDelay(scrambleState, 'normal', false, () => 0.999);
  assert.ok(maxScramble <= 600 && maxScramble >= 590);
});

test('scrapeClockFromDOM extracts player and opponent clocks from mock DOM', () => {
  // Mock DOM Root for Chess.com
  const mockElements = {
    '.clock-bottom': { textContent: '2:45' },
    '.clock-top': { textContent: '3:10' },
  };

  const mockDoc = {
    querySelector: (selector) => {
      if (selector.includes('.clock-bottom')) return { textContent: '2:45' };
      if (selector.includes('.clock-top')) return { textContent: '3:10' };
      return null;
    },
    querySelectorAll: () => [],
  };

  const state = scrapeClockFromDOM('chess.com', false, 'w', mockDoc);
  assert.notEqual(state, null);
  assert.equal(state.playerTimeMs, 165_000); // 2:45
  assert.equal(state.opponentTimeMs, 190_000); // 3:10
  assert.equal(state.isPanicTime, false);
});
