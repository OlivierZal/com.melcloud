# Widgets: the record

The dated record behind `.claude/rules/widgets.md`. A rule says what holds
now; an entry here says what was measured, and what was refused, on its
day. When the two disagree, the rule is right and this file is history.

- The ATA group widget's target temperature is a SELECT, never a
  free-text number: a phone keyboard let a decimal separator through and
  the widget sent the truncated integer ("23," → 23). Its options are
  GENERATED from the grid the app serves with each capability, never
  hardcoded: MELCloud accepts HALF degrees, and a whole-degree picker
  would forbid what the truncating input merely mangled. The bounds are
  the DRIVER MANIFEST's narrowing (`target_temperature`: 10–31) over the
  vendored node-homey-lib generic definition (4–35). The STEP is the
  capability's own: node-homey-lib declares no root `step` for
  `target_temperature` (only `decimals: 1`), and states 0.5 on its flow
  action's range argument — `lib/capability-flow-step.mts` reads exactly
  that. Using a flow-arg field as a UI grid IS an inference; it is
  taken deliberately because the value is Athom's own and the vendored
  copy sits under the drift test, so an upstream change surfaces
  instead of rotting. NEVER re-declare a `step` in the driver manifests
  to get one: a partial explicitation (declared on some capabilities,
  absent on others) is an asymmetry no reader can explain — all or
  nothing (decision, 2026-08). Only the cooling floor comes from
  melcloud-api (`ClassicTemperature.coolingMin`): it is mode-dependent,
  which no manifest can express. An untouched or mixed mode keeps the
  widest range, since the device's own mode stays in place, and a device
  reporting an off-grid value keeps it as an option, so nothing it holds
  becomes unselectable or gets silently dropped. Labels are formatted in
  the page language (a comma in French) while the option VALUE stays the
  wire form. The offered envelope is deliberately the UNIVERSAL one: a
  group may mix models. The write of ONE unit is held API-side to the
  limits it reports for its mode (`MinTempCoolDry`/`MaxTempHeat` and
  friends), each unit of a Home building included. A Classic zone is sent
  the value as asked, in one request, and what each unit does with it is
  MELCloud's to settle (melcloud-api 66.0.0, which took back the range
  65.0.0 had held a zone to). Never duplicate that clamp widget-side.
- The ATA group widget's real-time path (`deviceupdate`, debounced)
  resyncs only PRISTINE controls: one still showing what the zone held
  follows the stream, one the user moved keeps the edit, and no
  baseline moves — the gate runs in predicate mode, so the body builder
  re-judges the kept edits against the zone's NEW state: Update greys
  exactly when every edit was caught up (a button that would send
  nothing must not arm) and re-arms the moment one diverges again. A
  caught-up control has, by the same value judgment, rejoined the
  stream. `SetTemperature` resyncs LAST so its grid rebuild reads the
  mode the same sync settled, and a kept edit the new floor no longer
  offers blanks to "no instruction" — the form never displays a value
  no request could carry. Full resyncs stay full: initial load, zone
  switch (an edit is a zone-scoped statement, not a portable one) and
  Refresh, which remains the deliberate way back to the zone's current
  state. A zone switch takes effect BEFORE its read, not when it lands
  (46.18.0): `fetchValues` first repaints the form from what is known
  of the new target, nothing for one never read, which greys Update.
  Until then the form kept the previous zone's values, armed, for as
  long as the read took, and a tap on Update sent that whole state to
  the zone just picked (reproduced: a `PUT` to the new target).
