/**
 * AutoPlay Manager - Handles automatic move execution
 */

import { showClickIndicator } from '@/components/highlights.component';
import { boardService } from '@/services';
import type { PlayerColor, UCIMove } from '@/types';
import { dispatchClickSequence, dispatchMoveEvents, generateBezierPath } from '@/utils/dom.utils';

const FILE_MAP: Record<string, number> = {
  a: 0,
  b: 1,
  c: 2,
  d: 3,
  e: 4,
  f: 5,
  g: 6,
  h: 7,
};

const RANK_MAP: Record<number, number> = {
  1: 7,
  2: 6,
  3: 5,
  4: 4,
  5: 3,
  6: 2,
  7: 1,
  8: 0,
};

type PromotionPiece = 'q' | 'r' | 'b' | 'n';

const PROMOTION_OFFSETS: Record<PromotionPiece, number> = {
  q: 0,
  n: 1,
  r: 2,
  b: 3,
};

const LICHESS_PROMOTION_ROLES: Record<PromotionPiece, string> = {
  q: 'queen',
  n: 'knight',
  r: 'rook',
  b: 'bishop',
};

/**
 * AutoPlay Manager - Executes moves on the board
 */
export class AutoPlayManager {
  private isActive = false;
  private pendingClickTimer: ReturnType<typeof setTimeout> | null = null;
  private executionGeneration = 0;
  private ghostMode = false;
  private moveCompletion: ((success: boolean) => void) | null = null;

  /**
   * Set player color (retained for API compatibility; flip detection uses boardService)
   */
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  public setPlayerColor(_color: PlayerColor): void {
    // No-op: board flip is now detected via boardService.isFlipped()
  }

  /**
   * Set ghost mode (suppresses flashy indicators and enables stealth movements)
   */
  public setGhostMode(active: boolean): void {
    this.ghostMode = active;
  }

  public isGhostMode(): boolean {
    return this.ghostMode;
  }

  /**
   * Check if auto-play is active
   */
  public isAutoPlayActive(): boolean {
    return this.isActive;
  }

  /**
   * Enable/disable auto-play
   */
  public setActive(active: boolean): void {
    this.isActive = active;
    if (!active) this.cancelPendingMove();
  }

  /** Cancel the destination click of an in-flight two-click move. */
  public cancelPendingMove(): void {
    this.executionGeneration++;
    if (this.pendingClickTimer !== null) {
      clearTimeout(this.pendingClickTimer);
      this.pendingClickTimer = null;
    }
    const completion = this.moveCompletion;
    this.moveCompletion = null;
    completion?.(false);
  }

  /**
   * Execute a move on the board
   */
  public executeMove(move: UCIMove, onComplete?: (success: boolean) => void): boolean {
    if (!this.isActive) return false;
    this.cancelPendingMove();
    if (!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(move) || move.slice(0, 2) === move.slice(2, 4)) return false;
    this.moveCompletion = onComplete ?? null;
    const board = boardService.getBoard();
    if (!board) {
      this.moveCompletion = null;
      console.error('[AutoPlay] Board not found');
      return false;
    }

    const isLichess = boardService.getPlatform() === 'lichess';

    const started = isLichess
      ? this.executeLichessMove(move, board)
      : this.executeChessComMove(move, board);
    if (!started) this.moveCompletion = null;
    return started;
  }

