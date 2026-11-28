/**
 * Highlights Component - Manages move highlighting on the board
 */

import type { UCIMove } from '@/types';
import { addKeyframesAnimation, createElement } from '@/utils';
import { fileToCoord } from '@/utils/chess.utils';

const HIGHLIGHT_CLASS = 'suggestion-highlight';

/**
 * Clear all existing highlights from the board
 */
export function clearHighlights(board: Element): void {
  board.querySelectorAll(`.${HIGHLIGHT_CLASS}`).forEach((el) => el.remove());
  resetPieceOpacity(board);
}

/**
 * Reset piece opacity to default
 */
export function resetPieceOpacity(board: Element): void {
  const allPieces = board.querySelectorAll('.piece, piece');
  allPieces.forEach((piece) => {
    if (piece instanceof HTMLElement) {
      piece.style.opacity = '1';
    }
  });
}

/**
 * Dim all pieces except highlighted ones
 */
export function dimPieces(board: Element, excludeSquares: string[]): void {
  const allPieces = board.querySelectorAll('.piece, piece');
  allPieces.forEach((piece) => {
    if (piece instanceof HTMLElement) {
      const isExcluded = excludeSquares.some((square) =>
        piece.classList.contains(`square-${square}`)
      );
      piece.style.opacity = isExcluded ? '1' : '0.8';
    }
  });
}

/**
 * Display move suggestion highlight on the board
 */
export function displayMoveHighlight(
  move: UCIMove,
  board: Element,
  show: boolean = true,
  isGhost: boolean = false
): void {
  // Clear existing highlights
  clearHighlights(board);

  if (!show) {
    resetPieceOpacity(board);
    return;
  }

  // Parse move
  const startFile = fileToCoord(move[0]);
  const startRank = move[1];
  const endFile = fileToCoord(move[2]);
  const endRank = move[3];

  const startSquare = `${startFile}${startRank}`;
  const endSquare = `${endFile}${endRank}`;

  const isLichess = board.tagName.toLowerCase() === 'cg-board';
  const flipped = isLichess && Boolean(board.closest('.orientation-black'));

  if (!isGhost) {
    // Normal Mode: Pulse animation & vibrant borders
    addKeyframesAnimation(
      'pulse',
      `
      0% { box-shadow: 0 0 20px rgba(231, 76, 60, 0.8); }
      50% { box-shadow: 0 0 30px rgba(231, 76, 60, 0.6); }
      100% { box-shadow: 0 0 20px rgba(231, 76, 60, 0.8); }
    `
    );

    // Chess.com exposes logical square classes; Lichess positions pieces with transforms.
    if (!isLichess) {
      dimPieces(board, [startSquare, endSquare]);
    }

    [startSquare, endSquare].forEach((squareCoord) => {
      const file = Number(squareCoord[0]) - 1;
      const rank = Number(squareCoord[1]);
      const displayFile = flipped ? 7 - file : file;
      const displayRank = flipped ? rank - 1 : 8 - rank;
      const highlight = createElement(
        'div',
        {
          border: '4px solid #e74c3c',
          boxSizing: 'border-box',
          pointerEvents: 'none',
          borderRadius: '4px',
          boxShadow: '0 0 20px rgba(231, 76, 60, 0.8)',
          background: 'transparent',
          position: 'absolute',
          zIndex: '1000',
          animation: 'pulse 2s infinite',
          ...(isLichess ? {
            width: '12.5%',
            height: '12.5%',
            left: `${displayFile * 12.5}%`,
            top: `${displayRank * 12.5}%`,
          } : {}),
        },
        {
          class: `highlight ${HIGHLIGHT_CLASS} square-${squareCoord}`,
        }
      );

      board.appendChild(highlight);
    });
  } else {
    // Ghost Mode: Stealth minimalist dots, zero piece dimming
    resetPieceOpacity(board);

    addKeyframesAnimation(
      'ca-ghost-pulse',
      `
      0% {
        transform: translate(-50%, -50%) scale(1);
        box-shadow: 0 0 8px rgba(0, 230, 118, 0.8), 0 2px 4px rgba(0, 0, 0, 0.7);
      }
      50% {
        transform: translate(-50%, -50%) scale(1.3);
        box-shadow: 0 0 18px rgba(0, 230, 118, 1), 0 2px 6px rgba(0, 0, 0, 0.8);
      }
      100% {
        transform: translate(-50%, -50%) scale(1);
        box-shadow: 0 0 8px rgba(0, 230, 118, 0.8), 0 2px 4px rgba(0, 0, 0, 0.7);
      }
    `
    );

    [
      {
        squareCoord: startSquare,
        color: '#f39c12',
        shadowColor: 'rgba(243, 156, 18, 0.9)',
        size: 14,
        isTarget: false,
      },
      {
        squareCoord: endSquare,
        color: '#00e676',
        shadowColor: 'rgba(0, 230, 118, 1)',
        size: 16,
        isTarget: true,
      },
    ].forEach(({ squareCoord, color, shadowColor, size, isTarget }) => {
      const file = Number(squareCoord[0]) - 1;
      const rank = Number(squareCoord[1]);
      const displayFile = flipped ? 7 - file : file;
      const displayRank = flipped ? rank - 1 : 8 - rank;

      const squareContainer = createElement(
        'div',
        {
          pointerEvents: 'none',
          position: 'absolute',
          zIndex: '1500',
          background: 'transparent',
          border: 'none',
          boxShadow: 'none',
          boxSizing: 'border-box',
          ...(isLichess ? {
            width: '12.5%',
            height: '12.5%',
            left: `${displayFile * 12.5}%`,
            top: `${displayRank * 12.5}%`,
          } : {}),
        },
        {
          class: `highlight ${HIGHLIGHT_CLASS} ca-ghost-square square-${squareCoord}`,
        }
      );

      const dot = createElement(
        'div',
        {
          width: `${size}px`,
          height: `${size}px`,
          borderRadius: '50%',
          backgroundColor: color,
          border: '2.5px solid #ffffff',
          boxShadow: `0 0 10px ${shadowColor}, 0 2px 4px rgba(0, 0, 0, 0.7)`,
          pointerEvents: 'none',
          position: 'absolute',
          top: '50%',
          left: '50%',
          transform: 'translate(-50%, -50%)',
          animation: isTarget ? 'ca-ghost-pulse 1.5s infinite ease-in-out' : 'none',
        },
        {
          class: `ca-ghost-dot ${isTarget ? 'ca-ghost-target' : 'ca-ghost-source'}`,
        }
      );

      squareContainer.appendChild(dot);
      board.appendChild(squareContainer);
    });
  }
}

/**
 * Create a visual click indicator for debugging
 */
export function showClickIndicator(x: number, y: number, color: string): void {
  const indicator = createElement('div', {
    position: 'fixed',
    width: '15px',
    height: '15px',
    background: color,
    borderRadius: '50%',
    opacity: '0.6',
    pointerEvents: 'none',
    zIndex: '9999',
    transform: 'translate(-50%, -50%)',
    transition: 'opacity 0.5s',
    boxShadow: `0 0 8px ${color}`,
    left: `${x}px`,
    top: `${y}px`,
  });

  document.body.appendChild(indicator);

  setTimeout(() => {
    indicator.style.opacity = '0';
    setTimeout(() => indicator.remove(), 500);
  }, 800);
}
