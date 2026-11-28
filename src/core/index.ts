/**
 * Core exports
 */

export { AnalysisManager } from './analysis.manager';
export { AutoPlayManager } from './autoplay.manager';
export {
  getAutoPlayDelayMs,
  getEloDelayMs,
  getStyleMoveFeatures,
  ATTACK_MAX_LOSS_CP,
  DEFENSIVE_MAX_LOSS_CP,
  selectMoveForMode,
} from './play-style';
export type {
  MoveCandidate,
  RandomSource,
  StyleMoveFeatures,
} from './play-style';
export {
  formatOpeningLabel,
  getOpeningByPlacement,
} from './opening-book';
export type { OpeningInfo } from './opening-book';
export {
  coordsToSquare,
  detectThreats,
  fenToGrid,
  isSquareAttackedBy,
} from './threat-radar';
export type {
  ThreatAlert,
  ThreatSeverity,
  ThreatType,
} from './threat-radar';
export {
  classifyTacticalMove,
} from './brilliant-detector';
export type {
  TacticalClassification,
} from './brilliant-detector';
export {
  DEFAULT_ELO,
  ELO_PRESETS,
  MAX_ELO,
  MIN_ELO,
  getEloConfig,
  selectEloMove,
} from './skill-level';
export type {
  EloConfig,
  EloTier,
} from './skill-level';
export {
  buildClockState,
  classifyTimeControl,
  formatClockTime,
  getAdaptiveClockDepth,
  getSmartBlitzDelay,
  parseClockText,
  scrapeClockFromDOM,
} from './time-management';
export type {
  ClockState,
} from './time-management';
