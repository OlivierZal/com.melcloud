// @vitest-environment happy-dom
// @vitest-environment-options {"settings": {"disableJavaScriptFileLoading": true, "handleDisabledFileLoadingAsSuccess": true, "navigation": {"disableMainFrameNavigation": true}}}

import type { HomeDeviceZone } from '@olivierzal/melcloud-api'
import { getButton, getSelect } from '@olivierzal/homey-kit/dom'
import { mock, settleDetached } from '@olivierzal/homey-kit/testing'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { start } from '../../widgets/ata-group-setting/public/index.mts'
import {
  type WidgetHarness,
  type WidgetHarnessOptions,
  createWidgetHomey,
  groupStateFixture,
  installAnimationApi,
  loadWidgetPage,
  setDocumentVisibility,
  widgetRoutes,
} from '../ata-group-harness.ts'
import { stubRandomUint32 } from '../random.ts'

const bootWidget = async (
  options: WidgetHarnessOptions = {},
): Promise<WidgetHarness> => {
  const harness = createWidgetHomey(options)
  await start(harness.homey)
  await settleDetached()
  await settleDetached()
  return harness
}

const calledPaths = (harness: WidgetHarness): string[] =>
  harness.api.mock.calls.map(([method, path]) => `${method} ${path}`)

const zoneOptions = (): { label: string | null; value: string }[] =>
  [...getSelect('zones').options].map(({ textContent, value }) => ({
    label: textContent,
    value,
  }))

// A Home building sorting before every other.
const ATELIER = {
  buildingName: 'Atelier',
  id: 'b_0',
  level: 0,
  model: 'homeBuildings',
  name: 'Atelier',
}

// Both accounts list a "Domicile"; only Home lists a "Villa", and
// `homeFirst` the Home entries sorting before them.
const sameNameRoutes = (
  homeFirst: readonly unknown[] = [],
): Record<string, unknown> => ({
  ...widgetRoutes(),
  'GET /classic/buildings': [
    {
      areas: [],
      devices: [{ id: 11, level: 1, model: 'devices', name: 'Living room' }],
      floors: [],
      id: 1,
      level: 0,
      model: 'buildings',
      name: 'Domicile',
    },
  ],
  'GET /home/targets/ata': [
    ...homeFirst,
    {
      buildingName: 'Domicile',
      id: 'b_2',
      level: 0,
      model: 'homeBuildings',
      name: 'Domicile',
    },
    {
      buildingName: 'Domicile',
      deviceType: 'ata',
      id: 'ata_2',
      level: 1,
      model: 'homeDevices',
      name: 'Bureau',
    },
    {
      buildingName: 'Villa',
      id: 'b_1',
      level: 0,
      model: 'homeBuildings',
      name: 'Villa',
    },
    {
      buildingName: 'Villa',
      deviceType: 'ata',
      id: 'ata_1',
      level: 1,
      model: 'homeDevices',
      name: 'Salon',
    },
  ],
})

const zoneValues = (): string[] => zoneOptions().map(({ value }) => value)

const stateReads = (harness: WidgetHarness): string[] =>
  calledPaths(harness).filter((path) => path.startsWith('GET /targets/'))

const hearAccountUpdate = async (harness: WidgetHarness): Promise<void> => {
  harness.emit('accountupdate')
  await settleDetached()
  await settleDetached()
}

const updateError = (): HTMLElement => {
  const element = document.querySelector('#update_error')
  if (element instanceof HTMLElement) {
    return element
  }
  throw new TypeError('The page has no write-error line')
}

const commit = (
  element: HTMLElement & { value: string },
  value: string,
): void => {
  element.value = value
  element.dispatchEvent(new Event('change', { bubbles: true }))
}

