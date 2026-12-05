import type { DatabaseSync } from 'node:sqlite';
import type { z } from 'zod';
import { errorMessage } from '@shared/utils/error-message';
import { now } from './database-primitives';

/** Reads a validated JSON document (settings, queue sessions, migration flags). */
export function readDocument<T>(
  connection: DatabaseSync,
  databasePath: string,
  key: string,
  schema: z.ZodType<T>,
): T | null {
  const row = connection
    .prepare('SELECT json FROM documents WHERE key=?')
    .get(key);
  if (!row) return null;
  if (typeof row['json'] !== 'string')
    throw new Error(`Invalid stored document: ${key}`);
  try {
    return schema.parse(JSON.parse(row['json']));
  } catch (error) {
    throw new Error(
      `Could not read ${key} from ${databasePath}: ${errorMessage(error)}`,
      { cause: error },
    );
  }
}

export function writeDocument(
  connection: DatabaseSync,
  key: string,
  value: unknown,
): void {
  const date = now();
  connection
    .prepare(
      'INSERT INTO documents VALUES (?,?,?,?) ON CONFLICT(key) DO UPDATE SET json=excluded.json,updated_at=excluded.updated_at',
    )
    .run(key, JSON.stringify(value), date, date);
}
