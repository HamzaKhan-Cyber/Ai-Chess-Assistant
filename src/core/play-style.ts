/**
 * Board-aware play styles & mathematically calibrated Brilliant (!!) engine.
 *
 * - Uses calibrated logistic Win-Probability / Expected Points W(cp) instead of fixed cp margins.
 * - Uses full legal move generation + recursive X-ray Static Exchange Evaluation (SEE)
 *   plus pre-move avoidable-loss baseline to verify true voluntary sacrifices.
 * - Never bleeds evaluation on quiet turns ("Phase 1 drift" eliminated: falls back to PV1).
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

export type SacrificeKind = 'none' | 'direct' | 'counter' | 'exchange';

export interface SacrificeAnalysis {
  isSacrifice: boolean;
  kind: SacrificeKind;
  voluntarySeeLoss: number;
  netSeeLoss: number;
  baselineMinLoss: number;
  sacrificedPieceName: string | null;
}

export const ATTACK_MAX_LOSS_CP = 80;
export const DEFENSIVE_MAX_LOSS_CP = 35;

/** Maximum Expected Points (0..1) loss vs PV1 to still count as Best / Near-Best for !! */
export const BRILLIANT_MAX_EP_LOSS = 0.015;
/** Stricter Expected Points loss cap for Exchange Sacrifices (must essentially be #1 move) */
export const BRILLIANT_EXCHANGE_MAX_EP_LOSS = 0.006;
/** Tight virtual-tie band (~6 cp) where sharp non-trading moves break exact PV1 ties without eval bleed */
export const BRILLIANT_TIE_EP_BAND = 0.006;
/** Sharp book opening preference band (<= 1.2% EP of PV1) to steer into tactical battlegrounds */
export const BRILLIANT_BOOK_EP_BAND = 0.012;
/** If a safe non-sacrificial move already reaches >= 78% Expected Points (~+345 cp), position is already won */
export const BRILLIANT_ALREADY_WINNING_EP = 0.78;
/** Minimum search depth required before overriding PV1 with an alternative MultiPV sacrifice */
export const BRILLIANT_MIN_OVERRIDE_DEPTH = 10;

/** Curated sharp theoretical book continuations (only selected if validated by Stockfish MultiPV within 1.2% EP). */
const SHARP_OPENING_MOVES: Readonly<Record<string, readonly string[]>> = {
  // Starting position -> 1. e4 (sharpest open tactical game)
  'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w': ['e2e4'],
  // 1. e4 -> 1... c5 (Sicilian) or 1... e5
  'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b': ['c7c5', 'e7e5'],
  // 1. e4 e5 2. Nf3 Nc6 -> 3. Bc4 (Italian / Evans / Fried Liver complex) or 3. d4 (Scotch)
  'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w': ['f1c4', 'd2d4'],
  // Italian 3. Bc4 Bc5 -> 4. c3 (Greco d4!) or 4. b4 (Evans Gambit)
  'r1bqk1nr/pppp1ppp/2n5/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w': ['c2c3', 'b2b4'],
  // Italian 3. Bc4 Nf6 (Two Knights) -> 4. Ng5 (Knight Attack) or 4. d4
  'r1bqkb1r/pppp1ppp/2n2n2/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w': ['f3g5', 'd2d4'],
  // Greco Italian 4. c3 Nf6 -> 5. d4!
  'r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/2P2N2/PP1P1PPP/RNBQK2R w': ['d2d4'],
  // Sicilian 1. e4 c5 -> 2. Nf3 -> 3. d4 (Open Sicilian)
  'rnbqkbnr/pp1ppppp/8/2p5/4P3/5N2/PPPP1PPP/RNBQKB1R b': ['d7d6', 'b8c6'],
  'rnbqkbnr/pp2pppp/3p4/2p5/4P3/5N2/PPPP1PPP/RNBQKB1R w': ['d2d4'],
  'r1bqkbnr/pp1ppppp/2n5/2p5/4P3/5N2/PPPP1PPP/RNBQKB1R w': ['d2d4'],
};

