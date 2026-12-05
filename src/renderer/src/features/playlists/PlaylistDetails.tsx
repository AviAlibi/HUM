import { Pencil, Pause, Play, Repeat2, Shuffle, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Modal } from '@renderer/shared/components/Modal';
import { usePlayer } from '@renderer/shared/hooks/usePlayer';
import { formatTime } from '@renderer/shared/utils/format-time';
import type { Playlist } from '@shared/contracts';
import { PlaylistArtwork } from './PlaylistArtwork';

export function PlaylistDetails({
  playlist,
  onClose,
  onEdit,
  onDelete,
}: {
  playlist: Playlist;
  onClose(): void;
  onEdit(): void;
  onDelete(): void;
}) {
  const { state, run } = usePlayer();
  const [shuffle, setShuffle] = useState(false);
  const [loop, setLoop] = useState(false);
  if (!state) return null;
  const byPath = new Map(
    state.tracks.map((track) => [track.relativePath, track]),
  );
  const playback =
    state.playlistPlayback?.playlistId === playlist.id
      ? state.playlistPlayback
      : null;
  const shuffled = playback?.shuffled ?? shuffle;
  const looping = playback ? state.loopQueue : loop;
  const playing =
    !!playback &&
    !!state.current &&
    (state.status === 'playing' || state.status === 'loading');
  const play = (startIndex?: number): void => {
    void run({
      type: 'playPlaylist',
      playlistId: playlist.id,
      ...(startIndex === undefined ? {} : { startIndex }),
      shuffle: shuffled,
      loop: looping,
    });
  };
  return (
    <Modal
      title="Playlist details"
      className="playlist-modal"
      onClose={onClose}
      closeOnBackdrop
    >
      <div className="playlist-hero">
        <PlaylistArtwork playlist={playlist} />
        <div>
          <span className="eyebrow">Playlist</span>
          <h2>{playlist.name}</h2>
          <p className="muted">{playlist.description || 'No description'}</p>
          <span className="muted">{playlist.tracks.length} songs</span>
        </div>
      </div>
      <div className="playlist-modal-actions">
        <button
          className="button primary"
          aria-label={`${playing ? 'Pause' : 'Play'} ${playlist.name}`}
          disabled={!playlist.tracks.some((path) => byPath.has(path))}
          onClick={() => {
            if (playback && state.current) void run({ type: 'togglePlayback' });
            else play();
          }}
        >
          {playing ? <Pause size={16} /> : <Play size={16} />}{' '}
          {playing ? 'Pause' : 'Play'}
        </button>
        <button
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
          className={`button secondary${looping ? ' active' : ''}`}
          aria-label={`Loop ${playlist.name}`}
          aria-pressed={looping}
          onClick={() => {
            if (playback) void run({ type: 'setLoopQueue', enabled: !looping });
            else setLoop(!loop);
          }}
        >
          <Repeat2 size={16} /> Loop
        </button>
        <button
          className="button secondary"
          aria-label={`Edit ${playlist.name}`}
          onClick={onEdit}
        >
          <Pencil size={16} /> Edit
        </button>
        <button
          className="button danger"
          aria-label={`Delete ${playlist.name}`}
          onClick={onDelete}
        >
          <Trash2 size={16} /> Delete
        </button>
      </div>
      <p className="song-picker-hint muted">
        Playing a playlist replaces Up next. Add to queue on the card keeps your
        existing queue.
      </p>
      <div
        className="playlist-view-songs"
        role="list"
        aria-label={`${playlist.name} songs`}
      >
        <div className="playlist-song-heading muted" aria-hidden="true">
          <span>Track</span>
          <span>Album</span>
          <span>Length</span>
        </div>
        {playlist.tracks.map((path, index) => {
          const track = byPath.get(path);
          const entry = playback?.entries.find(
            (item) => item.playlistIndex === index,
          );
          const current =
            !!entry &&
            entry.id === state.current?.id &&
            track?.id === state.current?.trackId;
          return (
            <div role="listitem" key={`${index}:${path}`}>
              <button
                className={`playlist-view-song${current ? ' current' : ''}`}
                aria-label={
                  track
                    ? `Play ${track.title} from ${playlist.name}`
                    : `Missing: ${path}`
                }
                aria-current={current ? 'true' : undefined}
                disabled={!track}
                onClick={() => play(index)}
              >
                <span>
                  {current && <Play size={13} aria-hidden="true" />}
                  <span>
                    {track?.title ?? `Missing: ${path}`}
                    <small>{track?.artist ?? 'Unavailable'}</small>
                  </span>
                </span>
                <span className="muted">{track?.album ?? '-'}</span>
                <span className="muted">
                  {track ? formatTime(track.duration) : '-'}
                </span>
              </button>
            </div>
          );
        })}
        {!playlist.tracks.length && (
          <p className="muted">No songs yet. Edit this playlist to add some.</p>
        )}
      </div>
    </Modal>
  );
}
