import {
  spawn,
  execFile,
  type ChildProcessWithoutNullStreams,
} from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline';
import { promisify } from 'node:util';
import { z } from 'zod';

const execFileAsync = promisify(execFile);
const messageSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('ready'), version: z.literal(1) }),
  z.object({
    type: z.literal('stage'),
    id: z.string(),
    stage: z.literal('searching'),
  }),
  z.object({
    type: z.literal('progress'),
    id: z.string(),
    status: z.enum(['downloading', 'finished']),
    percentage: z.number().finite().optional(),
  }),
  z.object({
    type: z.literal('complete'),
    id: z.string(),
    path: z.string().min(1),
  }),
  z.object({
    type: z.literal('error'),
    id: z.string().nullable(),
    message: z.string(),
  }),
]);

export type WorkerProgress =
  | { status: 'preparing' }
  | { status: 'searching' }
  | { status: 'downloading' | 'finished'; percentage?: number };

export interface WorkerDownload {
  query: string;
  home: string;
  temp: string;
  ffmpeg: string;
  deno: string;
}

export class WorkerStartupError extends Error {
  constructor(message: string, cause?: unknown) {
    super(message, { cause });
    this.name = 'WorkerStartupError';
  }
}

/** One worker handles one download at a time; cancellation terminates its process tree. */
export class MusicWorker {
  private child: ChildProcessWithoutNullStreams | undefined;
  private ready: Promise<void> | undefined;
  private closed: Promise<void> | undefined;
  private running = false;
  private ended = false;
  private rejectActive: ((error: Error) => void) | undefined;
  private onMessage:
    ((message: z.infer<typeof messageSchema>) => void) | undefined;
  private stopping: Promise<void> | undefined;
  private stderr = '';

  constructor(
    private readonly executable: string,
    private readonly args: string[] = [],
    private readonly startupTimeout = 60_000,
  ) {}

  get available(): boolean {
    return !this.ended;
  }

  start(): Promise<void> {
    if (this.ended || this.stopping)
      return Promise.reject(
        new WorkerStartupError('Music worker has stopped.'),
      );
    if (this.ready) return this.ready;
    this.ready = new Promise<void>((resolve, reject) => {
      const child = spawn(this.executable, this.args, {
        stdio: 'pipe',
        windowsHide: true,
        detached: process.platform !== 'win32',
        env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
      });
      this.child = child;
      let settled = false;
      const fail = (error: Error) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          reject(
            new WorkerStartupError(
              `Music worker could not start: ${error.message}`,
              error,
            ),
          );
        }
        this.rejectActive?.(error);
      };
      const timer = setTimeout(() => {
        fail(new Error('worker startup timed out'));
        void this.stop().catch((error: unknown) =>
          console.error('Cannot stop music worker:', error),
        );
      }, this.startupTimeout);
      this.closed = new Promise<void>((closed) => {
        child.once('close', (code, signal) => {
          this.ended = true;
          fail(
            new Error(
              `worker exited (${signal ?? code ?? 'unknown'})${this.stderr ? `: ${this.stderr}` : ''}`,
            ),
          );
          closed();
        });
      });
      child.once('error', fail);
      child.stdin.on('error', fail);
      child.stderr.setEncoding('utf8');
      child.stderr.on('data', (data: string) => {
        this.stderr = (this.stderr + data).slice(-4096).trim();
      });
      const lines = createInterface({ input: child.stdout });
      lines.on('line', (line) => {
        try {
          if (line.length > 64 * 1024)
            throw new Error('worker message is too large');
          const message = messageSchema.parse(JSON.parse(line));
          if (!settled) {
            if (message.type !== 'ready')
              throw new Error('worker did not send a ready message');
            settled = true;
            clearTimeout(timer);
            resolve();
          } else {
            this.onMessage?.(message);
          }
        } catch (error) {
          fail(error instanceof Error ? error : new Error(String(error)));
          void this.stop().catch((stopError: unknown) =>
            console.error('Cannot stop music worker:', stopError),
          );
        }
      });
    });
    return this.ready;
  }

  async download(
    request: WorkerDownload,
    progress: (progress: WorkerProgress) => void,
    signal: AbortSignal,
  ): Promise<string> {
    signal.throwIfAborted();
    if (this.running)
      throw new Error('Music worker is already processing a download.');
    this.running = true;
    const abort = () => {
      void this.stop().catch((error: unknown) =>
        this.rejectActive?.(
          error instanceof Error ? error : new Error(String(error)),
        ),
      );
    };
    signal.addEventListener('abort', abort, { once: true });
    try {
      progress({ status: 'preparing' });
      await this.start();
      signal.throwIfAborted();
      if (this.ended || !this.child)
        throw new WorkerStartupError('Music worker is not running.');
      progress({ status: 'searching' });
      const child = this.child;
      const id = randomUUID();
      return await new Promise<string>((resolve, reject) => {
        this.rejectActive = reject;
        this.onMessage = (message) => {
          if (message.type === 'ready') {
            reject(new Error('Unexpected music worker ready message.'));
            void this.stop().catch((error: unknown) =>
              console.error('Cannot stop music worker:', error),
            );
          } else if (message.id !== id) {
            reject(
              new Error('Music worker returned an unexpected request ID.'),
            );
            void this.stop().catch((error: unknown) =>
              console.error('Cannot stop music worker:', error),
            );
          } else if (message.type === 'error') {
            reject(new Error(message.message));
          } else if (message.type === 'complete') {
            resolve(message.path);
          } else if (message.type === 'stage') {
            progress({ status: 'searching' });
          } else {
            progress(
              message.percentage === undefined
                ? { status: message.status }
                : { status: message.status, percentage: message.percentage },
            );
          }
        };
        child.stdin.write(
          `${JSON.stringify({ type: 'download', id, ...request })}\n`,
          (error) => {
            if (error) reject(error);
          },
        );
      });
    } catch (error) {
      signal.throwIfAborted();
      throw error;
    } finally {
      this.rejectActive = undefined;
      this.onMessage = undefined;
      this.running = false;
      if (signal.aborted) await this.stop();
      else if (this.stopping) await this.stopping;
      signal.removeEventListener('abort', abort);
    }
  }

  stop(): Promise<void> {
    if (this.stopping) return this.stopping;
    this.stopping = this.stopProcess();
    return this.stopping;
  }

  private async stopProcess(): Promise<void> {
    const child = this.child;
    if (!child) {
      this.ended = true;
      return;
    }
    if (this.ended) return;
    if (child.pid) {
      if (process.platform === 'win32') {
        try {
          await execFileAsync(
            'taskkill',
            ['/PID', String(child.pid), '/T', '/F'],
            {
              windowsHide: true,
              timeout: 5000,
            },
          );
        } catch (error) {
          if (!this.ended) {
            try {
              process.kill(child.pid, 0);
            } catch (statusError) {
              if (
                statusError instanceof Error &&
                'code' in statusError &&
                statusError.code === 'ESRCH'
              ) {
                await this.closed;
                return;
              }
              throw statusError;
            }
            throw error;
          }
        }
      } else {
        try {
          process.kill(-child.pid, 'SIGKILL');
        } catch (error) {
          if (!(
            error instanceof Error &&
            'code' in error &&
            error.code === 'ESRCH'
          ))
            throw error;
        }
      }
    } else {
      child.kill();
    }
    await this.closed;
  }
}
