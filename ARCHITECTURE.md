# hum architecture

This is the map of the codebase: where each piece of functionality lives, who
owns it and which way dependencies point. Design decisions (data model,
ordering guarantees, security rationale) are explained in
[docs/architecture.md](docs/architecture.md). Playlist file rules are in
[docs/playlists.md](docs/playlists.md).

## Processes

hum is an Electron app with three code areas. Each one is built separately by
`electron-vite`.

| Area           | Path           | Runs in                   | Owns                                                       |
| -------------- | -------------- | ------------------------- | ---------------------------------------------------------- |
| Main           | `src/main`     | Node.js main process      | All state, files, database, network, windows and OS access |
| Preload bridge | `src/preload`  | Isolated preload context  | The `window.desktop` API, which differs per window role    |
| Renderer       | `src/renderer` | Sandboxed browser windows | Presentation and user interaction only                     |
| Shared         | `src/shared`   | Imported by all three     | Zod contracts, IPC types and pure helpers                  |

The renderer never touches Node.js, the filesystem or the database. It sends
typed commands through the preload bridge. The main process validates them,
changes state and publishes a new `AppState` snapshot.

## Import aliases

Aliases are defined in [aliases.config.ts](aliases.config.ts) and mirrored in
`tsconfig.json` `paths`.

| Alias         | Target               | Available to              |
| ------------- | -------------------- | ------------------------- |
| `@main/*`     | `src/main/*`         | main, Vitest              |
| `@renderer/*` | `src/renderer/src/*` | renderer, Cypress, Vitest |
| `@shared/*`   | `src/shared/*`       | every area                |

- Use relative imports inside one feature or folder.
- Use aliases when crossing into another top-level area.

## Shared (`src/shared`)

```
shared/
├── contracts/   Zod schemas and types for IPC and storage, one file per domain
│   ├── commands.ts        every renderer → main command (discriminated union)
│   ├── settings.ts        settings, shortcuts and their defaults
│   ├── library.ts         tracks, playlists, artists, albums, images, mediaUrl
│   ├── playback.ts        queue entries, session, audio instructions and events
│   ├── online-catalog.ts  catalog search and metadata suggestions
│   ├── desktop-api.ts     AppState, notices and the preload DesktopApi/AudioApi
│   └── index.ts           public barrel; import from '@shared/contracts'
└── utils/       error-message.ts, normalize-text.ts
```

Contracts are the single source of truth for anything that crosses a process
boundary or is persisted. Add the schema here first.

## Main process (`src/main`)

```
main/
├── index.ts         Bootstrap and app lifecycle: start-up order, single instance, quit/shutdown
├── app/             Application core: composes features into workflows
│   ├── controller.ts            Public facade: dispatch, publish, initialize, shutdown
│   ├── controller-context.ts    The interface collaborators use to reach shared state
│   ├── commands/                One handler map per domain (library, queue, playlist, app)
│   ├── playback-session.ts      Audio-engine instructions and playback intent
│   ├── library-session.ts       Opening and rescanning a library root
│   ├── artwork-jobs.ts          Background artwork lookups
│   ├── song-download-queue.ts   Parallel download queue beside the serial queue
│   ├── download-and-queue-song.ts  Download → import → artwork → enqueue workflow
│   ├── notice-center.ts         Toast notices (add, update, dismiss)
│   ├── serial-queue.ts          One-at-a-time runner for state-changing commands
│   └── desktop-ports.ts         The OS/window operations the controller needs
├── features/        Domain logic with no Electron window knowledge
│   ├── library/     Directory layout, scanning, tag reading, imports, images, legacy playlists
│   ├── playback/    PlaybackQueue transitions and play-history accumulation
│   ├── artwork/     Deezer client, URL validation, matching and retry policy
│   ├── downloads/   yt-dlp/ffmpeg binary resolution and song downloads
│   └── shortcuts/   Transactional global-shortcut registration
├── infrastructure/  External systems
│   ├── database/    AppDatabase facade over per-table *.repository.ts modules
│   ├── storage/     Validated JSON reads and atomic writes
│   └── logging/     Bounded local log rotation
├── desktop/         Electron shell state, ports factory, file dialogs, tray, app menu
├── windows/         Window creation, focus/resize helpers, widget placement
├── ipc/             IPC handlers by domain (app, online) plus sender guards
├── protocol/        hum:// media protocol and byte-range responses
└── security/        Permission denial and Content-Security-Policy
```

### Request flow

1. A renderer calls `window.desktop.execute(command)`.
2. [ipc/app-ipc.ts](src/main/ipc/app-ipc.ts) checks that the sender is a
   trusted UI window. It then validates the payload with `commandSchema`.
