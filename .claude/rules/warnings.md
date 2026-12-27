---
paths:
  - 'drivers/{base,classic,home}-device.mts'
  - 'drivers/base-report.mts'
  - 'lib/last-communication-date.mts'
  - 'tests/unit/{classic-device,home-base-device,last-communication-date}.test.ts'
---

# Warnings and availability

The record is `.claude/decisions/warnings.md`. Read it before diagnosing a
unit shown offline: it lists what each picture means.

- Three channels, by how long the condition lasts. `setWarning` is a toast
  for a single failure, and resets itself in the same call, on purpose.
  `holdWarning` and `releaseWarning` hold a condition that a periodic pass
  sees begin and end. `setUnavailable` greys the tile, on the facade's
  `isAvailable` alone.
- Held reasons are a closed list in order of priority (`HELD_WARNINGS`). A
  device shows the highest one, and releasing it uncovers the next.
- A unit missing from a listed registry is unreadable, and held. Before the
  first list it is only the start of the app, and a toast.
- An energy report holds its reason from the third failed run in a row. It
  never toasts.
- `unitError` is a fault the unit itself reports, in MELCloud's words. It
  never touches availability: a faulted unit still answers.
- A held reason is logged when it begins and when it ends, never at each
  sync.
- An "available" Home tile does not mean a connected unit: melcloud-api
  waits an hour there, and a day on Classic.
- An order that a Classic unit did not receive says so (`reportOrder`) and
  leaves the tile available: a device made unavailable refuses its flows
  too.
