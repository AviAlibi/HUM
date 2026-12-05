import { randomUUID } from 'node:crypto';
import type { AppState, Notice } from '@shared/contracts';
import type { Logger } from '@main/infrastructure/logging/logger';

type NoticeLevel = Notice['level'];

const maxNotices = 10;

/** Adds a notice, dropping the oldest finished notices beyond the limit. */
export function appendNotice(notices: Notice[], notice: Notice): Notice[] {
  return [
    ...notices.filter(
      (item, index) =>
        item.pending || index >= notices.length - (maxNotices - 1),
    ),
    notice,
  ];
}

/** Replaces the notice with the same ID, or appends it. Returns null when unchanged. */
export function upsertNotice(
  notices: Notice[],
  notice: Notice,
): Notice[] | null {
  const current = notices.find((item) => item.id === notice.id);
  if (
    current?.message === notice.message &&
    current.level === notice.level &&
    current.pending === notice.pending
  )
    return null;
  return current
    ? notices.map((item) => (item.id === notice.id ? notice : item))
    : [...notices.slice(-(maxNotices - 1)), notice];
}

interface NoticeHost {
  readonly state: AppState;
  readonly logger: Logger;
  publish(): void;
}

/**
 * Owns the toast list shown in every window. Progress notices can be updated in
 * place; once the user dismisses one, later updates are only logged.
 */
export class NoticeCenter {
  private dismissedPending = new Set<string>();

  constructor(private host: NoticeHost) {}

  add(message: string, level: NoticeLevel = 'info'): void {
    this.host.logger.write(level, message);
    this.host.state.notices = appendNotice(this.host.state.notices, {
      id: randomUUID(),
      message,
      level,
    });
    this.host.publish();
  }

  update(
    id: string,
    message: string,
    level: NoticeLevel = 'info',
    pending = false,
  ): void {
    if (this.dismissedPending.has(id)) {
      if (!pending) this.host.logger.write(level, message);
      return;
    }
    const notices = upsertNotice(this.host.state.notices, {
      id,
      message,
      level,
      pending,
    });
    if (!notices) return;
    this.host.state.notices = notices;
    if (!pending) this.host.logger.write(level, message);
    this.host.publish();
  }

  dismiss(id: string): void {
    const { state } = this.host;
    if (state.notices.some((notice) => notice.id === id && notice.pending))
      this.dismissedPending.add(id);
    state.notices = state.notices.filter((notice) => notice.id !== id);
  }

  /** Stops tracking a dismissed progress notice once its work has finished. */
  forget(id: string): void {
    this.dismissedPending.delete(id);
  }
}
