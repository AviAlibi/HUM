import {
  ArrowDown,
  ArrowUp,
  ListMusic,
  PictureInPicture2,
  Plus,
  Repeat,
  Trash2,
  X,
} from 'lucide-react';
import { useState } from 'react';
import { EmptyState } from '@renderer/shared/components/EmptyState';
import { IconButton } from '@renderer/shared/components/IconButton';
import { Modal } from '@renderer/shared/components/Modal';
import { usePlayer } from '@renderer/shared/hooks/usePlayer';

export function QueuePanel({ widget = false }: { widget?: boolean }) {
  const { state, run } = usePlayer();
  const [confirmClear, setConfirmClear] = useState(false);
  const [clearing, setClearing] = useState(false);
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
                setClearing(true);
                void run({ type: 'clearQueue' }).then((success) => {
                  setClearing(false);
                  if (success) setConfirmClear(false);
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
