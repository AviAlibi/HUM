import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { mediaResponse, parseByteRange } from './media-response';

let temporary: string;
let file: string;
beforeEach(async () => {
  temporary = await mkdtemp(join(tmpdir(), 'HUM-media-'));
  file = join(temporary, 'song.wav');
  await writeFile(file, Buffer.from('0123456789'));
});
afterEach(async () => {
  await rm(temporary, { recursive: true, force: true });
});

describe('seekable media responses', () => {
  it('serves exactly the requested bytes with a 206 status and correct range headers', async () => {
    const response = await mediaResponse(
      file,
      new Request('https://media/song', { headers: { Range: 'bytes=3-5' } }),
    );
    expect(response.status).toBe(206);
    expect(response.headers.get('Content-Range')).toBe('bytes 3-5/10');
    expect(response.headers.get('Content-Length')).toBe('3');
    expect(await response.text()).toBe('345');
  });

  it('supports suffix and open-ended ranges and clamps large end offsets', () => {
    expect(parseByteRange('bytes=-3', 10)).toEqual({ start: 7, end: 9 });
    expect(parseByteRange('bytes=5-', 10)).toEqual({ start: 5, end: 9 });
    expect(parseByteRange('bytes=5-100', 10)).toEqual({ start: 5, end: 9 });
  });

  it('returns 416 for invalid, multiple or unsatisfiable ranges', async () => {
    for (const range of [
      'bytes=10-',
      'bytes=8-2',
      'bytes=-0',
      'bytes=-',
      'bytes=0-2,4-6',
      'items=1-2',
    ]) {
      const response = await mediaResponse(
        file,
        new Request('https://media/song', { headers: { Range: range } }),
      );
      expect(response.status).toBe(416);
      expect(response.headers.get('Content-Range')).toBe('bytes */10');
    }
  });

  it('serves complete files and HEAD metadata without an unwanted response body', async () => {
    const response = await mediaResponse(
      file,
      new Request('https://media/song'),
    );
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('0123456789');
    const head = await mediaResponse(
      file,
      new Request('https://media/song', { method: 'HEAD' }),
    );
    expect(head.headers.get('Content-Length')).toBe('10');
    expect(await head.text()).toBe('');
  });
});
