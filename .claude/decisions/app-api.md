# The app API: the record

The dated record behind `.claude/rules/app-api.md`. A rule says what holds
now; an entry here says what was measured, and what was refused, on its
day. When the two disagree, the rule is right and this file is history.

## Routes, targets and merged houses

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

## The holiday window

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
  window is the library's (melcloud-api 62.0.3, whose record holds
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

## The refresh card

- The "Refresh from MELCloud" card (`refresh_action`, 2026-12-21, the
  owner's go) reads MELCloud now for a change made OUTSIDE Homey: the
  MELCloud connector for Claude (OlivierZal/melcloud-mcp) starts it after
  each write, through a Flow a Homey Logic webhook triggers. That
  repository's record holds why it is a Flow, and why neither an app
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

## The ATA group vocabulary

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
