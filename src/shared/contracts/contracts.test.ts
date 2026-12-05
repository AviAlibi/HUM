import { describe, expect, it } from 'vitest';
import { commandSchema, settingsSchema, defaultShortcuts } from './index';

describe('shared boundaries', () => {
  it('reads legacy settings without restoring the retired reroll shortcut', () => {
    const settings = settingsSchema.parse({
      volume: 0.35,
      shortcuts: {
        ...defaultShortcuts,
        openSearch: 'Control+Alt+J',
        rerollNext: 'Control+Alt+R',
      },
    });
    expect(settings.volume).toBe(0.35);
    expect(settings.shortcuts).toEqual({
      ...defaultShortcuts,
      openSearch: 'Control+Alt+J',
    });
    expect(commandSchema.safeParse({ type: 'rerollNext' }).success).toBe(false);
  });
  it('rejects invalid IPC actions and non-finite or out-of-range values', () => {
    for (const input of [
      { type: 'deleteFile', path: 'music' },
      { type: 'volume', volume: 2 },
      { type: 'seek', position: -1 },
      { type: 'seek', position: Infinity },
      { type: 'removeEntry', entryId: 'not-an-id' },
      { type: 'append', trackId: 'song', placement: 'next' },
      { type: 'updateTrackDetails', trackId: 'song', title: '  ', artist: '' },
      {
        type: 'updateTrackDetails',
        trackId: 'song',
        title: 'Song',
        artist: 'a'.repeat(201),
      },
    ])
      expect(commandSchema.safeParse(input).success).toBe(false);
  });
});
