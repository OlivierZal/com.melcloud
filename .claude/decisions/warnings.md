# Warnings and availability: the record

The dated record behind `.claude/rules/warnings.md`. A rule says what holds
now; an entry here says what was measured, and what was refused, on its
day. When the two disagree, the rule is right and this file is history.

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
  SDK's availability record holds why the two waits differ, and what is not known.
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
