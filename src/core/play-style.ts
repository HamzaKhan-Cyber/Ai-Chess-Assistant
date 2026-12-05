/**
 * Board-aware play styles. Stockfish supplies legal, searched MultiPV lines;
 * these policies rank only fresh, near-best lines, never manufacture moves.
 * Local pressure/safety metrics are heuristics, not a replacement for search.
 */
import type { AssistantMode, PlayerColor } from '@/types';

export type RandomSource = () => number;
export interface MoveCandidate {
  move: string;
  /** Centipawns from the root side-to-move's perspective. */
  score: number;
  depth: number;
  multipv: number;
  mate?: number | null;
  pv?: readonly string[];
}

export const ATTACK_MAX_LOSS_CP = 80;
export const DEFENSIVE_MAX_LOSS_CP = 35;
export const BRILLIANT_MAX_LOSS_CP = 65;
export const BRILLIANT_SETUP_MAX_LOSS_CP = 40;
const MOVE_PATTERN = /^[a-h][1-8][a-h][1-8][qrbn]?$/;
const VALUES: Record<string, number> = { P: 100, N: 320, B: 330, R: 500, Q: 900, K: 20_000 };
type Board = (string | null)[];
interface Position {
  board: Board;
  turn: PlayerColor;
  ep: number;
}
interface AttackMap {
  count: number[];
  cheapest: number[];
}
interface Safety {
  exposure: number;
  coverage: number;
  kingDanger: number;
  shelter: number;
}

export interface StyleMoveFeatures {
  givesCheck: boolean;
  captureValue: number;
  ownExposure: number;
  enemyExposure: number;
  ownKingDanger: number;
  enemyKingPressure: number;
  ownCoverage: number;
  shelter: number;
  activity: number;
  development: number;
  replyMaterialLoss: number;
  replyExposure: number;
  isSacrifice?: boolean;
}

/** Select from evaluated alternatives without changing Normal or Elo. */
export function selectMoveForMode(
  candidates: readonly MoveCandidate[],
  mode: AssistantMode,
  fen?: string
): MoveCandidate | null {
  const fresh = trustworthyCandidates(candidates);
  const best = fresh[0] ?? null;
  if (
    best === null ||
    (mode !== 'attack' && mode !== 'defensive' && mode !== 'brilliant')
  ) {
    return best;
  }

  const position = fen !== undefined ? parsePosition(fen) : null;

  // Finish a proven mate; in Brilliant mode, prefer a sacrificial mate if equally fast (+1 ply).
  const wins = fresh.filter((c) => c.mate !== null && c.mate !== undefined && c.mate > 0);
  if (wins.length > 0) {
    const sortedWins = [...wins].sort((a, b) => a.mate! - b.mate! || b.depth - a.depth);
    if (mode === 'brilliant' && position !== null) {
      const fastest = sortedWins[0].mate!;
      const sacMate = sortedWins.find(
        (c) => c.mate! <= fastest + 1 && inspectMove(position, c)?.isSacrifice === true
      );
      if (sacMate !== undefined) return sacMate;
    }
    return sortedWins[0];
  }
  const nonMates = fresh.filter((c) => c.mate === null || c.mate === undefined);
  if (nonMates.length === 0) {
    // All searched choices lose by mate: prolong resistance rather than rushing it.
    return [...fresh].sort((a, b) => Math.abs(b.mate!) - Math.abs(a.mate!))[0];
  }
  if (position === null) return best;
  const baseline = inspectPosition(position.board, position.turn);
  const limit =
    mode === 'attack'
      ? ATTACK_MAX_LOSS_CP
      : mode === 'brilliant'
        ? BRILLIANT_MAX_LOSS_CP
        : DEFENSIVE_MAX_LOSS_CP;
  const bestNonMate = nonMates.reduce((a, b) => (a.score >= b.score ? a : b));
  const reference = best.mate === null || best.mate === undefined ? best : bestNonMate;
  let selected = reference;
  let bestStyleScore = Number.NEGATIVE_INFINITY;

  for (const candidate of nonMates) {
    const loss = reference.score - candidate.score;
    if (loss > limit) continue;
    // Do not throw away a winning position, or turn an equal one into a clear loss.
    if (reference.score >= 100 && candidate.score < 50) continue;
    if (reference.score >= 0 && candidate.score < -20) continue;
    const features = inspectMove(position, candidate);
    if (features === null) continue;

    let styleScore: number;
    if (mode === 'brilliant') {
      const isSoundSacrifice = features.isSacrifice === true && candidate.score >= 80;
      if (!isSoundSacrifice && loss > BRILLIANT_SETUP_MAX_LOSS_CP) continue;
      if (isSoundSacrifice) {
        // Phase 2 (Strike): Sound Brilliant (!!) sacrifice always takes priority over quiet moves
        styleScore =
          10_000 +
          (features.givesCheck ? 250 : 0) +
          features.enemyKingPressure * 20 +
          candidate.score * 0.5;
      } else {
        // Phase 1 (Setup): Keep pieces alive (avoid dry trades) & build king-zone tactical tension
        const dryTradePenalty = features.captureValue >= 300 ? 25 : 0;
        styleScore =
          (features.givesCheck ? 140 : 0) +
          features.enemyKingPressure * 22 +
          (features.enemyExposure - baseline.enemyExposure) * 0.75 +
          (features.activity - baseline.activity) * 1.8 +
          features.development * 35 -
          dryTradePenalty -
          features.ownExposure * 0.06 +
          candidate.score * 0.2;
      }
    } else if (mode === 'attack') {
      styleScore =
        (features.givesCheck ? 200 : 0) +
        features.enemyKingPressure * 16 +
        (features.enemyExposure - baseline.enemyExposure) * 0.55 +
        features.captureValue * 0.18 +
        (features.activity - baseline.activity) * 1.5 +
        features.development * 30 -
        features.ownExposure * 0.08 +
        candidate.score * 0.1;
    } else {
      styleScore =
        (baseline.ownExposure - features.ownExposure) * 3 +
        (baseline.ownKingDanger - features.ownKingDanger) * 20 +
        (features.ownCoverage - baseline.ownCoverage) * 0.1 +
        (features.shelter - baseline.shelter) * 15 -
        features.replyMaterialLoss * 3 -
        features.replyExposure * 0.5 +
        candidate.score * 0.15;
    }
    if (
      styleScore > bestStyleScore ||
      (styleScore === bestStyleScore && candidate.multipv < selected.multipv)
    ) {
      selected = candidate;
      bestStyleScore = styleScore;
    }
  }
  return selected;
}

