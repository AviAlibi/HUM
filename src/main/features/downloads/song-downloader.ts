import { execFile } from 'node:child_process';
import { mkdtemp, realpath, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import ffmpegPath from 'ffmpeg-static';
import { YtDlp, type Download, type VideoProgress } from 'ytdlp-nodejs';
import type { OnlineSong } from '@shared/contracts';
import { containedPath, type Library } from '@main/features/library/library';
import { errorMessage } from '@shared/utils/error-message';

const execFileAsync = promisify(execFile);

async function verifyBinary(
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

async function stopDownload(download: Download): Promise<void> {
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

function unpackedBinaryPath(path: string): string {
  return path.replace(/([\\/])app\.asar([\\/])/, '$1app.asar.unpacked$2');
}

export async function downloadSong(
  song: Pick<OnlineSong, 'title' | 'artist'>,
  library: Library,
  onProgress: (progress: VideoProgress) => void,
  signal: AbortSignal,
): Promise<string> {
  signal.throwIfAborted();
  const targetFolder = await realpath(library.musicDirectory);
  containedPath(await realpath(library.root), targetFolder);
  if (!ffmpegPath)
    throw new Error('FFmpeg is not available for this platform.');
  const resolvedFfmpegPath = unpackedBinaryPath(ffmpegPath);
  const ytdlp = new YtDlp({ ffmpegPath: resolvedFfmpegPath });
  ytdlp.binaryPath = unpackedBinaryPath(ytdlp.binaryPath);
  await Promise.all([
    verifyBinary('yt-dlp', ytdlp.binaryPath, '--version', signal),
    verifyBinary('FFmpeg', resolvedFfmpegPath, '-version', signal),
  ]);

  signal.throwIfAborted();
  const temporary = await mkdtemp(
    join(await realpath(library.root), '.hum-download-'),
  );
  const query = `${song.artist} ${song.title}`.trim();
  // Logged-out YouTube search hides results for explicit terms, so try the
  // YouTube Music song search first and fall back to the regular search.
  const sources = [
    `https://music.youtube.com/search?q=${encodeURIComponent(query)}#songs`,
    `ytsearch1:${query}`,
  ];
  const createDownload = (source: string) =>
    ytdlp
      .download(source)
      .format('bestaudio/best')
      .extractAudio('mp3')
      .embedMetadata()
      .setOutputTemplate('%(title)s [%(id)s].%(ext)s')
      .options({
        paths: { home: targetFolder, temp: temporary },
        playlistItems: '1',
        noOverwrites: true,
        restrictFilenames: true,
      })
      .on('progress', onProgress);

  let download: Download | undefined;
  let cancellation: Promise<void> | undefined;
  let abortDownload = () => {};
  const aborted = new Promise<never>((_resolve, reject) => {
    abortDownload = () => {
      cancellation = download ? stopDownload(download) : Promise.resolve();
      void cancellation.then(() => reject(signal.reason), reject);
    };
  });
  aborted.catch(() => {});
  signal.addEventListener('abort', abortDownload, { once: true });
  try {
    let filePaths: string[] = [];
    for (const source of sources) {
      signal.throwIfAborted();
      download = createDownload(source);
      const result = await Promise.race([download.run(), aborted]);
      signal.throwIfAborted();
      filePaths = result.filePaths;
      if (filePaths.length > 0) break;
    }
    const filePath = filePaths[0];
    if (filePaths.length === 0 || !filePath)
      throw new Error(`No downloadable match was found for "${query}".`);
    if (filePaths.length !== 1)
      throw new Error('The downloader did not produce exactly one audio file.');
    const savedPath = await realpath(filePath);
    containedPath(targetFolder, savedPath);
    const file = await stat(savedPath);
    if (!file.isFile() || file.size === 0)
      throw new Error('The downloaded audio file is empty or invalid.');
    signal.throwIfAborted();
    return savedPath;
  } catch (error) {
    signal.throwIfAborted();
    throw error;
  } finally {
    signal.removeEventListener('abort', abortDownload);
    try {
      if (cancellation) await cancellation;
    } finally {
      await rm(temporary, { recursive: true, force: true });
    }
  }
}
