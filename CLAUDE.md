# CLAUDE.md

Homey app for MELCloud, the cloud of Mitsubishi Electric's air
conditioners and heat pumps. It serves two kinds of account, MELCloud
(called Classic here) and MELCloud Home, with five drivers, a settings
page and two widgets, in 13 languages.

ESM only. The code runs in two places: on the user's Homey, Node 22, and
in the web pages of the phone app. `.nvmrc` names a newer Node, the one
the tooling needs.

Everything that speaks to MELCloud is in `@olivierzal/melcloud-api`, a
repository of its own. A defect of the API is fixed there, never worked
around here.

## Commands

Run the full suite before any push: the CI runs all of it, and each step
has caught what the others miss. Read the exit codes: never judge a check
through `tail` or `grep`.

- `npm run typecheck`
- `npm run lint`, `npm run lint:fix`: TypeScript, CSS, HTML, JSON, YAML and
  Markdown.
- `npm run format`, `npm run format:fix`: Prettier, which ESLint does not
  cover.
- `npm run test:coverage`: 100 % on the four axes.
- `npm run build`: the bundles and the compiled code, into `.homeybuild`.
- `npm run homey:validate`: Homey's own validation. It may rewrite files:
  stage them again.
- `npm run homey:start`: runs the app on a real Homey.
- One suite: `npx vitest run tests/unit/settings.test.ts`.

The scripts name the compiler by its path,
`node ./node_modules/@typescript/native/bin/tsc`. Never shorten it to
`tsc`: two installed packages declare that bin, and the path says which
one is meant.

## Always

- The app's id is `com.mecloud`, with the typo of its first submission.
  Every paired device, the store page and the extension depend on it: never
  add the missing `l`, in the manifest, the code or a link.
- `.homeycompose/` is the source of `app.json` and `locales/`. The Homey CLI
  writes those two: commit them as it leaves them, never edit them.
- Nothing reads around a write to a unit, and no call is added to confirm
  it: MELCloud would answer the value just sent.
- A log line names a unit by its MELCloud id, never by a name or any other
  string its owner typed: diagnostic reports end up in public issues.
- A text a user sees exists in the 13 languages, in the words Homey shows.
- Every Homey Pro is served, the 2016-2019 models included.
- Check a claim about a library against its built code, never from memory.
- README.md speaks to the app's user, a Homey owner: what the app does, how
  to get started, what the screens do not say by themselves. How it is
  built, and why, goes under `.claude/`; the workflow, in CONTRIBUTING.md.

## Process

- `main` takes pull requests only, squashed. The title is the commit that
  lands, so it follows Conventional Commits.
- A change updates its companion docs in the same pull request: README.md,
  CONTRIBUTING.md, SECURITY.md and the doctrine files below.
- After a push, follow the pipelines to their end and act on the result:
  rerun an infrastructure failure, fix a real one.
- Every review thread, Copilot's or a person's, ends resolved: a code
  change when the point holds, a reasoned reply when it does not. Check a
  claim against its source before acting on it either way.
- Merge by hand, on the final head, once every check is green, Sonar
  shows no open issue and no duplicated line, on the new code and on the
  whole project alike, and every thread is settled. Never arm auto-merge
  on an authored pull request: only the Dependabot lane does.
- A substantive wave ends with a cleanup pass over its own diff, features
  first.
- A rule about lint, tsconfig or the shared workflows changes in
  `@olivierzal/configs`, one about the shared runtime in
  `@olivierzal/homey-kit`. Both arrive here as a reviewed pin bump.

## Where the rest lives

`.claude/rules/` holds the rules of one area each. A file there loads by
itself when a file its `paths` name is read. Read it yourself before
planning or reviewing a change in its area.

- `packaging.md`: the build, the generated files, how a page loads and
  stays fresh.
- `manifest.md`: capabilities, their options, flow cards.
- `app-api.md`: routes, targets, merged houses, holiday mode, the refresh
  card.
- `sessions.md`: sign-ins, the two accounts, what a sync logs and pushes.
- `devices.md`: driver ids, converters, what a Home driver may show.
- `writes.md`: read-backs and failure lines.
- `warnings.md`: toasts, held warnings, availability.
- `energy-reports.md`: what Homey Energy counts, the schedule, the totals.
- `settings-page.md`: panels, hints, the CSS under Homey's own sheet.
- `widgets.md`: the ATA group and charts widgets.
- `runtime-floors.md`: what a web page and a Homey can run.
- `code-style.md`: names, disables, tests.
- `tooling.md`: the shared packages, the SDK types, the workflows.

`.claude/decisions/` is the dated record behind them, under the same
names, with `process.md` for this file. Nothing loads it: read the entry
before questioning or changing the rule it stands behind, and before
diagnosing a report that looks like one it holds.

`.claude/skills/release` is a release to the Homey App Store. Only a person
starts it, with `/release`.

A change to a rule edits its line in `.claude/rules/` and adds its dated
entry to the record, in the same pull request. This file keeps what every
session needs, under 200 lines.
