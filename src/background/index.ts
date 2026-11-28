const OFFSCREEN_DOCUMENT_PATH = 'engine/host.html';
let creatingOffscreenDocument: Promise<void> | null = null;
const sessions = new Map<string, { tabId: number; frameId: number }>();

interface EngineMessage {
  target?: string;
  type?: string;
  sessionId?: string;
  eventType?: string;
  message?: string;
  requestId?: number;
  generation?: number;
  fen?: string;
  depth?: number;
  hashSizeMb?: number;
  multiPv?: number;
}

async function ensureOffscreenDocument(): Promise<void> {
  const documentUrl = chrome.runtime.getURL(OFFSCREEN_DOCUMENT_PATH);

  try {
    if (typeof chrome.offscreen?.hasDocument === 'function') {
      const hasDoc = await chrome.offscreen.hasDocument();
      if (hasDoc) return;
    } else if (typeof chrome.runtime?.getContexts === 'function') {
      const contexts = await chrome.runtime.getContexts({
        contextTypes: ['OFFSCREEN_DOCUMENT' as chrome.runtime.ContextType],
        documentUrls: [documentUrl],
      });
      if (contexts.length > 0) return;
    }
  } catch {
    // If detection check fails, continue to createDocument attempt
  }

  if (creatingOffscreenDocument) return creatingOffscreenDocument;

  creatingOffscreenDocument = chrome.offscreen.createDocument({
    url: OFFSCREEN_DOCUMENT_PATH,
    reasons: [chrome.offscreen.Reason.WORKERS],
    justification: 'Run the bundled Stockfish Web Worker outside website CSP rules.',
  }).catch((error: unknown) => {
    const msg = error instanceof Error ? error.message : String(error);
    if (!msg.toLowerCase().includes('already exists') && !msg.toLowerCase().includes('single offscreen')) {
      throw error;
    }
  });

  try {
    await creatingOffscreenDocument;
  } finally {
    creatingOffscreenDocument = null;
  }
}

chrome.runtime.onMessage.addListener((message: unknown, _sender, sendResponse) => {
  if (typeof message !== 'object' || message === null) return false;
  const data = message as EngineMessage;
  if (data.target !== 'background' || typeof data.sessionId !== 'string') return false;

  if (data.type === 'engine-event') {
    const session = sessions.get(data.sessionId);
    if (!session) return false;

    void chrome.tabs.sendMessage(
      session.tabId,
      {
        target: 'content',
        sessionId: data.sessionId,
        type: data.eventType,
        message: data.message,
        requestId: data.requestId,
      },
      { frameId: session.frameId }
    ).catch(() => {
      // The tab may have navigated or closed. Its cleanup path terminates the worker.
    });
    return false;
  }

  if (_sender.tab?.id !== undefined) {
    if (data.type === 'engine-create') {
      // A reload/navigation may prevent the old content script's pagehide message
      // from completing. Keep only one engine per tab/frame and clean the orphan.
      for (const [oldSessionId, oldSession] of sessions) {
        if (
          oldSessionId === data.sessionId ||
          oldSession.tabId !== _sender.tab.id ||
          oldSession.frameId !== (_sender.frameId ?? 0)
        ) {
          continue;
        }
        sessions.delete(oldSessionId);
        void ensureOffscreenDocument()
          .then(() => chrome.runtime.sendMessage({
            target: 'offscreen',
            type: 'engine-terminate',
            sessionId: oldSessionId,
          }))
          .catch(() => {
            // The new session still receives its own independent worker identity.
          });
      }
    }

    sessions.set(data.sessionId, {
      tabId: _sender.tab.id,
      frameId: _sender.frameId ?? 0,
    });
  }

  if (data.type === 'engine-create') {
    void ensureOffscreenDocument()
      .then(() => chrome.runtime.sendMessage({ ...data, target: 'offscreen' }))
      .then(() => sendResponse({ ok: true }))
      .catch((error: unknown) => {
        const errorMessage = error instanceof Error ? error.message : String(error);
        sendResponse({ ok: false, error: errorMessage });
      });
    return true;
  }

  if (
    data.type === 'engine-analyze' ||
    data.type === 'engine-stop' ||
    data.type === 'engine-terminate'
  ) {
    void ensureOffscreenDocument()
      .then(() => chrome.runtime.sendMessage({ ...data, target: 'offscreen' }))
      .then(() => {
        if (data.type === 'engine-terminate') sessions.delete(data.sessionId!);
        sendResponse({ ok: true });
      })
      .catch((error: unknown) => sendResponse({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      }));
    return true;
  }

  return false;
});

chrome.tabs.onRemoved.addListener((tabId) => {
  for (const [sessionId, session] of sessions) {
    if (session.tabId !== tabId) continue;
    sessions.delete(sessionId);
    void ensureOffscreenDocument()
      .then(() => chrome.runtime.sendMessage({
        target: 'offscreen',
        type: 'engine-terminate',
        sessionId,
      }))
      .catch(() => {
        // Nothing remains to notify when the owning tab has already gone away.
      });
  }
});

