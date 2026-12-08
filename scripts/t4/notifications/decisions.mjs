const TERMINAL_FRESHNESS_MS = 120_000;
const NOTIFICATION_DELAY_MS = { approval: 500, question: 500, completed: 5_000, failed: 500 };

export function createDecisions({
  deliver,
  now = Date.now,
  schedule = setTimeout,
  cancel = clearTimeout,
}) {
  let observations = null;
  let live = false;
  const observed = new Set();
  const candidates = new Map();

  function discard(threadId) {
    const candidate = candidates.get(threadId);
    if (candidate) cancel(candidate.timer);
    candidates.delete(threadId);
  }

  function isFresh(event) {
    return event.terminalAt === null || now() - event.terminalAt <= TERMINAL_FRESHNESS_MS;
  }

  function apply(next) {
    const baseline = observations === null;
    observations = next;
    live = true;
    for (const [threadId, candidate] of candidates) {
      if (next.get(threadId)?.key !== candidate.event.key) discard(threadId);
    }
    for (const [threadId, event] of next) {
      if (!observed.has(event.key)) {
        observed.add(event.key);
        if (!baseline && isFresh(event)) {
          candidates.set(threadId, { event, timer: undefined });
        }
      }
      const candidate = candidates.get(threadId);
      if (!candidate || candidate.timer !== undefined) continue;
      candidate.timer = schedule(() => {
        candidates.delete(threadId);
        const current = observations?.get(threadId);
        const stillRelevant = () =>
          live && observations?.get(threadId)?.key === event.key && isFresh(event);
        if (current && stillRelevant()) deliver(current, stillRelevant);
      }, NOTIFICATION_DELAY_MS[event.kind]);
    }
  }

  return {
    apply,
    disconnect() {
      live = false;
      for (const candidate of candidates.values()) {
        cancel(candidate.timer);
        candidate.timer = undefined;
      }
    },
  };
}
