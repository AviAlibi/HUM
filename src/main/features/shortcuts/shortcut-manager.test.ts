import { describe, expect, it } from 'vitest';
import { ShortcutManager } from './shortcut-manager';
import { defaultShortcuts } from '@shared/contracts';

function setup() {
  const registered = new Map<string, () => void>();
  const blocked = new Set<string>();
  const actions: string[] = [];
  const manager = new ShortcutManager(
    {
      register: (key, callback) => {
        if (blocked.has(key)) return false;
        registered.set(key, callback);
        return true;
      },
      unregister: (key) => {
        registered.delete(key);
      },
    },
    (action) => actions.push(action),
  );
  return { manager, registered, blocked, actions };
}

describe('shortcut registration', () => {
  it('registers callbacks and leaves empty shortcuts unbound', () => {
    const { manager, registered, actions } = setup();
    manager.apply(defaultShortcuts);
    registered.get(defaultShortcuts.openSearch)!();
    expect(actions).toEqual(['openSearch']);
    expect(registered.has('')).toBe(false);
  });

  it('restores working shortcuts when an edited binding is unavailable', () => {
    const { manager, registered, blocked } = setup();
    manager.apply(defaultShortcuts);
    const before = [...registered.keys()];
    blocked.add('Control+Q');
    expect(() =>
      manager.apply({ ...defaultShortcuts, openSearch: 'Control+Q' }),
    ).toThrow('Could not register');
    expect([...registered.keys()]).toEqual(before);
  });

  it('rejects duplicate bindings without unregistering existing ones', () => {
    const { manager, registered } = setup();
    manager.apply(defaultShortcuts);
    const before = [...registered.keys()];
    expect(() =>
      manager.apply({ ...defaultShortcuts, openSearch: defaultShortcuts.skip }),
    ).toThrow('different shortcut');
    expect([...registered.keys()]).toEqual(before);
  });
});
