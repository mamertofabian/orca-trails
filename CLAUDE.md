# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Trails for Orca is an Orca IDE plugin (`orca-plugin.json`, ID `session-trails`, `execution: trusted-worker`, Orca ≥ 1.4.314). It adds one sidebar panel with five tabs (Now, Find, Map, Visits, Outline) for following agent sessions across projects, linking conversations, bookmarking replies and producing local-model briefings.

## Commands

Run from the repository root with the Orca IDE CLI on PATH. On Linux, a screen reader also installs an `orca` command; the IDE one understands `plugin`.

```sh
orca plugin types . --json                    # generate .orca/types (needed by tsconfig)
npm ci --prefix ui --no-bin-links --ignore-scripts
npm run build --prefix ui                     # regenerate ui/sidebar.js
npm test --prefix ui                          # Playwright smoke test of the built bundle (needs Chrome; set CHROME_PATH if not /usr/bin/google-chrome)
npm install --prefix .orca/tools --ignore-scripts --no-bin-links --no-audit --no-fund @types/node@22 typescript@5
node .orca/tools/node_modules/typescript/bin/tsc -p .   # type check (no emit)
orca plugin test . --json                     # all src/*.test.ts(x) via node:test with orca/testing
orca plugin validate . --json
orca plugin check . --json                    # render checks driven by src/panel.check.ts
```

- `orca plugin test` has no per-file or name filter; it runs every `*.test.ts(x)` under the folder (skipping dot-folders and `node_modules`). Tests import `orca/testing` (`mockHost`, `mountWorker`, `test`, `assert`), which only resolves under that runner.
- There is no lint or format config.
- Always use `--no-bin-links`: Orca refuses symlinks in plugin folders. Dependencies stay in ignored `.orca/` and `ui/node_modules/`.
- CI (`.github/workflows/check.yml`) runs the full sequence above and fails if `ui/sidebar.js` differs from a fresh build (`git diff --exit-code -- ui/sidebar.js`). After any change to code the sidebar imports (`src/panel.tsx`, `src/map.tsx`, `src/graph.ts`, `ui/*.ts(x)`, etc.), rebuild and commit the regenerated `ui/sidebar.js` with the source. Never edit `sidebar.js` by hand.
- Development loading: `orca plugin dev load . --json`, `orca plugin open local.session-trails --panel orca-trails --json`, `orca plugin dev reload .`, `orca plugin dev unload . --json`.

## Architecture

Two runtimes talk over Orca's panel request channel:

- **Worker** (`src/worker.ts`, the manifest `main`). `register(orca, load, launch, services, now, summarizeSession)` wires every `orca.panels.handle('trails.*', …)` handler (`list`, `edit`, `open`, `archive`, `responses`, `response`, `conversation`, `related`, `brief`, `summary`, `daily`, `git`, `semantic`, `tool`, `project`). Collaborators are injected so tests can pass fakes; keep new I/O behind the same kind of parameter.
  - Discovery results are cached in memory for 30 s (`cacheLifetimeMs`), and overlapping requests share one in-flight discovery. A worker restart clears the cache.
  - All storage writes are serialized through the `pending` promise chain. Discovery commits through that chain too, so a new session map is published atomically with respect to edits and filter changes. Follow this pattern for any new write.
  - Provider/project exclusions (`excluded-tools`, `excluded-projects` storage keys) are applied in `visible()` / `visibleTrail()` before anything is returned. New outputs must honor them.
  - Trail data (links, pins, visits, marks, bookmarks, readAt, dismissed suggestions) lives under the `trail-v1` storage key as `{ trail, records }`.
  - When `ORCA_USER_DATA_PATH` is set, a 2.5 s interval polls Orca's selected pane to record Visits.
- **Panel** (`src/panel.tsx` is the UI and state; `ui/sidebar.ts` is the HTML entry). `ui/build.mjs` bundles it with esbuild into an IIFE and aliases `orca` to `ui/components.tsx`, which reimplements Orca's view components in Preact for the HTML panel. The same `panel.tsx` view logic also runs under Orca's test kit with a mock host. The Map is a separate imperative graph (`src/graph.ts`, `layout.ts`, `camera.ts`) drawn into `#graph` next to the Preact tree.
- **Shared types** are in `src/protocol.ts` (`Session`, `Trail`, `Mark`, `Bookmark`, `Reply`, …). Session IDs such as `["local",…]` encode their source; identity matching across live chats and history is in `src/identity.ts`.

Where data comes from (all local, read-only):

- `src/sessions.ts`: the Orca CLI (`execFile`) plus `agent-session-domain.db` opened read-only with `node:sqlite`; also `workspace.list` / `agent.listSessions` host calls.
- `src/archive.ts`: full-history search in `ai-vault/session-search.sqlite`. Vector search starts an isolated Python MiniLM process from `~/.local/share/orca-trails/embeddings` and caches under `~/.cache/orca-trails`.
- `src/focus.ts`: `orca-profile-index.json` and `profile-state.db` for visit tracking; conversation reading through the CLI.
- `src/ai.ts`: the only network call, to `http://127.0.0.1:1234/v1/chat/completions` (hard-coded), using `json_object` or strict `json_schema`. There is no cloud fallback by design, and failures surface as errors.
- `src/briefing-git.ts`: read-only `git status` with hooks and fsmonitor disabled. It refuses repositories with configured clean/process filters so that no repository-defined commands run.

These SQLite files and JSON are Orca internals, not plugin API, so schema changes in Orca break them without any test failing. Tests use injected readers and fixtures instead.

Fork links come from Orca's stored fork metadata (`withForks` in `src/trails.ts`). Link edits refuse cycles (`createsCycle`). Suggestions need a shared non-generic file or issue reference within one named project; shared topic words alone never qualify.

## Repository rules (from CONTRIBUTING.md and README)

- Reproduce behavior with a test first. Use injected readers and `mockHost`. Tests and render checks (`src/panel.check.ts`, `ui/smoke.mjs`) must never read real conversations, real Orca profiles or model services. The smoke test aborts any non-`file:` request.
- Use fictional data only (for example the Atlas/Beacon sample projects). Never commit real session IDs, private project names, personal paths or diagnostic captures.
- Document any new data source, network call, setting or permission in `README.md` and `PRIVACY.md`. Inspect new capability grants in `orca-plugin.json`.
- For UI changes, rebuild the sidebar and check all five tabs at narrow widths (the smoke test uses a 360 px viewport).
