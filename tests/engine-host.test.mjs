import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const hostSource = readFileSync(
  new URL('../public/engine/host.js', import.meta.url),
  'utf8'
);

class FakeWorker {
  static instances = [];

  constructor(url) {
    this.url = url;
    this.messages = [];
    this.listeners = new Map();
    this.terminated = false;
    FakeWorker.instances.push(this);
  }

  addEventListener(type, listener) {
    const listeners = this.listeners.get(type) ?? [];
    listeners.push(listener);
    this.listeners.set(type, listeners);
  }

  postMessage(message) {
    this.messages.push(message);
  }

  terminate() {
    this.terminated = true;
  }

  emit(type, event = {}) {
    for (const listener of this.listeners.get(type) ?? []) {
      listener(event);
    }
  }

  emitMessage(data) {
    this.emit('message', { data });
  }
}

function createHarness() {
  FakeWorker.instances = [];
  const outbound = [];
  let messageListener;

  const chrome = {
    runtime: {
      onMessage: {
        addListener(listener) {
          messageListener = listener;
        },
      },
      sendMessage(message) {
        outbound.push(message);
      },
    },
  };

  vm.runInNewContext(hostSource, {
    chrome,
    Worker: FakeWorker,
    clearTimeout,
    console,
    setTimeout,
  });

  assert.equal(typeof messageListener, 'function', 'host must register a message listener');

  return {
    outbound,
    send(message) {
      messageListener({ target: 'offscreen', ...message });
    },
    worker(index = FakeWorker.instances.length - 1) {
      return FakeWorker.instances[index];
    },
    workers() {
      return [...FakeWorker.instances];
    },
  };
}

function createEngine(harness, sessionId = 'session-1') {
  harness.send({ type: 'engine-create', sessionId });
  const worker = harness.worker();
  assert.deepEqual(worker.messages, ['uci', 'isready']);
  return worker;
}

function analyze(harness, requestId, fen, overrides = {}) {
  harness.send({
    type: 'engine-analyze',
    sessionId: 'session-1',
    requestId,
    fen,
    depth: 18,
    hashSizeMb: 32,
    ...overrides,
  });
}

function engineMessages(outbound) {
  return outbound.filter((event) => event.eventType === 'message');
}

test('serializes rapid analysis and runs only the latest pending position', () => {
  const harness = createHarness();
  const worker = createEngine(harness);
  worker.emitMessage('readyok');

  analyze(harness, 1, 'fen-A');
  assert.deepEqual(worker.messages, [
    'uci',
    'isready',
    'setoption name MultiPV value 1',
    'setoption name Hash value 32',
    'position fen fen-A',
    'go depth 18',
  ]);

  analyze(harness, 2, 'fen-B');
  analyze(harness, 3, 'fen-C', { depth: 22, hashSizeMb: 64 });

  assert.equal(worker.messages.filter((message) => message === 'stop').length, 1);
  assert.equal(worker.messages.some((message) => message.includes('fen-B')), false);
  assert.equal(worker.messages.some((message) => message.includes('fen-C')), false);

  worker.emitMessage('info depth 12 score cp 20 pv e2e4');
  worker.emitMessage('bestmove e2e4');

  assert.deepEqual(engineMessages(harness.outbound), []);
  assert.equal(worker.messages.some((message) => message.includes('fen-B')), false);
  assert.deepEqual(worker.messages.slice(-3), [
    'setoption name Hash value 64',
    'position fen fen-C',
    'go depth 22',
  ]);

  worker.emitMessage('info depth 10 score cp 35 pv g1f3');
  worker.emitMessage('bestmove g1f3');

  assert.deepEqual(
    engineMessages(harness.outbound).map(({ message, requestId }) => ({ message, requestId })),
    [
      { message: 'info depth 10 score cp 35 pv g1f3', requestId: 3 },
      { message: 'bestmove g1f3', requestId: 3 },
    ]
  );
});

test('coalesces analysis received before Stockfish is ready', () => {
  const harness = createHarness();
  const worker = createEngine(harness);

  analyze(harness, 1, 'fen-A');
  analyze(harness, 2, 'fen-B');
  analyze(harness, 3, 'fen-C');

  assert.deepEqual(worker.messages, ['uci', 'isready']);

  worker.emitMessage('readyok');

  assert.equal(worker.messages.filter((message) => message === 'stop').length, 0);
  assert.equal(worker.messages.some((message) => message.includes('fen-A')), false);
  assert.equal(worker.messages.some((message) => message.includes('fen-B')), false);
  assert.equal(worker.messages.filter((message) => message === 'position fen fen-C').length, 1);
  assert.equal(worker.messages.filter((message) => message === 'go depth 18').length, 1);
});

