/**
 * Panel Component - Compact draggable UI panel for the chess assistant
 */

import type { ClockState, OpeningInfo, ThreatAlert } from '@/core';
import { formatOpeningLabel, getEloConfig } from '@/core';
import type { AnalysisEntry, ColorSelectionCallback, PlayerColor, Score } from '@/types';
import { createElement } from '@/utils';
import { getMoveRating, getMoveRatingClass, scoreToPercentage } from '@/utils/chess.utils';

const PANEL_ID = 'chess-assistant-panel';

interface PanelCallbacks {
  onActivate: () => void;
  onDeactivate: () => void;
  onColorSelect: ColorSelectionCallback;
  onAutoPlayToggle: (active: boolean) => void;
  onPowerModeToggle: (active: boolean) => void;
  onAttackModeToggle: (active: boolean) => void;
  onDefensiveModeToggle: (active: boolean) => void;
  onGhostModeToggle?: (active: boolean) => void;
  onPanicToggle?: (hidden: boolean) => void;
  onArrowToggle?: (active: boolean) => void;
  onEloChange?: (rating: number | null) => void;
}

/**
 * Chess Assistant Panel - Compact & Draggable
 */
export class PanelComponent {
  private hostElement: HTMLElement | null = null;
  private shadow: ShadowRoot | null = null;
  private panel: HTMLElement | null = null;
  private callbacks: PanelCallbacks;
  private isAutoPlayActive = false;
  private isPowerModeActive = false;
  private isAttackModeActive = false;
  private isDefensiveModeActive = false;
  private isEloModeActive = false;
  private currentEloRating = 1500;
  private isGhostModeActive = true;
  private isArrowsActive = false;
  private isPanicHidden = false;
  private isDragging = false;
  private dragOffset = { x: 0, y: 0 };
  private hasDragged = false;
  private keydownHandler: ((e: KeyboardEvent) => void) | null = null;
  private mouseMoveHandler: ((e: MouseEvent) => void) | null = null;
  private mouseUpHandler: (() => void) | null = null;

  constructor(callbacks: PanelCallbacks) {
    this.callbacks = callbacks;
  }

  private getEl<T extends HTMLElement = HTMLElement>(id: string): T | null {
    if (this.shadow) {
      return this.shadow.querySelector<T>(`#${id}`);
    }
    if (this.panel) {
      return this.panel.querySelector<T>(`#${id}`);
    }
    return document.getElementById(id) as T | null;
  }

  public create(): void {
    if (this.hostElement || document.getElementById('ca-host') || document.getElementById(PANEL_ID)) return;

    this.hostElement = document.createElement('div');
    this.hostElement.id = 'ca-host';
    this.hostElement.style.cssText = 'all: initial !important; position: static !important;';

    // Closed shadow DOM encapsulates extension UI completely from page DOM scans
    if (typeof this.hostElement.attachShadow === 'function') {
      try {
        this.shadow = this.hostElement.attachShadow({ mode: 'closed' });
      } catch {
        this.shadow = null;
      }
    }

    this.injectStyles();
    this.panel = this.createPanel();
    if (this.shadow) {
      this.shadow.appendChild(this.panel);
    } else {
      this.hostElement.appendChild(this.panel);
    }
    document.body.appendChild(this.hostElement);
    this.setupDragListeners();

    // Panic / Boss shortcut: Ctrl + Shift + H
    this.keydownHandler = (e: KeyboardEvent): void => {
      if (e.ctrlKey && e.shiftKey && (e.key === 'H' || e.key === 'h')) {
        e.preventDefault();
        this.togglePanic();
      }
    };
    window.addEventListener('keydown', this.keydownHandler);
  }

  public destroy(): void {
    if (this.keydownHandler) {
      window.removeEventListener('keydown', this.keydownHandler);
      this.keydownHandler = null;
    }
    if (this.mouseMoveHandler) document.removeEventListener('mousemove', this.mouseMoveHandler);
    if (this.mouseUpHandler) document.removeEventListener('mouseup', this.mouseUpHandler);
    this.panel?.remove();
    this.hostElement?.remove();
    this.panel = null;
    this.hostElement = null;
    this.shadow = null;
  }

  public togglePanic(): boolean {
    this.isPanicHidden = !this.isPanicHidden;
    const target = this.hostElement ?? this.panel;
    if (target) {
      target.style.display = this.isPanicHidden ? 'none' : 'block';
    }
    this.callbacks.onPanicToggle?.(this.isPanicHidden);
    return this.isPanicHidden;
  }

