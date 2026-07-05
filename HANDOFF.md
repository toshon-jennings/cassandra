# OSIRIS Handoff

## Objective
Maintain and improve the OSIRIS Next.js intelligence dashboard with small, verified changes.

## Current Task
- [x] Add an Osiris-native oracle layer inspired by Pythia.
- [x] Add missing keyless feed compatibility routes and normalize `/api/frontlines`.
- [x] Add a consolidated agent/world snapshot API.
- [x] Add oracle prediction/chat API endpoints.
- [x] Add a contained Oracle panel to the existing Osiris shell.
- [x] Fix repeated Oracle fallback forecasts across 24h/week/month/year.
- [x] Fix `3D Terrain & Buildings` so it enables real DEM terrain/hillshade plus building extrusions.
- [x] Replace plaintext AI Analyst localStorage key storage with PIN-gated AES-GCM ciphertext storage.
- [x] Supersede browser key storage entirely: AI Analyst custom key now saves server-side to `.env.local`; the key never touches the browser.
- [x] Validate build/lint and smoke the new routes/UI.
- [x] Clear the safe ESLint baseline (71 fixes: unused imports, optional catch bindings, dead code). `tsc` clean.
- [x] Checkpoint commit `59138af` (v0.2.4), pushed to `origin/master`; changelog Apple Note updated.
- [ ] Remaining 382 ESLint problems (320 `no-explicit-any`, 40 `react-hooks/refs`, 11 `exhaustive-deps`, 6 `set-state-in-effect`, 4 `no-img-element`, 1 `purity`) — deferred to a scoped Jules task. Guardrails: no `eslint-disable`, define real types (no blind `unknown` casts), keep `tsc` green, preserve runtime behavior (hooks fixes are behavior-sensitive — verify).

## Notes
- No root `SUMMARY.md` exists yet.
- Root orientation currently comes from `README.md` and local source inspection.
- Desktop RECON now receives `onClose` from `src/app/page.tsx`.
- `src/components/OsintPanel.tsx` renders close buttons for normal and fullscreen views, exits fullscreen before close, and supports Escape for desktop.
- Validation: targeted lint for oracle/world files and `src/components/AiAnalyst.tsx`, changed-range lint for the terrain block, `npm run build`, `git diff --check`, API smoke on `http://127.0.0.1:4003/`, a full `/api/oracle/predict` run, browser smoke of the Oracle and terrain controls, and browser storage validation for encrypted AI key storage passed.
- Repo-wide `npm run lint` still fails on the existing baseline in untouched files.
- New oracle work preserves the existing dashboard shell and avoids Pythia's destructive port-clearing launcher.
- Server-side AI key store: `src/lib/env-key-store.ts` writes/reads the provider key in `.env.local` (mode 0600) and mirrors it into `process.env` so `/api/ai/analyze` and `/api/ai/briefing` pick it up with no restart. New route `src/app/api/settings/ai-key/route.ts` (GET status / POST save / DELETE clear) is loopback-only (Host must be localhost/127.0.0.1/::1) and never echoes the full key — only `last4`. Both AI routes now resolve the UI-selected provider's env key via `getConfigForProvider`, falling back to `getDefaultConfig`.
- `src/components/AiAnalyst.tsx` no longer uses Web Crypto / localStorage for the key: the PIN/encryption/unlock/legacy-migration paths are removed, mount now fetches saved-key status from the server and purges any old `osiris-ai-key*` localStorage entries, and Save/Clear call the new endpoint. The browser only ever sends `{ provider, model }` to the AI routes.
- Validation (server-side key work): `tsc --noEmit` and `eslint` clean on all touched files; isolated test of the `.env.local` upsert edge cases; live smoke on `:4000` of GET/POST/DELETE plus the 403 non-local guard. Test `.env.local` was removed and the temporary dev server was stopped afterward.
- Fixed the two outstanding `tsc` errors: `src/app/api/cctv/route.ts` was missing `import { fetchAsfinagCameras } from './asfinag'` (the module existed, the import was never added); `src/app/page.tsx` passed `theme`/`setTheme` to `<OsintPanel>`, which doesn't accept or use them (removed the dead props — `LayerPanel` still takes them legitimately). `tsc --noEmit` now exits 0. Note: `eslint` still reports the repo's pre-existing `no-explicit-any`/unused-var baseline across many files (including `cctv/route.ts`); those are untouched and separate from the type fixes.
- Temporary validation server for the latest patched build is running on `127.0.0.1:4004`; older `4002`/`4003` validation servers may still be running, and the normal reserved OSIRIS port remains `4000`.