/** Exposed for regression tests and inspection; no DOM/global state is involved. */
export function getStyleMoveFeatures(
  fen: string,
  candidate: MoveCandidate
): StyleMoveFeatures | null {
  const position = parsePosition(fen);
  return position === null ? null : inspectMove(position, candidate);
}

function trustworthyCandidates(candidates: readonly MoveCandidate[]): MoveCandidate[] {
  const valid = candidates.filter(
    (c) =>
      MOVE_PATTERN.test(c.move) &&
      c.move.slice(0, 2) !== c.move.slice(2, 4) &&
      Number.isFinite(c.score) &&
      Number.isFinite(c.depth) &&
      c.depth > 0 &&
      Number.isSafeInteger(c.multipv) &&
      c.multipv > 0 &&
      (c.mate === null || c.mate === undefined || Number.isFinite(c.mate))
  );
  const best = valid.filter((c) => c.multipv === 1).sort((a, b) => b.depth - a.depth)[0];
  if (best === undefined) return [];
  const depth = Math.max(...valid.map((c) => c.depth));
  if (best.depth < depth) return [best];
  const byMove = new Map<string, MoveCandidate>([[best.move, best]]);
  // Match the PV1 horizon exactly: do not compare an older shallow attack with
  // a newer, deeper defensive evaluation while a MultiPV iteration is in flight.
  for (const c of valid.filter(
    (candidate) => candidate.multipv !== 1 && candidate.depth === best.depth
  )) {
    const old = byMove.get(c.move);
    if (
      c.move !== best.move &&
      (old === undefined ||
        c.depth > old.depth ||
        (c.depth === old.depth && c.multipv < old.multipv))
    )
      byMove.set(c.move, c);
  }
  return [best, ...[...byMove.values()].filter((c) => c.move !== best.move)];
}

