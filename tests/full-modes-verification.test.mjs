import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

function compileAndRun(filePath, customGlobals = {}) {
  const source = readFileSync(new URL(filePath, import.meta.url), 'utf8');
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;

  const moduleObj = { exports: {} };
  const context = {
    console,
    Math,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    module: moduleObj,
    exports: moduleObj.exports,
    ...customGlobals,
  };
  vm.runInNewContext(transpiled, context);
  return moduleObj.exports;
}

test('VERIFICATION: Mode configurations and parameter integrity', () => {
  const engineTypes = compileAndRun('../src/types/engine.types.ts');
  const { DEFAULT_ENGINE_CONFIG, BRILLIANT_ENGINE_CONFIG, ATTACK_ENGINE_CONFIG, DEFENSIVE_ENGINE_CONFIG } = engineTypes;

  // Normal mode defaults
  assert.equal(DEFAULT_ENGINE_CONFIG.defaultDepth, 14);
  assert.equal(DEFAULT_ENGINE_CONFIG.autoPlayDepth, 10);

  // Brilliant mode defaults (Fast Sub-Second MultiPV 3 @ Depth 16 SEE Engine)
  assert.equal(BRILLIANT_ENGINE_CONFIG.defaultDepth, 16);
  assert.equal(BRILLIANT_ENGINE_CONFIG.hashSizeMb, 64);
  assert.equal(BRILLIANT_ENGINE_CONFIG.autoPlayDepth, 12);
  assert.equal(BRILLIANT_ENGINE_CONFIG.multiPv, 3);
  assert.equal(BRILLIANT_ENGINE_CONFIG.movetimeMs, 900);

  assert.equal(ATTACK_ENGINE_CONFIG.defaultDepth, 14);
  assert.equal(ATTACK_ENGINE_CONFIG.hashSizeMb, 64);
  assert.equal(ATTACK_ENGINE_CONFIG.autoPlayDepth, 10);
  assert.equal(ATTACK_ENGINE_CONFIG.multiPv, 5);
  assert.equal(DEFENSIVE_ENGINE_CONFIG.defaultDepth, 14);
  assert.equal(DEFENSIVE_ENGINE_CONFIG.autoPlayDepth, 11);
  assert.equal(DEFENSIVE_ENGINE_CONFIG.multiPv, 5);
});

test('VERIFICATION: Move selection and delay logic across all modes', () => {
  const styleModule = compileAndRun('../src/core/play-style.ts');
  const { selectMoveForMode, getAutoPlayDelayMs } = styleModule;

  const candidates = [
    { move: 'e2e4', score: 150, depth: 15, multipv: 1, mate: null },
    { move: 'd2d4', score: 140, depth: 15, multipv: 2, mate: null },
    { move: 'g1f3', score: 110, depth: 15, multipv: 3, mate: null },
  ];

  // 1. Normal mode -> must pick PV1
  const normalPick = selectMoveForMode(candidates, 'normal');
  assert.equal(normalPick?.move, 'e2e4');

  const fen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  for (const mode of ['brilliant', 'attack', 'defensive']) {
    const pick = selectMoveForMode(candidates, mode, fen);
    assert.ok(candidates.includes(pick));
  }

  // All tactical/positional styles keep a forced win ahead of positional preferences.
  const mateCandidates = [
    { move: 'd1h5', score: 800, depth: 15, multipv: 1, mate: null },
    { move: 'f1c4', score: 100000, depth: 15, multipv: 2, mate: 2 },
  ];
  for (const mode of ['brilliant', 'attack', 'defensive']) {
    assert.equal(selectMoveForMode(mateCandidates, mode, fen)?.move, 'f1c4');
  }

  // 5. Delay verification
  assert.equal(getAutoPlayDelayMs('normal'), 0);
  assert.equal(getAutoPlayDelayMs('brilliant'), 0);

  assert.equal(getAutoPlayDelayMs('attack'), 0);
  assert.equal(getAutoPlayDelayMs('defensive'), 0);
  const eloDelay = getAutoPlayDelayMs('elo');
  assert.ok(eloDelay >= 1000 && eloDelay <= 10000);
});

test('VERIFICATION: Ghost mode and Normal mode visual highlighting integrity', () => {
  const createdElements = [];
  const fakeBoard = {
    appendChild: (el) => createdElements.push(el),
    querySelectorAll: () => [],
    tagName: 'wc-chess-board',
  };

  const highlightsModule = compileAndRun('../src/components/highlights.component.ts', {
    document: {
      createElement: () => ({ style: {}, setAttribute: () => {} }),
      getElementById: () => null,
      head: { appendChild: () => {} },
    },
    require: (specifier) => {
      if (specifier === '@/utils') {
        return {
          addKeyframesAnimation: () => {},
          createElement: (tag, styles, attrs) => {
            const el = {
              attrs: attrs || {},
              children: [],
              appendChild(child) {
                this.children.push(child);
              },
              style: styles || {},
              tag,
            };
            return el;
          },
        };
      }
      if (specifier === '@/utils/chess.utils') {
        return {
          fileToCoord: (file) => ({ a: 1, b: 2, c: 3, d: 4, e: 5, f: 6, g: 7, h: 8 })[file] ?? 1,
        };
      }
      throw new Error(`Unexpected specifier: ${specifier}`);
    },
  });

  const { displayMoveHighlight } = highlightsModule;

  // 1. Normal Mode Highlights
  createdElements.length = 0;
  displayMoveHighlight('e2e4', fakeBoard, true, false);
  assert.equal(createdElements.length, 2, 'Normal mode should create 2 square highlight elements');
  for (const el of createdElements) {
    assert.equal(el.style.border, '4px solid #e74c3c', 'Normal mode should have red 4px border');
    assert.ok(el.style.boxShadow.includes('231, 76, 60'), 'Normal mode should have red glowing shadow');
    assert.ok(el.attrs.class.includes('suggestion-highlight'));
  }

  // 2. Ghost Mode Highlights
  createdElements.length = 0;
  displayMoveHighlight('e2e4', fakeBoard, true, true);
  assert.equal(createdElements.length, 2, 'Ghost mode should create 2 square container elements');
  for (const el of createdElements) {
    assert.equal(el.style.border, 'none', 'Ghost mode square container must have NO border');
    assert.equal(el.style.boxShadow, 'none', 'Ghost mode square container must have NO box shadow');
    assert.equal(el.style.background, 'transparent', 'Ghost mode square container must be transparent');
    assert.ok(el.attrs.class.includes('ca-ghost-square'), 'Should have ca-ghost-square class');

    // Inner dot
    assert.equal(el.children.length, 1, 'Each square container must hold exactly 1 dot');
    const dot = el.children[0];
    assert.ok(dot.attrs.class.includes('ca-ghost-dot'));
    assert.equal(dot.style.borderRadius, '50%');
    assert.equal(dot.style.pointerEvents, 'none', 'Dot must allow clicks to pass through to the board');
    assert.ok(dot.style.border.includes('solid #ffffff'), 'Dot must have crisp white border for contrast');
  }

  // Source dot should be Amber (#f39c12), Target dot should be Neon Green (#00e676)
  const sourceDot = createdElements[0].children[0];
  const targetDot = createdElements[1].children[0];
  assert.equal(sourceDot.style.backgroundColor, '#f39c12', 'Source dot should be Amber');
  assert.equal(targetDot.style.backgroundColor, '#00e676', 'Target dot should be Neon Green');
});
