import type { HomeBuildingZone } from '@olivierzal/melcloud-api'
import type * as Classic from '@olivierzal/melcloud-api/classic'
import { mock } from '@olivierzal/homey-kit/testing'
import { toMergedItem, toMergedValue } from '@olivierzal/melcloud-api/zones'
import { describe, expect, it } from 'vitest'

import {
  getZoneName,
  toFollowedValues,
  toHouseDefault,
} from '../../public/zones.mts'

// The list itself (which buildings are one house, the entry a house
// becomes, the order, the tags, the values) is the library's, and tested
// there: this suite holds what the app adds to it.
describe('zones', () => {
  it('should indent a zone name by its level', () => {
    expect(getZoneName('Home', 0)).toBe(' Home')
    expect(getZoneName('Corner', 2)).toBe('······ Corner')
  })

  // A widget whose default zone is one of the house's buildings opens on
  // the house, which the picker lists in their place.
  it('should read a default stored on either building as the house', () => {
    const pair = {
      classic: mock<Classic.BuildingZone>({ id: 1, name: 'Domicile' }),
      home: mock<HomeBuildingZone>({ id: 'b_2', name: 'Domicile' }),
    }
    const house = toMergedItem(pair)
    const office = { id: 2, model: 'buildings' }

    expect(toHouseDefault({ id: 1, model: 'buildings' }, [pair])).toStrictEqual(
      house,
    )
    expect(
      toHouseDefault({ id: 'b_2', model: 'homeBuildings' }, [pair]),
    ).toStrictEqual(house)
    expect(toHouseDefault(office, [pair])).toBe(office)
    expect(toHouseDefault(null, [pair])).toBeNull()
  })

  // Both ways: a selection on one of the house's buildings follows it
  // to the house once the other account's list lands, and a house that
  // came apart, one account gone, goes to whichever of its two buildings
  // is still listed, the caller trying each value in turn. Any other
  // selection stays where it is, a unit of the house included.
  it('should say where a selection goes once the lists have moved', () => {
    const pair = {
      classic: mock<Classic.BuildingZone>({ id: 1, name: 'Domicile' }),
      home: mock<HomeBuildingZone>({ id: 'b_2', name: 'Domicile' }),
    }
    const house = 'mergedBuildings_1_b_2'
    const apart = [house, 'buildings_1', 'homeBuildings_b_2']

    expect(toMergedValue(pair)).toBe(house)
    expect(toFollowedValues('buildings_1', [], [pair])).toStrictEqual([house])
    expect(toFollowedValues('homeBuildings_b_2', [], [pair])).toStrictEqual([
      house,
    ])
    expect(toFollowedValues(house, [pair], [pair])).toStrictEqual(apart)
    expect(toFollowedValues(house, [pair], [])).toStrictEqual(apart)
    // A whole value is matched, never a prefix of one.
    expect(
      ['buildings_2', 'buildings_12', 'devices_1', ''].flatMap((value) =>
        toFollowedValues(value, [pair], [pair]),
      ),
    ).toStrictEqual(['buildings_2', 'buildings_12', 'devices_1', ''])
  })
})
