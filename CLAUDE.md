# CLAUDE.md

Homey app for MELCloud (Mitsubishi Electric AC/heat-pump cloud). ESM
only. Two Node floors, never confused: the TOOLCHAIN floor is `engines`,
`^22.23.0 || ^24.18.0 || >=26.4.0` (`.nvmrc` on its lower bound), derived
from the installed tree the way configs derives its own; the DEVICE floor
is the
manifest's `compatibility` (`>=12.9.0`, Athom's Node 22 boundary — see
the floor doctrine under Naming & authored-content conventions). The
API layer lives in `@olivierzal/melcloud-api` (GitHub Packages, sibling
repo with its own CLAUDE.md) — API bugs are fixed there, not worked
around here.

## Commands

Run the FULL suite before any push — CI runs all of it and each step has
caught real failures that the others miss:

- `npm run format` / `npm run format:fix` — prettier (eslint does NOT
  cover formatting). It owns `.html` layout too: indentation, attribute
  wrapping and the ` />` on void elements are its call, and the
  `html/` rules that contradicted that output are off in the preset.
  Only `coverage/` and `.homeybuild/` escape it, through `.gitignore` —
  the pages under them are generated.
- `npm run lint` / `npm run lint:fix` — ESLint (needs its 8 GB heap; also
  lints CSS and HTML via the css/html plugins, and JSON, YAML and
  Markdown through the preset's own blocks). What the html plugin
  keeps is what prettier does NOT do: `head-order`, `sort-attrs` (`id`
  before `class`, then alphabetical — the pages already comply, so its
  silence means conformance, not absence) and
  `no-whitespace-only-children`, plus the quality rules.
- `npm run typecheck` — TypeScript 7, reached by its explicit path,
  `node ./node_modules/@typescript/native/bin/tsc`. Never shorten it.
  Not because a bare `tsc` runs the wrong compiler today: re-measured
  2026-11-22, in this tree and in fresh installs under npm 10.9.8 and
  11.20.0, `.bin/tsc` is the native 7.x compiler and `tsc6` the only
  shim of the TypeScript 6 compat package (it was the other way round
  when the layout was adopted, in August 2026). Two installed packages
  declare a `tsc` bin, `@typescript/native` and `@typescript/old` (the
  TypeScript 6 the compat package depends on), and npm gives the shim to
  one of them: the explicit path names the package the script means, so
  a layout change fails loudly instead of swapping the compiler behind
  the shim. `@typescript/native` is the npm `typescript` package at 7.x;
  the TypeScript 6 JS API stays installed as `@typescript/typescript6`,
  aliased under the `typescript` name for the tools that declare a
  `typescript` peer (typescript-eslint). TypeScript 7.1 ships a
  programmatic API, but every typescript-eslint package still declares a
  TypeScript 6 peer (`<6.1.0`): that line serves programmatic importers
  only, never a binary.
- `npm test` / `npm run test:coverage` — vitest; branches are at 100%,
  keep them there.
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
- `node scripts/sync-capability-definitions.mts` — refreshes the
  vendored node-homey-lib capability JSONs under `vendor/capabilities/`
  (homey-lib is a devDependency and must not ship to the device); the
  drift test in `tests/unit/capability-definitions.test.ts` fails when
  the copies fall behind. The script writes what the JSON lint accepts —
  keys sorted, irregular whitespace escaped (homey-lib's French `%` unit
  carries a no-break space, vendored as `\u00A0`, the
  `prefer-escaped-irregular-whitespace` fixer's own form) — and Prettier
  then owns the layout, as for any JSON here; the drift test compares
  parsed values, so the escape is invisible to it. A homey-lib bump
  re-checks a SECOND thing the
  same way: beyond the definitions, the app takes homey-lib's canonical
  WORDING into labels of its own capabilities and flow cards, and both
  tables of `tests/unit/borrowed-labels.test.ts` pin it — check both on
  a bump, a re-wording usually moves only one. The membership rules
  (what belongs in each table, borrowed vs coincidence, which homey-lib
  label each site follows, and the remedies when a row breaks) live in
  that test file's header.
- `npm run homey:start` — `homey app run --remote` for on-device testing.
  The `homey:*` wrappers are plain CLI calls: the CLI's own
  `npm run build` (post-copy) emits everything the package needs into
  `.homeybuild`, so no pre-build step is required anywhere.

Test harnesses that simulate the clock stub `Temporal.Now`, NEVER
`Date`: `temporal-polyfill` delegates to `globalThis.Temporal` wherever
the runtime ships one (Node 26, i.e. the CI's "Node latest" leg), so a
faked `Date` never reaches the page's clock — the failure mode is a
suite that passes locally and fails only on that leg.

Check real exit codes; never pipe a check's output through `tail`/`grep`
to judge success.

## Homey platform gotchas

- The published app id is `com.mecloud` — the original submission's
  typo, now LOAD-BEARING: the id is the app's platform identity
  (pairing, install base, inter-app API), so publishing under the
  corrected spelling would be a new app and would orphan every paired
  device. Everything derived keeps the typo: the store URL
  (`https://homey.app/a/com.mecloud`) and the id the extension uses to
  address this app. Never "fix" the missing `l` anywhere — manifest,
  code or docs links (a README "fix" once turned the working store
  link into a 404; reverted, 2026-08).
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
- Widget webviews get Homey's injected class-based stylesheet and the
  `--homey-*` design tokens at runtime; that stylesheet is not in the repo
  and not available offline.
- The settings page (`settings/`) uses Homey's official `homey-form-*` /
  `homey-button-*` classes; `settings/index.css` only fills documented SDK
  gaps (date inputs, checkbox `:indeterminate`, disabled greying and
  freeze dim, hidden/injected-cascade specificity) and app-specific
  design.
- App-API surface conventions: paths are kebab-case REST (`get*` for
  GET — except `is*` for a boolean GET —, `update*` for PUT — never
  `set*` —, and a business verb for POST: `authenticate` on
  `/sessions/:api`, `logWebviewBoot` on `/boot-error`); handler renames
  are wire-invisible (routing is method+path), path renames are NOT
  (phone webviews cache bundles across versions; stale callers now
  surface an error — legacy aliases were dropped by decision, 2026-07,
  and the settings, session, ATA-group and chart routes migrated under
  the same policy, 2026-08).
  The session resource is ONE route for both accounts —
  `GET/POST/DELETE /sessions/:api` (`classic` | `home`, resolved over a
  client map on the `Api` union), plus `GET /sessions/:api/empty`, the
  app's `isAccountEmpty` answer for the settings hint — and every
  zone-addressed surface is
  target-neutral under `/targets/:targetId/…`, where `targetId` is the
  picker value verbatim (`buildings_1`, `homeDevices_<guid>` — split at
  the FIRST underscore): the SETTINGS routes
  (`…/settings/{frost-protection,holiday-mode,overheat-protection}`,
  resolvers `#getSettingsTarget` and, for overheat,
  `#getOverheatTarget`), the ATA GROUP routes (`…/ata` GET/PUT
  and `…/ata/modes`, resolver `#getAtaGroupTarget`; the modes read is
  the library's `getMemberOperationModes({poweredOnly: true})`) and the
  CHART routes
  (`…/logs/{report,hourly-temperatures,operation-modes,signal,temperatures}`,
  resolvers `#getReportTarget`/`#getFullReportTarget` over the
  melcloud-api `/report` interfaces — the ATW-only charts pin the Home
  leg: a Home ATA target answers NotFoundError, nothing emulated). A
  merged house's `mergedBuildings_<classicId>_<homeId>` resolves first
  on the settings and the ATA group routes, looked up among the pairs
  its surface lists now, never split, a Home id holding underscores
  (`#getMergedBuildingFacades`): the settings pair every building the
  two accounts list (`#getSameNamePairs`), the ATA group the buildings
  that hold an air-to-air unit (`#getAtaSameNamePairs`), so a value one
  surface offers can be unknown to the other, which answers
  zone-not-found. The chart routes refuse it. The
  charts widget lists its pickers from ONE `GET /devices` route (both
  dialects' device leaves merged, alpha-sorted, `deviceType`-tagged —
  the widget filters per chart client-side). The zone pickers keep one
  route per dialect (`/classic/buildings`, `/home/targets[/ata]`) and
  show ONE list sorted by building name, through `sortByBuilding`
  (melcloud-api's `/zones` since 62.4.0, keyed by `toBuildingKey`, so
  the same house's buildings compare equal; the whole rule of this
  bullet is the library's, shared with the MELCloud connector for
  Claude, and `public/zones.mts` keeps what this app alone adds to it:
  `getZoneName`, `toHouseDefault`, `toFollowedValues`): a Classic
  building carries its nested
  subzones, a Home building its devices, and the stable sort keeps each
  block whole. The settings page lists what each signed-in account
  LISTS, whatever Homey holds of it, on both accounts (46.19.0; until
  then the Home list waited for a Home device added to Homey, which
  would have left a house the holiday cards list as one and the page as
  its Classic half). Its select keeps each account's last list and
  rebuilds from both: an account answering late sorts into place
  without moving the selection, an emptied or signed-out account's
  zones leave it (a logout wipes that account's registry, so a write to
  one would answer "zone not found"), and the selection goes along with
  a building to the merged house the late list makes of it, and with a
  house that comes apart to its building that stays
  (`toFollowedValues`). The zone panels refetch whenever a fill moves
  the selection, and a chain of reads ends once the picker has left its
  zone (`#fetchWhileSelected`): the zone now selected has a chain of
  its own, and the first one went on to read it a second time. A panel
  paints the zone now
  selected and nothing else (46.18.0): the three of them leave the
  previous zone BEFORE any read, re-baselined, and a zone nothing is
  known of (never read, or its read failed) shows the page's defaults,
  on Refresh too. Until then the reads ran one after the other, each
  freezing its own panel alone, so the two others kept the previous
  zone's values, armed if they were, and an Apply sent them to the
  zone just picked (reproduced: a holiday `PUT` during the frost read);
  a failed read left them there for good, as the new zone's. A widget with no `default_zone`
  opens on the first building in name order. The buildings are compared
  with the webview's collation (the phone's locale) while the library
  orders what each building holds with the Homey process's — the two
  differ only on letters a language sorts apart, Å, Ä and Ö after Z in
  Swedish; a merged house's units, gathered from both accounts, are
  sorted in the webview too. The flat autocomplete lists (the holiday-mode cards, both
  widgets' `default_zone`) are name-sorted on the building-suffixed
  names. A house BOTH accounts list under one name (trimmed and
  NFC-composed; letter case still tells two apart, `toBuildingKey`),
  exactly one building per account under that rule
  (`pairSameNameBuildings`; a name either account holds twice pairs
  nothing), is listed ONCE on every surface that spans the accounts,
  under its name, no account named: the ATA widget and its autocomplete
  (the owner's call, 2026-11-19: no Classic, Home and Classic + Home
  trio), then the settings select and the holiday-mode cards (46.19.0,
  the owner's call of 2026-11-21: one API behind both accounts, so one
  entry and one flow). In a picker the two buildings and the Home
  one's devices give way to the merged house (`mergeSameNameBuildings`),
  which holds the units of both accounts in name order, then the
  Classic areas and floors, each still selectable on its own; in a flat
  list its one item (`toMergedItem`) replaces the two buildings, the
  leaves keeping their building suffix (`toHouseTargets`, the one
  composition behind the widget's autocomplete and the cards'). Only a
  name either account holds twice still reads `Name [Classic]` /
  `Name [Home]`, through `tagSameNameBuildings`, which copies the
  display name only, trimmed (option values stay `${model}_${id}`), and
  runs AFTER `sortByBuilding`, which keys on the untagged names. The
  tags are the driver-prefix tokens, untranslated. A `default_zone`
  stored on either building opens on the house (`toHouseDefault`), and
  a widget with no default opens on the first building in name order,
  the house included. A stored default the lists no longer hold opens
  on NO zone (46.18.0), behind a `widgets.selectZone` placeholder that
  heads the list and cannot be picked again: no read, and Update never
  arms without a target. Left on the first option, as until then, the
  widget handed every write meant for one unit to the first building,
  unasked, and a unit registered again or moved from Classic to Home is
  all it takes. On the settings routes a merged house is the SDK's
  `combineSettingsTargets` over its two building facades (melcloud-api
  62.1.0): frost protection and holiday mode read as one fold that
  fails closed, a field the accounts disagree on reading mixed, and
  written to both accounts at once, no rollback, each account's failed
  write named after it (`ACCOUNT_LABELS`, the combination's `labels`
  since melcloud-api 65.1.0). A fan-out's failures, the two accounts'
  or a Home building's clocks', leave as one message joining each
  distinct reason once (the SDK's `joinFailures`); no line is logged,
  the page or the flow showing the message. Three
  things follow from the two wires. A holiday "from now" reads back
  with a mixed start on a house, MELCloud Home holding the minute after
  MELCloud Classic's (the holiday bullet below), so the panel shows the
  start blank. The `holiday_mode_condition` card reads a house as on
  holiday only when both accounts say so. And a write MELCloud Home
  refuses before any request, a window that ends within its minute of
  lead, still lands on MELCloud Classic, the message saying which
  account did not take it. A flow saved on one of the two buildings
  before 46.19.0 keeps that building as its target, one account as
  before, under the tagged name it was saved with: nothing widens an
  automation unasked, and picking the house again is what spans both.
  No-change group writes are
  the LIBRARY's business: every melcloud-api `updateGroupState` leg
  resolves an already-matching delta as success, so the app-side
  handlers are plain delegations (verdict 2026-08, recorded on
  `updateTargetAtaState`). Overheat stays Home-only: a Classic target
  reads `null` and refuses the write, and a merged house answers
  through its Home building alone (`#getOverheatTarget`), which the
  page says beside the setting, "(MELCloud Home, air-to-air)"
  (`settings.overheatProtection.homeAirToAir`), where a mixed Home
  building says "(air-to-air)"; a house whose Home building holds no
  air-to-air unit shows no overheat panel. What is eligible is read
  anew at every fill (`#registerOverheatZones`): a target that stopped
  being so leaves with the list that says it. The
  inter-app grouping route is `GET /devices/groups` (the extension
  degrades to "no grouping" when it is absent).
  `@olivierzal/homey-kit/settings` is the settings pages' transport
  (the settings SDK is error-first-callback, unlike the widget SDK —
  which is why `@olivierzal/homey-kit/widget` is a separate,
  promise-native widget layer). The surface is
  test-pinned in two halves, one file each — extend BOTH when touching
  a route: `tests/unit/api-contract.test.ts` (since #1261) pins
  manifest ids ↔ handlers both ways plus the handlers' function type,
  on all three surfaces;
  `tests/unit/api-route-guards.test.ts` pins the
  call sites — every path a webview writes, literal or template-built,
  must match a declared route of its own surface, under a declared
  method. Both are the kit's table-driven kernels
  (`@olivierzal/homey-kit/testing`): each file holds this app's tables
  and the factory call, nothing else. Its load-bearing clause is the call-site
  accounting: every `homeyApi*` site must be parsed or hand over a path
  it does not spell, which is what makes a broken extractor a failure
  instead of a silent pass, and what makes separate "the regex still
  matches" clauses redundant.
- A holiday window has ONE clock here and one rule (46.18.4). Every
  entry point, the settings page and the three flow cards, hands
  `updateTargetHolidayMode` bounds on the HOMEY's clock, an absent one
  meaning now (`#completeHolidayModeWindow`; the page stamping the
  phone's clock was #1595). A window it turns on must end in the future
  and after its start (`#assertHolidayModeWindow`, the two
  `errors.invalidHolidayMode*` strings, on both accounts): MELCloud Home
  stores a window that ends before it starts without a word, and the
  library's own refusal of one is in English. A start already past is no
  fault: it reads "from now". What each account's wire does with the
  window is the library's (melcloud-api 62.0.3, whose CLAUDE.md holds
  the measures of 2026-11-21): Classic stores UTC; MELCloud Home reads a
  window on the unit's own clock, arms it at its start and takes none
  that has begun, so the library sends any start that is not a minute
  ahead of now a minute ahead. "From now", and a change to a holiday in
  progress, therefore take effect about a minute after the write on
  MELCloud Home, and a window that ends within that minute gets the
  library's own sentence. Until 46.18.3 a MELCloud Home window went out
  an hour early in a Central European winter, and one starting now, or
  within that hour, was refused by MELCloud and did not take effect.
  `isEnabled`, which the `holiday_mode_condition` card and the panel
  read, means one thing on both accounts since melcloud-api 62.1.1: the
  wire's flag until the window's end, and off from it. It says a window
  is set and not over, never that it is running: a window set ahead
  reads as its flag says before its start. Until 46.19.0 a MELCloud
  Home window still read as on once it was over, that wire keeping its
  flag (still true 102 s after a window had closed, how long is not
  known); what MELCloud Classic's own flag does then is not measured.
  A window that has ended therefore shows as disabled in the panel, its
  dates blank, and the panel sends nothing for it: the flag MELCloud
  keeps stays as MELCloud leaves it, with no effect seen (a window
  written over a closed one was taken like the first), and the "turn
  off" card still clears it. After an Apply the panel repaints what the
  form held, so a start left blank or already past shows as typed until
  the zone is read again, while the unit holds the minute after the
  Apply.
- The "Refresh from MELCloud" card (`refresh_action`, 2026-12-21, the
  owner's go) reads MELCloud now for a change made OUTSIDE Homey: the
  MELCloud connector for Claude (OlivierZal/melcloud-mcp) starts it after
  each write, through a Flow a Homey Logic webhook triggers. That
  repository's CLAUDE.md holds why it is a Flow, and why neither an app
  webhook built into this app nor a Homey API key. `refreshFromMelcloud`
  waits `REFRESH_SETTLE_MS` before it reads, the three seconds of the
  library's own `SYNC_SETTLE_MS`: MELCloud applies a write
  asynchronously, and a read inside that window carries the value from
  before into the registry. Each request restarts the window, as the
  library restarts its own at each write, and they share one read, made
  after the last: a burst of changes costs one read. The first draft had
  a request join the wait instead (review, reproduced): a second change
  2.5 s after the first was read half a second after it was made, and
  Homey showed the value from before for a whole sync interval. One made
  while it reads waits anew, since that read may predate its change, and
  the card ends once the read is over, so that a card after it in the
  Flow sees the new values. It then calls `fetch()` on each
  account signed in at that moment: the library's best-effort registry
  refresh, which reaches the devices as a sync does and restarts that
  account's sync timer. Its limit, left as it is: `fetch()` does not
  honour the hold a write of the app's own puts on the automatic sync, so
  a refresh that overlaps one (a change made in Homey and elsewhere in
  the same seconds) may show the value from before until that account's
  next sync. The ids the app registers by hand, this one and the holiday
  cards', are checked against `app.json` by `tests/unit/app.test.ts`: the
  runtime throws for a card the manifest does not declare, which fails
  `onInit`.
- Dirty-gating: `createDirtyGate` (`@olivierzal/homey-kit/webview`) is
  the ONE primitive behind every
  webview Apply/Refresh pair (settings sections, frost/holiday/overheat
  panels, the credentials section, the ATA group widget) — never
  re-derive its invariant at a call site. The gate also freezes the gated
  fieldsets while a request is in flight (container `disabled` +
  `aria-busy`, so a control's own domain `disabled` survives the thaw):
  every success path rewrites the fields, so a mid-flight edit would be
  silently clobbered — pass every region the arming source reads through
  `fieldsetElements`. Arming comes from exactly ONE source, exclusive by
  type: baseline mode (`serialize`, a pure snapshot diffed against the
  saved baseline) or predicate mode (`isActionable`, for wire protocols
  that cannot express every form divergence — an emptied field means "no
  instruction" and is omitted from the request — with no baseline to
  retain stale form state); the ATA group widget arms through its body
  builder this way, and the credentials section arms only when both
  fields are filled (its Reset button rides the gate as a Refresh —
  greyed by busy alone; in predicate mode `markSaved` only re-evaluates).
  A baseline `serialize` must stay a PURE form snapshot, never a
  request-body builder
  (those filter null deltas out and desync the pristine check — the
  historical heatzy bug), and disabled greying styles
  `[class*='homey-button']:disabled` generically, never a per-class list
  (a class list silently missed renamed buttons).
  The kit's own suite locks the behavior — a change to the gate is a kit
  release, adopted here by an exact-pin bump.
- The credentials prompt is for accounts IN USE only (#1608): an
  account with no paired device never takes the credentials form nor
  keeps the settings panel open — residual credentials on it are
  nothing to fix, the same rule that gates the session-lost timeline
  notification (a form offered for an unused account is where a user
  types the wrong password). Among the accounts in use, signed-out
  outranks incomplete (missing half the credential pair), which
  outranks EMPTY (signed in, its listed registry holding no unit at
  all): the first stopped serving devices, the second still does, and
  the third is explained by the hint under the picker. An account that
  is signed in, LISTS units and has none of them added takes no
  attention either: it is in order, and the no-device hint in the
  device-settings area (below) says where pairing starts.
- The empty-account hints (46.12.0) appear only in the account's OWN
  contexts, never globally, so a user of one platform never reads about
  the other's account: that dialect's pairing (`list_devices` throws
  `pair.accountEmpty.<api>`, which Homey shows in place of the empty
  list), that dialect's selection on the settings page (the
  `empty_account` hint, and the post-login alert that outranks the
  device check's "add a device"), and the Classic tiles
  (`classicAccountEmpty`, below). All three read
  `isAccountEmpty(api)` on the app: listed (`isRegistryListed`) and
  empty. A Classic account emptied that way is the signature of the
  move to MELCloud Home, which every hint names; the wording stays "no
  unit the app can read", because a listing whose every entry the
  library dropped empties the registry too.
- The no-device hints follow the same scoping for the opposite
  condition: an account signed in and LISTING units, none of which is
  added to Homey. On the settings page a sign-in to such an account
  alerts `settings.devices.none.<api>` on BOTH dialects (until then the
  Classic path filled the zone panel and said nothing, the Home path
  alerted a dialect-blind "add a device"); the stale-list and
  empty-account alerts outrank it in `#postLoginMessage`, each
  explaining why there is nothing to add, and the one `NoDeviceError`
  class carries the message, keyed by account — the boot validation
  catches it to keep the Classic session valid, since an account with
  nothing to show is not an auth failure. Page open never alerts:
  the `unpaired_accounts` hint inside the "All device settings"
  fieldset renders one line per such account (signed in, not empty,
  no paired device of its own prefix), refreshed at boot, after a
  sign-in and after a sign-out, and never for a signed-out or an
  emptied account. BOTH settings-page hints are re-judged once more on
  the app's `accountupdate` realtime, pushed by the unit-count change
  gate (`#logUnitCounts`, the registry-sync bullet below) — on a count
  change only, never per sync: the page re-probes
  `/sessions/:api/empty` for both accounts and `/settings/devices`
  (where the devices are), then re-renders the two hints and the
  attention/collapse state exactly as at boot, alerting nothing (a
  failed probe reads as not empty / no change) and never touching the
  credentials fields. Without the push, a page opened before the
  restored session's first sync landed probed an UNLISTED registry
  (not empty by definition) and, with no paired device, no
  `deviceupdate` would ever have refreshed it: the empty-account hint
  could never appear, and the no-device hint that stood in could
  never swap out. The same push lives in com.heatzy, for its own hints.
  A signed-in account the page holds NO zone of is read again on it too
  (`#fillMissingZones`, 46.22.1): melcloud-api 63.0.0 answers a stored
  MELCloud Home session before its first listing, where the page used to
  wait for that listing, so a page opened on an app that had just
  restarted kept an empty picker until it was reopened (seen on a real
  Homey, no Home zone for about three seconds; Classic had always been
  so). An account whose zones the page holds is NEVER read again: a first
  draft did, and an app restarting under an open page, its registries
  empty for that moment, emptied the picker and lost the user's edits.
  Both routes read the registries, so nothing is asked of MELCloud. The
  zone picked stays picked, unless the late list makes its building a
  house both accounts share: the selection follows it there and the
  panels read the house, the target having changed. A session lost for
  good reaches the page by a push of its own, `sessionlost` with the
  account's name (`#announceSessionLost`, once the loss is no longer
  stale, paired device or not): the page held that account signed in
  until it was reopened, its form folded. It treats the loss as the
  sign-out it is (`#onLogOut`: zones dropped, hints and visibility
  re-judged) and turns a FOLDED form to the account that needs
  attention, as at boot (`reopenOn`); an open form keeps its account and
  what is typed in it, unless no account in use is left to fix, which
  folds it as any re-judgement does. The page reads nothing back on that
  push, by design: `isAuthenticated()` is false for a Classic session
  still being restored, so a re-read of `/sessions/:api` on any account
  push would sign out, on the page, an account that is merely starting.
  The counterpart, `sessionrestored`, says the account is signed in
  again, by a retry of the app or a sign-in made elsewhere
  (`#notifySessionRestored`, sent whether or not the loss earned a
  notification): the page takes it at its word and reads back what it had
  dropped, as on `accountupdate`. Without it the page would hold signed
  out, until it was reopened, an account that works again. Pairing
  carries the mirror hint: a credential
  refusal (`AuthenticationError`) on a driver the app judges
  misdirected (`isPairingMisdirected(api)`, the ONE place the rule
  lives: this account holds no paired device of its own prefix while
  the OTHER account is signed in and lists units — listed and
  non-empty) throws `pair.rejected.<api>` from the login handler —
  Athom documents that a thrown Error's message is shown in the
  wizard — because the wizard was most likely opened on the wrong
  dialect's driver. An account with a paired device is in use whatever
  the other lists, so a lost session or a mistyped password on it, and
  every repair (the device under repair is its own), keep the plain
  refusal, `false`, which Homey words itself as wrong credentials; the
  `RegistrySyncError` leg is untouched. A sign-in MELCloud did NOT judge
  never answers `false`: blocked for a while after too many attempts, or
  left without an answer, it throws the sentence the settings page shows
  too (`describeUnjudgedSignIn`, `lib/unjudged-sign-in.mts`). Until
  2026-12-22 the first read as wrong credentials in the wizard, and the
  second as a line of the network stack, in English, in both places. The
  technical reason is in the log, on the library's line
  (`Sign-in did not complete:`). Every one of these texts names
  its own dialect's driver prefix verbatim (`[Classic]`/`[Home]`) and
  never the other's, which the suites pin per locale
  (`tests/locales.ts`).
- The error history (settings page) lists on the click only — a read at
  boot held first paint and raised its alert unprompted (45.2.3) — and
  its "since" field always states what the list covers: it opens on the
  default range (30 days, the library's `period` 29, from the phone's
  `Temporal.Now`), holds no day past today, and fills back to the
  default when "Show" finds it cleared. "Show" replaces the list,
  "Previous month" appends the window before the listed one and moves
  the field back to its start, and the whole section freezes
  (`disabled` + `aria-busy`) while a read runs; a failed read leaves
  the list as it was. The one summary line is worded by
  `Intl.PluralRules` on the page language, so each locale's
  `settings.errorLog.summary` carries every CLDR category its language
  gives a count — `two`/`few`/`many` in Arabic, `few`/`many` in Polish
  and Russian, `many` for the Romance millions — and never fewer than
  English's `one`/`other`, which the typed locale map requires of every
  language, Korean's unused `one` included; an empty range reads its
  own sentence (`empty`). The suite pins each locale against the
  runtime's rules. Which entries a page holds is the library's rule on
  both accounts (melcloud-api 60.9.0): the Classic wire windows its
  own, and the Home entries, which each unit answers as one log, are
  filed by `isWithinErrorLogWindow` against the page's start and the
  query's `to`, their day read in the Homey's time zone. The route
  takes `from`, `period` and `to` and no `offset`: every page since
  2023 pinned `from`, where the library ignores an offset, so a page is
  the newest (no `to`) or a chained one — the two shapes whose end the
  query itself states, which an offset page's does not.
- Settings-CSS sharing — VERDICT (2026-08, after the `./dom` adoption):
  the cascade fixes STAY LOCAL, in all three apps. Two independent
  reasons, either sufficient. (1) The kit ships no stylesheet and
  exports no CSS entry (`.`, `./dom`, `./manifest`, `./node`,
  `./settings`, `./testing`, `./types`, `./webview`, `./widget` — all
  JS): sharing them would mean inventing a CSS delivery path, and since
  webviews load plain `<link>` tags from the packaged app, each app's
  `bundle.mts` would have to copy the file into `.homeybuild` at
  package time. That is a new packaging contract, not a 15-line move.
  (2) Only about a third of the file is generic by construction — the
  rules encoding a kit or SDK contract rather than app design:
  `body fieldset[hidden]`, the `.homey-form-group` checkbox-set restack
  and its sibling margin, `[class*='homey-button']:disabled`, the
  `busy-scope` pair and the `fieldset[disabled]` pair (the dirty-gate
  freeze contract), plus the `:indeterminate` checkmark. The rest is
  this app's own: the zone select, the error-log table, the
  `datetime-local` holiday inputs, the credentials summary and its
  reset button. A shared file would therefore carry a minority of the
  lines while adding a delivery mechanism to three apps. Revisit only
  if the kit gains a stylesheet export for other reasons — never as a
  standalone refactor.
- The injected sheet resets `fieldset.homey-form-checkbox-set` /
  `-radio-set` with `all: unset`, which leaves `display: inline` — and
  WebKit renders inline fieldsets atomically, so SIBLING sets tile side
  by side (the 45.7.5 settings regression; a single set per section had
  hidden it for years). `settings/index.css` restacks them with a
  higher-specificity block rule. That is the general rule for ANY own
  rule that must beat the injected sheet. `homey.js` APPENDS that sheet
  to the head once the page has loaded, after the page's own, so a tie
  goes to Homey and an own rule holds only by weighing more. The sheet
  is in no package, but it can be read off a Homey
  (`homey api raw --path /manager/webserver/assets/css/homey.css`, then
  the six partials it imports; read 2026-12-23): its form controls sit
  at (0,1,1) (`select.homey-form-select`, `fieldset.homey-form-fieldset`,
  each opening on `all: unset`), its button colours at (0,2,0)
  (`[class*='homey-button'][class*='-primary']` sets
  `--homey-button-background`), and its heaviest rules at (0,2,1):
  `fieldset.homey-form-fieldset > :first-child` and `> :last-child` zero
  the outer margin, and a select's `:hover`, `:active` and `:focus` set
  its `box-shadow`. So the own rule needs an ancestor selector —
  `body fieldset[hidden]`, `body fieldset[disabled]`,
  `body fieldset.busy-scope`, the `.homey-form-group` restack — never a
  bare (0,1,1) form. No selector names an id any more
  (`css/selector-complexity`, configs 10.2.0), which used to win by
  weight alone: a rule chains the Homey class its element carries
  (`.homey-form-select.zone-picker`) or names the Homey container above
  it (`.homey-form-fieldset .account-hint`), never one class alone, and
  a rule of that weight, (0,2,0), that sets a block margin must not sit
  on the first or the last child of a `fieldset.homey-form-fieldset`.
  Before the sheet was read, a probe stood in for it with a hostile rule
  at (0,1,1) on every element, first then last: in WebKit, 2026-12-22,
  no computed value of the five app pages moved with the ids gone, where
  the one-class spelling lost 130. Read against the real sheet, every
  converted rule of the settings page outweighs every rule that sets the
  same property on its element. The widgets' sheet is not served at that
  address and was not read. Any markup change that multiplies
  `homey-form-*` elements needs an on-device cold-open check: the
  injected sheet's resets make untested combinations render arbitrarily.
- Homey Energy counts a metered device from its meter and from nothing
  else — measured on a Homey Pro (2026-11: the day reports of
  2026-10-22 to 11-11, firmware 13.5.3 to 13.5.5-rc, 456 device-days, no
  exception; older week reports credit less than the meter's change in
  3 of 126 device-weeks, never more), and what report 2acb0764 turned
  on.
  For a device with `meter_power` and no `energy` object in its manifest
  (no driver here declares one), a period's consumption is the net
  change of `meter_power` between the local midnights, credited to the
  HOUR OF THE WRITE: `measure_power` is not integrated, a sub-capability
  such as `meter_power.daily` is not read, and a meter that does not
  move is 0 kWh however much the unit draws. The mobile app's Top
  Consumers then ranks only the devices above zero (read from the
  Android bundle 10.1.4, not observed on a phone): a unit at 0 keeps an
  unranked '— kWh' row under 'Show all' and loses its place on the
  card, which a user reports as the device vanishing from the Energy
  tab. So every energy driver owes Homey a `meter_power` that moves on
  each day the unit consumed: the Home drivers write theirs hourly from
  a persisted cursor, the Classic ones once a night (the scheduling
  bullet under Driver conventions) — which is also why a Classic day
  reaches Energy the night after, as one bar. The day report is
  `GET /api/manager/energy/report/day?date=YYYY-MM-DD`
  (`electricity.devices.consumed[deviceId]` is
  `{ name, total, period, price }`), readable through `homey api raw`.

## Driver conventions

- A device line names the unit by its MELCLOUD ID, never by its name
  (2026-11-23). `BaseMELCloudDevice` overrides `log` and `error` to
  prefix every line with `this.id`, the id the SDK's own lines carry
  (`ATA unit 123 …`, the `DeviceID` of a request), so the two read
  together and Homey's own `[Device:<uuid>]` prefix is mapped to it on
  every line. The prefix was `getName()` until then: the name is what
  its owner typed, and a diagnostic report pasted into a public issue
  reproduces every device line (a report of that day carried one beside
  the account holder's own name, which the SDK blanked in 62.3.0).
  Nothing a user typed goes into a log line: a name is for a message
  shown to that user (`errors.shutdownDisabled` lists the units it
  refuses by name, in the widget), never for the log.
- Driver ids are a store compat contract: Home drivers are namespaced
  `home-*`, Classic ids are bare — and that prefix IS the API
  membership rule. `app.mts` (`toApi`, behind `#getPairedDevices` —
  the session-lost gate and the unit-count log line) and the settings
  page (its own `toApi`) both derive an id's API from it; no list of
  driver ids per API exists anywhere, so a new driver joins its API by
  its id alone. Only the extension link keeps an explicit pair
  (`ATA_DRIVER_IDS`), because it targets the two air-to-air drivers
  specifically.
- Each API side has an intermediate driver/device base under `drivers/`
  (`classic-driver`/`classic-device`, `home-driver`/`home-device`):
  shared behavior lives there (or in the `base-*` classes when both
  sides share it); type-specific classes hold only converters,
  capability policies, and manifests.
- Energy reports are wired as ONE nullable bundle per device
  (`energyReports: { create, regular, total } | null` on
  `BaseMELCloudDevice`): a device reports with both cadences or not at
  all (the ERV keeps `null`), so a factory without its configs cannot
  exist. The Home side has ONE report class, `HomeEnergyReport`, taking a
  per-type `HomeEnergyStrategy` object (`ATA_ENERGY_STRATEGY` /
  `ATW_ENERGY_STRATEGY`, both in `home-report.mts`) — not a subclass per
  type on top of it. A report owns BOTH ends of its timer through
  `homey.setTimeout`/`clearTimeout` and logs its next run itself; the
  device exposes no timer facility. The Classic COP split (`…Consumed`
  tags vs the rest) happens where COP is computed, in `classic-report`,
  from the tags the report already holds — the driver precomputes
  nothing.
- The Home reports are built on HOUR buckets, the finest grain the
  MELCloud Home wire has served since 2026-11-20, around noon UTC. That
  day MELCloud stopped answering the minute-grained telemetry the
  reports had read since their first release, and every energy read of
  every Home unit failed: a frozen `meter_power`, no power, no daily
  figure, the energy-reports warning on every Home tile (46.18.1;
  melcloud-api 62.0.0 and its CLAUDE.md hold the wire's side). One
  `getEnergySeries` read per run answers every direction the unit
  reports, each bucket stamped with its start. The day's figures sum
  the buckets that start in the local day, the one in progress
  included. Power is an average over whole buckets, the wire having no
  live power: an air-to-air counter moves in 100 Wh steps, which make
  anything finer than a couple of hours noise, so its reading is the
  mean of the last two CLOSED hours; an air-to-water unit's hour grows
  by the minute, so its reading is the last closed hour and what has
  elapsed of the current one, over that span — the hour in progress
  being read off the buckets themselves, which start on the unit's own
  clock and not on a round UTC hour everywhere.
  A lifetime total counts a bucket once it has closed and stood four
  minutes more, an hour and four minutes after its start
  (`SETTLED_BUCKET_AGE`). A closed bucket has read final from its close
  on — watched around one close on 2026-11-21, and the public record
  says the same of an air-to-water unit over a day (melcloud-api's
  CLAUDE.md holds both) — and four minutes are what counts the hour
  that has just closed at the report's own slot, five past: the meter
  trails the clock by five minutes to an hour and ten, as it did on
  minute buckets. A meter found short of the MELCloud app's own figures
  puts that margin in question first. The cursor is a watermark over
  bucket STARTS, every bucket that started before it being counted, so
  two runs in a row meet on it without counting an hour twice or
  skipping one. Runs that OVERLAP take turns (`#applyTotalsInTurn`,
  each waiting for the one before it): a settings change starts a run
  while a timer's is in flight, and the later one, fetching from a
  watermark the earlier was about to move, counted that window twice
  (found in review, before any release; the engine it replaced read
  the watermark and the total at once, and could not). Downtime is
  caught up a week per run (`CATCH_UP`): a read costs one request per
  day of its window, and a window left to grow could fail, and grow,
  for good. The outage itself is recovered that way, the cursors having
  stood still since the 20th. A watermark older than the wire's three
  months starts ninety days back (`RETENTION`): what lies before it is
  gone, and a meter walking up to the present a week per run, through
  windows the wire may refuse, would stand still on the first it did.
  A cursor written by 46.18.0 or earlier meant "counted up to this
  minute": the hour bucket that holds it is skipped at the first run,
  a few minutes of one hour, once — the side to err on, a meter never
  inventing energy (the order of the two store writes says the same).
  An air-to-air bucket is a UTC hour whatever the zone: where the
  clock sits a half or three quarters of an hour off UTC, the day's
  figure opens on the first hour that starts in the day.
- A report's schedule obeys two rules, both `ScheduledEnergyReport`'s
  (`base-report.mts`) and both from report 2acb0764 (2026-11, a Classic
  air-to-air unit "disappearing from the Energy tab until the app is
  restarted"). (1) SPREAD — every config declares the window its slot is
  spread over (`spread`, required by the type), and each device takes
  its own instant in it, a hash of its id: the same at every run,
  different from one device to the next. The slots are aligned on the
  device's own grid (the clock minus its offset), so an hourly or a
  daily report keeps its period whatever the offset and however long a
  fetch takes; the five-minute one runs five minutes after its last
  fetch ended, on its own second of the minute. 45.5.0's wall-clock
  anchoring had put every install of the app on the same millisecond
  (the `setInterval` it replaced left each device its first fetch's
  duration past the slot), and on those instants MELCloud answered some
  reads with a 500 or a 502 at every hh:05 (melcloud-api's CLAUDE.md,
  2026-10-21) and left Classic reads unanswered for minutes from 00:05
  UK time — 01:05 in Central Europe, the Classic totals' slot until
  46.16.0, where the owner's Homey shows the nightly total writing on
  almost no night from mid-July on. The loss has TWO onsets there, and
  the anchoring is the second (that Homey's Insights of `meter_power`,
  five units, 2026-01-24 to 11-11; a bucket is a time-weighted mean on
  a five-second grid, so a single write is timed to five seconds).
  Until 2026-04-12 the SDK's client had no time limit (none from
  17.9.0, the SDK of June 2025, to 23.3.3), and a slow answer was a
  late write: 250 single writes in 79 nights, 82 of them more than 35 s
  after 01:05:00 and up to 190 s, no read provably lost. With the
  client's 30 s per request (SDK 24.0.0, taken that day) and fetch's
  10 s to connect (in the app by 04-18) a slow answer is a lost read:
  nothing lands later than 45 s, and from 04-25 to 07-12 a read is
  provably lost on 24 of 84 nights, one unit of a linked group stepping
  while its sibling stays flat. With 45.5.0 (2026-07-17) the 01:05
  write shows on one night in 95. Whether the fleet causes those or
  only runs into them is NOT known: a Homey firing two reads met the
  same silence, and the owner's eleven-read burst is answered in about
  half a second at hh:03 (twice) against 2.8 s at least at hh:05:00
  (twelve bursts, autumn 2026). Until 45.5.0 the exact slot was that
  Homey's GOOD instant — the first runs after a restart, sent at
  01:05:00.0, were written on 124 of 125 unit-nights, the runs the
  interval had left a few seconds later being the slow ones — which is
  what every install piling on one instant would look like from July
  on, and proves nothing. The spread is right either way. No
  window opens before the slot its report had, because each slot states
  a fact about MELCloud's data that must keep holding. (a) Five past
  the hour is a FLOOR: the figures of the hour that just closed are not
  there on the hour — the reason the reads left it in 2022 (on the
  hour, then xx:01, then xx:10: "refreshed after xx:05 and not after
  xx:01"; xx:05 is the slot since 2023). Nothing shows that refresh
  moving later: re-read later in the same hour, the figures were
  already final at hh:03 on 2026-10-27 and at hh:05 on 2026-10-21,
  eleven units each. So the hourly reports take hh:05 to hh:10 — the
  Home ones by symmetry, nothing measured tying their telemetry to five
  past — and the five-minute one its own minute. (b) The Classic
  nightly reads stay in the hour AFTER midnight's: a SUMMER- AND
  WINTER-TIME SAFETY, the owner's since 2023 (the air-to-water reads
  then moved from 00:10 to 01:10), kept on his word — the day MELCloud
  closes is not guaranteed to turn with the clocks. Inside that hour
  the totals (`CLASSIC_ENERGY_REPORT_TOTAL`) and the air-to-water daily
  figures both take 01:30 to 01:55, where they had 01:05 and 01:10: 25
  minutes past the :05 that fails, 10 before the next, short of the top
  of the hour where the clocks change. A slot is the earliest instant
  its figures can be trusted at, so it binds every period: a start-up
  fetch or a retry that runs before the slot in its period does not
  stand in for it, the slot still runs (one less than a minute ahead
  counts as reached, a timer being free to fire a few milliseconds
  early). The scheduler itself runs a daily report once per local day
  across a clock change — a slot the clocks skip an hour later on the
  clock, a full day after the last; one they repeat once, on its first
  pass when the previous night's run stood at its slot — which the
  Classic report suite pins for Paris and for London, whose clocks skip
  and repeat that very hour. No slot is armed behind the clock: where a
  clock change puts the next period's slot behind as well — Lord Howe
  Island's half hour, taken back at 02:00, sends an hour after 01:10 to
  01:40, whose five past is the 01:05 already gone — the run is a whole
  period away, off its slot for once (it was a negative delay: a fetch
  about every second until 01:30). The Chatham Islands' hour, taken
  back at a quarter to four, does the same to a run between 02:45 and
  03:00, so a retry or a start-up; no other zone does (every zone's
  changes of 2026 and 2027 scanned). The charts widget keeps the spread
  for the refresh of its daily charts, which waits for the same five
  past: each open widget draws its own instant in the five minutes
  that follow, once, when it loads, and adds hours until that instant
  is ahead, so that it is never armed behind the clock on those two
  nights either.
  (2) RETRY — a failed run is retried a
  quarter of an hour later, twice as long after each further
  consecutive failure up to four hours, and only while that comes
  sooner than the cadence; an applied or a skipped run re-anchors on
  the cadence. Until then a failed daily run waited a day: for a
  Classic unit that was a flat `meter_power`, a day at 0 kWh in Homey
  Energy (the platform gotcha above). The streak ends only on a
  success: an outage costs an hourly report two extra fetches in all, a
  daily one nine a day at most (five a day once the retry has reached
  its ceiling), the five-minute one none — each request of a fetch
  being tried up to five times under the SDK's own retry (a fetch is
  one request on Classic and one per day of its window on Home: one for
  most runs, two around a midnight, up to eight when a total catches up
  a week).
  The four-hour ceiling is what brings a daily report back within four
  hours of a long outage's end and retries a failure on a later night;
  its price is six fetches a day instead of one for a report that never
  succeeds. A timer's run arms the retry its OWN failure earned: two
  runs of one report can overlap (a settings change starts one while a
  timer's is in flight), and the shared count may have moved by the
  time it arms; a `start()` that fails beside a pending timer arms
  nothing and waits for that timer, its failure counting in the streak.
  Overlapping runs leave ONE timer chain all the same: every
  `unschedule()` opens a new generation, a timer's run arms only in the
  one its timer was armed in, and a `start()` only in the one it began
  in and beside no timer. The handle alone could not tell a live timer
  from the fired one a run still holds, so a run whose fetch outlived
  an `unschedule()` and a restart armed a second chain — two fetches at
  every slot until the app restarted — and a device deleted during its
  start-up fetch kept a timer. The device closes its side of that one:
  a report started after the `unschedule()` would arm, so neither the
  deferred init (`#startReport`) nor a settings change still waiting on
  Homey (`#updateEnergyReportsOnSettings`) starts one once Homey has
  deleted or unloaded the device.
  Retrying is safe on both dialects: a Classic total re-reads MELCloud's
  lifetime figure, and a failed Home fetch leaves its cursor where it
  was (both report suites pin it). What neither rule changes: Classic
  consumption still reaches Homey Energy the night after, as one bar.
  Three cures were weighed and left, the owner's condition being that
  another method be CONFIRMED to work, and to work better, before it
  replaces one that does. (1) An hourly lifetime read is 23 more of
  the heaviest Classic request per unit per day (an air-to-air unit
  goes from 25 energy reads a day to 48, an air-to-water one from 2 to
  25): a lifetime read of a unit with history takes MELCloud 2.4 s at
  least and 2.7 s at the median, five times a regular one (owner's
  Homey, autumn 2026), and `/EnergyCost/Report` is the endpoint that
  MELCloud's per-account throttling of February 2024 kept blocked
  longest in the one public test of it, and that Home Assistant
  stopped calling then. The draft that made the air-to-air total
  hourly (#1766, 2026-11) was closed on that. (2) A meter run from the
  hourly figures needs MELCloud's daily and lifetime sums to agree,
  which the one measurement so far contradicts (12–18 % apart on a
  linked group, measured indirectly).
  (3) A meter fed from the listing costs no request, and is refused on
  the public record, nothing of it measured here. The listing's
  `CurrentEnergyConsumed` is two things under one name: on an
  air-to-water unit the instantaneous power in kW that `measure_power`
  reads (the only use this app ever made of it), on an air-to-air unit
  a counter in Wh that Home Assistant feeds its energy sensor from,
  through pymelcloud. That counter reads exactly 0 at times, is no
  lifetime figure by pymelcloud's own word, moves 3.3 to 7.7 times
  less than the report where MELCloud's energy correction is active
  (Home Assistant issue 110643, open since 2024, where the report read
  is the workaround given and this family's SDK the example cited),
  and on a multi-split Mitsubishi's manual has the outdoor unit's
  energy consolidated with one indoor unit. It is no fresher either:
  on the owner's linked groups the report's lifetime figure already
  moves by 0.1 kWh steps minutes apart.
- `capabilitiesOptions` blocks that are rigorously identical across the
  drivers defining them live in the `defaults` compose template;
  `melcloud_atw`'s labels are the reference (node-homey-lib wording).
  Template entries for capabilities a driver lacks are inert, but a
  capability another driver configures differently stays per-driver
  (e.g. `target_temperature`: ATA 10–31, ATW 10–30) — precedence would
  resolve the collision, relying on it is a trap. A SECOND template
  cannot carve out a subset either: template-over-template merging is
  shallow per top-level property (measured 2026-08-18 — an `ata`
  template's `capabilitiesOptions` erased every `defaults`-inherited
  entry), so a block shared by only some drivers stays duplicated in
  their compose files, pinned byte-identical by
  `tests/unit/driver-compose.test.ts` (the widget-styles twin pattern).
- `measure_signal_strength` is never a default capability, on any
  driver: it stays manifest-declared but opt-in through the shared
  `options` settings group. That rule is structural, not per-driver:
  `withoutOptInCapabilities` (`lib/opt-in-capabilities.mts`) filters it
  at the two default-capability consumers (pairing details in both
  `toDeviceDetails`, init reconciliation in `#setCapabilities`), so
  `getRequiredCapabilities` implementations return their raw lists.
- The power-gated `thermostat_mode` read converters stay per-driver by
  verdict (2026-08): two lines each, the destructured fields and enum
  hops differ per dialect, and the inverse off-handling lives in the
  base listener — a shared factory would outweigh the duplication.
- The Home ATA read tables' composed bijections stay as written, by
  verdict (2026-08): the four double-hop reads
  (`horizontalFromDevice[horizontalToClassic[…]]` and kin) compose ONLY
  published bijections with the app's `invertEnum` tables. Routing them
  through `toClassicAtaGroupState` would trade the enum hops for null
  handling of the group sentinels (its fields are nullable by group
  semantics), and a Classic-numbered read surface on the Home facades
  would mint a second neutral vocabulary — the exact move the
  ClassicGroupState precedent forbids. The ATW side already needs no
  conversion at all (the facades speak the normalized vocabularies).
- Zone types come from the library: `types/zone.mts` keeps only the
  app's routing shapes (`DeviceGroup`, `DeviceOrZoneData`, `ZoneData`);
  `HomeBuildingZone`/`HomeDeviceZone` — and the cross-dialect
  `FlatZone` union — are melcloud-api's, imported type-only (erased,
  so webview bundles never touch the barrel). A second ATW zone is a
  nullable read (`facade.zone2`), never a type guard: `hasClassicZone2`
  died with melcloud-api 51.0.0.
- Home drivers only ship surfaces the MELCloud Home app itself exposes,
  even when the API facade can read more — no outdoor temperature on
  Home ATW (not in the app UI). A temperature the wire does not carry
  reads `null` since melcloud-api 64.0.0, which clears the Homey value; it
  read 0 °C until then.
  Forced hot water IS app-exposed (the DHW tab's auto/heat-now toggle,
  write path live-verified), and so are the per-zone states: the app
  displays them as a projection of the top-level `OperationMode`
  (live-observed: a legionella cycle shows the zone idle), which is
  exactly what `operationalStateZone1/2` derive API-side — the Classic
  flag refinements do not exist on the Home wire.
- `isAuthenticated()` on the Home API answers "can this session serve
  requests", never "is there an identity" (melcloud-api ≥ 52.0.0): an
  account with no MELCloud Home home settles authenticated with
  `user`/`context` null and an empty registry. Pairing routes on that
  answer — such an account gets the device list, not the login form,
  which is correct: its session is valid and simply has nothing to
  offer, which the list then explains (`pair.accountEmpty.home`).
  Anything deriving a name or email from `getUser()` must handle the
  `null`. Since melcloud-api 63.0.0 the answer is `true` as soon as a
  session's tokens are stored, before `/context` has named anyone, as
  MELCloud Classic always read over its context key. `isRegistryListed`
  therefore no longer leans on that reading to drop a listing a sign-out
  wiped: the app forgets the listing itself (`forgetListing`) whenever a
  session ends or is replaced, at the settings page's sign-out and
  sign-in and at the sign-in of the pairing and repair wizards. The
  independent review of 2026-12-21 had the account read listed and EMPTY
  over the wiped registry while the new sign-in's listing was in flight,
  and until a later sync when that listing failed. Pairing shows the
  device list over such a session, empty until its first sync lands, and
  the settings page's `GET /sessions/home` (`ensureAuthenticated()`)
  answers `true` at once over a session that stands, with no request to
  MELCloud.
- A rejection from `authenticate()` is NOT necessarily a credential
  rejection, and the TYPE is the arbiter. The library ENFORCES a
  registry sync after the server accepted the sign-in, and since
  melcloud-api 55.0.0 that failure arrives wrapped as
  `RegistrySyncError` (the sync's own error on `cause`); a refused
  credential is never wrapped — it stays `AuthenticationError`. So
  both entry points classify by `instanceof RegistrySyncError`: the
  app-API handler (`api.mts`) answers `isDeviceListStale: true`
  rather than rejecting, the pairing handler
  (`drivers/base-driver.mts`) continues to the device list, and
  ANYTHING else is a login failure (a refused credential answers
  false, or throws `pair.rejected.<api>` when the OTHER account lists
  units — the no-device hints, above). The credential rejection is keyed
  PER API (`settings.authenticate.rejected.{classic,home}`, the
  `notifications.sessionRestored.*` shape, `__name__` still the display
  name) so the alert can say how to switch: until 46.11.0 the API
  selector defaulted to Classic, so a MELCloud Home account left on it
  was told to select Home (#1699); since 46.11.0 a fresh install opens
  on Home, an install with an account opens on the account in use
  (devices, else saved credentials) or on the one needing attention,
  and the Home leg adds that a
  Sign in with Apple/Google account has no password this app can use.
  Each leg names the site where its account signs in by hand, since
  #1820: a user sure of a password MELCloud Home had refused six times
  had nothing to tell the app's fault from the account's —
  "Home"/"Classic" stay verbatim in all 13 locales because the option
  labels are language-neutral. Neither consults
  `isAuthenticated()` — the retired judge-by-the-session heuristic
  (54.0.0's era) had a CONFIRMED false positive: a transport failure
  during the sign-in round-trip over a PRE-EXISTING live session (a
  user switching accounts; `ClientLogin3` answering 500 over a stale
  key) read "signed in, stale list" while the new credentials were
  never accepted. Degrading is not the same as going silent: the
  settings page still ALERTS the failed refresh from its post-login
  re-check (`#onLogin`), where that warning outranks the device
  check's own "add a device" — an unrefreshed list is WHY the list
  came back empty. Treating every rejection as a credential failure
  (46.7.0 and earlier) stranded a signed-in user on the login form,
  and their next click re-hammered `/Login/ClientLogin3`, the endpoint
  MELCloud throttles hardest (`ErrorId 6`) — the library's login
  backoff arms around the sign-in itself, NOT around the enforced
  sync, so nothing local slowed the retries.
- The API-level sync callback keeps its defaulted parameter
  (`#onSync = async ({ ids, type } = {}) =>`, `app.mts`): since
  api-core 1.3.0 a bare `@syncDevices()` cycle notifies `undefined`
  where it used to pass `{ type: undefined }`, and a bare notify would
  otherwise destructure `undefined` and throw. That default is
  load-bearing; api-core 1.3.0 survived melcloud-api's 57.0.0 revert,
  so the fact stands.
- The per-account wrapper around it (`#onRegistrySync`) logs ONE line
  per change of the pair it can see, the first sync included and
  identical counts never again:
  `MELCloud Classic: 1 unit listed, 0 added in Homey` (the
  `API_DISPLAY_NAMES` of `lib/constants.mts`, singular and plural
  handled, never JSON). The reason is the
  diagnostic report: it omits list bodies over 4 KiB, so this line is
  the only trace of how many units an account lists against how many
  Homey holds of it. `added` counts the devices of the drivers of that
  account's prefix (`toApi`), the rule `#hasPairedDevices` shares, and
  only once `homey.ready()` resolved: the restored session's first sync
  lands during `App#onInit`, when `getDrivers()` exposes nothing, and a
  report filed right after a restart must open on the real count. The
  wait runs detached from the sync callback (the library awaits it),
  and the dedupe folds the syncs queued meanwhile into one line. The
  same change gate pushes the `accountupdate` realtime the settings
  page's account hints listen to (the no-device hints bullet above):
  one event per line written — never a poke per sync —, so an open
  page hears the restored session's first sync land, and a device
  paired while it is open. Both widgets hear it too, for the lists
  their pickers are filled from (the late-list bullet under "Widgets").
- Home drivers compute capabilities per device from the facade — at
  pairing (`toDeviceDetails`) and again at device init
  (`getRequiredCapabilities`). `isOwner` gates NOTHING, on any driver:
  the MELCloud Home app hides the ATW power toggle and precise zone
  modes from guests, but the BFF enforces no owner/guest distinction —
  guest `curve` write and a full guest power round-trip were both
  `/context`-readback-verified (2026-07-14, via local
  probe scripts under melcloud-api's gitignored `scripts/` — research
  artifacts, not in any clone),
  as were the guest ATA writes earlier. App-UI narrowing is NOT a
  permission: only server-verified behavior gates capabilities.
- New FTC vocabulary must never crash a sync — and that tolerance lives
  in melcloud-api, not here, on BOTH dialects since 55.2.0: the ATW
  facade getters normalize the wire dialect (`HomeAtwZoneMode`,
  `operationalState` — Classic's derives the same vocabulary from its
  numeric `OperationMode`), degrading unknown zone modes to the room
  modes and an out-of-vocabulary top-level state to `null`, which the
  drivers pass through to CLEAR the Homey value (the tile shows no
  state) rather than crash. The app-side converters are plain field
  picks; the last wire-number table (`operationModeStateFromDevice`)
  died with the 55.2.0 adoption. The state stored as `defrost` is the
  FREEZE STAT, the frost protection of the installation (melcloud-api
  64.0.0 names it so, its CLAUDE.md holds the proofs): the id stays, flows
  have it stored, and its title says "Freeze protection" in the thirteen
  languages, the history charts' own word
  (`tests/unit/operational-state-labels.test.ts`). It said "Defrost" until
  #1803 waited there, on a MELCloud Home Ecodan, for a defrost that no
  unit shows. A defrost cycle is `alarm_generic.defrost`, MELCloud
  Classic's `DefrostMode`; MELCloud Home reports none. The same boundary
  rule covers the
  other library-anchored instants the drivers read off the facades —
  `hotWater.lastLegionellaActivationEpochMs` (the year-1 "never ran"
  sentinel and garbage read `null`, shown as the shared em-dash
  marker) and the error log's `atEpochMs`/`clearedAtEpochMs` — and the
  Home energy decode (`getEnergySeries`: hour buckets, their starts as
  epoch-ms instants, kWh whatever the type): the app never re-derives
  an instant or a unit from a wall-clock wire string.
- Two warning verbs on `BaseMELCloudDevice`, chosen by the condition's
  LIFETIME. `setWarning` is the transient TOAST for one-shot errors (a
  failed write, a refused setting): it shows the message and resets in
  the same call, so the tile is never permanently flagged — the reset is
  intentional, do not "fix" it. `holdWarning(reason)`/
  `releaseWarning(reason)` serve a LASTING condition a periodic pass
  detects every time and whose end it detects too. The reasons are a
  closed set keyed by REASON, not by message (`HeldWarningReason`, the
  `HELD_WARNINGS` table in `base-device.mts`, each with its locale key,
  in PRIORITY order): a device has ONE bubble, so it shows the
  highest-priority held reason, and releasing one reason never clears
  another — it uncovers the next. `unreadable` outranks the energy
  reports (an unreadable unit explains everything else), its Classic
  twin `classicAccountEmpty` outranks it (the same condition, worded
  for an account that lists no unit at all, never held beside it), and
  each of a
  device's two report instances holds its OWN reason
  (`regularEnergyReports`/`totalEnergyReports`, one wording,
  `errors.energyReportsFailing`), because they fetch and fail
  independently — one recovering must not clear the bubble the other
  still earns (the single-slot 46.8.0 design would have). Re-holding a
  reason already held is a no-op (the verb answers false); a reason
  hidden behind a higher one, or sharing its wording, is recorded
  without IPC. Today's conditions: (1)
  `unreadable` — an id the registry no longer holds, on BOTH
  dialects — on Home an entry the strict `/context` parse refused, on
  either a unit removed from the MELCloud account or a registry rebuilt
  on logout — reached through TWO entry
  points: a cached facade throwing `EntityNotFoundError` on a read in
  `syncFromDevice`, and, when no facade was ever cached — a prune that
  outlived an app restart, a unit never cached —, the facade lookup in
  `ensureDevice` failing with the kit's `NotFoundError` on a LISTED
  registry, empty included: the hold stays until the first sync that
  reads the unit again, with no threshold either way (a one-minute
  bubble is honest, and an entry flapping in and out of the registry is
  a wire fact for the SDK's drift streak to log, not something to hide).
  Neither error names the cause (and only the facade's names the id —
  the device name prefixes the log line either way), so the text is
  dialect- and cause-neutral ("MELCloud no longer lists this unit, or
  sends data for it that the app cannot read…") and points at the
  diagnostic log, which the sync feeds ONCE per transition — 'Unit
  unreadable, warning held:' with the error on the hold, 'Unit readable
  again, warning released' on the release, never per sync: the SDK
  prunes in silence, and a unit gone from the account would otherwise
  leave no trace there. When the whole account lists no unit at all,
  a Classic tile holds `classicAccountEmpty` instead (the device's
  `emptyAccountReason`), which names the move to MELCloud Home; a Home
  tile keeps `unreadable`, since a strict `/context` parse refusing
  every entry empties a Home registry too. The hold follows the
  account: the new wording is held before the old one is released, so
  a change costs one IPC call, and the release lifts whichever is held,
  with the same one closing line. (2) The energy reports —
  `ScheduledEnergyReport`
  holds its reason from the THIRD consecutive failed run (one failed
  fetch is noise; retries count as runs, so that is about fifty minutes
  into a failure for the hourly and daily reports, ten for the
  five-minute one when its failures are quick — until 46.16.0 a daily
  report took two days from its first failed run to say so) and
  releases it on the first
  success, calling the verbs on every run past the threshold (the device
  de-duplicates, and a failed IPC is retried by the next run) and
  logging each transition once, per mode ('regular energy report
  failing, warning held' / '… recovered, warning released'). Until
  46.9.0 the report reached `setWarning` through its structural
  `ReportDevice` interface, so its lasting warning was a flash
  (#1696) — a report never toasts.
  The toast resets to the HELD message (the shown reason's), never to a
  bare `null`, so a write failing on an unreadable unit cannot wipe the
  explanation off the tile. The pair is IPC-safe (a failed call is
  logged and left unrecorded, so the next pass retries); the toast is
  not, by design. Availability is a third, separate channel:
  `setUnavailable` greys the tile and is fed by the facades'
  `isAvailable` contract alone (the doctrine on `syncAvailability`). The
  boot race in `ensureDevice` (`NotFoundError` on a registry no sync
  has filled yet, expected for up to a minute after start) stays on the
  toast: it is not a prune. The arbiter between the two is
  `isRegistryListed(api)` on the app: neither registry carries a
  synced-yet flag, so the app records each account's first
  `onSyncComplete` (the library notifies only after a registry sync
  RESOLVED, never on a failed one) and reads the session at call time
  (a logout wipes the registry, and a cycle it raced still notifies
  over the wiped one). A listed registry is authoritative EMPTY
  INCLUDED, so an account whose only unit was pruned, or that moved to
  MELCloud Home, holds instead of toasting at every sync — the
  population arbiter it replaced (46.8.0–46.11.x) read both as the
  boot race.
- `unitError` (46.15.0) is the one held reason worded by the WIRE: a
  fault the unit itself reports — Classic `HasError` with MELCloud's own
  text in `ErrorMessages` (`E6 : …`, in the account's language), Home
  `isInError` with the code alone, the `ErrorCode` entry of its
  `/context` settings (`E6`; melcloud-api 60.7.0, which had answered
  `null` there until a faulted unit was read on 2026-11-18) — read
  through melcloud-api 60.5.0's `FaultAware` contract and rendered by `#renderHeldWarning`
  (`errors.unitError` with the `__fault__` tag, `errors.unitErrorUnworded`
  without). It outranks the energy reports and sits under `unreadable`.
  Why it exists: a diagnostic report of 2026-11-06 (log c6300a6a) showed
  a unit in `E6` for hours, `Offline: false`, echoing every setpoint
  write with `200` and the fault attached, while the tile said nothing
  and the user restarted the app — availability is the wrong contract
  for a fault, so nothing but this reason says it is the heat pump. It
  never touches availability — the 2026-07 class (#1479/#1481, the raw
  `Offline` flag greying healthy tiles) is pinned in the Home suite: a
  faulted unit stays `setAvailable`, never `setUnavailable`. Measured
  before shipping: one hour of per-minute reads on 13 healthy units
  (three Classic, ten Home) never moved `HasError`, `ErrorCode`,
  `ErrorMessages` or `isInError`, while `Offline` flipped once — so the
  reason holds on the first faulted read, with no threshold. A rewording
  (another code) re-renders the bubble without a second hold
  (`#holdUnitFault`), and a failed update keeps the old wording on
  record so the next sync retries it (`#rewordUnitFault`); the fault is
  judged BEFORE the unreadable release (`#syncLastingConditions`), so a
  pruned unit coming back faulted lands on its fault in one IPC. The log
  gets the wording once per hold and once per rewording, and heatzy has
  no twin — its API carries no fault flag.
- Report 2026-11-23, a Classic unit greyed with "has not communicated
  with MELCloud for over 24 hours — check its Wi-Fi connection", read
  by its owner as "the wifi does not work": four sign-ins and two app
  restarts in thirteen minutes, for a unit whose energy history stops
  six months earlier. Not an app defect, and nothing in the message
  said so. The Classic listing stamps each unit's last communication
  (`LastTimeStamp`, the building's own wall clock), so the greyed tile
  now DATES it: `errors.unitStaleSince`, "has not communicated with
  MELCloud since 3 May 2026", the date spelled in the Homey's language
  by `formatLastCommunicationDate` (`lib/last-communication-date.mts`,
  date only, no zone applied: day-scale is all that stamp is safe for).
  A stamp that cannot be read, or the year-one placeholder of a unit
  that never communicated, keeps the undated `errors.unitStale`. Both
  accounts show the one message since 2026-12-22 (the owner's word): the
  base device words it (`unreachableMessage`) and each account's device
  answers since when (`unreachableSince`), Classic from that stamp, Home
  from the start of the disconnection the library keeps (the next
  bullet). That start is an instant, so its date and time are read in the
  Homey's zone (`formatCutOff`; the time because the message shows about
  an hour later, when the date alone would say today), and it is the
  first sync that read the unit cut off: a unit cut off before the app
  could see it is dated from there. The former Home wording,
  `errors.unitOffline`, is gone from the thirteen locales. The log's side
  is the SDK's: since 62.3.0 the first sync that reads a unit silent
  writes one ERROR line with the same stamp, which a report keeps far
  longer than its `log` lines.
- A MELCloud Home unit is greyed after an HOUR cut off since melcloud-api
  63.3.0 (the owner's word of 2026-12-22), a Classic one after a day: the
  SDK's CLAUDE.md holds why the two waits differ, and what is not known.
  Both waited a day until then, and a Home unit that the MELCloud Home app
  showed offline read available here, its tile showing the last value
  ASKED for and taking orders nobody received. "Available" on a Home tile
  therefore never means "connected": the setting below does.
- It stays greyed across a restart of the app since melcloud-api 63.2.0.
  Its wire says `isConnected: false` and never since when, so the wait is
  counted from the first sync that finds the unit cut off, a start the
  SDK kept in memory: each restart, an app update included, gave such a
  tile the whole wait of "available" again. The start is a setting now
  (`homeDisconnections`, a JSON object of instants by unit id, there
  only while a unit is cut off, whether Homey holds the unit or not), so
  `isAvailable` is right from the first sync, and that sync writes the
  SDK's line with the date: an ERROR once the wait is over. The way back
  needs nothing: on both accounts every sync calls `setAvailable` or
  `setUnavailable` from `isAvailable` (`syncAvailability`), so a unit
  MELCloud hears again is available at the next one, within a minute on
  Home and five on Classic.
- An order that a Classic unit does not receive SAYS SO (2026-12-22).
  MELCloud answers `200` to an order for a unit it has lost, and that
  answer dates the last contact, in UTC. Report of 2026-12-20: seven fan
  speeds asked in two minutes of a unit silent since the day before, seven
  `200`, and nothing on the tile. `reportOrder` (Classic's alone, called
  once an order has landed) reads that date through the SDK's
  `readAnsweredSilence`, over an hour old: a toast with the greyed tile's
  own sentence, the date and the time (`errors.unitStaleSince`,
  `formatCutOff`), and one ERROR line for a report. The tile stays
  AVAILABLE, on purpose: a device made unavailable refuses its Flows, and
  the day's wait stays what greys a Classic unit. Nothing is read around
  the write, and a group order from the widget says nothing, its answer
  carrying no date.
- Report 2026-11-23, "target temperature reverts to an old setting" on
  a Classic air-to-air unit. The log settled it: a Flow asked 16.4,
  then 16, 15.6 and 15.2, MELCloud accepted each write (200, the value
  echoed), and the read-back lines told the rest: 16.4 read back as
  18, 15.6 and 15.2 read back as 16, while 16 held. Reproduced the same day
  on a real unit: a setpoint BETWEEN two half degrees is accepted,
  listed as written until the unit communicates (8 min 18 s), then the
  unit's previous setpoint comes back; a half degree holds. MELCloud
  Home differs only in manner: the unit rounds by itself, about a
  minute later. Not a regression — nothing had ever rounded. The fix is
  the SDK's (melcloud-api 62.3.1, the rule being MELCloud's and not
  Homey's): every air-to-air setpoint leaves on the half degree, a unit's
  own within its mode's bounds, and that happens BEFORE the SDK decides whether
  anything changes. Three consequences here, none needing code but the
  first. (1) 'Requested data:' can name 16.4 while the wire carries
  16.5, and a request that rounds to what the unit holds is folded:
  that line reads 'Not sent, it would change nothing on the unit:' (it
  said 'identical to the last synced state', which 16.4 against 16.5 is
  not). (2) The tile follows on its own: the post-write sync sets the
  capability from the SDK's model, which holds what was SENT. (3) The
  read-back watch records that same model value, so a rounded write
  never logs a false mismatch. No request was added anywhere: a Classic
  write to a unit stays ONE POST whose answer is enough, read through
  its flags, and nothing on a device's write path reads to confirm it
  (the owner's rule; the SDK pins it on its transport, and a read right
  after a POST answers the value just written, for minutes, saying
  nothing of the unit). Nothing at all reads MELCloud behind a Classic
  write to a unit since melcloud-api 63.1.0. One read did until then:
  every Classic device sync pushes `deviceupdate`, the sync a write
  triggers included, and an ATA group widget OPEN on that zone answers a
  second later by asking for the group (`getTargetAtaState`), which went
  out as `/Group/Get`. That route fails for some buildings whose units
  the listing gives well, and answered no setpoint for a group of mixed
  ones. The widget asks as before and the SDK answers off the units it
  has synced, no request sent: the value they share, `null` where they
  differ. So the widget shows a Classic zone as of the last sync, five
  minutes at most, or of the last write; its Refresh button repaints
  what the page holds and asks for nothing (`displayValues`). The
  owner's word of that day covers both sides: no read and no extra call
  is to be ADDED around a write, since a second source can only bring an
  old value back over a good one, and what works is not re-engineered
  against a risk nobody measured.
  The grid is
  the half degree for EVERY unit, one that advertises whole degrees
  included (`temperatureStep` 1, published by the facade, unused here):
  com.melcloud.extension computes its targets on half degrees and reads
  any other tile value as a change made by hand, so a whole-degree grid
  must arrive WITH its hosts — this app publishing the unit's step, the
  extension reading it — and is the owner's decision to take.
- Report 2026-10-02, an Ecodan on MELCloud Home shown "offline for
  hours" in Homey. The availability code is identical for ATA and ATW
  (one `syncFromDevice` skeleton over one `isAvailable` contract), so
  the device type explains nothing; three mechanisms give three
  different pictures. A GREYED tile (`setUnavailable`,
  `errors.unitStaleSince`) is the facade's `isAvailable` false: MELCloud
  Home has reported `isConnected: false` for an hour
  (`STALE_DISCONNECTION_HOURS`; a full day at the time of this report, so
  each episode it describes had begun a day before the tile said so) —
  the unit's own cloud link is
  down and the MELCloud Home app shows it offline too. A HELD WARNING
  over FROZEN values (`errors.unitUnreadable`, since 46.8.0) is a
  registry miss: the cached facade throws `EntityNotFoundError` (or,
  with no facade cached since a restart, the lookup fails on a populated
  registry), the tile keeps its last known availability, and the
  diagnostic log carries the app's one 'Unit unreadable, warning held:'
  line naming the unit. On Home the usual cause is an entry the strict
  `/context` parse refused, and the log then also carries the SDK's
  `GET /context (strict)` drift streak naming the refused paths — a
  library fix, never an app-side workaround; on either dialect it can
  be a unit removed from the MELCloud account, which stays held until
  it is listed again. A BLANK operational state on an otherwise live
  tile is an FTC mode outside the vocabulary (`operationalState`
  degraded to `null` by the facade): the other values move and nothing
  is greyed. A HELD WARNING `errors.energyReportsFailing` over LIVE
  values (since 46.9.0) is the energy fetch alone failing, three runs
  in a row (retries included), on a unit that otherwise reads fine —
  the log carries the 'Energy report fetch failed:' lines. The questions that decide: is
  the tile greyed or does it carry a bubble; do the other values still
  move; what does the MELCloud Home app itself show for the unit; does
  the diagnostic log carry the drift streak, or the library's lines
  recording when MELCloud reported the unit disconnected and when it
  reconnected.
- A setpoint the cloud reads back differently within minutes of a write
  is logged by the device itself, once per write — the listing bodies
  are not logged, so without it a "the app changed my setpoint" report
  has no trace to settle it. `sendUpdate` watches each capability a
  LANDED write named (a folded or failed write is not watched) on the
  value the MODEL holds once the write resolved, read through the
  dialect's own sync converter (`getSyncedCapabilityValue`): the library
  refreshes the model from the write first — Classic merges the POST
  echo's flagged fields, Home re-syncs the registry after the PUT — so
  that value is what the wire was asked for, the library's clamps (a
  setpoint outside the mode's bounds) and `always_on` included, and a
  later read-back differing from it is the cloud's doing, never the
  app's. Every sync writes through `setSyncedCapabilityValue`, the one
  door on `BaseMELCloudDevice` both dialects share, which compares what
  it is about to set with that value for 15 minutes
  (`READ_BACK_WINDOW_MINUTES`). A mismatch at least 60 s after the write
  (`READ_BACK_GRACE_MINUTES`) writes ONE `log` line, values as they are,
  no JSON, in the form com.heatzy shares so one grep reads both apps —
  `target_temperature written as 20, read back as 19 after 6 min` — and
  ends the watch. A read-back INSIDE the grace never logs, equal or
  not: a listing racing the write (Classic lists every 5 minutes, Home
  every minute) can still carry the previous value for one cycle. An
  EQUAL read-back past the grace is no confirmation either — the model
  was refreshed from the write, so equality is expected until the next
  real listing — and keeps the watch, which expires in silence. The
  library syncs EVERY device from the refreshed models before a write
  resolves, so a watch a write makes stale must end BEFORE the push:
  the capabilities the write names, `thermostat_mode` when the write
  switches the unit off (the power-gated mode read answers `off`, so a
  mode written earlier has no read-back left), and every watch of a
  group write's paired members (`forgetWrites`, called by
  `updateTargetAtaState` — the ATA widget writes through the facades,
  outside the devices' door). A device write that never reached the wire (folded as a no-change, or failed) restores the watches it would have replaced: they still have a read-back to judge. A group write's members do not get theirs back when it fails: a fan-out can fail after some units applied it, and a restored watch would then blame the cloud for the value Homey itself asked for. The clock is `Temporal.Now`, the
  instants `Temporal.Instant`. The line is for the diagnostic log
  alone: no setting, no route, no locale.
- The app's own cloud-failure lines take the SDK's `logFailure` form
  (api-core's helper, re-exported by melcloud-api since 60.4.0 beside
  the error family): a failure the SDK has a class for — an `HttpError`, the
  `APIError` family, a transport failure (`TypeError: fetch failed`, a
  `TimeoutError`), a caller's abort — anywhere in its `cause` chain is
  ONE `error` line, the label then the chain outermost first —
  `Write failed: TypeError: fetch failed — caused by Error: Connect Timeout Error (UND_ERR_CONNECT_TIMEOUT)`
  — no error object and so no stack, since a transient's transport
  frames read as a crash in a diagnostic report; anything else is a
  programming error and keeps the object
  whose stack locates it. The logger is the device or the app itself
  (their `log`/`error` satisfy the SDK's `Logger`), never a wrapper.
  Four sites, the ones that log an error that came from a cloud call
  or a cloud-backed read: `#pushUpdate`'s 'Write failed:' (no body on
  the line — `sendUpdate` logged it as 'Requested data:'), the report's
  'Energy report fetch failed:', the app's 'Home error log fetch
  failed for unit …:' (the unit by its id, the SDK's convention, never
  by name) and `updateTargetAtaState`'s 'Group write failed:' (logged
  and rethrown, the ATA widget showing the message under its buttons;
  a fan-out's `AggregateError` — both accounts of a merged house,
  several units of a Home building, the two nested — logs one line per
  failure, the SDK's `flattenFailures`, and travels as one message
  joining each distinct reason once, its `joinFailures`, the webview
  reading a thrown error's message alone). A `Result` failure is a plain DESCRIPTOR (`{ kind, cause? }`),
  which a chain can only spell as "a thrown object", so `failureCause`
  (`lib/unwrap-result.mts`) hands the line the error the SDK classified
  — `unwrapResult` chains its `Error` to it — and the descriptor itself
  only for the one kind the SDK answers without one, Home's `not-found`
  (the rate-limit gate's refusal carries its `RateLimitError` since
  melcloud-api 62.2.0, so a pause reads as one line: the Classic report
  test pins it). That one prints as the small object it is at the Home
  error-log site alone, which hands `failureCause` to the line directly;
  through `unwrapResult` — the two report sites, every `api.mts` route —
  the chain `Error → descriptor` holds no link the SDK has a class for,
  so `logFailure` keeps the wrapper `Error`, stack included (the Home
  report test pins it). Closing that gap is the SDK's, `isKnownFailure`
  recognising a descriptor as a link; the app never re-derives the
  SDK's predicate. The SDK's own `safeRequest`
  line (`[GET …] request or validation failed:`) precedes the two
  Result-backed reads — the reports' `getEnergy`/`getEnergySeries`, the
  Home error log's `getErrorLog` — in the same form, the app's line then
  saying which site the failure reached. A write goes through the
  throwing `requestData`/`request`, so 'Write failed:' and 'Group write
  failed:' stand alone:
  the SDK's error seam records an `HttpError` and nothing else, and a
  transport failure on a write reaches no seam at all.
  Sites that log a programming
  error BY DESIGN keep the object: the 'Unexpected error while ensuring
  device:' branch, the IPC 'Failed to update the device warning:',
  'Post-update sync failed:' (the sync reads the registry, not the
  cloud) and the kit's `fireAndForget`/`settleAll` lines, which are
  API-agnostic; 'Unit unreadable, warning held:' logs a registry miss,
  not a cloud failure, and keeps its error too.
- The ATA GROUP vocabulary is already cross-family, and its `Classic`
  prefix is history, not a branch: `ClassicGroupState` is the one shape
  both families' ATA facades implement (`getGroup` / `updateGroupState`),
  the Home device and building facades projecting their own dialect at
  their boundary (`toClassicAtaGroupState` / `toHomeAtaValues`) —
  `OperationMode` included, so a group state is ALWAYS Classic-numbered
  whatever API served it, and `classicCoolModes` / `ClassicTemperature`
  apply to both (since melcloud-api 65.0.0 the second is documented as
  what the units read so far advertise, no longer as limits every model
  holds). Consumers therefore never branch on the family to READ or
  WRITE a group state; the only family-visible step is ADDRESSING — the
  widget's `${model}_${id}` option value rides `/targets/:targetId/ata`
  verbatim and the app's `#getAtaGroupTarget` resolves the facade, so
  even that step is app-side only. A merged house is the SDK's
  `combineAtaGroups` over its two building facades (melcloud-api 60.8.0:
  a read that fails closed, a field-wise fold, both writes sent at once,
  no rollback); the app only addresses it and names its two accounts
  (`ACCOUNT_LABELS`, the `labels` its settings twin takes too,
  melcloud-api 65.1.0), so a change one account did not apply says
  which: the SDK throws each building's failed write — each of its
  units' when the Home building's fan-out fails — under its account's
  name. A no-change carries none: the Classic facade throws
  `NoChangesError` on an empty delta, and the combination counts it as
  the success it is. The labels go by POSITION: they follow the order
  the buildings are combined in, and only the tests tie the two. The
  `Classic` prefix has twice been misread as a missing abstraction
  (2026-08) — it is the common surface.
- Flow-card run listeners are wired by the APP, once per card, for
  exactly the capability cards the app manifest declares: `app.mts`
  reads the condition and action cards off `homey.manifest.flow`, keeps
  those whose id names a capability some driver declares (the
  holiday-mode cards are app cards of their own), and registers one
  listener per card, generic over `args.device`. The capability cards
  are app-level, one card per capability whatever drivers its device
  filter names, so a registration per driver would put a second
  listener on the same card, which Homey answers with "Run listener was
  already registered" at every boot. An action forwards its argument to
  the device's capability listener, so its filter must name only
  drivers that write the capability: `tests/unit/flow-cards.test.ts`
  pins that against every driver's write mapping. A declared card the
  runtime cannot hand out throws from `onInit`, never a swallowed
  catch: a missing card is a contract break, and the mirror rule holds
  in com.heatzy.
- Flow-card device filters are `driver_id=<manifest owners>&capabilities=<cap>`,
  both parts mechanical: `capabilities=` is the card's real precondition
  (the run listeners are capability-generic and triggers fire through
  Homey's `<capability>_changed` convention — the picker follows what
  each device actually ships), and `driver_id` lists every driver whose
  MANIFEST declares the capability — required by the platform, not by
  us: homey-lib's validator only exempts a device arg from the
  `[[device]]` titleFormatted token when its filter carries `driver_id`
  (`homey-lib/lib/App/index.js`, `firstDeviceArgument`). No population
  judgment goes into filters; the verification gate lives in
  `getRequiredCapabilities` alone.
- Runtime capability options (`getCapabilitiesOptions` → pairing details
  and `setCapabilityOptions` at init) must be complete option objects,
  and only for capabilities the device actually gets: device-level
  options shadow the manifest's per capability (a bare `{max, min}`
  would drop the manifest step/title), and setting options on an absent
  capability fails. Temperature ranges/steps/titles live in the compose
  manifest; the only runtime options are enum values (thermostat modes,
  fan speeds).

## Widgets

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
  iOS 16.4 minimum (below). Never load the bundle as a STATIC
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
- The ATA group widget's target temperature is a SELECT, never a
  free-text number: a phone keyboard let a decimal separator through and
  the widget sent the truncated integer ("23," → 23). Its options are
  GENERATED from the grid the app serves with each capability, never
  hardcoded: MELCloud accepts HALF degrees, and a whole-degree picker
  would forbid what the truncating input merely mangled. The bounds are
  the DRIVER MANIFEST's narrowing (`target_temperature`: 10–31) over the
  vendored node-homey-lib generic definition (4–35). The STEP is the
  capability's own: node-homey-lib declares no root `step` for
  `target_temperature` (only `decimals: 1`), and states 0.5 on its flow
  action's range argument — `lib/capability-flow-step.mts` reads exactly
  that. Using a flow-arg field as a UI grid IS an inference; it is
  taken deliberately because the value is Athom's own and the vendored
  copy sits under the drift test, so an upstream change surfaces
  instead of rotting. NEVER re-declare a `step` in the driver manifests
  to get one: a partial explicitation (declared on some capabilities,
  absent on others) is an asymmetry no reader can explain — all or
  nothing (decision, 2026-08). Only the cooling floor comes from
  melcloud-api (`ClassicTemperature.coolingMin`): it is mode-dependent,
  which no manifest can express. An untouched or mixed mode keeps the
  widest range, since the device's own mode stays in place, and a device
  reporting an off-grid value keeps it as an option, so nothing it holds
  becomes unselectable or gets silently dropped. Labels are formatted in
  the page language (a comma in French) while the option VALUE stays the
  wire form. The offered envelope is deliberately the UNIVERSAL one: a
  group may mix models. The write of ONE unit is held API-side to the
  limits it reports for its mode (`MinTempCoolDry`/`MaxTempHeat` and
  friends), each unit of a Home building included. A Classic zone is sent
  the value as asked, in one request, and what each unit does with it is
  MELCloud's to settle (melcloud-api 66.0.0, which took back the range
  65.0.0 had held a zone to). Never duplicate that clamp widget-side.
- The ATA group widget's real-time path (`deviceupdate`, debounced)
  resyncs only PRISTINE controls: one still showing what the zone held
  follows the stream, one the user moved keeps the edit, and no
  baseline moves — the gate runs in predicate mode, so the body builder
  re-judges the kept edits against the zone's NEW state: Update greys
  exactly when every edit was caught up (a button that would send
  nothing must not arm) and re-arms the moment one diverges again. A
  caught-up control has, by the same value judgment, rejoined the
  stream. `SetTemperature` resyncs LAST so its grid rebuild reads the
  mode the same sync settled, and a kept edit the new floor no longer
  offers blanks to "no instruction" — the form never displays a value
  no request could carry. Full resyncs stay full: initial load, zone
  switch (an edit is a zone-scoped statement, not a portable one) and
  Refresh, which remains the deliberate way back to the zone's current
  state. A zone switch takes effect BEFORE its read, not when it lands
  (46.18.0): `fetchValues` first repaints the form from what is known
  of the new target, nothing for one never read, which greys Update.
  Until then the form kept the previous zone's values, armed, for as
  long as the read took, and a tap on Update sent that whole state to
  the zone just picked (reproduced: a `PUT` to the new target).
- `always_on` ("Disable shutdown from Homey") holds for a group write
  too (46.19.2). The setting lives in the device's own write path
  (`#outgoingValue` coerces a switch-off to `true`), and the ATA widget
  writes through the facades, outside that door: until then it switched
  such a unit off. `updateTargetAtaState` now refuses a `Power: false`
  as a whole, before anything is sent, when a paired AIR-TO-AIR member
  of the target has the setting on, with `errors.shutdownDisabled`: the
  message names those members and quotes the setting's label, language
  by language (pinned against `.homeycompose/drivers/settings/options.json`
  in `tests/unit/app.test.ts`). A unit of another type in the same zone
  does not count: a group write reaches the air-to-air units alone
  (melcloud-api's `@classicUpdateDevices({ type: Ata })`, the Home
  building's ATA fan-out). A switch-on and a change that leaves the
  power alone go out as before. Refused rather than coerced: the write
  is one state for every member, so a coerced power would switch on, or
  a dropped one leave on, the members the user did ask to switch off.
- An ATA group write the app refuses shows its message on the widget's
  `#update_error` line (the widget SDK has no alert) and leaves the
  edit armed for a retry; the line clears once a write lands or the
  zone changes, and the widget resizes only when the line was showing.
  The target is pinned at the click: the picker stays live during the
  request, so the accepted body is filed under the zone it was sent to,
  the form is rebaselined and a refusal shown only while it still shows
  that zone. Reads pin their zone the same way: an answer the picker
  moved away from is filed under its zone and paints nothing, form or
  scene (`fetchValues` answers `null`), the zone now shown having a
  read of its own.
- Both widgets follow a list that lands after they loaded. The app
  pushes `accountupdate` when what an account lists changes (the
  unit-count change gate, under "Driver conventions"), and each widget
  reads its lists again on it. Until then a widget loaded while the app
  was restarting found nothing, no picker and no form, and nothing
  would ever fill it; and since melcloud-api 63.0.0 one account can
  list seconds after the other, which left a stored default of the late
  account on the placeholder (ATA) or on another unit (charts). The
  lists are taken on two conditions. They must have GROWN (`hasGrown`,
  `public/widget.mts`), judged per account: neither account lists less
  than the widget was filled from, and one lists more. An app that has
  just restarted lists nothing for a moment, and the settings page's
  first draft of the same idea emptied its picker on exactly that. And
  nobody may have TOUCHED the widget (`#isTouched`, set by the first
  `change` on a picker or a value): an untouched widget is what a load
  made it, so the refill IS a load, pickers emptied, stored defaults
  applied, zone read or chart drawn, with nothing to carry over. A
  touched one keeps what it shows, as it always did. The listener is
  registered BEFORE the first read, so no listing falls between the
  two, and nothing is awaited between the judgement and the filled
  pickers, so of two reads in flight only one builds the form
  (`NOTHING_LISTED` is the sentinel the first fill is known by). The
  ATA widget takes its new height BEFORE it reads the zone (`ready`
  heights are one-shot, and the form stands whatever that read
  answers); a draw sizes the charts widget, as every draw does. A widget
  opened on an app that answered nothing fills in the same way: the line
  that said so (`init_error`) goes with the first late list, and the ATA
  widget reads the capabilities of its form with its lists, not before
  it listens (until 46.22.2 that first failure left it deaf). So the
  ATA picker's `populateZoneOptions` REPLACES what it offers, the "no
  zone" placeholder included, and the charts pickers' listeners read
  the line-up from fields (`#devicesByChart`, `#dailyOnlyZones`), never
  from a closure over the first list.
- In the suites, a picker filled with ONE option reads `value === ''`
  (`selectedIndex` -1) where WebKit selects that option: happy-dom,
  seen in the charts suite (2026-12-23), where the widget then asked
  for `/targets//logs/…`. Two options and the first is selected, as on
  a device. Give a picker fixture two entries before reading its value.
- Widgets ship separately; they cannot share files at runtime. The zone
  selector's ghost styling is deliberately duplicated as byte-identical
  `styles/zone-select.css` twins, pinned by `tests/unit/widget-styles.test.ts`
  — edit both or the suite fails.
- `ata-group-setting` animations are WAAPI on compositor-only properties
  (`transform`/`translate`/`rotate`/`scale`, `opacity`): no per-element
  `filter` on particles (a blur per smoke puff collapsed real devices),
  no rAF loops, budgets on particle counts. Individual transform
  properties compose without clashing on `transform`.
- Animation orchestration is AbortController-based: the scene controller
  owns spawn loops, each flame owns its smoke chain via its own
  controller, `applyAnimation` is guarded by a generation token re-checked
  after every await, and the mode→scene mapping lives in one pure resolver
  (`MODE_SCENES`). Fetches happen BEFORE teardown so failures leave the
  running scene untouched. Desktop POCs lie about widget-scale
  performance: dozens of flames × per-flame chains is the real load —
  measure with a widget-scale harness before trusting an animation change.
- `charts` uses Chart.js v4 tree-shaken registration. `border.dash` styles
  the grid lines (the axis border is always solid) — that is v4 semantics,
  not a bug. Legend-toggle state is index-keyed or identity-keyed inside
  Chart.js and does not survive config replacement: visibility is carried
  across refreshes by label (`#captureHiddenByLabel`).
- Scale ids are `xAxis`/`yAxis` because the id-length lint bans `x`/`y`
  keys.

## Naming & authored-content conventions

- What `@typescript-eslint/naming-convention` cannot see is convention
  too: booleans read as questions even untyped (`isX`/`hasX`), handlers
  as verbs; a name states what the thing IS, never its history. Test
  files are named after the unit under test (`<module>.test.ts`); shared
  test helpers keep their family's names — apps say `assertDefined` and
  `mock(overrides)` where the libraries say `defined` and
  `mock(value?)`: two test families, deliberately not unified.
- Static markup and styles live in `.html`/`.css` files. TS builds DOM
  only when the content is programmatic (computed values, per-item
  nodes), via `createElement` — never `innerHTML` (`no-unsafe-dom-html`
  enforces it). Inline style writes are reserved for values CSS cannot
  express (a computed height, a generated path); anything static
  belongs in the stylesheet, following the CSS/HTML lint rules' spirit
  even where no rule captures it.
- The webview runtime floor (es2023: no `Object.groupBy`, no iterator
  helpers, no `v` regex flag) is enforced by a scoped lint block over
  `public/`, `settings/`, `types/widgets.mts` and `widgets/*/public/`
  — the tsconfig cannot express two runtimes in one project. It is
  DERIVED, not preventive: the Homey mobile app requires iOS 16.4 or
  later (App Store, read 2026-08-11), and a Homey app only ever gets
  the system WebKit, so the worst legitimate engine is iOS 16.4's —
  es2023-complete, short of every es2024 gain (`Object.groupBy` and
  `Promise.withResolvers` need Safari 17.4, the `v` flag 17). es2024
  becomes derivable the day that App Store minimum reaches 17.4;
  Android never binds the floor, its System WebView being evergreen. A
  `tsconfig.webview.json` (target/lib ES2023) would be the stronger
  form, but was probed and refused (2026-08-06): `include` does not
  bound the project — tsc checks the import CLOSURE, and the
  webview-facing types import the drivers' type barrel, reaching
  node-side es2024/2025 code. Revisit only if webview-facing types get
  decoupled from driver classes (pure DTOs).
- TWO floors coexist, on UNRELATED engines — never let one move the
  other. The **webview** floor is es2023, held by the system WebKit
  that iOS 16.4 minimum implies and no Homey firmware can rejuvenate:
  it stays enforced by the scoped lint block above, and the danger
  there is APIs, because esbuild lowers syntax but NEVER polyfills.
  Severity differs by channel: under a sub-es2024 target esbuild
  defers a `v` literal to a `new RegExp` call, so a webview escapee
  throws at RUNTIME inside the feature that runs it, not at parse — a
  narrower blast radius than the node-side tsc path, which emits the
  literal verbatim; the ban is the same either way. The **node-side**
  floor is the Homey's own Node, held by the manifest's
  `compatibility` declaration, NOT by a check.
- The CSS half of the webview floor is `css/use-baseline`, bound in
  the configs preset (5.0.0) to the same iOS 16.4 WebKit through the
  one knob the rule has — Baseline year 2022, the last year every
  entry of which sits inside that engine — plus an exact-name
  allowlist of what WebKit shipped BEFORE the floor and Baseline dated
  later, by its last core browser (`color-mix`, Safari 16.2;
  `mask-image`, 15.4; `outline`, dated by 16.4 itself). Measured over
  this app's ten stylesheets at adoption (2026-09-07): seven
  rejections under the bare year — `color-mix` ×3, `outline` ×3,
  `mask-image` ×1 — every one on the allowlist, zero under the bound
  rule, and `eslint --print-config` identical across the bump on every
  non-CSS file. A future rejection is settled against MDN's
  browser-compat data, never locally: a feature Safari 16.4 or older
  ships re-enters the allowlist in configs with its release (a configs
  release, adopted by pin bump); anything newer is rewritten. No
  `css/use-baseline` override lives in the overlay or inline, and the
  year and the list move only with the App Store minimum configs'
  `ios-floor-watch.yml` records.
- A floor is declared from WHERE THE CODE RUNS, never from what a
  dependency happens to require, and this app runs on every Homey Pro,
  the 2016-2019 models included. `compatibility: ">=12.9.0"` is
  Athom's own documented Node 22 boundary ("as of Homey v12.9.0, all
  Homey platforms run apps on Node.js v22"), and it already covers the
  `engines` of every shipped dependency. Raising it cannot ask for a
  newer Node: the manifest names a version of Homey, never a model nor
  a version of Node, and the two firmware lines (the 2016-2019 models,
  the later ones) are numbered independently over the same range, both
  on a stable 13.x (13.5.0 on the older line, September 2026). So the
  floor is the LOWEST Node among the models served. A newer one on the
  later models would not move it: code written for that Node would
  install on the older ones too, and fail there. What lifts it is the
  owner's decision to stop serving them, never a firmware.
- The package's own `engines` answers a DIFFERENT question — what the
  toolchain needs in order to install and run this tree — and is
  derived from the installed dependency tree exactly as configs derives
  its own, never copied from a sibling or nudged by hand (measured
  2026-09-28 over the lock's `engines` fields: `@olivierzal/configs`
  7.0.0 and, through it, `eslint-plugin-es-x` 10.0.1 require
  `^22.23.0 || ^24.18.0 || >=26.4.0` — the only two entries binding
  above 22.22.2 / 24.15.0 / 26.0.0 —, the value `engines` and `.nvmrc`
  carry; re-derive it when the tree moves). It states nothing about
  the device, and CI's `22.20` coverage leg legitimately runs BELOW it:
  that leg is the on-device fleet floor (a Pro 2019, measured 2026-08),
  and the reusable CI sets no `engine-strict`, so `npm ci` warns there
  rather than fails. Neither floor ever moves the other.
- Node-side runtime APIs above es2022 are therefore LEGITIMATE:
  `toSorted`/`toReversed` (Node 20), `Object.groupBy` (Node 21) and
  `Promise.withResolvers` (Node 22) all predate the declared engine,
  and `@olivierzal/homey-kit` already calls `toSorted` inside the
  boot path every app runs. Never rewrite one away for an engine the
  manifest does not claim — `unicorn/no-array-sort` mandates
  `toSorted` anyway, and a hand-rolled replacement is a readability
  regression for nothing. The same holds for syntax: `files.mts`
  reads its JSON through import attributes, the statically analysable
  form, and node-side regexes take the family's `v` flag — only the
  webview globs step down to `u`, and that step-down is the scoped
  block's job, never a second overlay.

## Tooling boundary (@olivierzal/configs)

The shared tooling lives in `@olivierzal/configs` (exact pin): the
eslint `homeyApp` preset (plugins are the package's dependencies — no
plugin devDeps here; the webview floor and the css/html/lifecycle
blocks come from the preset, parameterized by this repo's globs), the
prettier config (`"prettier"` key in package.json, no local file), the
`tsconfig/app` base and the vitest coverage bar (`coverageDefaults`
from `@olivierzal/configs/vitest-coverage`: the `text` + `lcov`
reporters and the four 100 % thresholds, spread into `test.coverage`;
the `include`/`exclude` globs stay local — which files count is
per-repo identity, how high the bar sits is not). The configs vitest
`swcPlugin` is NOT taken: it exists for the 2022-03 decorator
transform, this app declares no decorator (the library's `@setting`
accessors reach it already compiled), and the suite runs on vitest's
default transform, like the extension's — re-evaluate only if a
decorator lands here. The overlays keep ONLY
per-repo verdicts: the lint ignores (`.homeybuild/`, `coverage/`), the
`unicorn/filename-case` off (driver ids `melcloud_atw`/`melcloud_erv`
must match their folder names), the `settings/index.mts`
max-classes-per-file off, the `URLSearchParams`
`templateExpressionAllow` splice, the `entryPointFiles` entry (the
setup file vitest runs before the device suites: it is loaded by its
path, so the rule that holds every module to an export another module
imports is told so), tsconfig `outDir` and the local
`tsconfig.build.json` (its `rootDir`/`exclude` must resolve against
THIS directory, never inside node_modules — the trap the configs README
documents for `outDir`). Do not re-declare family policy locally — a
rule evaluation or version bump happens in configs, adoption is a
reviewed pin bump. The
CI/claude/dependabot/dependency-review/pr-title/zizmor workflows are
stubs calling the family reusables in OlivierZal/configs, pinned
`@<sha> # vX.Y.Z`; dependency vulnerabilities are GitHub's own —
Dependabot alerts scan continuously and carry the named, reasoned
dismissals (an exception lives on the advisory, so it cannot outlive
it), while `dependency-review` judges what a PR introduces;
`validate.yml` and `publish.yml` are stubs since configs 6.0.0 /
homey-kit 6.1.0, over the kit's `reusable-homey-validate.yml` and
`reusable-homey-publish.yml`: the Homey App Store path is Homey
process, so it lives with the kit — a TWO-CHANNEL package from 6.1.0,
pinned by SHA with the release tag as the version comment, the same tag
as the npm pin (configs' `check-pins.sh` polices the pair for the kit
as it does for configs, so a kit adoption moves the `uses:` refs in the
same commit as the pin). The caller keeps its triggers, its grants,
its `HOMEY_PAT` secret and its bundle list (the three pages' compat
pairs); the required check reads `validate / Validate app`. A second
job of `publish.yml`, over the kit's `reusable-homey-build-link.yml`
(9.1.0, with the `actions: read` grant it takes), reads the page of
the uploaded build off the publish job's log and prints it in the
run's summary: a release is published from that page, where the
publish job answers the app's. The composite action is gone since the
configs 6.1.0 / homey-kit 6.2.0 adoption — each reusable reaches its
OWN repository's
`.github/actions/setup-node-and-install` through `$/`, GitHub's self-repository syntax (the repository that defines the
workflow, at the running commit; GitHub.com only, runner 2.336.0 or
newer); what used to be this app's own settings on it
(`node-version: '22'`, `npm-token` with `require-npm-token`, the
`registry-url`/`scope` that makes setup-node write the registry user
config the publish container needs) now lives in the reusables.
`claude-dependabot-fix.yml` went with configs 6.0.0: the fix workflow
was retired (zero successes in 4,296 runs, and a success path the Sonar
gate refuses by design), and the `.github/zizmor.yml` ignore that
existed only for it went too. `.github/zizmor.yml` is back since
zizmor 1.31 (2026-10) for one line-scoped entry: the `claude.yml` stub's
`issue_comment`, owner-gated by the family workflow it calls (the
verdict is in configs' `.github/zizmor.yml` and `CLAUDE.md`).

The bare `homey-apps-sdk-v3-types` devDependency beside the
`@types/homey` alias is NOT a duplicate, and the two lines move together
on every SDK-types bump — both at `^1.8.3`, the 1.x line adopted with
kit 9.0.0, whose contract the next paragraph and the
`homey-override.d.ts` bullet below spell out. The alias is what lets
`homey` and `homey/lib/…` resolve for TypeScript; the bare name is
what satisfies `import-x/no-extraneous-dependencies`, which checks the
RESOLVED package's real `name` against the manifest and never maps
`homey` back to `@types/homey`. The app preset runs the rule without
`includeTypes`, so the type-only imports pass on their own; the value
imports — the `vi.mock(import('homey'))` factories of the 13 device
and driver suites and `tests/unit/homey.test.ts` — need the bare name
declared (measured 2026-09-07: removing it fails lint on exactly those
14 files and nothing else — typecheck, tests and build all still pass,
which is why it reads as dead to a grep). Never "deduplicate" it.

Three 1.8.x contract facts the code leans on, each pinned by its
suites: `homey.setTimeout` takes a SYNCHRONOUS callback
(`(...args) => void`), so a deferred async step is a `fireAndForget(…)`
inside the callback, never an `async` callback (the suites drive one
with `callback()` then `await settleDetached()`);
`homey.clearTimeout(timeoutId?)` takes `undefined`, so timer handles
are `NodeJS.Timeout | undefined` and `clearTimeout(this.#handle)` needs
no guard — never a `null` sentinel; and `homey.api.realtime()` returns
a promise, wrapped in `fireAndForget(…, this, '… push failed:')` at its
four sites (the app's `accountupdate`, `sessionlost` and
`sessionrestored`, the Classic device's `deviceupdate`).
`import type { Homey } from 'homey'` is the one spelling of the SDK class
type (`homey` exports it by name since 1.x).

## Runtime boundary (@olivierzal/homey-kit)

`@olivierzal/homey-kit` (exact pin, a PRODUCTION dependency — the
manifest reader runs on the device) owns what used to be copied across
the three apps: the dirty gate, the freshness handshake and the boot
helpers — `runWebview`, and `trySetDocumentLanguage`, through which the
settings page and both widgets set the page language — (`/webview`),
the `homey-form-*` DOM layer — the element builders `createInput`/
`createLabel`/`createOption`/`createSelect`, `booleanOptions`, the
typed accessors `getButton`…`getSpan` and `parseFormValue` — (`/dom`),
the manifest readers `getDriverSettings`/`getDriverLoginSetting`/
`mergeDeviceSettings`, whose input types describe Homey's manifest
schema as the SDK's generated `DriverManifest` states it (since kit
9.0.0: `this.homey.manifest.drivers` passes straight through, and this
app declares NO manifest type of its own any more — `homey.manifest` is
the SDK's `AppManifest`, whose `drivers` and `flow` are optional, hence
the app's `#manifestDrivers` getter and the `flow ?? {}` read; the one
entry the app still reads itself, a driver's `capabilitiesOptions`
value, is `unknown` there and crosses the boundary through
`toCapabilitiesOptionsNarrowing` in `types/manifest.mts`, a guard that
takes the bounds and the values the schema states and leaves anything
else to the vendored definition — never a cast), and the `localize`
fallback (a language's string or its English form — never spelled
locally as `x[language] ?? x.en`; a keyed string without `en` THROWS,
Homey's schema requiring it)
(`/manifest`), the settings transport and the settings page's whole
freshness wiring, `watchSettingsFreshness` — entry `settings`,
`GET /webview-hashes`, the `POST /boot-error` breadcrumb with a
swallowed outcome (`/settings`), the
promise-native widget transport AND the widgets' whole freshness
wiring, `watchWidgetFreshness` — the widget twin of
`watchSettingsFreshness`: one call per widget entry
(`watchWidgetFreshness(homey, 'charts')`) carries the boot check and
the visibility re-check over the promise-native transport; the real
`HomeyWidget` fits its `WidgetApi` as-is — (`/widget` — its
`WidgetApi.api` is a method signature, bivariant, so the real
`HomeyWidget` is assignable and no local copy is needed),
the manifest reader AND the package-time stamp producer
`stampPackagedPages` (+ `stampHtml`, `stampReferences`, `WebviewPage`)
that emits `webview-hashes.json` (`/node`),
`fireAndForget`/`getErrorMessage`/`NotFoundError`/`sequential`/
`selectChangelogEntries` (+ the `Logger` seam), `settleAll` (the
settle-every-branch loop behind the device sync and the energy-report
restarts, on that same `Logger` seam), `announceChangelog` (the whole
boot-time changelog announcement — read `notifiedVersion`, select,
defer by the kit's `NOTIFICATION_DELAY_MS`, post, persist; the Homey
instance is passed as its scheduler, since `homey.setTimeout` is
`this`-bound and disposed at uninit), `createSettingManager` (the
`homey.settings` → library `SettingManager` adapter; its `mapKey` is
REQUIRED, no identity default — `prefixKey` stays here, the one
boundary where a library key becomes one of this app's) and
`logSettingsRoute` (the settings-page breadcrumb, label
`METHOD /path`) (root),
and — under `/testing` — the two API test kernels and the plain test
helpers (`assertDefined`, `getMockCallArg`, `mock`, `settleDetached`,
`InteropModule`). A change to any of them is a kit release adopted
here by a pin bump — never a local edit, never a re-derivation. The
webview-floor closure is NOT one of them any more: since 2026-09-14
`tests/unit/webview-floor.test.ts` asks esbuild for the metafile of
the three real entry points and checks every input of this app against
`webviewFloorFiles`, both read from `scripts/webview-perimeter.mts` —
the one declaration the bundler and the lint share. That is the
bundler's own answer to what the bundles emit, neither a text scrape of
two config files nor a re-derivation of the kit's `analyzeWebviewFloor`
walk, which this app no longer imports. What a bundle takes from the
family's libraries is floored by each library's own lint, through a
list no test here can read (`WEBVIEW_FLOOR_FILES` in the library's
`eslint.config.ts`). So the same suite NAMES the library modules the
bundles emit, as a set (2026-12-23: nine of the kit, three of
melcloud-api, each read against its library's list that day): one that
joins it, or leaves it, fails there, and whoever updates the names
reads the newcomer against that list. Outside it a module is linted
for the Homey's Node alone, where a fixer is free to write an API the
page's engine lacks.

What stays local, by measurement rather than omission:

Refused on 2026-09-14, so the next audit reads a verdict instead of
re-deriving one:

- The bundler target stays `es2020` (`scripts/bundle.mts`). Raising it
  to `ios16.4` would trim this app's three webview bundles by ~10 kB in
  all and change nothing in the two sibling apps (their outputs are
  byte-identical under either target, measured), at the cost of a third
  file per app restating the App Store floor that `ios-floor-watch.yml`
  neither reads nor names. Below the bar.
- `settings/index.mts` stays one module with its scoped
  `max-classes-per-file` off. Splitting its four managers out would
  export ~40 module-private helpers as a cross-module surface for the
  same line count: a lateral move, not a simplification.
- The four device idioms `drivers/base-device.mts` shares with
  com.heatzy's device (guarded add/remove capability, the warning
  verbs, the facade-error translation, the debounced post-update
  sync) stay local: the bodies differ in behaviour (`setWarning` takes
  `unknown` here and resets to the held message, beside a
  `holdWarning`/`releaseWarning` pair heatzy has no condition for; the
  debounce is per-app), so a kit mixin would abstract over a
  difference.
- The three webview routes each `api.mts` carries (`getLanguage`,
  `getWebviewHashes`, `logWebviewBoot`) stay written out: a kit route
  factory would need a `before` hook the moment the app-level `api.mts`
  adds its `logSettingsRoute` breadcrumb, which is where the
  abstraction stops being simpler than the ~14 lines it replaces.

- `public/widget.mts` keeps the `Homey<TSettings>` interface, the tie
  between the widget SDK type and this app's stored widget settings —
  module augmentation cannot be packaged —, and the rule both widgets
  refill by (`hasGrown`, the late-list bullet under "Widgets").
- `tests/helpers.ts` keeps only this app's own doubles:
  `createEnergyReportMock` and the `createMockDeviceClass` /
  `createMockDriverClass` re-exports.
- `public/dom.mts`, `public/random.mts`, `public/zones.mts` (the
  picker's indentation and the two selection helpers; the zone list's
  own rule is melcloud-api's `/zones`), and the drivers themselves.
- `homey-override.d.ts` keeps its `declare module 'homey'` block:
  module augmentation cannot be packaged. Since the SDK types 1.x it
  holds ONE thing, the `HomeyTypes` seam
  (`interface HomeyTypes { app: MELCloudApp }`), which types `homey.app`
  everywhere — on the app, every driver and every device. The
  0.3.x-era `interface Homey extends HomeyLib { … }` block (and its
  `declare module 'homey/lib/Homey.js'` twin) is DEAD under 1.x and
  must not come back: `homey` now exports `Homey` as the SDK class by
  name, so that block names the class as its own base (TS2310) and
  collides on every member it re-types (TS2717) — errors a `.d.ts`
  under `skipLibCheck` never reports, which is why it narrowed nothing
  in silence (measured against 1.8.1 and 1.8.3, 2026-10/11). The
  managers are narrowed app-side instead: `types/homey.mts` declares
  `ManagerDrivers extends` the SDK's manager class with `getDrivers`
  taken from the kit's `TypedManagerDrivers<MELCloudDriver>`, gathered
  in `MELCloudHomey extends Homey`, which ONLY the app class
  re-declares `homey` with; drivers and devices keep the SDK's `homey`,
  reach the app through `homey.app`, and carry no `declare … homey` or
  `declare … manifest` line any more (`driver.manifest` is the SDK's
  `DriverManifest`, of which only `capabilities` is read).
  `homey.settings` stays the SDK's: this app reads settings only
  through the kit's `createSettingManager`, keyed by `prefixKey`.

The manifest URL is bound ONCE, in `lib/webview-hashes.mts` — the only
piece the kit cannot supply: `getWebviewHashes` REQUIRES the URL (its
`node_modules`-relative default was removed in kit 2.0.0 because it
failed open and silently disabled the handshake), and only the app
knows where the bundler stamped the file.
Every `api.mts` (app, ata-group-setting, charts) calls that wrapper,
never the kit's reader directly: a surface bypassing it, or a wrapper
dropping the URL, would silently disable the freshness handshake (the
reader fails open with an empty map).

## Lint doctrine

- Code adapts to the rules, never the reverse. Never add a disable — not
  inline, not through config options or ignore regexes: refactor until
  the rule passes (rename the binding, move the polymorphic default to a
  nullable field, push the logic to a class that uses `this`, route casts
  through the shared typed helpers…). The existing disables are debt:
  remove them when touching the code they guard, never replicate them.
  One counterweight: when every compliant shape reads worse than the
  violation (a rule's own documented exception like a sequential-by-design
  loop, a protocol-imposed form, a rule-pair conflict), the documented
  disable IS the honest form — simplicity outranks disable-count golf.
- A config-level `'off'` with a one-line reason is not a disable: it
  is the triage ledger for opt-in rules that were evaluated and
  refused (tool-ownership overlap, platform floor, absent domain).
  Disables suppress an adopted rule; ledger entries record a verdict —
  re-evaluate one when its stated reason expires (target bump, new
  tooling).
- Zero-warning policy: every enabled rule is at `error`.
- Metric caps (`complexity`, `max-statements` 10, `max-depth`,
  `unicorn/try-complexity` 1…) hold stated bounds, a norm or the tool's
  own default, never a ceiling measured on this code: exceeding one
  means extract/refactor, not bump.
- Class members sort alphabetically (perfectionist), fields before
  methods, public before private. Increments use prefix `++`/`--`.
- Comments state intent or a constraint the code cannot show — never
  history ("was X before"), narration, or the library something came from.
- Beware `no-unnecessary-condition` vs TypeScript's control-flow
  narrowing across `await`: a re-check of externally-mutated state (e.g.
  `signal.aborted`) reads as "always false" — route through an API that
  reads the live value instead (`signal.throwIfAborted()`).
- All-type exports hoist the keyword (`export type { A, B }`); mixed
  exports keep inline `type` specifiers, mirroring the inline-type-imports
  style. No shipped rule enforces the export side
  (`consistent-type-exports` tolerates inline specifiers once present;
  `import-x/consistent-type-specifier-style` covers imports only): the
  convention is maintained by hand, in review — a bespoke
  `no-restricted-syntax` selector for it was removed by decision
  (2026-07-28).

## Repo process

- Companion docs are part of a change's definition of done: whenever a
  PR changes behavior, API surface, requirements or process, the same
  PR updates the affected companion files (README.md, CONTRIBUTING.md,
  SECURITY.md, CLAUDE.md) — never a later sweep; the 2026-08 README
  audit caught exactly the drift this prevents (a shipped Home ATW
  driver absent from its README, a stale `Result` kind list).
- README.md speaks to the app's USER, a Homey owner: what the app does,
  in the words Homey shows, how to get started, and what the UI does
  not say by itself. No technical detail there (build, compiler, tests,
  modules, protocols): that is CONTRIBUTING.md's and this file's
  (owner's rule, 2026-11-22).
- Every substantive wave ends with a targeted cleanup pass over its OWN
  diff — residue, history-narrating comments, orphaned helpers, missed
  factorings — before it is considered releasable. Sequence features
  first, cleanup second, so the pass covers them; a cleanup run before
  the last change leaves that change unswept.

- `@olivierzal/melcloud-api` is pinned EXACTLY, never with a caret: the
  library's breaking changes are self-published, adoption is an explicit
  reviewed PR per release, and a caret is what silently held heatzy-api's
  published auth fix away from its app for six days (2026-08). The
  library's own Releasing doctrine mirrors this from the publisher side.
- `main` is protected (PRs only, squash merges, 8 required contexts,
  `strict=false`); merge queue is impossible — GitHub gates it on
  ORGANISATION ownership, and these repos are user-owned (verified
  2026-08 against the docs source). The workflows therefore declare no
  `merge_group` trigger: an event that cannot fire needs no handling.
- The PR title IS the commit that lands: `squash_merge_commit_title` is
  `PR_TITLE` on all EIGHT family repos, so the title is the single
  source (under `COMMIT_OR_PR_TITLE`, a one-commit PR silently took its
  commit subject instead). `api-core` was the last holdout — created on
  the default, read as such from the API on 2026-08-30 and aligned on
  2026-09-07 — so the count is eight by measurement, not by rounding.
- After every push, monitor the triggered pipelines to completion — the
  PR checks after a push, the publish run after a release tag — and act
  on the outcome: rerun transient infra failures (a SonarCloud 504 is
  not a finding), fix real ones. Work is not done while its pipeline is
  red or unwatched.
- Copilot reviews every PR, and every review thread (Copilot or human)
  must end RESOLVED: with a code change when the point holds, or with a
  reasoned reply when it does not — verify claims against sources
  before acting either way (Copilot has been wrong about library
  semantics). Resolve the thread once settled; none left dangling.
- Auto-merge is never armed on an authored PR (verdict 2026-09-07:
  api-core#12 had it armed and merged 13 s before Copilot's review
  landed, leaving two threads on a merged PR, one of them real). A PR is
  merged by hand, on its FINAL head, once three things hold at once:
  every check is SUCCESS or SKIPPED, the Sonar PR window is at zero open
  issues with the gate OK, and every review thread is settled. The
  Dependabot lane (`.github/workflows/dependabot.yml` arming
  `gh pr merge --auto` once CI passes) is the one deliberate exception
  and stays as documented.
- SonarCloud must be spotless for a PR to merge — and the quality gate
  passing is necessary, NOT sufficient: the free-tier gate tolerates
  3 % duplication on new code, lets code smells through, and cannot be
  customized, so the real bar is ours, held in review. That bar is
  zero on BOTH windows — new code and overall alike: zero open issues
  of every kind (bugs, code smells, vulnerabilities) across the whole
  project, 0 % duplicated lines across the whole codebase, and 100 %
  coverage (within the exclusions `sonar-project.properties`
  declares). A Sonar finding is handled like a lint error — the code
  adapts, or the divergence is settled as a documented verdict (e.g.
  the `Number.NaN` convention in `eslint.config.ts`) — never merged
  over.
- Verify claimed library behavior empirically (headless chromium against
  the real dist/bundle in the scratchpad) rather than from memory — this
  repo's PRs document several review claims refuted that way.
- Homey App Store releases: write the user-facing changelog entry into
  `.homeychangelog.json` under the NEW version key (all 13 locales,
  non-exhaustive store-facing wording; a narrow no-break space before
  French punctuation is written escaped, `\u202F` — `lint:fix` does
  it), bump `version` in
  `.homeycompose/app.json`, align `package.json` via
  `npm version X.Y.Z --no-git-tag-version`, run `homey:validate` to
  regenerate `app.json`, and land it all through a PR. Then tag
  `vX.Y.Z` and publish a GitHub release: `publish.yml` fires on
  release-published (environment `homey`) and pushes to the App Store
  via athombv's action; its second job then prints, in the run's
  summary, the page of the build to publish from Developer Tools.
  `update-version.yml` is deleted
  debt (it committed directly to `main`, which the ruleset forbids) —
  never restore it; the PR + release flow above replaces it.
- Store submissions: a rejected version number cannot be resubmitted —
  bump the patch version.
