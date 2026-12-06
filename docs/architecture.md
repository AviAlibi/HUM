# Architecture

## Principles

1. One authoritative owner for queue and playback intent: the main process.
2. User files are portable; application preferences are separate.
3. Every input surface dispatches the same typed commands.
4. Persistence is validated, versioned and atomically replaced.
5. Errors are visible and logged; invalid user data is not silently overwritten.
6. Prefer small feature modules over speculative repositories, DI frameworks or
   service layers.

## Process model

```text
Library / settings React window
Expandable widget React window
Quick-search React popup
          |
          | narrowly scoped contextBridge preload API
          v
Electron main process
  Controller -> PlaybackQueue
             -> Library -> Music + ID-based Images
             -> ShortcutManager
             -> AppDatabase -> hum.sqlite (catalog, playlists, settings, queue, history)
             -> Logger
          |
          | audio instructions / generation-tagged audio events
          v
Persistent hidden audio renderer -> HTMLAudioElement
          |
          | hum://media/track/<id>
          v
Main-process ID resolution -> bounded, seekable local file response
```

Media URLs use the lowercase `hum:` scheme. Main also registers `cadence:` as a
compatibility alias with identical privileges, CSP coverage and validated media
handling. Renderer roles use `--hum-role`; preload also accepts the legacy
`--cadence-role` argument. Existing profile/storage identities remain unchanged.

The hidden audio window is not tied to visible UI lifetimes. Main/window close
handlers hide visible windows; quitting flushes storage before destroying the
audio engine. Session saving failure leaves the app open and reports the error.

Widget expansion/collapse animates the native window bounds, not only its HTML.
Windows resizing is temporarily unlocked so a fixed-size widget can shrink after
expansion, then its original resizability is restored. The transition is awaited
by the command handler, and repeated toggle clicks are disabled until it finishes.
System reduced-motion preferences skip the animation.
On Windows, showing the widget reapplies Electron's `screen-saver` topmost level
so it stays above other topmost application windows.

Windows uses a 51px native controls overlay above the renderer's 52px header
divider. macOS uses traffic lights in the same header with left-side clearance;
the trusted preload's read-only `platform` value selects this renderer layout.
macOS also has an application/File/Edit/Window menu, a template menu-bar icon with
Retina artwork, and a Dock activation handler that restores the library window.
Both platforms hide on close and save through the same before-quit handler.

Release packaging uses Windows x64 NSIS and native-host macOS arm64/x64 DMGs.
The 1024px Mac artwork is converted to ICNS by electron-builder. Default Mac
packages are ad-hoc signed for testing; Developer ID signing and notarization
must be supplied for public distribution. There are no Linux release targets.

## Source map

The full directory map, ownership rules and dependency boundaries are in
[ARCHITECTURE.md](../ARCHITECTURE.md). Key entry points:

| Module                                         | Responsibility                                                         |
| ---------------------------------------------- | ---------------------------------------------------------------------- |
| `src/shared/contracts/`                        | Zod schemas, IPC types, commands, shortcuts and search                 |
| `src/main/index.ts`                            | Electron bootstrap and quit/shutdown lifecycle                         |
| `src/main/ipc/`                                | IPC handlers and sender authorization                                  |
| `src/main/app/controller.ts`                   | Serialized commands, playback intent and persistence coordination      |
| `src/main/app/commands/`                       | Command handlers grouped by domain                                     |
| `src/main/features/playback/playback-queue.ts` | Queue transitions and entry identities                                 |
| `src/main/features/library/`                   | Directory layout, metadata scanning, imports and playlists             |
| `src/main/infrastructure/database/`            | Versioned SQLite schema, repositories, migrations and history          |
| `src/main/features/artwork/`                   | Typed Deezer search, conservative matching and bounded image downloads |
| `src/main/protocol/media-response.ts`          | Bounded streaming with HTTP byte-range semantics                       |
| `src/preload/index.ts`                         | Role-specific renderer capabilities                                    |
| `src/renderer/src/audio.ts`                    | Audio element lifecycle and event translation                          |
| `src/renderer/src/app/PlayerProvider.tsx`      | Shared React state subscription and command execution                  |
| `src/renderer/src/features/`                   | Library, playback, playlists, online songs and settings UI             |
| `src/renderer/src/windows/`                    | Library, widget and quick-search windows                               |
| `src/renderer/src/styles/theme.css`            | Shared design tokens                                                   |

