# Energy reports: the record

The dated record behind `.claude/rules/energy-reports.md`. A rule says what holds
now; an entry here says what was measured, and what was refused, on its
day. When the two disagree, the rule is right and this file is history.

## What Homey Energy counts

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
  entry below) — which is also why a Classic day
  reaches Energy the night after, as one bar. The day report is
  `GET /api/manager/energy/report/day?date=YYYY-MM-DD`
  (`electricity.devices.consumed[deviceId]` is
  `{ name, total, period, price }`), readable through `homey api raw`.

## The reports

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
  melcloud-api 62.0.0 and its energy record hold the wire's side). One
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
  energy record holds both) — and four minutes are what counts the hour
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
  reads with a 500 or a 502 at every hh:05 (melcloud-api's energy record,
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
  Energy (the first entry of this file). The streak ends only on a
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
