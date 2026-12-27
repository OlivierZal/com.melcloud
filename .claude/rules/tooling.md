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
- `.nvmrc` is the floor of the tooling, and `engines` its range: derive both
  from the dependency tree, never by hand. The CI leg on 22.20 runs below
  it on purpose: that is the Homey's Node.
- The store workflows are stubs over homey-kit's reusables, the others over
  configs'.
