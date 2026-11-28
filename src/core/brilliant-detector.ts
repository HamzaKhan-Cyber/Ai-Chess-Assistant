/**
 * Brilliant Move & Tactical Danger Detection Engine.
 * Evaluates moves for 10,000 ELO God-Mode: identifies Brilliant (!!) piece sacrifices,
 * lethal mating sequences, and devastating tactical strikes.
 */

import type { PlayerColor, Score, UCIMove } from '@/types';

import { fenToGrid, isSquareAttackedBy } from './threat-radar';

export interface TacticalClassification {
  /** True if the move is a recognized brilliant piece sacrifice */
  isBrilliant: boolean;
  /** True if the move delivers lethal checkmate or crushing tactical danger */
  isDanger: boolean;
  /** True if the move is part of a forced checkmate sequence */
  isMate: boolean;
  /** High-impact badge text for the UI header */
  badge: string;
  /** Tactical breakdown explaining why the move is dangerous or brilliant */
  description: string;
  /** Complete formatted status string for the assistant panel */
  formattedStatus: string;
}

const PIECE_VALUES: Record<string, number> = {
  P: 1,
  N: 3,
  B: 3,
  R: 5,
  Q: 9,
  K: 100,
};

const PIECE_NAMES: Record<string, string> = {
  P: 'Pawn',
  N: 'Knight',
  B: 'Bishop',
  R: 'Rook',
  Q: 'Queen',
  K: 'King',
};

/**
 * Classify a move tactically for 10,000 ELO God-Mode.
 */
export function classifyTacticalMove(
  placement: string,
  move: UCIMove,
  score: Score | null,
  playerColor: PlayerColor,
  mate: number | null = null,
  depth: number = 26
): TacticalClassification {
  if (!move || move.length < 4) {
    return {
      isBrilliant: false,
      isDanger: false,
      isMate: false,
      badge: '⚡ 10K ELO',
      description: 'Calculating tactical refutation...',
      formattedStatus: `⚡ 10K ELO: Depth ${depth}`,
    };
  }

  const grid = fenToGrid(placement);
  const fromFile = move.charCodeAt(0) - 97; // 'a' = 0
  const fromRank = 8 - Number.parseInt(move[1], 10);
  const toFile = move.charCodeAt(2) - 97;
  const toRank = 8 - Number.parseInt(move[3], 10);

  // Bounds safety check
  if (
    fromRank < 0 || fromRank > 7 || fromFile < 0 || fromFile > 7 ||
    toRank < 0 || toRank > 7 || toFile < 0 || toFile > 7
  ) {
    return {
      isBrilliant: false,
      isDanger: false,
      isMate: false,
      badge: '⚡ 10K ELO',
      description: 'Deep Tactical Calculation',
      formattedStatus: `⚡ 10K ELO: ${move}`,
    };
  }

  const movingPiece = grid[fromRank]?.[fromFile];
  const targetPiece = grid[toRank]?.[toFile];

  if (!movingPiece) {
    return {
      isBrilliant: false,
      isDanger: false,
      isMate: false,
      badge: '⚡ 10K ELO',
      description: 'Deep Tactical Horizon',
      formattedStatus: `⚡ 10K ELO: ${move}`,
    };
  }

  const opponentColor: PlayerColor = playerColor === 'w' ? 'b' : 'w';
  const movingType = movingPiece.toUpperCase();
  const movingVal = PIECE_VALUES[movingType] ?? 0;
  const capturedType = targetPiece ? targetPiece.toUpperCase() : null;
  const capturedVal = capturedType ? (PIECE_VALUES[capturedType] ?? 0) : 0;

  // Check if destination square is attacked by enemy pieces
  const attacked = isSquareAttackedBy(grid, toRank, toFile, opponentColor);

  // Forced checkmate condition
  const isForcedMate = mate !== null && mate > 0;
  const effectiveScore = score ?? 0;
  const isWinning = effectiveScore >= 120 || isForcedMate;

  // Brilliant Sacrifice (!!) Check:
  // A minor piece, Rook, or Queen moves onto an attacked square, or captures a lower-value piece
  // on a defended square (e.g. Queen taking pawn on f7, Bishop sac on h7), while maintaining
  // a winning or forced-mate evaluation.
  let isBrilliant = false;
  let sacrificeType = '';

  if (movingVal >= 3 && isWinning && attacked.isAttacked) {
    if (capturedVal === 0) {
      // Pure piece sacrifice (moving into enemy fire without capturing equal/greater material)
      isBrilliant = true;
      sacrificeType = `${PIECE_NAMES[movingType]} Sacrifice`;
    } else if (movingVal - capturedVal >= 2) {
      // Exchange or massive material sacrifice (e.g. Queen captures minor/pawn, or Rook captures pawn)
      isBrilliant = true;
      sacrificeType = `${PIECE_NAMES[movingType]} Exchange Sacrifice`;
    }
  }

  const evalStr = isForcedMate
    ? `#${mate}`
    : `${effectiveScore > 0 ? '+' : ''}${(effectiveScore / 100).toFixed(2)}`;

  if (isBrilliant) {
    const isQueenSac = movingType === 'Q';
    const badge = isQueenSac
      ? '💎 !! BRILLIANT QUEEN SACRIFICE'
      : `💎 !! BRILLIANT ${movingType} SACRIFICE`;
    const description = isQueenSac
      ? `Devastating Queen Sacrifice on ${move.slice(2, 4)} — Forced King Shatter!`
      : `Brilliant ${sacrificeType} on ${move.slice(2, 4)} — Decisive Tactical Breakthrough!`;
    const formattedStatus = `💎 !! BRILLIANT MOVE: ${move} (${evalStr}) | 10K Depth: ${depth}`;

    return {
      isBrilliant: true,
      isDanger: true,
      isMate: isForcedMate,
      badge,
      description,
      formattedStatus,
    };
  }

  if (isForcedMate) {
    return {
      isBrilliant: false,
      isDanger: true,
      isMate: true,
      badge: '⚡ 10K FORCED CHECKMATE',
      description: `Unstoppable Mate in ${mate} — Complete Devastation!`,
      formattedStatus: `⚡ 10K FORCED MATE: ${move} (Mate in ${mate}) | Depth: ${depth}`,
    };
  }

  if (effectiveScore >= 300) {
    return {
      isBrilliant: false,
      isDanger: true,
      isMate: false,
      badge: '🔥 10K DANGER STRIKE',
      description: `Lethal Attack on ${move.slice(2, 4)} (${evalStr}) — Defense Breached!`,
      formattedStatus: `🔥 10K DANGER: ${move} (${evalStr}) | Depth: ${depth}`,
    };
  }

  return {
    isBrilliant: false,
    isDanger: false,
    isMate: false,
    badge: '⚡ 10K ELO PRECISION',
    description: `Optimal 10,000 ELO Refutation (${evalStr})`,
    formattedStatus: `⚡ 10K ELO: ${move} (${evalStr}) | Depth: ${depth}`,
  };
}
