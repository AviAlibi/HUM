import { mkdtemp, realpath, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { app } from 'electron';
import ffmpegPath from 'ffmpeg-static';
import { YtDlp, type Download } from 'ytdlp-nodejs';
import type { OnlineSong } from '@shared/contracts';
import type { Library } from '@main/features/library/library';
import { containedPath } from '@main/features/library/library-paths';
import {
  stopDownload,
  resolveFFmpegBinaryPath,
  resolveYtDlpBinaryPath,
  verifyBinary,
} from './downloader-binaries';
import { getMusicWorker } from './music-worker-runtime';
import { WorkerStartupError, type WorkerProgress } from './music-worker';

export type DownloadProgress = WorkerProgress;

/**
 * Finds the song on YouTube Music (falling back to YouTube search), saves it
 * as MP3 in the library's Music folder and returns the saved path.
 */
export async function downloadSong(
  song: Pick<OnlineSong, 'title' | 'artist'>,
  library: Library,
  onProgress: (progress: DownloadProgress) => void,
  signal: AbortSignal,
  log: (level: 'info' | 'error', message: string) => void,
): Promise<string> {
  signal.throwIfAborted();
  const started = performance.now();
  let phaseStarted = started;
  let phase = 'preparing';
  const reportProgress = (progress: DownloadProgress) => {
    if (progress.status !== phase) {
      const now = performance.now();
      log('info', `Download ${phase}: ${Math.round(now - phaseStarted)} ms`);
      phase = progress.status;
      phaseStarted = now;
    }
    onProgress(progress);
  };
  const targetFolder = await realpath(library.musicDirectory);
  containedPath(await realpath(library.root), targetFolder);
  const userDataPath = app.getPath('userData');
  const resolvedFfmpegPath = await resolveFFmpegBinaryPath(
    ffmpegPath,
    userDataPath,
  );
  signal.throwIfAborted();
  await verifyBinary('FFmpeg', resolvedFfmpegPath, '-version', signal);
  log(
    'info',
    `Download FFmpeg setup: ${Math.round(performance.now() - started)} ms`,
  );

  signal.throwIfAborted();
  const temporary = await mkdtemp(
    join(await realpath(library.root), '.hum-download-'),
  );
  const query = `${song.artist} ${song.title}`.trim();
  try {
    let filePath: string;
    try {
      const { worker, deno } = await getMusicWorker();
      filePath = await worker.download(
        {
          query,
          home: targetFolder,
          temp: temporary,
          ffmpeg: resolvedFfmpegPath,
          deno,
        },
        reportProgress,
        signal,
      );
    } catch (error) {
      signal.throwIfAborted();
      if (!(error instanceof WorkerStartupError)) throw error;
      log(
        'error',
        `Music worker unavailable; using the existing downloader: ${error.message}`,
      );
      filePath = await downloadWithCli(
        query,
        targetFolder,
        temporary,
        resolvedFfmpegPath,
        userDataPath,
        reportProgress,
        signal,
      );
    }
    const savedPath = await realpath(filePath);
    containedPath(targetFolder, savedPath);
    const file = await stat(savedPath);
    if (!file.isFile() || file.size === 0)
      throw new Error('The downloaded audio file is empty or invalid.');
    signal.throwIfAborted();
    log(
      'info',
      `Download ${phase}: ${Math.round(performance.now() - phaseStarted)} ms; total: ${Math.round(performance.now() - started)} ms`,
    );
    return savedPath;
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}

async function downloadWithCli(
  query: string,
  targetFolder: string,
  temporary: string,
  resolvedFfmpegPath: string,
  userDataPath: string,
  onProgress: (progress: DownloadProgress) => void,
  signal: AbortSignal,
): Promise<string> {
  const resolvedYtDlpPath = await resolveYtDlpBinaryPath(userDataPath);
  await verifyBinary('yt-dlp', resolvedYtDlpPath, '--version', signal, 60_000);
  const ytdlp = new YtDlp({
    binaryPath: resolvedYtDlpPath,
    ffmpegPath: resolvedFfmpegPath,
  });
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
    return filePath;
  } catch (error) {
    signal.throwIfAborted();
    throw error;
  } finally {
    signal.removeEventListener('abort', abortDownload);
    if (cancellation) await cancellation;
  }
}