function parsePosition(fen: string): Position | null {
  const [placement, turn, , ep] = fen.trim().split(/\s+/);
  if (turn !== 'w' && turn !== 'b') return null;
  const board: Board = [];
  const ranks = placement.split('/');
  if (ranks.length !== 8) return null;
  for (const rank of ranks) {
    const row: Board = [];
    for (const token of rank) {
      if (/^[1-8]$/.test(token)) row.push(...Array<string | null>(Number(token)).fill(null));
      else if (/^[prnbqkPRNBQK]$/.test(token)) row.push(token);
      else return null;
    }
    if (row.length !== 8) return null;
    board.push(...row);
  }
  if (board.filter((p) => p === 'K').length !== 1 || board.filter((p) => p === 'k').length !== 1)
    return null;
  return { board, turn, ep: ep !== undefined && /^[a-h][1-8]$/.test(ep) ? squareIndex(ep) : -1 };
}

function squareIndex(square: string): number {
  return (8 - Number(square[1])) * 8 + square.charCodeAt(0) - 97;
}
function colorOf(piece: string): PlayerColor {
  return piece === piece.toUpperCase() ? 'w' : 'b';
}
function other(color: PlayerColor): PlayerColor {
  return color === 'w' ? 'b' : 'w';
}
function valueOf(piece: string): number {
  return VALUES[piece.toUpperCase()];
}

/** Simulate a searched UCI ply, including promotion, castling and en passant. */
function applyMove(position: Position, move: string): Position | null {
  if (!MOVE_PATTERN.test(move)) return null;
  const from = squareIndex(move.slice(0, 2));
  const to = squareIndex(move.slice(2, 4));
  const piece = position.board[from];
  const captured = position.board[to];
  if (
    piece === null ||
    from === to ||
    colorOf(piece) !== position.turn ||
    (captured !== null && (colorOf(captured) === position.turn || captured.toUpperCase() === 'K'))
  )
    return null;
  const board = [...position.board];
  const fromRow = Math.floor(from / 8);
  const toRow = Math.floor(to / 8);
  const fromCol = from % 8;
  const toCol = to % 8;
  const kind = piece.toUpperCase();
  const direction = position.turn === 'w' ? -1 : 1;
  if (kind === 'P') {
    const rowDelta = toRow - fromRow;
    const fileDelta = Math.abs(toCol - fromCol);
    if (fileDelta === 0) {
      if (
        captured !== null ||
        (rowDelta !== direction &&
          !(
            rowDelta === direction * 2 &&
            fromRow === (position.turn === 'w' ? 6 : 1) &&
            board[from + direction * 8] === null
          ))
      )
        return null;
    } else if (fileDelta === 1 && rowDelta === direction) {
      if (captured === null) {
        const epPawn = to - direction * 8;
        if (to !== position.ep || board[epPawn] !== (position.turn === 'w' ? 'p' : 'P'))
          return null;
        board[epPawn] = null;
      }
    } else return null;
    if ((toRow === 0 || toRow === 7) !== (move.length === 5)) return null;
  } else {
    if (move.length === 5) return null;
    if (kind === 'K' && Math.abs(toCol - fromCol) === 2 && fromRow === toRow) {
      const rookFrom = fromRow * 8 + (toCol > fromCol ? 7 : 0);
      const rookTo = fromRow * 8 + (toCol > fromCol ? 5 : 3);
      if (
        fromCol !== 4 ||
        fromRow !== (position.turn === 'w' ? 7 : 0) ||
        board[rookFrom] !== (position.turn === 'w' ? 'R' : 'r')
      )
        return null;
      const step = toCol > fromCol ? 1 : -1;
      for (let col = fromCol + step; col !== rookFrom % 8; col += step) {
        if (board[fromRow * 8 + col] !== null) return null;
      }
      const enemy = attackMap(board, other(position.turn));
      if (enemy.count[from] > 0 || enemy.count[from + step] > 0 || enemy.count[to] > 0) return null;
      board[rookFrom] = null;
      board[rookTo] = position.turn === 'w' ? 'R' : 'r';
    } else if (!attackTargets(board, from).includes(to)) return null;
  }
  board[from] = null;
  board[to] = move.length === 5 ? (position.turn === 'w' ? move[4].toUpperCase() : move[4]) : piece;
  const king = board.indexOf(position.turn === 'w' ? 'K' : 'k');
  if (attackMap(board, other(position.turn)).count[king] > 0) return null;
  return {
    board,
    turn: other(position.turn),
    ep: kind === 'P' && Math.abs(toRow - fromRow) === 2 ? (from + to) / 2 : -1,
  };
}

