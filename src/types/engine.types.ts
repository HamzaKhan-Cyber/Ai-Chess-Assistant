/**
 * Engine Types - Type definitions for Stockfish engine communication
 */

import type { Depth, Score, UCIMove } from './chess.types';

/** Engine state */
export type EngineState = 'idle' | 'analyzing' | 'stopped' | 'error';

/** Engine configuration */
export interface EngineConfig {
  /** Path to Stockfish worker script */
  workerPath: string;
  /** Default analysis depth */
  defaultDepth: Depth;
  /** Analysis depth for auto-play (lower for faster response) */
  autoPlayDepth: Depth;
}

/** Engine analysis result */
export interface EngineAnalysis {
  bestMove: UCIMove | null;
  score: Score | null;
  depth: Depth;
  pv: UCIMove[]; // Principal variation
}

/** Engine info message parsed data */
export interface EngineInfoMessage {
  depth?: Depth;
  score?: Score;
  pv?: string;
  nodes?: number;
  nps?: number;
  time?: number;
}

/** Engine event types */
export type EngineEventType = 'bestmove' | 'info' | 'ready' | 'error';

/** Engine event callback */
export interface EngineEvent {
  type: EngineEventType;
  data: EngineAnalysis | EngineInfoMessage | Error | null;
}

/** Engine event listener */
export type EngineEventListener = (event: EngineEvent) => void;

/** Default engine configuration (fast sub-second NNUE search) */
export const DEFAULT_ENGINE_CONFIG: EngineConfig = {
  workerPath: 'engine/stockfish.js',
  defaultDepth: 14,
  autoPlayDepth: 10,
};

/** Strict Chess.com-calibrated Brilliant (!!) Move Hunter: fast MultiPV 3 @ Depth 16 (<= 900ms). */
export const BRILLIANT_ENGINE_CONFIG = {
  defaultDepth: 16,
  autoPlayDepth: 12,
  hashSizeMb: 64,
  multiPv: 3,
  movetimeMs: 900,
  autoMovetimeMs: 450,
} as const;

/** Compare five engine lines for fast, tactically sound attacking play (<= 800ms). */
export const ATTACK_ENGINE_CONFIG = {
  defaultDepth: 14,
  autoPlayDepth: 10,
  hashSizeMb: 64,
  multiPv: 5,
  movetimeMs: 800,
  autoMovetimeMs: 400,
} as const;

/** Fast MultiPV 5 searches for king safety and threatened-piece defense (<= 800ms). */
export const DEFENSIVE_ENGINE_CONFIG = {
  defaultDepth: 14,
  autoPlayDepth: 11,
  hashSizeMb: 64,
  multiPv: 5,
  movetimeMs: 800,
  autoMovetimeMs: 450,
} as const;
