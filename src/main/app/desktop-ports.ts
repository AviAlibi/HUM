import type {
  AppState,
  AudioInstruction,
  PlaybackProgress,
} from '@shared/contracts';

/** Everything the controller needs from Electron, injected so tests can fake it. */
export interface DesktopPorts {
  readonly suggestedLibraryRoot: string;
  publish(state: AppState): void;
  progress(progress: PlaybackProgress): void;
  audio(instruction: AudioInstruction): void;
  chooseDirectory(): Promise<string | null>;
  chooseMusic(): Promise<string[]>;
  chooseImage(): Promise<string | null>;
  showLibrary(): void;
  toggleWidget(): void;
  expandWidget(expanded: boolean): Promise<void>;
  openSearch(): void;
  closeSearch(): void;
  openFolder(path: string): Promise<void>;
  openExternal(url: string): Promise<void>;
  quit(): void;
}
