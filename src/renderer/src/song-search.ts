import type { OnlineSong } from '../../shared/contracts';

export async function handleSongSearch(song: OnlineSong): Promise<void> {
  await window.desktop.execute({
    type: 'downloadSong',
    title: song.title,
    artist: song.artist,
    album: song.album,
  });
}
