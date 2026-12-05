import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { Download } from 'ytdlp-nodejs';
import { errorMessage } from '@shared/utils/error-message';
const execFileAsync = promisify(execFile);

/** Fails early with a clear message when a bundled binary cannot start. */
export async function verifyBinary(
  name: string,
  path: string,
  versionArgument: string,
  signal: AbortSignal,
): Promise<void> {
  try {
    await execFileAsync(path, [versionArgument], {
      windowsHide: true,
      timeout: 15_000,
      signal,
    });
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
