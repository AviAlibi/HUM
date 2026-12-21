import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Page,
} from '@playwright/test';
import {
  mkdtemp,
  mkdir,
  readFile,
  readdir,
  rm,
  writeFile,
} from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { makeMusic, silentWave } from './fixtures';
import {
  defaultShortcuts,
  shortcutActions,
  shortcutLabels,
  playlistSchema,
  settingsSchema,
} from '../src/shared/contracts';

let application: ElectronApplication;
let mainWindow: Page;
let temporary: string;
let library: string;
let data: string;
const packagedExecutable =
  process.env['HUM_EXECUTABLE'] || process.env['CADENCE_EXECUTABLE'];

function inspectDatabase<T>(read: (database: DatabaseSync) => T): T {
  const database = new DatabaseSync(join(data, 'hum.sqlite'), {
    readOnly: true,
  });
  try {
    return read(database);
  } finally {
    database.close();
  }
}
function storedPlaylist(id?: string) {
  return inspectDatabase((database) => {
    const row = id
      ? database
          .prepare(
            'SELECT p.*,i.relative_path AS image FROM playlists p LEFT JOIN images i ON i.id=p.image_id WHERE p.id=?',
          )
          .get(id)
      : database
          .prepare(
            'SELECT p.*,i.relative_path AS image FROM playlists p LEFT JOIN images i ON i.id=p.image_id ORDER BY p.created_at LIMIT 1',
          )
          .get();
    if (!row) throw new Error('Playlist was not persisted in SQLite.');
    return playlistSchema.parse({
      version: 1,
      id: row['id'],
      name: row['name'],
      description: row['description'],
      image: row['image'],
      imageId: row['image_id'],
      createdAt: row['created_at'],
      updatedAt: row['updated_at'],
      tracks: database
        .prepare(
          'SELECT relative_path FROM playlist_songs WHERE playlist_id=? ORDER BY position',
        )
        .all(row['id'] ?? null)
        .map((song) => song['relative_path']),
    });
  });
}

async function launch(
  dataVariable: 'HUM_DATA_DIR' | 'CADENCE_DATA_DIR' = 'HUM_DATA_DIR',
): Promise<void> {
  const env: Record<string, string> = Object.fromEntries(
    Object.entries(process.env).filter(
      (entry): entry is [string, string] => entry[1] !== undefined,
    ),
  );
  delete env['HUM_DATA_DIR'];
  delete env['CADENCE_DATA_DIR'];
  env[dataVariable] = data;
  if (dataVariable === 'HUM_DATA_DIR')
    env['CADENCE_DATA_DIR'] = join(temporary, 'legacy-profile');
  delete env['ELECTRON_RUN_AS_NODE'];
  application = await electron.launch({
    ...(packagedExecutable
      ? { executablePath: packagedExecutable, args: [] }
      : { args: [join(process.cwd(), 'out', 'main', 'index.js')] }),
    env,
  });
  await expect
    .poll(() =>
      application.windows().some((page) => page.url().includes('view=library')),
    )
    .toBe(true);
  const libraryPage = application
    .windows()
    .find((page) => page.url().includes('view=library'));
  if (!libraryPage) throw new Error('Library window did not open.');
  mainWindow = libraryPage;
  await expect(
    mainWindow.getByRole('navigation', { name: 'Main navigation' }),
  ).toBeVisible();
  const nativeWindow = await application.browserWindow(mainWindow);
  await expect
    .poll(() => nativeWindow.evaluate((window) => window.isVisible()))
    .toBe(true);
}

test.beforeEach(async () => {
  temporary = await mkdtemp(join(tmpdir(), 'HUM-desktop-'));
  library = join(temporary, 'library');
  data = join(temporary, 'data');
  await makeMusic(library);
  await launch();
});

test.afterEach(async () => {
  await application?.close();
  await rm(temporary, { recursive: true, force: true });
});

async function selectLibrary(): Promise<void> {
  await application.evaluate(({ dialog }, root) => {
    dialog.showOpenDialog = async () => ({
      canceled: false,
      filePaths: [root],
    });
  }, library);
  await mainWindow
    .getByRole('button', { name: 'Choose directory', exact: true })
    .click();
  await expect(
    mainWindow.getByRole('button', { name: 'Play Alpha', exact: true }),
  ).toBeVisible();
}

async function songAction(
  title: string,
  action: 'Add to queue' | 'Add to playlist' | 'Edit song' | 'Delete song',
): Promise<void> {
  await mainWindow
    .getByRole('button', { name: `Play ${title}`, exact: true })
    .click({ button: 'right' });
  await mainWindow
    .getByRole('menu', { name: `Actions for ${title}`, exact: true })
    .getByRole('menuitem', { name: action, exact: true })
    .click();
}

async function openQuickSearch(): Promise<void> {
  const widget = application
    .windows()
    .find((page) => page.url().includes('view=widget'));
  if (!widget) throw new Error('Widget window did not open.');
  await widget
    .getByRole('button', { name: 'Quick song search', exact: true })
    .click();
}

test('Quick Add returns to another app and preserves its typing caret', async () => {
  await selectLibrary();
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      (entry): entry is [string, string] => entry[1] !== undefined,
    ),
  );
  delete env['ELECTRON_RUN_AS_NODE'];
  const editorApp = await electron.launch({
    args: [
      join(process.cwd(), 'tests', 'focus-fixture.cjs'),
      join(temporary, 'editor-profile'),
    ],
    env,
  });
  try {
    const editor = await editorApp.firstWindow();
    const input = editor.getByRole('textbox', { name: 'Editor' });
    await expect(input).toHaveValue('before after');
    const editorWindow = await editorApp.browserWindow(editor);
    for (const action of ['add', 'escape', 'close', 'toggle'] as const) {
      await editorApp.evaluate(({ app, BrowserWindow }) => {
        app.focus({ steal: true });
        BrowserWindow.getAllWindows()[0]!.focus();
      });
      await input.evaluate((element: HTMLInputElement) => {
        element.focus();
        element.setSelectionRange(7, 7);
      });
      await expect
        .poll(() => editorWindow.evaluate((window) => window.isFocused()))
        .toBe(true);
      await mainWindow.evaluate(() =>
        window.desktop.execute({ type: 'openSearch' }),
      );
      const search = application
        .windows()
        .find((page) => page.url().includes('view=search'));
      if (!search) throw new Error('Quick Add window did not open.');
      const searchWindow = await application.browserWindow(search);
      await expect
        .poll(() => searchWindow.evaluate((window) => window.isFocused()))
        .toBe(true);
      if (action === 'add') {
        await search
          .getByRole('textbox', { name: 'Search songs' })
          .fill('Charlie');
        await search
          .getByRole('textbox', { name: 'Search songs' })
          .press('Enter');
        await expect(mainWindow.getByTestId('queue-entry')).toHaveCount(1);
      } else if (action === 'escape') {
        await search
          .getByRole('textbox', { name: 'Search songs' })
          .press('Escape');
      } else if (action === 'close') {
        await search
          .getByRole('button', { name: 'Close quick search' })
          .click();
      } else {
        await mainWindow.evaluate(() =>
          window.desktop.execute({ type: 'openSearch' }),
        );
      }
      await expect
        .poll(() => editorWindow.evaluate((window) => window.isFocused()))
        .toBe(true);
      await expect
        .poll(() => searchWindow.evaluate((window) => window.isVisible()))
        .toBe(false);
      expect(
        await input.evaluate((element: HTMLInputElement) => ({
          focused: document.activeElement === element,
          start: element.selectionStart,
          end: element.selectionEnd,
        })),
      ).toEqual({ focused: true, start: 7, end: 7 });
    }
    await input.press('x');
    await expect(input).toHaveValue('before xafter');
    await mainWindow.evaluate(() =>
      window.desktop.execute({ type: 'openSearch' }),
    );
    await application.evaluate(({ app, BrowserWindow }) => {
      app.focus({ steal: true });
      BrowserWindow.getAllWindows()
        .find((window) => window.webContents.getURL().includes('view=library'))!
        .focus();
    });
    const libraryWindow = await application.browserWindow(mainWindow);
    await expect
      .poll(() => libraryWindow.evaluate((window) => window.isFocused()))
      .toBe(true);
    await mainWindow.evaluate(() =>
      window.desktop.execute({ type: 'closeSearch' }),
    );
    expect(await editorWindow.evaluate((window) => window.isFocused())).toBe(
      false,
    );
    expect(await libraryWindow.evaluate((window) => window.isFocused())).toBe(
      true,
    );
  } finally {
    await editorApp.close();
  }
});

