import { describe, expect, it, vi } from 'vitest';
import { SearchFocus } from '@main/windows/search-focus';

describe('Quick Add focus sessions', () => {
  it('captures before showing and restores before hiding, only once', () => {
    const focus = new SearchFocus();
    const events: string[] = [];
    const window = { isFocused: () => true, hide: () => events.push('hide') };
    focus.open(
      () => {
        events.push('capture');
        return () => {
          events.push('restore');
          focus.blur(window);
        };
      },
      () => events.push('show'),
    );
    focus.close(window);
    focus.close(window);
    expect(events).toEqual([
      'capture',
      'show',
      'restore',
      'hide',
      'hide',
      'hide',
    ]);
  });

  it('does not steal focus after the user switches apps, including late add completion', () => {
    const focus = new SearchFocus();
    const restore = vi.fn();
    const window = { isFocused: () => false, hide: vi.fn() };
    focus.open(() => restore, vi.fn());
    focus.close(window);
    expect(restore).not.toHaveBeenCalled();
    focus.open(() => restore, vi.fn());
    focus.blur(window);
    focus.close({ ...window, isFocused: () => true });
    expect(restore).not.toHaveBeenCalled();
  });

  it('captures the new origin when reopened and still hides on restoration failure', () => {
    const focus = new SearchFocus();
    const oldRestore = vi.fn();
    const hide = vi.fn();
    focus.open(() => oldRestore, vi.fn());
    focus.blur({ hide, isFocused: () => false });
    focus.open(
      () => () => {
        throw new Error('Activation denied');
      },
      vi.fn(),
    );
    expect(() => focus.close({ hide, isFocused: () => true })).toThrow(
      'Activation denied',
    );
    expect(oldRestore).not.toHaveBeenCalled();
    expect(hide).toHaveBeenCalledTimes(2);
    expect(() => focus.close({ hide, isFocused: () => true })).not.toThrow();
  });
});