describe('ata group setting widget', () => {
  beforeEach(() => {
    sessionStorage.clear()
    loadWidgetPage()
    installAnimationApi()
    stubRandomUint32(0)
    vi.stubGlobal('reportError', vi.fn())
    setDocumentVisibility('visible')
  })

  afterEach(() => {
    setDocumentVisibility('hidden')
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('should boot, build the form and end the overlay once', async () => {
    const harness = await bootWidget()

    expect(document.documentElement.lang).toBe('fr')
    expect(getSelect('zones').ariaLabel).toBe('widgets.zones')
    expect(
      [...getSelect('zones').options].map(({ value }) => value),
    ).toStrictEqual([
      'buildings_1',
      'devices_11',
      'homeBuildings_b_1',
      'homeDevices_ata_1',
    ])
    expect(getSelect('SetTemperature').value).toBe('22')
    expect(harness.ready).toHaveBeenCalledTimes(1)
  })

  // The page that needs replacing is an earlier version's and may lack
  // what this bundle reads from it: the freshness check comes before
  // anything is built on the document.
  it.each([
    { description: 'the page is stale', lacking: '#no-such-element' },
    { description: 'a stale page lacks an element', lacking: '#animation' },
  ])('should skip the boot when $description', async ({ lacking }) => {
    document.querySelector(lacking)?.remove()
    const stamp = document.createElement('script')
    stamp.setAttribute('src', 'index.js?v=aaaaaaaa')
    document.head.append(stamp)
    const harness = await bootWidget({
      routes: {
        ...widgetRoutes(),
        'GET /webview-hashes': { 'ata-group-setting': 'bbbbbbbb' },
      },
    })

    expect(harness.ready).not.toHaveBeenCalled()
    expect(calledPaths(harness)).toContain('GET /webview-hashes')
    expect(calledPaths(harness)).not.toContain('GET /classic/capabilities/ata')
  })

  it('should list the two accounts building by building', async () => {
    await bootWidget({
      routes: {
        ...widgetRoutes(),
        'GET /home/targets/ata': [
          {
            buildingName: 'Atelier',
            id: 'b_2',
            level: 0,
            model: 'homeBuildings',
            name: 'Atelier',
          },
          {
            buildingName: 'Atelier',
            deviceType: 'ata',
            id: 'ata_2',
            level: 1,
            model: 'homeDevices',
            name: 'Bureau',
          },
        ],
        'GET /targets/homeBuildings_b_2/ata': groupStateFixture(),
      },
    })

    expect(
      [...getSelect('zones').options].map(({ value }) => value),
    ).toStrictEqual([
      'homeBuildings_b_2',
      'homeDevices_ata_2',
      'buildings_1',
      'devices_11',
    ])
  })

  // ONE entry for the house, no account named, over the units of both
  // accounts in name order; each unit keeps the value its own route
  // resolves.
  it('should list a house both accounts share once', async () => {
    await bootWidget({ routes: sameNameRoutes() })

    expect(zoneOptions()).toStrictEqual([
      { label: ' Domicile', value: 'mergedBuildings_1_b_2' },
      { label: '··· Bureau', value: 'homeDevices_ata_2' },
      { label: '··· Living room', value: 'devices_11' },
      { label: ' Villa', value: 'homeBuildings_b_1' },
      { label: '··· Salon', value: 'homeDevices_ata_1' },
    ])
  })

  // A name either account holds twice is no single house: its buildings
  // stay listed, each tagged with its account.
  it('should tag the buildings of a name held twice by one account', async () => {
    await bootWidget({
      routes: {
        ...widgetRoutes(),
        'GET /classic/buildings': [1, 3].map((id) => ({
          areas: [],
          devices: [],
          floors: [],
          id,
          level: 0,
          model: 'buildings',
          name: 'Maison',
        })),
        'GET /home/targets/ata': [
          {
            buildingName: 'Maison',
            id: 'b_2',
            level: 0,
            model: 'homeBuildings',
            name: 'Maison',
          },
        ],
      },
    })

    expect(zoneOptions()).toStrictEqual([
      { label: ' Maison [Classic]', value: 'buildings_1' },
      { label: ' Maison [Classic]', value: 'buildings_3' },
      { label: ' Maison [Home]', value: 'homeBuildings_b_2' },
    ])
  })

  // The picker lists neither building any more: a widget set on one of
  // them opens on the house, not on the first building in name order.
  it.each([
    { id: 1, model: 'buildings' },
    { id: 'b_2', model: 'homeBuildings' },
  ] as const)(
    'should open on the house when the stored default is its $model',
    async (defaultZone) => {
      await bootWidget({
        routes: {
          ...sameNameRoutes([ATELIER]),
          'GET /targets/mergedBuildings_1_b_2/ata': groupStateFixture(),
        },
        settings: { default_zone: mock<HomeDeviceZone>(defaultZone) },
      })

      expect(getSelect('zones').value).toBe('mergedBuildings_1_b_2')
    },
  )

  // The merged value rides the same routes as any other: the app resolves
  // it, the widget never splits it. A building sorting first proves the
  // stored house is what the widget opens on.
  it('should read and write a merged house through its own value', async () => {
    const harness = await bootWidget({
      routes: {
        ...sameNameRoutes([ATELIER]),
        'GET /targets/mergedBuildings_1_b_2/ata': groupStateFixture(),
        'PUT /targets/mergedBuildings_1_b_2/ata': undefined,
      },
      settings: {
        default_zone: {
          buildingName: 'Domicile',
          id: '1_b_2',
          level: 0,
          model: 'mergedBuildings',
          name: 'Domicile',
        },
      },
    })
    commit(getSelect('SetTemperature'), '25')
    getButton('apply_values_melcloud').click()
    await settleDetached()

    expect(calledPaths(harness)).toContain(
      'GET /targets/mergedBuildings_1_b_2/ata',
    )
    expect(harness.api).toHaveBeenLastCalledWith(
      'PUT',
      '/targets/mergedBuildings_1_b_2/ata',
      { SetTemperature: 25 },
    )
  })

  it('should keep one selector source alive when the other fails', async () => {
    const harness = await bootWidget({
      failures: { 'GET /classic/buildings': new Error('classic down') },
      routes: {
        ...widgetRoutes(),
        'GET /targets/homeBuildings_b_1/ata': groupStateFixture(),
      },
    })

    expect(
      [...getSelect('zones').options].map(({ value }) => value),
    ).toStrictEqual(['homeBuildings_b_1', 'homeDevices_ata_1'])
    expect(harness.ready).toHaveBeenCalledTimes(1)
  })

  it('should build nothing without any target', async () => {
    const harness = await bootWidget({
      routes: {
        ...widgetRoutes(),
        'GET /classic/buildings': [],
        'GET /home/targets/ata': [],
      },
    })

    expect(document.querySelector('#values_melcloud select')).toBeNull()
    expect(calledPaths(harness)).not.toContain('GET /targets/buildings_1/ata')
    expect(harness.ready).toHaveBeenCalledTimes(1)
  })

  it('should apply the stored default zone', async () => {
    await bootWidget({
      settings: {
        default_zone: mock<HomeDeviceZone>({ id: 11, model: 'devices' }),
      },
    })

    expect(getSelect('zones').value).toBe('devices_11')
  })

  // A widget set on a unit the lists no longer hold opens on no zone,
  // behind a placeholder, where the first building would have taken
  // every write meant for that unit: nothing is read and a control
  // moved meanwhile arms nothing, until a zone is picked.
  it('should open on no zone when the stored default is not listed', async () => {
    const harness = await bootWidget({
      routes: {
        ...widgetRoutes(),
        'GET /targets/devices_11/ata': {
          ...groupStateFixture(),
          SetTemperature: 19,
        },
      },
      settings: {
        default_zone: mock<HomeDeviceZone>({ id: 999, model: 'devices' }),
      },
    })
    const zone = getSelect('zones')
    commit(getSelect('SetTemperature'), '25')

    expect(zoneOptions()[0]).toStrictEqual({
      label: 'widgets.selectZone',
      value: '',
    })
    expect(zone.value).toBe('')
    expect(zone.options[0]?.disabled).toBe(true)
    expect(getButton('apply_values_melcloud').disabled).toBe(true)
    expect(
      calledPaths(harness).filter((path) => path.startsWith('GET /targets/')),
    ).toStrictEqual([])

    commit(zone, 'devices_11')
    await settleDetached()

    expect(getSelect('SetTemperature').value).toBe('19')
  })

  it('should refetch and re-animate on a zone change', async () => {
    const harness = await bootWidget({
      routes: {
        ...widgetRoutes(),
        'GET /targets/devices_11/ata': {
          ...groupStateFixture(),
          SetTemperature: 19,
        },
      },
    })
    commit(getSelect('zones'), 'devices_11')
    await settleDetached()

    expect(getSelect('SetTemperature').value).toBe('19')
    expect(harness.ready).toHaveBeenCalledTimes(1)
  })

  // A mixed answer would ask the zone now shown for its member modes:
  // a late answer from a zone the user left paints nothing at all.
  it('should paint nothing from a zone the user left', async () => {
    const get = Promise.withResolvers<unknown>()
    const harness = await bootWidget({
      deferredRoutes: {
        'GET /targets/devices_11/ata': async () => get.promise,
      },
    })
    commit(getSelect('zones'), 'devices_11')
    commit(getSelect('zones'), 'buildings_1')
    await settleDetached()
    get.resolve({
      ...groupStateFixture(),
      OperationMode: null,
      SetTemperature: 19,
    })
    await settleDetached()

    expect(getSelect('SetTemperature').value).not.toBe('19')
    expect(
      calledPaths(harness).filter((path) => path.endsWith('/modes')),
    ).toStrictEqual([])
  })

  it('should paint nothing from a real-time read of a zone the user left', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const get = Promise.withResolvers<unknown>()
    let reads = 0
    const harness = await bootWidget({
      deferredRoutes: {
        'GET /targets/buildings_1/ata': async () => {
          reads += 1
          return reads === 1 ? groupStateFixture() : get.promise
        },
      },
      routes: {
        ...widgetRoutes(),
        'GET /targets/devices_11/ata': groupStateFixture(),
      },
    })
    harness.emit('deviceupdate')
    await vi.advanceTimersByTimeAsync(1000)
    commit(getSelect('zones'), 'devices_11')
    await settleDetached()
    get.resolve({ ...groupStateFixture(), OperationMode: null })
    await settleDetached()

    expect(reads).toBe(2)
    expect(
      calledPaths(harness).filter((path) => path.endsWith('/modes')),
    ).toStrictEqual([])
  })

  // An edit is made for the zone it was made on: the form leaves that
  // zone the moment the picker moves, so a tap on Update before the new
  // zone's read lands has nothing of the old one to send.
  it('should send nothing made for one zone to the zone picked next', async () => {
    const get = Promise.withResolvers<unknown>()
    const harness = await bootWidget({
      deferredRoutes: {
        'GET /targets/devices_11/ata': async () => get.promise,
      },
    })
    commit(getSelect('SetTemperature'), '25')
    commit(getSelect('zones'), 'devices_11')
    getButton('apply_values_melcloud').click()
    await settleDetached()

    expect(
      calledPaths(harness).filter((path) => path.startsWith('PUT ')),
    ).toStrictEqual([])
    expect(getSelect('SetTemperature').value).toBe('')
    expect(getButton('apply_values_melcloud').disabled).toBe(true)

    get.resolve({ ...groupStateFixture(), SetTemperature: 19 })
    await settleDetached()

    expect(getSelect('SetTemperature').value).toBe('19')
  })

  it('should update through the gate with haptic feedback', async () => {
    const harness = await bootWidget()
    const apply = getButton('apply_values_melcloud')

    expect(apply.disabled).toBe(true)

    commit(getSelect('SetTemperature'), '25')

    expect(apply.disabled).toBe(false)

    apply.click()
    await settleDetached()

    expect(harness.hapticFeedback).toHaveBeenCalledTimes(1)

    const put = harness.api.mock.calls.findLast(([method]) => method === 'PUT')

    expect(put?.[2]).toStrictEqual({ SetTemperature: 25 })
    // No write error was showing, so the widget keeps its height.
    expect(harness.setHeight).not.toHaveBeenCalled()
  })

  // The widget SDK has no alert: a refused Update says why under the
  // buttons, the widget growing to show it and shrinking back once a
  // write lands.
  it('should show a refused write until a write lands', async () => {
    const put = vi
      .fn<() => Promise<unknown>>()
      .mockRejectedValueOnce(new Error('Unit offline'))
      .mockResolvedValueOnce(undefined)
    const harness = await bootWidget({
      deferredRoutes: { 'PUT /targets/buildings_1/ata': put },
    })
    const apply = getButton('apply_values_melcloud')
    commit(getSelect('SetTemperature'), '25')
    apply.click()
    await settleDetached()

    expect(updateError().hidden).toBe(false)
    expect(updateError().textContent).toBe('Unit offline')
    expect(harness.setHeight).toHaveBeenCalledExactlyOnceWith(
      expect.any(Number),
    )
    // The edit stays armed for a retry.
    expect(apply.disabled).toBe(false)

    apply.click()
    await settleDetached()

    expect(updateError().hidden).toBe(true)
    expect(updateError().textContent).toBe('')
    expect(harness.setHeight).toHaveBeenCalledTimes(2)
    expect(apply.disabled).toBe(true)
  })

  // A write error belongs to its zone: the real-time refetch keeps it,
  // leaving the zone drops it.
  it('should keep a refused write shown until the zone is left', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const harness = await bootWidget({
      failures: { 'PUT /targets/buildings_1/ata': new Error('Unit offline') },
      routes: {
        ...widgetRoutes(),
        'GET /targets/devices_11/ata': groupStateFixture(),
      },
    })
    commit(getSelect('SetTemperature'), '25')
    getButton('apply_values_melcloud').click()
    await settleDetached()
    harness.emit('deviceupdate')
    await vi.advanceTimersByTimeAsync(1000)
    await settleDetached()

    expect(updateError().hidden).toBe(false)

    commit(getSelect('zones'), 'devices_11')
    await settleDetached()

    expect(updateError().hidden).toBe(true)
    expect(harness.setHeight).toHaveBeenCalledTimes(2)
  })

  it('should refresh the form back to the known state', async () => {
    const harness = await bootWidget()
    commit(getSelect('SetTemperature'), '25')
    getButton('refresh_values_melcloud').click()

    expect(getSelect('SetTemperature').value).toBe('22')
    expect(getButton('apply_values_melcloud').disabled).toBe(true)
    expect(harness.hapticFeedback).toHaveBeenCalledTimes(1)
  })

  it('should debounce bursts of device updates into one refetch', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const harness = await bootWidget()
    const stateFetches = (): number =>
      calledPaths(harness).filter(
        (key) => key === 'GET /targets/buildings_1/ata',
      ).length
    const before = stateFetches()
    harness.emit('deviceupdate')
    harness.emit('deviceupdate')
    await vi.advanceTimersByTimeAsync(1000)
    await settleDetached()

    expect(stateFetches()).toBe(before + 1)
  })

  it('should keep an in-progress edit across a device update', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const routes = widgetRoutes()
    const harness = await bootWidget({ routes })
    commit(getSelect('SetTemperature'), '25')
    routes['GET /targets/buildings_1/ata'] = {
      ...groupStateFixture(),
      Power: false,
    }
    harness.emit('deviceupdate')
    await vi.advanceTimersByTimeAsync(1000)
    await settleDetached()

    expect(getSelect('Power').value).toBe('false')
    expect(getSelect('SetTemperature').value).toBe('25')
    expect(getButton('apply_values_melcloud').disabled).toBe(false)
  })

  // The app pushes `accountupdate` when what an account lists changes. A
  // widget loaded before the first listing landed has nothing to show
  // until then, and one account can list seconds after the other: while
  // nobody has touched it, a list that grew is shown as a load would
  // show it.
  describe('a list that lands after the widget loaded', () => {
    it('should fill a widget that found nothing', async () => {
      const routes = {
        ...widgetRoutes(),
        'GET /classic/buildings': [],
        'GET /home/targets/ata': [],
      }
      const harness = await bootWidget({ routes })

      expect(zoneValues()).toStrictEqual([])
      expect(document.querySelectorAll('#values_melcloud select')).toHaveLength(
        0,
      )

      Object.assign(routes, widgetRoutes())
      await hearAccountUpdate(harness)

      expect(zoneValues()).toStrictEqual([
        'buildings_1',
        'devices_11',
        'homeBuildings_b_1',
        'homeDevices_ata_1',
      ])
      expect(getSelect('SetTemperature').value).toBe('22')
      expect(harness.setHeight).toHaveBeenCalledTimes(1)
    })

    // Opened on an app that was starting, the widget had no answer at
    // all: it reads everything again, and the line that said so goes.
    it('should fill a widget whose first reads all failed', async () => {
      const failures: Record<string, Error> = {
        'GET /classic/buildings': new Error('App not running'),
        'GET /classic/capabilities/ata': new Error('App not running'),
        'GET /home/targets/ata': new Error('App not running'),
        'GET /language': new Error('App not running'),
      }
      const harness = await bootWidget({ failures })
      const initError = document.querySelector('#init_error')

      expect(initError?.textContent).toBe('App not running')

      for (const key of Object.keys(failures)) {
        Reflect.deleteProperty(failures, key)
      }
      await hearAccountUpdate(harness)

      expect(zoneValues()).toHaveLength(4)
      expect(document.querySelectorAll('#values_melcloud select')).toHaveLength(
        4,
      )
      expect(getSelect('SetTemperature').value).toBe('22')
      expect(initError?.textContent).toBe('')
    })

    it('should read the capabilities of the form once', async () => {
      const routes = { ...widgetRoutes(), 'GET /classic/buildings': [] }
      const harness = await bootWidget({ routes })
      Object.assign(routes, widgetRoutes())
      await hearAccountUpdate(harness)

      expect(zoneValues()).toHaveLength(4)
      expect(
        calledPaths(harness).filter(
          (path) => path === 'GET /classic/capabilities/ata',
        ),
      ).toHaveLength(1)
    })

    // The stored default is a unit of the account that lists second: the
    // placeholder that stood for it goes, and the widget opens on it.
    it('should add the account that lists after the other', async () => {
      const homeUnitState = {
        'GET /targets/homeDevices_ata_1/ata': {
          ...groupStateFixture(),
          SetTemperature: 19,
        },
      }
      const routes = {
        ...widgetRoutes(),
        ...homeUnitState,
        'GET /home/targets/ata': [],
      }
      const harness = await bootWidget({
        routes,
        settings: {
          default_zone: mock<HomeDeviceZone>({
            id: 'ata_1',
            model: 'homeDevices',
          }),
        },
      })
      const controls = document.querySelectorAll('#values_melcloud select')

      expect(zoneValues()).toStrictEqual(['', 'buildings_1', 'devices_11'])

      Object.assign(routes, widgetRoutes(), homeUnitState)
      await hearAccountUpdate(harness)

      expect(zoneValues()).toStrictEqual([
        'buildings_1',
        'devices_11',
        'homeBuildings_b_1',
        'homeDevices_ata_1',
      ])
      expect(getSelect('zones').value).toBe('homeDevices_ata_1')
      expect(getSelect('SetTemperature').value).toBe('19')
      expect(document.querySelectorAll('#values_melcloud select')).toHaveLength(
        controls.length,
      )

      // The listeners were wired once: one zone change, one read.
      const reads = stateReads(harness).length
      commit(getSelect('zones'), 'buildings_1')
      await settleDetached()

      expect(stateReads(harness)).toHaveLength(reads + 1)
    })

    it.each([
      {
        label: 'a zone was picked',
        touch: (): void => {
          commit(getSelect('zones'), 'devices_11')
        },
      },
      {
        label: 'a value was changed',
        touch: (): void => {
          commit(getSelect('SetTemperature'), '25')
        },
      },
    ])('should leave the widget alone once $label', async ({ touch }) => {
      const routes = { ...widgetRoutes(), 'GET /home/targets/ata': [] }
      const harness = await bootWidget({ routes })
      touch()
      await settleDetached()
      const zones = zoneOptions()
      const reads = stateReads(harness)
      Object.assign(routes, widgetRoutes())
      await hearAccountUpdate(harness)

      expect(zoneOptions()).toStrictEqual(zones)
      expect(stateReads(harness)).toStrictEqual(reads)
      expect(harness.setHeight).not.toHaveBeenCalled()
    })

    it.each([
      { label: 'the same lists', lists: {} },
      {
        label: 'an account that no longer answers',
        lists: { 'GET /classic/buildings': [] },
      },
      {
        label: 'MELCloud Home listing more, MELCloud Classic less',
        lists: {
          'GET /classic/buildings': [],
          'GET /home/targets/ata': [ATELIER, ATELIER, ATELIER, ATELIER],
        },
      },
      {
        label: 'MELCloud Classic listing more, MELCloud Home less',
        lists: {
          'GET /classic/buildings': [1, 2, 3, 4].map((id) => ({
            areas: [],
            devices: [],
            floors: [],
            id,
            level: 0,
            model: 'buildings',
            name: `Building ${String(id)}`,
          })),
          'GET /home/targets/ata': [],
        },
      },
    ])('should keep what it shows on $label', async ({ lists }) => {
      const routes = widgetRoutes()
      const harness = await bootWidget({ routes })
      const zones = zoneOptions()
      const reads = stateReads(harness)
      Object.assign(routes, lists)
      await hearAccountUpdate(harness)

      expect(zoneOptions()).toStrictEqual(zones)
      expect(stateReads(harness)).toStrictEqual(reads)
      expect(harness.setHeight).not.toHaveBeenCalled()
    })

    // The push can land while the load is still reading, and its own read
    // answer first: it builds the form, and the load's read, answering
    // the same lists after it, finds nothing to add.
    it('should build the form once when the push outruns the load', async () => {
      const buildings = widgetRoutes()['GET /classic/buildings']
      const loadRead = Promise.withResolvers<unknown>()
      const reads = [loadRead.promise, Promise.resolve(buildings)].values()
      const harness = createWidgetHomey({
        deferredRoutes: {
          'GET /classic/buildings': async () => reads.next().value,
        },
      })
      const booted = start(harness.homey)
      await settleDetached()
      await hearAccountUpdate(harness)

      expect(zoneValues()).toHaveLength(4)
      expect(harness.ready).not.toHaveBeenCalled()

      loadRead.resolve(buildings)
      await booted
      await settleDetached()

      expect(zoneValues()).toStrictEqual([
        'buildings_1',
        'devices_11',
        'homeBuildings_b_1',
        'homeDevices_ata_1',
      ])
      expect(document.querySelectorAll('#values_melcloud select')).toHaveLength(
        4,
      )
      expect(getSelect('SetTemperature').value).toBe('22')
      expect(harness.ready).toHaveBeenCalledTimes(1)
      expect(harness.setHeight).not.toHaveBeenCalled()
    })
  })

  it('should recover a load that outlives the overlay timeout', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const targets = Promise.withResolvers<unknown>()
    const harness = createWidgetHomey({
      deferredRoutes: { 'GET /home/targets/ata': async () => targets.promise },
    })
    const boot = start(harness.homey)
    await settleDetached()
    await vi.advanceTimersByTimeAsync(10_000)
    await boot

    // The overlay ended on the timeout, degraded but visible.
    expect(harness.ready).toHaveBeenCalledTimes(1)

    const initError = document.querySelector('#init_error')

    expect(initError?.textContent).not.toBe('')

    // The late success repaints over the degraded state and resizes.
    targets.resolve([])
    await settleDetached()
    await settleDetached()

    expect(initError?.textContent).toBe('')
    // `happy-dom` lays nothing out, so the measured height is zero.
    expect(harness.setHeight).toHaveBeenCalledWith(expect.any(Number))
  })
})
