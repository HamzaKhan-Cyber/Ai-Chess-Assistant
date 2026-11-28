/**
 * Board Service - detects a stable board snapshot and converts it to FEN.
 */

import type { FENString, PlayerColor } from '@/types';

type ChessBoardElement = HTMLElement & {
  shadowRoot?: ShadowRoot;
};

export type ChessPlatform = 'chess.com' | 'lichess';

export interface BoardChange {
  previous: FENString;
  placement: FENString;
  movedColor: PlayerColor | null;
  turn?: PlayerColor | null;
}

const REQUIRED_STABLE_READS = 2;
const MIN_STABLE_TIME_MS = 30;
const STARTING_PLACEMENT = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR';

export class BoardService {
  private boardElement: ChessBoardElement | null = null;
  private lastBoardState: FENString = '';
  private lastMovedColor: PlayerColor | null = null;
  private pendingBoardState: FENString = '';
  private pendingBoardReads = 0;
  private pendingBoardSince = 0;
  private platform: ChessPlatform = 'chess.com';
  private trackedTurn: PlayerColor | null = null;
  private statePlacement = '';
  private castlingRights = '';
  private enPassant = '-';
  private halfmoveClock = 0;
  private fullmoveNumber = 1;

  /** Find the largest connected supported board on the page. */
  public findBoard(): boolean {
    const candidates = [
      ...document.querySelectorAll<ChessBoardElement>('wc-chess-board'),
      ...document.querySelectorAll<ChessBoardElement>('cg-board'),
    ].filter((candidate) => candidate.isConnected);

    candidates.sort((left, right) => {
      const leftRect = left.getBoundingClientRect();
      const rightRect = right.getBoundingClientRect();
      return (rightRect.width * rightRect.height) - (leftRect.width * leftRect.height);
    });

    const nextBoard = candidates[0] ?? null;
    if (nextBoard !== this.boardElement) {
      this.boardElement = nextBoard;
      this.lastBoardState = '';
      this.lastMovedColor = null;
      this.resetPositionState('');
      this.pendingBoardState = '';
      this.pendingBoardReads = 0;
      this.pendingBoardSince = 0;
    }

    if (this.boardElement !== null) {
      this.platform = this.boardElement.matches('cg-board') ? 'lichess' : 'chess.com';
    }
    return this.boardElement !== null;
  }

  public getPlatform(): ChessPlatform {
    return this.platform;
  }

  public isFlipped(): boolean {
    const board = this.getBoard();
    if (!board) return false;
    if (this.platform === 'lichess') {
      return Boolean(board.closest('.orientation-black'));
    }
    return board.classList.contains('flipped') || Boolean(board.closest('.flipped'));
  }

  public getBoard(): ChessBoardElement | null {
    if (this.boardElement === null || !this.boardElement.isConnected) this.findBoard();
    return this.boardElement;
  }

  public getQueryRoot(): Element | ShadowRoot | null {
    const board = this.getBoard();
    return board ? board.shadowRoot ?? board : null;
  }

  /** Return only complete, structurally valid board placements. */
  public generateFEN(): FENString {
    const board = this.getBoard();
    if (!board) return '';

    const placement = this.platform === 'lichess'
      ? this.generateLichessFEN(board)
      : this.generateChessComFEN(board);
    return this.isValidPlacement(placement) ? placement : '';
  }

  public generateFullFEN(turnMarker: PlayerColor, placement = this.generateFEN()): FENString {
    if (!placement) return '';
    if (this.statePlacement !== placement) this.resetPositionState(placement);
    return `${placement} ${turnMarker} ${this.castlingRights || '-'} ${this.enPassant} ${this.halfmoveClock} ${this.fullmoveNumber}`;
  }

