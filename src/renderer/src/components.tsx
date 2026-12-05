import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type ReactNode,
  type CSSProperties,
} from 'react';
import { createPortal } from 'react-dom';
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
import { mediaUrl, type Track, type Command } from '../../shared/contracts';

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
      {track?.imageId ? (
        <img src={mediaUrl('image', track.imageId)} alt="" />
      ) : (
        track?.title.slice(0, 1).toUpperCase() || (
          <Music2 size={small ? 18 : 28} />
        )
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
            {widget && (
              <IconButton
                label="Add song"
                onClick={() => void run({ type: 'openSearch' })}
              >
                <Plus size={16} />
              </IconButton>
            )}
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
  const { state, run, error, clearError } = usePlayer();
  const [title, setTitle] = useState(track.title);
  const [artist, setArtist] = useState(
    track.artist === 'Unknown artist' ? '' : track.artist,
  );
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const [album, setAlbum] = useState(track.album);
  const [confirmArtwork, setConfirmArtwork] = useState(false);
  const [lookupRequested, setLookupRequested] = useState(false);
  const liveTrack = state?.tracks.find((item) => item.id === track.id) ?? track;
  const artistId = liveTrack.artistId;
  const albumId = liveTrack.albumId;
  const onlineImage = state?.images.find(
    (image) => image.id === liveTrack.imageId && image.provider === 'deezer',
  );
  const lookupNotice = state?.notices.at(-1);
  const artworkAction = (command: Command): void => {
    setLookupRequested(command.type === 'findArtwork');
    clearError();
    setFailed(false);
    setSaving(true);
    void run(command).then((success) => {
      setSaving(false);
      setFailed(!success);
      if (success) setConfirmArtwork(false);
    });
  };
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
            album,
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
          Details and image choices are saved in hum. Audio files change only
          when you confirm writing MP3 artwork.
        </p>
        <label className="field">
          Album
          <input
            maxLength={200}
            value={album}
            onChange={(event) => setAlbum(event.target.value)}
            placeholder="Album name"
          />
        </label>
        <div className="song-artwork-editor">
          <SongArt track={liveTrack} />
          <div className="artwork-actions">
            <button
              type="button"
              className="button secondary"
              disabled={saving}
              onClick={() =>
                artworkAction({
                  type: 'chooseEntityImage',
                  entity: 'song',
                  id: track.id,
                })
              }
            >
              Choose song artwork
            </button>
            {artistId && (
              <button
                type="button"
                className="button secondary"
                disabled={
                  saving ||
                  artist !==
                    (track.artist === 'Unknown artist' ? '' : track.artist)
                }
                onClick={() =>
                  artworkAction({
                    type: 'chooseEntityImage',
                    entity: 'artist',
                    id: artistId,
                  })
                }
              >
                Choose artist artwork
              </button>
            )}
            {albumId && (
              <button
                type="button"
                className="button secondary"
                disabled={saving || album !== track.album}
                onClick={() =>
                  artworkAction({
                    type: 'chooseEntityImage',
                    entity: 'album',
                    id: albumId,
                  })
                }
              >
                Choose album artwork
              </button>
            )}
          </div>
          <div className="artwork-actions">
            <button
              type="button"
              className="button secondary"
              disabled={
                saving ||
                state?.artworkBusy ||
                title !== track.title ||
                artist !==
                  (track.artist === 'Unknown artist' ? '' : track.artist) ||
                album !== track.album
              }
              onClick={() =>
                artworkAction({ type: 'findArtwork', trackId: track.id })
              }
            >
              {state?.artworkBusy
                ? 'Finding artwork...'
                : 'Find artwork online'}
            </button>
            {onlineImage && (
              <button
                type="button"
                className="text-button"
                onClick={() =>
                  artworkAction({
                    type: 'openArtworkSource',
                    imageId: onlineImage.id,
                  })
                }
              >
                Artwork from Deezer
              </button>
            )}
          </div>
          <p className="hint">
            Online lookup sends the saved title and artist to Deezer. Save
            changed details before looking up artwork.
          </p>
          <div aria-live="polite">
            {lookupRequested && !failed && lookupNotice && (
              <p
                className={
                  lookupNotice.level === 'error' ? 'form-error' : 'hint'
                }
                role={lookupNotice.level === 'error' ? 'alert' : undefined}
              >
                {lookupNotice.message}
              </p>
            )}
          </div>
        </div>
        {/\.mp3$/i.test(track.relativePath) &&
          (confirmArtwork ? (
            <section aria-label="Confirm MP3 artwork">
              <p className="hint">
                Replace the original MP3's embedded cover with this artwork?
                Other tags and audio are preserved.
              </p>
              <div className="artwork-actions">
                <button
                  type="button"
                  className="button secondary"
                  disabled={saving}
                  onClick={() => setConfirmArtwork(false)}
                >
                  Cancel writing
                </button>
                <button
                  type="button"
                  className="button primary"
                  disabled={saving}
                  onClick={() =>
                    artworkAction({
                      type: 'embedTrackArtwork',
                      trackId: track.id,
                    })
                  }
                >
                  Confirm writing MP3 artwork
                </button>
              </div>
            </section>
          ) : (
            <button
              type="button"
              className="button secondary"
              disabled={saving || !liveTrack.imageId}
              onClick={() => setConfirmArtwork(true)}
            >
              Write artwork to MP3
            </button>
          ))}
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

function TrackMenu({
  track,
  x,
  y,
  onClose,
  onSelect,
}: {
  track: Track;
  x: number;
  y: number;
  onClose(restoreFocus?: boolean): void;
  onSelect(action: 'append' | 'playlist' | 'edit' | 'delete'): void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const bounds = element.getBoundingClientRect();
    element.style.left = `${Math.max(8, Math.min(x, window.innerWidth - bounds.width - 8))}px`;
    element.style.top = `${Math.max(8, Math.min(y, window.innerHeight - bounds.height - 8))}px`;
    element
      .querySelector<HTMLButtonElement>('button')
      ?.focus({ preventScroll: true });
  }, [x, y]);
  useEffect(() => {
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !ref.current?.contains(event.target))
        onClose(false);
    };
    const dismiss = () => onClose(false);
    document.addEventListener('pointerdown', outside);
    window.addEventListener('blur', dismiss);
    window.addEventListener('resize', dismiss);
    window.addEventListener('scroll', dismiss, true);
    return () => {
      document.removeEventListener('pointerdown', outside);
      window.removeEventListener('blur', dismiss);
      window.removeEventListener('resize', dismiss);
      window.removeEventListener('scroll', dismiss, true);
    };
  }, [onClose]);
  return createPortal(
    <div
      ref={ref}
      role="menu"
      aria-label={`Actions for ${track.title}`}
      className="track-context-menu"
      style={{ left: x, top: y }}
      onContextMenu={(event) => event.preventDefault()}
      onKeyDown={(event) => {
        if (event.key === 'Escape' || event.key === 'Tab') {
          if (event.key === 'Escape') event.preventDefault();
          event.stopPropagation();
          onClose();
          return;
        }
        const items = Array.from(
          event.currentTarget.querySelectorAll<HTMLButtonElement>('button'),
        );
        const index = items.findIndex(
          (item) => item === document.activeElement,
        );
        const next =
          event.key === 'ArrowDown'
            ? (index + 1) % items.length
            : event.key === 'ArrowUp'
              ? (index - 1 + items.length) % items.length
              : event.key === 'Home'
                ? 0
                : event.key === 'End'
                  ? items.length - 1
                  : null;
        if (next !== null) {
          event.preventDefault();
          items[next]?.focus();
        }
      }}
    >
      <button
        role="menuitem"
        className="menu-append"
        onClick={() => onSelect('append')}
      >
        <Plus size={16} /> Add to queue
      </button>
      <button
        role="menuitem"
        className="menu-edit"
        onClick={() => onSelect('edit')}
      >
        <Pencil size={16} /> Edit song
      </button>
      <button role="menuitem" onClick={() => onSelect('playlist')}>
        <ListMusic size={16} /> Add to playlist
      </button>
      <button
        role="menuitem"
        className="menu-delete"
        onClick={() => onSelect('delete')}
      >
        <Trash2 size={16} /> Delete song
      </button>
    </div>,
    document.body,
  );
}

