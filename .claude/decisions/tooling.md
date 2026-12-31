# Tooling and shared packages: the record

The dated record behind `.claude/rules/tooling.md`. A rule says what holds
now; an entry here says what was measured, and what was refused, on its
day. When the two disagree, the rule is right and this file is history.

## The Node to develop on

`.nvmrc` holds `26` since 2026-12-31, by a decision made in configs, whose
record on dependencies has the reasons and the measures. Until then it
named the install floor, 22.23.0. `engines` did not move, and
`.homeybuild` comes out the same to the byte on 22.24.0 and on 26.15.1.

The CI keeps its 22 and 22.20 legs, whose suites are now alone in testing
the app on the Homey's Node. Athom's CLI gains by the move: it asks for
Node 24 or newer, and `npx homey` settled for 4.4.0 under Node 22 where
Node 26 takes 4.10.0.

## Commands

Run the FULL suite before any push — CI runs all of it and each step has
caught real failures that the others miss:

- `npm run format` / `npm run format:fix` — prettier (eslint does NOT
  cover formatting). It owns `.html` layout too: indentation, attribute
  wrapping and the ` />` on void elements are its call, and the
  `html/` rules that contradicted that output are off in the preset.
  Only `coverage/` and `.homeybuild/` escape it, through `.gitignore` —
  the pages under them are generated.
