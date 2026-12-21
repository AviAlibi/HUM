# hum

**Your music. Your space.**

A local-first Windows and macOS music player built with Electron, React and TypeScript.
Your music stays on your computer. No accounts, streaming service or backend
required.

## Run locally

Use Node.js 22.12+ (Node 24 LTS recommended) and npm.
On macOS, use `npm` instead of `npm.cmd` in the commands below.

```powershell
npm.cmd ci
npm.cmd run dev
```

For the persistent song downloader in development and packaged builds, install
Python 3.13 and its isolated build dependencies, then build the worker:

```powershell
py -3.13 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r pythonWorker\requirements.txt
.\.venv\Scripts\python.exe pythonWorker\build.py
```

On macOS, use `python3.13 -m venv .venv`, followed by
`.venv/bin/python -m pip install -r pythonWorker/requirements.txt` and
`.venv/bin/python pythonWorker/build.py`. Packaging commands also build the
worker and require that environment's Python on `PATH`. Before running packaging
commands, activate it in the same terminal:

```powershell
.\.venv\Scripts\Activate.ps1
```

In Command Prompt, use `.venv\Scripts\activate.bat`; on macOS, use
`source .venv/bin/activate`. The Windows release command automatically uses
`.venv\Scripts\python.exe` if present; otherwise it uses Python on `PATH`.
Install the requirements in whichever environment is used. The installed app
contains the worker, Python runtime, yt-dlp and Deno; listeners do not need
to install them separately.

On first launch, use the suggested `Hum Library` folder in your system Music
folder or choose another writable **parent directory**. Library folders are
created only after you make a selection, and existing library selections are
preserved. Import audio files or put them in its `Music` folder and click
**Rescan**. Importing copies files; it never moves or overwrites the originals.
Avoid protected locations such as the application installation folder.

```text
Your chosen directory\
  Music\                 Audio files; subfolders are supported
  Playlists\             Existing JSON playlists (one-time migration input)
  Images\                Artwork, grouped by entity type and artist/album/song/playlist ID
  logs\
    HUM.log              Operational events and errors
    HUM.log.1            Previous log, rotated at approximately 2 MB
```

MP3, FLAC, WAV, Ogg, Opus, M4A, AAC and WebM files are indexed. Playback depends
on the codec/container support of the bundled Electron runtime; unsupported or
damaged files produce a visible playback error. Test your actual collection,
especially AAC/M4A variations.

## Features

- Search local songs by title, artist, album or filename, followed by matching
  online recordings from Deezer.
- Edit-song Title, Artist and Album fields suggest recordings from your library
  and Deezer after a short typing pause. Select a match (or use arrow keys and
  Enter) to fill all three fields; changes are applied only with Save changes.
- Fixed toast notifications never move page content or modal forms. Informational
  messages dismiss after six seconds (paused while hovered or focused); errors
  stay until dismissed. Toasts also work in quick search and the collapsed widget.
- Click a song row to play it immediately without changing the upcoming queue.
- Right-click a song for **Add to queue**, **Edit song** or **Delete song**.
  Keyboard users can focus a row and press Shift+F10 or the context-menu key.
- Play/pause, seek, volume and skip.
- Persistent queue with optional looping, removal and reordering.
- Create, edit and delete playlists; choose artwork and play or queue an entire playlist
  from its card. A song's **Add to playlist** menu can also create a playlist with that song.
  Open a playlist card for its artwork, name and description, then Edit or Delete.
  Its song list is playable without entering the editor. Click a song to start
  there, or use Play/Pause, Shuffle and Loop. Starting playlist playback replaces
  Up next; the card's Add to queue action still appends without interrupting it.
  Without Loop, playback stops at the end. Loop restarts the full playlist
  (including songs before the one you clicked); Shuffle randomizes remaining songs
  and each new loop without interrupting the current song. Missing songs are
  shown as unavailable and skipped with a notice. Playlist playback and its
  loop/shuffle settings restore paused after restart.
  Edit in the playlist view, then choose **Add songs** to browse the library or
  search locally and online. Online songs download into the saved playlist
  immediately without changing Up next, even if other edits are cancelled. Save a
  new playlist before downloading online songs. Reorder by dragging a song row
  or focusing it and using Up/Down. Song actions can also add a song to Up next
  or remove it from the playlist. Other edits are saved with Save playlist.