  /** Prefer a confirmed mover; use the active site's clock when attaching mid-game. */
  public getSideToMove(): PlayerColor | null {
    if (this.trackedTurn !== null) return this.trackedTurn;
    if (typeof document === 'undefined') return null;
    const active = document.querySelector(
      this.platform === 'lichess'
        ? '.rclock.running, .rclock-turn:has(.rclock-turn__text)'
        : '.clock-component.clock-player-turn, .clock-player-turn'
    );
    if (active === null) return null;
    if (active.classList.contains('rclock-white')) return 'w';
    if (active.classList.contains('rclock-black')) return 'b';

    const isBottom = active.closest('.rclock-bottom, .clock_bottom, .clock-bottom, .player-bottom, .board-layout-player.bottom, [data-cy="clock-bottom"]');
    const isTop = active.closest('.rclock-top, .clock_top, .clock-top, .player-top, .board-layout-player.top, [data-cy="clock-top"]');
    if (isBottom !== null) return this.isFlipped() ? 'b' : 'w';
    if (isTop !== null) return this.isFlipped() ? 'w' : 'b';
    const boardRect = this.getBoardRect();
    const clockRect = active.getBoundingClientRect();
    if (boardRect === null || boardRect.height <= 0 || clockRect.height <= 0) return null;
    const bottom = clockRect.top + clockRect.height / 2 > boardRect.top + boardRect.height / 2;
    return bottom !== this.isFlipped() ? 'w' : 'b';
  }

  /**
   * Atomically returns a confirmed change. The same new snapshot must be read
   * twice, preventing animation frames from poisoning the tracking baseline.
   */
  public readStableChange(): BoardChange | null {
    const currentState = this.generateFEN();
    if (!currentState) {
      this.clearPendingState();
      return null;
    }

    if (!this.lastBoardState) {
      this.lastBoardState = currentState;
      this.resetPositionState(currentState);
      this.lastMovedColor = null;
      this.clearPendingState();
      return null;
    }

    if (currentState === this.lastBoardState) {
      this.clearPendingState();
      return null;
    }

    if (currentState !== this.pendingBoardState) {
      this.pendingBoardState = currentState;
      this.pendingBoardReads = 1;
      this.pendingBoardSince = Date.now();
      return null;
    }

    this.pendingBoardReads++;
    if (
      this.pendingBoardReads < REQUIRED_STABLE_READS ||
      Date.now() - this.pendingBoardSince < MIN_STABLE_TIME_MS
    ) {
      return null;
    }

    const previous = this.lastBoardState;
    const movedColor = this.detectMovedColor(previous, currentState);
    this.trackPositionState(previous, currentState, movedColor);
    this.lastBoardState = currentState;
    this.lastMovedColor = movedColor;
    this.clearPendingState();
    return { previous, placement: currentState, movedColor, turn: this.getSideToMove() };
  }

  /** Backwards-compatible wrapper for any external caller. */
  public hasBoardChanged(): boolean {
    return this.readStableChange() !== null;
  }

  public getLastBoardState(): FENString {
    return this.lastBoardState;
  }

  public getLastMovedColor(): PlayerColor | null {
    return this.lastMovedColor;
  }

  /** Rebase tracking and return the accepted baseline. */
  public updateLastBoardState(): FENString {
    const current = this.generateFEN();
    if (current) {
      if (current !== this.statePlacement) this.resetPositionState(current);
      this.lastBoardState = current;
    }
    this.lastMovedColor = null;
    this.clearPendingState();
    return current;
  }

  public getBoardRect(): DOMRect | null {
    return this.getBoard()?.getBoundingClientRect() ?? null;
  }

  public findPieceAt(file: number, rank: number): Element | null {
    const queryRoot = this.getQueryRoot();
    if (!queryRoot) return null;

    if (this.platform === 'chess.com') {
      return queryRoot.querySelector(`.piece.square-${file}${rank}`);
    }
    return this.findLichessPieceAt(file, rank);
  }

  public findSVGOverlay(): Element | null {
    return this.getQueryRoot()?.querySelector('svg.coordinates') ?? null;
  }

  public addBoardBorder(): void {
    const board = this.getBoard();
    const boardContainer = this.platform === 'lichess'
      ? board?.closest('cg-wrap')
      : board?.closest('.board-layout-chessboard');
    if (boardContainer instanceof HTMLElement) {
      boardContainer.style.outline = '2px solid #2c3e50';
      boardContainer.style.borderRadius = '4px';
    }
  }

  public removeBoardBorder(): void {
    const board = this.getBoard();
    const boardContainer = this.platform === 'lichess'
      ? board?.closest('cg-wrap')
      : board?.closest('.board-layout-chessboard');
    if (boardContainer instanceof HTMLElement) {
      boardContainer.style.outline = '';
      boardContainer.style.borderRadius = '';
    }
  }

