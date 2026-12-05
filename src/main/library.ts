import { constants } from 'node:fs';
import {
  access,
  copyFile,
  mkdir,
  readdir,
  realpath,
  stat,
  unlink,
  readFile,
  rename,
  open,
} from 'node:fs/promises';
import {
  basename,
  extname,
  isAbsolute,
  join,
  relative,
  resolve,
  sep,
  dirname,
} from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { parseFile } from 'music-metadata';
import {
  playlistSchema,
  trackDetailsSchema,
  trackMetadataSchema,
  type Playlist,
  type Track,
  type ImageAsset,
} from '../shared/contracts';
import { readJson, errorMessage } from './storage';
import { AppDatabase, type ImageOwner, type ScannedSong } from './database';
import { z } from 'zod';
import { withMp3Artwork } from './mp3-artwork';
import type { OnlineImage } from './artwork';

export const musicExtensions = new Set([
  '.mp3',
  '.flac',
  '.wav',
  '.ogg',
  '.opus',
  '.m4a',
  '.aac',
  '.webm',
]);
const imageExtensions = new Set(['.png', '.jpg', '.jpeg', '.webp']);

export function containedPath(root: string, child: string): string {
  const result = resolve(root, child);
  const rel = relative(root, result);
  if (!rel || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
    throw new Error('Path must reference a file inside the library.');
  }
  return result;
}

export async function verifiedPath(
  root: string,
  child: string,
): Promise<string> {
  const path = containedPath(root, child);
  const canonical = await realpath(path);
  containedPath(await realpath(root), canonical);
  return canonical;
}

export class Library {
  tracks: Track[] = [];
  playlists: Playlist[] = [];
  constructor(
    readonly root: string,
    private warn: (message: string) => void,
    private metadataFile: string,
    readonly database: AppDatabase,
  ) {
    this.libraryId = database.library(root);
  }

  readonly libraryId: string;

  get musicDirectory(): string {
    return join(this.root, 'Music');
  }

  async initialize(): Promise<void> {
    await mkdir(this.root, { recursive: true });
    for (const name of ['Music', 'Playlists', 'Images', 'logs']) {
      const directory = join(this.root, name);
      await mkdir(directory, { recursive: true });
      // Do not let a redirected child folder silently escape the selected root.
      containedPath(await realpath(this.root), await realpath(directory));
    }
    await access(this.root, constants.W_OK);
  }

  async scan(): Promise<void> {
    let legacy = this.database.read(
      `metadata:${this.libraryId}`,
      trackMetadataSchema,
    );
    if (!legacy) {
      legacy = (await readJson(this.metadataFile, trackMetadataSchema)) ?? {
        version: 1,
        tracks: {},
        removedTrackIds: [],
      };
      this.database.write(`metadata:${this.libraryId}`, legacy);
    }
    const metadata = this.database.metadata(this.libraryId);
    const removed = new Set(metadata.removedTrackIds);
    const songs: ScannedSong[] = [];
    const covers = new Map<string, Buffer>();
    const walk = async (directory: string): Promise<void> => {
      for (const entry of await readdir(directory, { withFileTypes: true })) {
        const path = join(directory, entry.name);
        if (entry.isDirectory()) await walk(path);
        if (
          !entry.isFile() ||
          !musicExtensions.has(extname(entry.name).toLowerCase())
        )
          continue;
        const relativePath = relative(this.musicDirectory, path)
          .split(sep)
          .join('/');
        const id = createHash('sha256').update(relativePath).digest('hex');
        if (removed.has(id)) continue;
        let title = basename(entry.name, extname(entry.name));
        let artist = 'Unknown artist';
        let album = '';
        let duration = 0;
        let artists: string[] = [];
        let albumArtist = '';
        try {
          const metadata = await parseFile(path, {
            duration: true,
            skipCovers: false,
          });
          title = metadata.common.title || title;
          artist = metadata.common.artist || artist;
          album = metadata.common.album || '';
          duration = metadata.format.duration ?? 0;
          artists = metadata.common.artists ?? [artist];
          albumArtist = metadata.common.albumartist || artist;
          const cover = metadata.common.picture?.[0];
          if (cover) covers.set(id, Buffer.from(cover.data));
        } catch (error) {
          this.warn(
            `Could not read metadata for ${relativePath}: ${errorMessage(error)}`,
          );
        }
        const details = metadata.tracks[id];
        const performers = [
          ...new Set(artists.map((name) => name.trim()).filter(Boolean)),
        ];
        songs.push({
          id,
          relativePath,
          title: details?.title ?? title,
          artists: details
            ? [details.artist || 'Unknown artist']
            : performers.length
              ? performers
              : [artist],
          album: details?.album ?? album,
          albumArtist:
            details?.album !== undefined
              ? details.artist || 'Unknown artist'
              : albumArtist || artist,
          duration,
        });
      }
    };
    await walk(this.musicDirectory);
    this.database.scanSongs(this.libraryId, songs, metadata);
    this.refreshTracks();
    for (const track of this.tracks) {
      const cover = covers.get(track.id);
      if (!cover) continue;
      const owner = track.albumId ? 'album' : 'song';
      const ownerId = track.albumId ?? track.id;
      if (this.database.imageFor(this.libraryId, owner, ownerId)) continue;
      try {
        await this.storeImage(owner, ownerId, cover);
      } catch (error) {
        this.warn(
          `Could not import artwork for ${track.relativePath}: ${errorMessage(error)}`,
        );
      }
    }
    this.refreshTracks();
    await this.readPlaylists();
  }

