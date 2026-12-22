import { describe, expect, it } from 'vitest'

import { locales } from '../locales.ts'
import manifest from '../../app.json' with { type: 'json' }

const FREEZE_STAT_ID = 'defrost'

// The title of every state the manifest stores under that id, wherever a
// driver's options or a flow card's argument spells it.
const findTitles = (node: unknown): unknown[] => {
  if (typeof node !== 'object' || node === null) {
    return []
  }
  const own =
    'id' in node && 'title' in node && node.id === FREEZE_STAT_ID
      ? [node.title]
      : []
  return [...own, ...Object.values(node).flatMap((child) => findTitles(child))]
}

describe('the operational state stored as defrost', () => {
  // The unit reports its frost protection there, never a defrost cycle
  // (#1803), and the history charts name the same state. The id stays:
  // flows have it stored.
  it('should be named as the frost protection it is, everywhere and in each language', () => {
    const expected = Object.fromEntries(
      Object.entries(locales).map(([language, { widgets }]) => [
        language,
        widgets.charts.series.FreezeStat,
      ]),
    )

    const titles = findTitles(manifest)

    expect(titles.length).toBeGreaterThan(0)
    expect(titles).toStrictEqual(titles.map(() => expected))
  })
})
