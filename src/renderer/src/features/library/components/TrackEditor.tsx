import { useState } from 'react';
import { Modal } from '@renderer/shared/components/Modal';
import { usePlayer } from '@renderer/shared/hooks/usePlayer';
import type { Track, Command } from '@shared/contracts';
import { MetadataField } from './MetadataField';
import { SongArt } from './SongArt';

export function TrackEditor({
  track,
  onClose,
}: {
  track: Track;
  onClose(): void;
}) {
  const { state, run } = usePlayer();
  const [title, setTitle] = useState(track.title);
  const [artist, setArtist] = useState(
    track.artist === 'Unknown artist' ? '' : track.artist,
  );
  const [saving, setSaving] = useState(false);
  const [album, setAlbum] = useState(track.album);
  const liveTrack = state?.tracks.find((item) => item.id === track.id) ?? track;
  const hasDeezerArtwork = state?.images.some(
    (image) => image.id === liveTrack.imageId && image.provider === 'deezer',
  );
  const artworkAction = (command: Command): void => {
    setSaving(true);
    void run(command).then(() => {
      setSaving(false);
    });
  };
  return (
    <Modal title="Edit song" onClose={onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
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
          });
        }}
      >
        {(['title', 'artist', 'album'] as const).map((field) => (
          <MetadataField
            key={field}
            field={field}
            value={
              field === 'title' ? title : field === 'artist' ? artist : album
            }
            onChange={
              field === 'title'
                ? setTitle
                : field === 'artist'
                  ? setArtist
                  : setAlbum
            }
            onSelect={(suggestion) => {
              if (field === 'title') {
                setTitle(suggestion.title);
                setArtist(suggestion.artist);
                setAlbum(suggestion.album);
              } else if (field === 'artist') setArtist(suggestion.artist);
              else setAlbum(suggestion.album);
            }}
          />
        ))}
        <div className="song-artwork-editor">
          <SongArt track={liveTrack} loading={state?.artworkBusy ?? false} />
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
            {!hasDeezerArtwork && (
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
            )}
          </div>
        </div>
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