  private refreshTracks(): void {
    this.tracks = this.database.tracks(this.libraryId);
  }

  async updateTrackDetails(
    trackId: string,
    input: { title: string; artist: string; album?: string | undefined },
  ): Promise<void> {
    const track = this.tracks.find((item) => item.id === trackId);
    if (!track) throw new Error('Song not found. Rescan your library.');
    const details = trackDetailsSchema.parse(input);
    this.database.transaction(() => {
      this.database.setOverrides(this.libraryId, trackId, details);
      const albumId =
        details.album === undefined
          ? (track.albumId ?? null)
          : this.database.album(
              this.libraryId,
              details.artist || 'Unknown artist',
              details.album,
            );
      this.database.connection
        .prepare(
          'UPDATE songs SET title=?,album_id=? WHERE library_id=? AND id=?',
        )
        .run(details.title, albumId, this.libraryId, trackId);
      this.database.connection
        .prepare('DELETE FROM song_artists WHERE library_id=? AND song_id=?')
        .run(this.libraryId, trackId);
      this.database.connection
        .prepare('INSERT INTO song_artists VALUES (?,?,?,0)')
        .run(
          this.libraryId,
          trackId,
          this.database.artist(
            this.libraryId,
            details.artist || 'Unknown artist',
          ),
        );
    });
    this.refreshTracks();
  }

  async removeTrack(trackId: string): Promise<void> {
    if (!this.tracks.some((track) => track.id === trackId))
      throw new Error('Song not found. Rescan your library.');
    this.database.exclude(this.libraryId, trackId);
    this.tracks = this.tracks.filter((track) => track.id !== trackId);
  }

  private validatePlaylist(playlist: Playlist): void {
    for (const path of playlist.tracks)
      containedPath(this.musicDirectory, path);
    if (playlist.image) {
      containedPath(this.root, playlist.image);
      if (!imageExtensions.has(extname(playlist.image).toLowerCase())) {
        throw new Error('Playlist images must be PNG, JPEG or WebP.');
      }
    }
  }

