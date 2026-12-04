import type { ShortcutAction, Settings } from '../shared/contracts';
import { shortcutActions, shortcutLabels } from '../shared/contracts';

interface ShortcutRegistrar {
  register(accelerator: string, callback: () => void): boolean;
  unregister(accelerator: string): void;
}

export class ShortcutManager {
  private active = new Map<ShortcutAction, string>();

  constructor(
    private registrar: ShortcutRegistrar,
    private run: (action: ShortcutAction) => void,
  ) {}

  apply(shortcuts: Settings['shortcuts']): void {
    const used = new Set<string>();
    for (const action of shortcutActions) {
      const accelerator = shortcuts[action].trim().toLowerCase();
      if (!accelerator) continue;
      if (used.has(accelerator))
        throw new Error('Each action needs a different shortcut.');
      used.add(accelerator);
    }
    const previous = new Map(this.active);
    this.clear();
    try {
      for (const action of shortcutActions) {
        const accelerator = shortcuts[action].trim();
        if (!accelerator) continue;
        if (!this.registrar.register(accelerator, () => this.run(action))) {
          throw new Error(
            `Could not register "${accelerator}" for ${shortcutLabels[action]}. It may be used by another app.`,
          );
        }
        this.active.set(action, accelerator);
      }
    } catch (error) {
      this.clear();
      // Registration is transactional: a failed edit restores working bindings.
      for (const [action, accelerator] of previous) {
        if (!this.registrar.register(accelerator, () => this.run(action))) {
          throw new Error(
            `Shortcut update failed and "${accelerator}" could not be restored. Restart the app and check for conflicting shortcuts. Original error: ${String(error)}`,
          );
        }
        this.active.set(action, accelerator);
      }
      throw error;
    }
  }

  clear(): void {
    for (const accelerator of this.active.values())
      this.registrar.unregister(accelerator);
    this.active.clear();
  }
}