function attackTargets(board: Board, index: number): number[] {
  const piece = board[index];
  if (piece === null) return [];
  const row = Math.floor(index / 8);
  const col = index % 8;
  const kind = piece.toUpperCase();
  const result: number[] = [];
  const add = (r: number, c: number): void => {
    if (r >= 0 && r < 8 && c >= 0 && c < 8) result.push(r * 8 + c);
  };
  if (kind === 'P') {
    const dr = colorOf(piece) === 'w' ? -1 : 1;
    add(row + dr, col - 1);
    add(row + dr, col + 1);
  } else if (kind === 'N') {
    for (const [dr, dc] of [
      [-2, -1],
      [-2, 1],
      [-1, -2],
      [-1, 2],
      [1, -2],
      [1, 2],
      [2, -1],
      [2, 1],
    ])
      add(row + dr, col + dc);
  } else if (kind === 'K') {
    for (let dr = -1; dr <= 1; dr++)
      for (let dc = -1; dc <= 1; dc++) {
        if (dr !== 0 || dc !== 0) add(row + dr, col + dc);
      }
  } else {
    const directions: number[][] = [];
    if (kind === 'R' || kind === 'Q') directions.push([-1, 0], [1, 0], [0, -1], [0, 1]);
    if (kind === 'B' || kind === 'Q') directions.push([-1, -1], [-1, 1], [1, -1], [1, 1]);
    for (const [dr, dc] of directions) {
      for (let r = row + dr, c = col + dc; r >= 0 && r < 8 && c >= 0 && c < 8; r += dr, c += dc) {
        result.push(r * 8 + c);
        if (board[r * 8 + c] !== null) break;
      }
    }
  }
  return result;
}

function attackMap(board: Board, color: PlayerColor): AttackMap {
  const count = Array<number>(64).fill(0);
  const cheapest = Array<number>(64).fill(Number.POSITIVE_INFINITY);
  board.forEach((piece, index) => {
    if (piece === null || colorOf(piece) !== color) return;
    for (const target of attackTargets(board, index)) {
      count[target]++;
      cheapest[target] = Math.min(cheapest[target], valueOf(piece));
    }
  });
  return { count, cheapest };
}

function safety(board: Board, color: PlayerColor, own: AttackMap, enemy: AttackMap): Safety {
  let exposure = 0;
  let worstThreat = 0;
  let coverage = 0;
  board.forEach((piece, index) => {
    if (piece === null || colorOf(piece) !== color || piece.toUpperCase() === 'K') return;
    const value = valueOf(piece);
    if (own.count[index] > 0) coverage += Math.min(value, 500);
    if (enemy.count[index] === 0) return;
    const risk =
      own.count[index] === 0
        ? value
        : Math.max(0, value - enemy.cheapest[index]) +
          value * 0.05 +
          (enemy.count[index] > own.count[index] ? value * 0.15 : 0);
    exposure += risk;
    worstThreat = Math.max(worstThreat, risk);
  });
  const king = board.indexOf(color === 'w' ? 'K' : 'k');
  let kingDanger = enemy.count[king] * 12;
  let shelter = 0;
  const row = Math.floor(king / 8);
  const col = king % 8;
  for (let dr = -1; dr <= 1; dr++)
    for (let dc = -1; dc <= 1; dc++) {
      const r = row + dr,
        c = col + dc;
      if (r < 0 || r >= 8 || c < 0 || c >= 8 || (dr === 0 && dc === 0)) continue;
      kingDanger += Math.min(3, enemy.count[r * 8 + c]);
      if (board[r * 8 + c] === (color === 'w' ? 'P' : 'p')) shelter++;
    }
  return { exposure: exposure + worstThreat * 0.6, coverage, kingDanger, shelter };
}

