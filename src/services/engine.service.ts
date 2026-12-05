/**
 * Engine Service - serializes Stockfish work through the extension offscreen host.
 */

import { selectMoveForMode } from '@/core/play-style';
import type { MoveCandidate } from '@/core/play-style';
import { getEloConfig, selectEloMove } from '@/core/skill-level';
import { ATTACK_ENGINE_CONFIG, BRILLIANT_ENGINE_CONFIG, DEFAULT_ENGINE_CONFIG, DEFENSIVE_ENGINE_CONFIG } from '@/types';
import type {
  AssistantMode,
  Depth,
  EngineConfig,
  EngineEvent,
  EngineEventListener,
  EngineState,
  FENString,
  Score,
  UCIMove,
} from '@/types';

interface AnalysisRequest {
  requestId: number;
  fen: FENString;
  depth: Depth;
  hashSizeMb: number;
  multiPv: number;
  skillLevel: number;
  movetimeMs: number;
}

interface HostResponse {
  ok?: boolean;
  error?: string;
}

interface HostEventMessage {
  target?: string;
  sessionId?: string;
  type?: string;
  message?: string;
  requestId?: number;
}

const UCI_MOVE_PATTERN = /^[a-h][1-8][a-h][1-8][qrbn]?$/;

function generateUUID(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    try {
      return crypto.randomUUID();
    } catch {
      // fallback below
    }
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export class EngineService {
  private sessionId: string | null = null;
  private initialized = false;
  private hostReady = false;
  private pendingAnalysis: AnalysisRequest | null = null;
  private latestAnalysis: AnalysisRequest | null = null;
  private activeRequestId: number | null = null;
  private requestSequence = 0;
  private recoveryAttempted = false;
  private messageHandler: ((message: unknown) => void) | null = null;
  private state: EngineState = 'idle';
  private config: EngineConfig;
  private listeners: Set<EngineEventListener> = new Set();
  private currentBestMove: UCIMove | null = null;
  private currentScore: Score | null = null;
  private currentDepth: Depth = 0;
  private currentMate: number | null = null;
  private brilliantMode = false;
  private attackMode = false;
  private defensiveMode = false;
  private eloRating: number | null = null;
  private candidates = new Map<number, MoveCandidate>();
  private completedCohort: MoveCandidate[] = [];
  private lastCandidates: MoveCandidate[] = [];
  private lastErrorMessage: string | null = null;

  constructor(config: Partial<EngineConfig> = {}) {
    this.config = { ...DEFAULT_ENGINE_CONFIG, ...config };
  }

  public initialize(): boolean {
    try {
      if (this.initialized) this.terminate();

      this.sessionId = generateUUID();
      this.initialized = true;
      this.hostReady = false;
      this.pendingAnalysis = null;
      this.latestAnalysis = null;
      this.activeRequestId = null;
      this.recoveryAttempted = false;
      this.candidates.clear();
      this.completedCohort = [];
      this.state = 'idle';
      this.lastErrorMessage = null;
      this.setupMessageHandler();
      this.createHost(this.sessionId);
      return true;
    } catch (error) {
      const err = this.normalizeError(error);
      const isContextInvalidated = err.message.toLowerCase().includes('context invalidated');
      this.lastErrorMessage = isContextInvalidated
        ? 'Extension was reloaded. Please refresh this page (F5 or Ctrl+R).'
        : err.message;
      console.error('[EngineService] Failed to initialize:', err);
      this.state = 'error';
      this.emit({ type: 'error', data: err });
      return false;
    }
  }

  public getLastErrorMessage(): string | null {
    return this.lastErrorMessage;
  }

  /** Replace any older queued/running search with this position. */
  public analyze(fen: FENString, depth?: Depth, movetimeMs?: number): void {
    if (!this.initialized || this.sessionId === null) {
      console.error('[EngineService] Engine host not initialized');
      return;
    }
    if (!this.isValidFullFEN(fen)) {
      console.warn('[EngineService] Ignoring invalid board position:', fen);
      return;
    }

    const hostWasFailed = this.state === 'error';
    const styleConfig = this.getStyleConfig();
    const request: AnalysisRequest = {
      requestId: ++this.requestSequence,
      fen,
      depth: depth ?? this.getAnalysisDepth(),
      hashSizeMb: styleConfig?.hashSizeMb ?? 32,
      multiPv: this.eloRating !== null ? 5 : styleConfig?.multiPv ?? 1,
      skillLevel: this.eloRating !== null ? getEloConfig(this.eloRating).skillLevel : 20,
      movetimeMs: movetimeMs ?? this.getSearchMovetimeMs(false),
    };

    this.state = 'analyzing';
    this.currentBestMove = null;
    this.currentScore = null;
    this.currentDepth = 0;
    this.currentMate = null;
    this.candidates.clear();
    this.completedCohort = [];
    this.lastCandidates = [];
    this.activeRequestId = request.requestId;
    this.latestAnalysis = request;
    this.recoveryAttempted = false;

    if (hostWasFailed) {
      this.pendingAnalysis = request;
      this.recoverHost(this.sessionId);
      return;
    }

    if (!this.hostReady) {
      // Only the newest position matters while Stockfish is loading.
      this.pendingAnalysis = request;
      return;
    }

    this.dispatchAnalysis(request);
  }

  public analyzeQuick(fen: FENString): void {
    this.analyze(fen, this.getAutoPlayDepth(), this.getSearchMovetimeMs(true));
  }

  public getSearchMovetimeMs(isAutoPlay: boolean = false): number {
    const styleConfig = this.getStyleConfig();
    if (styleConfig !== null) {
      return isAutoPlay ? styleConfig.autoMovetimeMs : styleConfig.movetimeMs;
    }
    if (this.eloRating !== null) {
      return isAutoPlay ? 350 : 650;
    }
    return isAutoPlay ? 250 : 500;
  }

  public setBrilliantMode(active: boolean): void {
    this.brilliantMode = active;
    if (active) { this.attackMode = false; this.defensiveMode = false; this.eloRating = null; }
  }

  public isBrilliantModeActive(): boolean {
    return this.brilliantMode;
  }

  public setAttackMode(active: boolean): void {
    this.attackMode = active;
    if (active) { this.brilliantMode = false; this.defensiveMode = false; this.eloRating = null; }
  }

  public isAttackModeActive(): boolean {
    return this.attackMode;
  }

  public setDefensiveMode(active: boolean): void {
    this.defensiveMode = active;
    if (active) { this.brilliantMode = false; this.attackMode = false; this.eloRating = null; }
  }

  public isDefensiveModeActive(): boolean {
    return this.defensiveMode;
  }

  public setElo(rating: number | null): void {
    this.eloRating = rating === null ? null : getEloConfig(rating).rating;
    if (rating !== null) {
      this.brilliantMode = false;
      this.attackMode = false;
      this.defensiveMode = false;
    }
  }

  public getElo(): number | null {
    return this.eloRating;
  }

  public isEloModeActive(): boolean {
    return this.eloRating !== null;
  }

  public getAnalysisDepth(): Depth {
    if (this.eloRating !== null) return getEloConfig(this.eloRating).targetDepth;
    return this.getStyleConfig()?.defaultDepth ?? this.config.defaultDepth;
  }

  public getAutoPlayDepth(): Depth {
    if (this.eloRating !== null) return getEloConfig(this.eloRating).autoPlayDepth;
    const styleConfig = this.getStyleConfig();
    if (styleConfig !== null) return styleConfig.autoPlayDepth;
    return this.config.autoPlayDepth;
  }

  public stop(): void {
    if (!this.initialized || this.sessionId === null) return;

    const generation = ++this.requestSequence;
    this.pendingAnalysis = null;
    this.latestAnalysis = null;
    this.activeRequestId = null;
    this.currentBestMove = null;
    this.currentMate = null;
    this.candidates.clear();
    this.completedCohort = [];
    this.state = 'stopped';
    this.sendToHost({ type: 'engine-stop', generation }, this.sessionId);
  }

  public terminate(): void {
    const oldSessionId = this.sessionId;

    // Clear local identity first so late replies from the old worker are harmless.
    this.sessionId = null;
    this.initialized = false;
    this.hostReady = false;
    this.pendingAnalysis = null;
    this.latestAnalysis = null;
    this.activeRequestId = null;
    this.currentBestMove = null;
    this.currentMate = null;
    this.candidates.clear();
    this.completedCohort = [];
    this.state = 'idle';

    if (this.messageHandler) chrome.runtime.onMessage.removeListener(this.messageHandler);
    this.messageHandler = null;

    if (oldSessionId !== null) {
      void chrome.runtime.sendMessage({
        target: 'background',
        type: 'engine-terminate',
        sessionId: oldSessionId,
      }).catch(() => {
        // The tab/background may already be shutting down.
      });
    }
  }

  public getState(): EngineState {
    return this.state;
  }

  public getBestMove(): UCIMove | null {
    return this.currentBestMove;
  }

  public getScore(): Score | null {
    return this.currentScore;
  }

  public getDepth(): Depth {
    return this.currentDepth;
  }

  public getMate(): number | null {
    return this.currentMate;
  }

  public getLastCandidates(): readonly MoveCandidate[] {
    return this.lastCandidates;
  }

  public subscribe(listener: EngineEventListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private setupMessageHandler(): void {
    if (this.messageHandler) return;

    this.messageHandler = (incomingMessage: unknown): void => {
      if (typeof incomingMessage !== 'object' || incomingMessage === null) return;
      const data = incomingMessage as HostEventMessage;
      if (data.target !== 'content' || data.sessionId !== this.sessionId) return;

      if (data.type === 'ready') {
        this.hostReady = true;
        if (this.latestAnalysis === null) this.recoveryAttempted = false;
        this.emit({ type: 'ready', data: null });
        const pending = this.pendingAnalysis;
        if (pending) this.dispatchAnalysis(pending);
        return;
      }

      if (data.type === 'error') {
        this.handleHostError(
          new Error(data.message ?? 'Stockfish engine failed to load'),
          data.sessionId
        );
        return;
      }

      if (
        data.type !== 'message' ||
        typeof data.message !== 'string' ||
        typeof data.requestId !== 'number' ||
        data.requestId !== this.activeRequestId
      ) {
        return;
      }

      if (data.message.startsWith('bestmove')) {
        this.handleBestMove(data.message, data.requestId);
      } else if (data.message.startsWith('info')) {
        this.handleInfo(data.message);
      }
    };

    chrome.runtime.onMessage.addListener(this.messageHandler);
  }

  private createHost(sessionId: string): void {
    this.sendToHost({ type: 'engine-create' }, sessionId);
  }

  private dispatchAnalysis(request: AnalysisRequest): void {
    const sessionId = this.sessionId;
    if (sessionId === null || request.requestId !== this.activeRequestId) return;

    this.pendingAnalysis = null;
    this.sendToHost({
      type: 'engine-analyze',
      requestId: request.requestId,
      fen: request.fen,
      depth: request.depth,
      hashSizeMb: request.hashSizeMb,
      multiPv: request.multiPv,
      skillLevel: request.skillLevel,
      movetimeMs: request.movetimeMs,
    }, sessionId);
  }

  private sendToHost(
    payload: Record<string, unknown>,
    sessionId: string
  ): void {
    void chrome.runtime.sendMessage({
      target: 'background',
      sessionId,
      ...payload,
    }).then((response: HostResponse | undefined) => {
      if (response?.ok === false) {
        this.handleHostError(new Error(response.error ?? 'Engine host request failed'), sessionId);
      }
    }).catch((error: unknown) => this.handleHostError(error, sessionId));
  }

  private handleHostError(error: unknown, failedSessionId: string | null): void {
    if (
      failedSessionId === null ||
      failedSessionId !== this.sessionId ||
      !this.initialized
    ) return;
    const normalizedError = this.normalizeError(error);
    console.error('[EngineService] Engine host error:', normalizedError);
    this.hostReady = false;

    // The offscreen host already retries a crashed worker. One fresh session also
    // recovers transport/offscreen failures without asking the user to Stop/Start.
    if (!this.recoveryAttempted) {
      this.recoveryAttempted = true;
      this.recoverHost(failedSessionId);
      return;
    }

    this.state = 'error';
    this.emit({ type: 'error', data: normalizedError });
  }

  private recoverHost(oldSessionId: string): void {
    const replay = this.latestAnalysis;
    const newSessionId = generateUUID();
    this.sessionId = newSessionId;
    this.hostReady = false;
    this.pendingAnalysis = replay;

    void chrome.runtime.sendMessage({
      target: 'background',
      type: 'engine-terminate',
      sessionId: oldSessionId,
    }).catch(() => {
      // A failed old-session cleanup cannot affect the newly generated identity.
    });

    this.createHost(newSessionId);
  }

  private resolveEffectiveCohort(): MoveCandidate[] {
    const live = [...this.candidates.values()];
    const livePv1 = this.candidates.get(1);
    const hasSameDepthAlt =
      livePv1 !== undefined &&
      live.some((c) => c.multipv !== 1 && c.depth === livePv1.depth);

    if (hasSameDepthAlt || this.completedCohort.length < 2) {
      return live;
    }

    // movetime cut off mid-iteration right after PV1 stepped to depth d+1:
    // fall back to the last complete same-depth cohort at depth d so PV2..k are never lost.
    if (livePv1 !== undefined && this.completedCohort[0].depth >= livePv1.depth - 1) {
      return this.completedCohort;
    }
    return live;
  }

  private handleBestMove(message: string, requestId: number): void {
    if (requestId !== this.activeRequestId) return;
    const stockfishBestMove = message.split(/\s+/)[1];
    const effectiveCohort = this.resolveEffectiveCohort();

    let selectedMove = stockfishBestMove;
    let selectedScore = this.currentScore;
    let selectedDepth = this.currentDepth;
    let selectedMate = this.currentMate;
    if (this.eloRating !== null) {
      const selected = selectEloMove(
        effectiveCohort,
        this.eloRating
      );
      if (selected !== null) {
        selectedMove = selected.move;
        selectedScore = selected.score;
        selectedDepth = selected.depth;
        selectedMate = selected.mate ?? null;
      }
    } else if (this.brilliantMode || this.attackMode || this.defensiveMode) {
      const selected = selectMoveForMode(
        effectiveCohort,
        this.getAssistantMode(),
        this.latestAnalysis?.fen
      );
      if (selected !== null) {
        selectedMove = selected.move;
        selectedScore = selected.score;
        selectedDepth = selected.depth;
        selectedMate = selected.mate ?? null;
      }
    }

    this.state = 'idle';
    this.activeRequestId = null;
    this.latestAnalysis = null;
    this.pendingAnalysis = null;
    this.recoveryAttempted = false;
    this.lastCandidates = effectiveCohort;
    this.candidates.clear();
    this.completedCohort = [];

    if (!selectedMove || !UCI_MOVE_PATTERN.test(selectedMove)) return;

    this.currentBestMove = selectedMove;
    this.currentScore = selectedScore;
    this.currentDepth = selectedDepth;
    this.currentMate = selectedMate;
    this.emit({
      type: 'bestmove',
      data: {
        bestMove: selectedMove,
        score: selectedScore,
        depth: selectedDepth,
        pv: [selectedMove],
      },
    });
  }

  private handleInfo(message: string): void {
    const centipawnMatch = message.match(/score cp (-?\d+)/);
    const mateMatch = message.match(/score mate (-?\d+)/);
    const depthMatch = message.match(/depth (\d+)/);
    const multiPvMatch = message.match(/multipv (\d+)/);
    const pvMatch = message.match(/ pv ([a-h][1-8][a-h][1-8](?:[qrbn])?)/);

    if (!depthMatch || !pvMatch || (!centipawnMatch && !mateMatch)) return;
    if ((this.brilliantMode || this.attackMode || this.defensiveMode) && /\b(?:lowerbound|upperbound)\b/.test(message)) return;

    const score = centipawnMatch
      ? Number.parseInt(centipawnMatch[1], 10)
      : Math.sign(Number.parseInt(mateMatch![1], 10)) * 100_000;
    const depth = Number.parseInt(depthMatch[1], 10);
    const move = pvMatch[1];
    const pv = message.slice(message.indexOf(' pv ') + 4).trim().split(/\s+/)
      .filter((token) => UCI_MOVE_PATTERN.test(token));
    const multiPv = multiPvMatch ? Number.parseInt(multiPvMatch[1], 10) : 1;
    const mate = mateMatch ? Number.parseInt(mateMatch[1], 10) : null;

    const previousCandidate = this.candidates.get(multiPv);
    if (
      previousCandidate === undefined ||
      depth >= previousCandidate.depth
    ) {
      this.candidates.set(multiPv, { move, score, depth, multipv: multiPv, mate, pv });
      const liveValues = [...this.candidates.values()];
      const pv1 = this.candidates.get(1);
      if (
        pv1 !== undefined &&
        liveValues.length >= 2 &&
        liveValues.every((c) => c.depth === pv1.depth)
      ) {
        this.completedCohort = liveValues.map((c) => ({ ...c }));
      }
      this.lastCandidates = this.resolveEffectiveCohort();
    }

    if (this.brilliantMode || this.attackMode || this.defensiveMode) {
      // A completed MultiPV cohort gives a stable choice; PV1 provides immediate provisional updates.
      const cohortSize = this.brilliantMode ? BRILLIANT_ENGINE_CONFIG.multiPv : 5;
      if (multiPv !== 1 && multiPv !== cohortSize) return;
      const selected = selectMoveForMode(
        this.resolveEffectiveCohort(),
        this.getAssistantMode(),
        this.latestAnalysis?.fen
      );
      if (selected !== null) {
        this.currentScore = selected.score;
        this.currentDepth = selected.depth;
        this.currentBestMove = selected.move;
        this.currentMate = selected.mate ?? null;
        this.emit({ type: 'info', data: { depth: selected.depth, score: selected.score, pv: selected.move } });
      }
      return;
    }

    // Other MultiPV lines are collected silently. Showing them as live updates
    // would make the board highlight jump between several candidate moves.
    if (multiPv !== 1) return;

    this.currentScore = score;
    this.currentDepth = depth;
    this.currentBestMove = move;
    this.currentMate = mate;
    this.emit({ type: 'info', data: { depth, score, pv: move } });
  }

  private getAssistantMode(): AssistantMode {
    if (this.brilliantMode) return 'brilliant';
    if (this.attackMode) return 'attack';
    if (this.defensiveMode) return 'defensive';
    if (this.eloRating !== null) return 'elo';
    return 'normal';
  }

  private getStyleConfig():
    | typeof BRILLIANT_ENGINE_CONFIG
    | typeof ATTACK_ENGINE_CONFIG
    | typeof DEFENSIVE_ENGINE_CONFIG
    | null {
    if (this.brilliantMode) return BRILLIANT_ENGINE_CONFIG;
    return this.attackMode ? ATTACK_ENGINE_CONFIG : this.defensiveMode ? DEFENSIVE_ENGINE_CONFIG : null;
  }

  private isValidFullFEN(fen: string): boolean {
    const [placement, turn] = fen.trim().split(/\s+/);
    if (!placement || (turn !== 'w' && turn !== 'b')) return false;

    const ranks = placement.split('/');
    if (ranks.length !== 8) return false;

    let whiteKings = 0;
    let blackKings = 0;
    for (const rank of ranks) {
      let squares = 0;
      for (const token of rank) {
        if (/^[1-8]$/.test(token)) squares += Number(token);
        else if (/^[prnbqkPRNBQK]$/.test(token)) {
          squares++;
          if (token === 'K') whiteKings++;
          if (token === 'k') blackKings++;
        } else return false;
      }
      if (squares !== 8) return false;
    }

    return whiteKings === 1 && blackKings === 1;
  }

  private normalizeError(error: unknown): Error {
    return error instanceof Error ? error : new Error(String(error));
  }

  private emit(event: EngineEvent): void {
    this.listeners.forEach((listener) => {
      try {
        listener(event);
      } catch (error) {
        console.error('[EngineService] Listener error:', error);
      }
    });
  }
}
