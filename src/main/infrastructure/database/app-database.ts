import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type { z } from 'zod';
import type {
  Album,
  Artist,
  ImageAsset,
  Playlist,
  Track,
  TrackMetadata,
} from '@shared/contracts';
import { trackMetadataSchema } from '@shared/contracts';
import { now, transaction } from './database-primitives';
import { migrateDatabase } from './database-schema';
import { readDocument, writeDocument } from './document.repository';
import {
  listAlbums,
  listArtists,
  upsertAlbum,
  upsertArtist,
  upsertLibrary,
} from './artist-album.repository';
import {
  excludeSong,
  listTracks,
  readTrackMetadata,
  saveScannedSongs,
  setSongOverrides,
  unexcludeSong,
  type ScannedSong,
  type SongOverrides,
} from './song.repository';
import {
  attachOwnerImage,
  findImage,
  findOwnerImage,
  listImages,
  removeImageAndReferences,
  type ImageOwner,
} from './image.repository';
import {
  deletePlaylist,
  listPlaylists,
  writePlaylist,
} from './playlist.repository';
import {
  endAppSession,
  heartbeat,
  startAppSession,
  startPlay,
  updatePlay,
} from './playback-log.repository';

export type { ImageOwner } from './image.repository';
export type { ScannedSong } from './song.repository';

/** The app's SQLite store. Each method delegates to a focused repository module. */
export class AppDatabase {
  readonly connection: DatabaseSync;

  constructor(readonly path: string) {
    mkdirSync(dirname(path), { recursive: true });
    this.connection = new DatabaseSync(path);
    try {
      migrateDatabase(this.connection);
    } catch (error) {
      this.connection.close();
      throw error;
    }
  }

  transaction<T>(operation: () => T): T {
    return transaction(this.connection, operation);
  }

  read<T>(key: string, schema: z.ZodType<T>): T | null {
    return readDocument(this.connection, this.path, key, schema);
  }
  write(key: string, value: unknown): void {
    writeDocument(this.connection, key, value);
  }

  library(root: string): string {
    return upsertLibrary(this.connection, root);
  }
  artist(libraryId: string, name: string): string {
    return upsertArtist(this.connection, libraryId, name);
  }
  album(libraryId: string, artist: string, title: string): string | null {
    return upsertAlbum(this.connection, libraryId, artist, title);
  }
  artists(libraryId: string): Artist[] {
    return listArtists(this.connection, libraryId);
  }
  albums(libraryId: string): Album[] {
    return listAlbums(this.connection, libraryId);
  }

  metadata(libraryId: string): TrackMetadata {
    return readTrackMetadata(this.connection, this.path, libraryId);
  }
  exclude(libraryId: string, songId: string): void {
    excludeSong(this.connection, libraryId, songId);
  }
  unexcludeSong(libraryId: string, songId: string): void {
    transaction(this.connection, () => {
      unexcludeSong(this.connection, libraryId, songId);
      const key = `metadata:${libraryId}`;
      const metadata = this.read(key, trackMetadataSchema);
      if (metadata?.removedTrackIds.includes(songId))
        this.write(key, {
          ...metadata,
          removedTrackIds: metadata.removedTrackIds.filter(
            (removedId) => removedId !== songId,
          ),
        });
    });
  }
  scanSongs(
    libraryId: string,
    songs: ScannedSong[],
    legacy: TrackMetadata | null,
    replaceAvailable = true,
  ): void {
    saveScannedSongs(
      this.connection,
      libraryId,
      songs,
      legacy,
      replaceAvailable,
    );
  }
  setOverrides(
    libraryId: string,
    songId: string,
    details: SongOverrides,
  ): void {
    setSongOverrides(this.connection, libraryId, songId, details);
  }
  tracks(libraryId: string): Track[] {
    return listTracks(this.connection, libraryId);
  }

  images(libraryId: string): ImageAsset[] {
    return listImages(this.connection, libraryId);
  }
  image(libraryId: string, id: string): ImageAsset | null {
    return findImage(this.connection, libraryId, id);
  }
  removeImageAndReferences(libraryId: string, id: string): boolean {
    return removeImageAndReferences(this.connection, libraryId, id);
  }
  imageFor(
    libraryId: string,
    owner: ImageOwner,
    id: string,
  ): ImageAsset | null {
    return findOwnerImage(this.connection, libraryId, owner, id);
  }
  attachImage(
    libraryId: string,
    owner: ImageOwner,
    ownerId: string,
    image: ImageAsset,
    ownerUpdatedAt = now(),
  ): void {
    attachOwnerImage(
      this.connection,
      libraryId,
      owner,
      ownerId,
      image,
      ownerUpdatedAt,
    );
  }

  playlists(libraryId: string): Playlist[] {
    return listPlaylists(this.connection, libraryId);
  }
  savePlaylist(libraryId: string, playlist: Playlist): void {
    this.transaction(() => writePlaylist(this.connection, libraryId, playlist));
  }
  importPlaylists(libraryId: string, playlists: Playlist[]): void {
    this.transaction(() => {
      for (const playlist of playlists)
        writePlaylist(this.connection, libraryId, playlist);
    });
  }
  deletePlaylist(libraryId: string, id: string): void {
    deletePlaylist(this.connection, libraryId, id);
  }

  startAppSession(): string {
    return startAppSession(this.connection);
  }
  heartbeat(sessionId: string): void {
    heartbeat(this.connection, sessionId);
  }
  endAppSession(sessionId: string): void {
    endAppSession(this.connection, sessionId);
  }
  startPlay(
    sessionId: string,
    libraryId: string,
    songId: string,
    entryId: string,
    playlistId: string | null,
  ): string {
    return startPlay(
      this.connection,
      sessionId,
      libraryId,
      songId,
      entryId,
      playlistId,
    );
  }
  updatePlay(id: string, seconds: number, outcome?: string): void {
    updatePlay(this.connection, id, seconds, outcome);
  }

  close(): void {
    this.connection.close();
  }
}
