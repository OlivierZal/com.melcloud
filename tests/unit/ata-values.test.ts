// @vitest-environment happy-dom
// @vitest-environment-options {"settings": {"disableJavaScriptFileLoading": true, "handleDisabledFileLoadingAsSuccess": true, "navigation": {"disableMainFrameNavigation": true}}}

import type { DirtyGate, DirtyGateOptions } from '@olivierzal/homey-kit/webview'
import type { HomeDeviceZone } from '@olivierzal/melcloud-api'
import { sequential } from '@olivierzal/homey-kit'
import { getFieldset, getSelect } from '@olivierzal/homey-kit/dom'
import { mock } from '@olivierzal/homey-kit/testing'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { AtaValueManager } from '../../widgets/ata-group-setting/public/ata-values.mts'
import {
  type WidgetHarness,
  type WidgetHarnessOptions,
  createWidgetHomey,
  groupStateFixture,
  loadWidgetPage,
  widgetRoutes,
} from '../ata-group-harness.ts'

// A predicate-mode gate keeps no trace of a rebaseline — `markSaved`
// only re-evaluates, which the busy release does anyway — so the suite
// watches the call itself.
const markSaved = vi.hoisted(() => vi.fn<() => void>())

vi.mock(import('@olivierzal/homey-kit/webview'), async (importOriginal) => {
  const original = await importOriginal()
  return {
    ...original,
    createDirtyGate: (options: DirtyGateOptions): DirtyGate => {
      const gate = original.createDirtyGate(options)
      return {
        ...gate,
        markSaved: (): void => {
          markSaved()
          gate.markSaved()
        },
      }
    },
  }
})

interface ManagerHarness extends WidgetHarness {
  readonly manager: AtaValueManager
}

const classicZones = (): HomeDeviceZone[] => [
  mock<HomeDeviceZone>({ id: 1, level: 0, model: 'buildings', name: 'Home' }),
  mock<HomeDeviceZone>({ id: 11, level: 1, model: 'devices', name: 'Living' }),
]

const createManager = async (
  options: WidgetHarnessOptions = {},
): Promise<ManagerHarness> => {
  const harness = createWidgetHomey(options)
  const manager = new AtaValueManager(
    harness.homey,
    getFieldset('values_melcloud'),
    getSelect('zones'),
  )
  await manager.fetchCapabilities()
  manager.createAtaFormControls()
  manager.populateZoneOptions(classicZones())
  return { ...harness, manager }
}

const optionValues = (select: HTMLSelectElement): string[] =>
  [...select.options].map(({ value }) => value)

const commit = (element: HTMLSelectElement, value: string): void => {
  element.value = value
  element.dispatchEvent(new Event('change', { bubbles: true }))
}

const lastPutBody = (harness: WidgetHarness): unknown =>
  harness.api.mock.calls.findLast(([method]) => method === 'PUT')?.[2]

