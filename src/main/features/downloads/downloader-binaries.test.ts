import { constants } from 'node:fs';
import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { helpers } from 'ytdlp-nodejs';
import {
  resolveFFmpegBinaryPath,
  resolveYtDlpBinaryPath,
  unpackedBinaryPath,
  verifyBinary,
} from './downloader-binaries';

let temporary: string | undefined;

afterEach(async () => {
  vi.restoreAllMocks();
  if (temporary) await rm(temporary, { recursive: true, force: true });
  temporary = undefined;
});

describe('resolveYtDlpBinaryPath', () => {
  it('uses the unpacked bundled executable when available', async () => {
    temporary = await mkdtemp(join(tmpdir(), 'HUM-yt-dlp-'));
    const bundledPath = join(
      temporary,
      'app.asar',
      'node_modules',
      'ytdlp-nodejs',
      'bin',
      'yt-dlp_macos',
    );
    const unpackedPath = unpackedBinaryPath(bundledPath);
    await mkdir(dirname(unpackedPath), { recursive: true });
    await writeFile(unpackedPath, '');
    await chmod(
      unpackedPath,
      constants.S_IRUSR | constants.S_IWUSR | constants.S_IXUSR,
    );
    vi.spyOn(helpers, 'findYtdlpBinary').mockReturnValue(bundledPath);
    const download = vi.spyOn(helpers, 'downloadYtDlpVerified');

    await expect(resolveYtDlpBinaryPath(temporary)).resolves.toBe(unpackedPath);
    expect(download).not.toHaveBeenCalled();
  });

  it('downloads a verified executable into the user data directory if missing', async () => {
    temporary = await mkdtemp(join(tmpdir(), 'HUM-yt-dlp-'));
    const binaryPath = join(temporary, 'yt-dlp', 'yt-dlp_macos');
    vi.spyOn(helpers, 'findYtdlpBinary').mockReturnValue(undefined);
    const download = vi
      .spyOn(helpers, 'downloadYtDlpVerified')
      .mockResolvedValue({ path: binaryPath, verified: true });

    await expect(resolveYtDlpBinaryPath(temporary)).resolves.toBe(binaryPath);
    expect(download).toHaveBeenCalledWith(join(temporary, 'yt-dlp'));
  });
});

describe('resolveFFmpegBinaryPath', () => {
  it('uses the unpacked ffmpeg-static executable when available', async () => {
    temporary = await mkdtemp(join(tmpdir(), 'HUM-ffmpeg-'));
    const bundledPath = join(
      temporary,
      'app.asar',
      'node_modules',
      'ffmpeg-static',
      'ffmpeg',
    );
    const unpackedPath = unpackedBinaryPath(bundledPath);
    await mkdir(dirname(unpackedPath), { recursive: true });
    await writeFile(unpackedPath, '');
    await chmod(
      unpackedPath,
      constants.S_IRUSR | constants.S_IWUSR | constants.S_IXUSR,
    );
    vi.spyOn(helpers, 'findFFmpegBinary').mockReturnValue(undefined);
    const download = vi.spyOn(helpers, 'downloadFFmpeg');

    await expect(resolveFFmpegBinaryPath(bundledPath, temporary)).resolves.toBe(
      unpackedPath,
    );
    expect(download).not.toHaveBeenCalled();
  });

  it('downloads FFmpeg into the user data directory if missing', async () => {
    temporary = await mkdtemp(join(tmpdir(), 'HUM-ffmpeg-'));
    const executableName =
      process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';
    const downloadDirectory = join(temporary, 'ffmpeg');
    const binaryPath = join(downloadDirectory, executableName);
    vi.spyOn(helpers, 'findFFmpegBinary').mockReturnValue(undefined);
    const download = vi
      .spyOn(helpers, 'downloadFFmpeg')
      .mockImplementation(async (outDir) => {
        if (!outDir) throw new Error('Missing FFmpeg output directory.');
        await mkdir(outDir, { recursive: true });
        await writeFile(binaryPath, '');
        await chmod(
          binaryPath,
          constants.S_IRUSR | constants.S_IWUSR | constants.S_IXUSR,
        );
        return undefined;
      });

    await expect(resolveFFmpegBinaryPath(null, temporary)).resolves.toBe(
      binaryPath,
    );
    expect(download).toHaveBeenCalledWith(downloadDirectory);
  });
});

describe('verifyBinary', () => {
  it.skipIf(process.platform === 'win32')(
    'allows slow yt-dlp startup and caches a successful check',
    { timeout: 30_000 },
    async () => {
      temporary = await mkdtemp(join(tmpdir(), 'HUM-yt-dlp-'));
      const marker = join(temporary, 'started');
      const executable = join(temporary, 'slow-binary');
      await writeFile(
        executable,
        `#!/bin/sh\nif [ -e '${marker}' ]; then exit 1; fi\ntouch '${marker}'\nsleep 16\n`,
      );
      await chmod(
        executable,
        constants.S_IRUSR | constants.S_IWUSR | constants.S_IXUSR,
      );
      const signal = new AbortController().signal;

      await verifyBinary('yt-dlp', executable, '--version', signal, 60_000);
      await expect(
        verifyBinary('yt-dlp', executable, '--version', signal, 60_000),
      ).resolves.toBeUndefined();
    },
  );
});
