import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const engineSource = readFileSync(
  new URL('../src/services/engine.service.ts', import.meta.url),
  'utf8'
);
const playStyleSource = readFileSync(
  new URL('../src/core/play-style.ts', import.meta.url),
  'utf8'
);
const skillLevelSource = readFileSync(
  new URL('../src/core/skill-level.ts', import.meta.url),
  'utf8'
);

const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w - - 0 1';
const AFTER_E4_FEN = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b - - 0 1';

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
    exports: module.exports,
    module,
    require: requireModule,
    ...globals,
  });
  return module.exports;
}

function createHarness(randomValues = []) {
  let randomIndex = 0;
  const deterministicMath = Object.create(Math);
  deterministicMath.random = () => {
    const value = randomValues[randomIndex];
    randomIndex++;
    return value ?? 0;
  };

  const playStyle = evaluateCommonJs(
    playStyleSource,
    'play-style.ts',
    () => {
      throw new Error('play-style.ts unexpectedly required another module');
    },
    { Math: deterministicMath }
  );

  const skillLevel = evaluateCommonJs(
    skillLevelSource,
    'skill-level.ts',
    (specifier) => {
      if (specifier === './play-style') return playStyle;
      throw new Error(`Unexpected require in skill-level: ${specifier}`);
    },
    { Math: deterministicMath }
  );

  const outbound = [];
  const runtimeListeners = new Set();
  let uuid = 0;
  const chrome = {
    runtime: {
      onMessage: {
        addListener(listener) {
          runtimeListeners.add(listener);
        },
        removeListener(listener) {
          runtimeListeners.delete(listener);
        },
      },
      sendMessage(message) {
        outbound.push(message);
        return Promise.resolve({ ok: true });
      },
    },
  };

  const types = {
    DEFAULT_ENGINE_CONFIG: {
      workerPath: 'engine/stockfish.js',
      defaultDepth: 14,
      autoPlayDepth: 10,
    },
    BRILLIANT_ENGINE_CONFIG: {
      defaultDepth: 16,
      autoPlayDepth: 12,
      hashSizeMb: 64,
      multiPv: 3,
      movetimeMs: 900,
      autoMovetimeMs: 450,
    },
    ATTACK_ENGINE_CONFIG: { defaultDepth: 14, autoPlayDepth: 10, hashSizeMb: 64, multiPv: 5, movetimeMs: 800, autoMovetimeMs: 400 },
    DEFENSIVE_ENGINE_CONFIG: { defaultDepth: 14, autoPlayDepth: 11, hashSizeMb: 64, multiPv: 5, movetimeMs: 800, autoMovetimeMs: 450 },
  };

  const engineModule = evaluateCommonJs(
    engineSource,
    'engine.service.ts',
    (specifier) => {
      if (specifier === '@/types') return types;
      if (specifier === '@/core/play-style') return playStyle;
      if (specifier === '@/core/skill-level') return skillLevel;
      throw new Error(`Unexpected module request: ${specifier}`);
    },
    {
      chrome,
      crypto: { randomUUID: () => `session-${++uuid}` },
    }
  );

  const engine = new engineModule.EngineService();
  const events = [];
  engine.subscribe((event) => events.push(event));
  assert.equal(engine.initialize(), true);

  const sessionId = outbound.find((message) => message.type === 'engine-create')?.sessionId;
  assert.equal(sessionId, 'session-1');

  const emit = (message) => {
    for (const listener of [...runtimeListeners]) {
      listener({ target: 'content', sessionId, ...message });
    }
  };
  emit({ type: 'ready' });

  return {
    engine,
    events,
    emit,
    outbound,
    analyses() {
      return outbound.filter((message) => message.type === 'engine-analyze');
    },
  };
}

