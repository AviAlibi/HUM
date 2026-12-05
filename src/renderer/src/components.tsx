import {
  useEffect,
  useId,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type ReactNode,
  type CSSProperties,
} from 'react';
import {
  ArrowDown,
  AlertCircle,
  ArrowUp,
  Check,
  ListMusic,
  Info,
  Music2,
  Pause,
  Pencil,
  PictureInPicture2,
  Play,
  Plus,
  Repeat,
  Search,
  SkipForward,
  Trash2,
  Volume2,
  X,
} from 'lucide-react';
import { usePlayer } from './state';
import type { Track } from '../../shared/contracts';

export function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds)) return '0:00';
  return `${Math.floor(seconds / 60)}:${Math.floor(seconds % 60)
    .toString()
    .padStart(2, '0')}`;
}

export function IconButton({
  label,
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button
      type="button"
      className="icon-button"
      aria-label={label}
      title={label}
      {...props}
    >
      {children}
    </button>
  );
}

export function EmptyState({
  title,
  children,
  icon = <Music2 size={30} />,
}: {
  title: string;
  children?: ReactNode;
  icon?: ReactNode;
}) {
  return (
    <div className="empty-state">
      <div className="empty-icon">{icon}</div>
      <h3>{title}</h3>
      {children && <div className="muted">{children}</div>}
    </div>
  );
}

export function SongArt({
  track,
  small = false,
}: {
  track?: Track;
  small?: boolean;
}) {
  return (
    <div className={`song-art ${small ? 'small' : ''}`} aria-hidden="true">
      {track?.title.slice(0, 1).toUpperCase() || (
        <Music2 size={small ? 18 : 28} />
      )}
    </div>
  );
}

export function Notices({ compact = false }: { compact?: boolean }) {
  const { state, run, error, clearError } = usePlayer();
  const notices = compact ? state?.notices.slice(-1) : state?.notices;
  return (
    <div className="notices" aria-live="polite">
      {error && (
        <div className="notice error" role="alert">
          <AlertCircle size={16} className="notice-icon" aria-hidden="true" />
          <span>{error}</span>
          <IconButton label="Dismiss error" onClick={clearError}>
            <X size={14} />
          </IconButton>
        </div>
      )}
      {notices?.map((notice) => (
        <div
          key={notice.id}
          className={`notice ${notice.level}`}
          role={notice.level === 'error' ? 'alert' : 'status'}
        >
          {notice.level === 'error' ? (
            <AlertCircle size={16} className="notice-icon" aria-hidden="true" />
          ) : (
            <Info size={16} className="notice-icon" aria-hidden="true" />
          )}
          <span>{notice.message}</span>
          <IconButton
            label="Dismiss notification"
            onClick={() => void run({ type: 'dismissNotice', id: notice.id })}
          >
            <X size={14} />
          </IconButton>
        </div>
      ))}
    </div>
  );
}

function RangeControl({
  label,
  value,
  max,
  step,
  disabled = false,
  onChange,
}: {
  label: string;
  value: number;
  max: number;
  step: number;
  disabled?: boolean;
  onChange(value: number): void;
}) {
  const [draft, setDraft] = useState(value);
  const [dragging, setDragging] = useState(false);
  useEffect(() => {
    if (!dragging) setDraft(value);
  }, [value, dragging]);
  const trackStyle: CSSProperties & { '--range-progress': string } = {
    '--range-progress': `${max > 0 ? Math.max(0, Math.min(draft / max, 1)) * 100 : 0}%`,
  };
  return (
    <input
      aria-label={label}
      type="range"
      min="0"
      max={max}
      step={step}
      value={Math.min(draft, max)}
      disabled={disabled}
      style={trackStyle}
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId);
        setDragging(true);
      }}
      onPointerUp={() => setDragging(false)}
      onPointerCancel={() => setDragging(false)}
      onChange={(event) => {
        const next = Number(event.target.value);
        // React must update the controlled value immediately; waiting for IPC
        // restores the old value between native input/change events.
        setDraft(next);
        onChange(next);
      }}
    />
  );
}

export function PlaybackControls({ compact = false }: { compact?: boolean }) {
  const { state, run } = usePlayer();
  if (!state) return null;
  const playing = state.status === 'playing' || state.status === 'loading';
  return (
    <div className={`playback-controls ${compact ? 'compact' : ''}`}>
      <div className="transport">
        <IconButton
          label={playing ? 'Pause' : 'Play'}
          disabled={!state.current && !state.upcoming.length}
          onClick={() => void run({ type: 'togglePlayback' })}
        >
          {playing ? (
            <Pause size={20} fill="currentColor" />
          ) : (
            <Play size={20} fill="currentColor" />
          )}
        </IconButton>
        <IconButton
          label="Skip current song"
          disabled={!state.current && !state.upcoming.length}
          onClick={() => void run({ type: 'skip' })}
        >
          <SkipForward size={19} />
        </IconButton>
      </div>
      <div className="seek">
        {!compact && <span>{formatTime(state.position)}</span>}
        <RangeControl
          label="Playback position"
          max={state.duration || 1}
          step={0.5}
          value={Math.min(state.position, state.duration || 1)}
          disabled={!state.current}
          onChange={(position) => void run({ type: 'seek', position })}
        />
        {!compact && <span>{formatTime(state.duration)}</span>}
      </div>
      {!compact && (
        <div className="volume">
          <Volume2 size={16} />
          <RangeControl
            label="Volume"
            max={1}
            step={0.05}
            value={state.settings.volume}
            onChange={(volume) => void run({ type: 'volume', volume })}
          />
        </div>
      )}
    </div>
  );
}

