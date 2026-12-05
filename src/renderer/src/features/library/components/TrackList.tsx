import { Play } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { usePlayer } from '@renderer/shared/hooks/usePlayer';
import { formatTime } from '@renderer/shared/utils/format-time';
import type { Track } from '@shared/contracts';
import { PlaylistSelector } from './PlaylistSelector';
import { SongArt } from './SongArt';
import { TrackEditor } from './TrackEditor';
import { TrackMenu } from './TrackMenu';
import { TrackRemoval } from './TrackRemoval';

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