  public isPanic(): boolean {
    return this.isPanicHidden;
  }

  public isArrows(): boolean {
    return this.isArrowsActive;
  }

  public updateOpening(opening: OpeningInfo | null): void {
    const el = this.getEl('ca-opening-badge');
    if (!el) return;
    const label = formatOpeningLabel(opening);
    if (label) {
      el.textContent = `📖 ${label}`;
      el.style.display = 'flex';
    } else {
      el.style.display = 'none';
    }
  }

  public updateThreat(alert: ThreatAlert | null): void {
    const el = this.getEl('ca-threat-radar');
    if (!el) return;
    if (alert) {
      el.textContent = alert.message;
      el.className = `ca-threat-radar ${alert.severity}`;
      el.style.display = 'flex';
    } else {
      el.style.display = 'none';
    }
  }

  public updateClock(clock: ClockState | null): void {
    const el = this.getEl('ca-clock-badge');
    if (!el) return;

    if (!clock || clock.playerTimeMs === null) {
      el.style.display = 'none';
      return;
    }

    el.style.display = 'flex';
    el.classList.remove('warning', 'danger');

    if (clock.isPanicTime) {
      el.classList.add('danger');
      el.textContent = `🚨 ${clock.formattedPlayerTime} | Panic Blitz (<200ms)`;
    } else if (clock.isTimeTrouble) {
      el.classList.add('warning');
      el.textContent = `⚠️ ${clock.formattedPlayerTime} | Scramble Pacing`;
    } else {
      el.textContent = `⏱️ ${clock.formattedPlayerTime} | Blitz Pacing`;
    }
  }

  public updateEloBadge(rating: number | null): void {
    if (rating === null) {
      this.isEloModeActive = false;
      const card = this.getEl('ca-elo-card');
      if (card) card.style.display = 'none';
      const btn = this.getEl('ca-elo-btn');
      if (btn) {
        btn.classList.remove('active', 'elo');
        btn.textContent = '🎯 Elo';
      }
      return;
    }

    this.currentEloRating = rating;
    const label = this.getEl('ca-elo-label');
    const slider = this.getEl<HTMLInputElement>('ca-elo-slider');
    const btn = this.getEl('ca-elo-btn');

    if (slider) slider.value = String(rating);
    const config = getEloConfig(rating);
    if (label) label.textContent = config.badge;
    if (btn && this.isEloModeActive) btn.textContent = `🎯 ${rating} Elo`;

    const pills = (this.shadow ?? this.panel ?? document).querySelectorAll('.ca-elo-pill');
    pills.forEach((p) => {
      const pillRating = Number((p as HTMLElement).dataset.elo);
      p.classList.toggle('active', pillRating === rating);
    });
  }

  public updateStatus(text: string): void {
    const el = this.getEl('ca-status');
    if (el) {
      const modes = [
        this.isAutoPlayActive ? 'Auto' : '',
        this.isAttackModeActive ? '⚔️ Attack' : '',
        this.isDefensiveModeActive ? '🛡️ Defensive' : '',
        this.isEloModeActive ? `🎯 ${this.currentEloRating}` : '',
        this.isGhostModeActive ? '👻 Ghost' : '',
      ].filter((mode) => mode !== '');
      el.textContent = modes.length > 0 ? `${text} (${modes.join(' · ')})` : text;
    }
  }

  public setAutoPlayActive(active: boolean): void {
    this.isAutoPlayActive = active;
    const button = this.getEl('ca-auto-btn');
    if (button !== null) {
      button.classList.toggle('active', active);
      button.textContent = active ? 'Stop Auto' : 'Auto';
    }
  }

  public showColorSelection(): void {
    const container = this.getEl('ca-colors');
    const btn = this.getEl('ca-main-btn');
    if (container) container.style.display = 'flex';
    if (btn) {
      btn.textContent = 'Select Color';
      (btn as HTMLButtonElement).disabled = true;
      btn.classList.add('disabled');
    }
  }

  public showActiveState(): void {
    const container = this.getEl('ca-colors');
    const btn = this.getEl('ca-main-btn');
    const actions = this.getEl('ca-actions');

    if (container) container.style.display = 'none';
    if (btn) {
      btn.textContent = 'Stop';
      (btn as HTMLButtonElement).disabled = false;
      btn.classList.remove('disabled');
      btn.classList.add('stop');
    }
    if (actions) actions.style.display = 'flex';
  }