const WIN_PROB_K = 0.00368208;
const MOVE_PATTERN = /^[a-h][1-8][a-h][1-8][qrbn]?$/;
const VALUES: Record<string, number> = { P: 100, N: 320, B: 330, R: 500, Q: 900, K: 20_000 };
const PIECE_NAMES: Record<string, string> = {
  P: 'Pawn',
  N: 'Knight',
  B: 'Bishop',
  R: 'Rook',
  Q: 'Queen',
  K: 'King',
};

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
  sacrificeKind?: SacrificeKind;
  voluntarySeeLoss?: number;
}

/**
 * Convert centipawns / mate into Expected Points (Win Probability in [0, 1])
 * using the standard Stockfish/Lichess/Chess.com calibrated logistic curve.
 */
export function expectedPoints(score: number, mate?: number | null): number {
  if (mate !== null && mate !== undefined && Number.isFinite(mate) && mate !== 0) {
    return mate > 0 ? 1 : 0;
  }
  if (!Number.isFinite(score)) return 0.5;
  const clamped = Math.max(-4000, Math.min(4000, score));
  return 1 / (1 + Math.exp(-WIN_PROB_K * clamped));
}

/**
 * Evaluate whether a candidate passes all strict Chess.com-style Brilliant (!!) gates:
 * 1. Genuine voluntary SEE material sacrifice (direct, counter, or exchange).
 * 2. Near-zero Expected Points loss vs PV1 (<= 1.5% for piece/queen sac, <= 0.6% for exchange sac).
 * 3. Sound post-move evaluation (Expected Points >= 52%, or forced winning mate).
 * 4. Position was NOT already completely won via a routine safe move (W(safeAlt) < 78%).
 */
export function isBrilliantCandidate(
  sacrifice: SacrificeAnalysis,
  candidateScore: number,
  candidateMate: number | null | undefined,
  bestScore: number,
  bestMate: number | null | undefined,
  bestSafeAlternativeEp: number | null = null
): boolean {
  if (!sacrifice.isSacrifice || sacrifice.kind === 'none') return false;

  const candEp = expectedPoints(candidateScore, candidateMate);
  const bestEp = expectedPoints(bestScore, bestMate);
  const epLoss = Math.max(0, bestEp - candEp);

  const maxAllowedEpLoss =
    sacrifice.kind === 'exchange' ? BRILLIANT_EXCHANGE_MAX_EP_LOSS : BRILLIANT_MAX_EP_LOSS;
  if (epLoss > maxAllowedEpLoss) return false;

  const isWinningMate = candidateMate !== null && candidateMate !== undefined && candidateMate > 0;
  // Saving resource: sacrificing material to rescue a losing position into a >= 0.00 draw!
  const isSavingDrawResource =
    bestSafeAlternativeEp !== null && bestSafeAlternativeEp <= 0.36 && candEp >= 0.47;
  const minRequiredEp = sacrifice.kind === 'exchange' ? 0.53 : 0.48;
  if (!isWinningMate && !isSavingDrawResource && candEp < minRequiredEp) return false;

  // Do not award !! if a quiet non-sacrificial move already wins effortlessly
  if (bestSafeAlternativeEp !== null && bestSafeAlternativeEp >= BRILLIANT_ALREADY_WINNING_EP) {
    return false;
  }

  // Single-move fallback when no safe alternative score is available:
  // reject showboat sacrifices in +6.00 crushed positions unless it's a forced mate
  if (bestSafeAlternativeEp === null && !isWinningMate && candidateScore >= 600) {
    return false;
  }

  return true;
}