// ── CDP Trusted Click support for Lichess ──────────────────────────────────
// Lichess's Chessground checks `e.isTrusted` and silently rejects synthetic
// DOM events. The only way to generate browser-trusted mouse interactions is
// through Chrome DevTools Protocol's Input.dispatchMouseEvent, which goes
// through the browser's compositor pipeline and produces events with
// isTrusted === true.
//
// The content script sends 'cdp-click' messages here, and this handler
// attaches the debugger just long enough to fire the events, then detaches.

const cdpAttachedTabs = new Set<number>();
const cdpQueues = new Map<number, Promise<void>>();
const cdpDetachTimers = new Map<number, ReturnType<typeof setTimeout>>();
const cdpDetaching = new Map<number, Promise<void>>();

async function ensureDebuggerAttached(tabId: number): Promise<void> {
  await cdpDetaching.get(tabId);
  if (cdpAttachedTabs.has(tabId)) return;
  await chrome.debugger.attach({ tabId }, '1.3');
  cdpAttachedTabs.add(tabId);
}

function detachDebuggerLater(tabId: number): void {
  const previousTimer = cdpDetachTimers.get(tabId);
  if (previousTimer !== undefined) clearTimeout(previousTimer);
  const timer = setTimeout(() => {
    cdpDetachTimers.delete(tabId);
    if (cdpQueues.has(tabId)) return;
    if (!cdpAttachedTabs.has(tabId)) return;
    cdpAttachedTabs.delete(tabId);
    const detaching = chrome.debugger.detach({ tabId }).catch(() => {}).finally(() => {
      if (cdpDetaching.get(tabId) === detaching) cdpDetaching.delete(tabId);
    });
    cdpDetaching.set(tabId, detaching);
  }, 500);
  cdpDetachTimers.set(tabId, timer);
}

// Clean up when debugger is detached (by user or Chrome)
chrome.debugger.onDetach.addListener((source) => {
  if (source.tabId !== undefined) {
    cdpAttachedTabs.delete(source.tabId);
    const timer = cdpDetachTimers.get(source.tabId);
    if (timer !== undefined) clearTimeout(timer);
    cdpDetachTimers.delete(source.tabId);
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  const timer = cdpDetachTimers.get(tabId);
  if (timer !== undefined) clearTimeout(timer);
  cdpDetachTimers.delete(tabId);
  cdpAttachedTabs.delete(tabId);
  cdpQueues.delete(tabId);
});

interface CdpClickMessage {
  target: 'background';
  type: 'cdp-click';
  x: number;
  y: number;
}

interface CdpMoveMessage {
  target: 'background';
  type: 'cdp-move';
  x: number;
  y: number;
}

chrome.runtime.onMessage.addListener((message: unknown, sender, sendResponse) => {
  if (typeof message !== 'object' || message === null) return false;
  const data = message as CdpClickMessage | CdpMoveMessage;
  if (data.target !== 'background') return false;

  if (data.type !== 'cdp-click' && data.type !== 'cdp-move') return false;
  const tabId = sender.tab?.id;
  if (typeof tabId !== 'number' || !Number.isSafeInteger(tabId) || tabId < 0 ||
      !Number.isFinite(data.x) || !Number.isFinite(data.y) ||
      data.x < 0 || data.y < 0) {
    sendResponse({ ok: false, error: 'Invalid tab or click coordinates' });
    return false;
  }
  const timer = cdpDetachTimers.get(tabId);
  if (timer !== undefined) clearTimeout(timer);
  cdpDetachTimers.delete(tabId);

  // A tab has one mouse. Serialize attachment, movements and complete clicks.
  const previous = cdpQueues.get(tabId) ?? Promise.resolve();
  const operation = previous.catch(() => {}).then(async (): Promise<void> => {
    let mousePressed = false;
    try {
      await ensureDebuggerAttached(tabId);
      if (data.type === 'cdp-click') {
        await chrome.debugger.sendCommand({ tabId }, 'Input.dispatchMouseEvent', {
          type: 'mousePressed', x: data.x, y: data.y, button: 'left', buttons: 1, clickCount: 1,
        });
        mousePressed = true;
        await chrome.debugger.sendCommand({ tabId }, 'Input.dispatchMouseEvent', {
          type: 'mouseReleased', x: data.x, y: data.y, button: 'left', buttons: 0, clickCount: 1,
        });
        mousePressed = false;
      } else {
        await chrome.debugger.sendCommand({ tabId }, 'Input.dispatchMouseEvent', {
          type: 'mouseMoved', x: data.x, y: data.y, button: 'none', buttons: 0,
        });
      }
      sendResponse({ ok: true });
    } catch (err) {
      if (mousePressed) {
        await chrome.debugger.sendCommand({ tabId }, 'Input.dispatchMouseEvent', {
          type: 'mouseReleased', x: data.x, y: data.y, button: 'left', buttons: 0,
        }).catch(() => {});
      }
      sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });
  cdpQueues.set(tabId, operation);
  void operation.finally(() => {
    if (cdpQueues.get(tabId) !== operation) return;
    cdpQueues.delete(tabId);
    detachDebuggerLater(tabId);
  }).catch(() => {
    // A closed message port must not leave an unhandled rejected cleanup promise.
  });
  return true;
});