test('local library, playback, queue, widget, quick search and paused session restoration', async ({}, testInfo) => {
  expect(await application.evaluate(({ app }) => app.getPath('userData'))).toBe(
    data,
  );
  await selectLibrary();
  await songAction('Alpha', 'Add to queue');
  await songAction('Bravo', 'Add to queue');
  await expect(mainWindow.getByTestId('queue-entry')).toHaveCount(2);
  await mainWindow.getByRole('button', { name: 'Play', exact: true }).click();
  await expect(
    mainWindow.getByRole('button', { name: 'Pause', exact: true }),
  ).toBeVisible();
  await expect
    .poll(async () =>
      mainWindow.evaluate(async () => (await window.desktop.getState()).status),
    )
    .toBe('playing');
  await expect(
    mainWindow.locator('.track-row[aria-current="true"]'),
  ).toContainText('Alpha');
  await expect(
    mainWindow.getByLabel('Current track', { exact: true }),
  ).toBeVisible();
  await expect
    .poll(async () =>
      mainWindow.evaluate(
        async () => (await window.desktop.getState()).position,
      ),
    )
    .toBeGreaterThan(0);
  await mainWindow.getByRole('button', { name: 'Pause', exact: true }).click();
  await expect
    .poll(async () =>
      mainWindow.evaluate(async () => (await window.desktop.getState()).status),
    )
    .toBe('paused');
  await mainWindow.getByRole('slider', { name: 'Playback position' }).fill('5');
  const currentId = (await mainWindow.evaluate(() => window.desktop.getState()))
    .current!.trackId;
  for (const scheme of ['hum', 'cadence']) {
    const range = await application.evaluate(
      async ({ net }, { id, scheme }) => {
        const response = await net.fetch(`${scheme}://media/track/${id}`, {
          headers: { Range: 'bytes=0-43' },
        });
        return {
          status: response.status,
          contentRange: response.headers.get('content-range'),
          size: (await response.arrayBuffer()).byteLength,
        };
      },
      { id: currentId, scheme },
    );
    expect(range).toEqual({
      status: 206,
      contentRange: 'bytes 0-43/480044',
      size: 44,
    });
  }
  await expect
    .poll(async () =>
      mainWindow.evaluate(
        async () => (await window.desktop.getState()).position,
      ),
    )
    .toBeCloseTo(5, 0);

  const widget = application
    .windows()
    .find((page) => page.url().includes('view=widget'))!;
  await widget.getByRole('button', { name: 'Expand widget' }).click();
  await expect(
    widget.getByRole('region', { name: 'Playback queue' }),
  ).toBeVisible();
  await expect(widget.getByTestId('queue-entry')).toHaveCount(1);
  await widget.screenshot({ path: testInfo.outputPath('widget.png') });
  await mainWindow.screenshot({ path: testInfo.outputPath('library.png') });

  await openQuickSearch();
  const search = application
    .windows()
    .find((page) => page.url().includes('view=search'))!;
  await search.getByRole('textbox', { name: 'Search songs' }).fill('Charlie');
  await search.getByRole('textbox', { name: 'Search songs' }).press('Enter');
  await expect(mainWindow.getByTestId('queue-entry')).toHaveCount(2);
  await expect(mainWindow.getByTestId('queue-entry').last()).toContainText(
    'Charlie',
  );

  await mainWindow
    .getByRole('button', { name: 'Remove Bravo from queue' })
    .click();
  await expect(mainWindow.getByTestId('queue-entry')).toHaveCount(1);
  await application.close();
  expect(
    inspectDatabase((database) =>
      database.prepare('SELECT outcome,ended_at FROM playback_logs').all(),
    ),
  ).toEqual([{ outcome: 'shutdown', ended_at: expect.any(String) }]);
  expect(
    inspectDatabase((database) =>
      database.prepare('SELECT status FROM app_sessions').get(),
    ),
  ).toMatchObject({ status: 'closed' });
  await launch();
  await expect(mainWindow.getByTestId('queue-entry')).toHaveCount(1);
  await expect(mainWindow.getByTestId('queue-entry')).toContainText('Charlie');
  const state = await mainWindow.evaluate(() => window.desktop.getState());
  expect(state.status).toBe('paused');
  expect(state.position).toBeCloseTo(5, 0);
  expect(
    inspectDatabase((database) =>
      database.prepare('SELECT count(*) AS count FROM playback_logs').get(),
    )?.['count'],
  ).toBe(1);
  expect(await readdir(library)).toEqual(
    expect.arrayContaining(['Music', 'Playlists', 'logs']),
  );
});

