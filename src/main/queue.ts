import { randomUUID } from 'node:crypto';
import type { QueueEntry, Session } from '../shared/contracts';

export class PlaybackQueue {
  loopQueue = false;
  current: QueueEntry | null = null;
  upcoming: QueueEntry[] = [];

  append(
    trackId: string,
    placement: 'beforeSuggestion' | 'end' = 'beforeSuggestion',
  ): void {
    const entry: QueueEntry = { id: randomUUID(), trackId, source: 'manual' };
    const suggestionIndex = this.upcoming.findIndex(
      (item) => item.source === 'suggestion',
    );
    this.upcoming.splice(
      placement === 'end' || suggestionIndex < 0
        ? this.upcoming.length
        : suggestionIndex,
      0,
      entry,
    );
  }

  playNow(trackId: string): void {
    this.current = { id: randomUUID(), trackId, source: 'manual' };
  }

  advance(recycle = this.loopQueue): void {
    if (recycle && this.current) this.upcoming.push(this.current);
    this.current = this.upcoming.shift() ?? null;
  }

  remove(entryId: string): void {
    this.upcoming = this.upcoming.filter((entry) => entry.id !== entryId);
  }

  move(entryId: string, direction: 'up' | 'down'): void {
    const index = this.upcoming.findIndex((entry) => entry.id === entryId);
    const target = index + (direction === 'up' ? -1 : 1);
    const entry = this.upcoming[index];
    if (!entry || target < 0 || target >= this.upcoming.length) return;
    this.upcoming.splice(index, 1);
    entry.source = 'manual';
    this.upcoming.splice(target, 0, entry);
  }

  restore(session: Session, available: Set<string>): number {
    this.loopQueue = session.loopQueue;
    let missing = 0;
    this.current =
      session.current && available.has(session.current.trackId)
        ? session.current
        : null;
    if (session.current && !this.current) missing++;
    this.upcoming = session.upcoming.filter((entry) => {
      if (available.has(entry.trackId)) return true;
      missing++;
      return false;
    });
    return missing;
  }

  snapshot(position: number): Session {
    return {
      version: 1,
      loopQueue: this.loopQueue,
      current: this.current,
      upcoming: this.upcoming,
      position,
    };
  }
}
