import { ListMusic } from 'lucide-react';
import { mediaUrl, type Playlist } from '@shared/contracts';

export function PlaylistArtwork({ playlist }: { playlist?: Playlist }) {
  return (
    <div className="playlist-art">
      {playlist?.image ? (
        <img
          src={`${mediaUrl('artwork', playlist.id)}?v=${encodeURIComponent(playlist.updatedAt)}`}
          alt={`${playlist.name} artwork`}
        />
      ) : (
        <ListMusic size={45} />
      )}
    </div>
  );
}