test('quick search appends to the end of the existing queue', async ({}, testInfo) => {
  await selectLibrary();
  await songAction('Alpha', 'Add to queue');
  await songAction('Bravo', 'Add to queue');
  const before = await mainWindow.evaluate(() => window.desktop.getState());
  const target = before.tracks.find(
    (track) => !before.upcoming.some((entry) => entry.trackId === track.id),
  );
  if (!target) throw new Error('Expected an unqueued fixture song.');
  const search = application
    .windows()
    .find((page) => page.url().includes('view=search'));
  if (!search) throw new Error('Quick search window did not open.');

  await openQuickSearch();
  await search
    .getByRole('textbox', { name: 'Search songs' })
    .fill(target.title);
  const primaryColors = await mainWindow
    .getByRole('button', { name: 'Import music', exact: true })
    .evaluate((button) => {
      const style = getComputedStyle(button);
      return { background: style.backgroundColor, text: style.color };
    });
  const selectedResult = search.getByRole('option', {
    name: new RegExp(target.title),
    selected: true,
  });
  await expect(selectedResult).toHaveCSS(
    'background-color',
    primaryColors.background,
  );
  await expect(selectedResult).toHaveCSS('box-shadow', 'none');
  await expect(selectedResult.locator('.track-copy strong')).toHaveCSS(
    'color',
    primaryColors.text,
  );
  await expect(selectedResult.locator('.track-copy > span')).toHaveCSS(
    'color',
    primaryColors.text,
  );
  await search.screenshot({
    path: testInfo.outputPath('hum-quick-search.png'),
  });
  await search.getByRole('textbox', { name: 'Search songs' }).press('Enter');
  await expect(mainWindow.getByTestId('queue-entry')).toHaveCount(3);
  const after = await mainWindow.evaluate(() => window.desktop.getState());
  expect(after.upcoming.map((entry) => entry.trackId)).toEqual([
    ...before.upcoming.map((entry) => entry.trackId),
    target.id,
  ]);
  expect(after.current).toBeNull();

  await openQuickSearch();
  await search
    .getByRole('textbox', { name: 'Search songs' })
    .fill(target.title);
  await search.getByRole('option', { name: new RegExp(target.title) }).click();
  await expect(mainWindow.getByTestId('queue-entry')).toHaveCount(4);
  const clicked = await mainWindow.evaluate(() => window.desktop.getState());
  expect(clicked.upcoming.slice(0, 3)).toEqual(after.upcoming);
  expect(clicked.upcoming[3]?.trackId).toBe(target.id);
});

test('widget header adds songs and collapse shrinks the native window', async ({}, testInfo) => {
  await selectLibrary();
  const widget = application
    .windows()
    .find((page) => page.url().includes('view=widget'));
  if (!widget) throw new Error('Widget window did not open.');
  const bounds = () =>
    application.evaluate(({ BrowserWindow }) => {
      const window = BrowserWindow.getAllWindows().find((win) =>
        win.webContents.getURL().includes('view=widget'),
      );
      if (!window) throw new Error('Widget window did not open.');
      return { ...window.getBounds(), resizable: window.isResizable() };
    });
  const collapsed = await bounds();
  expect(collapsed.height).toBe(134);
  for (let cycle = 0; cycle < 2; cycle++) {
    await widget.getByRole('button', { name: 'Expand widget' }).click();
    await expect.poll(async () => (await bounds()).height).toBe(590);
    const queue = widget.getByRole('region', { name: 'Playback queue' });
    const header = queue.locator('.queue-header-actions');
    const buttons = header.getByRole('button');
    await expect(buttons).toHaveCount(3);
    for (const [index, name] of [
      'Loop queue',
      'Add song',
      'Clear upcoming queue',
    ].entries()) {
      await expect(buttons.nth(index)).toHaveAccessibleName(name);
    }
    const gaps = await Promise.all(
      [header, mainWindow.locator('.queue-header-actions')].map((actions) =>
        actions.getByRole('button').evaluateAll(([first, second]) => {
          if (!first || !second) throw new Error('Queue controls are missing.');
          return (
            second.getBoundingClientRect().left -
            first.getBoundingClientRect().right
          );
        }),
      ),
    );
    expect(gaps[0]).toBeGreaterThan(0);
    expect(gaps[0]).toBeLessThanOrEqual(8);
    expect(gaps[1]).toBe(gaps[0]);
    const addSong = queue.getByRole('button', {
      name: 'Add song',
      exact: true,
    });
    await expect(addSong).toHaveCount(1);
    await expect(addSong).toHaveText('');
    await addSong.click();
    const search = application
      .windows()
      .find((page) => page.url().includes('view=search'));
    if (!search) throw new Error('Quick search window did not open.');
    const input = search.getByRole('textbox', { name: 'Search songs' });
    await expect(input).toBeVisible();
    await input.press('Escape');
    await widget.getByRole('button', { name: 'Collapse widget' }).click();
    await expect(
      widget.getByRole('region', { name: 'Playback queue' }),
    ).toHaveCount(0);
    await expect
      .poll(async () => (await bounds()).height)
      .toBe(collapsed.height);
    await expect
      .poll(() => widget.evaluate(() => window.innerHeight))
      .toBe(collapsed.height);
    await expect.poll(async () => (await bounds()).resizable).toBe(false);
  }
  await widget.screenshot({
    path: testInfo.outputPath('hum-collapsed-widget.png'),
  });
});

test('creates a playlist from a song and persists it', async () => {
  await selectLibrary();
  await songAction('Alpha', 'Add to playlist');
  const selector = mainWindow.getByRole('dialog', {
    name: 'Add Alpha to playlist',
  });
  await selector.getByRole('button', { name: 'New playlist' }).click();
  await selector
    .getByRole('textbox', { name: 'Playlist name' })
    .fill('Favorites');
  await selector.getByRole('button', { name: 'Create playlist' }).click();
  await expect(selector).toHaveCount(0);
  expect(storedPlaylist()).toMatchObject({
    name: 'Favorites',
    tracks: ['Alpha.wav'],
  });
  await mainWindow.getByRole('button', { name: /^Playlists/ }).click();
  await expect(
    mainWindow.getByRole('button', { name: 'Play Favorites' }),
  ).toBeEnabled();
});

