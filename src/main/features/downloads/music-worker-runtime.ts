import { constants } from 'node:fs';
import { access } from 'node:fs/promises';
import { join } from 'node:path';
import { app } from 'electron';
import { MusicWorker, WorkerStartupError } from './music-worker';

let worker: MusicWorker | undefined;
let shuttingDown = false;

function paths(): { executable: string; deno: string } {
  const root = app.isPackaged ? process.resourcesPath : app.getAppPath();
  const workerDirectory = app.isPackaged
    ? join(root, 'pythonWorker')
    : join(root, 'pythonWorker', 'dist', 'hum-music-worker');
  const denoDirectory = app.isPackaged
    ? join(root, 'deno')
    : join(root, 'node_modules', '@deno');
  const suffix = process.platform === 'win32' ? '.exe' : '';
  return {
    executable: join(workerDirectory, `hum-music-worker${suffix}`),
    deno: join(
      denoDirectory,
      `${process.platform}-${process.arch}`,
      `deno${suffix}`,
    ),
  };
}

function currentWorker(): MusicWorker {
  if (!worker || !worker.available)
    worker = new MusicWorker(paths().executable);
  return worker;
}

export async function prepareMusicWorker(): Promise<void> {
  const { worker: current } = await getMusicWorker();
  await current.start();
}

export async function getMusicWorker(): Promise<{
  worker: MusicWorker;
  deno: string;
}> {
  const { deno } = paths();
  try {
    await access(deno, constants.X_OK);
  } catch (error) {
    throw new WorkerStartupError(
      'The bundled Deno runtime is unavailable.',
      error,
    );
  }
  if (shuttingDown)
    throw new WorkerStartupError('The music worker is shutting down.');
  return { worker: currentWorker(), deno };
}

export async function stopMusicWorker(): Promise<void> {
  shuttingDown = true;
  if (!worker) return;
  await worker.stop();
  worker = undefined;
}
