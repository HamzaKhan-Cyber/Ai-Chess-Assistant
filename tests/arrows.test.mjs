import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const arrowsSource = readFileSync(
  new URL('../src/components/arrows.component.ts', import.meta.url),
  'utf8'
);

const transpiledArrows = ts.transpileModule(arrowsSource, {
  compilerOptions: {
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2022,
  },
}).outputText;

function createMockElement(tag) {
  const attrs = {};
  const style = {};
  const children = [];
  return {
    tag,
    attrs,
    style,
    children,
    setAttribute(name, value) {
      attrs[name] = String(value);
    },
    getAttribute(name) {
      return attrs[name] ?? null;
    },
    appendChild(child) {
      children.push(child);
      child.parentNode = this;
      return child;
    },
    remove() {
      if (this.parentNode) {
        const idx = this.parentNode.children.indexOf(this);
        if (idx !== -1) this.parentNode.children.splice(idx, 1);
      }
    },
    querySelectorAll(selector) {
      const results = [];
      const match = (el) => {
        if (selector.startsWith('.') && el.attrs?.class?.includes(selector.slice(1))) {
          results.push(el);
        }
        if (el.children) {
          for (const child of el.children) match(child);
        }
      };
      match(this);
      return results;
    },
  };
}

const arrowsModule = { exports: {} };
vm.runInNewContext(transpiledArrows, {
  console,
  Math,
  Number,
  document: {
    createElementNS: (ns, tag) => createMockElement(tag),
  },
  exports: arrowsModule.exports,
  module: arrowsModule,
  require(specifier) {
    if (specifier === '@/utils/chess.utils') {
      return {
        fileToCoord: (file) => ({ a: 1, b: 2, c: 3, d: 4, e: 5, f: 6, g: 7, h: 8 })[file] ?? 1,
      };
    }
    throw new Error(`Unexpected require in arrows test: ${specifier}`);
  },
});

const {
  ARROWS_OVERLAY_CLASS,
  getSquareCenter,
  getArrowColors,
  calculateArrowGeometry,
  renderMoveArrow,
  clearArrows,
} = arrowsModule.exports;

test('getSquareCenter calculates 0-100 percentage coordinates correctly for White & Black', () => {
  // e4 on normal board (White perspective): file e (5), rank 4
  // displayFile = 4, displayRank = 7 - 3 = 4 -> (4 + 0.5) * 12.5 = 56.25
  const e4White = getSquareCenter('e', '4', false);
  assert.equal(e4White.x, 56.25);
  assert.equal(e4White.y, 56.25);

  // a1 on normal board: file a (1), rank 1
  // displayFile = 0, displayRank = 7 -> x: 6.25, y: 93.75 (bottom-left)
  const a1White = getSquareCenter('a', '1', false);
  assert.equal(a1White.x, 6.25);
  assert.equal(a1White.y, 93.75);

  // a1 on flipped board (Black perspective):
  // displayFile = 7, displayRank = 0 -> x: 93.75, y: 6.25 (top-right)
  const a1Black = getSquareCenter('a', '1', true);
  assert.equal(a1Black.x, 93.75);
  assert.equal(a1Black.y, 6.25);
});

test('getArrowColors returns distinct visual branding per mode', () => {
  assert.equal(getArrowColors('normal').fill, '#22c55e');
  assert.equal(getArrowColors('defensive').fill, '#06b6d4');
  assert.equal(getArrowColors('attack').fill, '#ff6d00'); // Fiery orange
  assert.equal(getArrowColors('brilliant').fill, '#00bcd4'); // Diamond cyan
});

test('calculateArrowGeometry produces straight arrow path for linear moves', () => {
  const from = { x: 56.25, y: 81.25 }; // e2
  const to = { x: 56.25, y: 56.25 }; // e4
  const geom = calculateArrowGeometry(from, to, false);

  assert.ok(geom.shaftPath.startsWith('M '));
  assert.ok(geom.shaftPath.includes(' L '));
  assert.ok(geom.headPoints.split(' ').length >= 3);
});

test('calculateArrowGeometry produces authentic L-shaped path for Knight jumps', () => {
  const g1 = { x: 81.25, y: 93.75 };
  const f3 = { x: 68.75, y: 68.75 };
  const geom = calculateArrowGeometry(g1, f3, true);

  // Knight L-path must contain two segments (initial move and perpendicular turn)
  const segments = geom.shaftPath.split(' L ');
  assert.equal(segments.length, 3, 'Knight path must have start, corner bend, and end at headBase');
});

test('renderMoveArrow renders responsive SVG overlay on the board', () => {
  const fakeBoard = createMockElement('wc-chess-board');

  renderMoveArrow('e2e4', fakeBoard, false, 'attack');

  assert.equal(fakeBoard.children.length, 1);
  const svg = fakeBoard.children[0];
  assert.equal(svg.tag, 'svg');
  assert.equal(svg.attrs.class, ARROWS_OVERLAY_CLASS);
  assert.equal(svg.attrs.viewBox, '0 0 100 100');
  assert.equal(svg.style.pointerEvents, 'none');

  // Verify group, shaft path, and arrowhead
  const g = svg.children[0];
  assert.equal(g.tag, 'g');
  assert.equal(g.attrs.fill, '#ff6d00'); // Attack orange

  const path = g.children[0];
  assert.equal(path.tag, 'path');
  assert.equal(path.attrs['stroke-linejoin'], 'round');

  const polygon = g.children[1];
  assert.equal(polygon.tag, 'polygon');
});

test('renderMoveArrow respects stealth Ghost mode and explicit disabled toggle', () => {
  const fakeBoard = createMockElement('wc-chess-board');

  // Ghost mode suppresses arrows for stealth
  renderMoveArrow('e2e4', fakeBoard, false, 'normal', { isGhost: true });
  assert.equal(fakeBoard.children.length, 0, 'Arrows must not render in Ghost mode');

  // Explicitly disabled toggle suppresses arrows
  renderMoveArrow('e2e4', fakeBoard, false, 'normal', { enabled: false });
  assert.equal(fakeBoard.children.length, 0, 'Arrows must not render when toggle is disabled');

  // Enabled renders normally
  renderMoveArrow('e2e4', fakeBoard, false, 'normal', { enabled: true });
  assert.equal(fakeBoard.children.length, 1);

  // clearArrows cleans the board
  clearArrows(fakeBoard);
  assert.equal(fakeBoard.children.length, 0);
});
