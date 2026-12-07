import { constants } from 'node:fs';
import { access } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { helpers, type Download } from 'ytdlp-nodejs';
import { errorMessage } from '@shared/utils/error-message';
const execFileAsync = promisify(execFile);
const verifiedBinaries = new Set<string>();

/** Uses the packaged binary or the checksum-aware updater when it is missing. */
export async function resolveYtDlpBinaryPath(outDir: string): Promise<string> {
  const bundledPath = helpers.findYtdlpBinary();
  if (bundledPath) {
    const unpackedPath = unpackedBinaryPath(bundledPath);
    try {
      await access(unpackedPath, constants.X_OK);
      return unpackedPath;
    } catch (error) {
      if (
        !(error instanceof Error) ||
        !('code' in error) ||
        error.code !== 'ENOENT'
      )
        throw error;
    }
  }

  return (await helpers.downloadYtDlpVerified(join(outDir, 'yt-dlp'))).path;
}

/** Uses a packaged FFmpeg binary or downloads one to the app data directory. */
export async function resolveFFmpegBinaryPath(
  ffmpegStaticPath: string | null,
  outDir: string,
): Promise<string> {
  const bundledPaths = [ffmpegStaticPath, helpers.findFFmpegBinary()];
  for (const bundledPath of bundledPaths) {
    if (!bundledPath) continue;
    const unpackedPath = unpackedBinaryPath(bundledPath);
    try {
      await access(unpackedPath, constants.X_OK);
      return unpackedPath;
    } catch (error) {
      if (
        !(error instanceof Error) ||
        !('code' in error) ||
        error.code !== 'ENOENT'
      )
        throw error;
    }
  }

  const ffmpegDirectory = join(outDir, 'ffmpeg');
  await helpers.downloadFFmpeg(ffmpegDirectory);
  return join(
    ffmpegDirectory,
    process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg',
  );
}

/** Fails early with a clear message when a bundled binary cannot start. */
export async function verifyBinary(
  name: string,
  path: string,
  versionArgument: string,
  signal: AbortSignal,
  timeout = 15_000,
): Promise<void> {
  signal.throwIfAborted();
  const cacheKey = `${path}\0${versionArgument}`;
  if (verifiedBinaries.has(cacheKey)) return;
  try {
    await execFileAsync(path, [versionArgument], {
      windowsHide: true,
      timeout,
      signal,
    });
    verifiedBinaries.add(cacheKey);
  } catch (error) {
    signal.throwIfAborted();
    throw new Error(
      `${name} could not run at "${path}": ${errorMessage(error)}`,
      { cause: error },
    );
  }
}

/** Kills yt-dlp and its FFmpeg children; on Windows the whole process tree. */
export async function stopDownload(download: Download): Promise<void> {
  const pid = download.pid;
  if (!pid) return;
  if (process.platform === 'win32') {
    try {
      await execFileAsync('taskkill', ['/PID', String(pid), '/T', '/F'], {
        windowsHide: true,
        timeout: 5000,
      });
    } catch (error) {
      try {
        process.kill(pid, 0);
      } catch (statusError) {
        if (
          statusError instanceof Error &&
          'code' in statusError &&
          statusError.code === 'ESRCH'
        )
          return;
        throw statusError;
      }
      throw error;
    }
  } else download.kill('SIGKILL');
}

/** Packaged binaries live in app.asar.unpacked because executables cannot run from inside the archive. */
export function unpackedBinaryPath(path: string): string {
  return path.replace(/([\\/])app\.asar([\\/])/, '$1app.asar.unpacked$2');
}
