/**
 * Brilliant (!!) Move Detection Engine.
 * Identifies genuine sound sacrifices:
 * 1. Direct piece/exchange sacrifices onto enemy-defended squares.
 * 2. Ignored-threat counter-sacrifices (leaving another friendly piece en prise
 *    to launch a stronger attack while keeping a sound/winning evaluation).
 */

import type { PlayerColor, Score, UCIMove } from '@/types';

import { fenToGrid, isSquareAttackedBy } from './threat-radar';

export interface TacticalClassification {
  /** True if the move is a recognized sound piece/exchange/counter sacrifice */
  isBrilliant: boolean;
  /** True if the move delivers forced checkmate or decisive tactical strike */
  isDanger: boolean;
  /** True if the move is part of a forced checkmate sequence */
  isMate: boolean;
  /** Clean, minimal badge text */
  badge: string;
  /** Concise reason why the move is brilliant */
  description: string;
  /** Clean single-line status string for the assistant panel */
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

function findLeftHangingPiece(
  nextGrid: (string | null)[][],
  playerColor: PlayerColor,
  movedToRank: number,
  movedToFile: number,
  capturedVal: number
): string | null {
  const opponentColor: PlayerColor = playerColor === 'w' ? 'b' : 'w';
  let bestPieceName: string | null = null;
  let bestVal = 0;

  for (let r = 0; r < 8; r++) {
    for (let f = 0; f < 8; f++) {
      if (r === movedToRank && f === movedToFile) continue;
      const cell = nextGrid[r]?.[f] ?? null;
      if (cell === null) continue;
      const isOwn = playerColor === 'w' ? cell === cell.toUpperCase() : cell === cell.toLowerCase();
      if (!isOwn) continue;

      const upper = cell.toUpperCase();
      const val = PIECE_VALUES[upper] ?? 0;
      if (val < 3 || val >= 100) continue;
      // Must represent a real net material offer, not a routine equal trade
      if (capturedVal >= val) continue;

      const enemyAttack = isSquareAttackedBy(nextGrid, r, f, opponentColor);
      if (!enemyAttack.isAttacked) continue;

      const ownDefense = isSquareAttackedBy(nextGrid, r, f, playerColor);
      const attackerVal =
        enemyAttack.attackerPiece !== undefined
          ? (PIECE_VALUES[enemyAttack.attackerPiece.toUpperCase()] ?? 99)
          : 99;

      // Left undefended, or attacked by a strictly lower-value enemy piece (e.g. pawn attacking N/B/R/Q)
      if (!ownDefense.isAttacked || attackerVal < val) {
        if (val > bestVal) {
          bestVal = val;
          bestPieceName = PIECE_NAMES[upper] ?? 'Piece';
        }
      }
    }
  }

  return bestPieceName;
}

/**
 * Classify a move tactically for Brilliant (!!) Mode with minimal, clean status text.
 */
export function classifyTacticalMove(
  placement: string,
  move: UCIMove,
  score: Score | null,
  playerColor: PlayerColor,
  mate: number | null = null,
  _depth: number = 20
): TacticalClassification {
  if (move.length < 4) {
    return {
      isBrilliant: false,
      isDanger: false,
      isMate: false,
      badge: '💎 Brilliant',
      description: 'Analyzing...',
      formattedStatus: '💎 Analyzing...',
    };
  }

  const grid = fenToGrid(placement);
  const fromFile = move.charCodeAt(0) - 97;
  const fromRank = 8 - Number.parseInt(move[1], 10);
  const toFile = move.charCodeAt(2) - 97;
  const toRank = 8 - Number.parseInt(move[3], 10);

  if (
    fromRank < 0 || fromRank > 7 || fromFile < 0 || fromFile > 7 ||
    toRank < 0 || toRank > 7 || toFile < 0 || toFile > 7
  ) {
    return {
      isBrilliant: false,
      isDanger: false,
      isMate: false,
      badge: '💎 Brilliant',
      description: 'Tactical search',
      formattedStatus: `💎 Suggested: ${move}`,
    };
  }

  const movingPiece = grid[fromRank]?.[fromFile] ?? null;
  const targetPiece = grid[toRank]?.[toFile] ?? null;

  if (movingPiece === null) {
    return {
      isBrilliant: false,
      isDanger: false,
      isMate: false,
      badge: '💎 Brilliant',
      description: 'Tactical search',
      formattedStatus: `💎 Suggested: ${move}`,
    };
  }

  const opponentColor: PlayerColor = playerColor === 'w' ? 'b' : 'w';
  const movingType = movingPiece.toUpperCase();
  const movingVal = PIECE_VALUES[movingType] ?? 0;
  const capturedType = targetPiece !== null ? targetPiece.toUpperCase() : null;
  const capturedVal = capturedType !== null ? (PIECE_VALUES[capturedType] ?? 0) : 0;

  // Simulate board after our move to evaluate real post-move attacks and counter-sacrifices
  const nextGrid = grid.map((row) => [...row]);
  nextGrid[fromRank][fromFile] = null;
  nextGrid[toRank][toFile] =
    move.length === 5
      ? playerColor === 'w'
        ? move[4].toUpperCase()
        : move[4].toLowerCase()
      : movingPiece;

  const attackedOnDest = isSquareAttackedBy(nextGrid, toRank, toFile, opponentColor);
  const defendedOnDest = isSquareAttackedBy(nextGrid, toRank, toFile, playerColor);
  const cheapestAttackerVal =
    attackedOnDest.attackerPiece !== undefined
      ? (PIECE_VALUES[attackedOnDest.attackerPiece.toUpperCase()] ?? 99)
      : 99;

  const isForcedMate = mate !== null && mate > 0;
  const effectiveScore = score ?? 0;
  const isSound = effectiveScore >= 80 || isForcedMate;

  let isBrilliant = false;
  let sacrificeType = '';

  // Type 1: Direct piece or exchange sacrifice onto an enemy-contested square
  if (movingVal >= 3 && movingVal < 100 && isSound && attackedOnDest.isAttacked) {
    if (capturedVal === 0 && (!defendedOnDest.isAttacked || cheapestAttackerVal < movingVal)) {
      isBrilliant = true;
      sacrificeType = `${PIECE_NAMES[movingType]} Sacrifice`;
    } else if (movingVal - capturedVal >= 2) {
      isBrilliant = true;
      sacrificeType =
        capturedVal >= 3
          ? `${PIECE_NAMES[movingType]} Exchange Sacrifice`
          : `${PIECE_NAMES[movingType]} Sacrifice`;
    }
  }

  // Type 2: Ignored threat / Counter-sacrifice (leaving another own piece en prise!)
  if (!isBrilliant && isSound) {
    const leftHanging = findLeftHangingPiece(nextGrid, playerColor, toRank, toFile, capturedVal);
    if (leftHanging !== null) {
      isBrilliant = true;
      sacrificeType = `${leftHanging} Counter-Sacrifice`;
    }
  }

  const evalStr = isForcedMate
    ? `M${mate}`
    : `${effectiveScore >= 0 ? '+' : ''}${(effectiveScore / 100).toFixed(1)}`;

  if (isBrilliant) {
    return {
      isBrilliant: true,
      isDanger: true,
      isMate: isForcedMate,
      badge: '💎 !! Brilliant',
      description: sacrificeType,
      formattedStatus: `💎 !! Brilliant: ${move} (${evalStr})`,
    };
  }

  if (isForcedMate) {
    return {
      isBrilliant: false,
      isDanger: true,
      isMate: true,
      badge: '💎 Mate',
      description: `Mate in ${mate}`,
      formattedStatus: `💎 Mate in ${mate}: ${move}`,
    };
  }

  return {
    isBrilliant: false,
    isDanger: effectiveScore >= 300,
    isMate: false,
    badge: '💎 Brilliant',
    description: 'Tactical setup',
    formattedStatus: `💎 Move: ${move} (${evalStr})`,
  };
}