test('a new position clears the previous mate and Elo ratings are normalized', () => {
  const harness = createHarness();
  harness.engine.analyzeQuick(START_FEN);
  const first = harness.analyses().at(-1);
  harness.emit({ type: 'message', requestId: first.requestId, message: 'info depth 2 score mate 3 pv e2e4' });
  assert.equal(harness.engine.getMate(), 3);
  harness.engine.analyzeQuick(AFTER_E4_FEN);
  assert.equal(harness.engine.getMate(), null);
  harness.engine.setElo(Number.NaN);
  assert.equal(harness.engine.getElo(), 1500);
  harness.engine.setElo(9999);
  assert.equal(harness.engine.getElo(), 3000);
});

test('retained Elo mode requests MultiPV 5 and selects a bounded alternative', () => {
  // The retained 1500 Elo policy chooses the only safe alternative deterministically.
  const harness = createHarness([0.75, 0]);
  harness.events.length = 0;
  harness.engine.setElo(1500);
  harness.engine.analyzeQuick(START_FEN);

  const request = harness.analyses().at(-1);
  assert.equal(request.multiPv, 5);
  assert.equal(request.skillLevel, 9);
  assert.equal(request.depth, 8);
  assert.equal(request.hashSizeMb, 32);
  assert.equal(request.movetimeMs, 350);

  harness.emit({
    type: 'message',
    requestId: request.requestId,
    message: 'info depth 8 multipv 1 score cp 200 pv e2e4 e7e5',
  });
  harness.emit({
    type: 'message',
    requestId: request.requestId,
    message: 'info depth 8 multipv 2 score cp 180 pv d2d4 d7d5',
  });
  harness.emit({
    type: 'message',
    requestId: request.requestId,
    message: 'info depth 8 multipv 3 score cp 40 pv g1f3 g8f6',
  });

  const infoEvents = harness.events.filter((event) => event.type === 'info');
  assert.equal(infoEvents.length, 1, 'only PV1 may update the live highlight');
  assert.equal(infoEvents[0].data.pv, 'e2e4');
  assert.equal(harness.engine.getBestMove(), 'e2e4');

  harness.emit({
    type: 'message',
    requestId: request.requestId,
    message: 'bestmove e2e4',
  });

  const finalEvent = harness.events.find((event) => event.type === 'bestmove');
  assert.ok(finalEvent);
  assert.equal(finalEvent.data.bestMove, 'd2d4');
  assert.equal(finalEvent.data.score, 180);
  assert.equal(finalEvent.data.depth, 8);
  assert.equal(harness.engine.getBestMove(), 'd2d4');
});

test('Normal keeps MultiPV 1 while Brilliant Mode runs MultiPV 5 sacrifice hunter', () => {
  const harness = createHarness();
  harness.engine.analyzeQuick(START_FEN);

  const normalRequest = harness.analyses().at(-1);
  assert.equal(normalRequest.multiPv, 1);
  assert.equal(normalRequest.skillLevel, 20);
  assert.equal(normalRequest.depth, 10);
  assert.equal(normalRequest.hashSizeMb, 32);
  assert.equal(normalRequest.movetimeMs, 250);

  harness.emit({
    type: 'message',
    requestId: normalRequest.requestId,
    message: 'bestmove e2e4',
  });

  harness.engine.setBrilliantMode(true);
  // Greek Gift position where PV1 is quiet O-O (+155) and PV2 is nearly-tied Bxh7+!! (+145, EP loss 0.9% <= 1.5%)
  const greekGiftFen = 'r1bq1rk1/ppp2ppp/2n1pn2/3p4/2PP4/2NBPN2/PP3PPP/R1BQK2R w KQ - 0 1';
  harness.engine.analyzeQuick(greekGiftFen);
  const brilliantRequest = harness.analyses().at(-1);
  assert.equal(brilliantRequest.multiPv, 3);
  assert.equal(brilliantRequest.skillLevel, 20);
  assert.equal(brilliantRequest.depth, 12);
  assert.equal(brilliantRequest.hashSizeMb, 64);
  assert.equal(brilliantRequest.movetimeMs, 450);

  harness.emit({
    type: 'message',
    requestId: brilliantRequest.requestId,
    message: 'info depth 12 multipv 1 score cp 155 pv e1g1 d5c4',
  });
  harness.emit({
    type: 'message',
    requestId: brilliantRequest.requestId,
    message: 'info depth 12 multipv 2 score cp 145 pv d3h7 g8h7',
  });
  harness.emit({
    type: 'message',
    requestId: brilliantRequest.requestId,
    message: 'bestmove e1g1',
  });
  assert.equal(harness.engine.getBestMove(), 'd3h7', 'Brilliant Mode selects virtually-tied sound sacrifice');
  assert.equal(harness.engine.getScore(), 145);
});

