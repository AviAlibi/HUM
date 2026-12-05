import { z } from 'zod';

export const shortcutActions = [
  'togglePlayback',
  'skip',
  'removeCurrent',
  'removeNext',
  'clearQueue',
  'toggleWidget',
  'openSearch',
] as const;
export type ShortcutAction = (typeof shortcutActions)[number];
export const shortcutLabels: Record<ShortcutAction, string> = {
  togglePlayback: 'Play / pause',
  skip: 'Skip current song',
  removeCurrent: 'Remove current song',
  removeNext: 'Remove next song',
  clearQueue: 'Clear upcoming queue',
  toggleWidget: 'Show / hide widget',
  openSearch: 'Quick song search',
};
export const defaultShortcuts: Record<ShortcutAction, string> = {
  togglePlayback: 'CommandOrControl+Alt+Space',
  skip: 'CommandOrControl+Alt+Right',
  removeCurrent: '',
  removeNext: '',
  clearQueue: '',
  toggleWidget: 'CommandOrControl+Alt+W',
  openSearch: 'CommandOrControl+Alt+K',
};
export const shortcutsSchema = z.record(
  z.enum(shortcutActions),
  z.string().max(100),
);
const storedShortcutsSchema = z.preprocess((value) => {
  if (
    value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    'rerollNext' in value
  ) {
    return Object.fromEntries(
      Object.entries(value).filter(([key]) => key !== 'rerollNext'),
    );
  }
  return value;
}, shortcutsSchema);
export const settingsSchema = z.object({
  version: z.literal(1).default(1),
  libraryRoot: z.string().nullable().default(null),
  volume: z.number().min(0).max(1).default(0.7),
  automaticArtwork: z.boolean().default(false),
  shortcuts: storedShortcutsSchema.default(defaultShortcuts),
  widgetPosition: z
    .object({ x: z.number(), y: z.number() })
    .nullable()
    .default(null),
});
export type Settings = z.infer<typeof settingsSchema>;
