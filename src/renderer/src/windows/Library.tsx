import {
  FolderOpen,
  Library as LibraryIcon,
  ListMusic,
  LoaderCircle,
  RefreshCw,
  Settings2,
  Upload,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { searchTracks, SongArt, TrackList } from '@renderer/features/library';
import {
  type OnlineSearchProps,
  useOnlineSongs,
  OnlineSearchStatus,
  OnlineSongRow,
  handleSongSearch,
} from '@renderer/features/online-songs';
import { PlaybackControls, QueuePanel } from '@renderer/features/playback';
import { Playlists } from '@renderer/features/playlists';
import { Settings } from '@renderer/features/settings';
import { BrandMark, Wordmark } from '@renderer/shared/components/Brand';
import { EmptyState } from '@renderer/shared/components/EmptyState';
import { Modal } from '@renderer/shared/components/Modal';
import { SearchField } from '@renderer/shared/components/SearchField';
import { useElementHeight } from '@renderer/shared/hooks/useElementHeight';
import { usePlayer } from '@renderer/shared/hooks/usePlayer';
import type { OnlineSong } from '@shared/contracts';

export function Library({
  onSelectOnlineSong,
  onlineActionLabel,
}: OnlineSearchProps = {}) {
  const { state, run, reportError } = usePlayer();
  const [page, setPage] = useState<'library' | 'playlists' | 'settings'>(
    'library',
  );
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(100);
  const [scanning, setScanning] = useState(false);
  const [selectingOnline, setSelectingOnline] = useState(false);
  const [searchBarRef, searchBarHeight] = useElementHeight<HTMLDivElement>();
  const online = useOnlineSongs(page === 'library' ? query : '');
  const selectOnline = async (song: OnlineSong) => {
    if (selectingOnline) return;
    setSelectingOnline(true);
    try {
      if (onSelectOnlineSong) await onSelectOnlineSong(song);
      else {
        await handleSongSearch(song);
        setQuery('');
        setLimit(100);
        setPage('library');
      }
    } catch (error) {
      reportError(error);
    } finally {
      setSelectingOnline(false);
    }
  };
  const results = useMemo(
    () => searchTracks(state?.tracks ?? [], query),
    [state?.tracks, query],
  );
  if (!state)
    return (
      <div className="loading">
        <LoaderCircle className="spin" /> Opening hum...
      </div>
    );
  const current = state.tracks.find(
    (track) => track.id === state.current?.trackId,
  );
  return (
    <div
      className={`app-shell${window.desktop.platform === 'darwin' ? ' platform-mac' : ''}`}
    >
      <header className="app-titlebar drag-region">
        <div className="brand">
          <div className="brand-mark">
            <BrandMark size={35} strokeWidth={1.4} />
          </div>
          <Wordmark />
        </div>
      </header>
      <aside className="sidebar">
        <nav aria-label="Main navigation">
          <button
            className={page === 'library' ? 'selected' : ''}
            aria-current={page === 'library' ? 'page' : undefined}
            onClick={() => setPage('library')}
          >
            <LibraryIcon size={18} /> All music{' '}
            <span>{state.tracks.length}</span>
          </button>
          <button
            className={page === 'playlists' ? 'selected' : ''}
            aria-current={page === 'playlists' ? 'page' : undefined}
            onClick={() => setPage('playlists')}
          >
            <ListMusic size={18} /> Playlists{' '}
            <span>{state.playlists.length}</span>
          </button>
          <button
            className={page === 'settings' ? 'selected' : ''}
            aria-current={page === 'settings' ? 'page' : undefined}
            onClick={() => setPage('settings')}
          >
            <Settings2 size={18} /> Settings
          </button>
        </nav>
        <div className="sidebar-actions">
          <button
            className="button secondary"
            disabled={!state.settings.libraryRoot || state.busy || scanning}
            onClick={() => {
              setScanning(true);
              void run({ type: 'rescan' }).then(() => setScanning(false));
            }}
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
      </aside>
      <main className="main-content">
        <div
          className={`page-content${page === 'library' ? ' all-music' : ''}`}
        >
          {!state.settings.libraryRoot && (
            <div className="welcome-banner">
              <div className="welcome-icon">
                <FolderOpen size={28} />
              </div>
              <div>
                <h2>Choose a music directory</h2>
                <p>
                  Suggested parent folder:{' '}
                  <strong>{state.suggestedLibraryRoot}</strong>. hum creates
                  Music, Playlists, Images and logs inside it.
                </p>
              </div>
              <div className="button-row">
                <button
                  className="button primary"
                  disabled={state.busy}
                  onClick={() => void run({ type: 'useSuggestedRoot' })}
                >
                  Use suggested folder
                </button>
                <button
                  className="button secondary"
                  disabled={state.busy}
                  onClick={() => void run({ type: 'chooseRoot' })}
                >
                  Choose directory
                </button>
              </div>
            </div>
          )}
          {page === 'library' && (
            <>
              <div className="collection-search" ref={searchBarRef}>
                <SearchField
                  value={query}
                  onChange={(value) => {
                    setQuery(value);
                    setLimit(100);
                  }}
                />
                {(results.length > 0 || !online.visible) && (
                  <span className="muted">
                    {results.length} {online.visible ? 'local songs' : 'songs'}
                  </span>
                )}
              </div>
              {online.visible && results.length > 0 && (
                <h3 className="search-results-heading">In your library</h3>
              )}
              {results.length ? (
                <>
                  <div
                    className="track-table-heading"
                    style={{ top: searchBarHeight }}
                  >
                    <span>Track</span>
                    <span>Album</span>
                    <span>Length</span>
                  </div>
                  <TrackList
                    key={state.settings.libraryRoot}
                    tracks={results.slice(0, limit)}
                  />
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
                !online.visible && (
                  <EmptyState title={query ? 'No songs found' : 'No songs'}>
                    <p>
                      {query
                        ? 'Try another title, artist or album.'
                        : 'Import your music or put audio files in the Music folder, then rescan.'}
                    </p>
                  </EmptyState>
                )
              )}
              {online.visible && (
                <section
                  className={`online-songs${results.length ? '' : ' online-only'}`}
                  aria-label="Online songs"
                >
                  <h3 className="search-results-heading">
                    Online matches <small>Deezer catalog</small>
                  </h3>
                  <OnlineSearchStatus search={online} />
                  {online.matches.map((song) => (
                    <OnlineSongRow
                      key={song.id}
                      song={song}
                      actionLabel={
                        onlineActionLabel ??
                        (onSelectOnlineSong
                          ? 'Select song'
                          : 'Download & queue')
                      }
                      disabled={selectingOnline}
                      onSelect={() => void selectOnline(song)}
                    />
                  ))}
                </section>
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
            <strong>{current?.title ?? 'Nothing playing'}</strong>
            <span>{current?.artist ?? ''}</span>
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
      {scanning && (
        <Modal title="Scanning music">
          <div className="scan-progress" role="status">
            <LoaderCircle size={24} className="spin" aria-hidden="true" />
            <p>Reading music files and updating the library...</p>
          </div>
        </Modal>
      )}
    </div>
  );
}
