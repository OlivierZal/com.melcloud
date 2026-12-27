# The manifest, capabilities and flow cards: the record

The dated record behind `.claude/rules/manifest.md`. A rule says what holds
now; an entry here says what was measured, and what was refused, on its
day. When the two disagree, the rule is right and this file is history.

## The app id

- The published app id is `com.mecloud` — the original submission's
  typo, now LOAD-BEARING: the id is the app's platform identity
  (pairing, install base, inter-app API), so publishing under the
  corrected spelling would be a new app and would orphan every paired
  device. Everything derived keeps the typo: the store URL
  (`https://homey.app/a/com.mecloud`) and the id the extension uses to
  address this app. Never "fix" the missing `l` anywhere — manifest,
  code or docs links (a README "fix" once turned the working store
  link into a 404; reverted, 2026-08).

## Capabilities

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
- Runtime capability options (`getCapabilitiesOptions` → pairing details
  and `setCapabilityOptions` at init) must be complete option objects,
  and only for capabilities the device actually gets: device-level
  options shadow the manifest's per capability (a bare `{max, min}`
  would drop the manifest step/title), and setting options on an absent
  capability fails. Temperature ranges/steps/titles live in the compose
  manifest; the only runtime options are enum values (thermostat modes,
  fan speeds).

## Flow cards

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
