/**
 * Threat Radar - Real-time tactical threat detection engine.
 * Scans the board for checks, mate threats, hanging pieces, and tactical vulnerabilities.
 */

import type { PlayerColor, Score } from '@/types';

export type ThreatSeverity = 'safe' | 'warning' | 'danger';
export type ThreatType = 'check' | 'mate' | 'hanging' | 'blunder' | 'safe';

export interface ThreatAlert {
  type: ThreatType;
  severity: ThreatSeverity;
  message: string;
  square?: string;
}

const PIECE_NAMES: Record<string, string> = {
  P: 'Pawn',
  N: 'Knight',
  B: 'Bishop',
  R: 'Rook',
  Q: 'Queen',
  K: 'King',
};

const PIECE_VALUES: Record<string, number> = {
  P: 1,
  N: 3,
  B: 3,
  R: 5,
  Q: 9,
  K: 100,
};

type BoardGrid = (string | null)[][];

/**
 * Convert 8-rank FEN placement string into 8x8 character grid.
 * Row 0 = rank 8, Row 7 = rank 1. Col 0 = file a, Col 7 = file h.
 */
export function fenToGrid(placement: string): BoardGrid {
  const ranks = placement.trim().split(/\s+/)[0].split('/');
  const grid: BoardGrid = [];

  for (let r = 0; r < 8; r++) {
    const row: (string | null)[] = [];
    const rankStr = ranks[r] || '8';
    for (const char of rankStr) {
      if (char >= '1' && char <= '8') {
        const empties = Number.parseInt(char, 10);
        for (let i = 0; i < empties; i++) row.push(null);
      } else {
        row.push(char);
      }
    }
    // Pad short ranks to exactly 8 squares
    while (row.length < 8) row.push(null);
    grid.push(row);
  }

  return grid;
}

/**
 * Convert row and col into algebraic square notation (e.g. 6, 4 -> 'e2').
 */
export function coordsToSquare(row: number, col: number): string {
  const file = String.fromCharCode('a'.charCodeAt(0) + col);
  const rank = 8 - row;
  return `${file}${rank}`;
}

/**
 * Check whether a target square (targetRow, targetCol) is attacked by opponent pieces.
 */
export function isSquareAttackedBy(
  grid: BoardGrid,
  targetRow: number,
  targetCol: number,
  attackerColor: PlayerColor
): { isAttacked: boolean; attackerSquare?: string; attackerPiece?: string } {
  const isAttackerWhite = attackerColor === 'w';

  // 1. Knight attacks
  const knightOffsets = [
    [-2, -1], [-2, 1], [-1, -2], [-1, 2],
    [1, -2], [1, 2], [2, -1], [2, 1],
  ];
  for (const [dr, dc] of knightOffsets) {
    const nr = targetRow + dr;
    const nc = targetCol + dc;
    if (nr >= 0 && nr < 8 && nc >= 0 && nc < 8) {
      const piece = grid[nr][nc];
      if (piece && (isAttackerWhite ? piece === 'N' : piece === 'n')) {
        return { isAttacked: true, attackerSquare: coordsToSquare(nr, nc), attackerPiece: piece };
      }
    }
  }

  // 2. Pawn attacks
  // If attacker is White, attacking pawns come from row + 1 (moving up from row 7 towards 0)
  // If attacker is Black, attacking pawns come from row - 1 (moving down from row 0 towards 7)
  const pawnRow = isAttackerWhite ? targetRow + 1 : targetRow - 1;
  const targetPawn = isAttackerWhite ? 'P' : 'p';
  if (pawnRow >= 0 && pawnRow < 8) {
    for (const pawnCol of [targetCol - 1, targetCol + 1]) {
      if (pawnCol >= 0 && pawnCol < 8 && grid[pawnRow][pawnCol] === targetPawn) {
        return { isAttacked: true, attackerSquare: coordsToSquare(pawnRow, pawnCol), attackerPiece: targetPawn };
      }
    }
  }

  // 3. King attacks (adjacent squares)
  const targetKing = isAttackerWhite ? 'K' : 'k';
  for (let dr = -1; dr <= 1; dr++) {
    for (let dc = -1; dc <= 1; dc++) {
      if (dr === 0 && dc === 0) continue;
      const nr = targetRow + dr;
      const nc = targetCol + dc;
      if (nr >= 0 && nr < 8 && nc >= 0 && nc < 8 && grid[nr][nc] === targetKing) {
        return { isAttacked: true, attackerSquare: coordsToSquare(nr, nc), attackerPiece: targetKing };
      }
    }
  }

  // 4. Sliding rays (Rook / Queen orthogonal)
  const orthogonalDirs = [[-1, 0], [1, 0], [0, -1], [0, 1]];
  for (const [dr, dc] of orthogonalDirs) {
    let r = targetRow + dr;
    let c = targetCol + dc;
    while (r >= 0 && r < 8 && c >= 0 && c < 8) {
      const piece = grid[r][c];
      if (piece) {
        const isEnemyPiece = isAttackerWhite ? piece === piece.toUpperCase() : piece === piece.toLowerCase();
        if (isEnemyPiece) {
          const upper = piece.toUpperCase();
          if (upper === 'R' || upper === 'Q') {
            return { isAttacked: true, attackerSquare: coordsToSquare(r, c), attackerPiece: piece };
          }
        }
        break; // Ray blocked by piece
      }
      r += dr;
      c += dc;
    }
  }

  // 5. Sliding rays (Bishop / Queen diagonal)
  const diagonalDirs = [[-1, -1], [-1, 1], [1, -1], [1, 1]];
  for (const [dr, dc] of diagonalDirs) {
    let r = targetRow + dr;
    let c = targetCol + dc;
    while (r >= 0 && r < 8 && c >= 0 && c < 8) {
      const piece = grid[r][c];
      if (piece) {
        const isEnemyPiece = isAttackerWhite ? piece === piece.toUpperCase() : piece === piece.toLowerCase();
        if (isEnemyPiece) {
          const upper = piece.toUpperCase();
          if (upper === 'B' || upper === 'Q') {
            return { isAttacked: true, attackerSquare: coordsToSquare(r, c), attackerPiece: piece };
          }
        }
        break; // Ray blocked by piece
      }
      r += dr;
      c += dc;
    }
  }

  return { isAttacked: false };
}

