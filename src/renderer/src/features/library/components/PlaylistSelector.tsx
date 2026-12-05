import { ListMusic } from 'lucide-react';
import { useState } from 'react';
import { Modal } from '@renderer/shared/components/Modal';
import { usePlayer } from '@renderer/shared/hooks/usePlayer';
import type { Track } from '@shared/contracts';

export function PlaylistSelector({
  track,
  onClose,
}: {
  track: Track;
  onClose(): void;
}) {
  const { state, run } = usePlayer();
  const [saving, setSaving] = useState(false);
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
                setSaving(true);
                void run({
                  type: 'addTrackToPlaylist',
                  playlistId: playlist.id,
                  trackId: track.id,
                }).then((success) => {
                  setSaving(false);
                  if (success) onClose();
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
    </Modal>
  );
}
