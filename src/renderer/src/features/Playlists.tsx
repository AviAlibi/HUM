import { useState } from 'react';
import { ImagePlus, ListMusic, Plus, Trash2 } from 'lucide-react';
import {
  mediaUrl,
  searchTracks,
  type Playlist,
} from '../../../shared/contracts';
import { usePlayer } from '../state';
import { EmptyState, Modal, SavedIndicator, SearchField } from '../components';

function PlaylistEditor({
  playlist,
  onClose,
  onDelete,
}: {
  playlist?: Playlist;
  onClose(): void;
  onDelete?(): void;
}) {
  const { state, run } = usePlayer();
  const [name, setName] = useState(playlist?.name ?? '');
  const [description, setDescription] = useState(playlist?.description ?? '');
  const [selected, setSelected] = useState(playlist?.tracks ?? []);
  const [query, setQuery] = useState('');
  const [saving, setSaving] = useState(false);
  if (!state) return null;
  const tracksByPath = new Map(
    state.tracks.map((track) => [track.relativePath, track]),
  );
  const results = query.trim() ? searchTracks(state.tracks, query) : [];
  return (
    <Modal
      title={playlist ? 'Edit playlist' : 'Create a playlist'}
      {...(saving ? {} : { onClose, closeOnBackdrop: true })}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          setSaving(true);
          void run({
            type: 'savePlaylist',
            ...(playlist ? { id: playlist.id } : {}),
            name,
            description,
            tracks: selected,
          }).then((success) => {
            setSaving(false);
            if (success) onClose();
          });
        }}
      >
        <label className="field">
          Name
          <input
            autoFocus
            required
            maxLength={100}
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Playlist name"
          />
        </label>
        <label className="field">
          Description
          <textarea
            maxLength={2000}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            placeholder="Description (optional)"
            rows={2}
          />
        </label>
        <div className="section-heading">
          <h3>
            Songs <span className="count">{selected.length}</span>
          </h3>
          <span className="muted">Selected in order</span>
        </div>
        <div
          onKeyDown={(event) => {
            if (
              event.key === 'Enter' &&
              event.target instanceof HTMLInputElement
            )
              event.preventDefault();
          }}
        >
          <SearchField
            value={query}
            onChange={setQuery}
            placeholder="Search songs to add..."
          />
        </div>
        {!query.trim() && (
          <p className="song-picker-hint muted">
            {state.tracks.length
              ? 'Search for a song to add it to this playlist.'
              : 'Import music before adding songs.'}
          </p>
        )}
        {query.trim() && (
          <div className="song-picker" aria-label="Search results">
            {results.slice(0, 50).map((track) => (
              <div className="song-picker-row" key={track.id}>
                <span>
                  {track.title}
                  <small>{track.artist}</small>
                </span>
                <button
                  type="button"
                  className="icon-button"
                  aria-label={`Add ${track.title} to playlist`}
                  onClick={() =>
                    setSelected((previous) => [...previous, track.relativePath])
                  }
                >
                  <Plus size={16} />
                </button>
              </div>
            ))}
            {!results.length && <p className="muted">No songs found.</p>}
            {results.length > 50 && (
              <p className="muted">
                Showing the first 50 results. Refine your search to see more.
              </p>
            )}
          </div>
        )}
        {selected.length > 0 && (
          <div className="song-picker" aria-label="Selected songs">
            {selected.map((path, index) => {
              const track = tracksByPath.get(path);
              return (
                <div className="song-picker-row" key={`${index}:${path}`}>
                  <span className={track ? undefined : 'missing'}>
                    {track?.title ?? `Missing: ${path}`}
                    {track && <small>{track.artist}</small>}
                  </span>
                  <button
                    type="button"
                    className="icon-button"
                    aria-label={`Remove ${track?.title ?? path} from playlist`}
                    onClick={() =>
                      setSelected((previous) =>
                        previous.filter((_, position) => position !== index),
                      )
                    }
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
              );
            })}
          </div>
        )}
        <div className="form-footer">
          {playlist ? (
            <div className="footer-start">
              <button
                type="button"
                className="button secondary"
                aria-label={`Change artwork for ${playlist.name}`}
                onClick={() =>
                  void run({
                    type: 'choosePlaylistImage',
                    playlistId: playlist.id,
                  })
                }
              >
                <ImagePlus size={14} /> Artwork
              </button>
              {onDelete && (
                <button
                  type="button"
                  className="button danger"
                  aria-label={`Delete ${playlist.name}`}
                  onClick={onDelete}
                >
                  <Trash2 size={14} /> Delete
                </button>
              )}
            </div>
          ) : (
            <span className="muted">Artwork can be added after saving.</span>
          )}
          <button className="button primary" disabled={!name.trim() || saving}>
            {saving ? 'Saving...' : 'Save playlist'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function Playlists() {
  const { state, run } = usePlayer();
  const [editing, setEditing] = useState<Playlist | 'new' | null>(null);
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
            <div className="playlist-art">
              {playlist.image ? (
                <img
                  src={`${mediaUrl('artwork', playlist.id)}?v=${encodeURIComponent(playlist.updatedAt)}`}
                  alt={`${playlist.name} artwork`}
                />
              ) : (
                <ListMusic size={45} />
              )}
            </div>
            <h3>
              <button
                type="button"
                className="playlist-open"
                onClick={() => setEditing(playlist)}
              >
                {playlist.name}
              </button>
            </h3>
            <p className="playlist-description muted">
              {playlist.description || 'No description'}
            </p>
            <div className="section-heading">
              <span className="muted">{playlist.tracks.length} songs</span>
              <SavedIndicator />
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
      {editing && (
        <PlaylistEditor
          {...(editing === 'new'
            ? {}
            : {
                playlist: editing,
                onDelete: () => {
                  setDeleting(editing);
                  setEditing(null);
                },
              })}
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
