import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { settingsSchema } from '@shared/contracts';
import { readJson, writeJson } from './json-file';
import { Logger } from '../logging/logger';

let temporary: string;
beforeEach(async () => {
  temporary = await mkdtemp(join(tmpdir(), 'HUM-storage-'));
});
afterEach(async () => {
  await rm(temporary, { recursive: true, force: true });
});

describe('JSON storage', () => {
  it('rotates renamed logs without changing existing legacy logs', async () => {
    const previous = 'x'.repeat(2 * 1024 * 1024 + 1);
    await writeFile(join(temporary, 'HUM.log'), previous);
    await writeFile(join(temporary, 'cadence.log'), 'legacy log');
    new Logger(temporary).write('info', 'new event');
    expect(await readFile(join(temporary, 'HUM.log'), 'utf8')).toContain(
      'INFO new event',
    );
    expect(await readFile(join(temporary, 'HUM.log.1'), 'utf8')).toBe(previous);
    expect(await readFile(join(temporary, 'cadence.log'), 'utf8')).toBe(
      'legacy log',
    );
  });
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
