import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const source = readFileSync(
  new URL('../src/content/assistant.ts', import.meta.url),
  'utf8'
);
const transpiled = ts.transpileModule(source, {
  compilerOptions: {
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2022,
  },
  fileName: 'assistant.ts',
});

function createHarness() {
  let nextTimerId = 0;
  const timers = new Map();
  const statuses = [];
  const executedMoves = [];
  const autoCompletions = [];
  const advantages = [];
  const analyses = [];
  let turn = null;
  let currentBestMove = 'e2e4';
  let currentPlacement = '8/8/8/8/8/8/4K3/4k3';
  let stablePlacement = currentPlacement;
  let boardCheckCount = 0;

  class PanelStub {
    constructor(callbacks) {
      this.callbacks = callbacks;
    }
    updateStatus(value) {
      statuses.push(value);
    }
    setAutoPlayActive() {}
    updateAdvantage(value) { advantages.push(value); }
    updateHistory() {}
    updateThreat() {}
    updateOpening() {}
    updateClock() {}
    updateEloBadge() {}
    showActiveState() {}
  }

  class AnalysisStub {
    clearHistory() {}
    getValidMovesForAutoPlay() { return []; }
    getAnyValidMoveForAutoPlay() { return null; }
    addEntry() {}
    getHistory() { return []; }
    recordOpponentMove() {}
  }

  class AutoPlayStub {
    active = true;
    cancelCount = 0;
    cancelPendingMove() { this.cancelCount++; }
    executeMove(move, completion) { executedMoves.push(move); autoCompletions.push(completion); return true; }
    isAutoPlayActive() { return this.active; }
    isGameOver() { return false; }
    setActive(active) { this.active = active; }
    setPlayerColor() {}
  }

  class EngineStub {
    getBestMove() { return currentBestMove; }
    getScore() { return 320; }
    getDepth() { return 12; }
    getMate() { return null; }
    isBrilliantModeActive() { return false; }
    getAnalysisDepth() { return 15; }
    getAutoPlayDepth() { return 12; }
    analyze(fen, depth) { analyses.push({ fen, depth }); }
    stop() {}
    subscribe() { return () => {}; }
    setAttackMode() {}
    setDefensiveMode() {}
    setElo() {}
    getElo() { return 1500; }
    setBrilliantMode() {}
    terminate() {}
    initialize() { return true; }
  }

  const boardService = {
    generateFEN: () => currentPlacement,
    getLastBoardState: () => stablePlacement,
    getSideToMove: () => turn,
    getBoard: () => null,
    generateFullFEN: (color, placement) => `${placement} ${color} - - 0 1`,
    findBoard: () => true,
    updateLastBoardState: () => currentPlacement,
    addBoardBorder() {},
  };

  const module = { exports: {} };
  vm.runInNewContext(transpiled.outputText, {
    clearInterval() {},
    clearTimeout(timerId) {
      const timer = timers.get(timerId);
      if (timer) timer.cleared = true;
    },
    console,
    exports: module.exports,
    module,
    require(specifier) {
      if (specifier === '@/components') {
        return {
          PanelComponent: PanelStub,
          clearHighlights() {},
          clearArrows() {},
          displayMoveHighlight() {},
        };
      }
      if (specifier === '@/core') {
        return {
          AnalysisManager: AnalysisStub,
          AutoPlayManager: AutoPlayStub,
          getAutoPlayDelayMs: () => 2_000,
          getSmartBlitzDelay: (_clock, mode) => mode === 'elo' ? 2000 : 0,
          detectThreats: () => null,
          getOpeningByPlacement: () => null,
          getAdaptiveClockDepth: (_clock, depth) => depth,
        };
      }
      if (specifier === '@/services') return { EngineService: EngineStub, boardService };
      throw new Error(`Unexpected module request: ${specifier}`);
    },
    setInterval: () => 1,
    setTimeout(callback, delay) {
      const id = ++nextTimerId;
      timers.set(id, { callback, cleared: false, delay });
      return id;
    },
    window: { addEventListener() {} },
  });

  const assistant = new module.exports.ChessAssistant();
  assistant.isActive = true;
  assistant.eloModeActive = true;
  assistant.waitingForOpponentMove = false;
  assistant.checkBoardState = () => { boardCheckCount++; };

  return {
    assistant,
    executedMoves,
    statuses,
    autoCompletions,
    advantages,
    analyses,
    timer(id) { return timers.get(id); },
    timerIds() { return [...timers.keys()]; },
    setBestMove(move) { currentBestMove = move; },
    setCurrentPlacement(placement) { currentPlacement = placement; },
    setStablePlacement(placement) { stablePlacement = placement; },
    setTurn(color) { turn = color; },
    getBoardCheckCount() { return boardCheckCount; },
  };
}

test('canceling Elo Auto invalidates even an already queued delay callback', () => {
  const harness = createHarness();
  harness.assistant.scheduleEloAutoPlay('e2e4');
  const timer = harness.timer(harness.timerIds()[0]);

  assert.equal(timer.delay, 2_000);
  assert.match(harness.statuses.at(-1), /ELO 1500 thinking 2s/);

  harness.assistant.cancelPendingAutoMove();
  assert.equal(timer.cleared, true);
  timer.callback();
  assert.deepEqual(harness.executedMoves, []);
});

