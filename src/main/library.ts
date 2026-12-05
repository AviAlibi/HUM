import { constants } from 'node:fs';
import {
  access,
  copyFile,
  mkdir,
  readdir,
  realpath,
  stat,
  unlink,
} from 'node:fs/promises';
import {
  basename,
  extname,
  isAbsolute,
  join,
  relative,
  resolve,
  sep,
} from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { parseFile } from 'music-metadata';
import {
  playlistSchema,
  trackDetailsSchema,
  trackMetadataSchema,
  type Playlist,
  type Track,
  type TrackMetadata,
} from '../shared/contracts';
import { readJson, writeJson, errorMessage } from './storage';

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
  private playlistFiles = new Map<string, string>();
  private metadata: TrackMetadata = {
    version: 1,
    tracks: {},
    removedTrackIds: [],
  };

  constructor(
    readonly root: string,
    private warn: (message: string) => void,
    private metadataFile: string,
  ) {}

  get musicDirectory(): string {
    return join(this.root, 'Music');
  }

  async initialize(): Promise<void> {
    await mkdir(this.root, { recursive: true });
    for (const name of ['Music', 'Playlists', 'logs']) {
      const directory = join(this.root, name);
      await mkdir(directory, { recursive: true });
      // Do not let a redirected child folder silently escape the selected root.
      containedPath(await realpath(this.root), await realpath(directory));
    }
    await access(this.root, constants.W_OK);
  }

  async scan(): Promise<void> {
    const metadata: TrackMetadata = (await readJson(
      this.metadataFile,
      trackMetadataSchema,
    )) ?? { version: 1, tracks: {}, removedTrackIds: [] };
    const removed = new Set(metadata.removedTrackIds);
    const tracks: Track[] = [];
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
        try {
          const metadata = await parseFile(path, {
            duration: true,
            skipCovers: true,
          });
          title = metadata.common.title || title;
          artist = metadata.common.artist || artist;
          album = metadata.common.album || '';
          duration = metadata.format.duration ?? 0;
        } catch (error) {
          this.warn(
            `Could not read metadata for ${relativePath}: ${errorMessage(error)}`,
          );
        }
        const details = metadata.tracks[id];
        tracks.push({
          id,
          relativePath,
          title: details?.title ?? title,
          artist: details ? details.artist || 'Unknown artist' : artist,
          album,
          duration,
        });
      }
    };
    await walk(this.musicDirectory);
    this.metadata = metadata;
    this.tracks = tracks.sort((a, b) => a.title.localeCompare(b.title));
    await this.readPlaylists();
  }

  async updateTrackDetails(
    trackId: string,
    input: { title: string; artist: string },
  ): Promise<void> {
    if (!this.tracks.some((track) => track.id === trackId))
      throw new Error('Song not found. Rescan your library.');
    const details = trackDetailsSchema.parse(input);
    const metadata: TrackMetadata = {
      ...this.metadata,
      tracks: { ...this.metadata.tracks, [trackId]: details },
    };
    // Keep IDs and audio files unchanged so playlists, queues and playback remain valid.
    await writeJson(this.metadataFile, metadata);
    this.metadata = metadata;
    this.tracks = this.tracks
      .map((track) =>
        track.id === trackId
          ? { ...track, ...details, artist: details.artist || 'Unknown artist' }
          : track,
      )
      .sort((a, b) => a.title.localeCompare(b.title));
  }

  async removeTrack(trackId: string): Promise<void> {
    if (!this.tracks.some((track) => track.id === trackId))
      throw new Error('Song not found. Rescan your library.');
    const metadata: TrackMetadata = {
      ...this.metadata,
      removedTrackIds: [...this.metadata.removedTrackIds, trackId],
    };
    await writeJson(this.metadataFile, metadata);
    this.metadata = metadata;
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
    this.playlistFiles = files;
    this.playlists = playlists.sort((a, b) => a.name.localeCompare(b.name));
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
    const file =
      this.playlistFiles.get(playlist.id) ??
      join(this.root, 'Playlists', `${playlist.id}.json`);
    await writeJson(file, playlist);
    await this.readPlaylists();
  }

  async setPlaylistImage(id: string, source: string): Promise<void> {
    const playlist = this.playlists.find((item) => item.id === id);
    const file = this.playlistFiles.get(id);
    if (!playlist || !file) throw new Error('Playlist not found.');
    const extension = extname(source).toLowerCase();
    if (!imageExtensions.has(extension))
      throw new Error('Choose a PNG, JPEG or WebP image.');
    const directory = join(this.root, 'Playlists', 'artwork');
    await mkdir(directory, { recursive: true });
    await verifiedPath(this.root, 'Playlists/artwork');
    const image = `Playlists/artwork/${randomUUID()}${extension}`;
    await copyFile(
      source,
      containedPath(this.root, image),
      constants.COPYFILE_EXCL,
    );
    await writeJson(file, {
      ...playlist,
      image,
      updatedAt: new Date().toISOString(),
    });
    await this.readPlaylists();
  }

  async deletePlaylist(id: string): Promise<void> {
    const file = this.playlistFiles.get(id);
    if (!file) throw new Error('Playlist not found.');
    await unlink(file);
    await this.readPlaylists();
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