  public isValidPlacement(placement: string): boolean {
    const ranks = placement.split('/');
    if (ranks.length !== 8) return false;

    let whiteKings = 0;
    let blackKings = 0;
    let pieces = 0;

    for (const rank of ranks) {
      let squares = 0;
      for (const token of rank) {
        if (/^[1-8]$/.test(token)) {
          squares += Number(token);
        } else if (/^[prnbqkPRNBQK]$/.test(token)) {
          squares++;
          pieces++;
          if (token === 'K') whiteKings++;
          if (token === 'k') blackKings++;
        } else {
          return false;
        }
      }
      if (squares !== 8) return false;
    }

    return pieces >= 2 && pieces <= 32 && whiteKings === 1 && blackKings === 1;
  }

  private generateChessComFEN(board: ChessBoardElement): FENString {
    const squares = new Map<string, string>();
    const pieces = board.querySelectorAll('.piece');

    for (const piece of pieces) {
      const squareClass = [...piece.classList].find((name) => /^square-[1-8][1-8]$/.test(name));
      if (squareClass === undefined) return '';

      const square = squareClass.slice('square-'.length);
      const symbol = this.getPieceSymbol(piece);
      if (symbol === null || squares.has(square)) return '';
      squares.set(square, symbol);
    }

    return this.squareMapToFEN(squares);
  }

  private getPieceSymbol(element: Element): string | null {
    for (const cssClass of element.classList) {
      if (cssClass.length === 2 && /^[wb][prnbqk]$/.test(cssClass)) {
        const color = cssClass[0];
        const piece = cssClass[1];
        return color === 'w' ? piece.toUpperCase() : piece.toLowerCase();
      }
    }
    return null;
  }

  private generateLichessFEN(board: ChessBoardElement): FENString {
    if (board.querySelector('piece.anim, piece.dragging, piece.fading')) return '';

    const squares = new Map<string, string>();
    const pieces = board.querySelectorAll('piece:not(.ghost):not(.fading)');
    for (const piece of pieces) {
      const square = this.getLichessPieceSquare(piece);
      const symbol = this.getLichessPieceSymbol(piece);
      if (square === null || symbol === null || squares.has(square)) return '';
      squares.set(square, symbol);
    }

    return this.squareMapToFEN(squares);
  }

  private squareMapToFEN(squares: Map<string, string>): FENString {
    let fen = '';
    for (let rank = 8; rank >= 1; rank--) {
      let empty = 0;
      for (let file = 1; file <= 8; file++) {
        const symbol = squares.get(`${file}${rank}`);
        if (symbol !== undefined) {
          if (empty > 0) fen += empty;
          empty = 0;
          fen += symbol;
        } else {
          empty++;
        }
      }
      if (empty > 0) fen += empty;
      if (rank > 1) fen += '/';
    }
    return fen;
  }

  private findLichessPieceAt(file: number, rank: number): Element | null {
    const pieces = this.getBoard()?.querySelectorAll('piece:not(.ghost):not(.fading)') ?? [];
    for (const piece of pieces) {
      if (this.getLichessPieceSquare(piece) === `${file}${rank}`) return piece;
    }
    return null;
  }

  private getLichessPieceSquare(piece: Element): string | null {
    const board = this.getBoard();
    if (!board) return null;
    const boardRect = board.getBoundingClientRect();
    const pieceRect = piece.getBoundingClientRect();
    if (!boardRect.width || !boardRect.height) return null;

    const displayFile = Math.max(
      0,
      Math.min(7, Math.round((pieceRect.left - boardRect.left) / (boardRect.width / 8)))
    );
    const displayRank = Math.max(
      0,
      Math.min(7, Math.round((pieceRect.top - boardRect.top) / (boardRect.height / 8)))
    );
    const flipped = this.isFlipped();
    const file = flipped ? 8 - displayFile : displayFile + 1;
    const rank = flipped ? displayRank + 1 : 8 - displayRank;
    return `${file}${rank}`;
  }

