// Native timestamps are monotonic milliseconds. A delayed JS timer must never turn
// a hold into a tap. A pending press owns its local recording until the last key is up.
export const holdMilliseconds = 600;
function scheduleTimer(fn, delay) {
  const timer = setTimeout(fn, delay);
  return () => clearTimeout(timer);
}
export function createFnGestures({
  busy,
  start,
  select,
  accept,
  discard,
  finish,
  guide,
  schedule = scheduleTimer,
}) {
  let pending,
    showing = false,
    unschedule,
    lastStart = -Infinity;
  function clear() {
    unschedule?.();
    unschedule = undefined;
    const press = pending;
    pending = undefined;
    return press;
  }
  function reset() {
    const press = clear();
    if (press) discard(press);
    if (showing) guide(false);
    showing = false;
    lastStart = -Infinity;
  }
  function handle({ edge, mode, at = performance.now() }) {
    if (edge === 'reset' || edge === 'discard' || edge === 'cancel') return reset();
    if (edge === 'begin') {
      if (pending || showing) return;
      if (busy()) {
        if (at - lastStart >= 300) {
          lastStart = -Infinity;
          finish();
        }
        return;
      }
      lastStart = at;
      const press = (pending = { mode, at, accepted: false });
      unschedule = schedule(() => {
        if (pending !== press) return;
        discard(clear());
        showing = true;
        guide(true);
      }, holdMilliseconds);
      start(press);
      return;
    }
    if (edge === 'select' && pending && mode !== pending.mode) {
      pending.mode = mode;
      select(pending);
      return;
    }
    if (edge !== 'release') return;
    if (showing) return reset();
    const press = clear();
    if (!press) return;
    if (at < press.at || at - press.at >= holdMilliseconds || press.mode !== mode) return discard(press);
    press.accepted = true;
    accept(press);
  }
  return { handle, reset };
}
