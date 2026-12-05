import { ListMusic, Plus } from 'lucide-react';
import { useState } from 'react';
import { EmptyState } from '@renderer/shared/components/EmptyState';
import { Modal } from '@renderer/shared/components/Modal';
import { usePlayer } from '@renderer/shared/hooks/usePlayer';
import type { Playlist } from '@shared/contracts';
import { PlaylistArtwork } from './PlaylistArtwork';
import { PlaylistDetails } from './PlaylistDetails';
import { PlaylistEditor } from './PlaylistEditor';

export function Playlists() {
  const { state, run } = usePlayer();
  const [editing, setEditing] = useState<Playlist | 'new' | null>(null);
  const [viewing, setViewing] = useState<Playlist | null>(null);
  const [deleting, setDeleting] = useState<Playlist | null>(null);
  if (!state) return null;
  return (
    <section>
      <div className="page-heading">
        <div>
          <h1>Playlists</h1>
        </div>
        <button
          className="button primary"
          disabled={!state.settings.libraryRoot}
          onClick={() => setEditing('new')}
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
            <button
              type="button"
              className="button secondary playlist-queue"
              aria-label={`Add ${playlist.name} to queue`}
              disabled={!playlist.tracks.length}
              onClick={() =>
                void run({ type: 'appendPlaylist', playlistId: playlist.id })
              }
            >
              <Plus size={14} /> Add to queue
            </button>
          </article>
        ))}
      </div>
      {viewing && (
        <PlaylistDetails
          playlist={
            state.playlists.find((playlist) => playlist.id === viewing.id) ??
            viewing
          }
          onClose={() => setViewing(null)}
          onEdit={() => {
            setEditing(
              state.playlists.find((playlist) => playlist.id === viewing.id) ??
                viewing,
            );
            setViewing(null);
          }}
          onDelete={() => {
            setDeleting(viewing);
            setViewing(null);
          }}
        />
      )}
      {editing && (
        <PlaylistEditor
          {...(editing === 'new' ? {} : { playlist: editing })}
          onClose={() => setEditing(null)}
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