test('creates and edits SQLite playlists, copies artwork, queues its songs and deletes only the playlist', async ({}, testInfo) => {
  await selectLibrary();
  await songAction('Charlie', 'Add to queue');
  await mainWindow.getByRole('button', { name: /^Playlists/ }).click();
  await mainWindow.getByRole('button', { name: 'New playlist' }).click();
  await mainWindow
    .getByRole('textbox', { name: 'Name', exact: true })
    .fill('Focus');
  await mainWindow
    .getByRole('textbox', { name: 'Description' })
    .fill('Music for building things');
  await mainWindow
    .getByRole('button', { name: 'Add songs', exact: true })
    .click();
  const search = mainWindow.getByRole('dialog').getByRole('textbox', {
    name: 'Search songs',
  });
  await expect(mainWindow.getByLabel('Search results')).toHaveCount(0);
  await search.fill('Alpha');
  await mainWindow
    .getByRole('button', { name: 'Add Alpha to playlist' })
    .click();
  await search.fill('Bravo');
  await mainWindow
    .getByRole('button', { name: 'Add Bravo to playlist' })
    .click();
  const titleBar = await mainWindow.locator('.app-titlebar').boundingBox();
  const createDialog = await mainWindow.getByRole('dialog').boundingBox();
  if (!titleBar || !createDialog) throw new Error('Window layout is missing.');
  expect(createDialog.y).toBeGreaterThanOrEqual(titleBar.y + titleBar.height);
  await mainWindow.screenshot({
    path: testInfo.outputPath('hum-playlist-dialog.png'),
  });
  await mainWindow.getByRole('button', { name: 'Save playlist' }).click();
  await expect(
    mainWindow.getByRole('heading', { name: 'Focus', exact: true }),
  ).toBeVisible();
  const first = storedPlaylist();
  expect(first).toMatchObject({
    name: 'Focus',
    description: 'Music for building things',
    image: null,
    tracks: ['Alpha.wav', 'Bravo.wav'],
  });
  expect(first.createdAt).toBeTruthy();
  expect(first.updatedAt).toBeTruthy();

  await mainWindow.getByRole('button', { name: /^All music/ }).click();
  await songAction('Charlie', 'Add to playlist');
  await mainWindow
    .getByRole('dialog', { name: 'Add Charlie to playlist' })
    .getByRole('button', { name: 'Focus' })
    .click();
  await expect
    .poll(() => storedPlaylist(first.id))
    .toMatchObject({ tracks: ['Alpha.wav', 'Bravo.wav', 'Charlie.wav'] });
  await mainWindow.getByRole('button', { name: /^Playlists/ }).click();
  await mainWindow.getByRole('button', { name: 'Focus', exact: true }).click();
  const editor = mainWindow.getByRole('dialog', { name: 'Playlist details' });
  const created = await mainWindow.evaluate(
    (date) =>
      new Intl.DateTimeFormat(undefined, {
        dateStyle: 'medium',
        timeStyle: 'short',
      }).format(new Date(date)),
    first.createdAt,
  );
  await expect(editor.getByText(`Created ${created} · 3 songs`)).toBeVisible();
  await editor.screenshot({
    path: testInfo.outputPath('hum-playlist-details.png'),
  });
  await mainWindow
    .getByRole('button', { name: 'Edit Focus', exact: true })
    .click();
  await editor.click({ position: { x: 5, y: 5 } });
  await expect(editor).toBeVisible();
  const bounds = await editor.boundingBox();
  if (!bounds) throw new Error('Playlist dialog is not visible.');
  await mainWindow.mouse.move(bounds.x + 5, bounds.y + 5);
  await mainWindow.mouse.down();
  await mainWindow.mouse.move(bounds.x - 10, bounds.y + 10);
  await mainWindow.mouse.up();
  await expect(editor).toBeVisible();
  await mainWindow.mouse.click(bounds.x - 10, bounds.y + 10);
  await expect(editor).toHaveCount(0);

  await mainWindow.getByRole('button', { name: 'Focus', exact: true }).click();
  await mainWindow
    .getByRole('button', { name: 'Edit Focus', exact: true })
    .click();
  await mainWindow
    .getByRole('textbox', { name: 'Name', exact: true })
    .fill('Deep focus');
  await mainWindow.getByRole('button', { name: 'Save playlist' }).click();
  await expect(
    editor.getByRole('heading', { name: 'Deep focus', exact: true }),
  ).toBeVisible();
  const cover = join(temporary, 'cover.png');
  await writeFile(
    cover,
    Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==',
      'base64',
    ),
  );
  await application.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = async () => ({
      canceled: false,
      filePaths: [path],
    });
  }, cover);
  await mainWindow
    .getByRole('button', { name: 'Edit Deep focus', exact: true })
    .click();
  await mainWindow
    .getByRole('button', { name: 'Change artwork for Deep focus' })
    .click();
  await mainWindow.getByRole('button', { name: 'Close dialog' }).click();
  await expect(
    mainWindow.getByRole('img', { name: 'Deep focus artwork' }),
  ).toBeVisible();
  await mainWindow.screenshot({
    path: testInfo.outputPath('hum-playlists.png'),
  });
  const edited = storedPlaylist(first.id);
  expect(edited.createdAt).toBe(first.createdAt);
  expect(edited.image).toMatch(/^Images\/playlist\//);
  await mainWindow
    .getByRole('button', { name: 'Add Deep focus to queue' })
    .click();
  await expect(
    mainWindow.getByTestId('queue-entry').locator('.track-copy strong'),
  ).toHaveText(['Charlie', 'Alpha', 'Bravo', 'Charlie']);
  expect(
    (await mainWindow.evaluate(() => window.desktop.getState())).current,
  ).toBeNull();
  await mainWindow
    .getByRole('button', { name: 'Deep focus', exact: true })
    .click();
  await mainWindow.getByRole('button', { name: 'Delete Deep focus' }).click();
  await mainWindow
    .getByRole('button', { name: 'Delete playlist', exact: true })
    .click();
  await expect(
    mainWindow.getByRole('heading', { name: 'Deep focus', exact: true }),
  ).toHaveCount(0);
  expect(await readdir(join(library, 'Music'))).toHaveLength(3);
  expect(
    inspectDatabase((database) =>
      database.prepare('SELECT count(*) AS count FROM playlists').get(),
    )?.['count'],
  ).toBe(0);
  expect(
    (await readdir(join(library, 'Playlists'))).filter((name) =>
      name.endsWith('.json'),
    ),
  ).toHaveLength(0);
});

test('previews and saves playlist reordering with a real drag', async ({}, testInfo) => {
  await selectLibrary();
  await mainWindow.getByRole('button', { name: /^Playlists/ }).click();
  await mainWindow.getByRole('button', { name: 'New playlist' }).click();
  await mainWindow
    .getByRole('textbox', { name: 'Name', exact: true })
    .fill('Drag test');
  await mainWindow
    .getByRole('button', { name: 'Add songs', exact: true })
    .click();
  await mainWindow
    .getByRole('button', { name: 'Add Alpha to playlist' })
    .click();
  await mainWindow
    .getByRole('button', { name: 'Add Bravo to playlist' })
    .click();
  await mainWindow.getByRole('button', { name: 'Save playlist' }).click();
  await mainWindow
    .getByRole('button', { name: 'Drag test', exact: true })
    .click();
  await mainWindow.getByRole('button', { name: 'Edit Drag test' }).click();
  const source = mainWindow.getByLabel('Reorder Alpha');
  const destination = mainWindow.getByLabel('Reorder Bravo');
  const from = await source.boundingBox();
  const to = await destination.boundingBox();
  if (!from || !to) throw new Error('Playlist songs are not visible.');
  await mainWindow.mouse.move(from.x + 20, from.y + from.height / 2);
  await mainWindow.mouse.down();
  await mainWindow.mouse.move(to.x + 20, to.y + to.height - 2, { steps: 8 });
  const placeholder = mainWindow.locator('.playlist-drop-placeholder');
  await expect(placeholder).toBeVisible();
  await mainWindow.mouse.move(to.x + 22, to.y + to.height - 2);
  await expect
    .poll(async () => {
      const gap = await placeholder.boundingBox();
      const row = await destination.boundingBox();
      return gap && row && Math.abs(gap.y - (row.y + row.height)) < 2;
    })
    .toBe(true);
  await mainWindow.screenshot({
    path: testInfo.outputPath('playlist-drag-placeholder.png'),
  });
  await mainWindow.mouse.up();
  await expect(mainWindow.locator('.playlist-edit-song').first()).toContainText(
    'Bravo',
  );
  await expect(placeholder).toHaveCount(0);
  await mainWindow.getByRole('button', { name: 'Save playlist' }).click();
  expect(storedPlaylist().tracks).toEqual(['Bravo.wav', 'Alpha.wav']);
});