test('stale request events cannot update or finish the latest analysis', () => {
  const harness = createHarness();
  harness.events.length = 0;
  harness.engine.setAttackMode(true);
  harness.engine.analyzeQuick(START_FEN);
  const oldRequest = harness.analyses().at(-1);

  harness.engine.analyzeQuick(AFTER_E4_FEN);
  const latestRequest = harness.analyses().at(-1);
  assert.notEqual(oldRequest.requestId, latestRequest.requestId);

  harness.emit({
    type: 'message',
    requestId: oldRequest.requestId,
    message: 'info depth 99 multipv 1 score cp 9999 pv a2a4',
  });
  harness.emit({
    type: 'message',
    requestId: oldRequest.requestId,
    message: 'bestmove a2a4',
  });

  assert.equal(harness.engine.getBestMove(), null);
  assert.equal(harness.engine.getState(), 'analyzing');
  assert.equal(harness.events.filter((event) => event.type !== 'ready').length, 0);

  harness.emit({
    type: 'message',
    requestId: latestRequest.requestId,
    message: 'info depth 12 multipv 1 score cp 25 pv g8f6',
  });
  harness.emit({
    type: 'message',
    requestId: latestRequest.requestId,
    message: 'bestmove g8f6',
  });

  assert.equal(harness.engine.getBestMove(), 'g8f6');
  assert.equal(harness.engine.getState(), 'idle');
  assert.deepEqual(
    harness.events.map((event) => event.type),
    ['info', 'bestmove']
  );
});

test('Attack searches five real-board candidates and chooses active pressure over a quiet PV1', () => {
  const harness = createHarness();
  harness.engine.setAttackMode(true);
  harness.engine.analyzeQuick('r4rk1/5ppp/8/8/8/5N2/P4PPP/5RK1 w - - 0 1');
  const request = harness.analyses().at(-1);
  assert.equal(request.multiPv, 5);
  assert.equal(request.depth, 10);
  assert.equal(request.hashSizeMb, 64);
  harness.emit({ type: 'message', requestId: request.requestId, message: 'info depth 10 multipv 1 score cp 150 pv a2a3 a7a6' });
  harness.emit({ type: 'message', requestId: request.requestId, message: 'info depth 10 multipv 2 score cp 120 pv f3g5 h7h6' });
  harness.emit({ type: 'message', requestId: request.requestId, message: 'bestmove a2a3' });
  assert.equal(harness.engine.getBestMove(), 'f3g5');
  assert.equal(harness.engine.getScore(), 120);
});

test('Defensive protects a threatened queen and preserves the selected score/mate', () => {
  const harness = createHarness();
  harness.engine.setDefensiveMode(true);
  harness.engine.analyzeQuick('6k1/8/8/6p1/7Q/8/8/1N4K1 w - - 0 1');
  const request = harness.analyses().at(-1);
  assert.equal(request.multiPv, 5);
  assert.equal(request.depth, 11);
  assert.equal(request.hashSizeMb, 64);
  harness.emit({ type: 'message', requestId: request.requestId, message: 'info depth 11 multipv 1 score cp 150 pv b1c3 g5h4' });
  harness.emit({ type: 'message', requestId: request.requestId, message: 'info depth 11 multipv 2 score cp 130 pv h4e1 g8f7' });
  harness.emit({ type: 'message', requestId: request.requestId, message: 'bestmove b1c3' });
  assert.equal(harness.engine.getBestMove(), 'h4e1');
  assert.equal(harness.engine.getScore(), 130);
  assert.equal(harness.engine.getMate(), null);
});

