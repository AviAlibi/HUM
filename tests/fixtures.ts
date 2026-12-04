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
