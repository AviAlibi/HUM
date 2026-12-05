import { BrowserWindow, type WebContents } from 'electron';
import { runtime, type WindowRole } from '@main/desktop/desktop-runtime';

/** True when the sender is one of the player UI windows. */
export function isUiSender(sender: WebContents): boolean {
  return runtime.uiWindows.has(BrowserWindow.fromWebContents(sender)!);
}

/** True when the sender is the window currently holding one of the given roles. */
export function isRoleSender(
  sender: WebContents,
  ...roles: WindowRole[]
): boolean {
  return roles.some((role) => sender === runtime.windows[role]?.webContents);
}

/**
 * Runs a cancellable online lookup. Starting a new lookup aborts the previous
 * one from the same source, and aborted lookups resolve as `cancelled`.
 */
export async function cancellableLookup<T>(
  replace: (abort: AbortController) => AbortController | null | undefined,
  release: (abort: AbortController) => void,
  lookup: (signal: AbortSignal) => Promise<T>,
): Promise<{ cancelled: true } | { cancelled: false; matches: T }> {
  const abort = new AbortController();
  replace(abort)?.abort();
  try {
    const matches = await lookup(abort.signal);
    return abort.signal.aborted
      ? { cancelled: true }
      : { cancelled: false, matches };
  } catch (error) {
    if (abort.signal.aborted) return { cancelled: true };
    throw error;
  } finally {
    release(abort);
  }
}