  private getLichessPieceSymbol(piece: Element): string | null {
    const names: Record<string, string> = {
      pawn: 'p', rook: 'r', knight: 'n', bishop: 'b', queen: 'q', king: 'k',
    };
    const name = Object.keys(names).find((candidate) => piece.classList.contains(candidate));
    if (name === undefined) return null;
    const symbol = names[name];
    return piece.classList.contains('white') ? symbol.toUpperCase() : symbol;
  }

  private detectMovedColor(
    previousFen: FENString,
    currentFen: FENString
  ): PlayerColor | null {
    if (!previousFen || !currentFen) return null;

    const previous = this.fenToSquareMap(previousFen);
    const current = this.fenToSquareMap(currentFen);
    const destinationColors = new Set<PlayerColor>();

    for (const [square, currentPiece] of current) {
      if (previous.get(square) === currentPiece) continue;
      destinationColors.add(currentPiece === currentPiece.toUpperCase() ? 'w' : 'b');
    }

    return destinationColors.size === 1
      ? destinationColors.values().next().value ?? null
      : null;
  }

  private fenToSquareMap(fen: FENString): Map<string, string> {
    const result = new Map<string, string>();
    const ranks = fen.split(' ')[0].split('/');

    ranks.forEach((rankData, rankIndex) => {
      let file = 1;
      for (const token of rankData) {
        if (/\d/.test(token)) file += Number(token);
        else {
          result.set(`${file}${8 - rankIndex}`, token);
          file++;
        }
      }
    });
    return result;
  }

  private clearPendingState(): void {
    this.pendingBoardState = '';
    this.pendingBoardReads = 0;
    this.pendingBoardSince = 0;
  }

  private resetPositionState(placement: string): void {
    this.statePlacement = placement;
    this.trackedTurn = placement === STARTING_PLACEMENT ? 'w' : null;
    // Home squares alone cannot prove castling rights in a mid-game position.
    this.castlingRights = placement === STARTING_PLACEMENT ? 'KQkq' : '';
    this.enPassant = '-';
    this.halfmoveClock = 0;
    this.fullmoveNumber = 1;
  }

  private trackPositionState(previous: string, placement: string, movedColor: PlayerColor | null): void {
    if (placement === STARTING_PLACEMENT) {
      this.resetPositionState(placement);
      return;
    }
    if (this.statePlacement !== previous) this.resetPositionState(previous);
    const before = this.fenToSquareMap(previous);
    const after = this.fenToSquareMap(placement);
    const required: Record<string, [string, string, string, string]> = {
      K: ['51', 'K', '81', 'R'], Q: ['51', 'K', '11', 'R'],
      k: ['58', 'k', '88', 'r'], q: ['58', 'k', '18', 'r'],
    };
    this.castlingRights = [...this.castlingRights].filter((right) => {
      const [kingSquare, king, rookSquare, rook] = required[right];
      return after.get(kingSquare) === king && after.get(rookSquare) === rook;
    }).join('');

    this.enPassant = '-';
    if (movedColor !== null) {
      const pawn = movedColor === 'w' ? 'P' : 'p';
      const startRank = movedColor === 'w' ? 2 : 7;
      const endRank = movedColor === 'w' ? 4 : 5;
      const changed = new Set([...before.keys(), ...after.keys()]
        .filter((square) => before.get(square) !== after.get(square)));
      if (changed.size === 2) {
        for (let file = 1; file <= 8; file++) {
          if (before.get(`${file}${startRank}`) === pawn &&
              !after.has(`${file}${startRank}`) &&
              !before.has(`${file}${endRank}`) && after.get(`${file}${endRank}`) === pawn) {
            this.enPassant = `${String.fromCharCode(96 + file)}${movedColor === 'w' ? 3 : 6}`;
          }
        }
      }
      const pawnMoved = [...before].some(([square, piece]) =>
        piece === pawn && after.get(square) !== piece);
      this.halfmoveClock = pawnMoved || after.size < before.size ? 0 : this.halfmoveClock + 1;
      if (movedColor === 'b') this.fullmoveNumber++;
      this.trackedTurn = movedColor === 'w' ? 'b' : 'w';
    } else {
      // A missing sequence can include a king/rook move and return. Never invent rights.
      this.castlingRights = '';
      this.halfmoveClock = 0;
      this.trackedTurn = null;
    }
    this.statePlacement = placement;
  }
}

export const boardService = new BoardService();
