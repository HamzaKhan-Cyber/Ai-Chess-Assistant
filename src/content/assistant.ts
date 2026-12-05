/**
 * Chess Assistant - main controller.
 */

import {
  PanelComponent,
  clearArrows,
  clearHighlights,
  displayMoveHighlight,
  renderMoveArrow,
} from '@/components';
import {
  AnalysisManager,
  AutoPlayManager,
  classifyTacticalMove,
  detectThreats,
  getAdaptiveClockDepth,
  getAutoPlayDelayMs,
  getOpeningByPlacement,
  getSmartBlitzDelay,
  scrapeClockFromDOM,
} from '@/core';
import type { ClockState } from '@/core';
import { EngineService, boardService } from '@/services';
import type { BoardChange } from '@/services/board.service';
import type { AssistantMode, EngineEvent, PlayerColor, UCIMove } from '@/types';

const POLLING_INTERVAL_MS = 75;
const MUTATION_DEBOUNCE_MS = 20;
const STABLE_CONFIRMATION_MS = 35;
const STARTING_POSITION = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR';

export class ChessAssistant {
  private panel: PanelComponent;
  private engine: EngineService;
  private analysisManager: AnalysisManager;
  private autoPlayManager: AutoPlayManager;

  private isActive = false;
  private playerColor: PlayerColor = 'w';
  private pollingInterval: ReturnType<typeof setInterval> | null = null;
  private boardCheckTimer: ReturnType<typeof setTimeout> | null = null;
  private boardObserver: MutationObserver | null = null;
  private observedBoard: Element | null = null;
  private waitingForOpponentMove = false;
  private attackModeActive = false;
  private defensiveModeActive = false;
  private eloModeActive = false;
  private ghostModeActive = true;
  private arrowsActive = false;
  private panicHidden = false;
  private autoMoveTimer: ReturnType<typeof setTimeout> | null = null;
  private autoMoveGeneration = 0;
  private currentClock: ClockState | null = null;

  constructor() {
    this.engine = new EngineService();
    this.analysisManager = new AnalysisManager();
    this.autoPlayManager = new AutoPlayManager();
    this.panel = new PanelComponent({
      onActivate: (): void => this.promptForColor(),
      onDeactivate: (): void => this.deactivate(),
      onColorSelect: (color): void => this.activate(color),
      onAutoPlayToggle: (active): void => this.handleAutoPlayToggle(active),
      onBrilliantModeToggle: (active): void => this.handleBrilliantModeToggle(active),
      onAttackModeToggle: (active): void => this.handleStyleModeToggle('attack', active),
      onDefensiveModeToggle: (active): void => this.handleStyleModeToggle('defensive', active),
      onEloChange: (rating): void => this.handleEloChange(rating),
      onGhostModeToggle: (active): void => this.handleGhostModeToggle(active),
      onPanicToggle: (hidden): void => this.handlePanicToggle(hidden),
      onArrowToggle: (active): void => this.handleArrowToggle(active),
    });

    // Subscribe once for the lifetime of this controller. Repeated Stop/Start no
    // longer multiplies callbacks, highlights, or auto-play executions.
    this.engine.subscribe((event): void => this.handleEngineEvent(event));
  }

  public initialize(): void {
    this.panel.create();
    window.addEventListener('pagehide', (): void => this.shutdownForPage());
  }

  private promptForColor(): void {
    if (!boardService.findBoard()) {
      alert('Could not find the chessboard. Make sure you are on a game page.');
      return;
    }
    this.panel.showColorSelection();
  }

