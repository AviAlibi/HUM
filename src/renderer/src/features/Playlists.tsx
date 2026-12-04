import { useState } from 'react';
import { ImagePlus, ListMusic, Pencil, Plus, Trash2 } from 'lucide-react';
import {
  mediaUrl,
  searchTracks,
  type Playlist,
} from '../../../shared/contracts';
import { usePlayer } from '../state';
import {
  EmptyState,
  IconButton,
  Modal,
  SavedIndicator,
  SearchField,
} from '../components';

function PlaylistEditor({
  playlist,
  onClose,
}: {
  playlist?: Playlist;
  onClose(): void;
}) {
  const { state, run } = usePlayer();
  const [name, setName] = useState(playlist?.name ?? '');
  const [description, setDescription] = useState(playlist?.description ?? '');
  const [selected, setSelected] = useState(playlist?.tracks ?? []);
  const [query, setQuery] = useState('');
  const [saving, setSaving] = useState(false);
  if (!state) return null;
  const available = new Set(state.tracks.map((track) => track.relativePath));
  const missing = selected.filter((path) => !available.has(path));
  return (
    <Modal
      title={playlist ? 'Edit playlist' : 'Create a playlist'}
      onClose={onClose}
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
            placeholder="Late night sessions"
          />
        </label>
        <label className="field">
          Description
          <textarea
            maxLength={2000}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            placeholder="What's this collection for?"
            rows={2}
          />
        </label>
        <div className="section-heading">
          <h3>
            Songs <span className="count">{selected.length}</span>
          </h3>
          <span className="muted">Selected in order</span>
        </div>
        <SearchField value={query} onChange={setQuery} />
        <div className="song-picker">
          {missing.map((path) => (
            <label key={path} className="checkbox-row missing">
              <input
                type="checkbox"
                checked
                onChange={() =>
                  setSelected(selected.filter((item) => item !== path))
                }
              />
              <span>Missing: {path}</span>
            </label>
          ))}
          {searchTracks(state.tracks, query).map((track) => (
            <label className="checkbox-row" key={track.id}>
              <input
                type="checkbox"
                checked={selected.includes(track.relativePath)}
                onChange={(event) =>
                  setSelected(
                    event.target.checked
                      ? [...selected, track.relativePath]
                      : selected.filter((path) => path !== track.relativePath),
                  )
                }
              />
              <span>
                {track.title}
                <small>{track.artist}</small>
              </span>
            </label>
          ))}
          {!state.tracks.length && (
            <p className="muted">
              You can add songs after importing some music.
            </p>
          )}
        </div>
        <div className="form-footer">
          <span className="muted">Artwork can be added after saving.</span>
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
          <span className="eyebrow">MADE BY YOU</span>
          <h1>Your playlists</h1>
          <p className="muted">Little collections for every kind of day.</p>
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
              <IconButton
                label={`Change artwork for ${playlist.name}`}
                onClick={() =>
                  void run({
                    type: 'choosePlaylistImage',
                    playlistId: playlist.id,
                  })
                }
              >
                <ImagePlus size={19} />
              </IconButton>
            </div>
            <h3>{playlist.name}</h3>
            <p className="playlist-description muted">
              {playlist.description || 'Your own local soundtrack.'}
            </p>
            <div className="section-heading">
              <span className="muted">{playlist.tracks.length} songs</span>
              <SavedIndicator />
            </div>
            <div className="playlist-actions">
              <button
                className="button secondary"
                disabled={!playlist.tracks.length}
                onClick={() =>
                  void run({ type: 'appendPlaylist', playlistId: playlist.id })
                }
              >
                <Plus size={14} /> Queue all
              </button>
              <IconButton
                label={`Edit ${playlist.name}`}
                onClick={() => setEditing(playlist)}
              >
                <Pencil size={15} />
              </IconButton>
              <IconButton
                label={`Delete ${playlist.name}`}
                onClick={() => setDeleting(playlist)}
              >
                <Trash2 size={15} />
              </IconButton>
            </div>
          </article>
        ))}
      </div>
      {editing && (
        <PlaylistEditor
          {...(editing === 'new' ? {} : { playlist: editing })}
          onClose={() => setEditing(null)}
        />
      )}
      {deleting && (
        <Modal title="Delete playlist?" onClose={() => setDeleting(null)}>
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
