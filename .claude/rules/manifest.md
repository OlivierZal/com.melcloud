---
paths:
  - '.homeycompose/**'
  - 'drivers/*/driver*.compose.json'
  - 'drivers/{base,classic,home}-driver.mts'
  - 'lib/{capability-flow-step,opt-in-capabilities}.mts'
  - 'scripts/sync-capability-definitions.mts'
  - 'vendor/**'
  - 'tests/unit/{borrowed-labels,capabilities-options,capability-definitions,capability-flow-step}.test.ts'
  - 'tests/unit/{driver-compose,flow-cards,manifest}.test.ts'
---

# The manifest

The record is `.claude/decisions/manifest.md`.

## Capabilities

- A `capabilitiesOptions` block that every driver defining it writes alike
  lives in the `defaults` template. One that only some of them share stays
  written in each, held identical by `tests/unit/driver-compose.test.ts`: a
  second template would erase the first one's whole property.
- A capability that one driver configures otherwise stays per driver.
  Never rely on which of a template and a driver wins.
- Options given at run time replace the manifest's for that capability.
  Give a complete object, and only for a capability the device has. The
  ranges, steps and titles live in the manifest.
- `target_temperature` declares no `step` in any driver: all of them or
  none.
- `measure_signal_strength` is opt-in on every driver.
  `withoutOptInCapabilities` filters it, so `getRequiredCapabilities`
  answers its raw list.
- `vendor/capabilities/` holds copies of homey-lib's definitions, refreshed
  by `node scripts/sync-capability-definitions.mts`. A bump of homey-lib is
  checked twice: the definitions, and the wording the app borrows
  (`borrowed-labels.test.ts`).

## Flow cards

- The app registers one listener per capability card that `app.json`
  declares. Homey refuses a second one at every boot, so a driver never
  registers its own.
- A card's device filter is
  `driver_id=<the drivers whose manifest declares the capability>&capabilities=<the capability>`.
  An action names only drivers that write it.
- A declared card the runtime cannot hand out throws from `onInit`. Never
  catch it.
