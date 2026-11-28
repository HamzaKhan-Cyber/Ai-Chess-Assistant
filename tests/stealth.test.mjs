import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const domUtilsSource = readFileSync(
  new URL('../src/utils/dom.utils.ts', import.meta.url),
  'utf8'
);

const transpiledDom = ts.transpileModule(domUtilsSource, {
  compilerOptions: {
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2022,
  },
}).outputText;

const domModule = { exports: {} };
vm.runInNewContext(transpiledDom, {
  console,
  document: {
    createElement: () => ({ style: {}, setAttribute: () => {} }),
    getElementById: () => null,
    head: { appendChild: () => {} },
  },
  exports: domModule.exports,
  Math,
  module: domModule,
  MouseEvent: class {},
  PointerEvent: class {},
  window: {},
});

const { generateBezierPath } = domModule.exports;

test('generateBezierPath generates smooth curved trajectory ending at target', () => {
  const points = generateBezierPath(10, 20, 100, 200, 8);
  assert.equal(points.length, 8);

  const lastPoint = points[points.length - 1];
  assert.equal(lastPoint.x, 100);
  assert.equal(lastPoint.y, 200);

  // Intermediate points should be strictly within bounding box with deviation allowance
  for (const pt of points) {
    assert.ok(pt.x >= -50 && pt.x <= 200);
    assert.ok(pt.y >= -50 && pt.y <= 300);
  }
});

test('generateBezierPath handles zero/small distance gracefully', () => {
  const points = generateBezierPath(50, 50, 50, 50, 5);
  assert.equal(points.length, 1);
  assert.equal(points[0].x, 50);
  assert.equal(points[0].y, 50);
});

test('highlights component supports Ghost mode micro-dots without piece dimming', () => {
  const highlightsSource = readFileSync(
    new URL('../src/components/highlights.component.ts', import.meta.url),
    'utf8'
  );
  const transpiledHighlights = ts.transpileModule(highlightsSource, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;

  const createdElements = [];
  const fakeBoard = {
    appendChild: (el) => createdElements.push(el),
    querySelectorAll: () => [],
    tagName: 'wc-chess-board',
  };

  const highlightsModule = { exports: {} };
  vm.runInNewContext(transpiledHighlights, {
    console,
    document: {
      createElement: () => ({ style: {}, setAttribute: () => {} }),
      getElementById: () => null,
      head: { appendChild: () => {} },
    },
    exports: highlightsModule.exports,
    module: highlightsModule,
    require(specifier) {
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

  const { displayMoveHighlight } = highlightsModule.exports;

  // Test Ghost mode
  displayMoveHighlight('e2e4', fakeBoard, true, true);
  assert.equal(createdElements.length, 2);

  // Both elements should be properly positioned square containers with inner ghost dots
  for (const el of createdElements) {
    assert.ok(el.attrs.class.includes('ca-ghost-square'));
    assert.ok(el.attrs.class.includes('suggestion-highlight'));
    assert.equal(el.children.length, 1);
    const dot = el.children[0];
    assert.ok(dot.attrs.class.includes('ca-ghost-dot'));
    assert.equal(dot.style.borderRadius, '50%');
  }
});
