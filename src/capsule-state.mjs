// The native hit area and the visible controls must always agree.
export function capsuleSurface(s) {
  if (s.phase === 'starting' && s.pendingGesture) return 'hidden';
  if (s.phase === 'done') {
    if (s.answer) return 'answer';
    return s.text && !s.pasted ? 'copy' : 'hidden';
  }
  if (s.phase === 'error') return s.text ? 'answer' : 'error';
  if (s.phase === 'cancelled') return s.canUndo ? 'undo' : 'hidden';
  if (s.phase === 'shortcutGuide') return 'guide';
  if (['starting', 'stopping', 'transcribing', 'refining'].includes(s.phase)) return 'progress';
  return 'wave';
}

// Some apps accept Command-V without exposing a readable selection. Leave the
// result on Home for recovery, without popping a window over the destination.
export function showQuickResult(s) {
  return !!s.text && (s.phase === 'error' || (s.phase === 'done' && (s.answer || !s.pasted || !s.verified)));
}

export function canChooseLanguage(s) {
  return !s.pendingGesture && s.mode === 'translate' && ['recording', 'starting'].includes(s.phase);
}

// Keep the baseline anchored as controls, language pairs and hover tips change.
export function capsuleSize(s) {
  return capsuleSurface(s) === 'answer' ? [396, 256] : [384, 169];
}