function inspectPosition(board: Board, color: PlayerColor): StyleMoveFeatures {
  const own = attackMap(board, color);
  const enemy = attackMap(board, other(color));
  const mine = safety(board, color, own, enemy);
  const theirs = safety(board, other(color), enemy, own);
  let activity = 0;
  board.forEach((piece, index) => {
    if (piece === null || colorOf(piece) !== color || piece.toUpperCase() === 'K') return;
    for (const target of attackTargets(board, index)) {
      const targetPiece = board[target];
      if (targetPiece === null || colorOf(targetPiece) !== color) activity++;
      const r = Math.floor(target / 8),
        c = target % 8;
      if (r >= 2 && r <= 5 && c >= 2 && c <= 5) activity += 2;
    }
  });
  return {
    givesCheck: own.count[board.indexOf(color === 'w' ? 'k' : 'K')] > 0,
    captureValue: 0,
    ownExposure: mine.exposure,
    enemyExposure: theirs.exposure,
    ownKingDanger: mine.kingDanger,
    enemyKingPressure: theirs.kingDanger,
    ownCoverage: mine.coverage,
    shelter: mine.shelter,
    activity,
    development: 0,
    replyMaterialLoss: 0,
    replyExposure: mine.exposure,
  };
}

function material(board: Board, color: PlayerColor): number {
  return board.reduce<number>(
    (sum, p) =>
      sum + (p !== null && colorOf(p) === color && p.toUpperCase() !== 'K' ? valueOf(p) : 0),
    0
  );
}

function inspectMove(position: Position, candidate: MoveCandidate): StyleMoveFeatures | null {
  const next = applyMove(position, candidate.move);
  if (next === null) return null;
  const result = inspectPosition(next.board, position.turn);
  result.captureValue =
    material(position.board, other(position.turn)) - material(next.board, other(position.turn));
  const from = squareIndex(candidate.move.slice(0, 2));
  const to = squareIndex(candidate.move.slice(2, 4));
  const piece = position.board[from]!;
  const movingVal = valueOf(piece);
  if (
    'NB'.includes(piece.toUpperCase()) &&
    Math.floor(from / 8) === (position.turn === 'w' ? 7 : 0)
  )
    result.development = 1;

  // Detect sound sacrifice (direct material/exchange offer or leaving own piece en prise)
  const ownNext = attackMap(next.board, position.turn);
  const enemyNext = attackMap(next.board, other(position.turn));
  let isSacrifice = false;
  if (movingVal >= 320 && movingVal < 20_000 && enemyNext.count[to] > 0) {
    if (
      (result.captureValue === 0 && (ownNext.count[to] === 0 || enemyNext.cheapest[to] < movingVal)) ||
      movingVal - result.captureValue >= 180
    ) {
      isSacrifice = true;
    }
  }
  if (!isSacrifice) {
    for (let sq = 0; sq < 64; sq++) {
      if (sq === to) continue;
      const p = next.board[sq];
      if (p === null || colorOf(p) !== position.turn) continue;
      const val = valueOf(p);
      if (val < 320 || val >= 20_000 || result.captureValue >= val - 50) continue;
      if (enemyNext.count[sq] > 0 && (ownNext.count[sq] === 0 || enemyNext.cheapest[sq] < val)) {
        isSacrifice = true;
        break;
      }
    }
  }
  result.isSacrifice = isSacrifice;

  // Consider the engine's strongest immediate reply, not just the pretty root move.
  if (candidate.pv?.[0] === candidate.move && candidate.pv.length > 1) {
    const reply = applyMove(next, candidate.pv[1]);
    if (reply !== null) {
      result.replyMaterialLoss = Math.max(
        0,
        material(next.board, position.turn) - material(reply.board, position.turn)
      );
      result.replyExposure = inspectPosition(reply.board, position.turn).ownExposure;
    }
  }
  return result;
}

/** New styles execute promptly. Only the retained Elo simulation adds pacing. */
export function getAutoPlayDelayMs(
  mode: AssistantMode,
  random: RandomSource = Math.random
): number {
  return mode === 'elo' ? getEloDelayMs(random) : 0;
}

export function getEloDelayMs(random: RandomSource = Math.random): number {
  const unit = (): number => {
    const value = random();
    return Number.isFinite(value) ? Math.max(0, Math.min(1 - Number.EPSILON, value)) : 0;
  };
  const roll = unit();
  const [min, max] = roll < 0.65 ? [1000, 3000] : roll < 0.9 ? [3001, 6000] : [6001, 10000];
  return min + Math.floor(unit() * (max - min + 1));
}
