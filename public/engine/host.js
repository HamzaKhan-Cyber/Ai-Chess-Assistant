(() => {
  'use strict';

  const engines = new Map();
  const terminatedSessions = new Set();
  const MAX_RESTART_ATTEMPTS = 2;
  const STOP_TIMEOUT_MS = 1500;
  const READY_TIMEOUT_MS = 8000;

  const send = (sessionId, type, message, requestId) => {
    try {
      const delivery = chrome.runtime.sendMessage({
        target: 'background',
        type: 'engine-event',
        sessionId,
        eventType: type,
        message,
        requestId,
      });
      if (delivery && typeof delivery.catch === 'function') delivery.catch(() => {});
    } catch {
      // The extension may be unloading; there is no remaining recipient to notify.
    }
  };

  const isCurrent = (record, worker) => (
    !record.disposed &&
    record.worker === worker &&
    engines.get(record.sessionId) === record
  );

  const clearStopTimer = (record) => {
    if (record.stopTimer !== null) {
      clearTimeout(record.stopTimer);
      record.stopTimer = null;
    }
  };

  const clearReadyTimer = (record) => {
    if (record.readyTimer !== null) {
      clearTimeout(record.readyTimer);
      record.readyTimer = null;
    }
  };

  const disposeRecord = (record) => {
    record.disposed = true;
    clearStopTimer(record);
    clearReadyTimer(record);
    try {
      record.worker?.terminate();
    } catch {
      // A worker which has already crashed can safely be treated as terminated.
    }
  };

  const normalizeAnalysis = (message) => {
    if (
      typeof message.requestId !== 'number' ||
      !Number.isSafeInteger(message.requestId) ||
      typeof message.fen !== 'string' ||
      message.fen.length === 0
    ) {
      return null;
    }

    const requestedDepth = Number(message.depth);
    const requestedHash = Number(message.hashSizeMb);
    const requestedMultiPv = Number(message.multiPv);
    const requestedSkillLevel = Number(message.skillLevel);
    const requestedMovetime = Number(message.movetimeMs);
    return {
      requestId: message.requestId,
      fen: message.fen,
      depth: Number.isFinite(requestedDepth)
        ? Math.max(1, Math.min(99, Math.trunc(requestedDepth)))
        : 14,
      hashSizeMb: Number.isFinite(requestedHash)
        ? Math.max(1, Math.min(512, Math.trunc(requestedHash)))
        : 32,
      multiPv: Number.isFinite(requestedMultiPv)
        ? Math.max(1, Math.min(5, Math.trunc(requestedMultiPv)))
        : 1,
      skillLevel: Number.isFinite(requestedSkillLevel)
        ? Math.max(0, Math.min(20, Math.trunc(requestedSkillLevel)))
        : 20,
      movetimeMs:
        Number.isFinite(requestedMovetime) && requestedMovetime > 0
          ? Math.max(50, Math.min(10000, Math.trunc(requestedMovetime)))
          : null,
      cancelled: false,
    };
  };

  const startPendingAnalysis = (record) => {
    if (!record.ready || record.active || !record.pending || record.disposed) return;

    const request = record.pending;
    record.pending = null;
    record.active = request;
    record.stopping = false;

    try {
      if (record.appliedSkillLevel !== request.skillLevel) {
        record.worker.postMessage(`setoption name Skill Level value ${request.skillLevel}`);
        record.appliedSkillLevel = request.skillLevel;
      }
      if (record.appliedMultiPv !== request.multiPv) {
        record.worker.postMessage(`setoption name MultiPV value ${request.multiPv}`);
        record.appliedMultiPv = request.multiPv;
      }
      if (record.appliedHashSizeMb !== request.hashSizeMb) {
        record.worker.postMessage(`setoption name Hash value ${request.hashSizeMb}`);
        record.appliedHashSizeMb = request.hashSizeMb;
      }

      record.worker.postMessage(`position fen ${request.fen}`);
      const goCmd =
        request.movetimeMs !== null
          ? `go depth ${request.depth} movetime ${request.movetimeMs}`
          : `go depth ${request.depth}`;
      record.worker.postMessage(goCmd);
    } catch (error) {
      record.restart?.(error instanceof Error ? error.message : String(error));
    }
  };

  const createEngine = (
    sessionId,
    replayRequest = null,
    restartAttempts = 0,
    lastGeneration = 0
  ) => {
    if (terminatedSessions.has(sessionId)) return;

    const previous = engines.get(sessionId);
    if (previous) disposeRecord(previous);

    const record = {
      sessionId,
      worker: null,
      ready: false,
      active: null,
      pending: replayRequest,
      latest: replayRequest,
      stopping: false,
      stopTimer: null,
      readyTimer: null,
      appliedMultiPv: null,
      appliedHashSizeMb: null,
      appliedSkillLevel: 20,
      lastGeneration,
      restartAttempts,
      disposed: false,
      restart: null,
    };

    let worker;
    try {
      worker = new Worker('stockfish.js');
    } catch (error) {
      send(
        sessionId,
        'error',
        error instanceof Error ? error.message : String(error)
      );
      return;
    }

    record.worker = worker;
    engines.set(sessionId, record);

    const restart = (reason) => {
      if (!isCurrent(record, worker)) return;

      const replay = record.pending ?? (
        record.active && !record.active.cancelled ? record.active : record.latest
      );
      if (record.restartAttempts >= MAX_RESTART_ATTEMPTS) {
        disposeRecord(record);
        engines.delete(sessionId);
        send(sessionId, 'error', reason || 'Stockfish worker error');
        return;
      }

      disposeRecord(record);
      createEngine(
        sessionId,
        replay,
        record.restartAttempts + 1,
        record.lastGeneration
      );
    };

    record.restart = restart;

    worker.addEventListener('message', (event) => {
      if (!isCurrent(record, worker)) return;
      const output = event.data;

      if (output === 'readyok' && !record.ready) {
        record.ready = true;
        clearReadyTimer(record);
        send(sessionId, 'ready');
        startPendingAnalysis(record);
        return;
      }

      if (typeof output !== 'string') return;

      if (output.startsWith('bestmove')) {
        const completed = record.active;
        clearStopTimer(record);
        record.restartAttempts = 0;
        record.active = null;
        record.stopping = false;

        if (
          completed &&
          !completed.cancelled &&
          record.latest?.requestId === completed.requestId
        ) {
          send(sessionId, 'message', output, completed.requestId);
          if (!record.pending) record.latest = null;
        }

        startPendingAnalysis(record);
        return;
      }

      const active = record.active;
      if (
        active &&
        !active.cancelled &&
        record.latest?.requestId === active.requestId
      ) {
        send(sessionId, 'message', output, active.requestId);
      }
    });

    const handleWorkerError = (event) => {
      if (!isCurrent(record, worker)) return;
      const details = [event?.message, event?.filename, event?.lineno && `line ${event.lineno}`]
        .filter(Boolean)
        .join(' | ');
      restart(details || 'Stockfish worker error');
    };

    worker.addEventListener('error', handleWorkerError);
    worker.addEventListener('messageerror', handleWorkerError);

    try {
      worker.postMessage('uci');
      worker.postMessage('isready');
      record.readyTimer = setTimeout(() => {
        if (!record.disposed && !record.ready) {
          restart('Stockfish engine initialization timed out');
        }
      }, READY_TIMEOUT_MS);
    } catch (error) {
      restart(error instanceof Error ? error.message : String(error));
    }
  };

  const armStopTimeout = (record) => {
    clearStopTimer(record);
    record.stopTimer = setTimeout(() => {
      if (!record.disposed && record.active) {
        record.restart?.('Stockfish did not stop in time');
      }
    }, STOP_TIMEOUT_MS);
  };

  const requestStop = (record) => {
    record.latest = null;
    record.pending = null;
    if (!record.active) return;

    record.active.cancelled = true;
    if (record.stopping) return;
    record.stopping = true;

    try {
      record.worker.postMessage('stop');
      armStopTimeout(record);
    } catch (error) {
      record.restart?.(error instanceof Error ? error.message : String(error));
    }
  };

  const queueAnalysis = (record, request) => {
    record.latest = request;
    record.pending = request;

    if (!record.active) {
      startPendingAnalysis(record);
      return;
    }

    record.active.cancelled = true;
    if (record.stopping) return;
    record.stopping = true;

    try {
      record.worker.postMessage('stop');
      armStopTimeout(record);
    } catch (error) {
      record.restart?.(error instanceof Error ? error.message : String(error));
    }
  };

  const rememberTerminatedSession = (sessionId) => {
    terminatedSessions.add(sessionId);
    if (terminatedSessions.size <= 500) return;
    const oldest = terminatedSessions.values().next().value;
    if (oldest) terminatedSessions.delete(oldest);
  };

  chrome.runtime.onMessage.addListener((message) => {
    if (!message || message.target !== 'offscreen') return;
    const sessionId = message.sessionId;
    if (typeof sessionId !== 'string') return;

    try {
      if (message.type === 'engine-create') {
        if (!terminatedSessions.has(sessionId)) createEngine(sessionId);
      } else if (message.type === 'engine-analyze') {
        const record = engines.get(sessionId);
        const request = normalizeAnalysis(message);
        if (!record) {
          send(sessionId, 'error', 'Engine session is unavailable');
          return;
        }
        if (record && request && request.requestId > record.lastGeneration) {
          record.lastGeneration = request.requestId;
          queueAnalysis(record, request);
        }
      } else if (message.type === 'engine-stop') {
        const record = engines.get(sessionId);
        const generation = Number(message.generation);
        if (
          record &&
          Number.isSafeInteger(generation) &&
          generation > record.lastGeneration
        ) {
          record.lastGeneration = generation;
          requestStop(record);
        }
      } else if (message.type === 'engine-terminate') {
        rememberTerminatedSession(sessionId);
        const record = engines.get(sessionId);
        if (record) disposeRecord(record);
        engines.delete(sessionId);
      }
    } catch (error) {
      send(sessionId, 'error', error instanceof Error ? error.message : String(error));
    }
  });
})();