- Movable, always-on-top widget with expandable queue controls.
- Smooth native expand/collapse, respecting the system's reduced-motion setting.
- An **Up next** flash during the last 12 seconds of playback.
- Quick-search popup on the display containing your pointer: type, use arrow keys,
  press Enter to queue, Shift+Enter to play immediately, or Escape to dismiss.
  Open it with the keybind, widget search icon or **+** beside **Loop queue** in the expanded widget.
- Native Windows window controls or macOS traffic lights in the app header,
  without a second title bar.
- Rescan progress dialog; Rescan and Import music live below the sidebar tabs.
- Rebindable global shortcuts, system-tray controls and Stream Deck compatibility.
- Restore the previous queue and playback position **paused** after restart.

Closing the library window only hides it; playback, downloads, the widget and
the tray keep running. Reopen it from the tray, widget or the app icon. Use
**Quit** in the system tray/menu bar or **Quit hum** in the macOS app menu to
fully quit hum, which cancels active downloads.

### Default shortcuts

| Action             | Windows binding | macOS binding    |
| ------------------ | --------------- | ---------------- |
| Play / pause       | Ctrl+Alt+Space  | Cmd+Option+Space |
| Skip               | Ctrl+Alt+Right  | Cmd+Option+Right |
| Show / hide widget | Ctrl+Alt+W      | Cmd+Option+W     |
| Quick search       | Ctrl+Alt+K      | Cmd+Option+K     |

Remove-current, remove-next and clear-queue actions are available in Settings but
unbound by default. Click a shortcut field to record a combination, then save.
Conflicting/unavailable bindings are reported and the previous bindings restored.
To disable an action's shortcut, clear its field and save.
macOS may reserve Cmd+Option+Space for Finder search; rebind Play / pause in
Settings if that combination is unavailable.

For Stream Deck, create a **System > Hotkey** action using a registered binding.
No custom plugin is needed. Exclusive-fullscreen games, anti-cheat software and
elevated applications can interfere with shortcuts and overlays. Borderless
windowed mode is the intended gaming setup. Quick search deliberately takes
keyboard focus; passive widget updates do not.
Press the quick-search shortcut again while the popup is focused to hide it.
Adding a song, pressing Escape, closing the popup, or toggling its shortcut
returns focus to the previous app/window, preserving that app's text caret and
selection. Switching apps yourself dismisses Quick Add without stealing focus
back. Windows and macOS native activation is used; games that prohibit focus
changes or run on a different desktop may still require manual refocusing.

### Local-first internet search

The main search bar and Quick Add show matching local songs immediately, then
search Deezer's song catalog after a 500 ms pause. Up to ten distinct external
recordings appear under **Online matches**, after local results; recordings
already in your library are omitted. Queries can contain song, artist or album
text. When no local songs match, only the online section appears directly below
search, without an empty-library message or local heading/count.
Search failures use toasts and offer **Retry online search** without
changing the query.

Local playback/queue shortcuts stay unchanged. In Quick Add, arrows can move
from local rows into external rows; Enter selects the highlighted result.
External songs are metadata-only catalog results, not local audio files.
In both search views, the default **Download & queue** action calls `handleSongSearch`
in `src/renderer/src/features/online-songs/handle-song-search.ts` with the complete `OnlineSong`. It sends the
title, artist and album through the validated `downloadSong` command.
The downloader in `src/main/features/downloads/song-downloader.ts`
uses a persistent worker in `pythonWorker` to select the first yt-dlp
result and extract MP3 audio into
the selected library's `Music` folder. A single persistent toast updates through
preparation, download percentage, MP3 conversion, metadata reading and artwork
lookup while processing. It becomes a completion or
error message when finished; successful messages dismiss after six seconds.
The worker starts in the background when the app opens. If it cannot start,
the existing yt-dlp downloader is used instead, with the failure recorded in
the application log. An active worker failure is reported rather than retried,
to avoid downloading the same file twice. The fallback downloader or FFmpeg
may download a missing binary into the app's user-data folder. Stage durations
are recorded in the application log without song titles; progress is not
logged to the console.

