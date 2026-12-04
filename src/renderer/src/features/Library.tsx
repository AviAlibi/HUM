import { useMemo, useState } from 'react';
import {
  FolderOpen,
  Keyboard,
  Library as LibraryIcon,
  ListMusic,
  LoaderCircle,
  Music2,
  RefreshCw,
  Search,
  Settings2,
  Upload,
} from 'lucide-react';
import { searchTracks } from '../../../shared/contracts';
import { usePlayer } from '../state';
import {
  EmptyState,
  Notices,
  PlaybackControls,
  QueuePanel,
  SearchField,
  SongArt,
  TrackList,
} from '../components';
import { Playlists } from './Playlists';
import { Settings } from './Settings';

export function Library() {
  const { state, run } = usePlayer();
  const [page, setPage] = useState<'library' | 'playlists' | 'settings'>(
    'library',
  );
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(100);
  const results = useMemo(
    () => searchTracks(state?.tracks ?? [], query),
    [state?.tracks, query],
  );
  if (!state)
    return (
      <div className="loading">
        <Notices />
        <LoaderCircle className="spin" /> Opening Cadence...
      </div>
    );
  const current = state.tracks.find(
    (track) => track.id === state.current?.trackId,
  );
  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark">
            <Music2 size={23} />
          </div>
          <div>
            cadence<span>YOUR LOCAL SOUNDTRACK</span>
          </div>
        </div>
        <div className="nav-caption">YOUR SPACE</div>
        <nav aria-label="Main navigation">
          <button
            className={page === 'library' ? 'selected' : ''}
            onClick={() => setPage('library')}
          >
            <LibraryIcon size={18} /> All music{' '}
            <span>{state.tracks.length}</span>
          </button>
          <button
            className={page === 'playlists' ? 'selected' : ''}
            onClick={() => setPage('playlists')}
          >
            <ListMusic size={18} /> Playlists{' '}
            <span>{state.playlists.length}</span>
          </button>
          <button
            className={page === 'settings' ? 'selected' : ''}
            onClick={() => setPage('settings')}
          >
            <Settings2 size={18} /> Settings
          </button>
        </nav>
        <div className="sidebar-bottom">
          <button
            className="button secondary"
            onClick={() => void run({ type: 'openSearch' })}
          >
            <Search size={15} /> Quick search
          </button>
          <button
            className="text-button"
            onClick={() => void run({ type: 'toggleWidget' })}
          >
            Show / hide widget
          </button>
          <div className="local-badge">
            <span /> Offline. And all yours.
          </div>
          <button
            className="text-button muted"
            onClick={() => void run({ type: 'quit' })}
          >
            Quit Cadence
          </button>
        </div>
      </aside>
      <main className="main-content">
        <div className="topbar">
          <span>
            <span className="status-dot" /> LOCAL LIBRARY
          </span>
          <button className="text-button" onClick={() => setPage('settings')}>
            <Keyboard size={14} /> Shortcuts
          </button>
        </div>
        <div className="page-content">
          <Notices />
          {!state.settings.libraryRoot && (
            <div className="welcome-banner">
              <div className="welcome-icon">
                <FolderOpen size={28} />
              </div>
              <div>
                <h2>A home for your music.</h2>
                <p>
                  Choose a parent directory to get started. Your files stay on
                  your computer.
                </p>
              </div>
              <button
                className="button primary"
                disabled={state.busy}
                onClick={() => void run({ type: 'chooseRoot' })}
              >
                Choose directory
              </button>
            </div>
          )}
          {state.busy && (
            <div className="scan-status" role="status">
              <LoaderCircle size={16} className="spin" /> Reading your music
              directory...
            </div>
          )}
          {page === 'library' && (
            <>
              <div className="page-heading">
                <div>
                  <span className="eyebrow">GOOD MUSIC. NO DISTRACTIONS.</span>
                  <h1>
                    Your collection<span className="accent">.</span>
                  </h1>
                  <p className="muted">
                    {state.tracks.length} songs, always within reach.
                  </p>
                </div>
                <div className="button-row">
                  <button
                    className="button secondary"
                    disabled={!state.settings.libraryRoot || state.busy}
                    onClick={() => void run({ type: 'rescan' })}
                  >
                    <RefreshCw size={15} /> Rescan
                  </button>
                  <button
                    className="button primary"
                    disabled={!state.settings.libraryRoot || state.busy}
                    onClick={() => void run({ type: 'importMusic' })}
                  >
                    <Upload size={15} /> Import music
                  </button>
                </div>
              </div>
              <div className="collection-search">
                <SearchField
                  value={query}
                  onChange={(value) => {
                    setQuery(value);
                    setLimit(100);
                  }}
                />
                <span className="muted">{results.length} songs</span>
              </div>
              {results.length ? (
                <>
                  <div className="track-table-heading">
                    <span>TRACK</span>
                    <span>ALBUM</span>
                    <span>TIME</span>
                  </div>
                  <TrackList tracks={results.slice(0, limit)} />
                  {results.length > limit && (
                    <button
                      className="button secondary load-more"
                      onClick={() => setLimit(limit + 100)}
                    >
                      Show more songs
                    </button>
                  )}
                </>
              ) : (
                <EmptyState
                  title={
                    query
                      ? 'No songs found'
                      : 'Your next favorite is already yours'
                  }
                >
                  <p>
                    {query
                      ? 'Try another title, artist or album.'
                      : 'Import your music or put audio files in the Music folder, then rescan.'}
                  </p>
                </EmptyState>
              )}
            </>
          )}
          {page === 'playlists' && <Playlists />}
          {page === 'settings' && <Settings />}
        </div>
      </main>
      <aside className="queue-sidebar">
        <QueuePanel />
      </aside>
      <footer className="player-bar">
        <div className="now-playing">
          <SongArt {...(current ? { track: current } : {})} small />
          <div className="track-copy">
            <strong>{current?.title ?? 'Nothing playing yet'}</strong>
            <span>{current?.artist ?? 'Pick something you love'}</span>
          </div>
          <span className="playback-state">
            {state.status === 'loading'
              ? 'Loading...'
              : state.status === 'error'
                ? 'Playback error'
                : ''}
          </span>
        </div>
        <PlaybackControls />
      </footer>
    </div>
  );
}