  async readPlaylists(): Promise<void> {
    if (
      this.database.read(`playlists-migrated:${this.libraryId}`, z.boolean())
    ) {
      this.playlists = this.database.playlists(this.libraryId);
      return;
    }
    const playlists: Playlist[] = [];
    const files = new Map<string, string>();
    for (const entry of await readdir(join(this.root, 'Playlists'), {
      withFileTypes: true,
    })) {
      if (!entry.isFile() || extname(entry.name).toLowerCase() !== '.json')
        continue;
      const file = join(this.root, 'Playlists', entry.name);
      try {
        const playlist = await readJson(file, playlistSchema);
        if (!playlist) continue;
        this.validatePlaylist(playlist);
        if (files.has(playlist.id))
          throw new Error(`Duplicate playlist ID ${playlist.id}`);
        files.set(playlist.id, file);
        playlists.push(playlist);
      } catch (error) {
        this.warn(
          `Playlist ${entry.name} was not loaded: ${errorMessage(error)}`,
        );
      }
    }
    this.database.importPlaylists(this.libraryId, playlists);
    for (const playlist of playlists) {
      if (!playlist.image) continue;
      try {
        await this.storeImage(
          'playlist',
          playlist.id,
          await readFile(await verifiedPath(this.root, playlist.image)),
          playlist.updatedAt,
        );
      } catch (error) {
        this.warn(
          `Could not import artwork for ${playlist.name}: ${errorMessage(error)}`,
        );
      }
    }
    this.database.write(`playlists-migrated:${this.libraryId}`, true);
    this.playlists = this.database.playlists(this.libraryId);
  }

  async savePlaylist(input: {
    id?: string | undefined;
    name: string;
    description: string;
    tracks: string[];
  }): Promise<void> {
    const previous = input.id
      ? this.playlists.find((item) => item.id === input.id)
      : undefined;
    if (input.id && !previous)
      throw new Error('Playlist no longer exists. Rescan the library.');
    const now = new Date().toISOString();
    const playlist = playlistSchema.parse({
      version: 1,
      id: previous?.id ?? randomUUID(),
      name: input.name,
      description: input.description,
      image: previous?.image ?? null,
      createdAt: previous?.createdAt ?? now,
      updatedAt: now,
      tracks: input.tracks,
    });
    this.validatePlaylist(playlist);
    this.database.savePlaylist(this.libraryId, playlist);
    this.playlists = this.database.playlists(this.libraryId);
  }

  async setPlaylistImage(id: string, source: string): Promise<void> {
    const playlist = this.playlists.find((item) => item.id === id);
    if (!playlist) throw new Error('Playlist not found.');
    const extension = extname(source).toLowerCase();
    if (!imageExtensions.has(extension))
      throw new Error('Choose a PNG, JPEG or WebP image.');
    await this.storeImage('playlist', id, await readFile(source));
    this.playlists = this.database.playlists(this.libraryId);
  }

  async deletePlaylist(id: string): Promise<void> {
    this.database.deletePlaylist(this.libraryId, id);
    this.playlists = this.database.playlists(this.libraryId);
  }

  private async storeImage(
    owner: ImageOwner,
    ownerId: string,
    data: Buffer,
    ownerUpdatedAt?: string,
    provenance?: Omit<OnlineImage, 'data'>,
  ): Promise<void> {
    if (data.length > 20 * 1024 * 1024)
      throw new Error('Artwork must be smaller than 20 MB.');
    const mime = data
      .subarray(0, 8)
      .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
      ? 'image/png'
      : data[0] === 255 && data[1] === 216 && data[2] === 255
        ? 'image/jpeg'
        : data.toString('ascii', 0, 4) === 'RIFF' &&
            data.toString('ascii', 8, 12) === 'WEBP'
          ? 'image/webp'
          : null;
    if (!mime)
      throw new Error('Artwork must contain a valid PNG, JPEG or WebP image.');
    this.database.imageFor(this.libraryId, owner, ownerId);
    const id = randomUUID(),
      date = new Date().toISOString();
    const directory = `Images/${owner}/${ownerId}`;
    await mkdir(containedPath(this.root, directory), { recursive: true });
    await verifiedPath(this.root, directory);
    const relativePath = `${directory}/${id}${mime === 'image/png' ? '.png' : mime === 'image/jpeg' ? '.jpg' : '.webp'}`;
    const path = containedPath(this.root, relativePath);
    const file = await open(path, 'wx');
    const image: ImageAsset = {
      id,
      relativePath,
      mimeType: mime,
      sha256: createHash('sha256').update(data).digest('hex'),
      createdAt: date,
      updatedAt: date,
      ...provenance,
    };
    try {
      try {
        await file.writeFile(data);
        await file.sync();
      } finally {
        await file.close();
      }
      this.database.attachImage(
        this.libraryId,
        owner,
        ownerId,
        image,
        ownerUpdatedAt,
      );
    } catch (error) {
      await unlink(path);
      throw error;
    }
  }