test('persists rebindable shortcuts and places quick search on the pointer display', async () => {
  await selectLibrary();
  await mainWindow
    .getByRole('button', { name: 'Settings', exact: true })
    .click();
  // Do not compete with another running player for its ordinary shortcuts.
  for (const action of shortcutActions) {
    if (action !== 'openSearch') {
      await mainWindow
        .getByRole('button', {
          name: `Clear ${shortcutLabels[action]} shortcut`,
          exact: true,
        })
        .click();
    }
  }
  const binding = mainWindow.getByRole('textbox', {
    name: 'Quick song search',
    exact: true,
  });
  await binding.focus();
  await binding.press('Control+Alt+J');
  await mainWindow.getByRole('button', { name: 'Save shortcuts' }).click();
  await expect(
    mainWindow.getByText('Keyboard shortcuts saved.', { exact: true }),
  ).toBeVisible();
  const preferences = inspectDatabase(
    (database) =>
      database
        .prepare('SELECT json FROM documents WHERE key=?')
        .get('settings')?.['json'],
  );
  if (typeof preferences !== 'string')
    throw new Error('Preferences were not saved in SQLite.');
  expect(
    settingsSchema.parse(JSON.parse(preferences)).shortcuts.openSearch,
  ).toBe('Control+Alt+J');
  const registered = await application.evaluate(({ globalShortcut }) =>
    globalShortcut.isRegistered('Control+Alt+J'),
  );
  expect(registered).toBe(true);
  await openQuickSearch();
  const onDisplay = await application.evaluate(({ BrowserWindow, screen }) => {
    const search = BrowserWindow.getAllWindows().find((win) =>
      win.webContents.getURL().includes('view=search'),
    )!;
    const pointerDisplay = screen.getDisplayNearestPoint(
      screen.getCursorScreenPoint(),
    );
    const bounds = search.getBounds();
    return (
      search.isVisible() &&
      bounds.x >= pointerDisplay.workArea.x &&
      bounds.x + bounds.width <=
        pointerDisplay.workArea.x + pointerDisplay.workArea.width
    );
  });
  expect(onDisplay).toBe(true);
  await mainWindow.evaluate(() =>
    window.desktop.execute({ type: 'openSearch' }),
  );
  expect(
    await application.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()
        .find((win) => win.webContents.getURL().includes('view=search'))!
        .isVisible(),
    ),
  ).toBe(false);
});

test('reports malformed playlists without modifying the original JSON', async ({}, testInfo) => {
  await mkdir(join(library, 'Playlists'), { recursive: true });
  await writeFile(join(library, 'Playlists', 'broken.json'), '{broken');
  await selectLibrary();
  await expect(
    mainWindow.getByRole('alert').filter({ hasText: 'broken.json' }),
  ).toBeVisible();
  await mainWindow.screenshot({
    path: testInfo.outputPath('hum-error-state.png'),
  });
  expect(
    await readFile(join(library, 'Playlists', 'broken.json'), 'utf8'),
  ).toBe('{broken');
});

test('hum branding preserves legacy preferences and remains usable at minimum window size', async ({}, testInfo) => {
  await application.close();
  for (const name of ['hum.sqlite', 'hum.sqlite-wal', 'hum.sqlite-shm'])
    await rm(join(data, name), { force: true });
  await writeFile(
    join(data, 'settings.json'),
    JSON.stringify({
      version: 1,
      libraryRoot: library,
      volume: 0.35,
      shortcuts: defaultShortcuts,
      widgetPosition: null,
    }),
  );
  await launch('CADENCE_DATA_DIR');
  await expect(
    mainWindow.getByRole('button', { name: 'Play Alpha', exact: true }),
  ).toBeVisible();
  const state = await mainWindow.evaluate(() => window.desktop.getState());
  expect(state.settings.libraryRoot).toBe(library);
  expect(state.settings.volume).toBe(0.35);
  const identity = await application.evaluate(({ app }) => ({
    name: app.getName(),
    data: app.getPath('userData'),
  }));
  expect(identity).toEqual({
    name: packagedExecutable ? 'local-music-player' : 'Electron',
    data,
  });
  await expect(mainWindow).toHaveTitle('hum');
  await expect(
    mainWindow.getByText('Local library', { exact: true }),
  ).toHaveCount(0);
  await expect(
    mainWindow.getByRole('button', { name: 'Quit hum', exact: true }),
  ).toHaveCount(0);
  await expect(
    mainWindow.getByRole('button', { name: 'Quick search', exact: true }),
  ).toHaveCount(0);
  await expect(
    mainWindow.getByRole('button', { name: 'Add song', exact: true }),
  ).toHaveCount(0);
  await expect(mainWindow.getByRole('button', { name: /Reroll/ })).toHaveCount(
    0,
  );
  const clearBounds = await mainWindow
    .getByRole('button', { name: 'Clear upcoming queue', exact: true })
    .boundingBox();
  const widgetBounds = await mainWindow
    .getByRole('button', { name: 'Show / hide widget', exact: true })
    .boundingBox();
  expect(widgetBounds!.y + widgetBounds!.height / 2).toBeCloseTo(
    clearBounds!.y + clearBounds!.height / 2,
    0,
  );
  const sidebar = mainWindow.locator('.sidebar');
  await expect(
    sidebar.getByRole('button', { name: 'Rescan', exact: true }),
  ).toBeVisible();
  await expect(
    sidebar.getByRole('button', { name: 'Import music', exact: true }),
  ).toBeVisible();
  if (process.platform === 'win32')
    expect(
      await mainWindow.evaluate(() => {
        if (!('windowControlsOverlay' in navigator)) return false;
        const overlay = navigator.windowControlsOverlay;
        return (
          typeof overlay === 'object' &&
          overlay !== null &&
          'visible' in overlay &&
          overlay.visible === true
        );
      }),
    ).toBe(true);
  await expect(mainWindow.locator('.brand .wordmark')).toHaveText('hum');
  const selectedTab = mainWindow.getByRole('button', { name: /^All music/ });
  const primaryColors = await mainWindow
    .getByRole('button', { name: 'Import music', exact: true })
    .evaluate((button) => {
      const style = getComputedStyle(button);
      return { background: style.backgroundColor, text: style.color };
    });
  await expect(selectedTab).toHaveCSS(
    'background-color',
    primaryColors.background,
  );
  await expect(selectedTab).toHaveCSS('color', primaryColors.text);
  await expect(selectedTab).toHaveCSS('border-inline-start-width', '0px');
  await expect(selectedTab).toHaveCSS('box-shadow', 'none');
  const widget = application
    .windows()
    .find((page) => page.url().includes('view=widget'));
  if (!widget) throw new Error('Widget window did not open.');
  await expect(widget.locator('.wordmark')).toHaveText('hum');
  expect(
    Number(
      await mainWindow.locator('.brand .hum-mark').getAttribute('stroke-width'),
    ),
  ).toBeLessThan(
    Number(await widget.locator('.hum-mark').getAttribute('stroke-width')),
  );
  expect(
    await mainWindow
      .locator('.hum-mark')
      .first()
      .evaluate(
        (element) =>
          element instanceof SVGSVGElement && element.getBBox().width > 0,
      ),
  ).toBe(true);

  await application.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()
      .find((win) => win.webContents.getURL().includes('view=library'))!
      .setSize(850, 620);
  });

  await expect(
    mainWindow.getByRole('button', { name: 'Play Alpha', exact: true }),
  ).toBeVisible();
  expect(
    await mainWindow.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  for (const label of [
    'Loop queue',
    'Show / hide widget',
    'Clear upcoming queue',
  ]) {
    const button = await mainWindow
      .getByRole('button', { name: label, exact: true })
      .boundingBox();
    const panel = await mainWindow
      .getByRole('region', { name: 'Playback queue' })
      .boundingBox();
    expect(button!.x).toBeGreaterThanOrEqual(panel!.x);
    expect(button!.x + button!.width).toBeLessThanOrEqual(
      panel!.x + panel!.width,
    );
  }
  await mainWindow.screenshot({
    path: testInfo.outputPath('hum-minimum-library.png'),
  });
  await mainWindow
    .getByRole('button', { name: 'Settings', exact: true })
    .click();
  await expect(
    mainWindow.getByRole('heading', { name: 'Settings' }),
  ).toBeVisible();
  await mainWindow.screenshot({
    path: testInfo.outputPath('hum-settings.png'),
  });
  await mainWindow.emulateMedia({ reducedMotion: 'reduce' });
  expect(
    await mainWindow
      .getByRole('button', { name: 'Save shortcuts' })
      .evaluate((button) => getComputedStyle(button).transitionDuration),
  ).toBe('0s');
});