After downloading, a single-file import reads the saved file's tags, duration and
embedded artwork. Newly added songs use the selected catalog title, artist and
album, without changing existing songs' metadata. Missing artwork is looked up
using the existing Deezer matching and image-storage pipeline, regardless of the
automatic-artwork setting. A missing cover or lookup failure is reported in the
same toast; the downloaded song remains in the library.

As soon as the saved audio is indexed, its real local track ID is added to the
queue and the queue is saved. If the queue is empty, the downloaded song starts
playing immediately; otherwise it is appended without interrupting playback.
Library clears its search and returns to **All music** at that point; artwork
lookup continues in the background.
Quick Add closes immediately after selecting an online song, while downloading
and queueing continue in the main process. Local Quick Add shortcuts are
unchanged. Downloads run one at a time outside the playback/playlist command
queue; showing/hiding windows and dismissing toasts bypass library work.
Quitting cancels active and queued downloads and artwork requests, stops the
Windows downloader process tree, and cleans up temporary download files before
saving the session and exiting. Temporary files stay outside `Music`, so rescans
cannot index partially downloaded audio. Completed files are retained.
Download progress toasts can be dismissed manually and do not reappear as
progress updates arrive; the download itself continues.
If the selected
music directory changes during a download, the file remains in the original
library and an error toast explains why it was not queued in the new library.
Binary availability checks run asynchronously with a timeout.
Library/queue updates are serialized to keep their state consistent; downloads
and artwork fetches do not hold that lock. Download completion imports just the
saved file rather than rescanning the collection.

FFmpeg comes from
`ffmpeg-static`; both it and `ytdlp-nodejs` are unpacked from Electron's ASAR
archive so their binaries can run in packaged builds. Download failures show
error toasts. Only download recordings you are authorised to retrieve;
the first search result is not a verified match
or an approved source. Neither action inserts a catalog ID into the queue.

Both search views accept `onSelectOnlineSong: OnlineSongHandler` and an optional
`onlineActionLabel`. This is the integration point for a separate, authorised
music-retrieval function:

```tsx
<Library onSelectOnlineSong={pullMusic} onlineActionLabel="Pull music" />
<QuickSearch onSelectOnlineSong={pullMusic} onlineActionLabel="Pull music" />
```

The async hook receives the complete `OnlineSong`: provider, provider ID,
title, artist, album, duration and catalog source URL. It resolves when handling
finishes and throws on failure. With a custom hook, Quick Add waits before
closing; failures show toasts and leave it open. Your retriever owns acquisition,
import and queueing;
catalog source URLs are not downloadable audio URLs. File/network acquisition
should run in the main process through a trusted IPC command.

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
and Snap Layout support; macOS keeps its native traffic lights to the left of the
branding. The blank header area is draggable. Closing the main window still
hides it rather than stopping playback.

### Song actions

Song rows have no inline action buttons or row numbers. Click a row (or press
Enter/Space while focused) to play it. Right-click or press Shift+F10 to open
its menu; use the arrow keys to navigate and Escape to dismiss.

**Edit song** changes the displayed title, artist and album without modifying audio
tags. **Delete song** asks for confirmation, then removes the song from hum and
all its queue occurrences. This persists across rescans and restarts, separately
for each library. Audio files and legacy playlist JSON are kept untouched; playlists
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

