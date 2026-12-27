---
paths:
  - 'scripts/{bundle,sort-keys-deep}.mts'
  - '.homeycompose/**'
  - '/app.json'
  - 'locales/**'
  - 'lib/webview-hashes.mts'
  - 'settings/index.{html,mts}'
  - 'widgets/*/public/index.{html,mts}'
  - 'tests/unit/{bundle,locales}.test.ts'
---

# Packaging, and how a page loads

The record is `.claude/decisions/packaging.md`.

## The build

- The Homey CLI copies the tree into `.homeybuild`, then runs
  `npm run build`, which emits the bundles and the compiled code there.
  Emit nothing in the source tree: written there, the bundles came too late
  for the copy, and every store install answered 404.
- The CLI merges each source locale into the generated file and never
  removes a text. `tests/unit/locales.test.ts` holds the two together.

## Loading

- Each page loads a classic script, `<script defer src="index.js">`. Never
  a static `<script type="module">`: it stalled every cold open, was
  shipped once and reverted. Change that mechanism only on new evidence
  from a phone.
- A phone keeps a page across versions of the app, so the names of the
  bundles are a contract. `index.js` serves the current page, `index.mjs`
  the older ones. Never rename or drop one; add beside it.
- `onHomeyReady` stands inline in the page. It waits ten seconds at most
  for the bundle, then reports the failure to `POST /boot-error`.
- A bundle reads nothing of the document before the freshness check: the
  page may be an earlier version's, without the element it looks for.

## Freshness

- The packaging stamps every local reference of the packaged page with a
  hash of the file (`?v=`). Never write a stamp by hand. A reference in a
  comment is matched too: delete a dead one.
- A page compares its stamps with `GET /webview-hashes` when it boots and
  when it returns to the foreground, then loads itself again once. Never
  add a message from the app in its place: it leaves as the restart has
  just disconnected the pages.
- `lib/webview-hashes.mts` binds the manifest's address once, and every
  `api.mts` goes through it, never through the kit's reader.
