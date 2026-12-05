import type { CommandHandlers } from './command-handler';

/** Commands that bypass the serial queue so windows respond during long work. */
export const windowCommandTypes = [
  'showLibrary',
  'toggleWidget',
  'expandWidget',
  'openSearch',
  'closeSearch',
  'dismissNotice',
] as const;
export type WindowCommand = (typeof windowCommandTypes)[number];

/** Windows, notices, shortcuts and quitting. */
export const appCommands: CommandHandlers<
  WindowCommand | 'saveShortcuts' | 'quit'
> = {
  async showLibrary(app) {
    app.ports.showLibrary();
    return 'done';
  },
  async toggleWidget(app) {
    app.ports.toggleWidget();
    return 'done';
  },
  async expandWidget(app, command) {
    await app.ports.expandWidget(command.expanded);
    return 'done';
  },
  async openSearch(app) {
    app.ports.openSearch();
    return 'done';
  },
  async closeSearch(app) {
    app.ports.closeSearch();
    return 'done';
  },
  async dismissNotice(app, command) {
    app.notices.dismiss(command.id);
    return 'done';
  },
  async saveShortcuts(app, command) {
    const previous = app.state.settings.shortcuts;
    app.shortcuts?.apply(command.shortcuts);
    try {
      await app.saveSettings({
        ...app.state.settings,
        shortcuts: command.shortcuts,
      });
    } catch (error) {
      app.shortcuts?.apply(previous);
      throw error;
    }
    app.notices.add('Keyboard shortcuts saved.');
    return 'done';
  },
  async quit(app) {
    app.ports.quit();
    return 'done';
  },
};