`test:desktop` runs Cypress UI checks in **headless Edge on Windows / Chrome on macOS**, with results
in the terminal and no hum windows appearing on your desktop. It mounts the real
React UI with a stubbed preload API and synthetic state; it never accesses your
music library. The platform's browser must be installed. No app or development server needs to be
started separately. `test:desktop:open` is the optional graphical Cypress runner.

`test:desktop:native` retains the real Electron/Playwright integration suite.
Run it explicitly when checking actual playback, IPC, custom media protocols,
global shortcuts or native window behavior. It builds and opens Electron windows
using isolated temporary libraries and silent WAV fixtures, so it still needs an
interactive desktop. Tests close their instances and remove their fixtures.
The ordinary terminal checks do not run this suite. CI additionally runs focused
packaged-app checks on hosted Windows and Mac desktops, not your own desktop.

### Installer builds

Supported targets are **Windows x64**, **macOS Apple Silicon (arm64)** and
**macOS Intel (x64)**. Linux is not supported. Recipients do not need Node.js or npm.

Run `npm run package` on Windows to build the x64 installer, or on macOS to build
for that Mac's architecture. Explicit commands are also available:

| Build host        | Command                            | Output under `release`          |
| ----------------- | ---------------------------------- | ------------------------------- |
| Windows           | `npm.cmd run package:win -- --x64` | `HUM Setup <version>.exe`       |
| Apple Silicon Mac | `npm run package:mac -- --arm64`   | `HUM-<version>-macOS-arm64.dmg` |
| Intel Mac         | `npm run package:mac -- --x64`     | `HUM-<version>-macOS-x64.dmg`   |

Build macOS installers on macOS. Electron's first binary download must complete.
Windows users run the EXE installer; Mac users open the matching DMG and drag
`HUM.app` into Applications.

Build release installers locally on the operating system they target. The signed
Windows release process below builds and verifies the Windows x64 installer
without GitHub Actions. It does not publish a GitHub Release or upload files.

The repository's GitHub Actions workflows are separate and remain configured:
validation runs on pushes and pull requests, and the signed release workflow runs
when a `v*` tag is pushed. Local commands do not start Actions, but pushing a
commit or tag can. Keep a local-only release commit and tag unpushed if Actions
must not run.

**Signing:** Ordinary Windows development packages are unsigned unless signing credentials are supplied,
so SmartScreen can warn. Default macOS builds use an ad-hoc signature for testing,
not a verified publisher identity or notarization. Downloaded Mac builds may be
blocked by Gatekeeper; use Developer ID signing **and** notarization for normal
distribution. Neither the app nor CI disables OS security checks.

