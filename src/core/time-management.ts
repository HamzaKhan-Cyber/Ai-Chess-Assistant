/**
 * Smart Clock & Blitz Time Management Engine (Phase 5).
 *
 * Scrapes and tracks remaining player clock times on Chess.com & Lichess.
 * Adapts engine search depth and move execution pacing dynamically:
 * - < 10s: Panic bullet mode (50ms - 200ms instantaneous response, never flag!)
 * - < 30s: Scramble mode (250ms - 600ms rapid pacing)
 * - > 60s: Natural human blitz pacing (1.5s - 3.5s)
 */

import type { AssistantMode } from '@/types';

import { getAutoPlayDelayMs } from './play-style';
import type { RandomSource } from './play-style';

export interface ClockState {
  playerTimeMs: number | null;
  opponentTimeMs: number | null;
  isTimeTrouble: boolean;
  isPanicTime: boolean;
  timeCategory: 'bullet' | 'blitz' | 'rapid' | 'classical' | 'unknown';
  formattedPlayerTime: string;
}

/**
 * Parse raw clock text from Chess.com or Lichess into milliseconds.
 * Supports "h:mm:ss", "m:ss", "m:ss.t", "ss.t", and "ss".
 */
export function parseClockText(raw: string): number | null {
  if (!raw || typeof raw !== 'string') return null;

  // Clean string: strip spaces, newlines, trailing 's'
  const cleaned = raw.trim().replace(/[sS]$/, '').replace(/\s+/g, '');
  if (!/^(?:\d+:){0,2}\d+(?:\.\d+)?$/.test(cleaned)) return null;

  const parts = cleaned.split(':');

  if (parts.length === 3) {
    // h:mm:ss
    const hours = Number.parseInt(parts[0], 10);
    const minutes = Number.parseInt(parts[1], 10);
    const seconds = Number.parseFloat(parts[2]);
    if (minutes >= 60 || seconds >= 60) return null;
    if (Number.isFinite(hours) && Number.isFinite(minutes) && Number.isFinite(seconds)) {
      return Math.round((hours * 3600 + minutes * 60 + seconds) * 1000);
    }
  } else if (parts.length === 2) {
    // m:ss or m:ss.t
    const minutes = Number.parseInt(parts[0], 10);
    const seconds = Number.parseFloat(parts[1]);
    if (seconds >= 60) return null;
    if (Number.isFinite(minutes) && Number.isFinite(seconds)) {
      return Math.round((minutes * 60 + seconds) * 1000);
    }
  } else if (parts.length === 1) {
    // ss or ss.t
    const seconds = Number.parseFloat(parts[0]);
    if (Number.isFinite(seconds)) {
      return Math.round(seconds * 1000);
    }
  }

  return null;
}

/**
 * Format milliseconds into clean human-readable clock string (e.g. "3:45", "0:08.4").
 */
export function formatClockTime(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms) || ms < 0) return '--:--';

  const totalSeconds = ms / 1000;
  if (totalSeconds < 10) {
    return `0:${(Math.floor(ms / 100) / 10).toFixed(1).padStart(4, '0')}`;
  }

  const minutes = Math.floor(totalSeconds / 60);
  const remainingSecs = Math.floor(totalSeconds % 60);
  const paddedSecs = remainingSecs < 10 ? `0${remainingSecs}` : `${remainingSecs}`;

  return `${minutes}:${paddedSecs}`;
}

/**
 * Classify time control category based on clock time.
 */
export function classifyTimeControl(
  ms: number | null
): 'bullet' | 'blitz' | 'rapid' | 'classical' | 'unknown' {
  if (ms === null) return 'unknown';
  if (ms <= 120_000) return 'bullet';      // <= 2 minutes
  if (ms <= 600_000) return 'blitz';       // <= 10 minutes
  if (ms <= 1_800_000) return 'rapid';     // <= 30 minutes
  return 'classical';
}

/**
 * Build a structured ClockState given raw milliseconds.
 */
export function buildClockState(
  playerMs: number | null,
  opponentMs: number | null = null
): ClockState {
  const isPanicTime = playerMs !== null && playerMs > 0 && playerMs < 10_000;
  const isTimeTrouble = playerMs !== null && playerMs > 0 && playerMs < 30_000;
  const timeCategory = classifyTimeControl(playerMs);
  const formattedPlayerTime = formatClockTime(playerMs);

  return {
    playerTimeMs: playerMs,
    opponentTimeMs: opponentMs,
    isTimeTrouble,
    isPanicTime,
    timeCategory,
    formattedPlayerTime,
  };
}