3. `Controller.dispatch` routes the command:
   - Window commands (show, hide, resize) run immediately.
   - `downloadSong` goes to `SongDownloadQueue`, so long downloads never block
     playback, playlists or closing the app.
   - Everything else runs through the serial queue, one at a time.
4. [app/commands](src/main/app/commands/index.ts) finds the domain handler,
   which calls feature and infrastructure modules.
5. The controller publishes a fresh snapshot to every UI window.

### Dependency rules (main)

- `features/*` and `infrastructure/*` never import from `app/`, `desktop/`,
  `windows/`, `ipc/` or Electron window APIs.
- `app/` composes features and infrastructure. It reaches the OS only through
  `DesktopPorts`, which keeps the controller testable without Electron.
- `desktop/`, `windows/`, `ipc/`, `protocol/` and `security/` form the Electron
  shell. They share mutable state through
  [desktop/desktop-runtime.ts](src/main/desktop/desktop-runtime.ts).
- `AppDatabase` stays the only database entry point. Repositories are its
  internal implementation.

## Renderer (`src/renderer/src`)

```
renderer/src/
├── main.tsx        UI entry; picks the window by ?view=
├── audio.ts        Hidden audio-engine window entry
├── app/            PlayerProvider (state subscription, command dispatch) and Toasts
├── windows/        Top-level views that compose features: Library, Widget, QuickSearch
├── features/       Each has an index.ts barrel as its public interface
│   ├── library/       Track list, row menu, editor, metadata autocomplete, SongArt, searchTracks
│   ├── playback/      PlaybackControls, QueuePanel, RangeControl
│   ├── playlists/     Playlist grid, details, editor and artwork
│   ├── online-songs/  Catalog search hook, result rows, download request
│   └── settings/      Settings page and shortcut accelerator capture
├── shared/
│   ├── components/  IconButton, Modal, SearchField, EmptyState, Brand, SavedIndicator
│   ├── hooks/       usePlayer (context consumer used by every feature)
│   └── utils/       format-time.ts
└── styles/         index.css imports theme.css, then one partial per UI area
```

### Dependency rules (renderer)

- `windows/` may import any feature, always through its barrel
  (`@renderer/features/<name>`).
- A feature may import another feature only through that feature's barrel. For
  example, playlists uses `searchTracks` from `@renderer/features/library`.
  There are no cycles.
- `shared/` never imports from `features/`, `windows/` or `app/`.
- Components only present data and dispatch commands. Business rules live in the
  main process.
- Styles are global. Keep the import order in `styles/index.css`: later partials
  intentionally override earlier ones, and `responsive.css` must come last.

## Where to put new code

| You are adding…                          | Put it in…                                                                                           |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| A new user action                        | Schema in `shared/contracts/commands.ts`, then a handler in `main/app/commands/<domain>-commands.ts` |
| Domain logic (pure or file/network work) | `main/features/<domain>/`                                                                            |
| A new table or query                     | A `*.repository.ts` in `infrastructure/database`, exposed through `AppDatabase`                      |
| A multi-step workflow across features    | `main/app/`                                                                                          |
| A new IPC channel                        | `main/ipc/<domain>-ipc.ts` with a sender guard, plus the preload API and `desktop-api.ts`            |
| A UI component used by one feature       | That feature's folder; export it from the barrel only if others need it                              |
| A generic UI control                     | `renderer/src/shared/components/`                                                                    |
| Styles for a UI area                     | The matching `styles/*.css` partial                                                                  |

## Tests

| Kind                        | Location                                      | How to run                    |
| --------------------------- | --------------------------------------------- | ----------------------------- |
| Unit and domain tests       | `*.test.ts` next to the module                | `npm test`                    |
| Renderer component tests    | `cypress/` (real components, stubbed preload) | `npm run test:desktop`        |
| Native Electron integration | `tests/desktop.spec.ts` (Playwright)          | `npm run test:desktop:native` |

`npm run typecheck` checks both the root project and the Cypress project.

## Larger files

A few files are over 250 lines because splitting them would separate logic that
belongs together.

- `features/library/library.ts` is the `Library` class. It holds the in-memory
  view of one library root, and its scan, import and playlist methods share
  that state and the same path-safety checks. The pure helpers have already been
  moved out.
- `app/controller.ts` is the public facade. Most of its length is the API
  surface and the shutdown sequence, which must stay ordered.
- `features/playlists/PlaylistEditor.tsx` and `windows/Library.tsx` are single
  forms or views whose local state is shared across their JSX.