For a public macOS build, supply `CSC_LINK` (Developer ID Application P12),
`CSC_KEY_PASSWORD`, `CSC_NAME` (the certificate's exact identity name), and either
`APPLE_API_KEY` / `APPLE_API_KEY_ID` / `APPLE_API_ISSUER` or
`APPLE_ID` / `APPLE_APP_SPECIFIC_PASSWORD` / `APPLE_TEAM_ID` through a secure
environment. On the Mac build host, override the development identity and require
signing/notarization:

```sh
npm run package:mac -- --config.mac.sign.identity="$CSC_NAME" --config.mac.notarize=true --config.forceCodeSigning=true
```

Keep certificates, keys and passwords out of source control. The ordinary CI
workflow intentionally does not receive signing secrets or produce notarized
public releases; that step requires your Apple Developer credentials.

### Local signed Windows release

`release:win` uses the existing Electron/electron-builder NSIS toolchain to build
and verify a Windows x64 installer on your Windows machine. It does not use
GitHub Actions, publish a release or upload artifacts. Development commands
(`dev`, `build`, `package:win`) still need no certificate.

#### One-time certificate setup

Install the Windows SDK **Signing Tools for Desktop Apps**. The scripts locate
the latest x64 `signtool.exe`; `SIGNTOOL_PATH` can select an explicit SDK tool.
Create one exportable self-signed code-signing certificate in Windows PowerShell:

```powershell
Import-Module (Join-Path $PSHOME 'Modules\Microsoft.PowerShell.Security\Microsoft.PowerShell.Security.psd1')
$cert = New-SelfSignedCertificate -Type CodeSigningCert -Subject 'CN=Hum Code Signing' `
  -CertStoreLocation Cert:\CurrentUser\My -KeyAlgorithm RSA -KeyLength 3072 `
  -HashAlgorithm SHA256 -KeyExportPolicy Exportable -NotAfter (Get-Date).AddYears(3)
$env:CODE_SIGNING_THUMBPRINT = $cert.Thumbprint
[Environment]::SetEnvironmentVariable('CODE_SIGNING_THUMBPRINT', $cert.Thumbprint, 'User')
$public = Join-Path $env:USERPROFILE 'Hum-CodeSigning.cer'
Export-Certificate -Cert $cert -FilePath $public | Out-Null
Import-Certificate -FilePath $public -CertStoreLocation Cert:\CurrentUser\Root | Out-Null
Import-Certificate -FilePath $public -CertStoreLocation Cert:\CurrentUser\TrustedPublisher | Out-Null
```

The setup saves the thumbprint for your Windows user. `npm.cmd run release:win`
reads that saved value automatically; you do not need to set
`CODE_SIGNING_THUMBPRINT` each time. The release script still requires that exact
certificate and will not select another signing identity automatically.

Windows may request approval when trusting the public certificate. Review its
thumbprint and approve it yourself only if intended. Local release scripts never
change certificate trust. Protect the private key and back it up securely.
Self-signing **does not establish public publisher trust or remove SmartScreen
warnings**. Do not silently install this certificate on recipients' computers;
any recipient trust decision needs an independently verified thumbprint.

#### Build a release

Set up the Python environment as described under **Run locally** before
running these commands. The Windows release command selects `.venv` automatically.

```powershell
npm.cmd ci
npm.cmd run format:check
npm.cmd run test:desktop
npm.cmd audit
npm.cmd run bump -- patch
# Review the version change in package.json and package-lock.json.
$version = (Get-Content package.json -Raw | ConvertFrom-Json).version
git add package.json package-lock.json
git commit -m "chore: release v$version"
git tag -a "v$version" -m "Hum v$version"
npm.cmd run release:win
# Or select another already-installed certificate and a fresh output directory:
.\scripts\Release-Windows.ps1 -CertificateThumbprint $env:CODE_SIGNING_THUMBPRINT -OutputDirectory C:\Builds\Hum-new
```

Use `npm.cmd run bump -- major` or `npm.cmd run bump -- minor` when appropriate.
The `bump` script updates both package manifests without creating a git tag.
Keep the release commit local and do not push it or its `v<version>` tag if
Actions must not run. Commit the intended product changes before this
version-bump commit. The release script runs the unit tests and production build
(including type checking), then signs and verifies the packaged application.

Output defaults to `release\windows-v<version>`: the signed installer, its
post-signing blockmap, a **public-only** certificate, `SHA256SUMS.txt`, and the
unpacked signed app. **A new release for the same version deletes and replaces
the default output folder**, including any files in it. Failed builds leave
their partial folder until the next attempt. Explicitly selected output
directories must not already exist.

Inspect the installer and `SHA256SUMS.txt` before distributing the release
files. The checksum manifest covers the installer, blockmap and public
certificate. The release is not uploaded or published automatically; keep the
files local or distribute them through a separately chosen channel.

The app has no auto-updater. The release configuration opts out of
electron-builder's update-manifest signing requirement; update manifests are not
published. Authenticode signing and verification remain mandatory.

The shared signing script selects `Cert:\CurrentUser\My` by thumbprint (not by
subject or automatic certificate selection). Electron-builder invokes it after resource edits, and an after-sign hook covers
every application EXE before archiving. Packaging invokes it again for the NSIS
uninstaller/final installer. Nothing re-signs the installer
after its blockmap is generated. SHA256 is used for file digests and RFC 3161
timestamps from `http://timestamp.digicert.com`. The `/sha1` option is only the
Windows certificate thumbprint selector, not the file digest.
Every signed file must have a valid trusted signature, timestamp and matching
signer; verification failures stop the release.

For standalone verification:

```powershell
.\scripts\Sign-Windows.ps1 -Action Verify -FilePath 'release\windows-v0.5.0\HUM Setup 0.5.0.exe'
```

The npm release/test commands enable repository scripts only inside their child
PowerShell process; they do not change persistent execution policy. Direct script
invocation must be permitted by your own or your organisation's PowerShell policy.

Keep the certificate's private key and any PFX backup outside the repository in
secure storage. The `.cer` included with the build is public-only; it does not
make a self-signed certificate publicly trusted or remove SmartScreen warnings.

`npm.cmd run test:signing` is an opt-in Windows integration test using a disposable
test identity; locally it requires your approval to temporarily trust that test
certificate, and cleans it up afterward. The test identity is unrelated to the
release certificate. Ordinary development tests remain unchanged.

The catalog, playlists, preferences and per-library queue snapshots live in
`hum.sqlite` under Electron's user-data
directory, normally `%APPDATA%\local-music-player` in development and packaged
builds, and `~/Library/Application Support/local-music-player` on macOS.
Startup errors display the actual location.
`HUM_DATA_DIR` can override it for isolated development/testing. The legacy
`CADENCE_DATA_DIR` alias remains supported; a non-empty `HUM_DATA_DIR` takes
precedence when both are set.
Library changes retain separate queue snapshots. Logs go to the selected library;
bootstrap logging goes to the user-data directory before a library is available.

### SQLite, artwork and playback history

SQLite is the source of truth, using Electron's built-in `node:sqlite` (no separate
database server). Songs reference artists and albums by ID; `song_artists`
supports multiple performers. Albums reference their artist. Images have their
own IDs, hashes and relative paths under `Images/<entity>/<entity-id>/`.
Songs, artists, albums, images, playlists and their ordered entries retain
creation/update timestamps. Existing song and playlist IDs remain unchanged.
A blank artist displays as `Unknown artist`.

