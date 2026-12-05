import { screen, type BrowserWindow } from 'electron';
import { controller, observe } from '@main/desktop/desktop-runtime';
import { collapsedWidgetHeight } from './widget-size';

let savePositionTimer: ReturnType<typeof setTimeout> | undefined;

/** Places the widget at its saved position, clamped to the nearest display. */
export function placeWidget(widget: BrowserWindow): void {
  const workArea = screen.getPrimaryDisplay().workArea;
  const saved = controller().state.settings.widgetPosition;
  const bounds = saved
    ? screen.getDisplayNearestPoint(saved).workArea
    : workArea;
  widget.setPosition(
    Math.round(
      Math.max(
        bounds.x,
        Math.min(
          saved?.x ?? bounds.x + bounds.width - 414,
          bounds.x + bounds.width - 390,
        ),
      ),
    ),
    Math.round(
      Math.max(
        bounds.y,
        Math.min(
          saved?.y ?? bounds.y + 24,
          bounds.y + bounds.height - collapsedWidgetHeight,
        ),
      ),
    ),
  );
}

/** Persists the widget position shortly after the user stops dragging it. */
export function rememberWidgetPosition(widget: BrowserWindow): void {
  widget.on('moved', () => {
    clearTimeout(savePositionTimer);
    savePositionTimer = setTimeout(() => {
      const position = widget.getPosition();
      if (position[0] !== undefined && position[1] !== undefined)
        observe(controller().saveWidgetPosition(position[0], position[1]));
    }, 350);
  });
}

export function cancelWidgetPositionSave(): void {
  clearTimeout(savePositionTimer);
}