test('song rows play directly without changing the queue and align their column headers', async () => {
  await selectLibrary();
  const songs = mainWindow.getByRole('list', { name: 'Songs' });
  await expect(
    songs.getByRole('listitem').first().getByRole('button'),
  ).toHaveCount(1);
  await expect(songs.getByText(/^[123]$/)).toHaveCount(0);
  await songAction('Bravo', 'Add to queue');
  await songAction('Charlie', 'Add to queue');
  await songAction('Bravo', 'Add to queue');
  const before = await mainWindow.evaluate(() => window.desktop.getState());
  expect(before.current).toBeNull();
  const alpha = songs.getByRole('button', { name: 'Play Alpha', exact: true });
  await alpha.click();
  await expect
    .poll(() =>
      mainWindow.evaluate(async () => (await window.desktop.getState()).status),
    )
    .toBe('playing');
  const after = await mainWindow.evaluate(() => window.desktop.getState());
  expect(after.upcoming).toEqual(before.upcoming);
  expect(after.current?.trackId).toBe(
    before.tracks.find((track) => track.title === 'Alpha')?.id,
  );
  await alpha.press('Shift+F10');
  const menu = mainWindow.getByRole('menu', { name: 'Actions for Alpha' });
  await expect(menu.getByRole('menuitem')).toHaveCount(3);
  await expect(
    menu.getByRole('menuitem', { name: 'Add to queue', exact: true }),
  ).toBeFocused();
  await menu.press('ArrowDown');
  await expect(
    menu.getByRole('menuitem', { name: 'Edit song', exact: true }),
  ).toBeFocused();
  await menu.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(alpha).toBeFocused();
  await songs
    .getByRole('button', { name: 'Play Charlie', exact: true })
    .press('Enter');
  await expect
    .poll(() =>
      mainWindow.evaluate(
        async () => (await window.desktop.getState()).current?.trackId,
      ),
    )
    .toBe(before.tracks.find((track) => track.title === 'Charlie')?.id);
  expect(
    (await mainWindow.evaluate(() => window.desktop.getState())).upcoming,
  ).toEqual(before.upcoming);

  for (const width of [1280, 900]) {
    await application.evaluate(({ BrowserWindow }, width) => {
      const window = BrowserWindow.getAllWindows().find((win) =>
        win.webContents.getURL().includes('view=library'),
      );
      if (!window) throw new Error('Library window did not open.');
      window.setSize(width, 720);
    }, width);
    const heading = mainWindow.locator('.track-table-heading');
    await expect(heading.getByText('Album', { exact: true })).toBeVisible({
      visible: width > 1050,
    });
    for (const [label, selector] of [
      ['Track', '.track-copy'],
      ['Album', '.track-album'],
      ['Length', '.track-duration'],
    ] as const) {
      if (width <= 1050 && label === 'Album') continue;
      const header = await heading
        .getByText(label, { exact: true })
        .boundingBox();
      const cell = await alpha.locator(selector).boundingBox();
      if (!header || !cell) throw new Error(`Missing ${label} column.`);
      expect(
        label === 'Length' ? header.x + header.width : header.x,
      ).toBeCloseTo(label === 'Length' ? cell.x + cell.width : cell.x, 0);
    }
  }
});

test('deletes songs from the library and queue after confirmation without deleting audio files', async () => {
  await selectLibrary();
  const audio = await readFile(join(library, 'Music', 'Alpha.wav'));
  await mainWindow
    .getByRole('button', { name: 'Play Charlie', exact: true })
    .click();
  await songAction('Alpha', 'Add to queue');
  await songAction('Bravo', 'Add to queue');
  await songAction('Alpha', 'Add to queue');
  const before = await mainWindow.evaluate(() => window.desktop.getState());
  const removedId = before.tracks.find((track) => track.title === 'Alpha')!.id;
  await songAction('Alpha', 'Delete song');
  const confirmation = mainWindow.getByRole('dialog', { name: 'Delete song?' });
  await expect(confirmation).toContainText('will not be deleted');
  await confirmation
    .getByRole('button', { name: 'Cancel', exact: true })
    .click();
  expect(
    (await mainWindow.evaluate(() => window.desktop.getState())).upcoming,
  ).toEqual(before.upcoming);
  await songAction('Alpha', 'Delete song');
  await confirmation
    .getByRole('button', { name: 'Delete song', exact: true })
    .click();
  await expect(confirmation).toHaveCount(0);
  await expect(
    mainWindow.getByRole('list', { name: 'Songs' }).getByRole('listitem'),
  ).toHaveCount(2);
  const after = await mainWindow.evaluate(() => window.desktop.getState());
  expect(after.current).toEqual(before.current);
  expect(after.playbackId).toBe(before.playbackId);
  expect(after.upcoming).toEqual(
    before.upcoming.filter((entry) => entry.trackId !== removedId),
  );
  await mainWindow.getByRole('button', { name: 'Rescan', exact: true }).click();
  await expect(
    mainWindow.getByRole('button', { name: 'Play Alpha', exact: true }),
  ).toHaveCount(0);
  await application.close();
  await launch();
  const restored = await mainWindow.evaluate(() => window.desktop.getState());
  expect(restored.tracks.some((track) => track.id === removedId)).toBe(false);
  expect(restored.upcoming).toEqual(after.upcoming);
  expect(await readFile(join(library, 'Music', 'Alpha.wav'))).toEqual(audio);
});

