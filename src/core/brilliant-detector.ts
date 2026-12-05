/**
 * Brilliant (!!) Move Classifier — Unified with Legal SEE & Win-Probability Engine.
 *
 * Strictly enforces Chess.com-style Brilliant (!!) criteria:
 * 1. Legal X-ray Static Exchange Evaluation (SEE) proves voluntary material sacrifice
 *    (after subtracting any unavoidable baseline material loss).
 * 2. Expected Points (Win Probability) loss vs PV1 is near-zero (<= 1.5% piece, <= 0.6% exchange).
 * 3. Position was NOT already completely won via a safe non-sacrificial alternative (W < 78%).
 * 4. Search depth has reached at least the tactical verification horizon (depth >= 10).
 * 5. Mutually exclusive classification: 'direct' | 'counter' | 'exchange' | 'none'.
 */

import type { PlayerColor, Score, UCIMove } from '@/types';

import {
  analyzeBrilliantSacrifice,
  BRILLIANT_MIN_OVERRIDE_DEPTH,
  expectedPoints,
  isBrilliantCandidate,
} from './play-style';
import type { MoveCandidate, SacrificeKind } from './play-style';

export interface TacticalClassification {
  isBrilliant: boolean;
  isDanger: boolean;
  isMate: boolean;
  sacrificeKind: SacrificeKind;
  voluntarySeeLoss: number;
  badge: string;
  description: string;
  formattedStatus: string;
}

/**
 * Classify a move tactically using Legal SEE + Win-Probability Expected Points.
 */
export function classifyTacticalMove(
  placementOrFen: string,
  move: UCIMove,
  score: Score | null,
  playerColor: PlayerColor,
  mate: number | null = null,
  depth: number = 22,
  candidates?: readonly MoveCandidate[]
): TacticalClassification {
  if (move.length < 4) {
    return {
      isBrilliant: false,
      isDanger: false,
      isMate: false,
      sacrificeKind: 'none',
      voluntarySeeLoss: 0,
      badge: '💎 Brilliant',
      description: 'Analyzing...',
      formattedStatus: '💎 Analyzing...',
    };
  }

  const effectiveScore = score ?? 0;
  const isForcedMate = mate !== null && mate > 0;
  const evalStr = isForcedMate
    ? `M${mate}`
    : `${effectiveScore >= 0 ? '+' : ''}${(effectiveScore / 100).toFixed(1)}`;

  // Fast-path: skip SEE computation entirely while Stockfish is below the tactical horizon
  if (depth < BRILLIANT_MIN_OVERRIDE_DEPTH) {
    if (isForcedMate) {
      return {
        isBrilliant: false,
        isDanger: true,
        isMate: true,
        sacrificeKind: 'none',
        voluntarySeeLoss: 0,
        badge: '💎 Mate',
        description: `Mate in ${mate}`,
        formattedStatus: `💎 Mate in ${mate}: ${move}`,
      };
    }
    return {
      isBrilliant: false,
      isDanger: effectiveScore >= 300,
      isMate: false,
      sacrificeKind: 'none',
      voluntarySeeLoss: 0,
      badge: '💎 Brilliant',
      description: 'Best move',
      formattedStatus: `💎 Move: ${move} (${evalStr})`,
    };
  }

  const sac = analyzeBrilliantSacrifice(placementOrFen, move, playerColor);

  // Determine PV1 reference & best safe non-sacrificial alternative from MultiPV cohort (if available)
  let bestScore = effectiveScore;
  let bestMate: number | null | undefined = mate;
  let bestSafeEp: number | null = null;

  if (candidates !== undefined && candidates.length > 0) {
    const pv1 = [...candidates]
      .filter((c) => c.multipv === 1)
      .sort((a, b) => b.depth - a.depth)[0];
    if (pv1 !== undefined) {
      bestScore = pv1.score;
      bestMate = pv1.mate ?? null;
    }

    const safeEps: number[] = [];
    for (const c of candidates) {
      if (c.move === move) continue;
      const altSac = analyzeBrilliantSacrifice(placementOrFen, c.move, playerColor);
      if (!altSac.isSacrifice) {
        safeEps.push(expectedPoints(c.score, c.mate));
      }
    }
    if (safeEps.length > 0) {
      bestSafeEp = Math.max(...safeEps);
    }
  }

  const meetsHorizon = depth >= BRILLIANT_MIN_OVERRIDE_DEPTH;
  const isBrilliant =
    meetsHorizon &&
    isBrilliantCandidate(sac, effectiveScore, mate, bestScore, bestMate, bestSafeEp);

  if (isBrilliant) {
    const pieceLabel = sac.sacrificedPieceName ?? 'Piece';
    const description =
      sac.kind === 'exchange'
        ? `${pieceLabel} Exchange Sacrifice`
        : sac.kind === 'counter'
          ? `${pieceLabel} Counter-Sacrifice`
          : `${pieceLabel} Sacrifice`;

    return {
      isBrilliant: true,
      isDanger: true,
      isMate: isForcedMate,
      sacrificeKind: sac.kind,
      voluntarySeeLoss: sac.voluntarySeeLoss,
      badge: '💎 !! Brilliant',
      description,
      formattedStatus: `💎 !! Brilliant: ${move} (${evalStr})`,
    };
  }

  if (isForcedMate) {
    return {
      isBrilliant: false,
      isDanger: true,
      isMate: true,
      sacrificeKind: 'none',
      voluntarySeeLoss: 0,
      badge: '💎 Mate',
      description: `Mate in ${mate}`,
      formattedStatus: `💎 Mate in ${mate}: ${move}`,
    };
  }

  return {
    isBrilliant: false,
    isDanger: effectiveScore >= 300,
    isMate: false,
    sacrificeKind: 'none',
    voluntarySeeLoss: sac.voluntarySeeLoss,
    badge: '💎 Brilliant',
    description: 'Best move',
    formattedStatus: `💎 Move: ${move} (${evalStr})`,
  };
}
