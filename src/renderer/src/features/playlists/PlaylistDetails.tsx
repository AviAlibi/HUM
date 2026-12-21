import {
  ImagePlus,
  ListPlus,
  Pencil,
  Pause,
  Play,
  Plus,
  Repeat2,
  Shuffle,
  Trash2,
} from 'lucide-react';
import { Fragment, useEffect, useRef, useState, type DragEvent } from 'react';
import { searchTracks } from '@renderer/features/library';
import {
  OnlineSearchStatus,
  OnlineSongRow,
  useOnlineSongs,
} from '@renderer/features/online-songs';
import { Modal } from '@renderer/shared/components/Modal';
import { SearchField } from '@renderer/shared/components/SearchField';
import { usePlayer } from '@renderer/shared/hooks/usePlayer';
import { formatTime } from '@renderer/shared/utils/format-time';
import {
  recordingKey,
  type OnlineSong,
  type Playlist,
} from '@shared/contracts';
import { PlaylistArtwork } from './PlaylistArtwork';

type Draft = {
  name: string;
  description: string;
  tracks: string[];
  baseTracks: string[];
};

function draftFrom(playlist?: Playlist): Draft {
  return {
    name: playlist?.name ?? '',
    description: playlist?.description ?? '',
    tracks: [...(playlist?.tracks ?? [])],
    baseTracks: [...(playlist?.tracks ?? [])],
  };
}

