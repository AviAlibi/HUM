import { useCallback, useEffect, useState, type ReactNode } from 'react';
import type { AppState, Command } from '@shared/contracts';
import { errorMessage } from '@shared/utils/error-message';
import { PlayerContext } from '@renderer/shared/hooks/usePlayer';
import { Toasts } from './Toasts';

/** Subscribes to main-process state and exposes it with command dispatch. */
export function PlayerProvider({
  children,
  hideToasts = false,
}: {
  children: ReactNode;
  /** The compact widget shows a download indicator instead of toasts. */
  hideToasts?: boolean;
}) {
  const [state, setState] = useState<AppState | null>(null);
  const [localNotices, setLocalNotices] = useState<AppState['notices']>([]);
  const report = useCallback((failure: unknown) => {
    const message = errorMessage(failure).replace(
      /^Error invoking remote method 'app:(command|state|metadata-suggestions|online-song-search)':\s*(Error:\s*)?/,
      '',
    );
    setLocalNotices((previous) => [
      ...previous,
      {
        id: `local:${crypto.randomUUID()}`,
        message,
        level: 'error',
      },
    ]);
  }, []);
  useEffect(() => {
    let active = true;
    let receivedUpdate = false;
    const unsubscribe = window.desktop.onState((next) => {
      receivedUpdate = true;
      if (active) setState(next);
    });
    const unsubscribeProgress = window.desktop.onProgress((progress) => {
      if (active)
        setState((previous) =>
          previous && progress.playbackId >= previous.playbackId
            ? { ...previous, ...progress }
            : previous,
        );
    });
    void window.desktop
      .getState()
      .then((next) => {
        if (active && !receivedUpdate) setState(next);
      })
      .catch((failure: unknown) => {
        if (active) report(failure);
      });
    return () => {
      active = false;
      unsubscribe();
      unsubscribeProgress();
    };
  }, [report]);
  useEffect(() => {
    setLocalNotices((previous) => {
      const next = previous.filter(
        (failure) =>
          !state?.notices.some(
            (notice) =>
              notice.level === failure.level &&
              notice.message === failure.message,
          ),
      );
      return next.length === previous.length ? previous : next;
    });
  }, [state?.notices, localNotices]);
  const run = useCallback(
    async (command: Command): Promise<boolean> => {
      try {
        await window.desktop.execute(command);
        return true;
      } catch (failure) {
        report(failure);
        return false;
      }
    },
    [report],
  );
  const dismiss = useCallback(
    (id: string) => {
      if (id.startsWith('local:'))
        setLocalNotices((previous) =>
          previous.filter((notice) => notice.id !== id),
        );
      else void run({ type: 'dismissNotice', id });
    },
    [run],
  );
  const notices = [
    ...(state?.notices ?? []),
    ...localNotices.filter(
      (failure) =>
        !state?.notices.some(
          (notice) =>
            notice.level === failure.level &&
            notice.message === failure.message,
        ),
    ),
  ];
  return (
    <PlayerContext.Provider value={{ state, run, reportError: report }}>
      {children}
      {!hideToasts && (
        <Toasts
          notices={notices}
          busy={state?.busy ?? false}
          onDismiss={dismiss}
        />
      )}
    </PlayerContext.Provider>
  );
}
