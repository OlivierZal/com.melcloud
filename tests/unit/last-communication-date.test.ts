import { Temporal } from 'temporal-polyfill'
import { describe, expect, it } from 'vitest'

import {
  formatCutOff,
  formatLastCommunicationDate,
} from '../../lib/last-communication-date.mts'

describe(formatLastCommunicationDate, () => {
  // The stamp is the building's own wall clock, so its date is the one
  // the owner lived: no zone is applied to it.
  it.each([
    { expected: 'May 3, 2026', locale: 'en' },
    { expected: '3 mai 2026', locale: 'fr' },
    { expected: '3. mai 2026', locale: 'no' },
    { expected: '3. Mai 2026', locale: 'de' },
  ])(
    'spells the date of the stamp the way $locale reads dates',
    ({ expected, locale }) => {
      expect(formatLastCommunicationDate('2026-05-03T23:58:00', locale)).toBe(
        expected,
      )
    },
  )

  it.each([
    ['a stamp that cannot be read', 'not a date'],
    ['no stamp at all', undefined],
    [
      'the year-one stamp of a unit that never communicated',
      '0001-01-01T00:00:00',
    ],
  ])('answers null for %s', (_label, stamp) => {
    expect(formatLastCommunicationDate(stamp, 'en')).toBeNull()
  })
})

describe(formatCutOff, () => {
  // An instant has a date and a time in a zone alone: the evening of the
  // 2nd in UTC is the night of the 3rd for who lives in Paris.
  it.each([
    {
      expected: '3 octobre 2026 à 01:30',
      locale: 'fr',
      timeZone: 'Europe/Paris',
    },
    {
      expected: '2. Oktober 2026 um 19:30',
      locale: 'de',
      timeZone: 'America/New_York',
    },
  ])(
    'spells the date and the time the cut-off has in $timeZone',
    ({ expected, locale, timeZone }) => {
      const since = Temporal.PlainDateTime.from('2026-10-02T23:30:00')

      expect(formatCutOff(since, { locale, timeZone })).toBe(expected)
    },
  )
})
