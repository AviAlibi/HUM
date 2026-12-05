import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react';
import type { AppState, Command } from '../../shared/contracts';
import { Toasts } from './Toasts';

interface PlayerContext {
  state: AppState | null;
  run(command: Command): Promise<boolean>;
  reportError(failure: unknown): void;
}
const Context = createContext<PlayerContext | null>(null);

export function PlayerProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AppState | null>(null);
  const [localNotices, setLocalNotices] = useState<AppState['notices']>([]);
  const report = useCallback((failure: unknown) => {
    const message = (
      failure instanceof Error ? failure.message : String(failure)
    ).replace(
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
    <Context.Provider value={{ state, run, reportError: report }}>
      {children}
      <Toasts
        notices={notices}
        busy={state?.busy ?? false}
        onDismiss={dismiss}
      />
    </Context.Provider>
  );
}

export function usePlayer(): PlayerContext {
  const context = useContext(Context);
  if (!context) throw new Error('PlayerProvider is required.');
  return context;
}
