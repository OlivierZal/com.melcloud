---
paths:
  - 'drivers/**/*.mts'
  - 'types/**'
  - 'tests/unit/*-{device,driver}.test.ts'
  - 'tests/unit/{bases,operational-state-labels}.test.ts'
---

# Drivers and devices

The record is `.claude/decisions/devices.md`.

- A driver's id is a contract with every paired device. Its prefix says
  which account it belongs to (`toApi`): no list of drivers per account
  exists.
- Shared behaviour lives in the base classes of `drivers/`. A driver's own
  classes hold its converters, its capability policies and its manifest.
- `BaseMELCloudDevice` prefixes every line with the MELCloud id. A name is
  for a message shown to its user.
- A Home driver shows only what the MELCloud Home app itself shows.
- `isOwner` gates nothing: that app narrows its screens for a guest, and the
  server does not. What gates a capability is behaviour checked on the
  server.
- A value the facade reads as `null` clears the capability. The tolerance
  for a word nobody modelled lives in melcloud-api: a converter here picks a
  field.
- The facades give instants and units. Never derive one from a string of
  the wire.
- The state `defrost` is the freeze stat, the frost protection of the
  installation. Its id stays, since flows have it stored, and its title says
  "Freeze protection". A real defrost is `alarm_generic.defrost`, on Classic
  alone.
- Converters that look alike in two drivers stay apart, by decision: the
  record says which ones and why.
