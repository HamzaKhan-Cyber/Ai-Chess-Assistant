import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const source = readFileSync(
  new URL('../src/core/autoplay.manager.ts', import.meta.url),
  'utf8'
);

const transpiled = ts.transpileModule(source, {
  compilerOptions: {
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2022,
  },
  fileName: 'autoplay.manager.ts',
});

function createHarness(platform = 'chess.com') {
  let nextTimerId = 0;
  const timers = new Map();
  const clicks = [];
  const indicators = [];
  const cdpRequests = [];
  const errors = [];
  let boardRect = { left: 10, top: 10, width: 640, height: 640 };
  let movementFailure = false;

  const sourcePiece = {
    isConnected: true,
    getBoundingClientRect: () => ({ left: 10, top: 610, width: 80, height: 80 }),
  };
  const targetLayer = { isConnected: true };
  const board = {
    isConnected: true,
    getBoundingClientRect: () => boardRect,
  };
  const queryRoot = {
    querySelector: (selector) => selector === 'svg.coordinates' ? targetLayer : null,
  };
  let currentBoard = board;

  const boardService = {
    findPieceAt: () => sourcePiece,
    getBoard: () => currentBoard,
    getPlatform: () => platform,
    getQueryRoot: () => queryRoot,
    isFlipped: () => false,
  };

  const module = { exports: {} };
  vm.runInNewContext(transpiled.outputText, {
    clearTimeout(timerId) {
      const timer = timers.get(timerId);
      if (timer) timer.cleared = true;
    },
    console: { ...console, error: (...args) => errors.push(args) },
    chrome: { runtime: {
      sendMessage(message, callback) { cdpRequests.push({ message, callback }); },
      lastError: null,
    } },
    document: { querySelector: () => null, querySelectorAll: () => [] },
    exports: module.exports,
    module,
    require(specifier) {
      if (specifier === '@/components/highlights.component') {
        return { showClickIndicator: (...args) => indicators.push(args) };
      }
      if (specifier === '@/services') return { boardService };
      if (specifier === '@/utils/dom.utils') {
        return {
          dispatchClickSequence: (element, x, y) => clicks.push({ element, x, y }),
          generateBezierPath: (_x, _y, x, y) => [{ x, y }],
          dispatchMoveEvents() {
            if (movementFailure) throw new Error('Board event dispatch failed');
          },
        };
      }
      throw new Error(`Unexpected module request: ${specifier}`);
    },
    setTimeout(callback, delay) {
      const id = ++nextTimerId;
      timers.set(id, { callback, cleared: false, delay });
      return id;
    },
  });

  return {
    board,
    clicks,
    indicators,
    cdpRequests,
    errors,
    manager: new module.exports.AutoPlayManager(),
    setCurrentBoard(value) {
      currentBoard = value;
    },
    moveBoard() { boardRect = { ...boardRect, top: boardRect.top + 100 }; },
    failMovement() { movementFailure = true; },
    timer(id) {
      return timers.get(id);
    },
    timerIds() {
      return [...timers.keys()];
    },
  };
}

test('disabling Auto cancels the pending destination click', () => {
  const harness = createHarness();
  harness.manager.setActive(true);
  assert.equal(harness.manager.executeMove('e2e4'), true);

  const [timerId] = harness.timerIds();
  const timer = harness.timer(timerId);
  assert.equal(timer.delay, 150);
  assert.equal(harness.clicks.length, 1, 'the source square is clicked immediately');

  harness.manager.setActive(false);
  assert.equal(timer.cleared, true);

  // Simulate a callback that was already queued when cancellation happened.
  timer.callback();
  assert.equal(harness.clicks.length, 1, 'a canceled callback cannot click the destination');
  assert.equal(harness.indicators.length, 1);
});

const flushAsync = () => new Promise((resolve) => setImmediate(resolve));

test('Lichess reports completion only after ordered source, movement and destination acknowledgements', async () => {
  const harness = createHarness('lichess');
  const outcomes = [];
  harness.manager.setActive(true);
  assert.equal(harness.manager.executeMove('e2e4', (success) => outcomes.push(success)), true);
  assert.deepEqual(outcomes, []);
  harness.cdpRequests[0].callback({ ok: true });
  await flushAsync();
  assert.equal(harness.cdpRequests[1].message.type, 'cdp-move');
  harness.cdpRequests[1].callback({ ok: true });
  await flushAsync();
  assert.equal(harness.cdpRequests[2].message.type, 'cdp-click');
  assert.deepEqual(outcomes, []);
  harness.cdpRequests[2].callback({ ok: true });
  await flushAsync();
  assert.deepEqual(outcomes, [true]);
});

