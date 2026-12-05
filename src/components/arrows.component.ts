/**
 * Arrows Component - Renders dynamic, responsive SVG arrows on the chess board.
 * Uses a viewBox="0 0 100 100" coordinate system where each square is exactly 12.5 x 12.5,
 * guaranteeing zero-overhead, responsive auto-scaling across all board sizes.
 */

import type { AssistantMode, UCIMove } from '@/types';
import { fileToCoord } from '@/utils/chess.utils';

export const ARROWS_OVERLAY_CLASS = 'ca-arrows-overlay';

export interface Point {
  x: number;
  y: number;
}

export interface ArrowGeometry {
  shaftPath: string;
  headPoints: string;
}

export interface ArrowColors {
  fill: string;
  shadow: string;
}

/**
 * Get the center coordinates of a chessboard square in 0-100 percentage space.
 */
export function getSquareCenter(
  file: string,
  rank: string,
  isFlipped: boolean
): Point {
  const f = fileToCoord(file) - 1; // 0..7 (a=0, h=7)
  const r = Number.parseInt(rank, 10) - 1; // 0..7 (1=0, 8=7)

  const displayFile = isFlipped ? 7 - f : f;
  const displayRank = isFlipped ? r : 7 - r;

  return {
    x: (displayFile + 0.5) * 12.5,
    y: (displayRank + 0.5) * 12.5,
  };
}

/**
 * Determine arrow color and glow based on assistant mode and tactical brilliance.
 */
export function getArrowColors(mode: AssistantMode, isBrilliant: boolean = false): ArrowColors {
  if (isBrilliant) {
    return {
      fill: '#00e5ff', // Brilliant Cyan (Chess.com Iconic !!)
      shadow: 'rgba(0, 229, 255, 0.95)',
    };
  }

  switch (mode) {
    case 'attack':
      return {
        fill: '#ff6d00', // Orange for offensive pressure
        shadow: 'rgba(255, 109, 0, 0.7)',
      };
    case 'brilliant':
      return {
        fill: '#00bcd4', // Clean diamond cyan for Brilliant Mode
        shadow: 'rgba(0, 188, 212, 0.7)',
      };
    case 'defensive':
      return {
        fill: '#06b6d4', // Cyan for king safety and piece protection
        shadow: 'rgba(6, 182, 212, 0.7)',
      };
    case 'elo':
    case 'normal':
    default:
      return {
        fill: '#22c55e', // Emerald green for Best Move
        shadow: 'rgba(34, 197, 94, 0.7)',
      };
  }
}

/**
 * Calculate geometric paths for straight and Knight (L-shaped) moves.
 */
export function calculateArrowGeometry(
  from: Point,
  to: Point,
  isKnight: boolean
): ArrowGeometry {
  const headLength = 4.2;
  const headHalfWidth = 3.2;
  const startOffset = 2.4;
  const targetOffset = 1.2;

  if (isKnight) {
    // Knight L-shaped trajectory
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const isVerticalLong = Math.abs(dy) > Math.abs(dx);

    // Primary bend coordinate: travel along the long leg first, then turn
    const bend: Point = isVerticalLong
      ? { x: from.x, y: to.y }
      : { x: to.x, y: from.y };

    // Final segment direction from bend to target
    const legDx = to.x - bend.x;
    const legDy = to.y - bend.y;
    const legDist = Math.hypot(legDx, legDy) || 1;
    const uX = legDx / legDist;
    const uY = legDy / legDist;
    const nX = -uY;
    const nY = uX;

    // Start offset along initial leg
    const startDx = bend.x - from.x;
    const startDy = bend.y - from.y;
    const startDist = Math.hypot(startDx, startDy) || 1;
    const suX = startDx / startDist;
    const suY = startDy / startDist;
    const startPt: Point = {
      x: from.x + suX * startOffset,
      y: from.y + suY * startOffset,
    };

    // Head base position along the final leg
    const tip: Point = {
      x: to.x - uX * targetOffset,
      y: to.y - uY * targetOffset,
    };
    const headBase: Point = {
      x: tip.x - uX * headLength,
      y: tip.y - uY * headLength,
    };

    const leftBarb: Point = {
      x: headBase.x + nX * headHalfWidth,
      y: headBase.y + nY * headHalfWidth,
    };
    const rightBarb: Point = {
      x: headBase.x - nX * headHalfWidth,
      y: headBase.y - nY * headHalfWidth,
    };
    const indent: Point = {
      x: headBase.x + uX * 0.8,
      y: headBase.y + uY * 0.8,
    };

    return {
      shaftPath: `M ${startPt.x.toFixed(2)} ${startPt.y.toFixed(2)} L ${bend.x.toFixed(2)} ${bend.y.toFixed(2)} L ${headBase.x.toFixed(2)} ${headBase.y.toFixed(2)}`,
      headPoints: `${tip.x.toFixed(2)},${tip.y.toFixed(2)} ${leftBarb.x.toFixed(2)},${leftBarb.y.toFixed(2)} ${indent.x.toFixed(2)},${indent.y.toFixed(2)} ${rightBarb.x.toFixed(2)},${rightBarb.y.toFixed(2)}`,
    };
  }

  // Straight line trajectory
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const dist = Math.hypot(dx, dy);

  if (dist < 1) {
    return { shaftPath: '', headPoints: '' };
  }

  const uX = dx / dist;
  const uY = dy / dist;
  const nX = -uY;
  const nY = uX;

  const startPt: Point = {
    x: from.x + uX * startOffset,
    y: from.y + uY * startOffset,
  };
  const tip: Point = {
    x: to.x - uX * targetOffset,
    y: to.y - uY * targetOffset,
  };
  const headBase: Point = {
    x: tip.x - uX * headLength,
    y: tip.y - uY * headLength,
  };

  const leftBarb: Point = {
    x: headBase.x + nX * headHalfWidth,
    y: headBase.y + nY * headHalfWidth,
  };
  const rightBarb: Point = {
    x: headBase.x - nX * headHalfWidth,
    y: headBase.y - nY * headHalfWidth,
  };
  const indent: Point = {
    x: headBase.x + uX * 0.8,
    y: headBase.y + uY * 0.8,
  };

  return {
    shaftPath: `M ${startPt.x.toFixed(2)} ${startPt.y.toFixed(2)} L ${headBase.x.toFixed(2)} ${headBase.y.toFixed(2)}`,
    headPoints: `${tip.x.toFixed(2)},${tip.y.toFixed(2)} ${leftBarb.x.toFixed(2)},${leftBarb.y.toFixed(2)} ${indent.x.toFixed(2)},${indent.y.toFixed(2)} ${rightBarb.x.toFixed(2)},${rightBarb.y.toFixed(2)}`,
  };
}

