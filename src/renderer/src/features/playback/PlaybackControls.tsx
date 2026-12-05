import { Pause, Play, SkipForward, Volume2 } from 'lucide-react';
import { IconButton } from '@renderer/shared/components/IconButton';
import { usePlayer } from '@renderer/shared/hooks/usePlayer';
import { formatTime } from '@renderer/shared/utils/format-time';
import { RangeControl } from './RangeControl';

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
