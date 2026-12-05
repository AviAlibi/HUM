# hum

**Your music. Your space.**

A local-first Windows music player built with Electron, React and TypeScript.
Your music stays on your computer. No accounts, streaming service or backend
required.

## Run locally

Use Node.js 22.12+ (Node 24 LTS recommended) and npm.

```powershell
npm.cmd ci
npm.cmd run dev
```

In the app, choose a **parent directory**, then import audio files or put them in
its `Music` folder and click **Rescan**. Importing copies files; it never moves or
overwrites the originals.

```text
Your chosen directory\
  Music\                 Audio files; subfolders are supported
  Playlists\             User-editable, versioned playlist JSON
    artwork\             Copies of images selected in the app
  logs\
    HUM.log              Operational events and errors
    HUM.log.1            Previous log, rotated at approximately 2 MB
```

MP3, FLAC, WAV, Ogg, Opus, M4A, AAC and WebM files are indexed. Playback depends
on the codec/container support of the bundled Electron runtime; unsupported or
damaged files produce a visible playback error. Test your actual collection,
especially AAC/M4A variations.

## Features

- Search local songs by title, artist, album or filename.
- Click a song row to play it immediately without changing the upcoming queue.
- Right-click a song for **Add to queue**, **Edit song** or **Delete song**.
  Keyboard users can focus a row and press Shift+F10 or the context-menu key.
- Play/pause, seek, volume and skip.
- Persistent queue with optional looping, removal and reordering.
- Create, edit and delete playlists; choose artwork and queue an entire playlist.
- Movable, always-on-top widget with expandable queue controls.
- Smooth native expand/collapse, respecting the system's reduced-motion setting.
- An **Up next** flash during the last 12 seconds of playback.
- Quick-search popup on the display containing your pointer: type, use arrow keys,
  press Enter to queue, Shift+Enter to play immediately, or Escape to dismiss.
  Open it with the keybind, widget search icon or **+** beside **Loop queue** in the expanded widget.
- Native Windows window controls in the app header, without a second title bar.
- Rescan progress dialog; Rescan and Import music live below the sidebar tabs.
- Rebindable global shortcuts, system-tray controls and Stream Deck compatibility.
- Restore the previous queue and playback position **paused** after restart.

Closing the library window or hiding the widget does not stop playback.
Use **Quit** in the system tray to exit.

### Default shortcuts

| Action             | Windows binding |
| ------------------ | --------------- |
| Play / pause       | Ctrl+Alt+Space  |
| Skip               | Ctrl+Alt+Right  |
| Show / hide widget | Ctrl+Alt+W      |
| Quick search       | Ctrl+Alt+K      |

Remove-current, remove-next and clear-queue actions are available in Settings but
unbound by default. Click a shortcut field to record a combination, then save.
Conflicting/unavailable bindings are reported and the previous bindings restored.
To disable an action's shortcut, clear its field and save.

For Stream Deck, create a **System > Hotkey** action using a registered binding.
No custom plugin is needed. Exclusive-fullscreen games, anti-cheat software and
elevated applications can interfere with shortcuts and overlays. Borderless
windowed mode is the intended gaming setup. Quick search deliberately takes
keyboard focus; passive widget updates do not.
Press the quick-search shortcut again while the popup is focused to hide it.

### Queue rules

- Toggle **Loop queue** beside **Up next** in the main view or expanded widget
  to cycle the current and upcoming songs continuously. Completed and skipped
  entries move to the tail; removing an entry discards it. Loop mode is saved
  separately for each library and restored with playback paused.
- Use **Add to queue** on a playlist card to append its entire contents in
  playlist order, without replacing the queue or interrupting playback.
- Appending does not interrupt playback or start it automatically.
- A song row's **Add to queue** action appends at the end. Clicking the row
  replaces the current song, preserving upcoming entries and loop mode.
- Quick-search additions go to the very end, after all existing queued songs.
  Enter or clicking a result appends; Shift+Enter still plays now.
- Clear queue removes upcoming entries and turns looping off, leaving the current
  song playing. The trash buttons in the main view and expanded widget require
  confirmation; Cancel/Escape leave the queue and loop mode untouched. An
  explicitly configured clear-queue global shortcut retains its direct-action
  behavior.
- Remove current skips forward. With no remaining entries, playback stops.
- **Removing a queue entry or playlist never deletes a music file.**

Reroll and random suggestion generation have been removed. Old settings can
still be loaded: the retired reroll shortcut is ignored, while other bindings
are preserved. Already queued songs from older versions remain playable in
their saved order, including entries previously marked as suggestions.

The widget toggle is beside **Up next** and the clear button in the main view.
The integrated title bar keeps Windows' native minimize/maximize/close controls
and Snap Layout support; the blank header area is draggable. Closing the main
window still hides it to the tray rather than stopping playback.

### Song actions

Song rows have no inline action buttons or row numbers. Click a row (or press
Enter/Space while focused) to play it. Right-click or press Shift+F10 to open
its menu; use the arrow keys to navigate and Escape to dismiss.

