import { createContext, useContext } from 'react';
import type { AppState, Command } from '@shared/contracts';

export interface PlayerContextValue {
  state: AppState | null;
  run(command: Command): Promise<boolean>;
  reportError(failure: unknown): void;
}

export const PlayerContext = createContext<PlayerContextValue | null>(null);

/** Player state and command dispatch from the nearest PlayerProvider. */
export function usePlayer(): PlayerContextValue {
  const context = useContext(PlayerContext);
  if (!context) throw new Error('PlayerProvider is required.');
  return context;
}
