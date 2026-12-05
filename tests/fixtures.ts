import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export function silentWave(seconds = 2): Buffer {
  const sampleRate = 8000;
  const dataSize = sampleRate * seconds * 2;
  const buffer = Buffer.alloc(44 + dataSize);
  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write('WAVEfmt ', 8);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(dataSize, 40);
  return buffer;
}

export async function makeMusic(
  root: string,
  names = ['Alpha', 'Bravo', 'Charlie'],
  seconds = 30,
): Promise<void> {
  await mkdir(join(root, 'Music'), { recursive: true });
  for (const name of names)
    await writeFile(join(root, 'Music', `${name}.wav`), silentWave(seconds));
}

export const tinyPng = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==',
  'base64',
);

export function silentMp3(): Buffer {
  const data = Buffer.alloc(417 * 10);
  for (let offset = 0; offset < data.length; offset += 417)
    data.set([0xff, 0xfb, 0x90, 0x00], offset);
  return data;
}

export function taggedMp3(): Buffer {
  const fields: [string, Buffer][] = [
    ['TIT2', Buffer.from('\0Tagged song', 'latin1')],
    ['TPE1', Buffer.from('\0Shared artist', 'latin1')],
    ['TALB', Buffer.from('\0Shared album', 'latin1')],
    [
      'APIC',
      Buffer.concat([
        Buffer.from('\0image/png\0\x03Cover\0', 'latin1'),
        tinyPng,
      ]),
    ],
  ];
  const body = Buffer.concat(
    fields.map(([id, data]) => {
      const frame = Buffer.alloc(10 + data.length);
      frame.write(id, 0);
      frame.writeUInt32BE(data.length, 4);
      data.copy(frame, 10);
      return frame;
    }),
  );
  const header = Buffer.alloc(10);
  header.write('ID3', 0);
  header[3] = 3;
  for (let index = 0; index < 4; index++)
    header[6 + index] = (body.length >>> (7 * (3 - index))) & 127;
  return Buffer.concat([header, body, silentMp3()]);
}