test('failed Auto acknowledgements keep suggestions usable instead of waiting forever', () => {
  const harness = createHarness();
  harness.assistant.executeAutoPlay('e2e4');
  assert.equal(harness.assistant.waitingForOpponentMove, false, 'click submission is not a move');
  harness.autoCompletions[0](false);
  assert.equal(harness.assistant.waitingForOpponentMove, false);
  assert.equal(harness.assistant.autoPlayManager.isAutoPlayActive(), false);
  assert.match(harness.statuses.at(-1), /could not play/);
});

test('successful click without a board move times out without freezing the assistant', () => {
  const harness = createHarness();
  harness.assistant.executeAutoPlay('e2e4');
  harness.autoCompletions[0](true);
  const timer = harness.timer(harness.timerIds().at(-1));
  assert.equal(timer.delay, 1500);
  assert.equal(harness.assistant.waitingForOpponentMove, false);
  timer.callback();
  assert.equal(harness.assistant.autoPlayManager.isAutoPlayActive(), false);
  assert.match(harness.statuses.at(-1), /not accepted/);
});

test('a stale position is never clicked and stale completion cannot affect a new generation', () => {
  const harness = createHarness();
  harness.setCurrentPlacement('8/8/8/8/4P3/8/4K3/4k3');
  harness.assistant.executeAutoPlay('e2e4');
  assert.equal(harness.executedMoves.length, 0);
  assert.equal(harness.getBoardCheckCount(), 1);

  harness.setStablePlacement('8/8/8/8/4P3/8/4K3/4k3');
  harness.assistant.executeAutoPlay('e2e4');
  harness.assistant.cancelPendingAutoMove();
  harness.autoCompletions[0](false);
  assert.equal(harness.assistant.autoPlayManager.isAutoPlayActive(), true);
});

test('Black evaluation bar is normalized while move-selection score keeps its perspective', () => {
  const harness = createHarness();
  harness.assistant.playerColor = 'b';
  harness.assistant.autoPlayManager.setActive(false);
  harness.assistant.handleEngineUpdate({ type: 'bestmove' });
  assert.deepEqual(harness.advantages, [-320]);
});

test('known opponent turn is not analyzed and ambiguous recovery uses the actual turn', () => {
  const harness = createHarness();
  harness.setTurn('b');
  harness.assistant.analyzePlacement('8/8/8/8/8/8/4K3/4k3', 'test');
  assert.equal(harness.analyses.length, 0);
  assert.equal(harness.assistant.waitingForOpponentMove, true);
  harness.setTurn('w');
  harness.assistant.handleBoardChange({ previous: 'before', placement: '8/8/8/8/8/8/4K3/4k3', movedColor: null, turn: 'w' });
  assert.equal(harness.assistant.waitingForOpponentMove, false);
  assert.equal(harness.analyses.length, 1);
});

test('Elo Auto retains Elo pacing when no clock can be read', () => {
  const harness = createHarness();
  harness.assistant.eloModeActive = true;
  harness.assistant.currentClock = { playerTimeMs: null };
  harness.assistant.engine.getElo = () => 1500;
  harness.assistant.scheduleEloAutoPlay('e2e4');
  assert.equal(harness.timer(harness.timerIds()[0]).delay, 2000);
});

test('a newer delayed move replaces the old one and only the latest can execute', () => {
  const harness = createHarness();
  harness.assistant.scheduleEloAutoPlay('e2e4');
  const firstTimer = harness.timer(harness.timerIds()[0]);

  harness.setBestMove('d2d4');
  harness.assistant.scheduleEloAutoPlay('d2d4');
  const secondTimer = harness.timer(harness.timerIds()[1]);

  firstTimer.callback();
  assert.deepEqual(harness.executedMoves, []);

  secondTimer.callback();
  assert.deepEqual(harness.executedMoves, ['d2d4']);
});

test('Elo Auto refuses to click after the board position changes', () => {
  const harness = createHarness();
  harness.assistant.scheduleEloAutoPlay('e2e4');
  const timer = harness.timer(harness.timerIds()[0]);

  harness.setCurrentPlacement('8/8/8/8/4P3/8/4K3/4k3');
  timer.callback();

  assert.deepEqual(harness.executedMoves, []);
  assert.equal(harness.getBoardCheckCount(), 1);
});

test('Attack and Defensive Auto execute after analysis without an Elo/random waiting timer', () => {
  for (const mode of ['attack', 'defensive']) {
    const harness = createHarness();
    harness.assistant.eloModeActive = false;
    harness.assistant[mode + 'ModeActive'] = true;
    harness.assistant.handleEngineUpdate({ type: 'bestmove' });
    assert.deepEqual(harness.executedMoves, ['e2e4']);
    assert.equal(harness.timerIds().length, 0, 'no extra thinking delay');
    assert.match(harness.statuses.at(-1), mode === 'attack' ? /Attack:/ : /Defensive:/);
  }
});

test('switching style cancels queued Elo Auto and requests fresh analysis', () => {
  const harness = createHarness();
  harness.assistant.scheduleEloAutoPlay('e2e4');
  const oldTimer = harness.timer(harness.timerIds()[0]);
  harness.assistant.handleStyleModeToggle('defensive', true);
  assert.equal(oldTimer.cleared, true);
  assert.equal(harness.assistant.eloModeActive, false);
  assert.equal(harness.assistant.defensiveModeActive, true);
  assert.equal(harness.assistant.attackModeActive, false);
  oldTimer.callback();
  assert.deepEqual(harness.executedMoves, []);
  assert.equal(harness.analyses.length, 1);
});
