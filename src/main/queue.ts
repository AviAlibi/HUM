import { randomUUID } from 'node:crypto';
import type { QueueEntry, Session } from '../shared/contracts';

export class PlaybackQueue {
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

  advance(): void {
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
    // Explicit reordering is a manual choice, so future rerolls must preserve it.
    entry.source = 'manual';
    this.upcoming.splice(target, 0, entry);
  }

  suggest(trackIds: string[], random = Math.random): void {
    const manual = this.upcoming.filter((entry) => entry.source === 'manual');
    const previous = this.upcoming.find(
      (entry) => entry.source === 'suggestion',
    );
    const excluded = new Set([
      this.current?.trackId,
      ...manual.map((entry) => entry.trackId),
    ]);
    const candidates = trackIds.filter(
      (id) => !excluded.has(id) && id !== previous?.trackId,
    );
    if (!candidates.length)
      throw new Error(
        'No other songs available for a suggestion. Add more music or clear some queued songs.',
      );
    const trackId = candidates[Math.floor(random() * candidates.length)];
    if (!trackId) throw new Error('Could not choose a song.');
    const suggestion: QueueEntry = {
      id: randomUUID(),
      trackId,
      source: 'suggestion',
    };
    if (previous) {
      // Quick-add entries may follow the suggestion. A reroll must replace it
      // in place rather than moving those explicitly queued songs ahead of it.
      this.upcoming.splice(this.upcoming.indexOf(previous), 1, suggestion);
    } else {
      this.upcoming.push(suggestion);
    }
  }

  restore(session: Session, available: Set<string>): number {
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
      current: this.current,
      upcoming: this.upcoming,
      position,
    };
  }
}
