import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { settingsSchema } from '../shared/contracts';
import { readJson, writeJson } from './storage';

let temporary: string;
beforeEach(async () => {
  temporary = await mkdtemp(join(tmpdir(), 'cadence-storage-'));
});
afterEach(async () => {
  await rm(temporary, { recursive: true, force: true });
});

describe('JSON storage', () => {
  it('replaces valid JSON and leaves no temporary files', async () => {
    const path = join(temporary, 'settings.json');
    await writeJson(path, settingsSchema.parse({}));
    await writeJson(path, settingsSchema.parse({ volume: 0.3 }));
    expect((await readJson(path, settingsSchema))?.volume).toBe(0.3);
    expect(await readdir(temporary)).toEqual(['settings.json']);
  });

  it('returns null only for missing files, not corrupt or invalid data', async () => {
    const path = join(temporary, 'settings.json');
    expect(await readJson(path, settingsSchema)).toBeNull();
    await writeFile(path, '{bad');
    await expect(readJson(path, settingsSchema)).rejects.toThrow(
      'Invalid JSON',
    );
    expect(await readFile(path, 'utf8')).toBe('{bad');
    await writeFile(path, '{"volume":2}');
    await expect(readJson(path, settingsSchema)).rejects.toThrow(
      'Invalid JSON',
    );
  });
});