## Data decisions

`hum.sqlite` in the stable Electron user-data directory is authoritative.
Electron's built-in `node:sqlite` supplies SQLite without another native package.
Schema versioning uses `PRAGMA user_version`; unknown versions fail rather than
resetting data. Foreign keys, WAL, a busy timeout and explicit transactions protect
catalog scans, relational edits and playlist ordering. One main-process connection
is shared by the controller and libraries, then closed after clean persistence.

Tables: `libraries`, `songs`, `artists`, `song_artists`, `albums`, `images`,
`playlists`, `playlist_songs`, `song_exclusions`, `documents`, `app_sessions`,
`playback_logs`. Settings and queue snapshots remain validated versioned aggregate
documents inside SQLite. Legacy metadata documents retain overrides for files
that are temporarily absent; materialized song overrides take precedence.

- A track ID is SHA-256 of its Music-relative, slash-normalized path.
- A queue entry has its own UUID. Duplicate occurrences of a song stay independent.
- Song primary keys include the library ID, so the same relative path in different
  libraries cannot collide. Missing/excluded songs are retained for history.
- Artist/album IDs are stable hashes of library and normalized identity.
- Each playlist retains its stable UUID during migration.
- Playlist entries store position, optional song foreign key and relative path;
  duplicates and unavailable entries survive. Scans link newly available songs.
- Images use immutable UUID filenames beneath `Images/<entity>/<entity-id>/`;
  artist/album directory names therefore use their relational IDs. Paths and
  realpaths remain bounded to the library, including redirected image folders.
- Queue snapshots are keyed by a hash of the chosen library root.
- Display title/artist/album overrides and exclusions are saved in SQLite before
  publishing updated tracks. Editing display
  metadata never rewrites audio tags, paths or track IDs, or reloads playback.
- Legacy `removedTrackIds` migrate to persistent exclusions. Song deletion saves
  this exclusion before updating the index
  and queue; rescans skip those IDs. It never deletes audio or rewrites playlist
  JSON. Removing the current song advances without recycling it and preserves
  playback intent; removing other songs does not reload playback.
- Settings, playlist, metadata and queue schemas have explicit versions. Future changes
  must add migrations rather than silently dropping fields or resetting data.

Legacy JSON is read once and left untouched. Playlists are imported transactionally,
then valid legacy artwork is copied into ID-based image storage. Invalid files
raise notices and are preserved; SQLite is not dual-written back to JSON.
Song/album embedded covers are extracted only when that owner has no artwork.
Song artwork falls back to existing album covers, not artist photos, in renderer DTOs.
Artwork is stored only in the image cache and SQLite; audio files and their
embedded tags are never rewritten.

Application sessions span library changes and tray-hidden time. A 30-second
heartbeat updates `last_seen_at`; clean shutdown records `ended_at`. Startup
closes previously unfinished sessions/plays as interrupted, using the latest
persisted timestamp rather than falsely extending them through downtime.
Actual `playing` starts a playback log with library/song/session/playlist foreign
keys and the queue occurrence ID. Repeated playing events, pause/resume and
same-occurrence renderer reloads reuse that log. Monotonic elapsed playing time
excludes pauses, buffering and seek distance; progress checkpoints persist about
every 15 seconds. Completion, skips, library changes, errors and shutdown finalize
logs. Playlist deletion nulls the live reference while retaining its historical
name; song exclusion never destroys its logs.

Schema version 2 adds nullable image provider/source fields without altering
existing artwork IDs or references. The automatic-artwork preference defaults
to false when reading older settings. Deezer lookup is an opt-in main-process
service; renderers never call the remote API or accept remote image URLs directly.
API/HTTP/schema errors surface through controller notices. Matching requires
known artists and checks titles, albums and durations; lookup does not rewrite
song metadata or audio. Unknown/unmatched tracks remain unchanged.

Artwork controls are limited to songs and playlists. Online lookups download
only covers and attach them to songs; artist photos are neither downloaded nor
used as song-cover fallbacks. Existing album covers and relational artist/album
metadata remain intact.

