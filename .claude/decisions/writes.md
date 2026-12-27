# Writes, read-backs and failure lines: the record

The dated record behind `.claude/rules/writes.md`. A rule says what holds
now; an entry here says what was measured, and what was refused, on its
day. When the two disagree, the rule is right and this file is history.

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
