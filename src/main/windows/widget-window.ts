import type { BrowserWindow } from 'electron';

type WidgetWindow = Pick<BrowserWindow, 'setAlwaysOnTop' | 'showInactive'>;

export function showWidget(
  widget: WidgetWindow,
  platform: NodeJS.Platform = process.platform,
): void {
  if (platform === 'win32') widget.setAlwaysOnTop(true, 'screen-saver');
  widget.showInactive();
}
