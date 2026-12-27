# Accounts, sign-ins and syncs: the record

The dated record behind `.claude/rules/sessions.md`. A rule says what holds
now; an entry here says what was measured, and what was refused, on its
day. When the two disagree, the rule is right and this file is history.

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
  units — the no-device hints, `settings-page.md`). The credential rejection is keyed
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
  page's account hints listen to (the no-device hints, `settings-page.md`):
  one event per line written — never a poke per sync —, so an open
  page hears the restored session's first sync land, and a device
  paired while it is open. Both widgets hear it too, for the lists
  their pickers are filled from (the late-list entry of `widgets.md`).