- `always_on` ("Disable shutdown from Homey") holds for a group write
  too (46.19.2). The setting lives in the device's own write path
  (`#outgoingValue` coerces a switch-off to `true`), and the ATA widget
  writes through the facades, outside that door: until then it switched
  such a unit off. `updateTargetAtaState` now refuses a `Power: false`
  as a whole, before anything is sent, when a paired AIR-TO-AIR member
  of the target has the setting on, with `errors.shutdownDisabled`: the
  message names those members and quotes the setting's label, language
  by language (pinned against `.homeycompose/drivers/settings/options.json`
  in `tests/unit/app.test.ts`). A unit of another type in the same zone
  does not count: a group write reaches the air-to-air units alone
  (melcloud-api's `@classicUpdateDevices({ type: Ata })`, the Home
  building's ATA fan-out). A switch-on and a change that leaves the
  power alone go out as before. Refused rather than coerced: the write
  is one state for every member, so a coerced power would switch on, or
  a dropped one leave on, the members the user did ask to switch off.
- An ATA group write the app refuses shows its message on the widget's
  `#update_error` line (the widget SDK has no alert) and leaves the
  edit armed for a retry; the line clears once a write lands or the
  zone changes, and the widget resizes only when the line was showing.
  The target is pinned at the click: the picker stays live during the
  request, so the accepted body is filed under the zone it was sent to,
  the form is rebaselined and a refusal shown only while it still shows
  that zone. Reads pin their zone the same way: an answer the picker
  moved away from is filed under its zone and paints nothing, form or
  scene (`fetchValues` answers `null`), the zone now shown having a
  read of its own.
- Both widgets follow a list that lands after they loaded. The app
  pushes `accountupdate` when what an account lists changes (the
  unit-count change gate, `sessions.md`), and each widget
  reads its lists again on it. Until then a widget loaded while the app
  was restarting found nothing, no picker and no form, and nothing
  would ever fill it; and since melcloud-api 63.0.0 one account can
  list seconds after the other, which left a stored default of the late
  account on the placeholder (ATA) or on another unit (charts). The
  lists are taken on two conditions. They must have GROWN (`hasGrown`,
  `public/widget.mts`), judged per account: neither account lists less
  than the widget was filled from, and one lists more. An app that has
  just restarted lists nothing for a moment, and the settings page's
  first draft of the same idea emptied its picker on exactly that. And
  nobody may have TOUCHED the widget (`#isTouched`, set by the first
  `change` on a picker or a value): an untouched widget is what a load
  made it, so the refill IS a load, pickers emptied, stored defaults
  applied, zone read or chart drawn, with nothing to carry over. A
  touched one keeps what it shows, as it always did. The listener is
  registered BEFORE the first read, so no listing falls between the
  two, and nothing is awaited between the judgement and the filled
  pickers, so of two reads in flight only one builds the form
  (`NOTHING_LISTED` is the sentinel the first fill is known by). The
  ATA widget takes its new height BEFORE it reads the zone (`ready`
  heights are one-shot, and the form stands whatever that read
  answers); a draw sizes the charts widget, as every draw does. A widget
  opened on an app that answered nothing fills in the same way: the line
  that said so (`init_error`) goes with the first late list, and the ATA
  widget reads the capabilities of its form with its lists, not before
  it listens (until 46.22.2 that first failure left it deaf). So the
  ATA picker's `populateZoneOptions` REPLACES what it offers, the "no
  zone" placeholder included, and the charts pickers' listeners read
  the line-up from fields (`#devicesByChart`, `#dailyOnlyZones`), never
  from a closure over the first list.
- In the suites, a picker filled with ONE option reads `value === ''`
  (`selectedIndex` -1) where WebKit selects that option: happy-dom,
  seen in the charts suite (2026-12-23), where the widget then asked
  for `/targets//logs/…`. Two options and the first is selected, as on
  a device. Give a picker fixture two entries before reading its value.
- Widgets ship separately; they cannot share files at runtime. The zone
  selector's ghost styling is deliberately duplicated as byte-identical
  `styles/zone-select.css` twins, pinned by `tests/unit/widget-styles.test.ts`
  — edit both or the suite fails.
- `ata-group-setting` animations are WAAPI on compositor-only properties
  (`transform`/`translate`/`rotate`/`scale`, `opacity`): no per-element
  `filter` on particles (a blur per smoke puff collapsed real devices),
  no rAF loops, budgets on particle counts. Individual transform
  properties compose without clashing on `transform`.
- Animation orchestration is AbortController-based: the scene controller
  owns spawn loops, each flame owns its smoke chain via its own
  controller, `applyAnimation` is guarded by a generation token re-checked
  after every await, and the mode→scene mapping lives in one pure resolver
  (`MODE_SCENES`). Fetches happen BEFORE teardown so failures leave the
  running scene untouched. Desktop POCs lie about widget-scale
  performance: dozens of flames × per-flame chains is the real load —
  measure with a widget-scale harness before trusting an animation change.
- `charts` uses Chart.js v4 tree-shaken registration. `border.dash` styles
  the grid lines (the axis border is always solid) — that is v4 semantics,
  not a bug. Legend-toggle state is index-keyed or identity-keyed inside
  Chart.js and does not survive config replacement: visibility is carried
  across refreshes by label (`#captureHiddenByLabel`).
- Scale ids are `xAxis`/`yAxis` because the id-length lint bans `x`/`y`
  keys.
