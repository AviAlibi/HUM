import { realpath } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';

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
export const imageExtensions = new Set(['.png', '.jpg', '.jpeg', '.webp']);

/** Resolves `child` under `root`, rejecting anything that escapes it. */
export function containedPath(root: string, child: string): string {
  const result = resolve(root, child);
  const rel = relative(root, result);
  if (!rel || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
    throw new Error('Path must reference a file inside the library.');
  }
  return result;
}

/** Like `containedPath`, but also rejects symlinks that lead outside the root. */
export async function verifiedPath(
  root: string,
  child: string,
): Promise<string> {
  const path = containedPath(root, child);
  const canonical = await realpath(path);
  containedPath(await realpath(root), canonical);
  return canonical;
}

/** Library-relative paths always use forward slashes. */
export function portablePath(root: string, path: string): string {
  return relative(root, path).split(sep).join('/');
}
