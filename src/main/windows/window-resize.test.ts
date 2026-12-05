import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Rectangle } from 'electron';
import { resizeWindow } from '@main/windows/window-resize';

function fakeWindow(resizable = false) {
  let bounds: Rectangle = { x: 100, y: 200, width: 390, height: 590 };
  const samples: Rectangle[] = [];
  return {
    samples,
    getBounds: () => bounds,
    isResizable: () => resizable,
    setResizable: vi.fn((value: boolean) => {
      resizable = value;
    }),
    isDestroyed: vi.fn(() => false),
    setBounds: vi.fn((next: Rectangle) => {
      // Reproduce the fixed-window Windows constraint, not just the DOM height.
      if (!resizable && next.height < bounds.height) return;
      bounds = next;
      samples.push(next);
    }),
  };
}
const collapsed: Rectangle = { x: 100, y: 200, width: 390, height: 176 };
afterEach(() => {
  vi.useRealTimers();
});

describe('native widget resizing', () => {
  it('unlocks a fixed window to shrink it, then restores its fixed-size behavior', async () => {
    const window = fakeWindow();
    await resizeWindow(window, collapsed, false);
    expect(window.getBounds()).toEqual(collapsed);
    expect(window.setResizable.mock.calls).toEqual([[true], [false]]);
    expect(window.isResizable()).toBe(false);
  });

  it('animates through intermediate native bounds and finishes at the exact target', async () => {
    vi.useFakeTimers();
    const window = fakeWindow();
    const finished = resizeWindow(window, { ...collapsed, y: 120 }, true);
    await vi.advanceTimersByTimeAsync(80);
    const halfway = window.getBounds();
    expect(halfway.height).toBeGreaterThan(176);
    expect(halfway.height).toBeLessThan(590);
    expect(halfway.y).toBeGreaterThan(120);
    expect(halfway.y).toBeLessThan(200);
    expect(window.isResizable()).toBe(true);
    await vi.runAllTimersAsync();
    await finished;
    expect(window.getBounds()).toEqual({ ...collapsed, y: 120 });
    expect(
      window.samples.every(
        (bounds, index) =>
          !index || bounds.height <= window.samples[index - 1]!.height,
      ),
    ).toBe(true);
    expect(window.isResizable()).toBe(false);
  });

  it('does not animate when reduced motion is requested', async () => {
    const window = fakeWindow();
    await resizeWindow(window, collapsed, false);
    expect(window.setBounds).toHaveBeenCalledTimes(1);
  });

  it('restores the original resizability if a native resize fails', async () => {
    const window = fakeWindow(true);
    window.setBounds.mockImplementation(() => {
      throw new Error('Native resize failed');
    });
    await expect(resizeWindow(window, collapsed, false)).rejects.toThrow(
      'Native resize failed',
    );
    expect(window.isResizable()).toBe(true);
  });

  it('stops animating if the window is destroyed', async () => {
    vi.useFakeTimers();
    const window = fakeWindow();
    const finished = resizeWindow(window, collapsed, true);
    window.isDestroyed.mockReturnValue(true);
    await vi.runAllTimersAsync();
    await finished;
    expect(window.setBounds).toHaveBeenCalledTimes(1);
    expect(window.setResizable).toHaveBeenCalledTimes(1);
  });
});