/**
 * Run full real-time threat scan on the current board state.
 */
export function detectThreats(
  placement: string,
  playerColor: PlayerColor,
  score: Score | null = null
): ThreatAlert {
  if (!placement) {
    return {
      type: 'safe',
      severity: 'safe',
      message: '🛡️ Position Solid · No immediate threats',
    };
  }

  const grid = fenToGrid(placement);
  const opponentColor: PlayerColor = playerColor === 'w' ? 'b' : 'w';

  // 1. Check for Forced Mate Threats via Stockfish eval
  if (score !== null) {
    if (score <= -90_000) {
      return {
        type: 'mate',
        severity: 'danger',
        message: '🚨 CRITICAL: Opponent has forced Checkmate!',
      };
    }
    if (score >= 90_000) {
      return {
        type: 'mate',
        severity: 'safe',
        message: '👑 WINNING: Forced Checkmate in hand!',
      };
    }
  }

  // 2. Locate our King & Check for CHECK
  const myKingChar = playerColor === 'w' ? 'K' : 'k';
  let kingRow = -1;
  let kingCol = -1;

  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      if (grid[r][c] === myKingChar) {
        kingRow = r;
        kingCol = c;
        break;
      }
    }
    if (kingRow !== -1) break;
  }

  if (kingRow !== -1) {
    const checkResult = isSquareAttackedBy(grid, kingRow, kingCol, opponentColor);
    if (checkResult.isAttacked) {
      const attackerName = checkResult.attackerPiece
        ? PIECE_NAMES[checkResult.attackerPiece.toUpperCase()] || 'Piece'
        : 'Piece';
      return {
        type: 'check',
        severity: 'danger',
        message: `🚨 CHECK! Your King is attacked by ${attackerName}!`,
        square: coordsToSquare(kingRow, kingCol),
      };
    }
  }

  // 3. Scan for Hanging / High-Value Pieces Under Threat (prioritizes highest material value)
  let highestThreat: {
    type: ThreatType;
    severity: ThreatSeverity;
    message: string;
    square: string;
    value: number;
  } | null = null;

  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const piece = grid[r][c];
      if (!piece) continue;

      const isMyPiece = playerColor === 'w'
        ? piece === piece.toUpperCase()
        : piece === piece.toLowerCase();

      if (!isMyPiece) continue;
      const upperPiece = piece.toUpperCase();
      if (upperPiece === 'K') continue; // King check handled above

      const attackResult = isSquareAttackedBy(grid, r, c, opponentColor);
      if (attackResult.isAttacked) {
        const sq = coordsToSquare(r, c);
        const myPieceValue = PIECE_VALUES[upperPiece] || 1;
        const enemyUpper = attackResult.attackerPiece?.toUpperCase() || 'P';
        const enemyValue = PIECE_VALUES[enemyUpper] || 1;

        // Threat condition:
        // 1) Attacked by lower value piece (e.g. Queen attacked by Knight/Pawn)
        // 2) Or undefended piece attacked (we check if friendly defenders protect it)
        const defenseResult = isSquareAttackedBy(grid, r, c, playerColor);
        const isUndefended = !defenseResult.isAttacked;
        const isUnfavorableTrade = enemyValue < myPieceValue;

        if (isUndefended || isUnfavorableTrade) {
          const pieceName = PIECE_NAMES[upperPiece] || 'Piece';
          if (highestThreat === null || myPieceValue > highestThreat.value) {
            highestThreat = {
              type: 'hanging',
              severity: 'warning',
              message: `⚠️ Threat: ${pieceName} on ${sq} is attacked!`,
              square: sq,
              value: myPieceValue,
            };
          }
        }
      }
    }
  }

  if (highestThreat !== null) {
    return {
      type: highestThreat.type,
      severity: highestThreat.severity,
      message: highestThreat.message,
      square: highestThreat.square,
    };
  }

  // 4. Tactical Blunder Warning from Engine Score
  if (score !== null && score < -350) {
    return {
      type: 'blunder',
      severity: 'warning',
      message: '⚠️ Heavy tactical pressure · Solid defense required',
    };
  }

  // 5. Solid position
  return {
    type: 'safe',
    severity: 'safe',
    message: '🛡️ Position Solid · No immediate threats',
  };
}
