---
paths:
  - '/{api,app}.mts'
  - 'drivers/{base,classic,home}-driver.mts'
  - 'lib/unjudged-sign-in.mts'
  - 'tests/pair-session.ts'
  - 'tests/unit/{api,app,classic-driver,home-base-driver}.test.ts'
---

# Accounts, sign-ins and syncs

The record is `.claude/decisions/sessions.md`.

- The type of the error says what became of a sign-in, never
  `isAuthenticated()`. `RegistrySyncError`: accepted, and only the list of
  units is stale, so go on and say so. `AuthenticationError`: refused.
  Anything else was not judged, and gets a sentence of its own
  (`describeUnjudgedSignIn`), in the settings page and in the wizard.
- A refusal's text is worded for its own account: it names that account's
  driver prefix, and the site where its password is checked by hand.
- `pair.rejected.<api>` is for a wizard opened on the wrong driver.
  `isPairingMisdirected` is the only place that decides it.
- On MELCloud Home, `isAuthenticated()` says that the session can serve
  requests, not whose it is: `getUser()` may be `null`.
- `isRegistryListed(api)` tells an account that lists nothing from one whose
  first list has not come. Whatever ends or replaces a session forgets that
  listing (`forgetListing`).
- `#onSync` keeps its default parameter: a bare notification passes
  `undefined`.
- The account line is written when a count changes, once `homey.ready()`
  has resolved, and the same gate pushes `accountupdate` to the open pages.
  Never one per sync.