/**
 * Remove all active arrow overlays from the board.
 */
export function clearArrows(board: Element): void {
  board.querySelectorAll(`.${ARROWS_OVERLAY_CLASS}`).forEach((el) => el.remove());
}

/**
 * Render a dynamic SVG arrow from source to destination square on the chessboard.
 */
export function renderMoveArrow(
  move: UCIMove,
  board: Element,
  isFlipped: boolean,
  mode: AssistantMode = 'normal',
  options: { isGhost?: boolean; enabled?: boolean; isBrilliant?: boolean } = {}
): void {
  clearArrows(board);

  // If explicitly disabled or ghost mode is active (stealth suppression), do not render
  if (options.enabled === false || options.isGhost) {
    return;
  }

  if (!move || move.length < 4) return;

  const fromFile = move[0];
  const fromRank = move[1];
  const toFile = move[2];
  const toRank = move[3];

  const fromPt = getSquareCenter(fromFile, fromRank, isFlipped);
  const toPt = getSquareCenter(toFile, toRank, isFlipped);

  // Check if it's a Knight move (2 rank + 1 file, or 2 file + 1 rank)
  const dFile = Math.abs(fileToCoord(toFile) - fileToCoord(fromFile));
  const dRank = Math.abs(Number.parseInt(toRank, 10) - Number.parseInt(fromRank, 10));
  const isKnight = (dFile === 1 && dRank === 2) || (dFile === 2 && dRank === 1);

  const { shaftPath, headPoints } = calculateArrowGeometry(fromPt, toPt, isKnight);
  if (!shaftPath || !headPoints) return;

  const colors = getArrowColors(mode, options.isBrilliant);

  const svgNS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(svgNS, 'svg');
  svg.setAttribute('class', ARROWS_OVERLAY_CLASS);
  svg.setAttribute('viewBox', '0 0 100 100');
  svg.style.position = 'absolute';
  svg.style.top = '0';
  svg.style.left = '0';
  svg.style.width = '100%';
  svg.style.height = '100%';
  svg.style.pointerEvents = 'none';
  svg.style.zIndex = '1200';
  svg.style.filter = `drop-shadow(0 2px 4px rgba(0, 0, 0, 0.45)) drop-shadow(0 0 8px ${colors.shadow})`;
  svg.style.opacity = '0.88';
  svg.style.transition = 'opacity 0.2s ease-in-out';

  // Group containing the shaft and head
  const g = document.createElementNS(svgNS, 'g');
  g.setAttribute('fill', colors.fill);
  g.setAttribute('stroke', colors.fill);

  // Shaft path
  const path = document.createElementNS(svgNS, 'path');
  path.setAttribute('d', shaftPath);
  path.setAttribute('fill', 'none');
  path.setAttribute('stroke-width', '2.6');
  path.setAttribute('stroke-linecap', 'round');
  path.setAttribute('stroke-linejoin', 'round');
  g.appendChild(path);

  // Arrowhead polygon
  const head = document.createElementNS(svgNS, 'polygon');
  head.setAttribute('points', headPoints);
  head.setAttribute('stroke-width', '0.5');
  g.appendChild(head);

  svg.appendChild(g);
  board.appendChild(svg);
}