Metadata autocomplete uses Deezer's song, artist and album search endpoints.
Compact lists contain up to ten field-specific, deduplicated matches in provider
relevance order. Results matching the active field's text are preferred;
approximate API matches are used only when no direct field matches exist.
These are followed by unique local
matches. Local results appear immediately
while the 500 ms debounce runs on typing or focus. Refocusing an unchanged field
starts a fresh lookup, including after clearing the other tags.
Tab completes the highlighted result and advances
focus; arrows navigate and Enter/click also select. Artist/album selection changes
only that field, while a recording selection fills all three tags.
The list is a vertical column directly below its input, with viewport-bounded
scrolling rather than moving above the field or laying options side by side.
Only the trusted library renderer can request suggestions over IPC;
superseded main-process requests are aborted and return an explicit cancelled
result. Query responses never mutate the catalog. Selection fills the edit form,
and Save remains required. Popups stay in the native dialog's top layer without
changing layout; stale results are ignored and provider errors use toasts.
Artwork lookup has no informational progress or success notices. The song editor
shows a loading indicator in its artwork preview, then the cached cover.
Unmatched searches and provider failures produce error toasts.

Main-library and Quick Add search share a local-first online-song hook. Local
results render synchronously; a 500 ms pause triggers a bounded, throttled Deezer
catalog request. General song/artist/album queries retain provider-ranked
recordings rather than the title-only filtering used for metadata autocomplete.
Up to 25 provider recordings are fetched; title/artist normalization suppresses
alternate album releases and recordings already in the local catalog before
the renderer caps the remaining external rows at ten.

`app:online-song-search` accepts validated text only from the library and Quick
Add windows. Each sender has its own abort controller, so one window cannot
cancel the other's query. Superseded requests return explicit cancellation;
failures reject and become renderer toasts with a retry action. Quick Add closing
and application shutdown abort outstanding requests. Stale renderer responses
are ignored, and search never changes local songs or the queue.

Both views accept `onSelectOnlineSong: (song: OnlineSong) => Promise<void>` and
`onlineActionLabel`, keeping discovery independent of acquisition. The callback
receives provider ID, title, artist, album, duration and a catalog page URL (not
audio). Resolution means handling completed; rejection shows an error and keeps
Quick Add open. Without a callback, the renderer sends `downloadSong` with the
song's title, artist and album, which the main process queues. External IDs
never become local IDs.
An authorised retriever must implement its own main-process IPC, acquisition,
import and any requested queue mutation; no audio downloader is implemented.

Network work runs outside the controller's serialized command chain. Only bounded
local image writes are enqueued back into it, with checks that the library and
song identities are still current. Automatic and batch lookups preserve custom
covers; explicit per-song lookup may replace one. The captured cover ID must still
match before applying a result, so newer manual selections win download races.
An abort controller cancels jobs on user cancellation, library changes, rescans
and shutdown; stale results cannot attach to another library. Requests are
throttled and have a 10-second timeout, a 1 MB search-response limit and a 10 MB
image limit. Image downloads are HTTPS-only, restricted to Deezer's image CDN,
and do not follow redirects. Source-page commands validate provider URLs before
opening the browser. Negative lookup cache documents expire after 24 hours and
are invalidated by tag changes; explicit retries bypass the cache.

Quick-search append commands explicitly request end placement after all existing
entries. Reroll commands, bindings and random generation have been removed.
Settings reads discard only the obsolete `rerollNext` binding. The persisted
`suggestion` entry source and old append-placement behavior remain readable for
compatibility with previously saved queues; no new suggestions are generated.

Queue looping rotates the current entry to the tail on completion or skip.
Removing the current entry bypasses rotation; clearing upcoming entries also
disables looping. The per-library session stores the loop flag, defaulting to
false for older snapshots. Playlist additions are validated as a whole before
appending every track to the tail in playlist order, preserving duplicates.

The main window uses Electron's hidden title bar and native title-bar overlay,
not custom IPC implementations of minimize/maximize/close. This retains native
Windows accessibility and Snap Layout behavior. The renderer reserves the
overlay height and draws a single draggable branded header. The native overlay
ends above the header's bottom divider so it cannot cover that border. The widget
and quick-search window retain their existing frameless behavior.