  public showInactiveState(): void {
    const container = this.getEl('ca-colors');
    const btn = this.getEl('ca-main-btn');
    const actions = this.getEl('ca-actions');

    if (container) container.style.display = 'none';
    if (btn) {
      btn.textContent = 'Start';
      (btn as HTMLButtonElement).disabled = false;
      btn.classList.remove('disabled', 'stop');
    }
    if (actions) actions.style.display = 'none';
    this.isAutoPlayActive = false;

    const autoBtn = this.getEl('ca-auto-btn');
    if (autoBtn) {
      autoBtn.classList.remove('active');
      autoBtn.textContent = 'Auto';
    }

    this.isPowerModeActive = false;
    const powerBtn = this.getEl('ca-power-btn');
    if (powerBtn) {
      powerBtn.classList.remove('active', 'power');
      powerBtn.textContent = '⚡ 10K Power';
    }

    this.isAttackModeActive = false;
    const attackBtn = this.getEl('ca-attack-btn');
    if (attackBtn) {
      attackBtn.classList.remove('active', 'attack');
      attackBtn.textContent = '⚔️ Attack';
    }

    this.isDefensiveModeActive = false;
    const defensiveBtn = this.getEl('ca-defensive-btn');
    if (defensiveBtn) {
      defensiveBtn.classList.remove('active', 'defensive');
      defensiveBtn.textContent = '🛡️ Defensive';
    }

    this.isGhostModeActive = true;
    const ghostBtn = this.getEl('ca-ghost-btn');
    if (ghostBtn) {
      ghostBtn.classList.add('active', 'ghost');
      ghostBtn.textContent = 'Ghost ON';
    }

    this.isArrowsActive = false;
    const arrowBtn = this.getEl('ca-arrow-btn');
    if (arrowBtn) {
      arrowBtn.classList.remove('active', 'arrow');
      arrowBtn.textContent = 'Arrow';
    }

    const openingEl = this.getEl('ca-opening-badge');
    if (openingEl) openingEl.style.display = 'none';

    const clockBadge = this.getEl('ca-clock-badge');
    if (clockBadge) clockBadge.style.display = 'none';

    const eloCard = this.getEl('ca-elo-card');
    if (eloCard) eloCard.style.display = 'none';

    this.isEloModeActive = false;
    const eloBtn = this.getEl('ca-elo-btn');
    if (eloBtn) {
      eloBtn.classList.remove('active', 'elo');
      eloBtn.textContent = '🎯 Elo';
    }

    const threatEl = this.getEl('ca-threat-radar');
    if (threatEl) threatEl.style.display = 'none';
  }

