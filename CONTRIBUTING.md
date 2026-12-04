# Development workflow

## Branches and pull requests

1. Start a focused branch from the current base: `feature/<name>`,
   `fix/<name>` or `docs/<name>`.
2. Keep changes scoped to the feature and directly dependent call sites.
3. Add focused tests for introduced/fixed behavior and update related docs.
4. Run formatting, tests, typecheck/build, and desktop tests when UI/audio/IPC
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

## Conventions

- Strict TypeScript; narrow unknown values at boundaries instead of using `any`.
- Shared runtime validation for IPC and stored data.
- Business behavior in main-process modules, not React event handlers.
- Reuse commands for buttons, shortcuts and tray actions.
- Comment generation/race protection, filesystem safety and other non-obvious
  invariants. Avoid comments that merely repeat the code.
- Use theme variables and shared components for UI consistency.
- Never silently recover from corrupt user data or delete source music.
- Unit tests live beside the module. Cross-process tests live in `tests`.
- Tests use isolated temporary directories and generated silent audio, not
  personal media or machine-specific file paths.

## Desktop test troubleshooting

Close other development instances before running desktop tests. Global
shortcuts can conflict with other software; Settings reports registration
failures. An interactive desktop is needed for focus-sensitive quick search.
Do not run the suite against your ordinary user-data directory.

To run the same integration tests against the packaged executable after
`npm.cmd run package`:

```powershell
$env:CADENCE_EXECUTABLE = Join-Path $PWD 'release\win-unpacked\Cadence.exe'
npx.cmd playwright test
Remove-Item Env:\CADENCE_EXECUTABLE
```

To isolate a development session:

```powershell
$env:CADENCE_DATA_DIR = Join-Path $env:TEMP 'cadence-dev-profile'
npm.cmd run dev
```

Only remove that explicitly chosen test profile when cleaning up; never delete
your music directory as part of a code reset.