test('changes MultiPV only between searches and keeps only the latest mode request', () => {
  const harness = createHarness();
  const worker = createEngine(harness);
  worker.emitMessage('readyok');

  analyze(harness, 1, 'fen-human-A', { multiPv: 4 });
  assert.equal(worker.messages.includes('setoption name MultiPV value 4'), true);

  analyze(harness, 2, 'fen-human-B', { multiPv: 3 });
  analyze(harness, 3, 'fen-normal-C', { multiPv: 1, depth: 15 });

  assert.equal(worker.messages.filter((message) => message === 'stop').length, 1);
  assert.deepEqual(
    worker.messages.filter((message) => message.startsWith('setoption name MultiPV')),
    ['setoption name MultiPV value 4'],
    'an option change must not be sent while Stockfish is searching'
  );
  assert.equal(worker.messages.some((message) => message.includes('fen-human-B')), false);
  assert.equal(worker.messages.some((message) => message.includes('fen-normal-C')), false);

  worker.emitMessage('bestmove e2e4');

  assert.deepEqual(
    worker.messages.filter((message) => message.startsWith('setoption name MultiPV')),
    ['setoption name MultiPV value 4', 'setoption name MultiPV value 1']
  );
  assert.equal(worker.messages.some((message) => message.includes('fen-human-B')), false);
  assert.deepEqual(worker.messages.slice(-3), [
    'setoption name MultiPV value 1',
    'position fen fen-normal-C',
    'go depth 15',
  ]);
});

test('defaults and clamps MultiPV requests to the supported range', () => {
  const harness = createHarness();
  const worker = createEngine(harness);
  worker.emitMessage('readyok');

  analyze(harness, 1, 'fen-default');
  assert.equal(worker.messages.includes('setoption name MultiPV value 1'), true);
  worker.emitMessage('bestmove e2e4');

  analyze(harness, 2, 'fen-too-high', { multiPv: 99 });
  assert.equal(worker.messages.includes('setoption name MultiPV value 5'), true);
  worker.emitMessage('bestmove d2d4');

  analyze(harness, 3, 'fen-too-low', { multiPv: 0 });
  assert.deepEqual(
    worker.messages.filter((message) => message.startsWith('setoption name MultiPV')),
    [
      'setoption name MultiPV value 1',
      'setoption name MultiPV value 5',
      'setoption name MultiPV value 1',
    ]
  );
});

test('ignores reordered stale analyze and stop commands by generation', () => {
  const harness = createHarness();
  const worker = createEngine(harness);
  worker.emitMessage('readyok');

  analyze(harness, 2, 'fen-B');
  analyze(harness, 1, 'fen-stale-A');
  assert.equal(worker.messages.includes('position fen fen-B'), true);
  assert.equal(worker.messages.includes('position fen fen-stale-A'), false);

  analyze(harness, 4, 'fen-D');
  harness.send({
    type: 'engine-stop',
    sessionId: 'session-1',
    generation: 3,
  });
  worker.emitMessage('bestmove e2e4');

  assert.equal(worker.messages.includes('position fen fen-D'), true);
  assert.equal(worker.messages.filter((message) => message === 'stop').length, 1);

  harness.send({
    type: 'engine-stop',
    sessionId: 'session-1',
    generation: 6,
  });
  analyze(harness, 5, 'fen-stale-E');
  worker.emitMessage('bestmove d2d4');
  assert.equal(worker.messages.includes('position fen fen-stale-E'), false);
});

test('restarts a failed worker, replays its request, and ignores stale worker output', () => {
  const harness = createHarness();
  const oldWorker = createEngine(harness);
  oldWorker.emitMessage('readyok');
  analyze(harness, 7, 'fen-replay', { multiPv: 4 });

  oldWorker.emit('error', { message: 'worker crashed' });

  const workers = harness.workers();
  assert.equal(workers.length, 2);
  assert.equal(oldWorker.terminated, true);
  const replacement = workers[1];
  assert.deepEqual(replacement.messages, ['uci', 'isready']);

  oldWorker.emitMessage('info depth 99 score mate 1');
  oldWorker.emitMessage('bestmove a1a8');
  assert.deepEqual(engineMessages(harness.outbound), []);

  replacement.emitMessage('readyok');
  assert.equal(replacement.messages.includes('setoption name MultiPV value 4'), true);
  assert.equal(replacement.messages.includes('position fen fen-replay'), true);
  assert.equal(replacement.messages.includes('go depth 18'), true);

  replacement.emitMessage('bestmove e2e4');
  assert.deepEqual(
    engineMessages(harness.outbound).map(({ message, requestId }) => ({ message, requestId })),
    [{ message: 'bestmove e2e4', requestId: 7 }]
  );
});

test('applies native Stockfish Skill Level for Elo requests and restores Skill Level 20 on normal requests', () => {
  const harness = createHarness();
  const worker = createEngine(harness);
  worker.emitMessage('readyok');

  analyze(harness, 1, 'fen-elo-beginner', { skillLevel: 1, multiPv: 5, depth: 6 });
  assert.equal(worker.messages.includes('setoption name Skill Level value 1'), true);
  worker.emitMessage('bestmove d2d3');

  analyze(harness, 2, 'fen-back-to-normal', { skillLevel: 20, multiPv: 1, depth: 15 });
  assert.deepEqual(
    worker.messages.filter((m) => m.startsWith('setoption name Skill Level')),
    ['setoption name Skill Level value 1', 'setoption name Skill Level value 20']
  );
});

test('emits combined depth and movetime cap when movetimeMs is supplied', () => {
  const harness = createHarness();
  const worker = createEngine(harness);
  worker.emitMessage('readyok');

  analyze(harness, 1, 'fen-fast', { depth: 16, movetimeMs: 900, multiPv: 3, hashSizeMb: 64 });
  assert.equal(worker.messages.includes('go depth 16 movetime 900'), true);
});
