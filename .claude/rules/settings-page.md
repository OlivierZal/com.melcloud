---
paths:
  - 'settings/**'
  - 'tests/unit/settings*.test.ts'
---

# The settings page

The record is `.claude/decisions/settings-page.md`.

## Panels

- `createDirtyGate` of homey-kit is behind every Apply and Refresh pair.
  Never write its logic again at a call site. A gate arms from one source:
  a baseline, whose `serialize` is a pure snapshot of the form and never the
  body of a request, or a predicate.
- A panel shows the zone selected now and nothing else. It leaves the former
  one before any read, and shows the page's defaults for a zone nothing is
  known of: an Apply once sent one zone's values to the next.
- A late list never empties a picker, and never moves what its user picked.
  On `accountupdate`, read again only a signed-in account the page holds no
  zone of: an app that is restarting lists nothing for a moment.
- The error history reads on the click alone.

## Hints and alerts

- The credentials prompt is for an account in use, one with a paired device.
  The empty-account and no-device hints show in that account's own context,
  so that a user of one never reads about the other.
- Opening the page alerts nothing about an account: the hints do that. A
  sign-in alerts once, with the message that explains the most.
- The hints are judged again on `accountupdate`. Never read
  `/sessions/:api` again on a push: a session being restored answers
  `false`, and the page would sign it out. `sessionlost` and
  `sessionrestored` are taken at their word.

## CSS

- Homey appends its own sheet after the page's, so a rule holds only by
  weighing more. Write it with the Homey class its element carries, or the
  Homey container above it: never one class alone, never an id.
- Such a rule sets no block margin on the first or last child of a
  `fieldset.homey-form-fieldset`: Homey's own weighs more there, and zeroes
  it.
- Homey's reset leaves a checkbox set inline, so sibling sets tile side by
  side. Keep the block rule that stacks them.
- Grey a disabled button through `[class*='homey-button']:disabled`, never
  through a list of classes, which misses a renamed one.
- Read Homey's sheet off a Homey:
  `homey api raw --path /manager/webserver/assets/css/homey.css`. The
  widgets' own sheet was never read.
- Markup that adds `homey-form-*` elements is opened cold on a phone before
  it ships.
