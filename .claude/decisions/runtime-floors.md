# Runtime floors: the record

The dated record behind `.claude/rules/runtime-floors.md`. A rule says what holds
now; an entry here says what was measured, and what was refused, on its
day. When the two disagree, the rule is right and this file is history.

- The webview runtime floor (es2023: no `Object.groupBy`, no iterator
  helpers, no `v` regex flag) is enforced by a scoped lint block over
  `public/`, `settings/`, `types/widgets.mts` and `widgets/*/public/`
  — the tsconfig cannot express two runtimes in one project. It is
  DERIVED, not preventive: the Homey mobile app requires iOS 16.4 or
  later (App Store, read 2026-08-11), and a Homey app only ever gets
  the system WebKit, so the worst legitimate engine is iOS 16.4's —
  es2023-complete, short of every es2024 gain (`Object.groupBy` and
  `Promise.withResolvers` need Safari 17.4, the `v` flag 17). es2024
  becomes derivable the day that App Store minimum reaches 17.4;
  Android never binds the floor, its System WebView being evergreen. A
  `tsconfig.webview.json` (target/lib ES2023) would be the stronger
  form, but was probed and refused (2026-08-06): `include` does not
  bound the project — tsc checks the import CLOSURE, and the
  webview-facing types import the drivers' type barrel, reaching
  node-side es2024/2025 code. Revisit only if webview-facing types get
  decoupled from driver classes (pure DTOs).
- TWO floors coexist, on UNRELATED engines — never let one move the
  other. The **webview** floor is es2023, held by the system WebKit
  that iOS 16.4 minimum implies and no Homey firmware can rejuvenate:
  it stays enforced by the scoped lint block above, and the danger
  there is APIs, because esbuild lowers syntax but NEVER polyfills.
  Severity differs by channel: under a sub-es2024 target esbuild
  defers a `v` literal to a `new RegExp` call, so a webview escapee
  throws at RUNTIME inside the feature that runs it, not at parse — a
  narrower blast radius than the node-side tsc path, which emits the
  literal verbatim; the ban is the same either way. The **node-side**
  floor is the Homey's own Node, held by the manifest's
  `compatibility` declaration, NOT by a check.
- The CSS half of the webview floor is `css/use-baseline`, bound in
  the configs preset (5.0.0) to the same iOS 16.4 WebKit through the
  one knob the rule has — Baseline year 2022, the last year every
  entry of which sits inside that engine — plus an exact-name
  allowlist of what WebKit shipped BEFORE the floor and Baseline dated
  later, by its last core browser (`color-mix`, Safari 16.2;
  `mask-image`, 15.4; `outline`, dated by 16.4 itself). Measured over
  this app's ten stylesheets at adoption (2026-09-07): seven
  rejections under the bare year — `color-mix` ×3, `outline` ×3,
  `mask-image` ×1 — every one on the allowlist, zero under the bound
  rule, and `eslint --print-config` identical across the bump on every
  non-CSS file. A future rejection is settled against MDN's
  browser-compat data, never locally: a feature Safari 16.4 or older
  ships re-enters the allowlist in configs with its release (a configs
  release, adopted by pin bump); anything newer is rewritten. No
  `css/use-baseline` override lives in the overlay or inline, and the
  year and the list move only with the App Store minimum configs'
  `ios-floor-watch.yml` records.
- A floor is declared from WHERE THE CODE RUNS, never from what a
  dependency happens to require, and this app runs on every Homey Pro,
  the 2016-2019 models included. `compatibility: ">=12.9.0"` is
  Athom's own documented Node 22 boundary ("as of Homey v12.9.0, all
  Homey platforms run apps on Node.js v22"), and it already covers the
  `engines` of every shipped dependency. Raising it cannot ask for a
  newer Node: the manifest names a version of Homey, never a model nor
  a version of Node, and the two firmware lines (the 2016-2019 models,
  the later ones) are numbered independently over the same range, both
  on a stable 13.x (13.5.0 on the older line, September 2026). So the
  floor is the LOWEST Node among the models served. A newer one on the
  later models would not move it: code written for that Node would
  install on the older ones too, and fail there. What lifts it is the
  owner's decision to stop serving them, never a firmware.
- The package's own `engines` answers a DIFFERENT question — what the
  toolchain needs in order to install and run this tree — and is
  derived from the installed dependency tree exactly as configs derives
  its own, never copied from a sibling or nudged by hand (measured
  2026-09-28 over the lock's `engines` fields: `@olivierzal/configs`
  7.0.0 and, through it, `eslint-plugin-es-x` 10.0.1 require
  `^22.23.0 || ^24.18.0 || >=26.4.0` — the only two entries binding
  above 22.22.2 / 24.15.0 / 26.0.0 —, the value `engines` and `.nvmrc`
  carry; re-derive it when the tree moves). It states nothing about
  the device, and CI's `22.20` coverage leg legitimately runs BELOW it:
  that leg is the on-device fleet floor (a Pro 2019, measured 2026-08),
  and the reusable CI sets no `engine-strict`, so `npm ci` warns there
  rather than fails. Neither floor ever moves the other.
- Node-side runtime APIs above es2022 are therefore LEGITIMATE:
  `toSorted`/`toReversed` (Node 20), `Object.groupBy` (Node 21) and
  `Promise.withResolvers` (Node 22) all predate the declared engine,
  and `@olivierzal/homey-kit` already calls `toSorted` inside the
  boot path every app runs. Never rewrite one away for an engine the
  manifest does not claim — `unicorn/no-array-sort` mandates
  `toSorted` anyway, and a hand-rolled replacement is a readability
  regression for nothing. The same holds for syntax: `files.mts`
  reads its JSON through import attributes, the statically analysable
  form, and node-side regexes take the family's `v` flag — only the
  webview globs step down to `u`, and that step-down is the scoped
  block's job, never a second overlay.