export function QueuePanel({ widget = false }: { widget?: boolean }) {
  const { state, run, error, clearError } = usePlayer();
  const [confirmClear, setConfirmClear] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [clearFailed, setClearFailed] = useState(false);
  if (!state) return null;
  const byId = new Map(state.tracks.map((track) => [track.id, track]));
  const current = state.current ? byId.get(state.current.trackId) : undefined;
  return (
    <>
      <section
        className={`queue-panel ${widget ? 'widget-queue' : ''}`}
        aria-label="Playback queue"
      >
        <div className="section-heading">
          <h2>
            <ListMusic size={17} /> Up next{' '}
            <span className="count">{state.upcoming.length}</span>
          </h2>
          <div className="queue-header-actions">
            <IconButton
              label="Loop queue"
              aria-pressed={state.loopQueue}
              disabled={!state.settings.libraryRoot}
              onClick={() =>
                void run({ type: 'setLoopQueue', enabled: !state.loopQueue })
              }
            >
              <Repeat size={16} />
            </IconButton>
            {!widget && (
              <IconButton
                label="Show / hide widget"
                onClick={() => void run({ type: 'toggleWidget' })}
              >
                <PictureInPicture2 size={16} />
              </IconButton>
            )}
            <IconButton
              label="Clear upcoming queue"
              disabled={!state.upcoming.length}
              onClick={() => {
                setClearFailed(false);
                setConfirmClear(true);
              }}
            >
              <Trash2 size={15} />
            </IconButton>
          </div>
        </div>
        {!widget && current && (
          <div className="queue-current">
            <span className="eyebrow">Now playing</span>
            <strong>{current.title}</strong>
            <span className="muted">{current.artist}</span>
            <button
              className="text-button"
              onClick={() => void run({ type: 'removeCurrent' })}
            >
              Remove current & skip
            </button>
          </div>
        )}
        <div className="queue-items">
          {!state.upcoming.length && (
            <EmptyState title="No queued songs" icon={<ListMusic size={27} />}>
              <p>Add songs from your library or quick search.</p>
            </EmptyState>
          )}
          {state.upcoming.map((entry, index) => {
            const track = byId.get(entry.trackId);
            return (
              <div
                className="queue-item"
                key={entry.id}
                data-testid="queue-entry"
              >
                <span className="queue-number">{index + 1}</span>
                <div className="track-copy">
                  <strong>{track?.title ?? 'Missing song'}</strong>
                  <span>{track?.artist ?? 'Rescan your library'}</span>
                </div>
                <div className="queue-actions">
                  <IconButton
                    label={`Move ${track?.title ?? 'song'} up`}
                    disabled={index === 0}
                    onClick={() =>
                      void run({
                        type: 'moveEntry',
                        entryId: entry.id,
                        direction: 'up',
                      })
                    }
                  >
                    <ArrowUp size={13} />
                  </IconButton>
                  <IconButton
                    label={`Move ${track?.title ?? 'song'} down`}
                    disabled={index === state.upcoming.length - 1}
                    onClick={() =>
                      void run({
                        type: 'moveEntry',
                        entryId: entry.id,
                        direction: 'down',
                      })
                    }
                  >
                    <ArrowDown size={13} />
                  </IconButton>
                  <IconButton
                    label={`Remove ${track?.title ?? 'song'} from queue`}
                    onClick={() =>
                      void run({ type: 'removeEntry', entryId: entry.id })
                    }
                  >
                    <X size={14} />
                  </IconButton>
                </div>
              </div>
            );
          })}
        </div>
        {widget && (
          <div className="queue-footer">
            <button
              className="text-button"
              onClick={() => void run({ type: 'openSearch' })}
            >
              <Plus size={14} /> Add song
            </button>
          </div>
        )}
      </section>
      {confirmClear && (
        <Modal title="Clear queue?" onClose={() => setConfirmClear(false)}>
          <p>
            Remove all songs from Up next? The current song will keep playing.
            {state.loopQueue && ' Looping will also turn off.'}
          </p>
          {clearFailed && (
            <p className="form-error" role="alert">
              {error || 'Could not clear the queue.'}
            </p>
          )}
          <div className="form-footer">
            <button
              className="button secondary"
              disabled={clearing}
              onClick={() => setConfirmClear(false)}
              autoFocus
            >
              Cancel
            </button>
            <button
              className="button danger"
              disabled={clearing}
              onClick={() => {
                clearError();
                setClearFailed(false);
                setClearing(true);
                void run({ type: 'clearQueue' }).then((success) => {
                  setClearing(false);
                  if (success) setConfirmClear(false);
                  else setClearFailed(true);
                });
              }}
            >
              {clearing ? 'Clearing...' : 'Clear queue'}
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}

function TrackEditor({ track, onClose }: { track: Track; onClose(): void }) {
  const { run, error, clearError } = usePlayer();
  const [title, setTitle] = useState(track.title);
  const [artist, setArtist] = useState(
    track.artist === 'Unknown artist' ? '' : track.artist,
  );
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  return (
    <Modal title="Edit song" onClose={onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          clearError();
          setFailed(false);
          setSaving(true);
          void run({
            type: 'updateTrackDetails',
            trackId: track.id,
            title,
            artist,
          }).then((success) => {
            setSaving(false);
            if (success) onClose();
            else setFailed(true);
          });
        }}
      >
        <label className="field">
          Title
          <input
            autoFocus
            required
            maxLength={200}
            value={title}
            onChange={(event) => setTitle(event.target.value)}
          />
        </label>
        <label className="field">
          Artist
          <input
            maxLength={200}
            value={artist}
            onChange={(event) => setArtist(event.target.value)}
            placeholder="Artist name"
          />
        </label>
        <p className="hint">
          Changes apply in hum. Audio files are not modified.
        </p>
        {failed && (
          <p className="form-error" role="alert">
            {error || 'Could not save song details.'}
          </p>
        )}
        <div className="form-footer">
          <button type="button" className="button secondary" onClick={onClose}>
            Cancel
          </button>
          <button className="button primary" disabled={!title.trim() || saving}>
            {saving ? 'Saving...' : 'Save changes'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function TrackList({ tracks }: { tracks: Track[] }) {
  const { state, run } = usePlayer();
  const [editing, setEditing] = useState<Track | null>(null);
  return (
    <>
      <div className="track-list" role="list" aria-label="Songs">
        {tracks.map((track, index) => (
          <div
            className={`track-row ${state?.current?.trackId === track.id ? 'active' : ''}`}
            role="listitem"
            aria-current={
              state?.current?.trackId === track.id ? 'true' : undefined
            }
            key={track.id}
          >
            <span className="track-index">
              {state?.current?.trackId === track.id ? (
                <Play
                  size={12}
                  fill="currentColor"
                  aria-label="Current track"
                />
              ) : (
                index + 1
              )}
            </span>
            <SongArt track={track} small />
            <div className="track-copy">
              <strong>{track.title}</strong>
              <span>{track.artist}</span>
            </div>
            <span className="track-album muted">
              {track.album || 'No album'}
            </span>
            <span className="track-duration">{formatTime(track.duration)}</span>
            <IconButton
              label={`Play ${track.title}`}
              onClick={() => void run({ type: 'playNow', trackId: track.id })}
            >
              <Play size={16} />
            </IconButton>
            <IconButton
              label={`Queue ${track.title}`}
              onClick={() => void run({ type: 'append', trackId: track.id })}
            >
              <Plus size={17} />
            </IconButton>
            <IconButton
              label={`Edit ${track.title}`}
              onClick={() => setEditing(track)}
            >
              <Pencil size={15} />
            </IconButton>
          </div>
        ))}
      </div>
      {editing && (
        <TrackEditor track={editing} onClose={() => setEditing(null)} />
      )}
    </>
  );
}

export function SearchField({
  value,
  onChange,
  placeholder = 'Search songs, artists, albums...',
  inputRef,
}: {
  value: string;
  onChange(value: string): void;
  placeholder?: string;
  inputRef?: React.RefObject<HTMLInputElement | null>;
}) {
  return (
    <label className="search-field">
      <Search size={17} />
      <input
        ref={inputRef}
        aria-label="Search songs"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
      />
      {value && (
        <IconButton label="Clear search" onClick={() => onChange('')}>
          <X size={14} />
        </IconButton>
      )}
    </label>
  );
}

export function Modal({
  title,
  children,
  onClose,
}: {
  title: string;
  children: ReactNode;
  onClose?: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const element = ref.current;
    element?.showModal();
    return () => {
      element?.close();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className="modal"
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        onClose?.();
      }}
    >
      <div className="section-heading">
        <h2 id={titleId}>{title}</h2>
        {onClose && (
          <IconButton label="Close dialog" onClick={onClose}>
            <X size={19} />
          </IconButton>
        )}
      </div>
      {children}
    </dialog>
  );
}

export function SavedIndicator() {
  return (
    <span className="saved">
      <Check size={12} /> Saved locally
    </span>
  );
}