  async setEntityImage(
    owner: 'song' | 'artist' | 'album',
    id: string,
    source: string,
  ): Promise<void> {
    await this.storeImage(owner, id, await readFile(source));
    this.refreshTracks();
  }

  async storeOnlineImage(
    owner: 'song' | 'artist' | 'album',
    id: string,
    image: OnlineImage,
  ): Promise<boolean> {
    if (this.database.imageFor(this.libraryId, owner, id)) return false;
    const { data, ...provenance } = image;
    await this.storeImage(owner, id, data, undefined, provenance);
    this.refreshTracks();
    return true;
  }

  async imagePath(id: string): Promise<string> {
    const image = this.database.image(this.libraryId, id);
    if (!image) throw new Error('Image not found.');
    return verifiedPath(this.root, image.relativePath);
  }

  async embedTrackArtwork(id: string): Promise<void> {
    const track = this.tracks.find((item) => item.id === id);
    if (!track) throw new Error('Song not found.');
    const source = await this.trackPath(id);
    if (extname(source).toLowerCase() !== '.mp3')
      throw new Error('Artwork embedding supports MP3 files only.');
    const image = track.imageId
      ? this.database.image(this.libraryId, track.imageId)
      : null;
    if (!image) throw new Error('Choose song, album or artist artwork first.');
    if (!['image/png', 'image/jpeg'].includes(image.mimeType))
      throw new Error(
        'MP3 artwork must be PNG or JPEG. Choose compatible artwork first.',
      );
    const data = await readFile(await this.imagePath(image.id));
    if (createHash('sha256').update(data).digest('hex') !== image.sha256)
      throw new Error(
        'Artwork changed on disk. Choose it again before embedding.',
      );
    const original = await readFile(source);
    const updated = withMp3Artwork(original, data, image.mimeType);
    const sourceInfo = await stat(source);
    const temporary = join(dirname(source), `.hum-artwork-${randomUUID()}.mp3`);
    let created = false;
    try {
      const file = await open(temporary, 'wx', sourceInfo.mode);
      created = true;
      try {
        await file.writeFile(updated);
        await file.sync();
      } finally {
        await file.close();
      }
      const metadata = await parseFile(temporary, { skipCovers: false });
      const cover = metadata.common.picture?.find(
        (picture) =>
          createHash('sha256').update(picture.data).digest('hex') ===
          image.sha256,
      );
      if (!cover)
        throw new Error(
          'Embedded MP3 artwork verification failed; original file was not changed.',
        );
      const latest = await readFile(source);
      if (!latest.equals(original))
        throw new Error(
          'The MP3 changed while writing artwork. Original file was not replaced.',
        );
      await rename(temporary, source);
      created = false;
      this.database.connection
        .prepare('UPDATE songs SET updated_at=? WHERE library_id=? AND id=?')
        .run(new Date().toISOString(), this.libraryId, id);
      this.refreshTracks();
    } finally {
      if (created) await unlink(temporary);
    }
  }

  async importFiles(paths: string[]): Promise<number> {
    let imported = 0;
    for (const source of paths) {
      if (!musicExtensions.has(extname(source).toLowerCase())) {
        throw new Error(
          `Unsupported audio format: ${basename(source)}. ${imported} files imported.`,
        );
      }
      const target = containedPath(this.musicDirectory, basename(source));
      try {
        await copyFile(source, target, constants.COPYFILE_EXCL);
        imported++;
      } catch (error) {
        throw new Error(
          `Could not import ${basename(source)} (${imported} imported). Existing files are never overwritten. ${errorMessage(error)}`,
        );
      }
    }
    return imported;
  }

  async trackPath(id: string): Promise<string> {
    const track = this.tracks.find((item) => item.id === id);
    if (!track) throw new Error('Song not found. Rescan your library.');
    const path = await verifiedPath(this.musicDirectory, track.relativePath);
    if (!(await stat(path)).isFile())
      throw new Error('Song is not a regular file.');
    return path;
  }

  async artworkPath(id: string): Promise<string> {
    const playlist = this.playlists.find((item) => item.id === id);
    if (!playlist?.image) throw new Error('Playlist has no artwork.');
    return verifiedPath(this.root, playlist.image);
  }
}
