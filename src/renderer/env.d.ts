import type { AudioApi, DesktopApi } from '../shared/contracts';

declare global {
  interface Window {
    desktop: DesktopApi;
    audioEngine: AudioApi;
    searchFocus: { subscribe(listener: () => void): () => void };
  }
}
