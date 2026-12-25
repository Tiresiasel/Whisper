export const shortcutFields = ['shortcut', 'translateShortcut', 'askShortcut', 'pasteShortcut'];
export function lightweightModel(models) {
  return models.find((m) => /luna|mini|nano/i.test(m.slug))?.slug || models[0]?.slug || '';
}
export function shortcutFromEvent(event) {
  if (event.key === 'Escape') return null;
  const code = event.code;
  let key = /^Key[A-Z]$/.test(code)
    ? code.slice(3)
    : /^Digit[0-9]$/.test(code)
      ? code.slice(5)
      : /^F([1-9]|1[0-9]|2[0-4])$/.test(code)
        ? code
        : {
            Space: 'Space',
            Enter: 'Return',
            Tab: 'Tab',
            Backspace: 'Backspace',
            Delete: 'Delete',
            ArrowUp: 'Up',
            ArrowDown: 'Down',
            ArrowLeft: 'Left',
            ArrowRight: 'Right',
            Home: 'Home',
            End: 'End',
            PageUp: 'PageUp',
            PageDown: 'PageDown',
            Minus: '-',
            Equal: '=',
            BracketLeft: '[',
            BracketRight: ']',
            Backslash: '\\',
            Semicolon: ';',
            Quote: "'",
            Comma: ',',
            Period: '.',
            Slash: '/',
          }[code];
  if (!key) return '';
  if (!event.metaKey && !event.ctrlKey && !event.altKey && !/^F\d+$/.test(key)) return '';
  return [
    event.ctrlKey && 'Control',
    event.altKey && 'Alt',
    event.shiftKey && 'Shift',
    event.metaKey && 'Command',
    key,
  ]
    .filter(Boolean)
    .join('+');
}
export function shortcutLabel(value) {
  return value
    .split('+')
    .map(
      (v) =>
        ({
          Control: '⌃',
          Alt: '⌥',
          Shift: '⇧',
          Command: '⌘',
          Space: '空格',
          Return: '↩',
          Up: '↑',
          Down: '↓',
          Left: '←',
          Right: '→',
        })[v] || v,
    )
    .join(' ');
}
