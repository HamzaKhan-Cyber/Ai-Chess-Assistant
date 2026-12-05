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

/** Default engine configuration */
export const DEFAULT_ENGINE_CONFIG: EngineConfig = {
  workerPath: 'engine/stockfish.js',
  defaultDepth: 15,
  autoPlayDepth: 10,
};

/** 2-Phase Brilliant (!!) Move Hunter engine settings: MultiPV 5 deep tactical search. */
export const BRILLIANT_ENGINE_CONFIG = {
  defaultDepth: 20,
  autoPlayDepth: 14,
  hashSizeMb: 256,
  multiPv: 5,
} as const;

/** Compare five engine lines for active, tactically sound attacking play. */
export const ATTACK_ENGINE_CONFIG = {
  defaultDepth: 18,
  autoPlayDepth: 10,
  hashSizeMb: 64,
  multiPv: 5,
} as const;

/** Slightly deeper quick searches for king safety and threatened-piece defense. */
export const DEFENSIVE_ENGINE_CONFIG = {
  defaultDepth: 18,
  autoPlayDepth: 12,
  hashSizeMb: 64,
  multiPv: 5,
} as const;
