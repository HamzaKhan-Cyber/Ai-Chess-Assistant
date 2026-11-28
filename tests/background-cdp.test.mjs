import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const source = readFileSync(new URL('../src/background/index.ts', import.meta.url), 'utf8');
const transpiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  fileName: 'background/index.ts',
});

const flushAsync = () => new Promise((resolve) => setImmediate(resolve));

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

function createHarness(options = {}) {
  const listeners = [];
  const removedListeners = [];
  const detachedListeners = [];
  const attachments = [];
  const detachments = [];
  const commands = [];
  const timers = new Map();
  let nextTimerId = 0;
  const chrome = {
    runtime: { onMessage: { addListener: (listener) => listeners.push(listener) } },
    tabs: { onRemoved: { addListener: (listener) => removedListeners.push(listener) } },
    debugger: {
      onDetach: { addListener: (listener) => detachedListeners.push(listener) },
      async attach(target, version) {
        attachments.push({ target, version });
        await options.attach?.(target);
      },
      async detach(target) {
        detachments.push(target);
        await options.detach?.(target);
      },
      async sendCommand(target, method, params) {
        commands.push({ target, method, params });
        await options.command?.(params, commands.length);
      },
    },
  };
  vm.runInNewContext(transpiled.outputText, {
    chrome,
    setTimeout(callback, delay) {
      const id = ++nextTimerId;
      timers.set(id, { callback, delay });
      return id;
    },
    clearTimeout(id) { timers.delete(id); },
  });

  return {
    attachments, detachments, commands, timers,
    request(data = {}, tabId = 42) {
      const responses = [];
      const accepted = listeners.at(-1)(
        { target: 'background', type: 'cdp-click', x: 100, y: 200, ...data },
        { tab: { id: tabId } },
        (response) => responses.push(response),
      );
      return { accepted, responses };
    },
    runDetachTimer() {
      assert.equal(timers.size, 1, 'only one idle-detach timer should remain');
      const [id, timer] = [...timers][0];
      assert.equal(timer.delay, 500);
      timers.delete(id);
      timer.callback();
    },
    notifyDetach(tabId = 42) {
      for (const listener of detachedListeners) listener({ tabId });
    },
  };
}

test('CDP serializes attachment and complete clicks before later mouse commands', async () => {
  const attach = deferred();
  const release = deferred();
  const harness = createHarness({
    attach: () => attach.promise,
    command: (params) => params.type === 'mouseReleased' ? release.promise : undefined,
  });
  const click = harness.request();
  const move = harness.request({ type: 'cdp-move', x: 120 });
  assert.equal(click.accepted, true);
  assert.equal(move.accepted, true);
  await flushAsync();
  assert.equal(harness.attachments.length, 1);
  assert.equal(harness.commands.length, 0, 'nothing is sent before debugger attachment');
  attach.resolve();
  await flushAsync();
  assert.deepEqual(harness.commands.map((command) => command.params.type), ['mousePressed', 'mouseReleased']);
  assert.equal(click.responses.length, 0, 'mouse-up must be acknowledged before success');
  assert.equal(move.responses.length, 0, 'a later movement cannot overtake mouse-up');
  release.resolve();
  await flushAsync();
  assert.deepEqual(harness.commands.map((command) => command.params.type), ['mousePressed', 'mouseReleased', 'mouseMoved']);
  assert.equal(click.responses[0].ok, true);
  assert.equal(move.responses[0].ok, true);
  assert.equal(harness.attachments.length, 1, 'the same attached debugger is reused');
  harness.runDetachTimer();
  await flushAsync();
  assert.equal(harness.detachments.length, 1);
});

test('CDP waits for in-flight idle detach before attaching again', async () => {
  const detach = deferred();
  const harness = createHarness({ detach: () => detach.promise });
  harness.request();
  await flushAsync();
  harness.runDetachTimer();
  const next = harness.request();
  await flushAsync();
  assert.equal(harness.attachments.length, 1);
  assert.equal(next.responses.length, 0);
  detach.resolve();
  await flushAsync();
  assert.equal(harness.attachments.length, 2);
  assert.equal(next.responses[0].ok, true);
});

test('CDP releases a failed mouse-up and a failed operation does not poison the queue', async () => {
  const harness = createHarness({
    command: (_params, index) => {
      if (index === 2) throw new Error('Mouse-up failed');
    },
  });
  const failed = harness.request();
  const next = harness.request({ type: 'cdp-move' });
  await flushAsync();
  assert.equal(failed.responses[0].ok, false);
  assert.match(failed.responses[0].error, /Mouse-up failed/);
  assert.equal(next.responses[0].ok, true);
  assert.deepEqual(harness.commands.map((command) => command.params.type),
    ['mousePressed', 'mouseReleased', 'mouseReleased', 'mouseMoved']);
  assert.equal(harness.commands[2].params.buttons, 0);
});

test('CDP reattaches after an external detach and clears the obsolete idle timer', async () => {
  const harness = createHarness();
  harness.request();
  await flushAsync();
  assert.equal(harness.timers.size, 1);
  harness.notifyDetach();
  assert.equal(harness.timers.size, 0);
  const next = harness.request();
  await flushAsync();
  assert.equal(harness.attachments.length, 2);
  assert.equal(next.responses[0].ok, true);
});

test('CDP rejects invalid coordinates and missing tab IDs without attaching', async () => {
  const harness = createHarness();
  for (const data of [{ x: NaN }, { y: Infinity }, { x: -1 }, { y: '200' }]) {
    const request = harness.request(data);
    assert.equal(request.accepted, false);
    assert.equal(request.responses[0].ok, false);
  }
  assert.equal(harness.request({}, null).responses[0].ok, false);
  await flushAsync();
  assert.equal(harness.attachments.length, 0);
});