  /**
   * Lichess move execution via CDP trusted events.
   * Chessground checks `e.isTrusted` and silently rejects all synthetic DOM
   * events. We must go through the background service worker → chrome.debugger
   * → Input.dispatchMouseEvent to create real browser-level trusted events.
   */
  private executeLichessMove(move: UCIMove, board: Element): boolean {
    const executionGeneration = this.executionGeneration;

    try {
      const from = move.substring(0, 2);
      const to = move.substring(2, 4);
      const promotion = move.length === 5 ? (move[4].toLowerCase() as PromotionPiece) : null;

      const fromFile = FILE_MAP[from[0]];
      const fromRank = parseInt(from[1]);
      const toFile = FILE_MAP[to[0]];
      const toRank = parseInt(to[1]);

      const fromElement = boardService.findPieceAt(fromFile + 1, fromRank);
      if (!fromElement) {
        console.error('[AutoPlay] Could not find source piece on Lichess');
        return false;
      }

      const boardRect = board.getBoundingClientRect();
      const squareWidth = boardRect.width / 8;
      const squareHeight = boardRect.height / 8;

      // Calculate source coordinates with jitter
      const fromRect = fromElement.getBoundingClientRect();
      const fromJitterX = (Math.random() - 0.5) * fromRect.width * 0.24;
      const fromJitterY = (Math.random() - 0.5) * fromRect.height * 0.24;
      const fromX = fromRect.left + fromRect.width / 2 + fromJitterX;
      const fromY = fromRect.top + fromRect.height / 2 + fromJitterY;

      // Calculate destination coordinates with jitter
      const rawTarget = this.calculateTargetCoords(boardRect, squareWidth, squareHeight, toFile, toRank);
      const toJitterX = (Math.random() - 0.5) * squareWidth * 0.24;
      const toJitterY = (Math.random() - 0.5) * squareHeight * 0.24;
      const toX = rawTarget.x + toJitterX;
      const toY = rawTarget.y + toJitterY;

      if (!this.ghostMode) {
        showClickIndicator(fromX, fromY, '#e74c3c');
      }

      const isCurrent = (): boolean => this.isActive &&
        executionGeneration === this.executionGeneration && board.isConnected &&
        boardService.getBoard() === board;
      void (async (): Promise<boolean> => {
        if (!isCurrent() || !await this.sendCdpClick(fromX, fromY)) return false;
        // Keep commands ordered; parallel mouse movements can overtake a click.
        if (typeof generateBezierPath === 'function') {
          for (const pt of generateBezierPath(fromX, fromY, toX, toY, 5)) {
            if (!isCurrent() || !await this.sendCdpMove(pt.x, pt.y)) return false;
          }
        }
        if (!isCurrent()) return false;
        const currentRect = board.getBoundingClientRect();
        if (currentRect.left !== boardRect.left || currentRect.top !== boardRect.top ||
            currentRect.width !== boardRect.width || currentRect.height !== boardRect.height) return false;
        if (!this.ghostMode) showClickIndicator(toX, toY, '#2ecc71');
        const destSent = await this.sendCdpClick(toX, toY);
        if (!destSent || promotion === null) return destSent;
        if (!isCurrent()) return false;
        const promoRole = LICHESS_PROMOTION_ROLES[promotion];
        const promoEl =
          typeof document !== 'undefined' && typeof document.querySelector === 'function'
            ? document.querySelector(`#promotion-choice piece.${promoRole}, #promotion-choice .${promoRole}`)
            : null;
        const promoTarget =
          this.getElementCenter(promoEl) ??
          this.calculateTargetCoords(boardRect, squareWidth, squareHeight, toFile, this.getPromotionRank(toRank, promotion));
        if (!this.ghostMode) showClickIndicator(promoTarget.x, promoTarget.y, '#f1c40f');
        return this.sendCdpClick(promoTarget.x, promoTarget.y);
      })().then((success) => this.finishExecution(success, executionGeneration))
        .catch((error: unknown) => {
          console.error('[AutoPlay] Lichess click failed:', error);
          this.finishExecution(false, executionGeneration);
        });

      return true;
    } catch (error) {
      console.error('[AutoPlay] Error executing Lichess move:', error);
      return false;
    }
  }

  /**
   * Chess.com move execution via synthetic DOM events (isTrusted not checked).
   */
  private executeChessComMove(move: UCIMove, board: Element): boolean {
    const executionGeneration = this.executionGeneration;
    const queryRoot = boardService.getQueryRoot();
    if (!queryRoot) {
      console.error('[AutoPlay] Query root not found');
      return false;
    }

    try {
      const from = move.substring(0, 2);
      const to = move.substring(2, 4);
      const promotion = move.length === 5 ? (move[4].toLowerCase() as PromotionPiece) : null;

      const fromFile = FILE_MAP[from[0]];
      const fromRank = parseInt(from[1]);
      const toFile = FILE_MAP[to[0]];
      const toRank = parseInt(to[1]);

      const fromElement = boardService.findPieceAt(fromFile + 1, fromRank);
      const svgTarget = queryRoot.querySelector('svg.coordinates');

      if (!fromElement || !svgTarget) {
        console.error('[AutoPlay] Could not find elements');
        return false;
      }

      const boardRect = board.getBoundingClientRect();
      const squareWidth = boardRect.width / 8;
      const squareHeight = boardRect.height / 8;

      const fromRect = fromElement.getBoundingClientRect();
      const fromJitterX = (Math.random() - 0.5) * fromRect.width * 0.24;
      const fromJitterY = (Math.random() - 0.5) * fromRect.height * 0.24;
      const fromX = fromRect.left + fromRect.width / 2 + fromJitterX;
      const fromY = fromRect.top + fromRect.height / 2 + fromJitterY;

      const rawTarget = this.calculateTargetCoords(boardRect, squareWidth, squareHeight, toFile, toRank);
      const toJitterX = (Math.random() - 0.5) * squareWidth * 0.24;
      const toJitterY = (Math.random() - 0.5) * squareHeight * 0.24;
      const toX = rawTarget.x + toJitterX;
      const toY = rawTarget.y + toJitterY;

      if (!this.ghostMode) {
        showClickIndicator(fromX, fromY, '#e74c3c');
      }
      dispatchClickSequence(fromElement, fromX, fromY);

      this.pendingClickTimer = setTimeout(() => {
        this.pendingClickTimer = null;
        if (
          !this.isActive ||
          executionGeneration !== this.executionGeneration ||
          !board.isConnected ||
          !svgTarget.isConnected ||
          boardService.getBoard() !== board
        ) {
          this.finishExecution(false, executionGeneration);
          return;
        }

        try {
          const currentRect = board.getBoundingClientRect();
          if (currentRect.left !== boardRect.left || currentRect.top !== boardRect.top ||
              currentRect.width !== boardRect.width || currentRect.height !== boardRect.height) {
            this.finishExecution(false, executionGeneration);
            return;
          }
          if (typeof generateBezierPath === 'function' && typeof dispatchMoveEvents === 'function') {
            const path = generateBezierPath(fromX, fromY, toX, toY, 5);
            for (const pt of path) {
              dispatchMoveEvents(svgTarget, pt.x, pt.y);
            }
          }

          if (!this.ghostMode) {
            showClickIndicator(toX, toY, '#2ecc71');
          }
          dispatchClickSequence(svgTarget, toX, toY);

          if (promotion !== null) {
            const promoColor = toRank === 8 ? 'w' : 'b';
            const promoSelector = `.promotion-piece.${promoColor}${promotion}, [data-piece="${promoColor}${promotion}"]`;
            const promoEl =
              (typeof queryRoot.querySelector === 'function' ? queryRoot.querySelector(promoSelector) : null) ??
              (typeof document !== 'undefined' && typeof document.querySelector === 'function'
                ? document.querySelector(promoSelector)
                : null);
            const promoTarget =
              this.getElementCenter(promoEl) ??
              this.calculateTargetCoords(boardRect, squareWidth, squareHeight, toFile, this.getPromotionRank(toRank, promotion));
            if (!this.ghostMode) {
              showClickIndicator(promoTarget.x, promoTarget.y, '#f1c40f');
            }
            dispatchClickSequence(promoEl ?? svgTarget, promoTarget.x, promoTarget.y);
          }

          this.finishExecution(true, executionGeneration);
        } catch (error) {
          console.error('[AutoPlay] Destination click failed:', error);
          this.finishExecution(false, executionGeneration);
        }
      }, 150);

      return true;
    } catch (error) {
      console.error('[AutoPlay] Error executing move:', error);
      return false;
    }
  }