- `npm run lint` / `npm run lint:fix` — ESLint (needs its 8 GB heap; also
  lints CSS and HTML via the css/html plugins, and JSON, YAML and
  Markdown through the preset's own blocks). What the html plugin
  keeps is what prettier does NOT do: `head-order`, `sort-attrs` (`id`
  before `class`, then alphabetical — the pages already comply, so its
  silence means conformance, not absence) and
  `no-whitespace-only-children`, plus the quality rules.
- `npm run typecheck` — TypeScript 7, reached by its explicit path,
  `node ./node_modules/@typescript/native/bin/tsc`. Never shorten it.
  Not because a bare `tsc` runs the wrong compiler today: re-measured
  2026-11-22, in this tree and in fresh installs under npm 10.9.8 and
  11.20.0, `.bin/tsc` is the native 7.x compiler and `tsc6` the only
  shim of the TypeScript 6 compat package (it was the other way round
  when the layout was adopted, in August 2026). Two installed packages
  declare a `tsc` bin, `@typescript/native` and `@typescript/old` (the
  TypeScript 6 the compat package depends on), and npm gives the shim to
  one of them: the explicit path names the package the script means, so
  a layout change fails loudly instead of swapping the compiler behind
  the shim. `@typescript/native` is the npm `typescript` package at 7.x;
  the TypeScript 6 JS API stays installed as `@typescript/typescript6`,
  aliased under the `typescript` name for the tools that declare a
  `typescript` peer (typescript-eslint). TypeScript 7.1 ships a
  programmatic API, but every typescript-eslint package still declares a
  TypeScript 6 peer (`<6.1.0`): that line serves programmatic importers
  only, never a binary.
- `npm test` / `npm run test:coverage` — vitest; branches are at 100%,
  keep them there.

Check real exit codes; never pipe a check's output through `tail`/`grep`
to judge success.

## Tooling boundary (@olivierzal/configs)

The shared tooling lives in `@olivierzal/configs` (exact pin): the
eslint `homeyApp` preset (plugins are the package's dependencies — no
plugin devDeps here; the webview floor and the css/html/lifecycle
blocks come from the preset, parameterized by this repo's globs), the
prettier config (`"prettier"` key in package.json, no local file), the
`tsconfig/app` base and the vitest coverage bar (`coverageDefaults`
from `@olivierzal/configs/vitest-coverage`: the `text` + `lcov`
reporters and the four 100 % thresholds, spread into `test.coverage`;
the `include`/`exclude` globs stay local — which files count is
per-repo identity, how high the bar sits is not). The configs vitest
`swcPlugin` is NOT taken: it exists for the 2022-03 decorator
transform, this app declares no decorator (the library's `@setting`
accessors reach it already compiled), and the suite runs on vitest's
default transform, like the extension's — re-evaluate only if a
decorator lands here. The overlays keep ONLY
per-repo verdicts: the lint ignores (`.homeybuild/`, `coverage/`), the
`unicorn/filename-case` off (driver ids `melcloud_atw`/`melcloud_erv`
must match their folder names), the `settings/index.mts`
max-classes-per-file off, the `URLSearchParams`
`templateExpressionAllow` splice, the `entryPointFiles` entry (the
setup file vitest runs before the device suites: it is loaded by its
path, so the rule that holds every module to an export another module
imports is told so), tsconfig `outDir` and the local
`tsconfig.build.json` (its `rootDir`/`exclude` must resolve against
THIS directory, never inside node_modules — the trap the configs README
documents for `outDir`). Do not re-declare family policy locally — a
rule evaluation or version bump happens in configs, adoption is a
reviewed pin bump. The
CI/claude/dependabot/dependency-review/pr-title/zizmor workflows are
stubs calling the family reusables in OlivierZal/configs, pinned
`@<sha> # vX.Y.Z`; dependency vulnerabilities are GitHub's own —
Dependabot alerts scan continuously and carry the named, reasoned
dismissals (an exception lives on the advisory, so it cannot outlive
it), while `dependency-review` judges what a PR introduces;
`validate.yml` and `publish.yml` are stubs since configs 6.0.0 /
homey-kit 6.1.0, over the kit's `reusable-homey-validate.yml` and
`reusable-homey-publish.yml`: the Homey App Store path is Homey
process, so it lives with the kit — a TWO-CHANNEL package from 6.1.0,
pinned by SHA with the release tag as the version comment, the same tag
as the npm pin (configs' `check-pins.sh` polices the pair for the kit
as it does for configs, so a kit adoption moves the `uses:` refs in the
same commit as the pin). The caller keeps its triggers, its grants,
its `HOMEY_PAT` secret and its bundle list (the three pages' compat
pairs); the required check reads `validate / Validate app`. A second
job of `publish.yml`, over the kit's `reusable-homey-build-link.yml`
(9.1.0, with the `actions: read` grant it takes), reads the page of
the uploaded build off the publish job's log and prints it in the
run's summary: a release is published from that page, where the
publish job answers the app's. The composite action is gone since the
configs 6.1.0 / homey-kit 6.2.0 adoption — each reusable reaches its
OWN repository's
`.github/actions/setup-node-and-install` through `$/`, GitHub's self-repository syntax (the repository that defines the
workflow, at the running commit; GitHub.com only, runner 2.336.0 or
newer); what used to be this app's own settings on it
(`node-version: '22'`, `npm-token` with `require-npm-token`, the
`registry-url`/`scope` that makes setup-node write the registry user
config the publish container needs) now lives in the reusables.
`claude-dependabot-fix.yml` went with configs 6.0.0: the fix workflow
was retired (zero successes in 4,296 runs, and a success path the Sonar
gate refuses by design), and the `.github/zizmor.yml` ignore that
existed only for it went too. `.github/zizmor.yml` is back since
zizmor 1.31 (2026-10) for one line-scoped entry: the `claude.yml` stub's
`issue_comment`, owner-gated by the family workflow it calls (the
verdict is in configs' `.github/zizmor.yml` and its workflows record).

The bare `homey-apps-sdk-v3-types` devDependency beside the
`@types/homey` alias is NOT a duplicate, and the two lines move together
on every SDK-types bump — both at `^1.8.3`, the 1.x line adopted with
kit 9.0.0, whose contract the next paragraph and the
`homey-override.d.ts` bullet below spell out. The alias is what lets
`homey` and `homey/lib/…` resolve for TypeScript; the bare name is
what satisfies `import-x/no-extraneous-dependencies`, which checks the
RESOLVED package's real `name` against the manifest and never maps
`homey` back to `@types/homey`. The app preset runs the rule without
`includeTypes`, so the type-only imports pass on their own; the value
imports — the `vi.mock(import('homey'))` factories of the 13 device
and driver suites and `tests/unit/homey.test.ts` — need the bare name
declared (measured 2026-09-07: removing it fails lint on exactly those
14 files and nothing else — typecheck, tests and build all still pass,
which is why it reads as dead to a grep). Never "deduplicate" it.

Three 1.8.x contract facts the code leans on, each pinned by its
suites: `homey.setTimeout` takes a SYNCHRONOUS callback
(`(...args) => void`), so a deferred async step is a `fireAndForget(…)`
inside the callback, never an `async` callback (the suites drive one
with `callback()` then `await settleDetached()`);
`homey.clearTimeout(timeoutId?)` takes `undefined`, so timer handles
are `NodeJS.Timeout | undefined` and `clearTimeout(this.#handle)` needs
no guard — never a `null` sentinel; and `homey.api.realtime()` returns
a promise, wrapped in `fireAndForget(…, this, '… push failed:')` at its
four sites (the app's `accountupdate`, `sessionlost` and
`sessionrestored`, the Classic device's `deviceupdate`).
`import type { Homey } from 'homey'` is the one spelling of the SDK class
type (`homey` exports it by name since 1.x).

## Runtime boundary (@olivierzal/homey-kit)

`@olivierzal/homey-kit` (exact pin, a PRODUCTION dependency — the
manifest reader runs on the device) owns what used to be copied across
the three apps: the dirty gate, the freshness handshake and the boot
helpers — `runWebview`, and `trySetDocumentLanguage`, through which the
settings page and both widgets set the page language — (`/webview`),
the `homey-form-*` DOM layer — the element builders `createInput`/
`createLabel`/`createOption`/`createSelect`, `booleanOptions`, the
typed accessors `getButton`…`getSpan` and `parseFormValue` — (`/dom`),
the manifest readers `getDriverSettings`/`getDriverLoginSetting`/
`mergeDeviceSettings`, whose input types describe Homey's manifest
schema as the SDK's generated `DriverManifest` states it (since kit
9.0.0: `this.homey.manifest.drivers` passes straight through, and this
app declares NO manifest type of its own any more — `homey.manifest` is
the SDK's `AppManifest`, whose `drivers` and `flow` are optional, hence
the app's `#manifestDrivers` getter and the `flow ?? {}` read; the one
entry the app still reads itself, a driver's `capabilitiesOptions`
value, is `unknown` there and crosses the boundary through
`toCapabilitiesOptionsNarrowing` in `types/manifest.mts`, a guard that
takes the bounds and the values the schema states and leaves anything
else to the vendored definition — never a cast), and the `localize`
fallback (a language's string or its English form — never spelled
locally as `x[language] ?? x.en`; a keyed string without `en` THROWS,
Homey's schema requiring it)
(`/manifest`), the settings transport and the settings page's whole
freshness wiring, `watchSettingsFreshness` — entry `settings`,
`GET /webview-hashes`, the `POST /boot-error` breadcrumb with a
swallowed outcome (`/settings`), the
promise-native widget transport AND the widgets' whole freshness
wiring, `watchWidgetFreshness` — the widget twin of
`watchSettingsFreshness`: one call per widget entry
(`watchWidgetFreshness(homey, 'charts')`) carries the boot check and
the visibility re-check over the promise-native transport; the real
`HomeyWidget` fits its `WidgetApi` as-is — (`/widget` — its
`WidgetApi.api` is a method signature, bivariant, so the real
`HomeyWidget` is assignable and no local copy is needed),
the manifest reader AND the package-time stamp producer
`stampPackagedPages` (+ `stampHtml`, `stampReferences`, `WebviewPage`)
that emits `webview-hashes.json` (`/node`),
`fireAndForget`/`getErrorMessage`/`NotFoundError`/`sequential`/
`selectChangelogEntries` (+ the `Logger` seam), `settleAll` (the
settle-every-branch loop behind the device sync and the energy-report
restarts, on that same `Logger` seam), `announceChangelog` (the whole
boot-time changelog announcement — read `notifiedVersion`, select,
defer by the kit's `NOTIFICATION_DELAY_MS`, post, persist; the Homey
instance is passed as its scheduler, since `homey.setTimeout` is
`this`-bound and disposed at uninit), `createSettingManager` (the
`homey.settings` → library `SettingManager` adapter; its `mapKey` is
REQUIRED, no identity default — `prefixKey` stays here, the one
boundary where a library key becomes one of this app's) and
`logSettingsRoute` (the settings-page breadcrumb, label
`METHOD /path`) (root),
and — under `/testing` — the two API test kernels and the plain test
helpers (`assertDefined`, `getMockCallArg`, `mock`, `settleDetached`,
`InteropModule`). A change to any of them is a kit release adopted
here by a pin bump — never a local edit, never a re-derivation. The
webview-floor closure is NOT one of them any more: since 2026-09-14
`tests/unit/webview-floor.test.ts` asks esbuild for the metafile of
the three real entry points and checks every input of this app against
`webviewFloorFiles`, both read from `scripts/webview-perimeter.mts` —
the one declaration the bundler and the lint share. That is the
bundler's own answer to what the bundles emit, neither a text scrape of
two config files nor a re-derivation of the kit's `analyzeWebviewFloor`
walk, which this app no longer imports. What a bundle takes from the
family's libraries is floored by each library's own lint, through a
list no test here can read (`WEBVIEW_FLOOR_FILES` in the library's
`eslint.config.ts`). So the same suite NAMES the library modules the
bundles emit, as a set (2026-12-23: nine of the kit, three of
melcloud-api, each read against its library's list that day): one that
joins it, or leaves it, fails there, and whoever updates the names
reads the newcomer against that list. Outside it a module is linted
for the Homey's Node alone, where a fixer is free to write an API the
page's engine lacks.

What stays local, by measurement rather than omission:

Refused on 2026-09-14, so the next audit reads a verdict instead of
re-deriving one:

- The bundler target stays `es2020` (`scripts/bundle.mts`). Raising it
  to `ios16.4` would trim this app's three webview bundles by ~10 kB in
  all and change nothing in the two sibling apps (their outputs are
  byte-identical under either target, measured), at the cost of a third
  file per app restating the App Store floor that `ios-floor-watch.yml`
  neither reads nor names. Below the bar.
- `settings/index.mts` stays one module with its scoped
  `max-classes-per-file` off. Splitting its four managers out would
  export ~40 module-private helpers as a cross-module surface for the
  same line count: a lateral move, not a simplification.
- The four device idioms `drivers/base-device.mts` shares with
  com.heatzy's device (guarded add/remove capability, the warning
  verbs, the facade-error translation, the debounced post-update
  sync) stay local: the bodies differ in behaviour (`setWarning` takes
  `unknown` here and resets to the held message, beside a
  `holdWarning`/`releaseWarning` pair heatzy has no condition for; the
  debounce is per-app), so a kit mixin would abstract over a
  difference.
- The three webview routes each `api.mts` carries (`getLanguage`,
  `getWebviewHashes`, `logWebviewBoot`) stay written out: a kit route
  factory would need a `before` hook the moment the app-level `api.mts`
  adds its `logSettingsRoute` breadcrumb, which is where the
  abstraction stops being simpler than the ~14 lines it replaces.

- `public/widget.mts` keeps the `Homey<TSettings>` interface, the tie
  between the widget SDK type and this app's stored widget settings —
  module augmentation cannot be packaged —, and the rule both widgets
  refill by (`hasGrown`, the late-list entry of `widgets.md`).
- `tests/helpers.ts` keeps only this app's own doubles:
  `createEnergyReportMock` and the `createMockDeviceClass` /
  `createMockDriverClass` re-exports.
- `public/dom.mts`, `public/random.mts`, `public/zones.mts` (the
  picker's indentation and the two selection helpers; the zone list's
  own rule is melcloud-api's `/zones`), and the drivers themselves.
- `homey-override.d.ts` keeps its `declare module 'homey'` block:
  module augmentation cannot be packaged. Since the SDK types 1.x it
  holds ONE thing, the `HomeyTypes` seam
  (`interface HomeyTypes { app: MELCloudApp }`), which types `homey.app`
  everywhere — on the app, every driver and every device. The
  0.3.x-era `interface Homey extends HomeyLib { … }` block (and its
  `declare module 'homey/lib/Homey.js'` twin) is DEAD under 1.x and
  must not come back: `homey` now exports `Homey` as the SDK class by
  name, so that block names the class as its own base (TS2310) and
  collides on every member it re-types (TS2717) — errors a `.d.ts`
  under `skipLibCheck` never reports, which is why it narrowed nothing
  in silence (measured against 1.8.1 and 1.8.3, 2026-10/11). The
  managers are narrowed app-side instead: `types/homey.mts` declares
  `ManagerDrivers extends` the SDK's manager class with `getDrivers`
  taken from the kit's `TypedManagerDrivers<MELCloudDriver>`, gathered
  in `MELCloudHomey extends Homey`, which ONLY the app class
  re-declares `homey` with; drivers and devices keep the SDK's `homey`,
  reach the app through `homey.app`, and carry no `declare … homey` or
  `declare … manifest` line any more (`driver.manifest` is the SDK's
  `DriverManifest`, of which only `capabilities` is read).
  `homey.settings` stays the SDK's: this app reads settings only
  through the kit's `createSettingManager`, keyed by `prefixKey`.