test('Brilliant, Attack, Defensive and Elo are mutually exclusive without leaking settings', () => {
  const harness = createHarness();
  harness.engine.setBrilliantMode(true);
  harness.engine.setAttackMode(true);
  assert.equal(harness.engine.isBrilliantModeActive(), false);
  assert.equal(harness.engine.isAttackModeActive(), true);
  harness.engine.setDefensiveMode(true);
  assert.equal(harness.engine.isAttackModeActive(), false);
  assert.equal(harness.engine.isDefensiveModeActive(), true);
  harness.engine.setElo(2000);
  assert.equal(harness.engine.isDefensiveModeActive(), false);
  harness.engine.setBrilliantMode(true);
  assert.equal(harness.engine.getElo(), null);
  harness.engine.setBrilliantMode(false);
  harness.engine.analyzeQuick(START_FEN);
  assert.equal(harness.analyses().at(-1).multiPv, 1);
  assert.equal(harness.analyses().at(-1).skillLevel, 20);
  assert.equal(harness.analyses().at(-1).depth, 10);
});

test('style updates wait for exact scores and never compare different-depth candidates', () => {
  const harness = createHarness();
  harness.engine.setAttackMode(true);
  harness.engine.analyzeQuick('r4rk1/5ppp/8/8/8/5N2/P4PPP/5RK1 w - - 0 1');
  const request = harness.analyses().at(-1);
  harness.emit({ type: 'message', requestId: request.requestId, message: 'info depth 10 multipv 1 score cp 150 pv a2a3' });
  harness.emit({ type: 'message', requestId: request.requestId, message: 'info depth 9 multipv 2 score cp 120 pv f3g5' });
  harness.emit({ type: 'message', requestId: request.requestId, message: 'info depth 10 multipv 5 score cp 120 lowerbound pv f3g5' });
  harness.emit({ type: 'message', requestId: request.requestId, message: 'bestmove a2a3' });
  assert.equal(harness.engine.getBestMove(), 'a2a3');
});

test('movetime mid-iteration cutoff preserves the last completed same-depth MultiPV cohort', () => {
  const harness = createHarness();
  harness.engine.setBrilliantMode(true);
  const greekGiftFen = 'r1bq1rk1/ppp2ppp/2n1pn2/3p4/2PP4/2NBPN2/PP3PPP/R1BQK2R w KQ - 0 1';
  harness.engine.analyzeQuick(greekGiftFen);
  const req = harness.analyses().at(-1);

  // Full cohort completes at depth 12
  harness.emit({ type: 'message', requestId: req.requestId, message: 'info depth 12 multipv 1 score cp 155 pv e1g1 d5c4' });
  harness.emit({ type: 'message', requestId: req.requestId, message: 'info depth 12 multipv 2 score cp 145 pv d3h7 g8h7' });
  harness.emit({ type: 'message', requestId: req.requestId, message: 'info depth 12 multipv 3 score cp 90 pv b2b3 c8d7' });

  // PV1 steps to depth 13 right before movetime cuts off the search
  harness.emit({ type: 'message', requestId: req.requestId, message: 'info depth 13 multipv 1 score cp 158 pv e1g1 d5c4' });
  harness.emit({ type: 'message', requestId: req.requestId, message: 'bestmove e1g1' });

  assert.equal(harness.engine.getBestMove(), 'd3h7', 'completed depth-12 cohort is preserved across movetime cutoff');
});