  private activate(color: PlayerColor): void {
    this.cancelPendingAutoMove();
    this.stopBoardTracking();
    this.playerColor = color;
    this.autoPlayManager.setPlayerColor(color);
    if (typeof this.autoPlayManager.setGhostMode === 'function') {
      this.autoPlayManager.setGhostMode(this.ghostModeActive);
    }

    if (!this.engine.initialize()) {
      const errorMsg = this.engine.getLastErrorMessage();
      alert(
        errorMsg
          ? `Could not load Stockfish engine:\n${errorMsg}\n\nPlease refresh the chessboard page (F5 or Ctrl+R).`
          : 'Could not load Stockfish engine. Please refresh the chessboard page (F5 or Ctrl+R).'
      );
      this.panel.showInactiveState();
      return;
    }

    this.isActive = true;
    boardService.findBoard();
    const placement = boardService.updateLastBoardState();
    const turn = boardService.getSideToMove();
    this.waitingForOpponentMove = turn !== null && turn !== color;
    this.startBoardTracking();
    boardService.addBoardBorder();

    this.panel.showActiveState();
    this.updateClockState();
    if (placement === '') {
      this.panel.updateStatus('Waiting for a stable board position...');
    } else if (this.waitingForOpponentMove) {
      this.panel.updateStatus("Opponent's turn - waiting...");
    } else {
      this.analyzePlacement(placement, `Analyzing for ${color === 'w' ? 'White' : 'Black'}...`);
    }
  }

  private deactivate(): void {
    this.cancelPendingAutoMove();
    this.isActive = false;
    this.stopBoardTracking();
    this.engine.terminate();

    const board = boardService.getBoard();
    if (board !== null) {
      clearHighlights(board);
      clearArrows(board);
    }
    boardService.removeBoardBorder();

    this.waitingForOpponentMove = false;
    this.autoPlayManager.setActive(false);
    this.engine.setBrilliantMode(false);
    this.engine.setAttackMode(false);
    this.engine.setDefensiveMode(false);
    this.engine.setElo(null);
    this.attackModeActive = false;
    this.defensiveModeActive = false;
    this.eloModeActive = false;
    this.ghostModeActive = true;
    this.arrowsActive = false;
    this.panicHidden = false;
    this.autoPlayManager.setGhostMode(true);
    this.analysisManager.clearHistory();
    this.panel.updateOpening(null);
    this.panel.updateThreat(null);
    this.currentClock = null;
    this.panel.updateClock(null);
    this.panel.updateEloBadge(null);
    this.panel.showInactiveState();
    this.panel.updateHistory([]);
    this.panel.updateAdvantage(null);
    this.panel.updateStatus('Click Start to begin analysis');
  }

  private shutdownForPage(): void {
    if (!this.isActive) return;
    this.cancelPendingAutoMove();
    this.isActive = false;
    this.stopBoardTracking();
    this.engine.terminate();
  }

  private handleEngineEvent(event: EngineEvent): void {
    if (!this.isActive) return;
    if (event.type === 'bestmove' || event.type === 'info') {
      this.handleEngineUpdate(event);
    } else if (event.type === 'error') {
      this.cancelPendingAutoMove();
      const message = event.data instanceof Error ? event.data.message : 'Unknown engine error';
      console.error('[ChessAssistant] Stockfish error:', message);
      this.panel.updateStatus(`Engine error: ${message}`);
    }
  }

  private handleEngineUpdate(event: EngineEvent): void {
    const move = this.engine.getBestMove();
    const score = this.engine.getScore();
    const depth = this.engine.getDepth();
    const mate = this.engine.getMate();
    if (move === null || this.waitingForOpponentMove) return;

    const isFinal = event.type === 'bestmove';
    this.analysisManager.addEntry(move, score, depth, isFinal);

    const isBrilliantMode = this.engine.isBrilliantModeActive();
    const currentPlacement = boardService.getLastBoardState() || boardService.generateFEN();

    let isBrilliant = false;
    if (isBrilliantMode && currentPlacement !== '') {
      const fullFen = boardService.generateFullFEN(this.playerColor, currentPlacement);
      const candidates =
        typeof this.engine.getLastCandidates === 'function'
          ? this.engine.getLastCandidates()
          : undefined;
      const tactical = classifyTacticalMove(
        fullFen !== '' ? fullFen : currentPlacement,
        move,
        score,
        this.playerColor,
        mate,
        depth,
        candidates
      );
      isBrilliant = tactical.isBrilliant;
      this.panel.updateStatus(
        tactical.isBrilliant || tactical.isMate
          ? tactical.formattedStatus
          : isFinal
            ? `💎 Suggested: ${move}`
            : `💎 Depth ${depth}: ${move}`
      );
    } else {
      const prefix = this.attackModeActive
        ? '⚔️ Attack: '
        : this.defensiveModeActive
          ? '🛡️ Defensive: '
          : this.eloModeActive
            ? `🎯 ELO ${this.engine.getElo()}: `
            : '';
      this.panel.updateStatus(
        isFinal
          ? `${prefix}Suggested Move: ${move}`
          : `${prefix}Depth: ${depth} | Score: ${score} | Move: ${move}`
      );
    }

    if (currentPlacement !== '') {
      const threat = detectThreats(currentPlacement, this.playerColor, score);
      this.panel.updateThreat(threat);
    }

    this.panel.updateHistory(this.analysisManager.getHistory());
    this.panel.updateAdvantage(score === null || this.playerColor === 'w' ? score : -score);

    const board = boardService.getBoard();
    if (board !== null && !this.panicHidden) {
      this.renderCurrentMoveVisuals(move, board, isBrilliant);
    }

    if (this.autoPlayManager.isAutoPlayActive() && isFinal) {
      if (this.eloModeActive) {
        this.scheduleEloAutoPlay(move);
      } else {
        this.executeAutoPlay(move);
      }
    }
  }

