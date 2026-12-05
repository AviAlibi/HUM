import type { KeyboardEvent } from 'react';

export function accelerator(
  event: KeyboardEvent<HTMLInputElement>,
): string | null {
  if (['Control', 'Alt', 'Shift', 'Meta'].includes(event.key)) return null;
  const keys: Record<string, string> = {
    ' ': 'Space',
    ArrowRight: 'Right',
    ArrowLeft: 'Left',
    ArrowUp: 'Up',
    ArrowDown: 'Down',
    '+': 'Plus',
  };
  const key =
    keys[event.key] ??
    (event.key.length === 1 ? event.key.toUpperCase() : event.key);
  return [
    event.ctrlKey && 'Control',
    event.metaKey && 'Super',
    event.altKey && 'Alt',
    event.shiftKey && 'Shift',
    key,
  ]
    .filter(Boolean)
    .join('+');
}