Existing settings, queue snapshots, display overrides/exclusions and playlist
JSON are imported once. The original files are not deleted or updated, and later
edits to them are not authoritative. Invalid legacy data is reported, not silently
reset. Back up your profile and library before upgrading; quit hum before copying
`hum.sqlite`, or use a SQLite-aware backup tool while it is running. Keep the
library's `Music` and `Images` folders with that backup. Moving the selected root
creates a separate library scope; there is no automatic root-relocation migration.

**Edit song** can choose song artwork; playlists have their own artwork controls.
Song artwork falls back to existing album covers and appears in the player,
widget and song list. Artist photos are not used as song covers. Existing
embedded covers are extracted during scanning without modifying audio. Explicit
image choices are not overwritten on rescan.

Chosen or downloaded PNG, JPEG and WebP artwork is stored in the library's
Images folder and referenced by SQLite. Hum never writes artwork or tags into
audio files.

### Online artwork lookup

In **Settings → Online artwork**, enable **Automatically find missing artwork**
to enrich your library after loading, importing or rescanning. It is off by
default. **Find missing artwork now** runs an explicit batch, and **Edit song →
Find artwork online** searches one song. Lookups use Deezer's public catalog
without an API key, paid service or streaming account.
The per-song lookup button is hidden only when the current cover came from Deezer.
Local and embedded covers keep the button visible; **Choose song artwork** remains
available to replace any cover.

