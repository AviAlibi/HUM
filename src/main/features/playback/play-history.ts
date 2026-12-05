import type { AppDatabase } from '@main/infrastructure/database/app-database';

interface ActivePlay {
  id: string;
  entryId: string;
  seconds: number;
  listeningSince: number | null;
}

/**
 * Tracks how long the current queue entry has actually been heard and writes
 * it to the playback log. Paused, buffering and stopped time is not counted.
 */
export class PlayHistory {
  private active: ActivePlay | null = null;

  constructor(private database: Pick<AppDatabase, 'updatePlay'>) {}

  accumulate(): void {
    if (this.active && this.active.listeningSince !== null) {
      const current = performance.now();
      this.active.seconds +=
        Math.max(0, current - this.active.listeningSince) / 1000;
      this.active.listeningSince = current;
    }
  }

  pause(): void {
    this.accumulate();
    if (this.active) this.active.listeningSince = null;
  }

  checkpoint(): void {
    this.accumulate();
    if (this.active)
      this.database.updatePlay(this.active.id, this.active.seconds);
  }

  finish(outcome: string): void {
    this.accumulate();
    if (this.active)
      this.database.updatePlay(this.active.id, this.active.seconds, outcome);
    this.active = null;
  }

  /** Starts or resumes timing `entryId`; `start` creates its log row on first play. */
  record(entryId: string, start: () => string): void {
    if (!this.active)
      this.active = { id: start(), entryId, seconds: 0, listeningSince: null };
    if (this.active.entryId !== entryId)
      throw new Error(
        'Playback history does not match the active queue occurrence.',
      );
    if (this.active.listeningSince === null)
      this.active.listeningSince = performance.now();
  }
}