  public updateHistory(history: AnalysisEntry[]): void {
    const el = this.getEl('ca-history');
    if (!el) return;

    const sorted = [...history].sort(
      (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
    );

    if (sorted.length === 0) {
      el.innerHTML = '<div class="ca-empty">No moves analyzed yet</div>';
      return;
    }

    el.innerHTML = sorted
      .slice(0, 5)
      .map((entry, i) => {
        const rating = getMoveRating(entry.score);
        const ratingClass =
          typeof getMoveRatingClass === 'function' ? getMoveRatingClass(rating) : 'ok';
        const scoreDisplay = entry.score !== null
          ? (entry.score >= 0 ? '+' : '') + (entry.score / 100).toFixed(1)
          : '?';
        return `
          <div class="ca-move ${i === 0 ? 'latest' : ''}">
            <span class="ca-move-name">${entry.move || '—'}</span>
            <span class="ca-move-score">${scoreDisplay}</span>
            <span class="ca-move-rating ${ratingClass}">${rating}</span>
          </div>
        `;
      })
      .join('');
  }

  public updateAdvantage(score: Score | null): void {
    const fill = this.getEl('ca-bar-fill');
    const label = this.getEl('ca-score-label');
    if (!fill || !label) return;

    const pct = scoreToPercentage(score);
    fill.style.width = `${pct}%`;

    if (score !== null) {
      const val = score / 100;
      label.textContent = (val >= 0 ? '+' : '') + val.toFixed(1);
      label.className = `ca-score-label ${val >= 0 ? 'white' : 'black'}`;
    } else {
      label.textContent = '0.0';
      label.className = 'ca-score-label';
    }
  }

  private injectStyles(): void {
    if (this.shadow?.querySelector('#ca-styles') || document.getElementById('ca-styles')) return;

    const style = document.createElement('style');
    style.id = 'ca-styles';
    style.textContent = `
      #${PANEL_ID} {
        position: fixed;
        top: 16px;
        right: 16px;
        width: 260px;
        background: #ffffff;
        border-radius: 12px;
        box-shadow: 0 4px 20px rgba(0,0,0,0.15), 0 0 0 1px rgba(0,0,0,0.05);
        font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
        font-size: 13px;
        color: #1a1a1a;
        z-index: 10000;
        overflow: hidden;
        user-select: none;
      }

      .ca-header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 12px 14px;
        background: #f8f9fa;
        border-bottom: 1px solid #e5e5e5;
        cursor: grab;
      }
      .ca-header:active { cursor: grabbing; }

      .ca-title {
        font-weight: 600;
        font-size: 14px;
        color: #333;
        letter-spacing: -0.2px;
      }

      .ca-header-btn {
        width: 24px;
        height: 24px;
        border: none;
        background: #e5e5e5;
        color: #666;
        border-radius: 6px;
        cursor: pointer;
        font-size: 16px;
        display: flex;
        align-items: center;
        justify-content: center;
        transition: background 0.15s;
      }
      .ca-header-btn:hover { background: #d5d5d5; }

      .ca-body {
        padding: 14px;
        display: flex;
        flex-direction: column;
        gap: 12px;
      }

      .ca-bar-container {
        position: relative;
      }
      .ca-bar {
        height: 8px;
        background: #1a1a1a;
        border-radius: 4px;
        overflow: hidden;
      }
      .ca-bar-fill {
        height: 100%;
        width: 50%;
        background: #fff;
        border: 1px solid #e0e0e0;
        border-radius: 4px;
        transition: width 0.3s ease;
      }
      .ca-score-label {
        position: absolute;
        top: -18px;
        right: 0;
        font-size: 12px;
        font-weight: 700;
        color: #666;
      }
      .ca-score-label.white { color: #16a34a; }
      .ca-score-label.black { color: #dc2626; }

      .ca-main-btn {
        width: 100%;
        padding: 10px;
        border: none;
        border-radius: 8px;
        font-weight: 600;
        font-size: 13px;
        cursor: pointer;
        background: #2563eb;
        color: #fff;
        transition: all 0.2s;
      }
      .ca-main-btn:hover { background: #1d4ed8; }
      .ca-main-btn.disabled { opacity: 0.6; cursor: not-allowed; }
      .ca-main-btn.stop { background: #dc2626; }
      .ca-main-btn.stop:hover { background: #b91c1c; }

      .ca-colors {
        display: none;
        gap: 12px;
        justify-content: center;
        padding: 8px 0;
      }
      .ca-color-btn {
        width: 52px;
        height: 52px;
        border: 2px solid #e5e5e5;
        border-radius: 10px;
        cursor: pointer;
        font-size: 26px;
        display: flex;
        align-items: center;
        justify-content: center;
        transition: all 0.2s;
        background: #fff;
      }
      .ca-color-btn:hover { border-color: #2563eb; transform: scale(1.05); }
      .ca-color-btn.white { background: #f8f8f8; }
      .ca-color-btn.black { background: #2a2a2a; color: #fff; }

      .ca-actions {
        display: none;
        gap: 8px;
        flex-wrap: wrap;
      }
      .ca-action-btn {
        flex: 1 1 40%;
        padding: 8px;
        border: 1px solid #e5e5e5;
        border-radius: 6px;
        background: #fff;
        color: #666;
        font-size: 12px;
        font-weight: 500;
        cursor: pointer;
        transition: all 0.15s;
        text-align: center;
      }
      .ca-action-btn:hover { border-color: #2563eb; color: #2563eb; }
      .ca-action-btn.active { background: #16a34a; color: #fff; border-color: #16a34a; }
      .ca-action-btn.power { background: linear-gradient(135deg, #0284c7 0%, #7c3aed 100%); color: #fff; border-color: #0284c7; box-shadow: 0 0 10px rgba(2, 132, 199, 0.6); }
      .ca-action-btn.attack { background: #ea580c; color: #fff; border-color: #ea580c; }
      .ca-action-btn.defensive { background: #0284c7; color: #fff; border-color: #0284c7; }
      .ca-action-btn.ghost { background: #475569; color: #fff; border-color: #475569; }
      .ca-action-btn.arrow { background: #059669; color: #fff; border-color: #059669; }
      .ca-action-btn.elo { background: #0284c7; color: #fff; border-color: #0284c7; }

      .ca-status {
        padding: 10px 12px;
        background: #f8f9fa;
        border-radius: 8px;
        font-size: 12px;
        color: #666;
        text-align: center;
      }

      .ca-opening-badge {
        display: none;
        align-items: center;
        gap: 6px;
        padding: 6px 10px;
        background: #f1f5f9;
        border: 1px solid #cbd5e1;
        border-radius: 6px;
        font-size: 11px;
        font-weight: 600;
        color: #1e293b;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }

      .ca-threat-radar {
        display: none;
        align-items: center;
        gap: 6px;
        padding: 7px 10px;
        border-radius: 6px;
        font-size: 11px;
        font-weight: 600;
        transition: all 0.2s;
      }
      .ca-threat-radar.safe {
        background: #f0fdf4;
        border: 1px solid #86efac;
        color: #166534;
      }
      .ca-threat-radar.warning {
        background: #fffbeb;
        border: 1px solid #fde68a;
        color: #92400e;
        animation: ca-radar-pulse 2s infinite ease-in-out;
      }
      .ca-threat-radar.danger {
        background: #fef2f2;
        border: 1px solid #fca5a5;
        color: #991b1b;
        animation: ca-radar-danger 1.2s infinite ease-in-out;
      }

      .ca-clock-badge {
        display: none;
        align-items: center;
        justify-content: center;
        gap: 6px;
        padding: 6px 10px;
        background: #f8fafc;
        border: 1px solid #cbd5e1;
        border-radius: 6px;
        font-size: 11px;
        font-weight: 600;
        color: #334155;
      }
      .ca-clock-badge.warning {
        background: #fffbeb;
        border-color: #fde68a;
        color: #b45309;
        animation: ca-radar-pulse 1.5s infinite ease-in-out;
      }
      .ca-clock-badge.danger {
        background: #fef2f2;
        border-color: #fca5a5;
        color: #b91c1c;
        animation: ca-radar-danger 0.8s infinite ease-in-out;
      }

      .ca-elo-card {
        display: none;
        flex-direction: column;
        gap: 8px;
        padding: 8px 10px;
        background: #f1f5f9;
        border: 1px solid #cbd5e1;
        border-radius: 6px;
      }
      .ca-elo-header {
        display: flex;
        justify-content: space-between;
        align-items: center;
        font-size: 11px;
        font-weight: 600;
        color: #1e293b;
      }
      .ca-elo-slider-wrap {
        display: flex;
        align-items: center;
        gap: 8px;
      }
      .ca-elo-slider {
        flex: 1;
        height: 5px;
        border-radius: 3px;
        accent-color: #0284c7;
        cursor: pointer;
      }
      .ca-elo-presets {
        display: flex;
        gap: 4px;
      }
      .ca-elo-pill {
        flex: 1;
        padding: 3px 0;
        font-size: 10px;
        font-weight: 600;
        border: 1px solid #cbd5e1;
        border-radius: 4px;
        background: #fff;
        color: #475569;
        cursor: pointer;
        text-align: center;
        transition: all 0.15s;
      }
      .ca-elo-pill:hover, .ca-elo-pill.active {
        background: #0284c7;
        color: #fff;
        border-color: #0284c7;
      }

      @keyframes ca-radar-pulse {
        0%, 100% { box-shadow: 0 0 0 0 rgba(245, 158, 11, 0); }
        50% { box-shadow: 0 0 8px 1px rgba(245, 158, 11, 0.4); }
      }
      @keyframes ca-radar-danger {
        0%, 100% { box-shadow: 0 0 0 0 rgba(239, 68, 68, 0); }
        50% { box-shadow: 0 0 10px 2px rgba(239, 68, 68, 0.5); }
      }

      .ca-history {
        max-height: 150px;
        overflow-y: auto;
        display: flex;
        flex-direction: column;
        gap: 6px;
      }
      .ca-move {
        display: flex;
        align-items: center;
        gap: 8px;
        padding: 8px 10px;
        background: #f8f9fa;
        border-radius: 6px;
        opacity: 0.6;
        transition: opacity 0.2s;
      }
      .ca-move.latest { opacity: 1; background: #f0f4ff; }
      .ca-move-name {
        font-weight: 600;
        font-family: 'SF Mono', Monaco, monospace;
        min-width: 50px;
      }
      .ca-move-score {
        color: #888;
        font-size: 11px;
        min-width: 40px;
      }
      .ca-move-rating {
        margin-left: auto;
        padding: 2px 8px;
        border-radius: 4px;
        font-size: 10px;
        font-weight: 600;
        text-transform: uppercase;
      }
      .ca-move-rating.excellent { background: #dcfce7; color: #16a34a; }
      .ca-move-rating.good { background: #dbeafe; color: #2563eb; }
      .ca-move-rating.ok { background: #fef3c7; color: #d97706; }
      .ca-move-rating.poor { background: #fee2e2; color: #dc2626; }

      .ca-empty {
        text-align: center;
        color: #999;
        padding: 16px;
        font-size: 12px;
      }

      #${PANEL_ID}.ca-collapsed { width: auto !important; box-shadow: none !important; background: transparent !important; border-radius: 4px; }
      #${PANEL_ID}.ca-collapsed .ca-body { display: none; }
      #${PANEL_ID}.ca-collapsed .ca-header { display: none; }

      .ca-mini {
        display: none;
        width: 20px;
        height: 20px;
        align-items: center;
        justify-content: center;
        cursor: grab;
        opacity: 0.5;
        transition: opacity 0.2s;
        font-size: 14px;
        font-weight: bold;
        color: #666;
        background: #fff;
        border-radius: 4px;
        box-shadow: 0 1px 4px rgba(0,0,0,0.15);
      }
      .ca-mini:hover { opacity: 0.8; }
      .ca-mini:active { cursor: grabbing; }
      #${PANEL_ID}.ca-collapsed .ca-mini { display: flex; }
    `;
    if (this.shadow) {
      this.shadow.appendChild(style);
    } else {
      document.head.appendChild(style);
    }
  }

  private createPanel(): HTMLElement {
    const panel = createElement('div', {});
    panel.id = PANEL_ID;

    panel.innerHTML = `
      <div class="ca-mini" id="ca-mini" title="Expand">+</div>
      <div class="ca-header" id="ca-header">
        <span class="ca-title">Chess Assistant</span>
        <button class="ca-header-btn" id="ca-collapse" title="Minimize">−</button>
      </div>
      <div class="ca-body">
        <div class="ca-bar-container">
          <span class="ca-score-label" id="ca-score-label">0.0</span>
          <div class="ca-bar">
            <div class="ca-bar-fill" id="ca-bar-fill"></div>
          </div>
        </div>

        <div class="ca-opening-badge" id="ca-opening-badge"></div>
        <div class="ca-clock-badge" id="ca-clock-badge"></div>

        <div class="ca-elo-card" id="ca-elo-card">
          <div class="ca-elo-header">
            <span class="ca-elo-label" id="ca-elo-label">🎯 1500 ELO (Club)</span>
          </div>
          <div class="ca-elo-slider-wrap">
            <input type="range" class="ca-elo-slider" id="ca-elo-slider" min="800" max="3000" step="100" value="1500">
          </div>
          <div class="ca-elo-presets">
            <button class="ca-elo-pill" data-elo="1000">1000</button>
            <button class="ca-elo-pill active" data-elo="1500">1500</button>
            <button class="ca-elo-pill" data-elo="2000">2000</button>
            <button class="ca-elo-pill" data-elo="2500">2500</button>
            <button class="ca-elo-pill" data-elo="3000">MAX</button>
          </div>
        </div>

        <button class="ca-main-btn" id="ca-main-btn">Start</button>

        <div class="ca-colors" id="ca-colors">
          <button class="ca-color-btn white" data-color="w">♔</button>
          <button class="ca-color-btn black" data-color="b">♚</button>
        </div>

        <div class="ca-actions" id="ca-actions">
          <button class="ca-action-btn" id="ca-auto-btn">Auto</button>
          <button class="ca-action-btn" id="ca-attack-btn" title="Attack: Active threats, checks, captures and pressure on the opponent king">⚔️ Attack</button>
          <button class="ca-action-btn" id="ca-defensive-btn" title="Defensive: King safety, protecting attacked pieces and solid positions">🛡️ Defensive</button>
          <button class="ca-action-btn active ghost" id="ca-ghost-btn" title="Ghost Mode: Minimalist stealth dots (Ctrl+Shift+H to Panic Hide)">Ghost ON</button>
          <button class="ca-action-btn" id="ca-power-btn" title="⚡ 10K ELO God-Mode: Maximum Depth 26, 256MB Hash, Brilliant (!!) Move Hunter">⚡ 10K Power</button>
          <button class="ca-action-btn" id="ca-elo-btn" title="Dynamic Elo & Skill Level (800 - 3000)">🎯 Elo</button>
          <button class="ca-action-btn" id="ca-arrow-btn" title="Dynamic visual SVG arrows on board">Arrow</button>
          <button class="ca-action-btn" id="ca-switch-btn">Switch</button>
        </div>

        <div class="ca-status" id="ca-status">Click Start to begin analysis</div>
        <div class="ca-threat-radar" id="ca-threat-radar"></div>

        <div class="ca-history" id="ca-history">
          <div class="ca-empty">No moves analyzed yet</div>
        </div>
      </div>
    `;

    this.attachEventListeners(panel);
    return panel;
  }

  private attachEventListeners(panel: HTMLElement): void {
    // Collapse
    panel.querySelector('#ca-collapse')?.addEventListener('click', (e) => {
      e.stopPropagation();
      panel.classList.add('ca-collapsed');
    });

    // Expand from mini (only if not dragged)
    panel.querySelector('#ca-mini')?.addEventListener('click', () => {
      if (!this.hasDragged) {
        panel.classList.remove('ca-collapsed');
      }
    });

    // Main button
    panel.querySelector('#ca-main-btn')?.addEventListener('click', () => {
      const btn = panel.querySelector('#ca-main-btn') as HTMLElement;
      if (btn?.classList.contains('stop')) {
        this.callbacks.onDeactivate();
      } else if (!btn?.classList.contains('disabled')) {
        this.callbacks.onActivate();
      }
    });

    // Color selection
    panel.querySelectorAll('.ca-color-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const color = (btn as HTMLElement).dataset.color as PlayerColor;
        this.callbacks.onColorSelect(color);
      });
    });

    // Auto play
    panel.querySelector('#ca-auto-btn')?.addEventListener('click', () => {
      this.isAutoPlayActive = !this.isAutoPlayActive;
      const btn = panel.querySelector('#ca-auto-btn') as HTMLElement;
      if (btn) {
        btn.classList.toggle('active', this.isAutoPlayActive);
        btn.textContent = this.isAutoPlayActive ? 'Stop Auto' : 'Auto';
      }
      if (this.isAutoPlayActive) {
        this.updateStatus('⚠️ AutoPlay ON: High detection risk! Physical mouse clicks recommended for safety.');
      }
      this.callbacks.onAutoPlayToggle(this.isAutoPlayActive);
    });

    // Analysis modes are mutually exclusive; Auto, Ghost and arrows stay independent.
    panel.querySelector('#ca-power-btn')?.addEventListener('click', () => {
      const active = !this.isPowerModeActive;
      this.setExclusiveMode(active ? 'power' : null);
      this.callbacks.onPowerModeToggle(active);
    });
    panel.querySelector('#ca-attack-btn')?.addEventListener('click', () => {
      const active = !this.isAttackModeActive;
      this.setExclusiveMode(active ? 'attack' : null);
      this.callbacks.onAttackModeToggle(active);
    });
    panel.querySelector('#ca-defensive-btn')?.addEventListener('click', () => {
      const active = !this.isDefensiveModeActive;
      this.setExclusiveMode(active ? 'defensive' : null);
      this.callbacks.onDefensiveModeToggle(active);
    });
    panel.querySelector('#ca-elo-btn')?.addEventListener('click', () => {
      const active = !this.isEloModeActive;
      this.setExclusiveMode(active ? 'elo' : null);
      this.callbacks.onEloChange?.(active ? this.currentEloRating : null);
    });

    // Elo slider input
    panel.querySelector('#ca-elo-slider')?.addEventListener('input', (e) => {
      const val = Number((e.target as HTMLInputElement).value);
      this.updateEloBadge(val);
      if (this.isEloModeActive) {
        this.callbacks.onEloChange?.(val);
      }
    });

    // Elo preset pills
    panel.querySelectorAll('.ca-elo-pill').forEach((pill) => {
      pill.addEventListener('click', () => {
        const val = Number((pill as HTMLElement).dataset.elo);
        this.updateEloBadge(val);
        if (this.isEloModeActive) {
          this.callbacks.onEloChange?.(val);
        }
      });
    });

    // Ghost mode
    panel.querySelector('#ca-ghost-btn')?.addEventListener('click', () => {
      this.isGhostModeActive = !this.isGhostModeActive;
      const btn = panel.querySelector<HTMLElement>('#ca-ghost-btn');
      btn?.classList.toggle('active', this.isGhostModeActive);
      btn?.classList.toggle('ghost', this.isGhostModeActive);
      if (btn !== null) btn.textContent = this.isGhostModeActive ? 'Ghost ON' : 'Ghost';
      if (this.isGhostModeActive && this.isArrowsActive) {
        this.isArrowsActive = false;
        const arrowBtn = panel.querySelector<HTMLElement>('#ca-arrow-btn');
        arrowBtn?.classList.remove('active', 'arrow');
        if (arrowBtn !== null) arrowBtn.textContent = 'Arrow';
        this.callbacks.onArrowToggle?.(false);
      }
      this.callbacks.onGhostModeToggle?.(this.isGhostModeActive);
    });

    // Arrow toggle
    panel.querySelector('#ca-arrow-btn')?.addEventListener('click', () => {
      this.isArrowsActive = !this.isArrowsActive;
      const btn = panel.querySelector<HTMLElement>('#ca-arrow-btn');
      btn?.classList.toggle('active', this.isArrowsActive);
      btn?.classList.toggle('arrow', this.isArrowsActive);
      if (btn !== null) btn.textContent = this.isArrowsActive ? 'Arrow ON' : 'Arrow';
      if (this.isArrowsActive && this.isGhostModeActive) {
        this.isGhostModeActive = false;
        const ghostBtn = panel.querySelector<HTMLElement>('#ca-ghost-btn');
        ghostBtn?.classList.remove('active', 'ghost');
        if (ghostBtn !== null) ghostBtn.textContent = 'Ghost';
        this.callbacks.onGhostModeToggle?.(false);
      }
      this.callbacks.onArrowToggle?.(this.isArrowsActive);
    });

    // Switch color
    panel.querySelector('#ca-switch-btn')?.addEventListener('click', () => {
      this.callbacks.onDeactivate();
      this.showColorSelection();
    });
  }

  private setExclusiveMode(mode: 'power' | 'attack' | 'defensive' | 'elo' | null): void {
    this.isPowerModeActive = mode === 'power';
    this.isAttackModeActive = mode === 'attack';
    this.isDefensiveModeActive = mode === 'defensive';
    this.isEloModeActive = mode === 'elo';
    const buttons = [
      { id: 'ca-power-btn', mode: 'power', off: '⚡ 10K Power', on: '⚡ 10K ON' },
      { id: 'ca-attack-btn', mode: 'attack', off: '⚔️ Attack', on: '⚔️ Attack ON' },
      { id: 'ca-defensive-btn', mode: 'defensive', off: '🛡️ Defensive', on: '🛡️ Defensive ON' },
      { id: 'ca-elo-btn', mode: 'elo', off: '🎯 Elo', on: '🎯 ' + this.currentEloRating + ' Elo' },
    ] as const;
    for (const item of buttons) {
      const button = this.getEl(item.id);
      if (button === null) continue;
      button.classList.toggle('active', mode === item.mode);
      button.classList.toggle(item.mode, mode === item.mode);
      button.textContent = mode === item.mode ? item.on : item.off;
    }
    const card = this.getEl('ca-elo-card');
    if (card !== null) card.style.display = this.isEloModeActive ? 'flex' : 'none';
  }

  private setupDragListeners(): void {
    const header = this.getEl('ca-header');
    const mini = this.getEl('ca-mini');
    if (!this.panel) return;

    const startDrag = (e: MouseEvent) => {
      if ((e.target as HTMLElement).closest('button')) return;
      this.isDragging = true;
      this.hasDragged = false;
      const rect = this.panel!.getBoundingClientRect();
      this.dragOffset = { x: e.clientX - rect.left, y: e.clientY - rect.top };
      this.panel!.style.transition = 'none';
      e.preventDefault();
    };

    header?.addEventListener('mousedown', startDrag);
    mini?.addEventListener('mousedown', startDrag);

    this.mouseMoveHandler = (e: MouseEvent) => {
      if (!this.isDragging || !this.panel) return;
      this.hasDragged = true;
      const x = Math.max(0, Math.min(window.innerWidth - this.panel.offsetWidth, e.clientX - this.dragOffset.x));
      const y = Math.max(0, Math.min(window.innerHeight - this.panel.offsetHeight, e.clientY - this.dragOffset.y));
      this.panel.style.left = `${x}px`;
      this.panel.style.top = `${y}px`;
      this.panel.style.right = 'auto';
    };
    document.addEventListener('mousemove', this.mouseMoveHandler);

    this.mouseUpHandler = () => {
      if (this.isDragging && this.panel) {
        this.isDragging = false;
        this.panel.style.transition = '';
      }
    };
    document.addEventListener('mouseup', this.mouseUpHandler);
  }
}
