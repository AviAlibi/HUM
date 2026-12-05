import { describe, expect, it } from 'vitest';
import NodeID3 from 'node-id3';
import { withMp3Artwork } from './mp3-artwork';
import { silentMp3, tinyPng, mp3AudioBytes } from '../../tests/fixtures';

describe('safe MP3 artwork replacement', () => {
  it.each([3, 4])(
    'preserves unknown frames, other pictures and audio in ID3v2.%s',
    (version) => {
      const picture = NodeID3.create({
        image: {
          mime: 'image/png',
          type: { id: 4, name: 'back cover' },
          description: 'Back',
          imageBuffer: tinyPng,
        },
      }).subarray(10);
      const unknown = Buffer.concat([
        Buffer.from('XABC'),
        Buffer.from([0, 0, 0, 4, 0, 0]),
        Buffer.from([5, 6, 7, 8]),
      ]);
      if (version === 4) {
        const size = picture.length - 10;
        picture.set(
          [
            (size >>> 21) & 127,
            (size >>> 14) & 127,
            (size >>> 7) & 127,
            size & 127,
          ],
          4,
        );
      }
      const body = Buffer.concat([unknown, picture]);
      const header = Buffer.from([
        73,
        68,
        51,
        version,
        0,
        0,
        0,
        0,
        (body.length >>> 7) & 127,
        body.length & 127,
      ]);
      const original = Buffer.concat([header, body, silentMp3()]);
      const updated = withMp3Artwork(original, tinyPng, 'image/png');
      expect(updated.includes(unknown)).toBe(true);
      expect(updated.includes(picture)).toBe(true);
      expect(updated[3]).toBe(version);
      expect(mp3AudioBytes(updated)).toEqual(silentMp3());
      expect(withMp3Artwork(updated, tinyPng, 'image/png')).toEqual(updated);
    },
  );
  it('rejects unsafe tag layouts without modifying the input', () => {
    const data = NodeID3.create({ title: 'Keep' });
    data[5] = 128;
    const before = Buffer.from(data);
    expect(() => withMp3Artwork(data, tinyPng, 'image/png')).toThrow(
      'left unchanged',
    );
    expect(data).toEqual(before);
    const malformed = NodeID3.create({ title: 'Keep' });
    malformed[9] = 127;
    expect(() => withMp3Artwork(malformed, tinyPng, 'image/png')).toThrow(
      'Truncated',
    );
  });
});
