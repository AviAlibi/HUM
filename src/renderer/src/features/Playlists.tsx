import { useRef, useState } from 'react';
import {
  GripVertical,
  ImagePlus,
  ListMusic,
  Pencil,
  Plus,
  Trash2,
} from 'lucide-react';
import {
  mediaUrl,
  searchTracks,
  type Playlist,
} from '../../../shared/contracts';
import { usePlayer } from '../state';
import { EmptyState, Modal, SearchField } from '../components';

function PlaylistArtwork({ playlist }: { playlist?: Playlist }) {
  return (
    <div className="playlist-art">
      {playlist?.image ? (
        <img
          src={`${mediaUrl('artwork', playlist.id)}?v=${encodeURIComponent(playlist.updatedAt)}`}
          alt={`${playlist.name} artwork`}
        />
      ) : (
        <ListMusic size={45} />
      )}
    </div>
  );
}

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
  const [dragged, setDragged] = useState<number | null>(null);
  const dragIndex = useRef<number | null>(null);
  const selectedList = useRef<HTMLDivElement>(null);
  if (!state) return null;
  const tracksByPath = new Map(
    state.tracks.map((track) => [track.relativePath, track]),
  );
  const results = query.trim() ? searchTracks(state.tracks, query) : [];
  const currentPlaylist =
    state.playlists.find((item) => item.id === playlist?.id) ?? playlist;
  const moveSong = (from: number, to: number): void => {
    if (from === to || to < 0 || to >= selected.length || saving) return;
    setSelected((previous) => {
      const next = [...previous];
      const [song] = next.splice(from, 1);
      if (song === undefined) return previous;
      next.splice(to, 0, song);
      return next;
    });
  };
  return (
    <Modal
      title={playlist ? 'Edit playlist' : 'Create a playlist'}
      className="playlist-modal"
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
        <div className="playlist-editor-layout">
          <section
            className="playlist-song-panel"
            aria-label="Playlist song order"
          >
            <div className="section-heading">
              <h3>
                Songs <span className="count">{selected.length}</span>
              </h3>
            </div>
            <p id="playlist-reorder-help" className="muted song-picker-hint">
              Drag a handle to reorder. Use Up or Down when a handle is focused.
            </p>
            <div
              className="song-picker playlist-selected"
              aria-label="Selected songs"
              ref={selectedList}
            >
              {selected.map((path, index) => {
                const track = tracksByPath.get(path);
                const title = track?.title ?? path;
                return (
                  <div
                    className={`song-picker-row${dragged === index ? ' dragging' : ''}`}
                    key={`${index}:${path}`}
                    onDragOver={(event) => {
                      if (dragIndex.current !== null && !saving) {
                        event.preventDefault();
                        event.dataTransfer.dropEffect = 'move';
                      }
                    }}
                    onDrop={(event) => {
                      event.preventDefault();
                      if (dragIndex.current !== null)
                        moveSong(dragIndex.current, index);
                      dragIndex.current = null;
                      setDragged(null);
                    }}
                  >
                    <button
                      type="button"
                      className="icon-button playlist-drag-handle"
                      aria-label={`Reorder ${title}`}
                      aria-describedby="playlist-reorder-help"
                      disabled={saving}
                      draggable={!saving}
                      onDragStart={(event) => {
                        dragIndex.current = index;
                        setDragged(index);
                        event.dataTransfer.effectAllowed = 'move';
                        event.dataTransfer.setData('text/plain', String(index));
                      }}
                      onDragEnd={() => {
                        dragIndex.current = null;
                        setDragged(null);
                      }}
                      onKeyDown={(event) => {
                        if (
                          event.key !== 'ArrowUp' &&
                          event.key !== 'ArrowDown'
                        )
                          return;
                        event.preventDefault();
                        const to = index + (event.key === 'ArrowUp' ? -1 : 1);
                        if (to < 0 || to >= selected.length) return;
                        moveSong(index, to);
                        requestAnimationFrame(() =>
                          selectedList.current
                            ?.querySelectorAll<HTMLButtonElement>(
                              '.playlist-drag-handle',
                            )
                            [to]?.focus(),
                        );
                      }}
                    >
                      <GripVertical size={16} />
                    </button>
                    <span className={track ? undefined : 'missing'}>
                      {track?.title ?? `Missing: ${path}`}
                      {track && <small>{track.artist}</small>}
                    </span>
                    <button
                      type="button"
                      className="icon-button"
                      disabled={saving}
                      aria-label={`Remove ${title} from playlist`}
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
              {!selected.length && (
                <p className="muted">
                  No songs yet. Search on the right to add some.
                </p>
              )}
            </div>
          </section>
          <div className="playlist-edit-details">
            <div className="playlist-editor-artwork">
              <PlaylistArtwork
                {...(currentPlaylist ? { playlist: currentPlaylist } : {})}
              />
              {playlist ? (
                <button
                  type="button"
                  className="button secondary"
                  disabled={saving}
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
              ) : (
                <span className="muted">
                  Artwork can be added after saving.
                </span>
              )}
            </div>
            <label className="field">
              Name
              <input
                autoFocus
                disabled={saving}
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
                disabled={saving}
                maxLength={2000}
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                placeholder="Description (optional)"
                rows={2}
              />
            </label>
            <h3>Add songs</h3>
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
                      disabled={saving}
                      aria-label={`Add ${track.title} to playlist`}
                      onClick={() =>
                        setSelected((previous) => [
                          ...previous,
                          track.relativePath,
                        ])
                      }
                    >
                      <Plus size={16} />
                    </button>
                  </div>
                ))}
                {!results.length && <p className="muted">No songs found.</p>}
                {results.length > 50 && (
                  <p className="muted">
                    Showing the first 50 results. Refine your search to see
                    more.
                  </p>
                )}
              </div>
            )}
          </div>
        </div>
        <div className="form-footer">
          <button
            type="button"
            className="button secondary"
            disabled={saving}
            onClick={onClose}
          >
            Cancel
          </button>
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
        <Modal
          title="Playlist details"
          className="playlist-modal"
          onClose={() => setViewing(null)}
          closeOnBackdrop
        >
          <div className="playlist-hero">
            <PlaylistArtwork playlist={viewing} />
            <div>
              <span className="eyebrow">Playlist</span>
              <h2>{viewing.name}</h2>
              <p className="muted">{viewing.description || 'No description'}</p>
              <span className="muted">{viewing.tracks.length} songs</span>
            </div>
          </div>
          <div className="playlist-modal-actions">
            <button
              className="button primary"
              aria-label={`Edit ${viewing.name}`}
              onClick={() => {
                setEditing(viewing);
                setViewing(null);
              }}
            >
              <Pencil size={16} /> Edit playlist
            </button>
            <button
              className="button danger"
              aria-label={`Delete ${viewing.name}`}
              onClick={() => {
                setDeleting(viewing);
                setViewing(null);
              }}
            >
              <Trash2 size={16} /> Delete
            </button>
          </div>
        </Modal>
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
