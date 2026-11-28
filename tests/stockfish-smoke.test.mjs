import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

// Isolate the actual Emscripten engine: it installs process handlers and changes
// global fetch in Node. All other host/transport tests can still use fast mocks.
const script = String.raw`
  const fs = require('node:fs');
  const path = require('node:path');
  const Module = require('node:module');
  const vm = require('node:vm');
  const ts = require('typescript');
  const policy = { exports: {} };
  const policyCode = ts.transpileModule(fs.readFileSync('src/core/play-style.ts', 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInNewContext(policyCode, { module: policy, exports: policy.exports });
  const file = path.resolve('public/engine/stockfish.js');
  const loaded = new Module(file, module);
  loaded.filename = file;
  loaded.paths = Module._nodeModulePaths(path.dirname(file));
  loaded._compile(fs.readFileSync(file, 'utf8'), file);
  let engine;
  let search = 0;
  let sawMultiPv5 = false;
  const moves = [];
  const selections = [];
  const candidates = new Map();
  const positions = [
    'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
    'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1',
    '6k1/8/8/6p1/7Q/8/P7/1N4K1 w - - 0 1',
    '6k1/8/8/8/8/8/1b5P/R5K1 w - - 0 1',
    'r3k2r/8/8/8/8/8/6PP/R3K2R w KQkq - 0 1',
    '6k1/8/8/3pP3/8/8/8/6K1 w - d6 0 1',
    '6k1/P7/8/8/8/8/8/6K1 w - - 0 1',
  ];
  const watchdog = setTimeout(() => {
    console.error('Bundled Stockfish startup/search timed out');
    process.exit(1);
  }, 15000);
  const command = (line) => engine.ccall('command', null, ['string'], [line], { async: true });
  const later = (callback) => setTimeout(callback, 0);
  const startSearch = () => {
    candidates.clear();
    command('setoption name MultiPV value ' + (search === 0 ? 1 : 5));
    command('position fen ' + positions[search]);
    command('go depth ' + (search === 0 ? 8 : 6));
  };
  loaded.exports()({
    locateFile: (name) => name.endsWith('.wasm') ? path.resolve('public/engine/stockfish.wasm') : file,
    listener: (line) => {
      if (line === 'uciok') later(() => command('isready'));
      else if (line === 'readyok') later(startSearch);
      else if (line.startsWith('info ')) {
        if (line.includes(' multipv 5 ')) sawMultiPv5 = true;
        const info = line.match(/\bdepth (\d+).*\bmultipv (\d+).*\bscore (cp|mate) (-?\d+).*\bpv (.+)/);
        if (info) {
          const depth = Number(info[1]), multipv = Number(info[2]), value = Number(info[4]);
          const pv = info[5].trim().split(/\s+/);
          if (!candidates.has(multipv) || candidates.get(multipv).depth <= depth) candidates.set(multipv, {
            depth, multipv, score: info[3] === 'cp' ? value : Math.sign(value) * 100000,
            mate: info[3] === 'mate' ? value : null, move: pv[0], pv,
          });
        }
      }
      else if (line.startsWith('bestmove ')) {
        if (!/^bestmove [a-h][1-8][a-h][1-8][qrbn]?(?: |$)/.test(line)) {
          console.error(line);
          process.exit(1);
        }
        moves.push(line.split(' ')[1]);
        for (const mode of ['attack', 'defensive']) {
          const lines = [...candidates.values()];
          const selected = policy.exports.selectMoveForMode(lines, mode, positions[search]);
          const best = candidates.get(1);
          selections.push({
            mode, selected: selected?.move, loss: best && selected ? best.score - selected.score : null,
            bestMate: best?.mate, mate: selected?.mate, fromCandidates: lines.includes(selected),
            validFeatures: selected && policy.exports.getStyleMoveFeatures(positions[search], selected) !== null,
          });
        }
        if (++search < positions.length) later(startSearch);
        else {
          clearTimeout(watchdog);
          console.log(JSON.stringify({ moves, sawMultiPv5, selections }));
          process.exit(0);
        }
      }
    },
  }).then((ready) => {
    engine = ready;
    const waitForMain = () => {
      if (engine._isReady && !engine._isReady()) return setTimeout(waitForMain, 10);
      command('uci');
    };
    waitForMain();
  }).catch((error) => {
    clearTimeout(watchdog);
    console.error(error);
    process.exit(1);
  });
`;

test('actual Stockfish/WASM validates both styles across opening, piece threats, endgame and special moves', () => {
  const output = execFileSync(process.execPath, ['--input-type=commonjs', '-e', script], {
    cwd: fileURLToPath(new URL('..', import.meta.url)),
    encoding: 'utf8',
    timeout: 20000,
  });
  const result = JSON.parse(output.trim());
  assert.equal(result.moves.length, 7);
  assert.equal(result.sawMultiPv5, true);
  for (const move of result.moves) assert.match(move, /^[a-h][1-8][a-h][1-8][qrbn]?$/);
  assert.equal(result.selections.length, 14);
  for (const selection of result.selections) {
    assert.equal(selection.fromCandidates, true, JSON.stringify(selection));
    assert.equal(selection.validFeatures, true, JSON.stringify(selection));
    if (selection.mate === null && selection.bestMate === null) {
      assert.ok(
        selection.loss <= (selection.mode === 'attack' ? 80 : 35),
        JSON.stringify(selection)
      );
    }
  }
});
