import { constants } from 'node:fs';
import {
  access,
  copyFile,
  mkdir,
  readdir,
  readFile,
  realpath,
  stat,
} from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  playlistSchema,
  trackDetailsSchema,
  trackMetadataSchema,
  type Playlist,
  type Track,
  type TrackMetadata,
} from '@shared/contracts';
import { errorMessage } from '@shared/utils/error-message';
import { readJson } from '@main/infrastructure/storage/json-file';
import type {
  AppDatabase,
  ImageOwner,
  ScannedSong,
} from '@main/infrastructure/database/app-database';
import type { OnlineImage } from '@main/features/artwork/artwork-client';
import {
  containedPath,
  imageExtensions,
  musicExtensions,
  portablePath,
  verifiedPath,
} from './library-paths';
import { readSongFile, songId } from './read-song-file';
import {
  validateImageData,
  writeImageFile,
  type ImageProvenance,
} from './image-files';
import { readLegacyPlaylists, validatePlaylistPaths } from './legacy-playlists';

/** The user's music folder: songs, playlists and artwork backed by the app database. */
export class Library {
  tracks: Track[] = [];
  playlists: Playlist[] = [];
  readonly libraryId: string;

  constructor(
    readonly root: string,
    private warn: (message: string) => void,
    private metadataFile: string,
    readonly database: AppDatabase,
  ) {
    this.libraryId = database.library(root);
  }

  get musicDirectory(): string {
    return join(this.root, 'Music');
  }

  async initialize(): Promise<void> {
    try {
      await mkdir(this.root, { recursive: true });
      for (const name of ['Music', 'Playlists', 'Images', 'logs']) {
        const directory = join(this.root, name);
        await mkdir(directory, { recursive: true });
        // Do not let a redirected child folder silently escape the selected root.
        containedPath(await realpath(this.root), await realpath(directory));
      }
      await access(this.root, constants.W_OK);
    } catch (error) {
      if (
        error instanceof Error &&
        'code' in error &&
        (error.code === 'EACCES' || error.code === 'EPERM')
      ) {
        throw new Error(
          `Hum cannot access or write to the library folder "${this.root}". Choose a writable parent folder, such as a folder in Documents, rather than Program Files. ${error.message}`,
          { cause: error },
        );
      }
      throw error;
    }
  }

  /**
   * Rescans the whole Music folder, or only `files` when songs were just added.
   * Explicit imports can opt back into files previously removed from the library.
   */
  async scan(
    files?: string[],
    signal?: AbortSignal,
    options: { includeExcluded?: boolean } = {},
  ): Promise<void> {
    signal?.throwIfAborted();
    const metadata = await this.trackMetadata();
    const removed = new Set(metadata.removedTrackIds);
    const includeExcluded = options.includeExcluded ?? false;
    const songs: ScannedSong[] = [];
    const covers = new Map<string, Buffer>();
    const scanFile = async (
      path: string,
      relativePath = portablePath(this.musicDirectory, path),
    ): Promise<void> => {
      signal?.throwIfAborted();
      const id = songId(relativePath);
      const wasExcluded = removed.has(id);
      if (wasExcluded && !includeExcluded) return;
      const { song, cover } = await readSongFile(
        path,
        relativePath,
        metadata,
        this.warn,
        signal,
      );
      if (wasExcluded) {
        this.database.unexcludeSong(this.libraryId, id);
        removed.delete(id);
        metadata.removedTrackIds = metadata.removedTrackIds.filter(
          (removedId) => removedId !== id,
        );
      }
      songs.push(song);
      if (cover) covers.set(song.id, cover);
    };
    if (files) {
      const root = await realpath(this.musicDirectory);
      for (const path of files) {
        const canonical = await realpath(path);
        containedPath(root, canonical);
        if (!musicExtensions.has(extname(canonical).toLowerCase()))
          throw new Error('Unsupported downloaded audio format.');
        await scanFile(canonical, portablePath(root, canonical));
      }
    } else await this.walkMusic(this.musicDirectory, scanFile);
    signal?.throwIfAborted();
    this.database.scanSongs(this.libraryId, songs, metadata, !files);
    this.refreshTracks();
    await this.importEmbeddedCovers(covers, signal);
    this.refreshTracks();
    if (!files) await this.readPlaylists();
  }

  private async trackMetadata(): Promise<TrackMetadata> {
    const key = `metadata:${this.libraryId}`;
    if (!this.database.read(key, trackMetadataSchema)) {
      const legacy = (await readJson(
        this.metadataFile,
        trackMetadataSchema,
      )) ?? { version: 1, tracks: {}, removedTrackIds: [] };
      this.database.write(key, legacy);
    }
    return this.database.metadata(this.libraryId);
  }

  private async walkMusic(
    directory: string,
    visit: (path: string) => Promise<void>,
  ): Promise<void> {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) await this.walkMusic(path, visit);
      if (
        entry.isFile() &&
        musicExtensions.has(extname(entry.name).toLowerCase())
      )
        await visit(path);
    }
  }

  private async importEmbeddedCovers(
    covers: Map<string, Buffer>,
    signal?: AbortSignal,
  ): Promise<void> {
    for (const track of this.tracks) {
      signal?.throwIfAborted();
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

  /** Loads playlists, migrating legacy JSON playlist files into SQLite once. */
  async readPlaylists(): Promise<void> {
    const migratedKey = `playlists-migrated:${this.libraryId}`;
    if (this.database.read(migratedKey, z.boolean())) {
      this.playlists = this.database.playlists(this.libraryId);
      return;
    }
    const playlists = await readLegacyPlaylists(
      this.root,
      this.musicDirectory,
      this.warn,
    );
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
    this.database.write(migratedKey, true);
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
    validatePlaylistPaths(this.root, this.musicDirectory, playlist);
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
    provenance?: ImageProvenance,
  ): Promise<void> {
    const mime = validateImageData(data);
    // Throws before anything is written when the owner does not exist.
    this.database.imageFor(this.libraryId, owner, ownerId);
    await writeImageFile(
      this.root,
      owner,
      ownerId,
      data,
      mime,
      (image) =>
        this.database.attachImage(
          this.libraryId,
          owner,
          ownerId,
          image,
          ownerUpdatedAt,
        ),
      provenance,
    );
  }

  async setEntityImage(
    owner: 'song',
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
    replaceImageId?: string,
  ): Promise<boolean> {
    const current = this.database.imageFor(this.libraryId, owner, id);
    if (current && current.id !== replaceImageId) return false;
    const { data, ...provenance } = image;
    await this.storeImage(owner, id, data, undefined, provenance);
    this.refreshTracks();
    return true;
  }

  async imagePath(id: string): Promise<string | null> {
    const image = this.database.image(this.libraryId, id);
    if (!image) return null;
    const root = await realpath(this.root);
    try {
      return await verifiedPath(root, image.relativePath);
    } catch (error) {
      if (!(
        error instanceof Error &&
        'code' in error &&
        error.code === 'ENOENT'
      ))
        throw error;
      if (this.database.removeImageAndReferences(this.libraryId, id)) {
        this.refreshTracks();
        this.playlists = this.database.playlists(this.libraryId);
        this.warn(
          `Artwork file is missing; cleared its image reference: ${image.relativePath}`,
        );
      }
      return null;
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