  private startBoardTracking(): void {
    this.stopBoardTracking();
    this.refreshBoardObserver();
    this.pollingInterval = setInterval((): void => this.checkBoardState(), POLLING_INTERVAL_MS);
  }

  private stopBoardTracking(): void {
    if (this.pollingInterval !== null) clearInterval(this.pollingInterval);
    if (this.boardCheckTimer !== null) clearTimeout(this.boardCheckTimer);
    this.pollingInterval = null;
    this.boardCheckTimer = null;
    this.boardObserver?.disconnect();
    this.boardObserver = null;
    this.observedBoard = null;
  }

  private refreshBoardObserver(): void {
    // A SPA can leave the old board connected but hidden while inserting a new one.
    boardService.findBoard();
    const board = boardService.getBoard();
    if (board === this.observedBoard) return;

    this.boardObserver?.disconnect();
    this.observedBoard = board;
    if (board === null) return;

    this.boardObserver = new MutationObserver((): void => this.queueBoardCheck());
    this.boardObserver.observe(board, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['class', 'style', 'transform'],
    });
  }

  private queueBoardCheck(): void {
    if (!this.isActive) return;
    if (this.boardCheckTimer !== null) clearTimeout(this.boardCheckTimer);
    this.boardCheckTimer = setTimeout((): void => {
      this.boardCheckTimer = null;
      this.checkBoardState();

      // A second close read confirms the settled frame without adding polling lag.
      this.boardCheckTimer = setTimeout((): void => {
        this.boardCheckTimer = null;
        this.checkBoardState();
      }, STABLE_CONFIRMATION_MS);
    }, MUTATION_DEBOUNCE_MS);
  }

  private updateClockState(): void {
    if (!this.isActive) return;
    const platform = boardService.getPlatform();
    const isFlipped = boardService.isFlipped();
    const clock = scrapeClockFromDOM(platform, isFlipped, this.playerColor);
    this.currentClock = clock;
    this.panel.updateClock(clock);
  }

  private checkBoardState(): void {
    if (!this.isActive) return;
    this.refreshBoardObserver();
    this.updateClockState();
    const hadBaseline = boardService.getLastBoardState() !== '';
    const change = boardService.readStableChange();
    if (change !== null) this.handleBoardChange(change);
    else if (!hadBaseline && boardService.getLastBoardState() !== '') {
      this.handleBoardChange({
        previous: '', placement: boardService.getLastBoardState(), movedColor: null,
        turn: boardService.getSideToMove(),
      });
    }
  }

  private handleBoardChange(change: BoardChange): void {
    this.cancelPendingAutoMove();
    const { placement, movedColor } = change;
    this.analysisManager.clearHistory();

    const board = boardService.getBoard();
    if (board !== null) {
      clearHighlights(board);
      clearArrows(board);
    }

    if (placement === STARTING_POSITION) {
      this.engine.stop();
      this.waitingForOpponentMove = this.playerColor === 'b';
      if (this.waitingForOpponentMove) {
        this.panel.updateStatus("New game - opponent's turn...");
      } else {
        this.analyzePlacement(placement, 'New game - analyzing...');
      }
      return;
    }

    const turn = change.turn ?? boardService.getSideToMove();
    if (turn === this.playerColor || (turn === null && movedColor !== null && movedColor !== this.playerColor)) {
      this.waitingForOpponentMove = false;
      this.analysisManager.recordOpponentMove();
      this.analyzePlacement(placement, 'Your turn - analyzing...');
      return;
    }

    if ((turn !== null && turn !== this.playerColor) || (turn === null && movedColor === this.playerColor)) {
      this.waitingForOpponentMove = true;
      this.engine.stop();
      this.panel.updateStatus("Opponent's turn - waiting...");
      const opening = getOpeningByPlacement(placement);
      this.panel.updateOpening(opening);
      const threat = detectThreats(placement, this.playerColor, null);
      this.panel.updateThreat(threat);
      return;
    }

    // Two plies can land between observations during very fast play. Parity is
    // unchanged, so a position previously on our turn is still ours to analyze.
    if (!this.waitingForOpponentMove) {
      this.analyzePlacement(placement, 'Position recovered - analyzing...');
    } else {
      this.engine.stop();
      this.panel.updateStatus("Position recovered - opponent's turn...");
    }
  }

  private analyzePlacement(placement: string, status: string): void {
    this.cancelPendingAutoMove();
    const turn = boardService.getSideToMove();
    if (turn !== null && turn !== this.playerColor) {
      this.waitingForOpponentMove = true;
      this.engine.stop();
      this.panel.updateStatus("Opponent's turn - waiting...");
      return;
    }
    const board = boardService.getBoard();
    if (board !== null) clearArrows(board);
    const fen = boardService.generateFullFEN(this.playerColor, placement);
    if (fen === '') return;

    this.waitingForOpponentMove = false;
    this.panel.updateStatus(status);

    // Update Opening Book recognition
    const opening = getOpeningByPlacement(placement);
    this.panel.updateOpening(opening);

    // Update Threat Radar
    const score = this.engine.getScore();
    const threat = detectThreats(placement, this.playerColor, score);
    this.panel.updateThreat(threat);

    const isAuto = this.autoPlayManager.isAutoPlayActive();
    const baseDepth = isAuto
      ? this.engine.getAutoPlayDepth()
      : this.engine.getAnalysisDepth();
    const adaptiveDepth = getAdaptiveClockDepth(this.currentClock, baseDepth);
    const baseMovetime =
      typeof this.engine.getSearchMovetimeMs === 'function'
        ? this.engine.getSearchMovetimeMs(isAuto)
        : undefined;
    const adaptiveMovetime =
      baseMovetime !== undefined
        ? this.currentClock?.isPanicTime === true
          ? Math.min(150, baseMovetime)
          : this.currentClock?.isTimeTrouble === true
            ? Math.min(350, baseMovetime)
            : baseMovetime
        : undefined;
    if (adaptiveMovetime !== undefined) {
      this.engine.analyze(fen, adaptiveDepth, adaptiveMovetime);
    } else {
      this.engine.analyze(fen, adaptiveDepth);
    }
  }

  private handleAutoPlayToggle(active: boolean): void {
    this.cancelPendingAutoMove();
    this.autoPlayManager.setActive(active);
    if (!active || !this.isActive || this.waitingForOpponentMove) return;

    this.analysisManager.clearHistory();
    const trackedPlacement = boardService.getLastBoardState();
    const placement = trackedPlacement !== '' ? trackedPlacement : boardService.generateFEN();
    this.analyzePlacement(placement, 'Auto-play - calculating...');
  }

  private handleBrilliantModeToggle(active: boolean): void {
    this.cancelPendingAutoMove();
    if (active) {
      this.attackModeActive = false;
      this.defensiveModeActive = false;
      this.eloModeActive = false;
      this.engine.setElo(null);
      this.panel.updateEloBadge(null);
    }
    this.engine.setBrilliantMode(active);
    this.analysisManager.clearHistory();

    if (!this.isActive || this.waitingForOpponentMove) {
      this.panel.updateStatus(active ? '💎 Brilliant Mode ON' : 'Normal Mode');
      return;
    }

    const trackedPlacement = boardService.getLastBoardState();
    const placement = trackedPlacement !== '' ? trackedPlacement : boardService.generateFEN();
    this.analyzePlacement(
      placement,
      active ? '💎 Brilliant - scanning sacrifices...' : 'Normal Mode - analyzing...'
    );
  }

  private handleStyleModeToggle(mode: 'attack' | 'defensive', active: boolean): void {
    this.cancelPendingAutoMove();
    if (mode === 'attack') {
      this.attackModeActive = active;
      this.engine.setAttackMode(active);
    } else {
      this.defensiveModeActive = active;
      this.engine.setDefensiveMode(active);
    }
    if (active) {
      this.engine.setBrilliantMode(false);
      this.attackModeActive = mode === 'attack';
      this.defensiveModeActive = mode === 'defensive';
      this.eloModeActive = false;
      this.engine.setElo(null);
      this.panel.updateEloBadge(null);
    }
    this.analysisManager.clearHistory();
    const label = mode === 'attack' ? '⚔️ Attack' : '🛡️ Defensive';
    if (!this.isActive || this.waitingForOpponentMove) {
      this.panel.updateStatus(active ? `${label} Mode ON` : 'Normal Mode');
      return;
    }

    const trackedPlacement = boardService.getLastBoardState();
    const placement = trackedPlacement !== '' ? trackedPlacement : boardService.generateFEN();
    this.analyzePlacement(
      placement,
      active
        ? `${label} - ${mode === 'attack' ? 'building direct threats' : 'protecting king and pieces'}...`
        : 'Normal Mode - analyzing...'
    );
  }

  private handleEloChange(rating: number | null): void {
    this.cancelPendingAutoMove();
    this.eloModeActive = rating !== null;
    this.engine.setElo(rating);
    if (this.eloModeActive) {
      this.attackModeActive = false;
      this.defensiveModeActive = false;
    }
    this.analysisManager.clearHistory();

    if (!this.isActive || this.waitingForOpponentMove) {
      this.panel.updateStatus(
        rating !== null ? `🎯 ELO Rating: ${rating}` : 'Normal Mode'
      );
      return;
    }

    const trackedPlacement = boardService.getLastBoardState();
    const placement = trackedPlacement !== '' ? trackedPlacement : boardService.generateFEN();
    this.analyzePlacement(
      placement,
      rating !== null
        ? `🎯 ELO ${rating} - calculating (depth ${this.engine.getAnalysisDepth()})...`
        : 'Normal Mode - analyzing...'
    );
  }

  private getCurrentAssistantMode(): AssistantMode {
    if (this.attackModeActive) return 'attack';
    if (this.defensiveModeActive) return 'defensive';
    if (this.eloModeActive) return 'elo';
    if (this.engine.isBrilliantModeActive()) return 'brilliant';
    return 'normal';
  }

  private renderCurrentMoveVisuals(
    move: UCIMove,
    board: Element,
    isBrilliant: boolean = false
  ): void {
    if (this.panicHidden) return;
    displayMoveHighlight(move, board, true, this.ghostModeActive);
    const isFlipped = boardService.isFlipped();
    renderMoveArrow(move, board, isFlipped, this.getCurrentAssistantMode(), {
      isGhost: this.ghostModeActive,
      enabled: this.arrowsActive,
      isBrilliant,
    });
  }

  private handleGhostModeToggle(active: boolean): void {
    this.ghostModeActive = active;
    this.autoPlayManager.setGhostMode(active);
    const board = boardService.getBoard();
    const move = this.engine.getBestMove();
    if (board !== null && move !== null && !this.waitingForOpponentMove && !this.panicHidden) {
      this.renderCurrentMoveVisuals(move, board);
    }
  }

  private handleArrowToggle(active: boolean): void {
    this.arrowsActive = active;
    const board = boardService.getBoard();
    if (board === null) return;
    if (!active) {
      clearArrows(board);
    } else {
      const move = this.engine.getBestMove();
      if (move !== null && !this.waitingForOpponentMove && !this.panicHidden) {
        this.renderCurrentMoveVisuals(move, board);
      }
    }
  }

  private handlePanicToggle(hidden: boolean): void {
    this.panicHidden = hidden;
    const board = boardService.getBoard();
    if (hidden) {
      boardService.removeBoardBorder();
      if (board !== null) {
        clearHighlights(board);
        clearArrows(board);
      }
    } else {
      boardService.addBoardBorder();
      const move = this.engine.getBestMove();
      if (board !== null && move !== null && !this.waitingForOpponentMove) {
        this.renderCurrentMoveVisuals(move, board);
      }
    }
  }

  private scheduleEloAutoPlay(move: UCIMove): void {
    this.cancelPendingAutoMove();
    const generation = this.autoMoveGeneration;
    const trackedPlacement = boardService.getLastBoardState();
    const expectedPlacement = trackedPlacement !== ''
      ? trackedPlacement
      : boardService.generateFEN();
    if (expectedPlacement === '') return;

    if (this.currentClock?.isPanicTime) {
      this.executeAutoPlay(move);
      return;
    }

    const delayMs = this.currentClock !== null
      ? getSmartBlitzDelay(this.currentClock, 'elo')
      : getAutoPlayDelayMs('elo');

    const delaySeconds = (delayMs / 1000).toFixed(1).replace('.0', '');
    this.panel.updateStatus(`ELO ${this.engine.getElo()} thinking ${delaySeconds}s before ${move}...`);

    this.autoMoveTimer = setTimeout((): void => {
      this.autoMoveTimer = null;
      if (
        generation !== this.autoMoveGeneration ||
        !this.isActive ||
        !this.eloModeActive ||
        !this.autoPlayManager.isAutoPlayActive() ||
        this.waitingForOpponentMove ||
        this.engine.getBestMove() !== move
      ) {
        return;
      }

      const currentPlacement = boardService.generateFEN();
      if (currentPlacement !== expectedPlacement) {
        this.checkBoardState();
        return;
      }

      this.executeAutoPlay(move);
    }, delayMs);
  }

  private cancelPendingAutoMove(): void {
    this.autoMoveGeneration++;
    if (this.autoMoveTimer !== null) {
      clearTimeout(this.autoMoveTimer);
      this.autoMoveTimer = null;
    }
    this.autoPlayManager.cancelPendingMove();
  }

  private executeAutoPlay(preferredMove: UCIMove | null = null): void {
    if (!this.autoPlayManager.isAutoPlayActive() || this.waitingForOpponentMove) return;
    if (this.autoPlayManager.isGameOver()) {
      this.panel.updateStatus('Game over - Auto-play disabled');
      this.autoPlayManager.setActive(false);
      this.panel.setAutoPlayActive(false);
      return;
    }

    let move = preferredMove;
    if (move === null) {
      const validMoves = this.analysisManager.getValidMovesForAutoPlay(
        this.engine.getAutoPlayDepth()
      );
      const moveEntry = validMoves[0] ?? this.analysisManager.getAnyValidMoveForAutoPlay();
      move = moveEntry?.move ?? null;
    }

    if (move === null || move === '') return;
    const expectedPlacement = boardService.generateFEN();
    if (expectedPlacement === '' || expectedPlacement !== boardService.getLastBoardState()) {
      this.checkBoardState();
      return;
    }
    const generation = this.autoMoveGeneration;
    const started = this.autoPlayManager.executeMove(move, (success): void => {
      if (generation !== this.autoMoveGeneration || !this.isActive || !this.autoPlayManager.isAutoPlayActive()) return;
      if (!success) {
        this.handleAutoExecutionFailure('Auto could not play this move. Suggestion is still available.');
        return;
      }
      // Dispatching a click is not proof that the site accepted a move. Only a
      // confirmed board change is allowed to set waitingForOpponentMove.
      this.panel.updateStatus('Auto move sent - confirming board...');
      this.checkBoardState();
      if (generation !== this.autoMoveGeneration) return;
      this.autoMoveTimer = setTimeout((): void => {
        this.autoMoveTimer = null;
        this.checkBoardState();
        if (generation !== this.autoMoveGeneration || !this.isActive) return;
        const currentPlacement = boardService.generateFEN();
        if (currentPlacement === expectedPlacement || currentPlacement === '') {
          this.handleAutoExecutionFailure('Move was not accepted. Play the suggestion manually or enable Auto again.');
        }
      }, 1500);
    });
    if (!started) this.handleAutoExecutionFailure('Auto could not find a playable square. Suggestion is still available.');
  }

  private handleAutoExecutionFailure(status: string): void {
    this.cancelPendingAutoMove();
    this.autoPlayManager.setActive(false);
    this.panel.setAutoPlayActive(false);
    this.waitingForOpponentMove = false;
    this.panel.updateStatus(status);
  }
}
