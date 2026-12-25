import { capsuleSurface } from '../../src/capsule-state.mjs';

export const RELEASE_MS = 900;
export const COMMIT_MS = 410;
export const UNDO_MS = 8000;

function target(next) {
  const surface = capsuleSurface(next);
  if (surface === 'hidden') return 'hidden';
  if (next.finalizing && surface === 'progress') return 'commit';
  switch (next.phase) {
    case 'starting':
    case 'recording':
      return 'live';
    case 'stopping':
    case 'transcribing':
      return 'transcribe';
    case 'refining':
      return 'refine';
    case 'idle':
      return 'idle';
    default:
      return surface;
  }
}

// The visual timeline never delays a state change in the recorder. A single
// release spans stopping, upload and recognition, even if they happen together.
export function createTimeline() {
  let phase = 'hidden',
    prev = 'hidden',
    mode = 'dictate',
    started = 0,
    released = null,
    entered = 0,
    cancelled = null;
  function set(next, now) {
    const goal = target(next);
    if (next.phase === 'cancelled') cancelled ??= now;
    else cancelled = null;
    if (goal === 'live') {
      if (phase !== 'live') started = now;
      released = null;
    } else if (['transcribe', 'refine', 'commit'].includes(goal)) {
      if (phase === 'live') released = now;
    } else released = null;
    if (phase !== goal) {
      prev = phase;
      entered = now;
      phase = goal;
    }
    mode = next.mode || 'dictate';
  }
  function frame(now, reduced = false) {
    const end = released === null ? null : released + RELEASE_MS;
    const stopping = !reduced && end !== null && now < end;
    const effective = stopping ? 'stop' : phase;
    const settled = end !== null && !reduced && entered <= end;
    const local = Math.max(0, now - (stopping ? released : settled ? end : entered));
    const t = Math.max(0, now - started);
    const age = released === null ? t : released - started;
    return {
      phase: effective,
      mode,
      prev: stopping ? 'live' : settled ? 'stop' : prev,
      local,
      t,
      age,
      speak: effective === 'live',
      undoTime: cancelled === null ? 0 : Math.max(0, now - cancelled),
    };
  }
  return { set, frame };
}
