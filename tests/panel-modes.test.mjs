import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const source = readFileSync(
  new URL('../src/components/panel.component.ts', import.meta.url),
  'utf8'
);
const code = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;

function createHarness() {
  const nodes = new Map();
  const events = [];
  for (const id of [
    'brilliant-btn',
    'attack-btn',
    'defensive-btn',
    'elo-btn',
    'elo-card',
    'auto-btn',
    'ghost-btn',
    'arrow-btn',
    'status',
    'main-btn',
    'colors',
    'actions',
  ]) {
    const classes = new Set();
    const listeners = new Map();
    nodes.set('#ca-' + id, {
      style: {},
      textContent: '',
      listeners,
      addEventListener: (type, listener) => listeners.set(type, listener),
      classList: {
        contains: (name) => classes.has(name),
        add: (...names) => names.forEach((name) => classes.add(name)),
        remove: (...names) => names.forEach((name) => classes.delete(name)),
        toggle: (name, active) => (active ? classes.add(name) : classes.delete(name)),
      },
    });
  }
  const panel = {
    querySelector: (selector) => nodes.get(selector) ?? null,
    querySelectorAll: () => [],
  };
  const module = { exports: {} };
  vm.runInNewContext(code, {
    module,
    exports: module.exports,
    require(specifier) {
      if (specifier === '@/utils') return { createElement: () => panel };
      if (specifier === '@/core') return {};
      if (specifier === '@/utils/chess.utils') return {};
      throw new Error(specifier);
    },
  });
  const component = new module.exports.PanelComponent({
    onBrilliantModeToggle: (active) => events.push(['brilliant', active]),
    onAttackModeToggle: (active) => events.push(['attack', active]),
    onDefensiveModeToggle: (active) => events.push(['defensive', active]),
    onEloChange: (rating) => events.push(['elo', rating]),
    onAutoPlayToggle: (active) => events.push(['auto', active]),
    onGhostModeToggle: (active) => events.push(['ghost', active]),
    onArrowToggle: (active) => events.push(['arrow', active]),
  });
  component.panel = component.createPanel();
  return {
    component,
    panel,
    nodes,
    events,
    click(mode) {
      nodes.get('#ca-' + mode + '-btn').listeners.get('click')();
    },
    activeModes() {
      return ['brilliant', 'attack', 'defensive', 'elo'].filter((mode) =>
        nodes.get('#ca-' + mode + '-btn').classList.contains('active')
      );
    },
  };
}

test('panel exposes Brilliant/Attack/Defensive and contains no 10K Power or Human/Gambit controls', () => {
  const harness = createHarness();
  assert.match(harness.panel.innerHTML, /id="ca-brilliant-btn"/);
  assert.match(harness.panel.innerHTML, /id="ca-attack-btn"/);
  assert.match(harness.panel.innerHTML, /id="ca-defensive-btn"/);
  assert.doesNotMatch(
    harness.panel.innerHTML,
    /10K Power|ca-power-btn|Human|Gambit|ca-human-btn|ca-gambling-btn/
  );
});

test('UI switches analysis modes exclusively and toggles the active style back to Normal', () => {
  const harness = createHarness();
  for (const mode of ['brilliant', 'attack', 'defensive', 'elo', 'attack']) {
    harness.click(mode);
    assert.deepEqual(harness.activeModes(), [mode]);
  }
  assert.equal(harness.nodes.get('#ca-elo-card').style.display, 'none');
  harness.click('attack');
  assert.deepEqual(harness.activeModes(), []);
  assert.deepEqual(harness.events.at(-1), ['attack', false]);
});

test('style switches preserve Auto/Ghost/arrow toggles and Stop resets all analysis buttons', () => {
  const harness = createHarness();
  assert.equal(harness.component.isGhostModeActive, true, 'Ghost mode starts ON by default');
  assert.equal(harness.component.isArrowsActive, false, 'Arrow mode starts OFF by default');
  assert.match(harness.panel.innerHTML, /id="ca-ghost-btn"[^>]*>Ghost ON</);
  assert.match(harness.panel.innerHTML, /id="ca-arrow-btn"[^>]*>Arrow</);

  harness.click('auto');
  harness.click('arrow');
  harness.click('attack');
  harness.click('defensive');
  assert.equal(harness.component.isAutoPlayActive, true);
  assert.equal(harness.component.isGhostModeActive, false, 'enabling Arrow turns Ghost off so arrows render');
  assert.equal(harness.component.isArrowsActive, true);

  harness.click('ghost');
  assert.equal(harness.component.isGhostModeActive, true, 'enabling Ghost turns Arrow off');
  assert.equal(harness.component.isArrowsActive, false);

  harness.click('arrow');
  harness.component.showInactiveState();
  assert.deepEqual(harness.activeModes(), []);
  assert.equal(harness.component.isAutoPlayActive, false);
  assert.equal(harness.component.isGhostModeActive, true, 'Stop resets Ghost back to ON by default');
  assert.equal(harness.component.isArrowsActive, false, 'Stop resets Arrow back to OFF by default');
});
