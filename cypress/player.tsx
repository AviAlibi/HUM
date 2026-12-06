import type { ReactNode } from 'react';
import { mount } from 'cypress/react';
import {
  settingsSchema,
  type AppState,
  type DesktopApi,
  type Track,
} from '../src/shared/contracts';
import { PlayerProvider } from '../src/renderer/src/app/PlayerProvider';
import '../src/renderer/src/styles/index.css';

export const tracks: Track[] = ['Alpha', 'Bravo', 'Charlie'].map(
  (title, index) => ({
    id: String(index + 1).repeat(64),
    relativePath: `${title}.wav`,
    title,
    artist: 'Example artist',
    album: 'Example album',
    duration: 180 + index,
  }),
);

export function createPlayer(
  overrides: Partial<AppState> = {},
  platform: 'win32' | 'darwin' = 'win32',
) {
  let state: AppState = {
    suggestedLibraryRoot: 'C:\\Users\\Example\\Music\\Hum Library',
    settings: settingsSchema.parse({ libraryRoot: 'C:\\hum-ui-test-library' }),
    tracks,
    playlists: [],
    artists: [],
    albums: [],
    images: [],
    current: null,
    upcoming: [],
    loopQueue: false,
    playlistPlayback: null,
    status: 'idle',
    position: 0,
    duration: 0,
    playbackId: 1,
    busy: false,
    artworkBusy: false,
    activeDownloads: 0,
    notices: [],
    ...overrides,
  };
  const listeners = new Set<(state: AppState) => void>();
  const execute = cy.stub().as('execute').resolves();
  const suggestMetadata = cy
    .stub()
    .as('suggestMetadata')
    .resolves({ cancelled: false, matches: [] });
  const searchOnlineSongs = cy
    .stub()
    .as('searchOnlineSongs')
    .resolves({ cancelled: false, matches: [] });
  const api: DesktopApi = {
    platform,
    getState: async () => state,
    execute,
    suggestMetadata,
    searchOnlineSongs,
    onState(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    onProgress: () => () => {},
  };
  return {
    execute,
    suggestMetadata,
    searchOnlineSongs,
    get state() {
      return state;
    },
    publish(next: AppState) {
      state = next;
      for (const listener of listeners) listener(next);
    },
    mount(component: ReactNode, options: { hideToasts?: boolean } = {}) {
      return cy.window().then((window) => {
        window.desktop = api;
        window.searchFocus = { subscribe: () => () => {} };
        return mount(<PlayerProvider {...options}>{component}</PlayerProvider>);
      });
    },
  };
}