  /**
   * Send a trusted click via CDP through the background service worker.
   * Returns true if the click was successfully dispatched.
   */
  private sendCdpClick(x: number, y: number): Promise<boolean> {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(
          { target: 'background', type: 'cdp-click', x: Math.round(x), y: Math.round(y) },
          (response: unknown) => {
            if (chrome.runtime.lastError) {
              console.error('[AutoPlay] CDP click error:', chrome.runtime.lastError.message);
              resolve(false);
              return;
            }
            resolve(this.isSuccessfulResponse(response));
          }
        );
      } catch {
        resolve(false);
      }
    });
  }

  /**
   * Send a trusted mouse-move via CDP for natural cursor trajectory.
   */
  private sendCdpMove(x: number, y: number): Promise<boolean> {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(
          { target: 'background', type: 'cdp-move', x: Math.round(x), y: Math.round(y) },
          (response: unknown) => {
            if (chrome.runtime.lastError) {
              resolve(false);
              return;
            }
            resolve(this.isSuccessfulResponse(response));
          }
        );
      } catch {
        resolve(false);
      }
    });
  }

  /**
   * Check if game has ended
   */
  public isGameOver(): boolean {
    const gameEndMarkers = document.querySelectorAll('.notation-result-component');
    const resultText = document.querySelector('.vertical-result-component');

    const lichessResult = document.querySelector('.result-wrap, .game__meta .result');
    return (
      gameEndMarkers.length > 0 || (resultText?.textContent?.includes('Game') ?? false)
      || lichessResult !== null
    );
  }

  private finishExecution(success: boolean, generation: number): void {
    if (generation !== this.executionGeneration) return;
    const completion = this.moveCompletion;
    this.moveCompletion = null;
    completion?.(success);
  }

  private isSuccessfulResponse(response: unknown): boolean {
    return typeof response === 'object' && response !== null &&
      'ok' in response && response.ok === true;
  }

  private getPromotionRank(toRank: number, promotion: PromotionPiece): number {
    const offset = PROMOTION_OFFSETS[promotion] ?? 0;
    return toRank === 8 ? 8 - offset : 1 + offset;
  }

  private getElementCenter(el: Element | null): { x: number; y: number } | null {
    if (!el || typeof el.getBoundingClientRect !== 'function') return null;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    return {
      x: rect.left + rect.width / 2,
      y: rect.top + rect.height / 2,
    };
  }

  /**
   * Calculate target coordinates based on player color
   */
  private calculateTargetCoords(
    boardRect: DOMRect,
    squareWidth: number,
    squareHeight: number,
    toFile: number,
    toRank: number
  ): { x: number; y: number } {
    const isFlipped = boardService.isFlipped();
    if (!isFlipped) {
      return {
        x: boardRect.left + toFile * squareWidth + squareWidth / 2,
        y: boardRect.top + RANK_MAP[toRank] * squareHeight + squareHeight / 2,
      };
    } else {
      return {
        x: boardRect.left + (7 - toFile) * squareWidth + squareWidth / 2,
        y: boardRect.top + (7 - RANK_MAP[toRank]) * squareHeight + squareHeight / 2,
      };
    }
  }
}