function PlaylistSelector({
  track,
  onClose,
}: {
  track: Track;
  onClose(): void;
}) {
  const { state, run, error, clearError } = usePlayer();
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  return (
    <Modal
      title={`Add ${track.title} to playlist`}
      {...(saving ? {} : { onClose, closeOnBackdrop: true })}
    >
      {state?.playlists.length ? (
        <div className="playlist-selector">
          {state.playlists.map((playlist) => (
            <button
              type="button"
              className="playlist-selector-item"
              key={playlist.id}
              disabled={saving}
              onClick={() => {
                clearError();
                setFailed(false);
                setSaving(true);
                void run({
                  type: 'addTrackToPlaylist',
                  playlistId: playlist.id,
                  trackId: track.id,
                }).then((success) => {
                  setSaving(false);
                  if (success) onClose();
                  else setFailed(true);
                });
              }}
            >
              <ListMusic size={16} /> {playlist.name}
            </button>
          ))}
        </div>
      ) : (
        <p>No playlists yet. Create one from the Playlists page.</p>
      )}
      {failed && (
        <p className="form-error" role="alert">
          {error || 'Could not add song to playlist.'}
        </p>
      )}
    </Modal>
  );
}

function TrackRemoval({ track, onClose }: { track: Track; onClose(): void }) {
  const { run, error, clearError } = usePlayer();
  const [removing, setRemoving] = useState(false);
  const [failed, setFailed] = useState(false);
  return (
    <Modal title="Delete song?" {...(removing ? {} : { onClose })}>
      <p>
        Remove “{track.title}” from hum and its queue? Your audio file and
        playlist files will not be deleted. The song will stay removed after
        rescanning.
      </p>
      {failed && (
        <p className="form-error" role="alert">
          {error || 'Could not remove song.'}
        </p>
      )}
      <div className="form-footer">
        <button
          className="button secondary"
          disabled={removing}
          onClick={onClose}
        >
          Cancel
        </button>
        <button
          className="button danger"
          disabled={removing}
          onClick={() => {
            clearError();
            setFailed(false);
            setRemoving(true);
            void run({ type: 'removeTrack', trackId: track.id }).then(
              (success) => {
                setRemoving(false);
                if (success) onClose();
                else setFailed(true);
              },
            );
          }}
        >
          {removing ? 'Removing...' : 'Delete song'}
        </button>
      </div>
    </Modal>
  );
}