test('edits song titles and artists from the list without changing files or queue references', async ({}, testInfo) => {
  await selectLibrary();
  await songAction('Alpha', 'Add to queue');
  await songAction('Alpha', 'Edit song');
  await mainWindow
    .getByRole('textbox', { name: 'Title', exact: true })
    .fill('   ');
  await expect(
    mainWindow.getByRole('button', { name: 'Save changes' }),
  ).toBeDisabled();
  await mainWindow.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(
    mainWindow.getByRole('button', { name: 'Play Alpha', exact: true }),
  ).toBeVisible();
  await songAction('Alpha', 'Edit song');
  await mainWindow
    .getByRole('textbox', { name: 'Title', exact: true })
    .fill('Night drive');
  await mainWindow
    .getByRole('textbox', { name: 'Artist', exact: true })
    .fill('Example Artist');
  await mainWindow.screenshot({
    path: testInfo.outputPath('hum-song-editor.png'),
  });
  await mainWindow.getByRole('button', { name: 'Save changes' }).click();
  await expect(mainWindow.getByRole('dialog')).toHaveCount(0);
  await expect(mainWindow.getByTestId('queue-entry')).toContainText(
    'Night drive',
  );
  await mainWindow
    .getByRole('textbox', { name: 'Search songs' })
    .fill('Example Artist');
  await expect(mainWindow.getByRole('listitem')).toHaveCount(1);
  await expect(mainWindow.getByRole('listitem')).toContainText('Night drive');
  await mainWindow.getByRole('button', { name: 'Rescan', exact: true }).click();
  await expect(
    mainWindow.getByRole('button', { name: 'Play Night drive', exact: true }),
  ).toBeVisible();
  await application.close();
  await launch();
  await expect(
    mainWindow.getByRole('button', { name: 'Play Night drive', exact: true }),
  ).toBeVisible();
  await expect(mainWindow.getByTestId('queue-entry')).toContainText(
    'Example Artist',
  );
  expect((await readdir(join(library, 'Music'))).sort()).toEqual([
    'Alpha.wav',
    'Bravo.wav',
    'Charlie.wav',
  ]);
});

test('confirms queue clearing in both views without stopping the current track', async ({}, testInfo) => {
  await selectLibrary();
  await mainWindow.getByRole('button', { name: 'Play Alpha' }).click();
  await songAction('Bravo', 'Add to queue');
  await songAction('Charlie', 'Add to queue');
  const before = await mainWindow.evaluate(() => window.desktop.getState());
  await mainWindow
    .getByRole('button', { name: 'Clear upcoming queue' })
    .click();
  const confirmation = mainWindow.getByRole('dialog', { name: 'Clear queue?' });
  await expect(confirmation).toBeVisible();
  await confirmation
    .getByRole('button', { name: 'Cancel', exact: true })
    .click();
  await expect(mainWindow.getByTestId('queue-entry')).toHaveCount(2);
  const widget = application
    .windows()
    .find((page) => page.url().includes('view=widget'));
  if (!widget) throw new Error('Widget window did not open.');
  await widget.getByRole('button', { name: 'Expand widget' }).click();
  await widget.getByRole('button', { name: 'Clear upcoming queue' }).click();
  await expect(
    widget.getByRole('dialog', { name: 'Clear queue?' }),
  ).toBeVisible();
  await widget.getByRole('dialog').press('Escape');
  await expect(mainWindow.getByTestId('queue-entry')).toHaveCount(2);
  await mainWindow
    .getByRole('button', { name: 'Clear upcoming queue' })
    .click();
  await mainWindow.screenshot({
    path: testInfo.outputPath('hum-clear-confirmation.png'),
  });
  await confirmation
    .getByRole('button', { name: 'Clear queue', exact: true })
    .click();
  await expect(mainWindow.getByTestId('queue-entry')).toHaveCount(0);
  const after = await mainWindow.evaluate(() => window.desktop.getState());
  expect(after.current).toEqual(before.current);
  expect(after.playbackId).toBe(before.playbackId);
});

test('shows a scanning modal until a rescan completes', async () => {
  const wave = silentWave(0.1);
  await Promise.all(
    Array.from({ length: 300 }, (_, index) =>
      writeFile(join(library, 'Music', `Scan-${index}.wav`), wave),
    ),
  );
  await selectLibrary();
  await mainWindow.getByRole('button', { name: 'Rescan', exact: true }).click();
  const scanning = mainWindow.getByRole('dialog', { name: 'Scanning music' });
  await expect(scanning).toBeVisible();
  await expect(scanning.getByRole('button')).toHaveCount(0);
  await expect(scanning).toHaveCount(0);
  await expect(
    mainWindow.getByRole('button', { name: 'Rescan', exact: true }),
  ).toBeEnabled();
  expect(
    (await mainWindow.evaluate(() => window.desktop.getState())).tracks,
  ).toHaveLength(303);
});

test('header divider stays below native window controls when restored and maximized', async () => {
  test.skip(
    process.platform !== 'win32',
    'Windows window controls overlay only.',
  );
  const nativeWindow = await application.browserWindow(mainWindow);
  for (const maximized of [false, true, false]) {
    await nativeWindow.evaluate((window, maximize) => {
      if (maximize) window.maximize();
      else window.unmaximize();
    }, maximized);
    await expect
      .poll(() => nativeWindow.evaluate((window) => window.isMaximized()))
      .toBe(maximized);
    await expect
      .poll(() =>
        mainWindow.evaluate(() => {
          const header = document.querySelector('.app-titlebar');
          if (!header || !('windowControlsOverlay' in navigator))
            throw new Error('Window controls overlay is unavailable.');
          const overlay = navigator.windowControlsOverlay;
          if (
            typeof overlay !== 'object' ||
            overlay === null ||
            !('getTitlebarAreaRect' in overlay) ||
            typeof overlay.getTitlebarAreaRect !== 'function'
          ) {
            throw new Error('Window controls geometry is unavailable.');
          }
          const controls: unknown = overlay.getTitlebarAreaRect();
          if (!(controls instanceof DOMRect) || controls.height <= 0)
            throw new Error('Invalid window controls rectangle.');
          const border = parseFloat(getComputedStyle(header).borderBottomWidth);
          if (border <= 0) throw new Error('Header divider is missing.');
          return (
            header.getBoundingClientRect().bottom - border - controls.bottom
          );
        }),
      )
      .toBeGreaterThanOrEqual(0);
  }
});

