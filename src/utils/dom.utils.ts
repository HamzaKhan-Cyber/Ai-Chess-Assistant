/**
 * DOM Utilities - Helper functions for DOM manipulation
 */

/**
 * Create an HTML element with styles
 */
export function createElement<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  styles?: Partial<CSSStyleDeclaration>,
  attributes?: Record<string, string>
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);

  if (styles) {
    Object.assign(element.style, styles);
  }

  if (attributes) {
    Object.entries(attributes).forEach(([key, value]) => {
      element.setAttribute(key, value);
    });
  }

  return element;
}

/**
 * Compute realistic screen coordinates from viewport coordinates
 */
function toScreenCoords(clientX: number, clientY: number): { screenX: number; screenY: number } {
  const offsetX = typeof window !== 'undefined' && Number.isFinite(window.screenX) ? window.screenX : 0;
  const offsetY = typeof window !== 'undefined' && Number.isFinite(window.screenY) ? window.screenY : 0;
  return {
    screenX: clientX + offsetX,
    screenY: clientY + offsetY,
  };
}

/**
 * Create a mouse event for simulation
 */
export function createMouseEvent(
  type: string,
  x: number,
  y: number,
  button: number = 0
): MouseEvent {
  const { screenX, screenY } = toScreenCoords(x, y);
  return new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    view: window,
    button,
    buttons: type === 'mousedown' ? 1 : 0,
    clientX: x,
    clientY: y,
    screenX,
    screenY,
    detail: 1,
  });
}

/**
 * Create a pointer event for simulation
 */
export function createPointerEvent(
  type: string,
  x: number,
  y: number,
  button: number = 0
): PointerEvent {
  const { screenX, screenY } = toScreenCoords(x, y);
  return new PointerEvent(type, {
    bubbles: true,
    cancelable: true,
    view: window,
    button,
    buttons: type === 'pointerdown' ? 1 : 0,
    clientX: x,
    clientY: y,
    screenX,
    screenY,
    pointerId: 1,
    width: 1,
    height: 1,
    pressure: 0.5,
    isPrimary: true,
    pointerType: 'mouse',
  });
}

/**
 * Dispatch a full click sequence on an element
 */
export function dispatchClickSequence(
  element: Element,
  x: number,
  y: number
): void {
  element.dispatchEvent(createPointerEvent('pointerdown', x, y));
  element.dispatchEvent(createMouseEvent('mousedown', x, y));
  element.dispatchEvent(createPointerEvent('pointerup', x, y));
  element.dispatchEvent(createMouseEvent('mouseup', x, y));
  // Single click event only — real browsers never fire two clicks per physical interaction.
  // Duplicate clicks cause Lichess Chessground to select → immediately deselect the piece.
  element.dispatchEvent(createMouseEvent('click', x, y));
}

export interface Point2D {
  x: number;
  y: number;
}

/**
 * Generate human-like Bézier curve points between start and end coordinates.
 * Includes natural perpendicular hand deviation and ease-in-out interpolation.
 */
export function generateBezierPath(
  startX: number,
  startY: number,
  endX: number,
  endY: number,
  steps: number = 8
): Point2D[] {
  const dx = endX - startX;
  const dy = endY - startY;
  const distance = Math.hypot(dx, dy);

  if (distance < 2 || steps <= 1) {
    return [{ x: endX, y: endY }];
  }

  // Perpendicular unit vector
  const nx = -dy / distance;
  const ny = dx / distance;

  // Random deviation simulating hand arc
  const deviation1 = (Math.random() - 0.5) * Math.min(50, distance * 0.3);
  const deviation2 = (Math.random() - 0.5) * Math.min(50, distance * 0.3);

  const p0: Point2D = { x: startX, y: startY };
  const p1: Point2D = {
    x: startX + dx * 0.25 + nx * deviation1,
    y: startY + dy * 0.25 + ny * deviation1,
  };
  const p2: Point2D = {
    x: startX + dx * 0.75 + nx * deviation2,
    y: startY + dy * 0.75 + ny * deviation2,
  };
  const p3: Point2D = { x: endX, y: endY };

  const points: Point2D[] = [];
  for (let i = 1; i <= steps; i++) {
    const rawT = i / steps;
    // Smooth ease-in-out curve
    const t = rawT * rawT * (3 - 2 * rawT);
    const oneMinusT = 1 - t;

    const x =
      oneMinusT * oneMinusT * oneMinusT * p0.x +
      3 * oneMinusT * oneMinusT * t * p1.x +
      3 * oneMinusT * t * t * p2.x +
      t * t * t * p3.x;

    const y =
      oneMinusT * oneMinusT * oneMinusT * p0.y +
      3 * oneMinusT * oneMinusT * t * p1.y +
      3 * oneMinusT * t * t * p2.y +
      t * t * t * p3.y;

    points.push({ x: Math.round(x), y: Math.round(y) });
  }

  return points;
}

/**
 * Dispatch pointer and mouse move events to simulate natural cursor movement
 */
export function dispatchMoveEvents(element: Element, x: number, y: number): void {
  element.dispatchEvent(createPointerEvent('pointermove', x, y));
  element.dispatchEvent(createMouseEvent('mousemove', x, y));
}

/**
 * Create a visual click indicator (for debugging)
 */
export function createClickIndicator(
  x: number,
  y: number,
  color: string
): void {
  const indicator = createElement('div', {
    position: 'fixed',
    width: '15px',
    height: '15px',
    background: color,
    borderRadius: '50%',
    opacity: '0.6',
    pointerEvents: 'none',
    zIndex: '9999',
    transform: 'translate(-50%, -50%)',
    transition: 'opacity 0.5s',
    boxShadow: `0 0 8px ${color}`,
    left: `${x}px`,
    top: `${y}px`,
  });

  document.body.appendChild(indicator);

  setTimeout(() => {
    indicator.style.opacity = '0';
    setTimeout(() => indicator.remove(), 500);
  }, 800);
}

/**
 * Add CSS keyframes animation to document
 */
export function addKeyframesAnimation(name: string, keyframes: string): void {
  const existingStyle = document.getElementById(`keyframes-${name}`);
  if (existingStyle) return;

  const style = document.createElement('style');
  style.id = `keyframes-${name}`;
  style.textContent = `@keyframes ${name} { ${keyframes} }`;
  document.head.appendChild(style);
}
