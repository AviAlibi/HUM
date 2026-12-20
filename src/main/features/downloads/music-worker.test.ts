import { describe, expect, it, vi } from 'vitest';
import { MusicWorker, WorkerStartupError } from './music-worker';

const request = {
  query: 'artist title',
  home: 'home',
  temp: 'temp',
  ffmpeg: 'ffmpeg',
  deno: 'deno',
};

const fakeWorker = `
  const readline = require('node:readline');
  process.stdout.write(JSON.stringify({type:'ready',version:1})+'\\n');
  readline.createInterface({input:process.stdin}).on('line', line => {
    const request = JSON.parse(line);
    if (request.query === 'hang') return;
    if (request.query === 'tree') {
      const child = require('node:child_process').spawn(
        process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {stdio:'ignore'}
      );
      child.once('spawn', () =>
        process.stdout.write(JSON.stringify({
          type:'progress',id:request.id,status:'downloading',percentage:child.pid
        })+'\\n')
      );
      return;
    }
    if (request.query === 'crash') return process.exit(2);
    if (request.query === 'error') {
      process.stdout.write(JSON.stringify({type:'error',id:request.id,message:'download failed'})+'\\n');
      return;
    }
    process.stdout.write(JSON.stringify({type:'stage',id:request.id,stage:'searching'})+'\\n');
    process.stdout.write(JSON.stringify({type:'progress',id:request.id,status:'downloading',percentage:42})+'\\n');
    process.stdout.write(JSON.stringify({type:'complete',id:request.id,path:String(process.pid)})+'\\n');
  });
`;

describe('MusicWorker', () => {
  it('reuses one process and routes progress for consecutive requests', async () => {
    const worker = new MusicWorker(process.execPath, ['-e', fakeWorker]);
    const progress = vi.fn();
    try {
      const first = await worker.download(
        request,
        progress,
        new AbortController().signal,
      );
      const second = await worker.download(
        request,
        progress,
        new AbortController().signal,
      );
      expect(second).toBe(first);
      expect(progress).toHaveBeenCalledWith({ status: 'searching' });
      expect(progress).toHaveBeenCalledWith({
        status: 'downloading',
        percentage: 42,
      });
    } finally {
      await worker.stop();
    }
  });

  it('reports startup failures without treating active download errors as startup failures', async () => {
    const missing = new MusicWorker('nonexistent-hum-worker-executable');
    await expect(missing.start()).rejects.toBeInstanceOf(WorkerStartupError);
    await missing.stop();
    const worker = new MusicWorker(process.execPath, ['-e', fakeWorker]);
    try {
      await expect(
        worker.download(
          { ...request, query: 'error' },
          () => {},
          new AbortController().signal,
        ),
      ).rejects.toThrow('download failed');
      await expect(
        worker.download(request, () => {}, new AbortController().signal),
      ).resolves.toBeTruthy();
    } finally {
      await worker.stop();
    }
  });

  it('fails an active job if the process crashes', async () => {
    const worker = new MusicWorker(process.execPath, ['-e', fakeWorker]);
    await expect(
      worker.download(
        { ...request, query: 'crash' },
        () => {},
        new AbortController().signal,
      ),
    ).rejects.toThrow('worker exited');
    expect(worker.available).toBe(false);
    await worker.stop();
  });

  it('terminates the worker before cancellation completes', async () => {
    const worker = new MusicWorker(process.execPath, ['-e', fakeWorker]);
    const abort = new AbortController();
    await worker.start();
    const result = worker.download(
      { ...request, query: 'hang' },
      () => {},
      abort.signal,
    );
    abort.abort(new Error('cancelled'));
    await expect(result).rejects.toThrow('cancelled');
    expect(worker.available).toBe(false);
  });

  it('does not start a worker after it has been stopped', async () => {
    const worker = new MusicWorker(process.execPath, ['-e', fakeWorker]);
    await worker.stop();
    await expect(worker.start()).rejects.toBeInstanceOf(WorkerStartupError);
  });

  it.skipIf(process.platform !== 'win32')(
    'terminates a spawned child when a download is cancelled',
    async () => {
      const worker = new MusicWorker(process.execPath, ['-e', fakeWorker]);
      const abort = new AbortController();
      let childPid = 0;
      const result = worker.download(
        { ...request, query: 'tree' },
        (progress) => {
          if (progress.status === 'downloading' && progress.percentage) {
            childPid = progress.percentage;
            abort.abort(new Error('cancelled'));
          }
        },
        abort.signal,
      );
      await expect(result).rejects.toThrow('cancelled');
      expect(childPid).toBeGreaterThan(0);
      expect(() => process.kill(childPid, 0)).toThrow();
    },
  );
});
