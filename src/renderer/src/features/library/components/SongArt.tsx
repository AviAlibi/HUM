import { LoaderCircle, Music2 } from 'lucide-react';
import { mediaUrl, type Track } from '@shared/contracts';

export function SongArt({
  track,
  small = false,
  loading = false,
}: {
  track?: Track;
  small?: boolean;
  loading?: boolean;
}) {
  return (
    <div className={`song-art ${small ? 'small' : ''}`} aria-hidden="true">
      {track?.imageId ? (
        <img src={mediaUrl('image', track.imageId)} alt="" />
      ) : loading ? (
        <LoaderCircle className="spin" size={small ? 18 : 28} />
      ) : (
        track?.title.slice(0, 1).toUpperCase() || (
          <Music2 size={small ? 18 : 28} />
        )
      )}
    </div>
  );
}