export function PlaylistDetails({
  playlist,
  onClose,
  onDelete,
}: {
  playlist?: Playlist;
  onClose(): void;
  onDelete?(): void;
}) {
  const { state, run } = usePlayer();
  const [editing, setEditing] = useState(!playlist);
  const [draft, setDraft] = useState(() => draftFrom(playlist));
  const [saving, setSaving] = useState(false);
  const [showPicker, setShowPicker] = useState(false);
  const [query, setQuery] = useState('');
  const [shuffle, setShuffle] = useState(false);
  const [loop, setLoop] = useState(false);
  const [dragged, setDragged] = useState<{
    index: number;
    height: number;
  } | null>(null);
  const [dropTarget, setDropTarget] = useState<{
    index: number;
    after: boolean;
  } | null>(null);
  const [pending, setPending] = useState<Set<string>>(() => new Set());
  const pendingRef = useRef(new Set<string>());
  const dragIndex = useRef<number | null>(null);
  const songList = useRef<HTMLDivElement>(null);
  const online = useOnlineSongs(editing && showPicker ? query : '');

  useEffect(() => {
    if (!playlist) return;
    setDraft((previous) => {
      const current = playlist.tracks;
      if (
        current.length <= previous.baseTracks.length ||
        previous.baseTracks.some((path, index) => current[index] !== path)
      )
        return previous;
      return {
        ...previous,
        tracks: [
          ...previous.tracks,
          ...current.slice(previous.baseTracks.length),
        ],
        baseTracks: [...current],
      };
    });
  }, [playlist]);

  if (!state) return null;
  const byPath = new Map(
    state.tracks.map((track) => [track.relativePath, track]),
  );
  const paths = editing ? draft.tracks : (playlist?.tracks ?? []);
  const results = query.trim()
    ? searchTracks(state.tracks, query)
    : state.tracks;
  const playback =
    state.playlistPlayback?.playlistId === playlist?.id
      ? state.playlistPlayback
      : null;
  const shuffled = playback?.shuffled ?? shuffle;
  const looping = playback ? state.loopQueue : loop;
  const playing =
    !!playback &&
    !!state.current &&
    (state.status === 'playing' || state.status === 'loading');
  const play = (startIndex?: number): void => {
    if (!playlist) return;
    void run({
      type: 'playPlaylist',
      playlistId: playlist.id,
      ...(startIndex === undefined ? {} : { startIndex }),
      shuffle: shuffled,
      loop: looping,
    });
  };
  const moveSong = (from: number, to: number): void => {
    if (from === to || to < 0 || to >= draft.tracks.length || saving) return;
    setDraft((previous) => {
      const tracks = [...previous.tracks];
      const [song] = tracks.splice(from, 1);
      if (song === undefined) return previous;
      tracks.splice(to, 0, song);
      return { ...previous, tracks };
    });
  };
  const moveAndFocus = (from: number, to: number): void => {
    if (to < 0 || to >= draft.tracks.length || saving) return;
    moveSong(from, to);
    requestAnimationFrame(() =>
      songList.current
        ?.querySelectorAll<HTMLDivElement>('.playlist-edit-song')
        [to]?.focus(),
    );
  };
  const targetFor = (event: DragEvent<HTMLDivElement>, index: number) => {
    const bounds = event.currentTarget.getBoundingClientRect();
    return { index, after: event.clientY >= bounds.top + bounds.height / 2 };
  };
  const dropAt = (target: { index: number; after: boolean }) => {
    if (dragIndex.current !== null && !saving) {
      const boundary = target.index + (target.after ? 1 : 0);
      moveSong(
        dragIndex.current,
        boundary > dragIndex.current ? boundary - 1 : boundary,
      );
    }
    clearDrag();
  };
  const clearDrag = () => {
    dragIndex.current = null;
    setDragged(null);
    setDropTarget(null);
  };
  const downloadToPlaylist = (song: OnlineSong): void => {
    if (!playlist) return;
    const key = recordingKey(song);
    if (pendingRef.current.has(key)) return;
    pendingRef.current.add(key);
    setPending(new Set(pendingRef.current));
    void run({
      type: 'downloadSong',
      title: song.title,
      artist: song.artist,
      album: song.album,
      playlistId: playlist.id,
    }).then(() => {
      pendingRef.current.delete(key);
      setPending(new Set(pendingRef.current));
    });
  };
  const resetDraft = () => {
    setDraft(draftFrom(playlist));
    setShowPicker(false);
    setQuery('');
  };
  return (
    <Modal
      title={playlist ? 'Playlist details' : 'Create a playlist'}
      className="playlist-modal"
      {...(saving ? {} : { onClose, closeOnBackdrop: true })}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (!editing) return;
          setSaving(true);
          void run({
            type: 'savePlaylist',
            ...(playlist
              ? { id: playlist.id, baseTracks: draft.baseTracks }
              : {}),
            name: draft.name,
            description: draft.description,
            tracks: draft.tracks,
          }).then((success) => {
            setSaving(false);
            if (success) {
              if (!playlist) onClose();
              else {
                setEditing(false);
                setShowPicker(false);
                setQuery('');
              }
            }
          });
        }}
      >
        <div className="playlist-hero">
          <div className="playlist-hero-artwork">
            <PlaylistArtwork {...(playlist ? { playlist } : {})} />
            {editing && playlist && (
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
            )}
          </div>
          <div className="playlist-hero-content">
            <span className="eyebrow">Playlist</span>
            {editing ? (
              <>
                <label className="field">
                  Name
                  <input
                    autoFocus
                    required
                    maxLength={100}
                    disabled={saving}
                    value={draft.name}
                    placeholder="Playlist name"
                    onChange={(event) =>
                      setDraft((previous) => ({
                        ...previous,
                        name: event.target.value,
                      }))
                    }
                  />
                </label>
                <label className="field">
                  Description
                  <textarea
                    disabled={saving}
                    maxLength={2000}
                    value={draft.description}
                    rows={2}
                    placeholder="Description (optional)"
                    onChange={(event) =>
                      setDraft((previous) => ({
                        ...previous,
                        description: event.target.value,
                      }))
                    }
                  />
                </label>
              </>
            ) : (
              <>
                <h2>{playlist?.name}</h2>
                {playlist?.description && (
                  <p className="muted playlist-detail-description">
                    {playlist.description}
                  </p>
                )}
              </>
            )}
            <p className="muted playlist-meta">
              {playlist
                ? `Created ${new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(playlist.createdAt))}`
                : 'Created when saved'}{' '}
              · {paths.length} {paths.length === 1 ? 'song' : 'songs'}
            </p>
            {!editing && playlist && (
              <div className="playlist-modal-actions">
                <button
                  type="button"
                  className="button primary"
                  aria-label={`${playing ? 'Pause' : 'Play'} ${playlist.name}`}
                  disabled={!playlist.tracks.some((path) => byPath.has(path))}
                  onClick={() => {
                    if (playback && state.current)
                      void run({ type: 'togglePlayback' });
                    else play();
                  }}
                >
                  {playing ? <Pause size={16} /> : <Play size={16} />}
                  {playing ? 'Pause' : 'Play'}
                </button>
                <button
                  type="button"
                  className="button secondary"
                  aria-label={`Add ${playlist.name} to queue`}
                  disabled={!playlist.tracks.length}
                  onClick={() =>
                    void run({
                      type: 'appendPlaylist',
                      playlistId: playlist.id,
                    })
                  }
                >
                  <Plus size={16} /> Queue
                </button>
                <button
                  type="button"
                  className={`button secondary${shuffled ? ' active' : ''}`}
                  aria-label={`Shuffle ${playlist.name}`}
                  aria-pressed={shuffled}
                  onClick={() => {
                    if (playback)
                      void run({
                        type: 'setPlaylistShuffle',
                        playlistId: playlist.id,
                        enabled: !shuffled,
                      });
                    else setShuffle(!shuffle);
                  }}
                >
                  <Shuffle size={16} /> Shuffle
                </button>
                <button
                  type="button"
                  className={`button secondary${looping ? ' active' : ''}`}
                  aria-label={`Loop ${playlist.name}`}
                  aria-pressed={looping}
                  onClick={() => {
                    if (playback)
                      void run({ type: 'setLoopQueue', enabled: !looping });
                    else setLoop(!loop);
                  }}
                >
                  <Repeat2 size={16} /> Loop
                </button>
                <button
                  type="button"
                  className="button secondary"
                  aria-label={`Edit ${playlist.name}`}
                  onClick={() => {
                    resetDraft();
                    setEditing(true);
                  }}
                >
                  <Pencil size={16} /> Edit
                </button>
                {onDelete && (
                  <button
                    type="button"
                    className="button danger"
                    aria-label={`Delete ${playlist.name}`}
                    onClick={onDelete}
                  >
                    <Trash2 size={16} /> Delete
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
        {!editing && (
          <p className="song-picker-hint muted">
            Play replaces Up next. Queue adds songs without interrupting
            playback.
          </p>
        )}
        {editing && (
          <p id="playlist-reorder-help" className="song-picker-hint muted">
            Drag any song to reorder it, or focus a song and use the up and down
            arrow keys.
          </p>
        )}
        <div
          className="playlist-view-songs"
          role="list"
          aria-label={editing ? 'Selected songs' : `${playlist?.name} songs`}
          ref={songList}
        >
          <div
            className={`playlist-song-heading muted${editing ? ' editing' : ''}`}
            aria-hidden="true"
          >
            <span>Track</span>
            <span>Album</span>
            <span>Length</span>
            {editing && <span />}
          </div>
          {paths.map((path, index) => {
            const track = byPath.get(path);
            const title = track?.title ?? path;
            const entry = playback?.entries.find(
              (item) => item.playlistIndex === index,
            );
            const current =
              !!entry &&
              entry.id === state.current?.id &&
              track?.id === state.current?.trackId;
            const content = (
              <>
                <span>
                  {current && !editing && <Play size={13} aria-hidden="true" />}
                  <span>
                    {track?.title ?? `Missing: ${path}`}
                    <small>{track?.artist ?? 'Unavailable'}</small>
                  </span>
                </span>
                <span className="muted">{track?.album ?? '-'}</span>
                <span className="muted">
                  {track ? formatTime(track.duration) : '-'}
                </span>
              </>
            );
            const placeholder =
              dragged && dropTarget?.index === index ? (
                <div
                  key="placeholder"
                  className="playlist-drop-placeholder"
                  style={{ height: dragged.height }}
                  aria-hidden="true"
                  onDragOver={(event) => {
                    if (dragIndex.current !== null && !saving) {
                      event.preventDefault();
                      event.dataTransfer.dropEffect = 'move';
                    }
                  }}
                  onDrop={(event) => {
                    event.preventDefault();
                    dropAt(dropTarget);
                  }}
                />
              ) : null;
            return editing ? (
              <Fragment key={`${index}:${path}`}>
                {!dropTarget?.after && placeholder}
                <div
                  key="song"
                  role="listitem"
                  tabIndex={0}
                  aria-label={`Reorder ${title}`}
                  aria-describedby="playlist-reorder-help"
                  className={`playlist-view-song playlist-edit-song${dragged?.index === index ? ' dragging' : ''}`}
                  draggable={!saving}
                  onDragStart={(event) => {
                    dragIndex.current = index;
                    const height =
                      event.currentTarget.getBoundingClientRect().height;
                    setDropTarget({ index, after: false });
                    event.dataTransfer.effectAllowed = 'move';
                    event.dataTransfer.setData('text/plain', String(index));
                    requestAnimationFrame(() => {
                      if (dragIndex.current === index)
                        setDragged({ index, height });
                    });
                  }}
                  onDragEnd={clearDrag}
                  onDragOver={(event) => {
                    if (dragIndex.current !== null && !saving) {
                      event.preventDefault();
                      event.dataTransfer.dropEffect = 'move';
                      setDropTarget(targetFor(event, index));
                    }
                  }}
                  onDrop={(event) => {
                    event.preventDefault();
                    dropAt(targetFor(event, index));
                  }}
                  onKeyDown={(event) => {
                    if (
                      event.target !== event.currentTarget ||
                      (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')
                    )
                      return;
                    event.preventDefault();
                    moveAndFocus(
                      index,
                      index + (event.key === 'ArrowUp' ? -1 : 1),
                    );
                  }}
                >
                  {content}
                  <span className="playlist-row-actions">
                    <button
                      type="button"
                      className="icon-button playlist-queue-song"
                      disabled={saving || !track}
                      aria-label={`Add ${title} to queue`}
                      title="Add to queue"
                      onClick={() => {
                        if (track)
                          void run({
                            type: 'append',
                            trackId: track.id,
                            placement: 'end',
                          });
                      }}
                    >
                      <ListPlus size={16} />
                    </button>
                    <button
                      type="button"
                      className="icon-button playlist-remove-song"
                      disabled={saving}
                      aria-label={`Remove ${title} from playlist`}
                      title="Remove from playlist"
                      onClick={() =>
                        setDraft((previous) => ({
                          ...previous,
                          tracks: previous.tracks.filter(
                            (_, position) => position !== index,
                          ),
                        }))
                      }
                    >
                      <Trash2 size={16} />
                    </button>
                  </span>
                </div>
                {dropTarget?.after && placeholder}
              </Fragment>
            ) : (
              <div role="listitem" key={`${index}:${path}`}>
                <button
                  type="button"
                  className={`playlist-view-song${current ? ' current' : ''}`}
                  aria-label={
                    track
                      ? `Play ${track.title} from ${playlist?.name}`
                      : `Missing: ${path}`
                  }
                  aria-current={current ? 'true' : undefined}
                  disabled={!track}
                  onClick={() => play(index)}
                >
                  {content}
                </button>
              </div>
            );
          })}
          {!paths.length && (
            <p className="muted">
              No songs yet.
              {editing
                ? ' Add songs below.'
                : ' Edit this playlist to add songs.'}
            </p>
          )}
        </div>
        {editing && (
          <>
            <button
              type="button"
              className="button secondary playlist-add-songs"
              disabled={saving}
              onClick={() => setShowPicker(!showPicker)}
              aria-expanded={showPicker}
            >
              <ListPlus size={16} />{' '}
              {showPicker ? 'Hide song search' : 'Add songs'}
            </button>
            {showPicker && (
              <div className="playlist-song-search">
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
                <div
                  className="song-picker"
                  aria-label={
                    query.trim() ? 'Search results' : 'Available songs'
                  }
                >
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
                          setDraft((previous) => ({
                            ...previous,
                            tracks: [...previous.tracks, track.relativePath],
                          }))
                        }
                      >
                        <Plus size={16} />
                      </button>
                    </div>
                  ))}
                  {!results.length && (
                    <p className="muted">
                      {query.trim()
                        ? 'No local songs found.'
                        : 'Import music or search online for songs.'}
                    </p>
                  )}
                  {results.length > 50 && (
                    <p className="muted">
                      Showing the first 50 songs. Search to find more.
                    </p>
                  )}
                </div>
                {online.visible && (
                  <div className="playlist-online-results">
                    <h3>Online songs</h3>
                    <p className="song-picker-hint muted">
                      {playlist
                        ? 'Downloads are added to the saved playlist immediately without changing Up next.'
                        : 'Save this playlist before downloading online songs.'}
                    </p>
                    <OnlineSearchStatus search={online} />
                    {online.matches.map((song) => (
                      <OnlineSongRow
                        key={recordingKey(song)}
                        song={song}
                        actionLabel="Download to playlist"
                        disabled={
                          !playlist || saving || pending.has(recordingKey(song))
                        }
                        onSelect={() => downloadToPlaylist(song)}
                      />
                    ))}
                  </div>
                )}
              </div>
            )}
            <div className="form-footer">
              <button
                type="button"
                className="button secondary"
                disabled={saving}
                onClick={() => {
                  if (!playlist) onClose();
                  else {
                    resetDraft();
                    setEditing(false);
                  }
                }}
              >
                Cancel
              </button>
              <button
                className="button primary"
                disabled={!draft.name.trim() || saving}
              >
                {saving ? 'Saving...' : 'Save playlist'}
              </button>
            </div>
          </>
        )}
      </form>
    </Modal>
  );
}
