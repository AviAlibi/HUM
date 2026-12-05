import type { AudioEvent, AudioInstruction } from '@shared/contracts';
import { errorMessage } from '@shared/utils/error-message';

let audio = new Audio();
let playbackId = 0;
let listeners = new AbortController();
let lastProgress = 0;
let pendingPosition: number | null = null;
document.body.append(audio);

function send(event: AudioEvent): void {
  window.audioEngine.send(event);
}

function fail(error: unknown, generation: number): void {
  send({
    type: 'error',
    playbackId: generation,
    message: `Playback failed: ${errorMessage(error)}`,
  });
}

function reset(): void {
  // Unsubscribe before pausing: old elements must not publish events for a new song.
  listeners.abort();
  audio.pause();
  audio.removeAttribute('src');
  audio.load();
  audio = new Audio();
  document.body.replaceChildren(audio);
  listeners = new AbortController();
  pendingPosition = null;
}

function progress(): void {
  if (!Number.isFinite(audio.duration)) return;
  send({
    type: 'progress',
    playbackId,
    position: audio.currentTime,
    duration: audio.duration,
  });
}

function instruct(instruction: AudioInstruction): void {
  if (instruction.type === 'stop') {
    reset();
    playbackId = instruction.playbackId;
    return;
  }
  if (instruction.type === 'load') {
    reset();
    playbackId = instruction.playbackId;
    const generation = playbackId;
    const options = { signal: listeners.signal };
    const element = audio;
    element.addEventListener(
      'loadedmetadata',
      () => {
        element.currentTime = Math.min(
          pendingPosition ?? instruction.position ?? 0,
          Number.isFinite(element.duration) ? element.duration : 0,
        );
        pendingPosition = null;
        progress();
      },
      options,
    );
    element.addEventListener(
      'timeupdate',
      () => {
        if (Date.now() - lastProgress < 500) return;
        lastProgress = Date.now();
        progress();
      },
      options,
    );
    element.addEventListener('seeked', progress, options);
    element.addEventListener(
      'ended',
      () => send({ type: 'ended', playbackId: generation }),
      options,
    );
    element.addEventListener(
      'playing',
      () => send({ type: 'playing', playbackId: generation }),
      options,
    );
    element.addEventListener(
      'pause',
      () => send({ type: 'paused', playbackId: generation }),
      options,
    );
    element.addEventListener(
      'waiting',
      () => send({ type: 'waiting', playbackId: generation }),
      options,
    );
    element.addEventListener(
      'error',
      () =>
        fail(
          element.error?.message ||
            'This file is unreadable or its codec is unsupported.',
          generation,
        ),
      options,
    );
    element.volume = instruction.volume ?? 0.7;
    element.src = instruction.url ?? '';
    element.load();
    if (instruction.autoplay)
      void element.play().catch((error: unknown) => fail(error, generation));
    return;
  }
  if (instruction.playbackId !== playbackId) return;
  switch (instruction.type) {
    case 'play':
      void audio.play().catch((error: unknown) => fail(error, playbackId));
      break;
    case 'pause':
      audio.pause();
      break;
    case 'seek':
      if (audio.readyState >= 1) {
        audio.currentTime = instruction.position ?? 0;
        progress();
      } else pendingPosition = instruction.position ?? 0;
      break;
    case 'volume':
      audio.volume = instruction.volume ?? 0.7;
      break;
  }
}

window.audioEngine.onInstruction(instruct);
send({ type: 'ready' });
