import { ListMusic, Play, Plus } from 'lucide-react';
import { useState } from 'react';
import { EmptyState } from '@renderer/shared/components/EmptyState';
import { Modal } from '@renderer/shared/components/Modal';
import { usePlayer } from '@renderer/shared/hooks/usePlayer';
import type { Playlist } from '@shared/contracts';
import { PlaylistArtwork } from './PlaylistArtwork';
import { PlaylistDetails } from './PlaylistDetails';

export function Playlists() {
  const { state, run } = usePlayer();
  const [viewing, setViewing] = useState<Playlist | 'new' | null>(null);
  const [deleting, setDeleting] = useState<Playlist | null>(null);
  if (!state) return null;
  const availablePaths = new Set(
    state.tracks.map((track) => track.relativePath),
  );
  return (
    <section>
      <div className="page-heading">
        <div>
          <h1>Playlists</h1>
        </div>
        <button
          className="button primary"
          disabled={!state.settings.libraryRoot}
          onClick={() => setViewing('new')}
        >
          <Plus size={16} /> New playlist
        </button>
      </div>
      {!state.playlists.length && (
        <EmptyState
          title="A soundtrack for every mood"
          icon={<ListMusic size={32} />}
        >
          <p>Create a playlist and make it your own.</p>
          <button
            className="button primary"
            disabled={!state.settings.libraryRoot}
            onClick={() => setViewing('new')}
          >
            <Plus size={16} /> Create playlist
          </button>
        </EmptyState>
      )}
      <div className="playlist-grid">
        {state.playlists.map((playlist) => (
          <article key={playlist.id} className="playlist-card">
            <PlaylistArtwork playlist={playlist} />
            <h3>
              <button
                type="button"
                className="playlist-open"
                onClick={() => setViewing(playlist)}
              >
                {playlist.name}
              </button>
            </h3>
            <p className="playlist-description muted">
              {playlist.description || 'No description'}
            </p>
            <div className="section-heading">
              <span className="muted">{playlist.tracks.length} songs</span>
            </div>
            <div className="playlist-card-actions">
              <button
                type="button"
                className="button primary"
                aria-label={`Play ${playlist.name}`}
                title="Play now, replacing Up next"
                disabled={
                  !playlist.tracks.some((path) => availablePaths.has(path))
                }
                onClick={() =>
                  void run({ type: 'playPlaylist', playlistId: playlist.id })
                }
              >
                <Play size={14} /> Play
              </button>
              <button
                type="button"
                className="button secondary"
                aria-label={`Add ${playlist.name} to queue`}
                disabled={!playlist.tracks.length}
                onClick={() =>
                  void run({ type: 'appendPlaylist', playlistId: playlist.id })
                }
              >
                <Plus size={14} /> Queue
              </button>
            </div>
          </article>
        ))}
      </div>
      {viewing && (
        <PlaylistDetails
          {...(viewing === 'new'
            ? {}
            : {
                playlist:
                  state.playlists.find(
                    (playlist) => playlist.id === viewing.id,
                  ) ?? viewing,
              })}
          onClose={() => setViewing(null)}
          {...(viewing === 'new'
            ? {}
            : {
                onDelete: () => {
                  setDeleting(viewing);
                  setViewing(null);
                },
              })}
        />
      )}
      {deleting && (
        <Modal
          title="Delete playlist?"
          onClose={() => setDeleting(null)}
          closeOnBackdrop
        >
          <p>
            Delete “{deleting.name}”? Only its playlist JSON is removed. Your
            music files are untouched.
          </p>
          <div className="form-footer">
            <button
              className="button secondary"
              onClick={() => setDeleting(null)}
            >
              Cancel
            </button>
            <button
              className="button danger"
              onClick={() =>
                void run({
                  type: 'deletePlaylist',
                  playlistId: deleting.id,
                }).then((success) => {
                  if (success) setDeleting(null);
                })
              }
            >
              Delete playlist
            </button>
          </div>
        </Modal>
      )}
    </section>
  );
}