**Edit song** changes the displayed title and artist without modifying audio
tags. **Delete song** asks for confirmation, then removes the song from hum and
all its queue occurrences. This persists across rescans and restarts, separately
for each library. Audio files and playlist JSON are kept untouched; playlists
referencing the removed song will report it as unavailable. Deleting the current
song advances to the next remaining entry, preserving playing/paused intent.

## Development

```powershell
npm.cmd run typecheck
npm.cmd test
npm.cmd run test:desktop
npm.cmd run format:check
npm.cmd run package
```

`test:desktop` runs Cypress UI checks in **headless Microsoft Edge**, with results
in the terminal and no hum windows appearing on your desktop. It mounts the real
React UI with a stubbed preload API and synthetic state; it never accesses your
music library. Edge must be installed. No app or development server needs to be
started separately. `test:desktop:open` is the optional graphical Cypress runner.

`test:desktop:native` retains the real Electron/Playwright integration suite.
Run it explicitly when checking actual playback, IPC, custom media protocols,
global shortcuts or native window behavior. It builds and opens Electron windows
using isolated temporary libraries and silent WAV fixtures, so it still needs an
interactive Windows desktop. Tests close their instances and remove their fixtures.
The ordinary terminal/CI checks do not run this suite.

`package` produces an unsigned Windows NSIS installer in `release`. Windows may
show SmartScreen warnings for unsigned builds; signing is a release concern, not
bypassed by the app. Electron requires its first-run binary download to complete.

Preferences and per-library queue snapshots live under Electron's user-data
directory, normally `%APPDATA%\local-music-player` in development and packaged
builds. Startup errors display the actual location.
`HUM_DATA_DIR` can override it for isolated development/testing. The legacy
`CADENCE_DATA_DIR` alias remains supported; a non-empty `HUM_DATA_DIR` takes
precedence when both are set.
Library changes retain separate queue snapshots. Logs go to the selected library;
bootstrap logging goes to the user-data directory before a library is available.

Song title/artist edits are stored atomically under `track-metadata` in the same
user-data directory, using the existing per-library key scheme. They survive
rescans and restarts, are separate for each selected library, and never rename
audio files or rewrite embedded tags. Track IDs and playlist/queue references
stay unchanged. A blank artist displays as `Unknown artist`.

See [architecture](docs/architecture.md), [playlist format](docs/playlists.md) and
[contributing](CONTRIBUTING.md) for extension points, data contracts and workflow.

### Theme and branding

The warm, dark-only palette lives in
[`theme.css`](src/renderer/src/theme.css); shared controls use those semantic
tokens in [`styles.css`](src/renderer/src/styles.css). Per the updated brand
direction, selected tabs, search results and toggles use solid honey fills with
dark text, without edge accents. Controls and count badges use 7px corners;
keyboard focus outlines remain visible. For branding,
[`Brand.tsx`](src/renderer/src/Brand.tsx) imports the rounded bee icon
(`bee`) from `@lucide/lab` and renders it with the existing `lucide-react`
package for the library, widget and quick search. This intentionally replaces
the original five-bar waveform direction. The main view uses a lighter 1.4
stroke; small widget/search icons retain the readable 2 stroke. The wordmark
reads `hum`, without a trailing period. The icon is decorative; existing
accessible control names are unchanged. Native window and installer icons use SVG/PNG/ICO exports
in [`resources`](resources). Regenerate them from the package icon and theme
tokens with:

```powershell
npm.cmd run icons
```

Icon export uses the existing Playwright tooling and headless Microsoft Edge
on Windows; no extra rasterizer dependency is required.
The [Lucide license](resources/lucide-license.txt) is retained with exported
assets and included in packaged builds.

The system tray uses a dedicated transparent 32px `hum-tray.png`, generated from
the same bee, rather than a scaled-down app-icon tile. Restart the app after
regenerating native icons; renderer hot reload does not recreate the tray.

Contrast tests cover normal text (4.5:1) and meaningful controls/focus (3:1).
Current tracks have a play-shaped marker and accessible current-item state;
errors have an icon as well as color. Color/opacity transitions respect reduced
motion. Artwork is never recolored or filtered.

Technical names use the lowercase `hum:` media protocol, `HUM_DATA_DIR`,
`HUM_EXECUTABLE` and `HUM.log`. The old `cadence:` protocol and `CADENCE_*`
environment variables remain compatibility aliases. Old log files are left
untouched; new events and rotation use `HUM.log` / `HUM.log.1`.

The package name `local-music-player`, app ID `app.localmusic.player` and existing
user-data directory remain unchanged. No library, playlist, preference, shortcut
or queue migration is needed. Windows distributions use `HUM.exe` and
`HUM Setup <version>.exe`.

## Current boundaries

- Local files only; no downloading, DRM, Spotify integration or cloud sync.
- Rescan is explicit, not a filesystem watcher. Renaming a file changes its ID and
  requires updating playlists that reference its old relative path. Editing its
  displayed title in hum does not rename the file or change its ID.
- Track artwork currently uses a title initial; playlist artwork supports PNG,
  JPEG and WebP.
- Library metadata is indexed in memory and rebuilt on scan; large scans may take
  time. Search results are paged in the library and capped at 50 in quick search.
- There is no auto-updater or installer signing yet.
