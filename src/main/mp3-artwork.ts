import NodeID3 from 'node-id3';

function syncSafeSize(bytes: Buffer): number {
  if (bytes.length !== 4 || bytes.some((value) => value > 127))
    throw new Error('Invalid ID3 tag size.');
  return bytes.reduce((size, value) => size * 128 + value, 0);
}
function writeSyncSafeSize(bytes: Buffer, size: number): void {
  if (size > 0x0fffffff)
    throw new Error('MP3 artwork exceeds the ID3 tag size limit.');
  for (let index = 3; index >= 0; index--) {
    bytes[index] = size & 127;
    size = Math.floor(size / 128);
  }
}

// Keep original frames byte-for-byte, including tags the ID3 library does not recognize.
export function withMp3Artwork(
  original: Buffer,
  image: Buffer,
  mime: string,
): Buffer {
  const generated = NodeID3.create({
    image: {
      mime,
      type: { id: 3, name: 'front cover' },
      description: 'Cover',
      imageBuffer: image,
    },
  });
  if (original.toString('ascii', 0, 3) !== 'ID3')
    return Buffer.concat([generated, original]);
  if (original.length < 10) throw new Error('Truncated MP3 ID3 header.');
  const version = original[3];
  if (
    (version !== 3 && version !== 4) ||
    original[4] !== 0 ||
    original[5] !== 0
  )
    throw new Error(
      'Artwork writing supports ordinary ID3v2.3/v2.4 tags. Extended, unsynchronized or older tags are left unchanged.',
    );
  const end = 10 + syncSafeSize(original.subarray(6, 10));
  if (end > original.length) throw new Error('Truncated MP3 ID3 tag.');
  const frames: Buffer[] = [];
  for (let offset = 10; offset < end;) {
    if (original[offset] === 0) {
      if (original.subarray(offset, end).some((value) => value !== 0))
        throw new Error('Invalid ID3 padding.');
      break;
    }
    if (offset + 10 > end) throw new Error('Truncated ID3 frame header.');
    const id = original.toString('ascii', offset, offset + 4);
    if (!/^[A-Z0-9]{4}$/.test(id))
      throw new Error('Invalid ID3 frame identifier.');
    const size =
      version === 4
        ? syncSafeSize(original.subarray(offset + 4, offset + 8))
        : original.readUInt32BE(offset + 4);
    const next = offset + 10 + size;
    if (!size || next > end) throw new Error('Truncated or empty ID3 frame.');
    let replace = false;
    if (id === 'APIC') {
      if (original[offset + 8] !== 0 || original[offset + 9] !== 0)
        throw new Error(
          'Compressed, encrypted or unsynchronized MP3 artwork is left unchanged.',
        );
      const data = original.subarray(offset + 10, next);
      const mimeEnd = data.indexOf(0, 1);
      if (mimeEnd < 0 || mimeEnd + 1 >= data.length)
        throw new Error('Invalid MP3 artwork frame.');
      replace = data[mimeEnd + 1] === 3;
    }
    if (!replace) frames.push(original.subarray(offset, next));
    offset = next;
  }
  const artwork = Buffer.from(generated.subarray(10));
  if (version === 4)
    writeSyncSafeSize(artwork.subarray(4, 8), artwork.length - 10);
  frames.push(artwork);
  const body = Buffer.concat(frames);
  const header = Buffer.from(original.subarray(0, 10));
  writeSyncSafeSize(header.subarray(6, 10), body.length);
  return Buffer.concat([header, body, original.subarray(end)]);
}
