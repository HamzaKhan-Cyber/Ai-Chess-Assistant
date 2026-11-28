/**
 * Dynamic Elo Rating & Skill Level Policy Engine (Phase 4).
 *
 * Translates human Elo ratings (800 - 3000+) into authentic chess skill levels.
 * Controls search depth, candidate evaluation horizons, and inaccuracy frequencies
 * so the assistant plays at the exact desired skill strength.
 */

import type { MoveCandidate, RandomSource } from './play-style';

export type EloTier =
  | 'beginner'
  | 'novice'
  | 'club'
  | 'advanced'
  | 'master'
  | 'grandmaster'
  | 'max';

export interface EloConfig {
  rating: number;
  tier: EloTier;
  label: string;
  badge: string;
  skillLevel: number;
  targetDepth: number;
  autoPlayDepth: number;
  maxLossCp: number;
  bestProbability: number;
  nearProbability: number;
  inaccuracyProbability: number;
  blunderProbability: number;
}

export const MIN_ELO = 800;
export const MAX_ELO = 3000;
export const DEFAULT_ELO = 1500;

export const ELO_PRESETS: readonly number[] = [1000, 1500, 2000, 2500, 3000];

/**
 * Return detailed configuration and tuning parameters for a given Elo rating.
 */
export function getEloConfig(rawRating: number): EloConfig {
  const rating = Number.isFinite(rawRating)
    ? Math.max(MIN_ELO, Math.min(MAX_ELO, Math.round(rawRating)))
    : DEFAULT_ELO;

  if (rating <= 1000) {
    return {
      rating,
      tier: 'beginner',
      label: 'Beginner (800 - 1000)',
      badge: `🎯 ${rating} ELO (Beginner)`,
      skillLevel: 1,
      targetDepth: 6,
      autoPlayDepth: 4,
      maxLossCp: 180,
      bestProbability: 0.40,
      nearProbability: 0.25,
      inaccuracyProbability: 0.20,
      blunderProbability: 0.15,
    };
  }

  if (rating <= 1300) {
    return {
      rating,
      tier: 'novice',
      label: 'Novice (1100 - 1300)',
      badge: `🎯 ${rating} ELO (Novice)`,
      skillLevel: 5,
      targetDepth: 8,
      autoPlayDepth: 6,
      maxLossCp: 120,
      bestProbability: 0.55,
      nearProbability: 0.25,
      inaccuracyProbability: 0.14,
      blunderProbability: 0.06,
    };
  }

  if (rating <= 1600) {
    return {
      rating,
      tier: 'club',
      label: 'Club Player (1400 - 1600)',
      badge: `🎯 ${rating} ELO (Club)`,
      skillLevel: 9,
      targetDepth: 12,
      autoPlayDepth: 8,
      maxLossCp: 85,
      bestProbability: 0.70,
      nearProbability: 0.18,
      inaccuracyProbability: 0.10,
      blunderProbability: 0.02,
    };
  }

  if (rating <= 1900) {
    return {
      rating,
      tier: 'advanced',
      label: 'Advanced (1700 - 1900)',
      badge: `🎯 ${rating} ELO (Advanced)`,
      skillLevel: 13,
      targetDepth: 15,
      autoPlayDepth: 10,
      maxLossCp: 55,
      bestProbability: 0.80,
      nearProbability: 0.14,
      inaccuracyProbability: 0.06,
      blunderProbability: 0.00,
    };
  }

  if (rating <= 2300) {
    return {
      rating,
      tier: 'master',
      label: 'Master (2000 - 2300)',
      badge: `🎯 ${rating} ELO (Master)`,
      skillLevel: 16,
      targetDepth: 18,
      autoPlayDepth: 12,
      maxLossCp: 35,
      bestProbability: 0.88,
      nearProbability: 0.09,
      inaccuracyProbability: 0.03,
      blunderProbability: 0.00,
    };
  }

  if (rating <= 2700) {
    return {
      rating,
      tier: 'grandmaster',
      label: 'Grandmaster (2400 - 2700)',
      badge: `🎯 ${rating} ELO (Grandmaster)`,
      skillLevel: 19,
      targetDepth: 20,
      autoPlayDepth: 14,
      maxLossCp: 20,
      bestProbability: 0.95,
      nearProbability: 0.05,
      inaccuracyProbability: 0.00,
      blunderProbability: 0.00,
    };
  }

  return {
    rating,
    tier: 'max',
    label: '10K God-Mode (2800+)',
    badge: `⚡ 10K ELO (God-Mode)`,
    skillLevel: 20,
    targetDepth: 22,
    autoPlayDepth: 15,
    maxLossCp: 0,
    bestProbability: 1.00,
    nearProbability: 0.00,
    inaccuracyProbability: 0.00,
    blunderProbability: 0.00,
  };
}

function nextUnit(random: RandomSource): number {
  const value = random();
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1 - Number.EPSILON, value));
}

/**
 * Select a candidate move matching the given Elo rating policy.
 */
export function selectEloMove(
  candidates: readonly MoveCandidate[],
  rating: number,
  random: RandomSource = Math.random
): MoveCandidate | null {
  const valid = candidates.filter(
    (c) => /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(c.move) &&
      Number.isFinite(c.score) && Number.isFinite(c.depth) && c.depth > 0 &&
      Number.isSafeInteger(c.multipv) && c.multipv > 0 &&
      (c.mate === null || c.mate === undefined || Number.isFinite(c.mate))
  );
  if (valid.length === 0) return null;

  const pv1 = valid.filter((c) => c.multipv === 1)
    .sort((a, b) => b.depth - a.depth)[0];
  if (pv1 === undefined) return null;
  const maxDepth = Math.max(...valid.map((c) => c.depth));
  if (pv1.depth < maxDepth - 1) return pv1;
  const fresh = valid.filter((c) => c.depth >= maxDepth - 1);
  const config = getEloConfig(rating);
  if (config.rating >= 2800) {
    return pv1;
  }

  if (config.rating >= 1500) {
    const forcedMate = fresh.find((c) => typeof c.mate === 'number' && c.mate > 0);
    if (forcedMate) return forcedMate;
    if (fresh.some((c) => typeof c.mate === 'number')) return pv1;
  }

  const roll = nextUnit(random);

  // 1. Best move roll
  if (roll < config.bestProbability) {
    return pv1;
  }

  // 2. Select an alternative within the rating's permissible loss threshold
  const candidatesWithLoss = fresh.map((c) => ({
    candidate: c,
    loss: Math.max(0, pv1.score - c.score),
  }));

  const acceptable = candidatesWithLoss.filter(
    (item) => item.loss <= config.maxLossCp && item.candidate.move !== pv1.move
  );

  if (acceptable.length === 0) return pv1;

  // Roll bucket
  const remainingRoll = nextUnit(random);
  if (config.blunderProbability > 0 && remainingRoll < config.blunderProbability) {
    // Pick the most inaccurate acceptable candidate (blunder/mistake)
    acceptable.sort((a, b) => b.loss - a.loss);
    return acceptable[0].candidate;
  }

  // Otherwise pick near or reasonable inaccuracy
  const pickIndex = Math.floor(nextUnit(random) * acceptable.length);
  return acceptable[pickIndex].candidate;
}
