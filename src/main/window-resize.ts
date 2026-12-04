import type { BrowserWindow, Rectangle } from 'electron';

type ResizableWindow = Pick<
  BrowserWindow,
  'getBounds' | 'setBounds' | 'isResizable' | 'setResizable' | 'isDestroyed'
>;

export async function resizeWindow(
  window: ResizableWindow,
  target: Rectangle,
  animated: boolean,
): Promise<void> {
  const wasResizable = window.isResizable();
  // Windows can retain the expanded tracking size on a fixed-size window.
  // Temporarily unlock native resizing, then restore the user's fixed widget.
  window.setResizable(true);
  try {
    const start = window.getBounds();
    const startedAt = Date.now();
    while (!window.isDestroyed()) {
      const progress = animated
        ? Math.min((Date.now() - startedAt) / 180, 1)
        : 1;
      const eased = 1 - (1 - progress) ** 3;
      window.setBounds({
        x: Math.round(start.x + (target.x - start.x) * eased),
        y: Math.round(start.y + (target.y - start.y) * eased),
        width: Math.round(start.width + (target.width - start.width) * eased),
        height: Math.round(
          start.height + (target.height - start.height) * eased,
        ),
      });
      if (progress === 1) break;
      await new Promise<void>((resolve) => setTimeout(resolve, 16));
    }
  } finally {
    if (!window.isDestroyed()) window.setResizable(wasResizable);
  }
}
