import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Library } from '@main/features/library/library';
import { WorkerStartupError } from './music-worker';
import { downloadSong } from './song-downloader';

const mocks = vi.hoisted(() => {
  const run = vi.fn();
  const chain = {
    format: vi.fn(),
    extractAudio: vi.fn(),
    embedMetadata: vi.fn(),
    setOutputTemplate: vi.fn(),
    options: vi.fn(),
    on: vi.fn(),
    run,
  };
  for (const method of [
    chain.format,
    chain.extractAudio,
    chain.embedMetadata,
    chain.setOutputTemplate,
    chain.options,
    chain.on,
  ])
    method.mockReturnValue(chain);
  return {
    chain,
    run,
    cli: vi.fn(() => chain),
    getWorker: vi.fn(),
    workerDownload: vi.fn(),
    verify: vi.fn(),
  };
});

vi.mock('electron', () => ({ app: { getPath: () => 'user-data' } }));
vi.mock('ffmpeg-static', () => ({ default: 'ffmpeg' }));
vi.mock('ytdlp-nodejs', () => ({
  YtDlp: class {
    download = mocks.cli;
  },
}));
vi.mock('./music-worker-runtime', () => ({ getMusicWorker: mocks.getWorker }));
vi.mock('./downloader-binaries', () => ({
  resolveFFmpegBinaryPath: vi.fn(async () => 'ffmpeg'),
  resolveYtDlpBinaryPath: vi.fn(async () => 'yt-dlp'),
  verifyBinary: mocks.verify,
  stopDownload: vi.fn(),
}));

let root: string;
let music: string;
let audio: string;
let library: Library;
const song = { artist: 'Example artist', title: 'Example title' };
const log = vi.fn();

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'hum-worker-download-'));
  music = join(root, 'Music');
  await mkdir(music);
  audio = join(music, 'song.mp3');
  await writeFile(audio, 'audio');
  library = { root, musicDirectory: music } as Library;
  vi.clearAllMocks();
  mocks.getWorker.mockResolvedValue({
    worker: { download: mocks.workerDownload },
    deno: 'deno',
  });
  mocks.workerDownload.mockResolvedValue(audio);
  mocks.run.mockResolvedValue({ filePaths: [audio] });
  mocks.verify.mockResolvedValue(undefined);
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('song download worker integration', () => {
  it('uses the persistent worker and validates its saved file', async () => {
    await expect(
      downloadSong(song, library, () => {}, new AbortController().signal, log),
    ).resolves.toBe(audio);
    expect(mocks.workerDownload).toHaveBeenCalledOnce();
    expect(mocks.cli).not.toHaveBeenCalled();
  });

  it('falls back only if the worker fails before a job starts', async () => {
    mocks.getWorker.mockRejectedValue(new WorkerStartupError('unavailable'));
    await expect(
      downloadSong(song, library, () => {}, new AbortController().signal, log),
    ).resolves.toBe(audio);
    expect(mocks.cli).toHaveBeenCalledOnce();
    expect(log).toHaveBeenCalledWith(
      'error',
      expect.stringContaining('using the existing downloader'),
    );

    mocks.cli.mockClear();
    mocks.getWorker.mockResolvedValue({
      worker: { download: mocks.workerDownload },
      deno: 'deno',
    });
    mocks.workerDownload.mockRejectedValue(new Error('download failed'));
    await expect(
      downloadSong(song, library, () => {}, new AbortController().signal, log),
    ).rejects.toThrow('download failed');
    expect(mocks.cli).not.toHaveBeenCalled();
  });

  it('rejects a worker result outside the music directory', async () => {
    const outside = join(root, 'outside.mp3');
    await writeFile(outside, 'audio');
    mocks.workerDownload.mockResolvedValue(outside);
    await expect(
      downloadSong(song, library, () => {}, new AbortController().signal, log),
    ).rejects.toThrow();
    expect(mocks.cli).not.toHaveBeenCalled();
  });
});
