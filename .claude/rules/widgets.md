---
paths:
  - 'widgets/**'
  - 'public/**'
  - 'tests/{ata-group-harness,chart-arc,random,widget-api}.ts'
  - 'tests/unit/{animation,ata-group-setting,ata-group-setting-api,ata-values,charts,charts-api}.test.ts'
  - 'tests/unit/{dom,random,style-helpers,widget-styles,zones}.test.ts'
---

# Widgets

The record is `.claude/decisions/widgets.md`.

## The ATA group

- The target temperature is a select, never a free field: a decimal comma
  was once cut to a whole degree. Its options come from the grid the app
  serves with the capability. The limits of each unit are melcloud-api's to
  apply, never the widget's.
- A live update refreshes only the controls nobody touched. An edit stays
  until the zone has caught up with it, the zone changes, or Refresh.
- A change of zone takes effect before its read: the form leaves the former
  zone's values at once.
- A read or a write belongs to the zone it was made for. An answer the
  picker has moved away from paints nothing.
- A group switch-off is refused whole, before anything is sent, when a
  paired air-to-air member has "Disable shutdown from Homey".
- A refused write shows its message under the buttons and leaves the edit
  ready for another try.

## Both widgets

- A list that lands late fills the widget again only when it has grown
  (`hasGrown`) and nobody has touched the widget. Listen before the first
  read.
- A stored default that no list holds any more opens on no zone, never on
  the first one: that handed one unit's writes to a whole building.
- Widgets share no file at run time. `styles/zone-select.css` exists twice,
  held identical by `tests/unit/widget-styles.test.ts`.
- Animations move what the compositor moves (`transform` and its kin,
  `opacity`), through the Web Animations API: no `filter` per particle, no
  frame loop. Each loop stops through an `AbortController`, and a fetch
  comes before the teardown. Measure on a widget-sized page before trusting
  one.
- The visibility of a chart's series is carried across a refresh by its
  label.
- In a suite, give a picker two options at least: with one, happy-dom
  selects none, where a phone selects it.