Artwork lookup sends saved song titles and artist names to Deezer. Edit-song
suggestions send the active field's text after typing or focusing it, including
album queries. Main-library and Quick Add searches also send your query text
after a pause, independently of the automatic-artwork preference.
Refocusing an unchanged field runs a fresh search after the pause.
They show up to ten unique matches, using dedicated artist and album searches
and ranked song results. Local matches appear immediately; online requests are
debounced for 500 ms and take priority once available. Use arrows to highlight a
result and Tab to complete it and move to the next field (or click/press Enter).
Title matches fill all three tags; artist and album matches complete only that
field without replacing your song title. Outdated responses are ignored.
Choosing a suggestion never saves automatically.
Audio,
local paths, playlists and playback history are never uploaded. This does not
download songs or enable streaming. Matching checks title, artist, known album and
duration locally against plain catalog search results; provider-specific advanced
search filters are not used. Unknown artists
and unmatched songs are left unchanged. Fix tags and retry if a match is missed.
Save edits before using per-song lookup.

Matched covers are downloaded into each song's existing ID-based image folder.
Artist photos are not downloaded. Automatic and batch lookups preserve existing
artwork. Explicit per-song lookup can replace a local or embedded cover with a
Deezer cover; failures leave it unchanged. A new manual selection made during the
lookup takes priority. Audio files/tags are not modified. Downloaded images retain
provider/source links in SQLite.
Lookup shows loading in the song editor's artwork preview and updates the image
without success/progress toasts. Unmatched lookups and provider failures show an
error toast.

Requests run in the background, at most one per second, with timeouts and size
limits. Playback and queue controls remain responsive. Cancel in Settings;
changing libraries or quitting also cancels requests. Unmatched automatic lookups
are cached for 24 hours unless tags change; explicit lookup bypasses that retry
cache. Network/provider failures produce visible notices and can be retried.
Deezer's public endpoints may change and its catalog/artwork remains subject to
provider terms and copyright. Review [Deezer's API terms](https://developers.deezer.com/api/terms)
before public distribution; no availability guarantee is implied.

### Application and playback history

`app_sessions` records each app run, including time spent hidden in the tray.
`playback_logs` references the run, library, song and originating playlist/queue
occurrence. A play begins on actual audio playback, not merely loading a song;
pause/resume and audio-renderer reloads do not create duplicate plays.
Listened seconds exclude pauses, buffering and seek jumps. Plays end with
completion, skip, error, library change or shutdown. Unclosed runs/plays become
`interrupted` on the next startup, using their last persisted checkpoint.
Session heartbeats run every 30 seconds; playback checkpoints run approximately
every 15 seconds while progress events arrive. A crash can lose that last interval.
Deleting a playlist clears its live history reference but retains the recorded
playlist name. Playback history is stored locally; no analytics are transmitted.

See [code layout](ARCHITECTURE.md), [architecture](docs/architecture.md), [playlist format](docs/playlists.md) and
[contributing](CONTRIBUTING.md) for extension points, data contracts and workflow.

### Theme and branding

The warm, dark-only palette lives in
[`theme.css`](src/renderer/src/styles/theme.css); shared controls use those semantic
tokens in the [`styles`](src/renderer/src/styles/index.css) partials. Per the updated brand
direction, selected tabs, search results and toggles use solid honey fills with
dark text, without edge accents. Controls and count badges use 7px corners;
keyboard focus outlines remain visible. For branding,
[`Brand.tsx`](src/renderer/src/shared/components/Brand.tsx) imports the rounded bee icon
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

Icon export uses the existing Playwright tooling and headless Edge on Windows /
Chrome on macOS; no extra rasterizer dependency is required. The 1024px
`hum-mac.png` is converted to the native ICNS icon during macOS packaging.
The [Lucide license](resources/lucide-license.txt) is retained with exported
assets and included in packaged builds.

The system tray uses a dedicated transparent 32px `hum-tray.png`, generated from
the same bee, rather than a scaled-down app-icon tile. macOS uses monochrome
`hum-trayTemplate.png` and its `@2x` Retina counterpart so the menu-bar icon adapts
to the system appearance. Restart the app after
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
- Artwork supports PNG, JPEG and WebP and is stored separately from audio.
- The SQLite catalog is refreshed on explicit scans; large scans may take
  time. Search results are paged in the library and capped at 50 in quick search.
- There is no auto-updater. Public signing/notarization requires publisher credentials.
