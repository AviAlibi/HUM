# Development workflow

## Branches and pull requests

1. Start a focused branch from the current base: `feature/<name>`,
   `fix/<name>` or `docs/<name>`.
2. Keep changes scoped to the feature and directly dependent call sites.
3. Add focused tests for introduced/fixed behavior and update related docs.
4. Run formatting, unit tests, typecheck/build and headless Cypress UI checks.
   Run native Electron tests for audio, IPC, window, shortcut or packaging
   changes. Package when dependencies or Electron configuration change.
5. Push the branch and open a GitHub pull request targeting the repository's base
   branch. Describe behavior, verification and known limitations.
6. Merge only after review and passing checks. Do not commit generated output,
   private music, local settings or logs.

## Commands

```powershell
npm.cmd ci
npm.cmd run dev
npm.cmd run format
npm.cmd run format:check
npm.cmd test
npm.cmd run test:desktop
npm.cmd run package
npm.cmd audit
```

Use `npm` rather than `npm.cmd` on platforms without PowerShell execution-policy
restrictions. Renderer changes hot reload; main/preload changes rebuild through
electron-vite and may restart the Electron process.

The packaging tool is pinned to `electron-builder@27.0.0-alpha.16`, an
upstream release removing the vulnerable legacy `glob` dependency chain.
This is a packaging-only prerelease, not an Electron runtime upgrade. Keep
`npm audit` enabled and verify fresh Windows and macOS installers with the packaged desktop
tests when changing this pin. Do not force a modern `glob` onto old callback-based
ASAR or cleanup consumers.
Publishing is explicitly disabled in the build configuration: hum has no
auto-updater, so packaging must not infer an update feed from the GitHub remote.
The supported legacy NSIS toolset (`toolsets.nsis: "0.0.0"`) preserves the
previous Windows compiler; newer wrapper bundles misparse quoted output paths
containing spaces. Revalidate this pin when upstream fixes that regression.

`package` builds Windows x64 or the host Mac's architecture; `package:win` and `package:mac`
select NSIS and DMG explicitly. Supported release targets are Windows x64 and
macOS arm64/x64 only. CI builds each on a matching native runner; Mac checks mount
the DMG read-only and verify its embedded signature, architecture and runtime.
Installers are uploaded after focused packaged-app checks. The workflow can also be started
manually to obtain all three artifacts from one commit. See the README's installer
section for signing, notarization and distribution; CI artifacts are development
builds, not notarized Mac releases. The packaging step allows ad-hoc signing in PRs
because electron-builder otherwise skips all Mac signing, leaving unlaunchable
Apple Silicon bundles. Never add publisher credentials to this validation
workflow; use a separate trusted release process. Keep the existing app ID/package name stable.

Signed Windows releases are built locally with `npm.cmd run release:win`, using
`scripts/Release-Windows.ps1` and `scripts/Sign-Windows.ps1`. They are separate
from unsigned development packages and are not uploaded or published by the
local build. The GitHub workflows remain configured: pushes run validation and
pushed `v*` tags trigger the signed-release workflow. Keep local-only release
commits and tags unpushed if Actions must not run. Never expose publisher
secrets to validation/PR jobs. See the README for certificate setup, local
build steps and output handling.

## Conventions

- Strict TypeScript; narrow unknown values at boundaries instead of using `any`.
- Shared runtime validation for IPC and stored data.
- Business behavior in main-process modules, not React event handlers.
- Reuse commands for buttons, shortcuts and tray actions.
- Comment generation/race protection, filesystem safety and other non-obvious
  invariants. Avoid comments that merely repeat the code.
- Use theme variables and shared components for UI consistency.
- Never silently recover from corrupt user data or delete source music.
- Follow the layout and dependency rules in [ARCHITECTURE.md](ARCHITECTURE.md).
- Unit tests live beside the module. Cross-process tests live in `tests`.
- Tests use isolated temporary directories and generated silent audio, not
  personal media or machine-specific file paths.

## Headless UI tests

`npm.cmd run test:desktop` runs Cypress component tests in headless Microsoft Edge
on Windows or Google Chrome on macOS.
It prints results in the terminal without opening hum windows or taking desktop
focus. No development server or app instance needs to be started first.
`npm.cmd run test:desktop:open` opens the Cypress runner only when wanted.

The real React components and styles are mounted behind a typed stub of the
preload API. The stub records commands and publishes explicitly supplied
snapshots; it does not duplicate queue, storage or audio logic. Vitest tests
those main-process behaviors. Cypress does not verify native window geometry,
global shortcut registration, real audio playback, custom protocols or IPC.
The existing Playwright suite is retained for those opt-in integration checks.

Cypress stays on 15.x for the existing Vite 7 setup. Headless checks use the
platform's browser rather than Cypress's deprecated Electron browser. If it is
not installed, install it or run `npx.cmd cypress run --component --headless --browser chrome`
with an installed supported browser.

Cypress types are isolated in `cypress/tsconfig.json`; `typecheck` checks both
TypeScript projects. CI runs the headless checks plus focused native packaged-app
checks on remote runners. Ordinary local tests remain headless.

## Native desktop test troubleshooting

`npm.cmd run test:desktop:native` explicitly builds and launches the real Electron
integration tests. This is the command that opens application windows.

Close other development instances before running native desktop tests. Global
shortcuts can conflict with other software; Settings reports registration
failures. An interactive desktop is needed for focus-sensitive quick search.
Do not run the suite against your ordinary user-data directory.

To run the same integration tests against the packaged executable after
`npm.cmd run package`:

```powershell
$env:HUM_EXECUTABLE = Join-Path $PWD 'release\win-unpacked\HUM.exe'
npx.cmd playwright test
Remove-Item Env:\HUM_EXECUTABLE
```

`HUM_EXECUTABLE` is preferred; `CADENCE_EXECUTABLE` remains an alias. When both
are set, the non-empty `HUM_EXECUTABLE` wins. Point either variable at the current
packaged executable.

On macOS, build with `npm run package:mac` and set `HUM_EXECUTABLE` to the absolute
path to `release/mac-arm64/HUM.app/Contents/MacOS/HUM` (Apple Silicon) or
`release/mac/HUM.app/Contents/MacOS/HUM` (Intel), then run `npx playwright test`.
Windows overlay assertions are Windows-only; macOS checks cover traffic-light
clearance, the application/File/Edit menus and reopening hidden/minimized windows
through Dock activation. Native tests still require a usable desktop session.

To isolate a development session:

```powershell
$env:HUM_DATA_DIR = Join-Path $env:TEMP 'HUM-dev-profile'
npm.cmd run dev
```

`CADENCE_DATA_DIR` remains an alias for `HUM_DATA_DIR`; the non-empty `HUM_DATA_DIR`
takes precedence. Keep the existing user-data directory unless you intentionally
want an isolated profile.

Only remove that explicitly chosen test profile when cleaning up; never delete
your music directory as part of a code reset.