export function TrackList({ tracks }: { tracks: Track[] }) {
  const { state, run } = usePlayer();
  const [editing, setEditing] = useState<Track | null>(null);
  const [removing, setRemoving] = useState<Track | null>(null);
  const [addingToPlaylist, setAddingToPlaylist] = useState<Track | null>(null);
  const [menu, setMenu] = useState<{
    track: Track;
    x: number;
    y: number;
  } | null>(null);
  const menuTarget = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (menu && !tracks.some((track) => track.id === menu.track.id))
      setMenu(null);
  }, [tracks, menu]);
  const closeMenu = (restoreFocus = true) => {
    setMenu(null);
    if (restoreFocus) menuTarget.current?.focus({ preventScroll: true });
  };
  const openMenu = (
    track: Track,
    target: HTMLButtonElement,
    x?: number,
    y?: number,
  ) => {
    target.focus({ preventScroll: true });
    menuTarget.current = target;
    const bounds = target.getBoundingClientRect();
    setMenu({ track, x: x ?? bounds.left, y: y ?? bounds.bottom });
  };
  return (
    <>
      <div className="track-list" role="list" aria-label="Songs">
        {tracks.map((track) => (
          <div role="listitem" key={track.id}>
            <button
              type="button"
              className={`track-row ${state?.current?.trackId === track.id ? 'active' : ''}`}
              aria-label={`Play ${track.title}`}
              aria-haspopup="menu"
              aria-expanded={menu?.track.id === track.id}
              aria-current={
                state?.current?.trackId === track.id ? 'true' : undefined
              }
              onClick={() => {
                closeMenu(false);
                void run({ type: 'playNow', trackId: track.id });
              }}
              onContextMenu={(event) => {
                event.preventDefault();
                openMenu(
                  track,
                  event.currentTarget,
                  event.clientX || undefined,
                  event.clientY || undefined,
                );
              }}
              onKeyDown={(event) => {
                if (
                  event.key === 'ContextMenu' ||
                  (event.shiftKey && event.key === 'F10')
                ) {
                  event.preventDefault();
                  openMenu(track, event.currentTarget);
                }
              }}
            >
              <span className="track-artwork">
                <SongArt track={track} small />
                {state?.current?.trackId === track.id && (
                  <Play
                    className="current-track-marker"
                    size={12}
                    fill="currentColor"
                    aria-label="Current track"
                  />
                )}
              </span>
              <span className="track-copy">
                <strong>{track.title}</strong>
                <span>{track.artist}</span>
              </span>
              <span className="track-album muted">
                {track.album || 'No album'}
              </span>
              <span className="track-duration">
                {formatTime(track.duration)}
              </span>
            </button>
          </div>
        ))}
      </div>
      {editing && (
        <TrackEditor track={editing} onClose={() => setEditing(null)} />
      )}
      {removing && (
        <TrackRemoval track={removing} onClose={() => setRemoving(null)} />
      )}
      {addingToPlaylist && (
        <PlaylistSelector
          track={addingToPlaylist}
          onClose={() => setAddingToPlaylist(null)}
        />
      )}
      {menu && (
        <TrackMenu
          {...menu}
          onClose={closeMenu}
          onSelect={(action) => {
            closeMenu();
            if (action === 'append')
              void run({
                type: 'append',
                trackId: menu.track.id,
                placement: 'end',
              });
            else if (action === 'edit') setEditing(menu.track);
            else if (action === 'playlist') setAddingToPlaylist(menu.track);
            else setRemoving(menu.track);
          }}
        />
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
  closeOnBackdrop = false,
  className = '',
}: {
  title: string;
  children: ReactNode;
  onClose?: () => void;
  closeOnBackdrop?: boolean;
  className?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const backdropPressed = useRef(false);
  const titleId = useId();
  const isBackdrop = (event: React.MouseEvent<HTMLDialogElement>) => {
    if (event.target !== event.currentTarget) return false;
    const bounds = event.currentTarget.getBoundingClientRect();
    return (
      event.clientX < bounds.left ||
      event.clientX > bounds.right ||
      event.clientY < bounds.top ||
      event.clientY > bounds.bottom
    );
  };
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
      className={`modal ${className}`.trim()}
      aria-labelledby={titleId}
      onPointerDown={(event) => {
        backdropPressed.current = closeOnBackdrop && isBackdrop(event);
      }}
      onClick={(event) => {
        if (closeOnBackdrop && backdropPressed.current && isBackdrop(event))
          onClose?.();
        backdropPressed.current = false;
      }}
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
