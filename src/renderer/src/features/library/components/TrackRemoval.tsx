import { useState } from 'react';
import { Modal } from '@renderer/shared/components/Modal';
import { usePlayer } from '@renderer/shared/hooks/usePlayer';
import type { Track } from '@shared/contracts';

export function TrackRemoval({
  track,
  onClose,
}: {
  track: Track;
  onClose(): void;
}) {
  const { run } = usePlayer();
  const [removing, setRemoving] = useState(false);
  return (
    <Modal title="Delete song?" {...(removing ? {} : { onClose })}>
      <p>
        Remove “{track.title}” from hum and its queue? Your audio file and
        playlist files will not be deleted. The song will stay removed after
        rescanning.
      </p>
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
            setRemoving(true);
            void run({ type: 'removeTrack', trackId: track.id }).then(
              (success) => {
                setRemoving(false);
                if (success) onClose();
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
