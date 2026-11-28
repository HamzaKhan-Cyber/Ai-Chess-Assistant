import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const source = readFileSync(
  new URL('../src/services/board.service.ts', import.meta.url),
  'utf8'
);

const transpiled = ts.transpileModule(source, {
  compilerOptions: {
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2022,
  },
  fileName: 'board.service.ts',
});

function createBoardService(document) {
  const module = { exports: {} };
  vm.runInNewContext(transpiled.outputText, {
    document,
    exports: module.exports,
    module,
  });
  return new module.exports.BoardService();
}

function commit(service, placement) {
  service.generateFEN = () => placement;
  service.readStableChange();
  service.pendingBoardSince = Date.now() - 35;
  return service.readStableChange();
}

function feedSnapshots(service, snapshots) {
  let index = 0;
  service.generateFEN = () => {
    assert.ok(index < snapshots.length, 'test consumed more board reads than expected');
    return snapshots[index++];
  };
}

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR';
const AFTER_E4 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR';
const AFTER_E4_E5 = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR';

test('rejects incomplete and malformed board placements', () => {
  const service = createBoardService();

  assert.equal(service.isValidPlacement(START), true);
  assert.equal(service.isValidPlacement('8/8/8/8/8/8/8/8'), false, 'both kings are required');
  assert.equal(
    service.isValidPlacement('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBN'),
    false,
    'every rank must contain eight squares'
  );
  assert.equal(
    service.isValidPlacement('rnbqkbnr/pppppppp/8/8/4X3/8/PPPPPPPP/RNBQKBNR'),
    false,
    'unknown piece symbols are rejected'
  );
});

test('ignores a transient bad frame and commits a valid position only after two stable reads', async () => {
  const service = createBoardService();
  feedSnapshots(service, [START, '', AFTER_E4, AFTER_E4]);

  assert.equal(service.readStableChange(), null, 'first valid read establishes the baseline');
  assert.equal(service.getLastBoardState(), START);

  assert.equal(service.readStableChange(), null, 'an invalid animation frame is ignored');
  assert.equal(service.getLastBoardState(), START, 'the bad frame must not replace the baseline');

  assert.equal(service.readStableChange(), null, 'one new valid read is not stable yet');
  assert.equal(service.getLastBoardState(), START);

  await new Promise((resolve) => setTimeout(resolve, 35));
  const change = service.readStableChange();
  assert.ok(change, 'the second identical read must produce one atomic change');
  assert.equal(change.previous, START);
  assert.equal(change.placement, AFTER_E4);
  assert.equal(change.movedColor, 'w');
  assert.equal(service.getLastBoardState(), AFTER_E4);
  assert.equal(service.getLastMovedColor(), 'w');
});

test('reports an ambiguous mover when white and black plies land between reads', async () => {
  const service = createBoardService();
  feedSnapshots(service, [START, AFTER_E4_E5, AFTER_E4_E5]);

  assert.equal(service.readStableChange(), null);
  assert.equal(service.readStableChange(), null);

  await new Promise((resolve) => setTimeout(resolve, 35));
  const change = service.readStableChange();
  assert.ok(change);
  assert.equal(change.previous, START);
  assert.equal(change.placement, AFTER_E4_E5);
  assert.equal(change.movedColor, null);
});

test('FEN tracks castling, double-pawn en passant, counters and confirmed turns', () => {
  const service = createBoardService();
  service.generateFEN = () => START;
  service.updateLastBoardState();
  assert.equal(service.generateFullFEN('w'), `${START} w KQkq - 0 1`);
  assert.equal(service.getSideToMove(), 'w');
  commit(service, AFTER_E4);
  assert.equal(service.generateFullFEN('b'), `${AFTER_E4} b KQkq e3 0 1`);
  assert.equal(service.getSideToMove(), 'b');
  commit(service, AFTER_E4_E5);
  assert.equal(service.generateFullFEN('w'), `${AFTER_E4_E5} w KQkq e6 0 2`);
  const ke2 = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPPKPPP/RNBQ1BNR';
  commit(service, ke2);
  assert.equal(service.generateFullFEN('b'), `${ke2} b kq - 1 2`);
  const nc6 = 'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/8/PPPPKPPP/RNBQ1BNR';
  commit(service, nc6);
  const ke1 = 'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/8/PPPP1PPP/RNBQKBNR';
  commit(service, ke1);
  assert.equal(service.generateFullFEN('b'), `${ke1} b kq - 3 3`, 'returning home never restores castling');
});

test('mid-game attachment does not invent castling rights and a new game restores known rights', () => {
  const service = createBoardService();
  service.generateFEN = () => AFTER_E4;
  service.updateLastBoardState();
  assert.equal(service.generateFullFEN('b'), `${AFTER_E4} b - - 0 1`);
  commit(service, START);
  assert.equal(service.generateFullFEN('w'), `${START} w KQkq - 0 1`);
});

test('mid-game turns come from the active clock and account for flipped boards', () => {
  let active = null;
  const service = createBoardService({ querySelector: () => active });
  let flipped = false;
  service.isFlipped = () => flipped;
  service.getBoardRect = () => ({ top: 100, height: 640 });
  const clock = (classes, position = '') => ({
    classList: { contains: (name) => classes.includes(name) },
    closest: (selector) => position && selector.includes(position) ? {} : null,
    getBoundingClientRect: () => ({ top: 760, height: 40 }),
  });
  assert.equal(service.getSideToMove(), null);
  active = clock(['rclock-white']);
  assert.equal(service.getSideToMove(), 'w');
  active = clock(['rclock-black']);
  assert.equal(service.getSideToMove(), 'b');
  active = clock([], 'clock-bottom');
  assert.equal(service.getSideToMove(), 'w');
  flipped = true;
  assert.equal(service.getSideToMove(), 'b');
  active = clock([], 'clock-top');
  assert.equal(service.getSideToMove(), 'w');
  active = clock([]);
  assert.equal(service.getSideToMove(), 'b', 'clock geometry is the final fallback');
  service.generateFEN = () => START;
  service.updateLastBoardState();
  active = clock(['rclock-black']);
  assert.equal(service.getSideToMove(), 'w', 'a known starting board takes priority over a stale clock');
});

test('board replacement resets pending changes and never reuses the previous game baseline', () => {
  let boards = [];
  const service = createBoardService({ querySelectorAll: (selector) => selector === 'wc-chess-board' ? boards : [] });
  const board = () => ({
    isConnected: true,
    matches: () => false,
    getBoundingClientRect: () => ({ width: 640, height: 640 }),
  });
  boards = [board()];
  assert.equal(service.findBoard(), true);
  service.generateFEN = () => START;
  service.updateLastBoardState();
  service.generateFEN = () => AFTER_E4;
  service.readStableChange();
  boards = [board()];
  assert.equal(service.findBoard(), true);
  assert.equal(service.getLastBoardState(), '');
  assert.equal(service.pendingBoardState, '');
  assert.equal(service.getLastMovedColor(), null);
  service.readStableChange();
  assert.equal(service.getLastBoardState(), AFTER_E4);
  assert.equal(service.generateFullFEN('b'), `${AFTER_E4} b - - 0 1`);
});