test('Lichess click failures and cancellation do not report a successful move', async () => {
  const failed = createHarness('lichess');
  const outcomes = [];
  failed.manager.setActive(true);
  failed.manager.executeMove('e2e4', (success) => outcomes.push(success));
  failed.cdpRequests[0].callback({ ok: false, error: 'Debugger unavailable' });
  await flushAsync();
  assert.deepEqual(outcomes, [false]);
  assert.equal(failed.cdpRequests.length, 1);

  const canceled = createHarness('lichess');
  canceled.manager.setActive(true);
  canceled.manager.executeMove('e2e4', (success) => outcomes.push(success));
  canceled.manager.setActive(false);
  canceled.cdpRequests[0].callback({ ok: true });
  await flushAsync();
  assert.deepEqual(outcomes, [false, false]);
  assert.equal(canceled.cdpRequests.length, 1, 'no destination after Auto OFF');
});

test('malformed moves never click the board', () => {
  const harness = createHarness();
  harness.manager.setActive(true);
  for (const move of ['bad', 'e2e2', 'i2e4', 'e9e4']) {
    assert.equal(harness.manager.executeMove(move), false);
  }
  assert.equal(harness.clicks.length, 0);
});

test('a replacement move invalidates the older destination callback', () => {
  const harness = createHarness();
  harness.manager.setActive(true);
  assert.equal(harness.manager.executeMove('e2e4'), true);
  const firstTimer = harness.timer(harness.timerIds()[0]);

  assert.equal(harness.manager.executeMove('d2d4'), true);
  const secondTimer = harness.timer(harness.timerIds()[1]);
  assert.equal(firstTimer.cleared, true);
  assert.equal(harness.clicks.length, 2, 'both source selections occurred');

  firstTimer.callback();
  assert.equal(harness.clicks.length, 2, 'the stale move cannot click its destination');

  secondTimer.callback();
  assert.equal(harness.clicks.length, 3, 'only the latest move clicks its destination');
});

test('destination click is dropped when the observed board was replaced', () => {
  const harness = createHarness();
  harness.manager.setActive(true);
  assert.equal(harness.manager.executeMove('e2e4'), true);
  const timer = harness.timer(harness.timerIds()[0]);

  harness.setCurrentBoard({ isConnected: true });
  timer.callback();

  assert.equal(harness.clicks.length, 1);
  assert.equal(harness.indicators.length, 1);
});

test('scrolling the board before the destination click fails safely on both platforms', async () => {
  for (const platform of ['chess.com', 'lichess']) {
    const harness = createHarness(platform);
    const outcomes = [];
    harness.manager.setActive(true);
    harness.manager.executeMove('e2e4', (success) => outcomes.push(success));
    harness.moveBoard();
    if (platform === 'chess.com') harness.timer(harness.timerIds()[0]).callback();
    else {
      harness.cdpRequests[0].callback({ ok: true });
      await flushAsync();
      harness.cdpRequests[1].callback({ ok: true });
      await flushAsync();
      assert.equal(harness.cdpRequests.length, 2, 'destination click is never sent');
    }
    assert.deepEqual(outcomes, [false]);
    assert.equal(harness.clicks.length, platform === 'chess.com' ? 1 : 0);
  }
});

test('an asynchronous Chess.com movement error completes as failure instead of escaping the timer', () => {
  const harness = createHarness();
  const outcomes = [];
  harness.manager.setActive(true);
  harness.manager.executeMove('e2e4', (success) => outcomes.push(success));
  harness.failMovement();
  assert.doesNotThrow(() => harness.timer(harness.timerIds()[0]).callback());
  assert.deepEqual(outcomes, [false]);
  assert.equal(harness.clicks.length, 1);
  assert.equal(harness.errors.length, 1);
});

test('pawn promotion moves dispatch a third click for the promotion piece on both platforms', async () => {
  // Chess.com knight underpromotion (a7a8n -> knight sits at rank 7 on promotion column)
  const chessCom = createHarness('chess.com');
  const ccOutcomes = [];
  chessCom.manager.setActive(true);
  assert.equal(chessCom.manager.executeMove('a7a8n', (success) => ccOutcomes.push(success)), true);
  chessCom.timer(chessCom.timerIds()[0]).callback();
  assert.deepEqual(ccOutcomes, [true]);
  assert.equal(chessCom.clicks.length, 3, 'source + destination + promotion chooser click');
  assert.equal(chessCom.clicks[2].x, 50);
  assert.equal(chessCom.clicks[2].y, 130);

  // Lichess queen promotion (e7e8q)
  const lichess = createHarness('lichess');
  const liOutcomes = [];
  lichess.manager.setActive(true);
  assert.equal(lichess.manager.executeMove('e7e8q', (success) => liOutcomes.push(success)), true);
  lichess.cdpRequests[0].callback({ ok: true });
  await flushAsync();
  lichess.cdpRequests[1].callback({ ok: true });
  await flushAsync();
  lichess.cdpRequests[2].callback({ ok: true });
  await flushAsync();
  assert.equal(lichess.cdpRequests.length, 4, 'third cdp-click sent for promotion choice');
  assert.equal(lichess.cdpRequests[3].message.type, 'cdp-click');
  lichess.cdpRequests[3].callback({ ok: true });
  await flushAsync();
  assert.deepEqual(liOutcomes, [true]);
});
