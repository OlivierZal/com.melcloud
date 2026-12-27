# The settings page: the record

The dated record behind `.claude/rules/settings-page.md`. A rule says what holds
now; an entry here says what was measured, and what was refused, on its
day. When the two disagree, the rule is right and this file is history.

- Widget webviews get Homey's injected class-based stylesheet and the
  `--homey-*` design tokens at runtime; that stylesheet is not in the repo
  and not available offline.
- The settings page (`settings/`) uses Homey's official `homey-form-*` /
  `homey-button-*` classes; `settings/index.css` only fills documented SDK
  gaps (date inputs, checkbox `:indeterminate`, disabled greying and
  freeze dim, hidden/injected-cascade specificity) and app-specific
  design.
- Dirty-gating: `createDirtyGate` (`@olivierzal/homey-kit/webview`) is
  the ONE primitive behind every
  webview Apply/Refresh pair (settings sections, frost/holiday/overheat
  panels, the credentials section, the ATA group widget) — never
  re-derive its invariant at a call site. The gate also freezes the gated
  fieldsets while a request is in flight (container `disabled` +
  `aria-busy`, so a control's own domain `disabled` survives the thaw):
  every success path rewrites the fields, so a mid-flight edit would be
  silently clobbered — pass every region the arming source reads through
  `fieldsetElements`. Arming comes from exactly ONE source, exclusive by
  type: baseline mode (`serialize`, a pure snapshot diffed against the
  saved baseline) or predicate mode (`isActionable`, for wire protocols
  that cannot express every form divergence — an emptied field means "no
  instruction" and is omitted from the request — with no baseline to
  retain stale form state); the ATA group widget arms through its body
  builder this way, and the credentials section arms only when both
  fields are filled (its Reset button rides the gate as a Refresh —
  greyed by busy alone; in predicate mode `markSaved` only re-evaluates).
  A baseline `serialize` must stay a PURE form snapshot, never a
  request-body builder
  (those filter null deltas out and desync the pristine check — the
  historical heatzy bug), and disabled greying styles
  `[class*='homey-button']:disabled` generically, never a per-class list
  (a class list silently missed renamed buttons).
  The kit's own suite locks the behavior — a change to the gate is a kit
  release, adopted here by an exact-pin bump.
- The credentials prompt is for accounts IN USE only (#1608): an
  account with no paired device never takes the credentials form nor
  keeps the settings panel open — residual credentials on it are
  nothing to fix, the same rule that gates the session-lost timeline
  notification (a form offered for an unused account is where a user
  types the wrong password). Among the accounts in use, signed-out
  outranks incomplete (missing half the credential pair), which
  outranks EMPTY (signed in, its listed registry holding no unit at
  all): the first stopped serving devices, the second still does, and
  the third is explained by the hint under the picker. An account that
  is signed in, LISTS units and has none of them added takes no
  attention either: it is in order, and the no-device hint in the
  device-settings area (below) says where pairing starts.
- The empty-account hints (46.12.0) appear only in the account's OWN
  contexts, never globally, so a user of one platform never reads about
  the other's account: that dialect's pairing (`list_devices` throws
  `pair.accountEmpty.<api>`, which Homey shows in place of the empty
  list), that dialect's selection on the settings page (the
  `empty_account` hint, and the post-login alert that outranks the
  device check's "add a device"), and the Classic tiles
  (`classicAccountEmpty`, `warnings.md`). All three read
  `isAccountEmpty(api)` on the app: listed (`isRegistryListed`) and
  empty. A Classic account emptied that way is the signature of the
  move to MELCloud Home, which every hint names; the wording stays "no
  unit the app can read", because a listing whose every entry the
  library dropped empties the registry too.
- The no-device hints follow the same scoping for the opposite
  condition: an account signed in and LISTING units, none of which is
  added to Homey. On the settings page a sign-in to such an account
  alerts `settings.devices.none.<api>` on BOTH dialects (until then the
  Classic path filled the zone panel and said nothing, the Home path
  alerted a dialect-blind "add a device"); the stale-list and
  empty-account alerts outrank it in `#postLoginMessage`, each
  explaining why there is nothing to add, and the one `NoDeviceError`
  class carries the message, keyed by account — the boot validation
  catches it to keep the Classic session valid, since an account with
  nothing to show is not an auth failure. Page open never alerts:
  the `unpaired_accounts` hint inside the "All device settings"
  fieldset renders one line per such account (signed in, not empty,
  no paired device of its own prefix), refreshed at boot, after a
  sign-in and after a sign-out, and never for a signed-out or an
  emptied account. BOTH settings-page hints are re-judged once more on
  the app's `accountupdate` realtime, pushed by the unit-count change
  gate (`#logUnitCounts`, the registry-sync entry of `sessions.md`) — on a count
  change only, never per sync: the page re-probes
  `/sessions/:api/empty` for both accounts and `/settings/devices`
  (where the devices are), then re-renders the two hints and the
  attention/collapse state exactly as at boot, alerting nothing (a
  failed probe reads as not empty / no change) and never touching the
  credentials fields. Without the push, a page opened before the
  restored session's first sync landed probed an UNLISTED registry
  (not empty by definition) and, with no paired device, no
  `deviceupdate` would ever have refreshed it: the empty-account hint
  could never appear, and the no-device hint that stood in could
  never swap out. The same push lives in com.heatzy, for its own hints.
  A signed-in account the page holds NO zone of is read again on it too
  (`#fillMissingZones`, 46.22.1): melcloud-api 63.0.0 answers a stored
  MELCloud Home session before its first listing, where the page used to
  wait for that listing, so a page opened on an app that had just
  restarted kept an empty picker until it was reopened (seen on a real
  Homey, no Home zone for about three seconds; Classic had always been
  so). An account whose zones the page holds is NEVER read again: a first
  draft did, and an app restarting under an open page, its registries
  empty for that moment, emptied the picker and lost the user's edits.
  Both routes read the registries, so nothing is asked of MELCloud. The
  zone picked stays picked, unless the late list makes its building a
  house both accounts share: the selection follows it there and the
  panels read the house, the target having changed. A session lost for
  good reaches the page by a push of its own, `sessionlost` with the
  account's name (`#announceSessionLost`, once the loss is no longer
  stale, paired device or not): the page held that account signed in
  until it was reopened, its form folded. It treats the loss as the
  sign-out it is (`#onLogOut`: zones dropped, hints and visibility
  re-judged) and turns a FOLDED form to the account that needs
  attention, as at boot (`reopenOn`); an open form keeps its account and
  what is typed in it, unless no account in use is left to fix, which
  folds it as any re-judgement does. The page reads nothing back on that
  push, by design: `isAuthenticated()` is false for a Classic session
  still being restored, so a re-read of `/sessions/:api` on any account
  push would sign out, on the page, an account that is merely starting.
  The counterpart, `sessionrestored`, says the account is signed in
  again, by a retry of the app or a sign-in made elsewhere
  (`#notifySessionRestored`, sent whether or not the loss earned a
  notification): the page takes it at its word and reads back what it had
  dropped, as on `accountupdate`. Without it the page would hold signed
  out, until it was reopened, an account that works again. Pairing
  carries the mirror hint: a credential
  refusal (`AuthenticationError`) on a driver the app judges
  misdirected (`isPairingMisdirected(api)`, the ONE place the rule
  lives: this account holds no paired device of its own prefix while
  the OTHER account is signed in and lists units — listed and
  non-empty) throws `pair.rejected.<api>` from the login handler —
  Athom documents that a thrown Error's message is shown in the
  wizard — because the wizard was most likely opened on the wrong
  dialect's driver. An account with a paired device is in use whatever
  the other lists, so a lost session or a mistyped password on it, and
  every repair (the device under repair is its own), keep the plain
  refusal, `false`, which Homey words itself as wrong credentials; the
  `RegistrySyncError` leg is untouched. A sign-in MELCloud did NOT judge
  never answers `false`: blocked for a while after too many attempts, or
  left without an answer, it throws the sentence the settings page shows
  too (`describeUnjudgedSignIn`, `lib/unjudged-sign-in.mts`). Until
  2026-12-22 the first read as wrong credentials in the wizard, and the
  second as a line of the network stack, in English, in both places. The
  technical reason is in the log, on the library's line
  (`Sign-in did not complete:`). Every one of these texts names
  its own dialect's driver prefix verbatim (`[Classic]`/`[Home]`) and
  never the other's, which the suites pin per locale
  (`tests/locales.ts`).
- The error history (settings page) lists on the click only — a read at
  boot held first paint and raised its alert unprompted (45.2.3) — and
  its "since" field always states what the list covers: it opens on the
  default range (30 days, the library's `period` 29, from the phone's
  `Temporal.Now`), holds no day past today, and fills back to the
  default when "Show" finds it cleared. "Show" replaces the list,
  "Previous month" appends the window before the listed one and moves
  the field back to its start, and the whole section freezes
  (`disabled` + `aria-busy`) while a read runs; a failed read leaves
  the list as it was. The one summary line is worded by
  `Intl.PluralRules` on the page language, so each locale's
  `settings.errorLog.summary` carries every CLDR category its language
  gives a count — `two`/`few`/`many` in Arabic, `few`/`many` in Polish
  and Russian, `many` for the Romance millions — and never fewer than
  English's `one`/`other`, which the typed locale map requires of every
  language, Korean's unused `one` included; an empty range reads its
  own sentence (`empty`). The suite pins each locale against the
  runtime's rules. Which entries a page holds is the library's rule on
  both accounts (melcloud-api 60.9.0): the Classic wire windows its
  own, and the Home entries, which each unit answers as one log, are
  filed by `isWithinErrorLogWindow` against the page's start and the
  query's `to`, their day read in the Homey's time zone. The route
  takes `from`, `period` and `to` and no `offset`: every page since
  2023 pinned `from`, where the library ignores an offset, so a page is
  the newest (no `to`) or a chained one — the two shapes whose end the
  query itself states, which an offset page's does not.
- Settings-CSS sharing — VERDICT (2026-08, after the `./dom` adoption):
  the cascade fixes STAY LOCAL, in all three apps. Two independent
  reasons, either sufficient. (1) The kit ships no stylesheet and
  exports no CSS entry (`.`, `./dom`, `./manifest`, `./node`,
  `./settings`, `./testing`, `./types`, `./webview`, `./widget` — all
  JS): sharing them would mean inventing a CSS delivery path, and since
  webviews load plain `<link>` tags from the packaged app, each app's
  `bundle.mts` would have to copy the file into `.homeybuild` at
  package time. That is a new packaging contract, not a 15-line move.
  (2) Only about a third of the file is generic by construction — the
  rules encoding a kit or SDK contract rather than app design:
  `body fieldset[hidden]`, the `.homey-form-group` checkbox-set restack
  and its sibling margin, `[class*='homey-button']:disabled`, the
  `busy-scope` pair and the `fieldset[disabled]` pair (the dirty-gate
  freeze contract), plus the `:indeterminate` checkmark. The rest is
  this app's own: the zone select, the error-log table, the
  `datetime-local` holiday inputs, the credentials summary and its
  reset button. A shared file would therefore carry a minority of the
  lines while adding a delivery mechanism to three apps. Revisit only
  if the kit gains a stylesheet export for other reasons — never as a
  standalone refactor.
- The injected sheet resets `fieldset.homey-form-checkbox-set` /
  `-radio-set` with `all: unset`, which leaves `display: inline` — and
  WebKit renders inline fieldsets atomically, so SIBLING sets tile side
  by side (the 45.7.5 settings regression; a single set per section had
  hidden it for years). `settings/index.css` restacks them with a
  higher-specificity block rule. That is the general rule for ANY own
  rule that must beat the injected sheet. `homey.js` APPENDS that sheet
  to the head once the page has loaded, after the page's own, so a tie
  goes to Homey and an own rule holds only by weighing more. The sheet
  is in no package, but it can be read off a Homey
  (`homey api raw --path /manager/webserver/assets/css/homey.css`, then
  the six partials it imports; read 2026-12-23): its form controls sit
  at (0,1,1) (`select.homey-form-select`, `fieldset.homey-form-fieldset`,
  each opening on `all: unset`), its button colours at (0,2,0)
  (`[class*='homey-button'][class*='-primary']` sets
  `--homey-button-background`), and its heaviest rules at (0,2,1):
  `fieldset.homey-form-fieldset > :first-child` and `> :last-child` zero
  the outer margin, and a select's `:hover`, `:active` and `:focus` set
  its `box-shadow`. So the own rule needs an ancestor selector —
  `body fieldset[hidden]`, `body fieldset[disabled]`,
  `body fieldset.busy-scope`, the `.homey-form-group` restack — never a
  bare (0,1,1) form. No selector names an id any more
  (`css/selector-complexity`, configs 10.2.0), which used to win by
  weight alone: a rule chains the Homey class its element carries
  (`.homey-form-select.zone-picker`) or names the Homey container above
  it (`.homey-form-fieldset .account-hint`), never one class alone, and
  a rule of that weight, (0,2,0), that sets a block margin must not sit
  on the first or the last child of a `fieldset.homey-form-fieldset`.
  Before the sheet was read, a probe stood in for it with a hostile rule
  at (0,1,1) on every element, first then last: in WebKit, 2026-12-22,
  no computed value of the five app pages moved with the ids gone, where
  the one-class spelling lost 130. Read against the real sheet, every
  converted rule of the settings page outweighs every rule that sets the
  same property on its element. The widgets' sheet is not served at that
  address and was not read. Any markup change that multiplies
  `homey-form-*` elements needs an on-device cold-open check: the
  injected sheet's resets make untested combinations render arbitrarily.
