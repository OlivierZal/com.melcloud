# Packaging and the life of a web page: the record

The dated record behind `.claude/rules/packaging.md`. A rule says what holds
now; an entry here says what was measured, and what was refused, on its
day. When the two disagree, the rule is right and this file is history.

## The build and its stamps

- `npm run build` — esbuild bundles (`scripts/bundle.mts`) + a `tsc`
  emit through that same explicit path, BOTH into `.homeybuild`. The
  Homey CLI runs `npm run build` when it detects TypeScript
  (`devDependencies.typescript`; it validates `outDir: .homeybuild`) —
  but only AFTER its pre-process copy into `.homeybuild`, so the source
  tree stays sources-only and everything the package needs must be
  emitted there: tsc does it via `outDir`, and `bundle.mts` emits the
  webview bundles there too (its former source-tree outfiles landed too
  late to be copied — the #1404 root cause: every store install 404'd
  the bundles). The CLI's own build invocation is therefore sufficient
  for install, run, validate and publish alike; a standalone suite run
  (no `.homeybuild` page copies) still proves the bundles compile.
- Cache-busting `?v=` — a PACKAGE-TIME transform: `bundle.mts` stamps
  every local asset reference of the `.homeybuild` page copies with a
  content hash (`?v=<hash>`) through the kit's `stampPackagedPages`
  (`@olivierzal/homey-kit/node`), so phone webviews (which cache assets
  across app versions) refetch an asset exactly when its bytes change.
  The pattern anchors on `href="` / `src="` as one unit, so a reference
  survives prettier splitting a long tag across lines; a leading `/`
  is barred, which is what keeps the SDK's `/homey.js` unstamped.
  The committed source HTML carries NO stamps — never hand-add a `?v=`
  there, and nothing needs re-committing when a webview source changes
  (the old re-stamp-and-commit dance is gone). Stamps exist only in the
  packaged app, within attribute/import reference contexts
  (`href="`/`src="`) — matched WHEREVER they appear, HTML comments
  included: a commented reference to a missing file fails the packaging
  pass, and one to a real file would be stamped by the builder yet
  invisible to the page-side DOM query, splitting the two identities
  into an endless refetch handshake. Delete a dead reference, never
  comment it out. A second cache layer covers the HTML
  itself (phone webviews cache the page across app versions,
  force-close included): each bundle carries a freshness handshake —
  the page's identity is the document-order join of its UNIQUE `?v=`
  stamps — a CSS-only ship moves it too, and the dedup is by HASH VALUE
  on BOTH sides (the kit's page-side join and its `stampPackagedPages`):
  two assets with identical bytes carry one stamp on the page, so a
  bundler counting them twice would mint an identity no page could ever
  match — an endless refetch handshake (fixed and pinned, 2026-08) —,
  `GET /webview-hashes` serves the
  live hashes (a manifest `bundle.mts` emits into the packaged app,
  read by `@olivierzal/homey-kit/node` through the app's
  `lib/webview-hashes.mts` wrapper, which binds the manifest URL ONCE —
  the kit's reader takes it as a REQUIRED argument, having dropped its
  `node_modules`-relative default in 2.0.0, and only the app knows where
  the bundler stamped the file; every `api.mts` — app and both widgets —
  calls that wrapper, never the kit reader directly), and a
  mismatch triggers ONE
  refetch of the document through a never-cached address
  (`?fresh=<identity>` — a bare reload can be re-served the same stale
  document from the HTTP cache; sessionStorage guard,
  `watchWebviewFreshness` from `@olivierzal/homey-kit/webview`, wrapped
  for the widget transport by the kit's own `watchWidgetFreshness` from
  `@olivierzal/homey-kit/widget` and for the settings page by its
  `watchSettingsFreshness` from `@olivierzal/homey-kit/settings`), whose
  fresh stamps pull the fresh assets;
  a mismatch that survives its refetch is reported to
  `POST /boot-error`. The check runs FIRST, in each entry's `start()`,
  before the bundle reads anything of the document (46.19.0): the page
  it exists to replace is an earlier version's, and a bundle that looked
  an element up on it beforehand (a field initializer of its manager
  classes) died on the first id that version lacked, no handshake ever
  reached and the overlay left up at every open. Found in review and
  reproduced before the fix: the 46.18.4 settings page under a bundle
  that reads one new span. Each entry's suite boots it on a stale page
  that lacks an element. The guarantee lives in the BOOT check, and which
  surface needs it was measured on device (2026-08-07): the web-app
  settings page is destroyed and REMOUNTED when the app restarts, and
  mobile widgets reload too — both are fresh for free. Only the mobile
  settings page survives an app restart, so it alone never boots again;
  that is why the watcher re-checks on RETURN TO THE FOREGROUND
  (`visibilitychange`), the trigger that covers it. The
  `webview_hashes_changed` realtime event the app used to emit at its
  own boot guaranteed NOTHING on its own: it fired at the end of
  `onInit`, i.e. exactly when the restart had just disconnected every
  open page, so its audience was absent by construction (measured: an
  open mobile page produced no request and no breadcrumb). Kit 6.0.0
  dropped the channel and this app stopped emitting it; never re-add a
  poke as a substitute for the visibility trigger. Every failure
  path stays open: an unstamped page, an absent route or denied
  storage must never take a working webview down.
  The stamping pass itself is the kit's `stampPackagedPages`
  (`@olivierzal/homey-kit/node`, pinned by the kit's suite against a
  temp packaging tree; it is STRICT: a page copy that exists but cannot
  be read rejects, a PARTIAL tree — some page copies present, some
  not — throws naming the missing entries, and a copy with no local
  reference throws too; only a tree with no copy at all, the standalone
  suite run, answers false), while the vendored-JSON key sort stays in
  `scripts/sort-keys-deep.mts`; `bundle.mts` and
  `sync-capability-definitions.mts` keep only their tables and the
  esbuild/fs calls consuming them, unit-tested directly
  (`tests/unit/bundle.test.ts`,
  `tests/unit/sync-capability-definitions.test.ts`) — no file-scoped
  coverage exclusion remains in `vitest.config.ts` or
  `sonar-project.properties`, and `npm run build` plus the drift test
  exercise them end to end. esbuild runs in a service process with its
  own cwd, so both the build and the stamping anchor on an explicit
  repo root (`absWorkingDir`), never the launcher's.
- `npm run homey:validate` — Homey validation at publish level; may
  rewrite files (see locales below), re-stage if it does.
- `npm run homey:start` — `homey app run --remote` for on-device testing.
  The `homey:*` wrappers are plain CLI calls: the CLI's own
  `npm run build` (post-copy) emits everything the package needs into
  `.homeybuild`, so no pre-build step is required anywhere.

## The generated files

- `.homeycompose/` is the SOURCE for `app.json` and `locales/*.json`; the
  Homey CLI regenerates those outputs on every preprocess and writes them
  WITHOUT a trailing newline. Commit the CLI-generated form verbatim — do
  not "fix" the missing newline, and never edit generated files directly.
  For the locales the CLI MERGES each source into the generated file it
  finds and never removes a text (`HomeyCompose._composeLocales`, read in
  homey 4.6.3): one written in a generated locale alone survives every
  build until that file is generated afresh, and one its source dropped
  keeps shipping. `tests/unit/locales.test.ts` holds the generated
  locales to their sources, through the kit's `findLocaleDrift`.
- `homey:validate` acts as a pre-push formatter hook of sorts: if it
  touches files, amend before pushing.

## How a page loads

- Webview lifecycle (settings page included): the bundle is a CLASSIC
  IIFE (esbuild `format: 'iife'`, `globalName: MELCloudWebview`), loaded
  via `<script defer src="index.js">` — NOT an ES module. What is proven
  on-device: a STATIC `<script type="module">` stalls the whole boot on
  a cold open (and since the SDK fires `onHomeyReady` only after `load`,
  the stalled module fetch blocks even that, so nothing runs at all),
  while classic scripts — like the stylesheets — load cold. Dynamic
  `import()` (the docs' canonical form) also works when the bundle
  exists: its supposed Android fetch failures were #1404's real cause,
  store packages shipping no bundles at all. The classic form stays
  because it is strictly more robust — bounded boot plus in-band beacon
  — not because `import()` is broken. Each HTML declares the docs'
  canonical global
  `function onHomeyReady(homey)` inline (it must exist at parse time),
  which polls `globalThis.MELCloudWebview` and calls its `start(homey)`
  once the bundle is up. `defer` (not `async`) is the right fit for an
  app bundle that reads the DOM: it runs ordered, after `<body>` parses
  and before DOMContentLoaded, so there is never a top-level-DOM race and
  the poll finds the global on its first tick. (This leans on classic
  fetches loading cold — the whole point of the fix; a stalled `defer`
  would block the SDK too, but classic fetches do not stall.) Two
  guarantees keep the overlay finite,
  for two distinct phases (no overlap): the `onHomeyReady` poll's 10 s
  timeout ends it if the bundle never loads (`#init_error` / post-ready
  alert), and `runWebview`/`withInitTimeout` end it if a DATA fetch hangs
  during init (`Homey.ready()` in a `finally`). `scripts/bundle.mts`
  stamps the PACKAGED `.homeybuild` page copies through the kit's
  `stampPackagedPages` — full references
  (`href="`/`src="`) wherever they appear, comments included; only a
  bare filename in prose is safe — with a content hash
  (`?v=`): phone webviews cache assets across app versions; the source
  HTML stays unstamped. Webview runtime-API floor: es2023 array
  methods are accepted (`toSorted`/`toReversed` — the lint mandates
  them and they ship today), but nothing newer — no iterator helpers
  (`.entries().map()`, 2025-era), no `Object.groupBy` & co.: esbuild
  lowers syntax only, and the floor derives from the mobile app's
  iOS 16.4 minimum (`runtime-floors.md`). Never load the bundle as a STATIC
  `<script type="module">`: 45.2.5 shipped that and every webview spun
  forever on a cold open (proven with breadcrumbs over `homey app run`;
  reverted). Dynamic `import()` is merely unnecessary, not broken — its
  supposed Android fetch failures were the missing-bundle 404s — but do
  not churn the loading mechanism again without new on-device evidence:
  classic `defer` is the cold-verified form and carries the bounded
  boot plus beacon. Phone webviews also cache the HTML ITSELF across app
  versions
  (proven in the wild: a cached dynamic-import-era HTML requested
  `index.mjs?v=…` against a 45.2.6 app shipping only `index.js` → 404 →
  "Loading failed"), so shipped bundle filenames are a COMPAT CONTRACT:
  `scripts/bundle.mts` builds every entry twice — `index.js` (IIFE) for
  the current HTML, `index.mjs` (ESM) for every cached ESM-era HTML,
  which is why the entries keep `export const start`. Never rename or
  drop a shipped bundle filename; add alongside. When a bundle still
  fails to boot, the `onHomeyReady` poll's timeout beacon POSTs the
  `userAgent` plus a `fetch` probe of the bundle to `/boot-error`
  (`app.error`) before degrading, so a diagnostic report distinguishes
  a fetch failure (probe error / non-200) from a parse-or-runtime crash
  (probe 200, global absent — think pre-es2020 engines).

## The manifest URL

The manifest URL is bound ONCE, in `lib/webview-hashes.mts` — the only
piece the kit cannot supply: `getWebviewHashes` REQUIRES the URL (its
`node_modules`-relative default was removed in kit 2.0.0 because it
failed open and silently disabled the handshake), and only the app
knows where the bundler stamped the file.
Every `api.mts` (app, ata-group-setting, charts) calls that wrapper,
never the kit's reader directly: a surface bypassing it, or a wrapper
dropping the URL, would silently disable the freshness handshake (the
reader fails open with an empty map).
