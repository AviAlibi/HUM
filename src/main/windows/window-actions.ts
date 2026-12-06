import { BrowserWindow, screen, systemPreferences } from 'electron';
import { errorMessage } from '@shared/utils/error-message';
import { report, runtime } from '@main/desktop/desktop-runtime';
import { captureForeground } from './foreground';
import { resizeWindow } from './window-resize';
import {
  collapsedWidgetHeight,
  expandedWidgetHeight,
  widgetWidth,
} from './widget-size';
import { showWidget } from './widget-window';

export function showLibrary(): void {
  const library = runtime.windows.library;
  if (library?.isMinimized()) library.restore();
  library?.show();
  library?.focus();
}

export function closeSearch(): void {
  const search = runtime.windows.search;
  if (!search) return;
  runtime.onlineSearches.get(search.webContents.id)?.abort();
  runtime.onlineSearches.delete(search.webContents.id);
  try {
    runtime.searchFocus.close(search);
  } catch (error) {
    report(
      new Error(`Quick Add focus restoration failed: ${errorMessage(error)}`),
    );
  }
}

export function showSearch(): void {
  const search = runtime.windows.search;
  if (!search) return;
  if (search.isVisible() && search.isFocused()) {
    closeSearch();
    return;
  }
  const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const { x, y, width, height } = display.workArea;
  search.setPosition(
    Math.round(x + (width - 620) / 2),
    Math.round(y + Math.min(height * 0.22, 200)),
  );
  try {
    runtime.searchFocus.open(
      () => {
        const previous = BrowserWindow.getFocusedWindow();
        if (previous && previous !== search) {
          return () => {
            if (!previous.isDestroyed() && previous.isVisible())
              previous.focus();
          };
        }
        return captureForeground();
      },
      () => {
        search.show();
        search.focus();
        search.webContents.send('search:focus');
      },
    );
  } catch (error) {
    report(new Error(`Cannot open Quick Add: ${errorMessage(error)}`));
  }
}

export function toggleWidget(): void {
  const widget = runtime.windows.widget;
  if (widget?.isVisible()) widget.hide();
  else if (widget) showWidget(widget);
}

export async function expandWidget(expanded: boolean): Promise<void> {
  const widget = runtime.windows.widget;
  if (!widget) return;
  const display = screen.getDisplayMatching(widget.getBounds());
  const height = Math.min(
    expanded ? expandedWidgetHeight : collapsedWidgetHeight,
    display.workArea.height,
  );
  const bounds = widget.getBounds();
  await resizeWindow(
    widget,
    {
      width: widgetWidth,
      height,
      x: Math.max(
        display.workArea.x,
        Math.min(
          bounds.x,
          display.workArea.x + display.workArea.width - widgetWidth,
        ),
      ),
      y: Math.max(
        display.workArea.y,
        Math.min(
          bounds.y,
          display.workArea.y + display.workArea.height - height,
        ),
      ),
    },
    systemPreferences.getAnimationSettings().shouldRenderRichAnimation,
  );
}
