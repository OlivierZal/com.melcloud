---
paths:
  - 'public/**'
  - 'settings/**'
  - 'widgets/*/public/**'
  - 'types/widgets.mts'
  - 'scripts/{bundle,webview-perimeter}.mts'
  - '/eslint.config.ts'
  - '.homeycompose/app.json'
  - 'tests/unit/webview-floor.test.ts'
---

# Runtime floors

Two floors, on unrelated engines. Never let one move the other. The record
is `.claude/decisions/runtime-floors.md`.

## Web pages

- es2023 APIs at most, and regexes on the `u` flag, for the WebKit of
  iOS 16.4, the oldest the Homey app accepts. esbuild lowers syntax, never
  an API.
- `scripts/webview-perimeter.mts` names those files once, for the bundler,
  the lint and the suite.
- `tests/unit/webview-floor.test.ts` asks esbuild what the pages emit, and
  names the modules they take from the family's libraries. Read a newcomer
  against `WEBVIEW_FLOOR_FILES` in its library before naming it there.
- `css/use-baseline` holds the stylesheets to the same engine. A feature
  Safari 16.4 ships enters the list in configs; anything newer is
  rewritten.
- The bundler's target stays `es2020`.

## The Homey

- Node 22, held by `compatibility: ">=12.9.0"` in the manifest: the lowest
  Node among the models served. Only the owner's decision to stop serving
  the older ones moves it, never a firmware.
- Code that runs there may use all of Node 22, `toSorted` and the `v` flag
  included. Never rewrite one away.
- `engines` in `package.json` is neither: it is what the tooling needs,
  derived from the dependency tree.