describe('ata value manager', () => {
  beforeEach(() => {
    loadWidgetPage()
  })

  it('should build one control per mappable capability', async () => {
    await createManager()
    const fieldset = getFieldset('values_melcloud')

    // Each select opens on the blank "no instruction" option.
    expect(optionValues(getSelect('Power'))).toHaveLength(3)
    expect(optionValues(getSelect('OperationMode'))).toHaveLength(6)
    // The manifest grid (10→31 by 0.5) plus that blank entry.
    expect(optionValues(getSelect('SetTemperature'))).toHaveLength(44)
    expect(optionValues(getSelect('FanSpeed'))).toHaveLength(7)
    // The unmappable capability yields no control and no label.
    expect(fieldset.querySelector('#SilentMode')).toBeNull()
    expect([...fieldset.querySelectorAll('label')]).toHaveLength(4)
  })

  it('should fetch and display the zone state', async () => {
    const { manager } = await createManager()
    await manager.fetchValues()

    expect(getSelect('Power').value).toBe('true')
    expect(getSelect('OperationMode').value).toBe('1')
    expect(getSelect('SetTemperature').value).toBe('22')
    expect(getSelect('FanSpeed').value).toBe('3')
  })

  it('should route each zone kind to its state endpoint', async () => {
    const { api, manager } = await createManager({
      routes: {
        ...widgetRoutes(),
        'GET /targets/homeBuildings_b_1/ata': {},
        'GET /targets/homeDevices_ata_1/ata': {},
      },
    })
    const zone = getSelect('zones')
    const targets = ['homeBuildings_b_1', 'homeDevices_ata_1']
    for (const value of targets) {
      const option = document.createElement('option')
      option.value = value
      zone.append(option)
    }
    // One endpoint probe at a time: the select carries the target.
    await sequential(targets, async (value) => {
      zone.value = value
      await manager.fetchValues()
    })
    const paths = harnessPaths(api)

    expect(paths).toContain('GET /targets/homeBuildings_b_1/ata')
    expect(paths).toContain('GET /targets/homeDevices_ata_1/ata')
  })

  it('should open on the first zone without a default, on a listed one with it', async () => {
    const { manager } = await createManager()
    const zone = getSelect('zones')
    manager.applyDefaultZone(null)

    expect(zone.value).toBe('buildings_1')

    manager.applyDefaultZone(mock<HomeDeviceZone>({ id: 11, model: 'devices' }))

    expect(zone.value).toBe('devices_11')
  })

  // No zone, no target: neither sync reads anything, and the placeholder
  // heads the list without being selectable.
  it('should select no zone for a default the list does not hold', async () => {
    const { api, manager } = await createManager()
    const zone = getSelect('zones')
    manager.applyDefaultZone(
      mock<HomeDeviceZone>({ id: 'missing', model: 'homeDevices' }),
    )

    expect(zone.value).toBe('')
    expect(optionValues(zone)).toStrictEqual(['', 'buildings_1', 'devices_11'])
    expect(zone.options[0]?.disabled).toBe(true)
    await expect(manager.fetchValues()).resolves.toBeNull()
    await expect(manager.fetchValuesKeepingEdits()).resolves.toBeNull()
    expect(
      harnessPaths(api).filter((path) => path.startsWith('GET /targets/')),
    ).toStrictEqual([])
  })

  // A list that lands after the load fills the picker a second time:
  // what it offered goes, the "no zone" placeholder included.
  it('should replace what the picker offers', async () => {
    const { manager } = await createManager()
    const zone = getSelect('zones')
    manager.applyDefaultZone(
      mock<HomeDeviceZone>({ id: 'missing', model: 'homeDevices' }),
    )

    expect(optionValues(zone)).toStrictEqual(['', 'buildings_1', 'devices_11'])

    manager.populateZoneOptions(classicZones())

    expect(optionValues(zone)).toStrictEqual(['buildings_1', 'devices_11'])
    expect(zone.value).toBe('buildings_1')
  })

  it('should send only the actionable divergence', async () => {
    const { manager, ...harness } = await createManager()
    await manager.fetchValues()
    // Same as the zone state → filtered; emptied → no instruction.
    getSelect('OperationMode').value = '1'
    getSelect('FanSpeed').value = ''
    getSelect('SetTemperature').value = '25'
    getSelect('Power').value = 'true'
    await manager.setValues()

    expect(lastPutBody(harness)).toStrictEqual({ SetTemperature: 25 })
  })

  it('should skip a foreign control in the body', async () => {
    const { manager, ...harness } = await createManager()
    await manager.fetchValues()
    const rogue = document.createElement('select')
    rogue.id = 'NotACapability'
    const option = document.createElement('option')
    option.value = '7'
    rogue.append(option)
    rogue.value = '7'
    getFieldset('values_melcloud').append(rogue)
    getSelect('SetTemperature').value = '25'
    await manager.setValues()

    expect(lastPutBody(harness)).toStrictEqual({ SetTemperature: 25 })
  })

  it('should offer the temperature grid warmest first', async () => {
    await createManager()
    // Deliberate product decision, pinned so it is not "corrected" to
    // ascending: the picker reads like the thermometer it sets, warmest
    // at the top. Index 0 is the blank "no instruction" entry.
    const [blank, ...degrees] = optionValues(getSelect('SetTemperature'))

    expect(blank).toBe('')
    expect(degrees.at(0)).toBe('31')
    expect(degrees.at(-1)).toBe('10')
    // Half degrees survive the ordering, and the run is monotonic.
    expect(degrees).toContain('23.5')
    expect(degrees.map(Number)).toStrictEqual(
      degrees.map(Number).toSorted((first, second) => second - first),
    )
  })

  it('should raise the offered floor in a cooling mode', async () => {
    const { manager } = await createManager()
    await manager.fetchValues()
    const temperature = getSelect('SetTemperature')

    expect(optionValues(temperature)).toContain('12')

    commit(temperature, '12')
    commit(getSelect('OperationMode'), '3')

    // Cooling raises the floor to the API's cooling minimum, and the
    // now-unofferable choice falls back to "no instruction" rather than
    // being sent as something the user never picked.
    expect(optionValues(temperature)).not.toContain('12')
    // Warmest first, so the raised floor is the LAST option offered.
    expect(optionValues(temperature).at(-1)).toBe('16')
    expect(temperature.value).toBe('')
  })

  it('should keep a still-offered choice across a mode change', async () => {
    const { manager } = await createManager()
    await manager.fetchValues()
    const temperature = getSelect('SetTemperature')
    commit(temperature, '25')
    commit(getSelect('OperationMode'), '3')

    expect(temperature.value).toBe('25')
  })

  it('should offer only the published range', async () => {
    const { manager } = await createManager()
    await manager.fetchValues()
    const offered = optionValues(getSelect('SetTemperature')).slice(1)

    // The universal envelope: a group may mix models, and each device's
    // own per-mode limits narrow the write API-side. Warmest first.
    expect(offered.at(0)).toBe('31')
    expect(offered.at(-1)).toBe('10')
    expect(offered).not.toContain('9')
    expect(offered).not.toContain('32')
  })

  it('should offer the widest range without a mode control', async () => {
    const { manager } = await createManager({
      routes: {
        ...widgetRoutes(),
        'GET /classic/capabilities/ata': [
          ['SetTemperature', { title: 'Temperature', type: 'number' }],
        ],
      },
    })
    await manager.fetchValues()

    // No mode to read: the floor stays the widest published one, and
    // warmest-first puts it last.
    expect(optionValues(getSelect('SetTemperature')).at(-1)).toBe('10')
  })

  it('should stay quiet on a device without a temperature control', async () => {
    const { manager } = await createManager({
      routes: {
        ...widgetRoutes(),
        'GET /classic/capabilities/ata': [
          ['Power', { title: 'Power', type: 'boolean' }],
          [
            'OperationMode',
            {
              title: 'Mode',
              type: 'enum',
              values: [{ id: '3', label: 'Cool' }],
            },
          ],
        ],
      },
    })
    await manager.fetchValues()

    // A mode change with nothing to rebuild must not throw.
    expect(() => {
      commit(getSelect('OperationMode'), '3')
    }).not.toThrow()
    expect(document.querySelector('#SetTemperature')).toBeNull()
  })

  it('should offer the half degrees MELCloud accepts', async () => {
    const { manager } = await createManager()
    await manager.fetchValues()
    const offered = optionValues(getSelect('SetTemperature'))

    // The step is read from the manifest the app serves, never invented
    // here: a whole-degree grid would forbid what the old input mangled.
    expect(offered).toContain('23.5')
    expect(offered).toContain('10.5')
    expect(offered).toContain('30.5')
  })

  it('should label the temperatures in the page language', async () => {
    document.documentElement.lang = 'fr'
    const { manager } = await createManager()
    await manager.fetchValues()
    const half = [...getSelect('SetTemperature').options].find(
      ({ value }) => value === '23.5',
    )

    // A comma in French (with the locale's own spacing before the unit),
    // while the value stays the wire form.
    expect(half?.textContent).toMatch(/^23,5\s*°C$/v)
    expect(half?.value).toBe('23.5')
  })

  it('should format on the runtime default when no language is set', async () => {
    document.documentElement.lang = ''
    const { manager } = await createManager()
    await manager.fetchValues()
    const half = [...getSelect('SetTemperature').options].find(
      ({ value }) => value === '23.5',
    )

    // An empty tag is not a valid locale: the picker still renders.
    expect(half?.textContent).toContain('23')
  })

  it('should fall back to whole degrees without a declared grid', async () => {
    const { manager } = await createManager({
      routes: {
        ...widgetRoutes(),
        'GET /classic/capabilities/ata': [
          ['SetTemperature', { title: 'Temperature', type: 'number' }],
        ],
      },
    })
    await manager.fetchValues()
    const offered = optionValues(getSelect('SetTemperature'))

    expect(offered).not.toContain('23.5')
    // Warmest first: the blank entry, then 31 down to 10.
    expect(offered.at(1)).toBe('31')
    expect(offered.at(-1)).toBe('10')
  })

  it('should keep an off-grid device value selectable', async () => {
    const { manager } = await createManager({
      routes: {
        ...widgetRoutes(),
        'GET /targets/buildings_1/ata': {
          ...groupStateFixture(),
          SetTemperature: 22.3,
        },
      },
    })
    await manager.fetchValues()
    const temperature = getSelect('SetTemperature')

    // A tenth set elsewhere sits off the declared half-degree grid: it
    // must still show, and stay sendable.
    expect(temperature.value).toBe('22.3')
    expect(optionValues(temperature)).toContain('22.3')
  })

  it('should absorb an accepted write into the zone state', async () => {
    const { manager, ...harness } = await createManager()
    await manager.fetchValues()
    getSelect('SetTemperature').value = '25'
    await manager.setValues()
    // The known state took the write: re-sending the same form value
    // nets an empty body, so the gate cannot arm.
    getSelect('SetTemperature').value = '25'

    expect(isApplyDisabled() || lastPutBody(harness)).toBe(true)
  })

  it('should rebaseline the form a landed write still shows', async () => {
    const { manager } = await createManager()
    await manager.fetchValues()
    getSelect('SetTemperature').value = '25'
    markSaved.mockClear()
    await manager.setValues()

    expect(markSaved).toHaveBeenCalledExactlyOnceWith()
  })

  // The picker stays live while the write is in flight: the accepted body
  // is filed under the zone the write went to, and the zone shown since
  // is not rebaselined.
  it('should keep a write on its zone when the picker moves', async () => {
    const put = Promise.withResolvers<undefined>()
    const { manager, ...harness } = await createManager({
      deferredRoutes: {
        'PUT /targets/buildings_1/ata': async () => put.promise,
      },
    })
    const zone = getSelect('zones')
    await manager.fetchValues()
    getSelect('SetTemperature').value = '25'
    const write = manager.setValues()
    zone.value = 'devices_11'
    markSaved.mockClear()
    put.resolve(undefined)
    await write

    expect(harnessPaths(harness.api)).toContain('PUT /targets/buildings_1/ata')
    expect(markSaved).not.toHaveBeenCalled()

    manager.displayValues()

    expect(getSelect('SetTemperature').value).toBe('')

    zone.value = 'buildings_1'
    manager.displayValues()

    expect(getSelect('SetTemperature').value).toBe('25')
  })

  // The zone now shown has a read of its own: the late answer repaints
  // nothing, an edit made there meanwhile included, and reports itself
  // superseded.
  // The write went to the zone the user has left: its failure is not
  // shown under the zone now on screen.
  it('should keep a refused write off the zone the user moved to', async () => {
    const put = Promise.withResolvers<undefined>()
    const { manager } = await createManager({
      deferredRoutes: {
        'PUT /targets/buildings_1/ata': async () => put.promise,
      },
    })
    await manager.fetchValues()
    getSelect('SetTemperature').value = '25'
    const write = manager.setValues()
    getSelect('zones').value = 'devices_11'
    put.reject(new Error('Unit offline'))
    await write

    expect(
      document.querySelector('#update_error')?.hasAttribute('hidden'),
    ).toBe(true)
  })

  it.each(['fetchValues', 'fetchValuesKeepingEdits'] as const)(
    'should file a %s answer under the zone it asked about',
    async (method) => {
      const get = Promise.withResolvers<unknown>()
      const { manager } = await createManager({
        deferredRoutes: {
          'GET /targets/buildings_1/ata': async () => get.promise,
        },
      })
      const zone = getSelect('zones')
      const read = manager[method]()
      zone.value = 'devices_11'
      getSelect('SetTemperature').value = '22'
      get.resolve({ ...groupStateFixture(), SetTemperature: 19 })

      await expect(read).resolves.toBeNull()
      expect(getSelect('SetTemperature').value).toBe('22')

      manager.displayValues()

      expect(getSelect('SetTemperature').value).toBe('')

      zone.value = 'buildings_1'
      manager.displayValues()

      expect(getSelect('SetTemperature').value).toBe('19')
    },
  )

  it('should restore the known state on refresh', async () => {
    const { manager } = await createManager()
    await manager.fetchValues()
    getSelect('SetTemperature').value = '25'
    manager.displayValues()

    expect(getSelect('SetTemperature').value).toBe('22')
  })

  it('should keep an in-progress edit across a real-time sync', async () => {
    const routes = widgetRoutes()
    const { manager } = await createManager({ routes })
    // The zone starts without a fan-speed reading: the control opens
    // blank, and blank-vs-absent must read as pristine, not as an edit.
    routes['GET /targets/buildings_1/ata'] = {
      OperationMode: 1,
      Power: true,
      SetTemperature: 22,
    }
    await manager.fetchValues()
    commit(getSelect('SetTemperature'), '25')
    commit(getSelect('FanSpeed'), '5')
    routes['GET /targets/buildings_1/ata'] = {
      ...groupStateFixture(),
      Power: false,
    }
    await manager.fetchValuesKeepingEdits()

    // The untouched control follows the stream; the edits — both pickers
    // — stay the user's, so pressing Update would still carry them.
    expect(getSelect('Power').value).toBe('false')
    expect(getSelect('SetTemperature').value).toBe('25')
    expect(getSelect('FanSpeed').value).toBe('5')
    expect(isApplyDisabled()).toBe(false)
  })

  it('should grey Update when the zone catches up with the edit', async () => {
    const routes = widgetRoutes()
    const { manager } = await createManager({ routes })
    await manager.fetchValues()
    commit(getSelect('SetTemperature'), '25')
    routes['GET /targets/buildings_1/ata'] = {
      ...groupStateFixture(),
      SetTemperature: 25,
    }
    await manager.fetchValuesKeepingEdits()

    // The edit became a no-op: nothing to send, so the gate cannot arm.
    expect(getSelect('SetTemperature').value).toBe('25')
    expect(isApplyDisabled()).toBe(true)

    // Caught up means released: the control follows the stream again.
    routes['GET /targets/buildings_1/ata'] = {
      ...groupStateFixture(),
      SetTemperature: 23,
    }
    await manager.fetchValuesKeepingEdits()

    expect(getSelect('SetTemperature').value).toBe('23')
  })

  it('should blank an edit the incoming mode pushed off the grid', async () => {
    const routes = widgetRoutes()
    const { manager } = await createManager({ routes })
    await manager.fetchValues()
    commit(getSelect('SetTemperature'), '12')
    routes['GET /targets/buildings_1/ata'] = {
      ...groupStateFixture(),
      OperationMode: 3,
    }
    await manager.fetchValuesKeepingEdits()

    // The synced cooling mode raised the floor past the edit: a value
    // no request could carry blanks to "no instruction", and an empty
    // body cannot arm.
    expect(getSelect('OperationMode').value).toBe('3')
    expect(getSelect('SetTemperature').value).toBe('')
    expect(optionValues(getSelect('SetTemperature'))).not.toContain('12')
    expect(isApplyDisabled()).toBe(true)
  })

  it('should skip a value slot without a control', async () => {
    const { manager } = await createManager()
    // A rogue non-control carrying a capability id must not take the
    // sync write.
    const rogue = document.createElement('div')
    rogue.id = 'FanSpeed'
    getSelect('FanSpeed').remove()
    getFieldset('values_melcloud').append(rogue)

    await expect(manager.fetchValues()).resolves.toStrictEqual(
      groupStateFixture(),
    )
  })
})

const harnessPaths = (api: WidgetHarness['api']): string[] =>
  api.mock.calls.map(([method, path]) => `${method} ${path}`)

const isApplyDisabled = (): boolean => {
  const element = document.querySelector('#apply_values_melcloud')
  return element instanceof HTMLButtonElement && element.disabled
}
