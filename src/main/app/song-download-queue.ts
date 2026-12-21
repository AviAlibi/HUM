import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import type { CommandOf } from '@shared/contracts';
import { errorMessage } from '@shared/utils/error-message';
import type { ControllerContext } from './controller-context';
import { downloadAndQueueSong } from './download-and-queue-song';

/**
 * Runs song downloads one after another, separately from the controller's
 * command queue so playback, playlists and windows stay responsive.
 */
export class SongDownloadQueue {
  private tail: Promise<void> = Promise.resolve();
  private abort = new AbortController();
  private cancellationFailure: unknown;

  constructor(private app: ControllerContext) {}

  /** Resolves once the song reaches its playlist or queue; artwork may still be loading. */
  enqueue(command: CommandOf<'downloadSong'>): Promise<void> {
    const noticeId = randomUUID();
    const signal = this.abort.signal;
    const enqueued = performance.now();
    this.setActiveDownloads(1);
    return new Promise<void>((resolve, reject) => {
      const download = this.tail.then(() => {
        this.app.logger.write(
          'info',
          `Download queue wait: ${Math.round(performance.now() - enqueued)} ms`,
        );
        return downloadAndQueueSong(
          this.app,
          command,
          noticeId,
          resolve,
          signal,
        );
      });
      this.tail = download
        .catch((error: unknown) => {
          if (signal.aborted && error !== signal.reason)
            this.cancellationFailure = error;
          this.app.notices.update(noticeId, errorMessage(error), 'error');
          reject(error);
        })
        .finally(() => {
          this.app.notices.forget(noticeId);
          this.setActiveDownloads(-1);
        });
    });
  }

  private setActiveDownloads(change: number): void {
    this.app.state.activeDownloads = Math.max(
      0,
      this.app.state.activeDownloads + change,
    );
    this.app.publish();
  }

  cancelAll(reason: Error): void {
    this.abort.abort(reason);
  }

  /** Waits for every download to stop; rejects if one failed to cancel cleanly. */
  async whenIdle(): Promise<void> {
    await this.tail;
    if (this.cancellationFailure !== undefined) throw this.cancellationFailure;
  }

  /** Re-enables downloads after an aborted shutdown. */
  reset(): void {
    this.abort = new AbortController();
    this.cancellationFailure = undefined;
  }
}