/** Select from evaluated alternatives without sacrificing evaluation on quiet turns. */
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

  // Proven winning mates: always finish the mate; in Brilliant mode, only prefer a
  // sacrificial mate when it achieves the EXACT same fastest mate distance!
  const wins = fresh.filter((c) => c.mate !== null && c.mate !== undefined && c.mate > 0);
  if (wins.length > 0) {
    const sortedWins = [...wins].sort((a, b) => a.mate! - b.mate! || b.depth - a.depth);
    if (mode === 'brilliant' && position !== null && best.depth >= BRILLIANT_MIN_OVERRIDE_DEPTH) {
      const fastest = sortedWins[0].mate!;
      const baselineLoss = minAvoidableSeeLoss(position);
      const sacMate = sortedWins.find(
        (c) =>
          c.mate! === fastest &&
          analyzePositionSacrifice(position, c.move, baselineLoss).isSacrifice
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

  // Brilliant Mode: ZERO Phase-1 suboptimal drift.
  // Only select an alternative over PV1 if depth >= 10 AND it passes strict SEE + Win-Prob !! gates.
  if (mode === 'brilliant') {
    if (best.depth < BRILLIANT_MIN_OVERRIDE_DEPTH) return best;

    const baselineLoss = minAvoidableSeeLoss(position);
    const analyzed = nonMates.map((candidate) => ({
      candidate,
      sac: analyzePositionSacrifice(position, candidate.move, baselineLoss),
    }));

    const nonSacCandidates = analyzed.filter((item) => !item.sac.isSacrifice);
    const bestSafeEp =
      nonSacCandidates.length > 0
        ? Math.max(...nonSacCandidates.map((item) => expectedPoints(item.candidate.score, item.candidate.mate)))
        : null;

    const validBrilliants = analyzed.filter((item) =>
      isBrilliantCandidate(
        item.sac,
        item.candidate.score,
        item.candidate.mate,
        best.score,
        best.mate,
        bestSafeEp
      )
    );

    if (validBrilliants.length > 0) {
      validBrilliants.sort(
        (a, b) =>
          expectedPoints(b.candidate.score, b.candidate.mate) -
            expectedPoints(a.candidate.score, a.candidate.mate) ||
          b.sac.voluntarySeeLoss - a.sac.voluntarySeeLoss ||
          a.candidate.multipv - b.candidate.multipv
      );
      return validBrilliants[0].candidate;
    }

    const bestEp = expectedPoints(best.score, best.mate);

    // Sharp Theoretical Opening Book: steer into tactical battlegrounds if Stockfish confirms <= 1.2% EP
    if (fen !== undefined) {
      const [placement, turn] = fen.trim().split(/\s+/);
      const sharpMoves = SHARP_OPENING_MOVES[`${placement} ${turn}`];
      if (sharpMoves !== undefined) {
        for (const bookMove of sharpMoves) {
          const match = nonMates.find(
            (c) =>
              c.move === bookMove &&
              bestEp - expectedPoints(c.score, c.mate) <= BRILLIANT_BOOK_EP_BAND
          );
          if (match !== undefined) return match;
        }
      }
    }

    // Virtual-tie breaker (<= 0.6% EP / ~6 cp): keep Queens/pieces alive & prefer King-zone pressure
    // without bleeding evaluation when no sacrifice exists yet.
    const baselineBoard = inspectPosition(position.board, position.turn);
    let tiedPick = best;
    let bestTieSharpness = Number.NEGATIVE_INFINITY;
    for (const candidate of nonMates) {
      if (bestEp - expectedPoints(candidate.score, candidate.mate) > BRILLIANT_TIE_EP_BAND) continue;
      const feat = inspectMove(position, candidate);
      if (feat === null) continue;
      const tradePenalty = feat.captureValue >= 300 ? 30 : 0;
      const sharpness =
        (feat.givesCheck ? 80 : 0) +
        feat.enemyKingPressure * 12 +
        (feat.enemyExposure - baselineBoard.enemyExposure) * 0.4 +
        (feat.activity - baselineBoard.activity) * 1.2 -
        tradePenalty;
      if (
        sharpness > bestTieSharpness ||
        (sharpness === bestTieSharpness && candidate.multipv < tiedPick.multipv)
      ) {
        tiedPick = candidate;
        bestTieSharpness = sharpness;
      }
    }
    return tiedPick;
  }

  const baseline = inspectPosition(position.board, position.turn);
  const limit = mode === 'attack' ? ATTACK_MAX_LOSS_CP : DEFENSIVE_MAX_LOSS_CP;
  const bestNonMate = nonMates.reduce((a, b) => (a.score >= b.score ? a : b));
  const reference = best.mate === null || best.mate === undefined ? best : bestNonMate;
  let selected = reference;
  let bestStyleScore = Number.NEGATIVE_INFINITY;

  for (const candidate of nonMates) {
    if (reference.score - candidate.score > limit) continue;
    // Do not throw away a winning position, or turn an equal one into a clear loss.
    if (reference.score >= 100 && candidate.score < 50) continue;
    if (reference.score >= 0 && candidate.score < -20) continue;
    const features = inspectMove(position, candidate);
    if (features === null) continue;
    const styleScore =
      mode === 'attack'
        ? (features.givesCheck ? 200 : 0) +
          features.enemyKingPressure * 16 +
          (features.enemyExposure - baseline.enemyExposure) * 0.55 +
          features.captureValue * 0.18 +
          (features.activity - baseline.activity) * 1.5 +
          features.development * 30 -
          features.ownExposure * 0.08 +
          candidate.score * 0.1
        : (baseline.ownExposure - features.ownExposure) * 3 +
          (baseline.ownKingDanger - features.ownKingDanger) * 20 +
          (features.ownCoverage - baseline.ownCoverage) * 0.1 +
          (features.shelter - baseline.shelter) * 15 -
          features.replyMaterialLoss * 3 -
          features.replyExposure * 0.5 +
          candidate.score * 0.15;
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

/** Public pure SEE sacrifice analyzer for UI classification & unit testing. */
export function analyzeBrilliantSacrifice(
  fen: string,
  move: string,
  playerColor?: PlayerColor
): SacrificeAnalysis {
  const normalizedFen =
    fen.trim().includes(' ')
      ? fen
      : `${fen.trim()} ${playerColor ?? 'w'} - - 0 1`;
  const position = parsePosition(normalizedFen);
  if (position === null) {
    return {
      isSacrifice: false,
      kind: 'none',
      voluntarySeeLoss: 0,
      netSeeLoss: 0,
      baselineMinLoss: 0,
      sacrificedPieceName: null,
    };
  }
  const baselineLoss = minAvoidableSeeLoss(position);
  return analyzePositionSacrifice(position, move, baselineLoss);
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
  // Match the PV1 horizon exactly: never compare shallow vs deeper evaluations.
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
function indexToSquare(index: number): string {
  const file = String.fromCharCode(97 + (index % 8));
  const rank = 8 - Math.floor(index / 8);
  return `${file}${rank}`;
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

/** Generate all strictly legal moves for position.turn (respects pins, checks, ep, promotions). */
function generateLegalMoves(position: Position, capturesOnly: boolean = false): string[] {
  const moves: string[] = [];
  const turn = position.turn;
  const direction = turn === 'w' ? -1 : 1;
  const promoRank = turn === 'w' ? 0 : 7;
  const startRank = turn === 'w' ? 6 : 1;

  for (let from = 0; from < 64; from++) {
    const piece = position.board[from];
    if (piece === null || colorOf(piece) !== turn) continue;
    const fromSq = indexToSquare(from);
    const kind = piece.toUpperCase();
    const row = Math.floor(from / 8);

    if (kind === 'P') {
      // Captures (including en passant)
      for (const target of attackTargets(position.board, from)) {
        const occ = position.board[target];
        const isEp = occ === null && target === position.ep;
        const isCap = occ !== null && colorOf(occ) !== turn && occ.toUpperCase() !== 'K';
        if (!isCap && !isEp) continue;
        const toSq = indexToSquare(target);
        const tRow = Math.floor(target / 8);
        if (tRow === promoRank) {
          if (applyMove(position, `${fromSq}${toSq}q`) !== null) moves.push(`${fromSq}${toSq}q`);
        } else if (applyMove(position, `${fromSq}${toSq}`) !== null) {
          moves.push(`${fromSq}${toSq}`);
        }
      }
      if (!capturesOnly) {
        const oneStep = from + direction * 8;
        if (oneStep >= 0 && oneStep < 64 && position.board[oneStep] === null) {
          const toSq = indexToSquare(oneStep);
          if (Math.floor(oneStep / 8) === promoRank) {
            if (applyMove(position, `${fromSq}${toSq}q`) !== null) moves.push(`${fromSq}${toSq}q`);
          } else {
            if (applyMove(position, `${fromSq}${toSq}`) !== null) moves.push(`${fromSq}${toSq}`);
            const twoStep = from + direction * 16;
            if (row === startRank && position.board[twoStep] === null) {
              const twoSq = indexToSquare(twoStep);
              if (applyMove(position, `${fromSq}${twoSq}`) !== null) moves.push(`${fromSq}${twoSq}`);
            }
          }
        }
      }
    } else {
      for (const target of attackTargets(position.board, from)) {
        const occ = position.board[target];
        if (occ !== null && (colorOf(occ) === turn || occ.toUpperCase() === 'K')) continue;
        if (capturesOnly && occ === null) continue;
        const mv = `${fromSq}${indexToSquare(target)}`;
        if (applyMove(position, mv) !== null) moves.push(mv);
      }
    }
  }
  return moves;
}

/**
 * Recursive Legal Static Exchange Evaluation (SEE) with X-ray unblocking & stand-pat minimax.
 * Evaluates the net material outcome of executing `captureMove` onto its destination square.
 */
function seeCapture(position: Position, captureMove: string): number {
  const next = applyMove(position, captureMove);
  if (next === null) return 0;

  const side = position.turn;
  const enemy = other(side);
  const enemyLost = material(position.board, enemy) - material(next.board, enemy);
  const ownPromoGain = Math.max(0, material(next.board, side) - material(position.board, side));
  const immediateGain = enemyLost + ownPromoGain;

  const targetSq = captureMove.slice(2, 4);
  const targetIdx = squareIndex(targetSq);

  // Find all strictly legal recaptures onto targetSq (X-rays behind moved piece are now unblocked!)
  const legalRecaptures: { move: string; attackerValue: number }[] = [];
  for (let from = 0; from < 64; from++) {
    const p = next.board[from];
    if (p === null || colorOf(p) !== enemy) continue;
    if (!attackTargets(next.board, from).includes(targetIdx)) continue;
    const fromSq = indexToSquare(from);
    const isPromo = p.toUpperCase() === 'P' && (targetIdx < 8 || targetIdx >= 56);
    const candidateRecap = isPromo ? `${fromSq}${targetSq}q` : `${fromSq}${targetSq}`;
    if (applyMove(next, candidateRecap) !== null) {
      legalRecaptures.push({ move: candidateRecap, attackerValue: valueOf(p) });
    }
  }

  if (legalRecaptures.length === 0) return immediateGain;

  // Least-Valuable Legal Attacker (LVA) continues the exchange on targetSq
  legalRecaptures.sort((a, b) => a.attackerValue - b.attackerValue);
  const replySee = Math.max(0, seeCapture(next, legalRecaptures[0].move));
  return immediateGain - replySee;
}

/** Compute the net SEE material loss offered by playing `move` from `position` (with uncovered counter-trap guard). */
function computeRawMoveSeeLoss(
  position: Position,
  move: string
): { netLoss: number; refutationTargetIdx: number; victimPiece: string | null } | null {
  const next = applyMove(position, move);
  if (next === null) return null;

  const side = position.turn;
  const enemy = other(side);
  const immediateGain =
    material(position.board, enemy) -
    material(next.board, enemy) +
    Math.max(0, material(next.board, side) - material(position.board, side));

  const enemyCaptures = generateLegalMoves(next, true);
  if (enemyCaptures.length === 0) {
    return { netLoss: 0, refutationTargetIdx: -1, victimPiece: null };
  }

  // Pre-existing captures available to `side` before enemy's capture (used to detect newly-uncovered pins/x-rays)
  const sideTurnBeforeCap: Position = { board: next.board, turn: side, ep: -1 };
  const preExistingBySq = new Map<number, number>();
  for (const preCap of generateLegalMoves(sideTurnBeforeCap, true)) {
    const sq = squareIndex(preCap.slice(2, 4));
    const g = seeCapture(sideTurnBeforeCap, preCap);
    if (g > (preExistingBySq.get(sq) ?? 0)) preExistingBySq.set(sq, g);
  }

  let maxEnemyGain = 0;
  let refutationTargetIdx = -1;
  let victimPiece: string | null = null;

  for (const cap of enemyCaptures) {
    const sameSqGain = seeCapture(next, cap);
    if (sameSqGain <= 0) continue;

    const capSqIdx = squareIndex(cap.slice(2, 4));
    let uncoveredCounterPunish = 0;
    const afterEnemyCap = applyMove(next, cap);
    if (afterEnemyCap !== null) {
      for (const punish of generateLegalMoves(afterEnemyCap, true)) {
        const punishSq = squareIndex(punish.slice(2, 4));
        if (punishSq === capSqIdx) continue;
        const postGain = seeCapture(afterEnemyCap, punish);
        const newlyUncovered = Math.max(0, postGain - (preExistingBySq.get(punishSq) ?? 0));
        if (newlyUncovered > uncoveredCounterPunish) {
          uncoveredCounterPunish = newlyUncovered;
        }
      }
    }

    const effectiveGain = Math.max(0, sameSqGain - uncoveredCounterPunish);
    if (effectiveGain > maxEnemyGain) {
      maxEnemyGain = effectiveGain;
      refutationTargetIdx = capSqIdx;
      victimPiece = next.board[capSqIdx];
    }
  }

  return {
    netLoss: Math.max(0, maxEnemyGain - immediateGain),
    refutationTargetIdx,
    victimPiece,
  };
}

/**
 * Determine the minimum unavoidable SEE material loss in `position`.
 * Filters out 1-ply spite checks that merely delay an unavoidable fork/loss by one move.
 */
function minAvoidableSeeLoss(position: Position): number {
  const legal = generateLegalMoves(position, false);
  if (legal.length === 0) return 0;

  const side = position.turn;
  const enemy = other(side);
  const enemyKingSymbol = enemy === 'w' ? 'K' : 'k';
  let minLoss = Number.POSITIVE_INFINITY;

  // Pass 1: fast check over non-checking moves (99% of positions short-circuit to 0 immediately)
  const checkingZeroLossMoves: Position[] = [];
  for (const mv of legal) {
    const next = applyMove(position, mv);
    if (next === null) continue;
    const raw = computeRawMoveSeeLoss(position, mv);
    if (raw === null) continue;

    const enemyKingIdx = next.board.indexOf(enemyKingSymbol);
    const givesCheck = enemyKingIdx >= 0 && attackMap(next.board, side).count[enemyKingIdx] > 0;
    if (!givesCheck) {
      if (raw.netLoss === 0) return 0;
      if (raw.netLoss < minLoss) minLoss = raw.netLoss;
    } else if (raw.netLoss === 0) {
      checkingZeroLossMoves.push(next);
    } else if (raw.netLoss < minLoss) {
      minLoss = raw.netLoss;
    }
  }

  // Pass 2: if only a checking move had 0 immediate loss, distinguish real Zwischenschach rescues
  // (e.g. Rg4+ Kf7 Rd2) from useless spite checks (e.g. h6+ Kh7 leaving both forked Rooks hanging!)
  for (const checkedPos of checkingZeroLossMoves) {
    const evasions = generateLegalMoves(checkedPos, false);
    const quietEvasion = evasions.find((ev) => {
      const evRaw = computeRawMoveSeeLoss(checkedPos, ev);
      return evRaw !== null && evRaw.netLoss === 0;
    });
    if (quietEvasion === undefined) return 0; // Forced winning check!
    const afterEvade = applyMove(checkedPos, quietEvasion);
    if (afterEvade === null) continue;

    // Check if side now has at least one non-checking safe follow-up move
    for (const follow of generateLegalMoves(afterEvade, false)) {
      const afterFollow = applyMove(afterEvade, follow);
      if (afterFollow === null) continue;
      const eKing = afterFollow.board.indexOf(enemyKingSymbol);
      if (eKing >= 0 && attackMap(afterFollow.board, side).count[eKing] > 0) continue;
      const followRaw = computeRawMoveSeeLoss(afterEvade, follow);
      if (followRaw !== null && followRaw.netLoss === 0) return 0;
      if (followRaw !== null && followRaw.netLoss < minLoss) minLoss = followRaw.netLoss;
    }
  }

  return Number.isFinite(minLoss) ? minLoss : 0;
}

/**
 * Classify a move's voluntary SEE sacrifice into mutually exclusive categories:
 * - 'none'     (< 165 cp voluntary net SEE loss)
 * - 'exchange' (165..219 cp — e.g. Rook for Knight/Bishop)
 * - 'direct'   (>= 220 cp where opponent's best SEE capture is on the moved destination square)
 * - 'counter'  (>= 220 cp where opponent's best SEE capture takes another friendly piece left en prise)
 */
function analyzePositionSacrifice(
  position: Position,
  move: string,
  baselineMinLoss: number
): SacrificeAnalysis {
  const raw = computeRawMoveSeeLoss(position, move);
  if (raw === null) {
    return {
      isSacrifice: false,
      kind: 'none',
      voluntarySeeLoss: 0,
      netSeeLoss: 0,
      baselineMinLoss,
      sacrificedPieceName: null,
    };
  }

  const voluntarySeeLoss = Math.max(0, raw.netLoss - baselineMinLoss);
  if (voluntarySeeLoss < 165) {
    return {
      isSacrifice: false,
      kind: 'none',
      voluntarySeeLoss,
      netSeeLoss: raw.netLoss,
      baselineMinLoss,
      sacrificedPieceName: null,
    };
  }

  const toIdx = squareIndex(move.slice(2, 4));
  const pieceUpper = raw.victimPiece !== null ? raw.victimPiece.toUpperCase() : null;
  const sacrificedPieceName = pieceUpper !== null ? (PIECE_NAMES[pieceUpper] ?? 'Piece') : 'Piece';

  const kind: SacrificeKind =
    voluntarySeeLoss < 220
      ? 'exchange'
      : raw.refutationTargetIdx === toIdx
        ? 'direct'
        : 'counter';

  return {
    isSacrifice: true,
    kind,
    voluntarySeeLoss,
    netSeeLoss: raw.netLoss,
    baselineMinLoss,
    sacrificedPieceName,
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
  const piece = position.board[from]!;
  if (
    'NB'.includes(piece.toUpperCase()) &&
    Math.floor(from / 8) === (position.turn === 'w' ? 7 : 0)
  )
    result.development = 1;

  const sac = analyzePositionSacrifice(position, candidate.move, minAvoidableSeeLoss(position));
  result.isSacrifice = sac.isSacrifice;
  result.sacrificeKind = sac.kind;
  result.voluntarySeeLoss = sac.voluntarySeeLoss;

  // Consider the engine's strongest immediate reply for Defensive exposure scoring.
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

/** Style modes execute promptly. Only Elo simulation adds pacing. */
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
