import {
  type MergedBuildingItem,
  type SameNamePair,
  getZoneId,
  toMergedItem,
  toMergedValue,
} from '@olivierzal/melcloud-api/zones'

// What this app alone adds to the zone list, which the library states
// (`@olivierzal/melcloud-api/zones`: which buildings are one house, the
// entry a house becomes, the order, the tags and the values): how a
// picker indents a name, and where a stored or a live selection goes
// once the lists have moved.

export const getZoneName = (name: string, level: number): string =>
  `${'···'.repeat(level)} ${name}`

// The pair whose house lists a building's value in its place, if any.
const findHouse = (
  value: string,
  pairs: readonly SameNamePair[],
): SameNamePair | undefined =>
  pairs.find(
    ({ classic, home }) =>
      value === getZoneId(classic.id, 'buildings') ||
      value === getZoneId(home.id, 'homeBuildings'),
  )

// A default zone stored on one of a merged house's buildings stands for
// the house, which the picker lists in their place.
export const toHouseDefault = <
  T extends { readonly id: number | string; readonly model: string },
>(
  zone: T | null,
  pairs: readonly SameNamePair[],
): MergedBuildingItem | T | null => {
  if (zone === null) {
    return null
  }
  const pair = findHouse(getZoneId(zone.id, zone.model), pairs)
  return pair === undefined ? zone : toMergedItem(pair)
}

// Where a selection goes once the lists have moved, each value to try
// in turn: a building goes to the house it became; a house that came
// apart, one account gone, to whichever of its two buildings is still
// listed; anything else stays where it was.
export const toFollowedValues = (
  value: string,
  formerPairs: readonly SameNamePair[],
  pairs: readonly SameNamePair[],
): string[] => {
  const formerHouse = formerPairs.find((pair) => toMergedValue(pair) === value)
  if (formerHouse !== undefined) {
    return [
      value,
      getZoneId(formerHouse.classic.id, 'buildings'),
      getZoneId(formerHouse.home.id, 'homeBuildings'),
    ]
  }
  const house = findHouse(value, pairs)
  return [house === undefined ? value : toMergedValue(house)]
}
