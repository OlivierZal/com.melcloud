---
paths:
  - '/package.json'
  - '/package-lock.json'
  - '/.nvmrc'
  - '/tsconfig*.json'
  - '/{eslint,vitest}.config.ts'
  - '/homey-override.d.ts'
  - 'types/homey.mts'
  - 'lib/homey.mts'
  - '/sonar-project.properties'
  - '.github/**'
---

# Tooling and shared packages

The record is `.claude/decisions/tooling.md`.

- `@olivierzal/melcloud-api`, `homey-kit` and `configs` are exact pins, and
  an adoption is a reviewed pull request. For the last two, the npm pin and
  every `uses:` ref move in the same commit.
- Lint, TypeScript and coverage policy is configs'. What the apps share at
  run time is homey-kit's. Never edit or rewrite here what one of them owns.
  The record lists what stays local, and what was refused.
- `@olivierzal/api-core` is reached through melcloud-api alone.
- `@types/homey`, an alias, and `homey-apps-sdk-v3-types` are one package
  under two names, and move together. The second line reads as dead to a
  grep, and the lint fails without it.
- `homey-override.d.ts` augments `HomeyTypes` for `app`, and nothing else.
  The managers are narrowed in `types/homey.mts`. The older
  `interface Homey extends HomeyLib` block is dead under the 1.x types, and
  fails without a word.
- `homey.setTimeout` takes a synchronous callback: wrap an asynchronous step
  in `fireAndForget`. `homey.api.realtime()` answers a promise: wrap it too.
- `engines` is the range of the tooling: derive it from the dependency tree,
  never by hand. `.nvmrc` is the Node to develop on, `26`, decided in
  configs for the family.
- The CI legs on 22 and 22.20 are the Homey's Node, and nobody's own machine
  tests on it any more: never drop one. 22.20 runs below `engines` on
  purpose.
- The store workflows are stubs over homey-kit's reusables, the others over
  configs'.
