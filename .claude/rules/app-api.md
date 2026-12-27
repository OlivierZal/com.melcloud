---
paths:
  - '/{api,app}.mts'
  - 'widgets/*/api.mts'
  - 'public/zones.mts'
  - 'types/{api,zone}.mts'
  - 'tests/unit/{api,api-contract,api-route-guards,app,ata-group-setting-api,charts-api,zones}.test.ts'
---

# The app API

The record is `.claude/decisions/app-api.md`.

## Routes

- Paths are kebab-case REST: `get*` for GET, `is*` for a boolean one,
  `update*` for PUT, a verb for POST. Renaming a handler is invisible.
  Renaming a path breaks the pages phones still hold.
- A change to a route extends two suites: `api-contract.test.ts` for the
  manifest and its handlers, `api-route-guards.test.ts` for the calls the
  pages make.
- One route serves both accounts: `/sessions/:api`, and
  `/targets/:targetId/…`, where `targetId` is the picker's value, split at
  the first underscore.

## Merged houses

- Which buildings are one house is melcloud-api's rule (`/zones`).
  `public/zones.mts` keeps what this app alone adds.
- A merged house is looked up whole among the pairs its surface lists,
  before any other reading of the id, and never split: a Home id may hold
  underscores.
- It is listed once, under its name, with no account named. The accounts'
  names appear only where two buildings of one name could not merge.
- A read of it fails closed. A write goes to both accounts at once, with no
  rollback, and names the account that failed: `ACCOUNT_LABELS` follows the
  order the buildings are combined in, which only the tests check.
- Overheat protection exists on MELCloud Home alone.
- A stored flow on one of the two buildings keeps that building: nothing
  widens an automation unasked.

## Groups

- A group's state is always numbered as Classic numbers it, whatever
  account serves it. Never branch on the account to read or write one:
  only its address differs.
- The handlers of a group write delegate and no more: a change of nothing
  is a success of the library.

## Holiday mode

- Every entry point hands `updateTargetHolidayMode` bounds on the Homey's
  clock, an absent one meaning now. A window turned on ends in the future
  and after its start, on both accounts. What each wire then does with it
  is melcloud-api's.
- `isEnabled` says that a window is set and not over, never that it runs.

## The refresh card

- It waits three seconds before it reads MELCloud. Each request starts that
  wait again, and they share one read.
