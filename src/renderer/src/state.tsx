import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react';
import type { AppState, Command } from '../../shared/contracts';

interface PlayerContext {
  state: AppState | null;
  run(command: Command): Promise<boolean>;
  error: string | null;
  clearError(): void;
}
const Context = createContext<PlayerContext | null>(null);

export function PlayerProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AppState | null>(null);
  const [error, setError] = useState<string | null>(null);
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
        if (active) setError(String(failure));
      });
    return () => {
      active = false;
      unsubscribe();
      unsubscribeProgress();
    };
  }, []);
  const run = useCallback(async (command: Command): Promise<boolean> => {
    try {
      await window.desktop.execute(command);
      return true;
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
      return false;
    }
  }, []);
  return (
    <Context.Provider
      value={{ state, run, error, clearError: () => setError(null) }}
    >
      {children}
    </Context.Provider>
  );
}

export function usePlayer(): PlayerContext {
  const context = useContext(Context);
  if (!context) throw new Error('PlayerProvider is required.');
  return context;
}