test('closing the library window hides it without quitting hum', async () => {
  const nativeWindow = await application.browserWindow(mainWindow);
  await nativeWindow.evaluate((window) => window.close());
  await expect
    .poll(() => nativeWindow.evaluate((window) => window.isVisible()))
    .toBe(false);
  await expect(mainWindow.getByRole('navigation')).toHaveCount(1);
  await application.evaluate(({ app }) => {
    app.emit('second-instance');
  });
  await expect
    .poll(() => nativeWindow.evaluate((window) => window.isVisible()))
    .toBe(true);
});

test.describe('macOS integration', () => {
  test.skip(process.platform !== 'darwin', 'macOS native integration only.');

  test('macOS native menu, traffic lights and Dock activation', async () => {
    expect(await mainWindow.evaluate(() => window.desktop.platform)).toBe(
      'darwin',
    );
    const menu = await application.evaluate(({ Menu }) => {
      const menu = Menu.getApplicationMenu();
      if (!menu) throw new Error('macOS application menu is missing.');
      return {
        name: menu.items[0]?.label,
        copy: menu.items.some((item) =>
          item.submenu?.items.some((child) => child.role === 'copy'),
        ),
        close: menu.items.some((item) =>
          item.submenu?.items.some((child) => child.role === 'close'),
        ),
        quit: menu.items[0]?.submenu?.items.some(
          (item) => item.role === 'quit',
        ),
      };
    });
    expect(menu).toEqual({ name: 'hum', copy: true, close: true, quit: true });

    const nativeWindow = await application.browserWindow(mainWindow);
    const controls = await nativeWindow.evaluate((window) =>
      window.getWindowButtonPosition(),
    );
    if (!controls) throw new Error('Native traffic lights are missing.');
    const brand = await mainWindow
      .locator('.app-titlebar .brand')
      .boundingBox();
    const header = await mainWindow.locator('.app-titlebar').boundingBox();
    if (!brand || !header) throw new Error('Title bar is missing.');
    expect(brand.x).toBeGreaterThan(controls.x + 64);
    expect(header.x + header.width - (brand.x + brand.width)).toBeCloseTo(16);
    expect(header.height).toBeGreaterThan(controls.y + 14);

    await nativeWindow.evaluate(
      (window) =>
        new Promise<void>((resolve) => {
          window.once('minimize', () => resolve());
          window.minimize();
        }),
    );
    await application.evaluate(
      ({ app }, window) =>
        new Promise<void>((resolve) => {
          window.once('restore', () => resolve());
          app.emit('activate');
        }),
      nativeWindow,
    );
    await expect
      .poll(() => nativeWindow.evaluate((window) => window.isMinimized()))
      .toBe(false);
    await nativeWindow.evaluate((window) => window.close());
    await expect
      .poll(() => nativeWindow.evaluate((window) => window.isVisible()))
      .toBe(false);
    await application.evaluate(({ app }) => {
      app.emit('activate');
    });
    await expect
      .poll(() => nativeWindow.evaluate((window) => window.isVisible()))
      .toBe(true);
  });
});

test('loops completed and skipped songs, syncs the widget and restores loop mode paused', async ({}, testInfo) => {
  await selectLibrary();
  await songAction('Alpha', 'Add to queue');
  await songAction('Bravo', 'Add to queue');
  const loop = mainWindow.getByRole('button', {
    name: 'Loop queue',
    exact: true,
  });
  await expect(loop).toHaveAttribute('aria-pressed', 'false');
  await loop.click();
  await expect(loop).toHaveAttribute('aria-pressed', 'true');
  const primaryColors = await mainWindow
    .getByRole('button', { name: 'Import music', exact: true })
    .evaluate((button) => {
      const style = getComputedStyle(button);
      return { background: style.backgroundColor, text: style.color };
    });
  await expect(loop).toHaveCSS('background-color', primaryColors.background);
  await expect(loop).toHaveCSS('color', primaryColors.text);
  await expect(loop).toHaveCSS('box-shadow', 'none');
  const widget = application
    .windows()
    .find((page) => page.url().includes('view=widget'));
  if (!widget) throw new Error('Widget window did not open.');
  await widget.getByRole('button', { name: 'Expand widget' }).click();
  const widgetLoop = widget.getByRole('button', {
    name: 'Loop queue',
    exact: true,
  });
  await expect(widgetLoop).toHaveAttribute('aria-pressed', 'true');
  await widgetLoop.click();
  await expect(loop).toHaveAttribute('aria-pressed', 'false');
  await widgetLoop.click();
  await expect(loop).toHaveAttribute('aria-pressed', 'true');
  await mainWindow.getByRole('button', { name: 'Play', exact: true }).click();
  await expect
    .poll(
      async () =>
        (await mainWindow.evaluate(() => window.desktop.getState())).status,
    )
    .toBe('playing');
  await mainWindow
    .getByRole('slider', { name: 'Playback position' })
    .fill('29.8');
  await expect(mainWindow.locator('.queue-current strong')).toHaveText('Bravo');
  await expect(mainWindow.getByTestId('queue-entry')).toContainText('Alpha');
  await mainWindow
    .getByRole('button', { name: 'Skip current song', exact: true })
    .click();
  await expect(mainWindow.locator('.queue-current strong')).toHaveText('Alpha');
  await expect(mainWindow.getByTestId('queue-entry')).toContainText('Bravo');
  await mainWindow.screenshot({
    path: testInfo.outputPath('hum-loop-queue.png'),
  });
  await application.close();
  await launch();
  const restoredLoop = mainWindow.getByRole('button', {
    name: 'Loop queue',
    exact: true,
  });
  await expect(restoredLoop).toHaveAttribute('aria-pressed', 'true');
  const state = await mainWindow.evaluate(() => window.desktop.getState());
  expect(state.status).toBe('paused');
  await expect(mainWindow.locator('.queue-current strong')).toHaveText('Alpha');
  await expect(mainWindow.getByTestId('queue-entry')).toContainText('Bravo');
  await mainWindow
    .getByRole('button', { name: 'Clear upcoming queue' })
    .click();
  const confirmation = mainWindow.getByRole('dialog', { name: 'Clear queue?' });
  await expect(confirmation).toContainText('Looping will also turn off.');
  await confirmation
    .getByRole('button', { name: 'Cancel', exact: true })
    .click();
  await expect(restoredLoop).toHaveAttribute('aria-pressed', 'true');
  await mainWindow
    .getByRole('button', { name: 'Clear upcoming queue' })
    .click();
  await confirmation
    .getByRole('button', { name: 'Clear queue', exact: true })
    .click();
  await expect(mainWindow.getByTestId('queue-entry')).toHaveCount(0);
  await expect(restoredLoop).toHaveAttribute('aria-pressed', 'false');
  await expect(mainWindow.locator('.queue-current strong')).toHaveText('Alpha');
});
