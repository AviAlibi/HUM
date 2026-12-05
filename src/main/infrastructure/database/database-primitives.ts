import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';

export const now = () => new Date().toISOString();

/** Stable ID derived from its parts, so rescans map to the same rows. */
export const identity = (...parts: string[]) =>
  createHash('sha256').update(JSON.stringify(parts)).digest('hex');

export function transaction<T>(
  connection: DatabaseSync,
  operation: () => T,
): T {
  connection.exec('BEGIN IMMEDIATE');
  try {
    const value = operation();
    connection.exec('COMMIT');
    return value;
  } catch (error) {
    connection.exec('ROLLBACK');
    throw error;
  }
}
