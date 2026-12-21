import { ListMusic, Plus } from 'lucide-react';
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
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  return (
    <Modal
      title={`Add ${track.title} to playlist`}
      {...(saving ? {} : { onClose, closeOnBackdrop: true })}
    >
      {creating ? (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            setSaving(true);
            void run({
              type: 'savePlaylist',
              name,
              description: '',
              tracks: [track.relativePath],
            }).then((success) => {
              setSaving(false);
              if (success) onClose();
            });
          }}
        >
          <label className="field">
            Playlist name
            <input
              autoFocus
              required
              maxLength={100}
              disabled={saving}
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          <p className="muted">This playlist will include {track.title}.</p>
          <div className="form-footer">
            <button
              type="button"
              className="button secondary"
              disabled={saving}
              onClick={() => setCreating(false)}
            >
              Back
            </button>
            <button
              className="button primary"
              disabled={!name.trim() || saving}
            >
              {saving ? 'Creating...' : 'Create playlist'}
            </button>
          </div>
        </form>
      ) : (
        <>
          <button
            type="button"
            className="button secondary"
            disabled={!state?.settings.libraryRoot || saving}
            onClick={() => setCreating(true)}
          >
            <Plus size={16} /> New playlist
          </button>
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
            <p className="song-picker-hint muted">
              No playlists yet. Create one to add this song.
            </p>
          )}
        </>
      )}
    </Modal>
  );
}
