import { useState } from 'react';
import { ChevronDown, ChevronUp, ExternalLink, Search, X } from 'lucide-react';
import { usePlayer } from '../state';
import {
  IconButton,
  Notices,
  PlaybackControls,
  QueuePanel,
  SongArt,
} from '../components';
import { BrandMark, Wordmark } from '../Brand';

export function Widget() {
  const { state, run } = usePlayer();
  const [expanded, setExpanded] = useState(false);
  const [resizing, setResizing] = useState(false);
  if (!state)
    return (
      <div className="widget">
        <Notices compact />
      </div>
    );
  const current = state.tracks.find(
    (track) => track.id === state.current?.trackId,
  );
  const next = state.tracks.find(
    (track) => track.id === state.upcoming[0]?.trackId,
  );
  const endingSoon =
    state.status === 'playing' &&
    state.duration > 0 &&
    state.duration - state.position <= 12;
  return (
    <div className={`widget ${expanded ? 'expanded' : ''}`}>
      <div className="widget-header drag-region">
        <span className="widget-brand">
          <BrandMark size={18} />
          <Wordmark />
        </span>
        <div className="no-drag">
          <IconButton
            label="Open library"
            onClick={() => void run({ type: 'showLibrary' })}
          >
            <ExternalLink size={13} />
          </IconButton>
          <IconButton
            label="Quick song search"
            onClick={() => void run({ type: 'openSearch' })}
          >
            <Search size={13} />
          </IconButton>
          <IconButton
            label={expanded ? 'Collapse widget' : 'Expand widget'}
            disabled={resizing}
            aria-busy={resizing}
            onClick={() => {
              setResizing(true);
              void run({ type: 'expandWidget', expanded: !expanded }).then(
                (success) => {
                  if (success) setExpanded(!expanded);
                  setResizing(false);
                },
              );
            }}
          >
            {expanded ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
          </IconButton>
          <IconButton
            label="Hide widget"
            onClick={() => void run({ type: 'toggleWidget' })}
          >
            <X size={14} />
          </IconButton>
        </div>
      </div>
      <div className="widget-song">
        <SongArt {...(current ? { track: current } : {})} />
        <div className="track-copy">
          <strong>{current?.title ?? 'Nothing playing'}</strong>
          <span>
            {current?.artist ?? 'Add a song to get started'}
            {state.status === 'error' ? ' · Playback error' : ''}
          </span>
        </div>
      </div>
      <PlaybackControls compact />
      <div
        className={`up-next-flash ${endingSoon ? 'flashing' : ''}`}
        aria-live="polite"
      >
        <span>Up next</span>
        <strong>{next?.title ?? 'No queued songs'}</strong>
      </div>
      {expanded && (
        <>
          <QueuePanel widget />
          <Notices compact />
        </>
      )}
    </div>
  );
}