UI queue-clear buttons show a confirmation modal before dispatching `clearQueue`;
the optional global clear shortcut stays direct. Rescan shows a non-dismissible
progress modal while its existing serialized command is pending; errors remain
visible through the ordinary notification path after it closes.

Each PlayerProvider mounts one fixed toast stack shared across its views.
Controller notices and renderer/IPC failures use that stack rather than inline
messages, with matching command failures deduplicated. Information dismisses
after six seconds without hover/focus; errors require dismissal. Notice dismissal
uses the existing controller command, synchronizing windows. The stack portals
into an open native dialog so notifications remain visible and actionable above
its backdrop without changing form layout.

Malformed settings stop startup with an error showing the storage path.
Malformed playlists are skipped with visible notices and left untouched.
Malformed display metadata blocks loading/rescanning that library with a visible
error, preserving the original file and any previously loaded library state.
Missing playlist tracks block queueing the whole playlist; editing can remove or
replace those references. Missing session tracks are removed with a notice.
Logs may include local paths and filenames; inspect them before sharing.

## Command and event ordering

The controller serializes commands and audio events through one promise chain.
A failed command is reported without poisoning later commands.

Every load/stop increments `playbackId`. Audio events from older generations are
ignored. Audio listeners are detached before an old element is paused/replaced.
Together, these prevent late `ended`, `pause` or error events from advancing or
changing a newer track. Playback intent is separate from acknowledged engine
status, so rapid play/pause commands remain meaningful during loading.

Progress is delivered in a small IPC patch rather than retransmitting the entire
library twice per second. Queue/settings changes publish a complete snapshot.
Track search results are memoized; library rendering is paged.

The audio element reports progress approximately every 500 ms. Session position
is checkpointed about every 15 seconds and saved during queue changes and clean
shutdown. A crash can lose the last checkpoint interval.

Seek and volume controls update locally before awaiting IPC; otherwise React
can restore a stale controlled value between native input/change events.
Media responses explicitly implement 206/416 byte-range semantics. Forwarding
Electron file-fetch responses verbatim is insufficient for reliable seeking.

## Security boundaries

- Renderers are sandboxed, context-isolated and have no Node integration.
- Only known UI windows can call state/command handlers; only the audio window
  can report audio events.
- Commands and audio events are validated at the main-process boundary.
- The preload exposes commands, not arbitrary IPC channels or filesystem access.
- Media URLs contain IDs, not user-supplied absolute paths.
- Resolved media paths are checked lexically and via real paths for containment.
- Scanning does not follow symbolic-link directories.
- External navigation, popups, webviews and permission requests are denied.
- Production CSP disallows remote scripts/media and inline scripts. Development
  permits Vite's inline refresh bootstrap and local websocket connection.

This is not a guarantee against concurrent external modification of a selected
library. Keep your library in a trusted, user-controlled directory.

## Adding a feature

1. Add the discriminated command/schema and types in shared contracts.
2. Implement the transition in the existing domain module.
3. Handle it in the matching `src/main/app/commands/*-commands.ts` map; return
   `persistQueue` when the queue must be saved.
4. Add a UI control that dispatches the command, not a second implementation.
5. If useful, add a shortcut action pointing to that same command.
6. Add focused Vitest tests for transitions and edge cases. Cypress component
   tests exercise the real renderer and styles through a stubbed preload
   contract in headless Edge on Windows / Chrome on macOS (`test:desktop`). They do not simulate domain
   transitions or claim native coverage. Real audio, IPC, protocols and window/
   shortcut behavior remain in the opt-in Playwright suite
   (`test:desktop:native`). CI also verifies installer builds and focused
   packaged-app checks on hosted Windows and Mac desktops, without opening local
   hum instances.

No background server, network service or plugin framework is required. Potential
future work includes scan workers, folder watching, history visualization,
and richer recommendation strategies. Measure before introducing these layers.

## Dependency maintenance

Commit `package-lock.json`; use `npm ci` in CI. The `tar` and modern `minimatch`
overrides select patched build-tool transitive dependencies. They are exercised
by the Windows and macOS packaging checks; revisit/remove them when electron-builder's
dependency ranges include patched releases. Never apply forced audit downgrades
without verifying packaging and the affected dependency APIs.
