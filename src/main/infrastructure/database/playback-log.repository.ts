import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { now, transaction } from './database-primitives';

/** Starts a new app session, marking any session left running as interrupted. */
export function startAppSession(connection: DatabaseSync): string {
  const date = now(),
    id = randomUUID();
  transaction(connection, () => {
    connection.exec(
      "UPDATE playback_logs SET ended_at=updated_at,outcome='interrupted' WHERE ended_at IS NULL;",
    );
    connection.exec(
      "UPDATE app_sessions SET ended_at=last_seen_at,status='interrupted',updated_at=last_seen_at WHERE status='running';",
    );
    connection
      .prepare("INSERT INTO app_sessions VALUES (?,?,NULL,?,'running',?,?)")
      .run(id, date, date, date, date);
  });
  return id;
}

export function heartbeat(connection: DatabaseSync, sessionId: string): void {
  const date = now();
  connection
    .prepare('UPDATE app_sessions SET last_seen_at=?,updated_at=? WHERE id=?')
    .run(date, date, sessionId);
}

export function endAppSession(
  connection: DatabaseSync,
  sessionId: string,
): void {
  const date = now();
  connection
    .prepare(
      "UPDATE app_sessions SET ended_at=?,last_seen_at=?,status='closed',updated_at=? WHERE id=?",
    )
    .run(date, date, date, sessionId);
}

export function startPlay(
  connection: DatabaseSync,
  sessionId: string,
  libraryId: string,
  songId: string,
  entryId: string,
  playlistId: string | null,
): string {
  const date = now(),
    id = randomUUID();
  const playlist = playlistId
    ? connection
        .prepare('SELECT id,name FROM playlists WHERE id=? AND library_id=?')
        .get(playlistId, libraryId)
    : null;
  connection
    .prepare(
      "INSERT INTO playback_logs VALUES (?,?,?,?,?,?,?,?,NULL,0,'playing',?,?)",
    )
    .run(
      id,
      sessionId,
      libraryId,
      songId,
      playlist?.['id'] ?? null,
      playlist?.['name'] ?? null,
      entryId,
      date,
      date,
      date,
    );
  return id;
}

export function updatePlay(
  connection: DatabaseSync,
  id: string,
  seconds: number,
  outcome?: string,
): void {
  const date = now();
  connection
    .prepare(
      'UPDATE playback_logs SET listened_seconds=?,ended_at=COALESCE(?,ended_at),outcome=COALESCE(?,outcome),updated_at=? WHERE id=?',
    )
    .run(seconds, outcome ? date : null, outcome ?? null, date, id);
}
