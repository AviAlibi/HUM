import { describe, expect, it, vi } from 'vitest';
import { showWidget } from '@main/windows/widget-window';

function fakeWidget() {
  return {
    setAlwaysOnTop: vi.fn(),
    showInactive: vi.fn(),
  };
}

describe('showWidget', () => {
  it('uses the highest topmost level on Windows before showing', () => {
    const widget = fakeWidget();

    showWidget(widget, 'win32');

    expect(widget.setAlwaysOnTop).toHaveBeenCalledWith(true, 'screen-saver');
    expect(widget.showInactive).toHaveBeenCalledOnce();
    expect(widget.setAlwaysOnTop.mock.invocationCallOrder[0]).toBeLessThan(
      widget.showInactive.mock.invocationCallOrder[0]!,
    );
  });

  it('preserves the default topmost level on other platforms', () => {
    const widget = fakeWidget();

    showWidget(widget, 'darwin');

    expect(widget.setAlwaysOnTop).not.toHaveBeenCalled();
    expect(widget.showInactive).toHaveBeenCalledOnce();
  });
});