/**
 * Calculate adaptive dynamic blitz delay based on remaining clock time.
 */
export function getSmartBlitzDelay(
  clock: ClockState | null,
  mode: AssistantMode,
  isTacticalDanger: boolean = false,
  random: RandomSource = Math.random
): number {
  if (!clock || clock.playerTimeMs === null || clock.playerTimeMs <= 0) {
    return getAutoPlayDelayMs(mode, random);
  }

  const unit = (): number => {
    const v = random();
    return Number.isFinite(v) ? Math.max(0, Math.min(1 - Number.EPSILON, v)) : 0;
  };

  // 1. Extreme Panic (< 10 seconds): Move instantly to avoid flagging
  if (clock.isPanicTime) {
    return Math.round(50 + unit() * 150); // 50ms - 200ms
  }

  // 2. Severe Time Trouble (10s - 30s): Quick scramble pacing
  if (clock.isTimeTrouble) {
    return Math.round(250 + unit() * 350); // 250ms - 600ms
  }

  // 3. Fast Blitz Pacing (30s - 90s)
  if (clock.playerTimeMs <= 90_000) {
    const base = isTacticalDanger ? 1_200 : 800;
    const spread = isTacticalDanger ? 1_000 : 800;
    return Math.round(base + unit() * spread); // 800ms - 2200ms
  }

  // 4. Comfortable Time (> 90s)
  const base = isTacticalDanger ? 2_200 : 1_400;
  const spread = isTacticalDanger ? 2_000 : 1_600;
  return Math.round(base + unit() * spread); // 1400ms - 4200ms
}

/**
 * Determine dynamic depth cap during time trouble to guarantee rapid calculation.
 */
export function getAdaptiveClockDepth(
  clock: ClockState | null,
  standardDepth: number
): number {
  if (!clock || clock.playerTimeMs === null) return standardDepth;

  if (clock.isPanicTime) {
    return Math.min(6, standardDepth); // Depth 6 computes in < 25ms
  }

  if (clock.isTimeTrouble) {
    return Math.min(10, standardDepth); // Depth 10 computes in < 80ms
  }

  return standardDepth;
}

/**
 * Scrape clock elements from the active webpage DOM (Chess.com & Lichess).
 */
export function scrapeClockFromDOM(
  platform: 'chess.com' | 'lichess',
  isFlipped: boolean,
  playerColor: string,
  doc?: { querySelector: (selector: string) => Element | null; querySelectorAll: (selector: string) => NodeListOf<Element> | Element[] }
): ClockState {
  const root = doc ?? (typeof document !== 'undefined' ? document : null);
  if (!root) {
    return buildClockState(null, null);
  }

  let bottomText: string | null = null;
  let topText: string | null = null;

  if (platform === 'lichess') {
    const bottomEl = root.querySelector('.rclock-bottom .time, .clock_bottom .time, .rclock-bottom, .clock_bottom');
    const topEl = root.querySelector('.rclock-top .time, .clock_top .time, .rclock-top, .clock_top');
    bottomText = bottomEl?.textContent ?? null;
    topText = topEl?.textContent ?? null;
  } else {
    // Chess.com
    const bottomEl = root.querySelector('.clock-bottom, .player-bottom .clock-component, [data-cy="clock-bottom"], .board-layout-player.bottom .clock-component');
    const topEl = root.querySelector('.clock-top, .player-top .clock-component, [data-cy="clock-top"], .board-layout-player.top .clock-component');
    bottomText = bottomEl?.textContent ?? null;
    topText = topEl?.textContent ?? null;

    if (!bottomText && !topText) {
      const clocks = root.querySelectorAll('.clock-component, .clock-player-turn');
      const clockList = Array.from(clocks);
      if (clockList.length >= 2) {
        topText = clockList[0]?.textContent ?? null;
        bottomText = clockList[1]?.textContent ?? null;
      } else if (clockList.length === 1) {
        bottomText = clockList[0]?.textContent ?? null;
      }
    }
  }

  const bottomMs = bottomText ? parseClockText(bottomText) : null;
  const topMs = topText ? parseClockText(topText) : null;

  // Bottom is user's perspective if not flipped, or opponent's side if flipped
  const isPlayerBottom = isFlipped ? playerColor === 'b' : playerColor === 'w';
  const playerMs = isPlayerBottom ? bottomMs : topMs;
  const opponentMs = isPlayerBottom ? topMs : bottomMs;

  return buildClockState(playerMs, opponentMs);
}
