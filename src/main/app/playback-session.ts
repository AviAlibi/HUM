import {
  mediaUrl,
  type AudioEvent,
  type AudioInstruction,
} from '@shared/contracts';
import { PlayHistory } from '@main/features/playback/play-history';
import type { ControllerContext } from './controller-context';

/**
 * Drives the hidden audio window for the current queue entry and keeps
 * `state.status`, position and play history in step with what it reports.
 */
export class PlaybackSession {
  desiredPlaying = false;
  audioReady = false;
  readonly history: PlayHistory;
  private lastCheckpoint = 0;

  constructor(private app: ControllerContext) {
    this.history = new PlayHistory(app.database);
  }

  stop(outcome = 'skipped', preservePlay = false): void {
    const { state } = this.app;
    if (preservePlay) this.history.pause();
    else this.history.finish(outcome);
    this.desiredPlaying = false;
    state.playbackId++;
    state.position = 0;
    state.duration = 0;
    state.status = 'idle';
    this.sendAudio('stop');
  }

  sendAudio(
    type: AudioInstruction['type'],
    extra: Omit<AudioInstruction, 'type' | 'playbackId'> = {},
  ): void {
    if (this.audioReady)
      this.app.ports.audio({
        type,
        playbackId: this.app.state.playbackId,
        ...extra,
      });
  }

  async loadCurrent(
    autoplay: boolean,
    position = 0,
    preservePlay = false,
  ): Promise<void> {
    const { state, queue } = this.app;
    if (!queue.current) {
      this.stop('skipped', preservePlay);
      return;
    }
    const library = this.app.requireLibrary();
    const trackId = queue.current.trackId;
    this.stop('skipped', preservePlay);
    try {
      await library.trackPath(trackId);
      this.desiredPlaying = autoplay;
      const track = library.tracks.find((item) => item.id === trackId);
      state.duration = track?.duration ?? 0;
      state.position =
        state.duration > 0 ? Math.min(position, state.duration) : position;
      state.status = autoplay ? 'loading' : 'paused';
      this.sendAudio('load', {
        url: mediaUrl('track', trackId),
        position: state.position,
        volume: state.settings.volume,
        autoplay,
      });
    } catch (error) {
      this.history.finish('error');
      state.status = 'error';
      this.desiredPlaying = false;
      throw error;
    }
  }

  async togglePlayback(): Promise<void> {
    const { state, queue } = this.app;
    if (!queue.current) {
      queue.advance();
      await this.loadCurrent(true);
    } else if (state.status === 'error') {
      await this.loadCurrent(true);
    } else {
      this.desiredPlaying = !this.desiredPlaying;
      if (!this.desiredPlaying) {
        this.history.pause();
        this.history.checkpoint();
      }
      this.sendAudio(this.desiredPlaying ? 'play' : 'pause');
      state.status = this.desiredPlaying ? 'loading' : 'paused';
    }
  }

  private recordPlaying(): void {
    const { queue, database } = this.app;
    const current = queue.current;
    const sessionId = this.app.appSessionId;
    if (!current || !sessionId)
      throw new Error('Cannot record playback before initialization.');
    this.history.record(current.id, () =>
      database.startPlay(
        sessionId,
        this.app.requireLibrary().libraryId,
        current.trackId,
        current.id,
        queue.playlistPlayback?.playlistId ?? null,
      ),
    );
  }

  /** Applies one event from the audio window. Must run inside the serial queue. */
  async handleAudioEvent(event: AudioEvent): Promise<void> {
    const { state, queue } = this.app;
    if (event.type === 'ready') {
      this.audioReady = true;
      if (queue.current)
        await this.loadCurrent(this.desiredPlaying, state.position, true);
      return;
    }
    // Each track load gets a generation. Delayed events from replaced audio
    // elements, including duplicate "ended" events, cannot advance the queue.
    if (event.playbackId !== state.playbackId || !queue.current) return;
    switch (event.type) {
      case 'progress':
        state.position = event.position;
        state.duration = event.duration;
        if (Date.now() - this.lastCheckpoint > 15_000) {
          this.lastCheckpoint = Date.now();
          this.history.checkpoint();
          await this.app.saveSession();
        }
        // Do not copy the full library into every renderer twice a second.
        this.app.ports.progress({
          position: state.position,
          duration: state.duration,
          status: state.status,
          playbackId: state.playbackId,
        });
        return;
      case 'playing':
        if (!this.desiredPlaying) this.sendAudio('pause');
        else {
          this.recordPlaying();
          state.status = 'playing';
        }
        break;
      case 'paused':
        this.history.pause();
        if (!this.desiredPlaying) state.status = 'paused';
        break;
      case 'ended':
        this.history.finish('completed');
        queue.advance();
        await this.loadCurrent(true);
        await this.app.saveSession();
        break;
      case 'error':
        this.history.finish('error');
        this.desiredPlaying = false;
        state.status = 'error';
        this.app.report(new Error(event.message));
        break;
      case 'waiting':
        this.history.pause();
        if (this.desiredPlaying) state.status = 'loading';
        break;
    }
    this.app.publish();
  }
}
