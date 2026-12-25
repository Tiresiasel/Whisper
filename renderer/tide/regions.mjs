// The native window includes empty space for moving crests and tips. Report
// only the actual interactive rectangles, and preserve drags across the edge.
export function trackRegions(api) {
  let pending = false,
    dragging = false,
    previous = '';
  const selector =
    'button:enabled, #activity[role="button"], #answerText, #answerError, [data-surface="error"] #hint';
  function send() {
    pending = false;
    const regions = [];
    for (const el of document.querySelectorAll(selector)) {
      const { left, top, width, height } = el.getBoundingClientRect();
      if (width && height) regions.push([left, top, width, height].map(Math.round));
    }
    const key = JSON.stringify({ regions, dragging });
    if (key === previous) return;
    previous = key;
    api.capsuleLayout({ regions, dragging }).catch(() => {
      previous = '';
    });
  }
  function schedule() {
    if (!pending) {
      pending = true;
      requestAnimationFrame(send);
    }
  }
  const observer = new ResizeObserver(schedule);
  for (const el of document.querySelectorAll('.line, #hint, #answerText, #answerError, .target'))
    observer.observe(el);
  document.addEventListener('animationend', schedule);
  window.addEventListener('resize', schedule);
  document.addEventListener('pointerdown', () => {
    dragging = true;
    send();
  });
  const end = () => {
    if (dragging) {
      dragging = false;
      send();
    }
  };
  document.addEventListener('pointerup', end);
  document.addEventListener('pointercancel', end);
  window.addEventListener('blur', end);
  return schedule;
}
