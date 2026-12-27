---
paths:
  - 'drivers/{base,classic,home}-report.mts'
  - 'lib/is-total-energy-key.mts'
  - 'tests/report-mocks.ts'
  - 'tests/unit/{classic-report,home-report,is-total-energy-key}.test.ts'
---

# Energy reports

The record is `.claude/decisions/energy-reports.md`. Each figure below was
measured; read it before moving one.

- Homey Energy counts a device from the changes of its `meter_power`,
  credited to the hour of the write, and from nothing else. An energy
  driver owes it a meter that moves on every day the unit consumed.
- A device reports with both cadences or not at all (`energyReports`).

## The schedule

- Each device takes its own instant in the window its slot is spread over,
  a hash of its id. A window never opens before its slot. Five past the hour
  is a floor, the figures of the closed hour not being there before. The
  Classic nightly reads stay in the hour after midnight's, a safety for the
  days the clocks change.
- A failed run is retried a quarter of an hour later, then twice as long
  each time, up to four hours, while that comes sooner than the cadence.
  Only a success ends the streak.
- One chain of timers per report: a run arms the next one only in the
  generation its own timer was armed in. No report starts once Homey has
  unloaded the device.
- An hourly read of Classic's lifetime figure, a meter run from the hourly
  figures and a meter fed from the listing were each weighed and refused.

## MELCloud Home

- The reports are built on hour buckets, the finest grain there is. Power
  is an average over them.
- A bucket joins a lifetime total once it has closed and stood four minutes
  (`SETTLED_BUCKET_AGE`). The cursor is a watermark over the starts of the
  buckets.
- Runs that overlap take turns, and downtime is caught up a week per run.
- When a choice has to err, the meter falls short. It never invents energy.
