// @vitest-environment happy-dom
// @vitest-environment-options {"settings": {"disableJavaScriptFileLoading": true, "handleDisabledFileLoadingAsSuccess": true, "navigation": {"disableMainFrameNavigation": true}}}

import { readFileSync } from 'node:fs'

import type { DriverSetting } from '@olivierzal/homey-kit/manifest'
import type Homey from 'homey/lib/HomeySettings'
import {
  getButton,
  getDetails,
  getDiv,
  getFieldset,
  getInput,
  getSelect,
  getSpan,
} from '@olivierzal/homey-kit/dom'
import { mock, settleDetached } from '@olivierzal/homey-kit/testing'
import { Temporal } from 'temporal-polyfill'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { DeviceSettings } from '../../types/device-settings.mts'
import { start } from '../../settings/index.mts'
import { locales } from '../locales.ts'

const ARABIC_INDIC_DIGIT_TWO = '\u{662}'

// A plain relative path: under the happy-dom environment
// `import.meta.url` is an http URL the fs module refuses.
const pageHtml = readFileSync('settings/index.html', 'utf8')

type ApiCallArgs = readonly [
  method: string,
  path: string,
  ...rest: readonly (object | ApiCallback)[],
]

type ApiCallback = (error: Error | null, result: unknown) => void

interface Harness {
  readonly alert: ReturnType<typeof vi.fn<(message: string) => Promise<void>>>
  readonly api: ReturnType<typeof vi.fn<(...callArgs: ApiCallArgs) => void>>
  readonly homey: Homey
  readonly openURL: ReturnType<typeof vi.fn<(url: string) => Promise<void>>>
  readonly ready: ReturnType<typeof vi.fn>
  readonly emit: (event: string, data?: unknown) => void
}

interface HarnessOptions {
  readonly failures?: Readonly<Record<string, Error>>
  readonly isConfirmed?: boolean
  readonly routes?: Record<string, unknown>
  readonly storedError?: Error | null
  readonly storedSettings?: Record<string, unknown>
  readonly translations?: Readonly<Record<string, string>>
}

const loginSettings = (): DriverSetting[] => [
  {
    driverId: 'melcloud',
    driverLabel: 'MELCloud',
    groupId: 'login',
    id: 'username',
    placeholder: 'user@example.com',
    title: 'Email',
    type: 'text',
  },
  {
    driverId: 'melcloud',
    driverLabel: 'MELCloud',
    groupId: 'login',
    id: 'password',
    title: 'Password',
    type: 'password',
  },
]

// The common section keeps dropdowns and checkboxes only (both rendered
// as selects), skips other types, and skips an id it already rendered.
const commonSettings = (): DriverSetting[] => [
  {
    driverId: 'melcloud',
    driverLabel: 'MELCloud',
    id: 'always_on',
    title: 'Always on',
    type: 'checkbox',
  },
  {
    driverId: 'melcloud',
    driverLabel: 'MELCloud',
    id: 'fan_mode',
    title: 'Fan mode',
    type: 'dropdown',
    values: [
      { id: 'slow', label: 'Slow' },
      { id: 'fast', label: 'Fast' },
    ],
  },
  {
    driverId: 'melcloud_atw',
    driverLabel: 'MELCloud ATW',
    id: 'always_on',
    title: 'Always on',
    type: 'checkbox',
  },
  {
    driverId: 'melcloud',
    driverLabel: 'MELCloud',
    id: 'interval',
    title: 'Interval',
    type: 'number',
  },
]

const melcloudDriverSettings = (): DriverSetting[] => [
  {
    driverId: 'melcloud',
    driverLabel: 'MELCloud',
    groupLabel: 'General',
    id: 'always_on',
    title: 'Always on',
    type: 'checkbox',
  },
  {
    driverId: 'melcloud',
    driverLabel: 'MELCloud',
    groupLabel: 'General',
    id: 'power_sync',
    title: 'Power sync',
    type: 'checkbox',
  },
  {
    driverId: 'melcloud',
    driverLabel: 'MELCloud',
    id: 'quiet',
    title: 'Quiet',
    type: 'checkbox',
  },
  {
    driverId: 'melcloud',
    driverLabel: 'MELCloud',
    id: 'fan_mode',
    title: 'Fan mode',
    type: 'dropdown',
  },
]

const driverSettingsFixture = (): Partial<Record<string, DriverSetting[]>> => ({
  login: loginSettings(),
  melcloud: melcloudDriverSettings(),
  // A driver with devices but no checkbox settings: no generated section.
  melcloud_atw: [
    {
      driverId: 'melcloud_atw',
      driverLabel: 'MELCloud ATW',
      id: 'fan_mode',
      title: 'Fan mode',
      type: 'dropdown',
    },
  ],
  options: commonSettings(),
})

const deviceSettingsFixture = (): DeviceSettings => ({
  melcloud: { always_on: true, fan_mode: 'slow', power_sync: false },
  melcloud_atw: { always_on: true, fan_mode: 'slow' },
})

const classicBuildingsFixture = (): unknown => [
  {
    areas: [],
    devices: [{ id: 11, level: 1, model: 'devices', name: 'Living room' }],
    floors: [
      {
        areas: [
          { devices: [], id: 31, level: 2, model: 'areas', name: 'Corner' },
        ],
        devices: [],
        id: 21,
        level: 1,
        model: 'floors',
        name: 'Upstairs',
      },
    ],
    id: 1,
    level: 0,
    model: 'buildings',
    name: 'Home',
  },
]

const homeTargetsFixture = (): unknown => [
  {
    buildingName: 'Villa',
    hasAta: true,
    hasAtw: true,
    id: 'building_1',
    level: 0,
    model: 'homeBuildings',
    name: 'Villa',
  },
  {
    buildingName: 'Villa',
    deviceType: 'ata',
    id: 'ata_device',
    level: 1,
    model: 'homeDevices',
    name: 'Salon',
  },
  {
    buildingName: 'Villa',
    deviceType: 'atw',
    id: 'atw_device',
    level: 1,
    model: 'homeDevices',
    name: 'Heat pump',
  },
]

const protectionFixture = (): unknown => ({ isEnabled: true, max: 12, min: 8 })

const holidayFixture = (): unknown => ({
  endDate: '2026-08-20T10:00',
  isEnabled: true,
  startDate: '2026-08-10T10:00',
})

// The windows the error-log suite pages through with the clock pinned
// on 31 July 2026: the default range from 2 July, then the two months
// before it.
interface ErrorWindow {
  readonly fromDateHuman: string
  readonly nextFromDate: string
  readonly nextToDate: string
}

const newestErrorWindow: ErrorWindow = {
  fromDateHuman: '2 Jul 2026',
  nextFromDate: '2026-06-02',
  nextToDate: '2026-07-01',
}

const olderErrorWindow: ErrorWindow = {
  fromDateHuman: '2 Jun 2026',
  nextFromDate: '2026-05-03',
  nextToDate: '2026-06-01',
}

const oldestErrorWindow: ErrorWindow = {
  fromDateHuman: '3 May 2026',
  nextFromDate: '2026-04-03',
  nextToDate: '2026-05-02',
}

const newestErrorsKey = 'GET /logs/errors?from=2026-07-02&period=29&to='

const olderErrorsKey =
  'GET /logs/errors?from=2026-06-02&period=29&to=2026-07-01'

const oldestErrorsKey =
  'GET /logs/errors?from=2026-05-03&period=29&to=2026-06-01'

const errorLogFixture = (
  count: number,
  errorWindow: ErrorWindow = newestErrorWindow,
): unknown => ({
  errors: Array.from({ length: count }, (_unusedValue, index) => ({
    date: `2026-07-${String(index + 1).padStart(2, '0')}`,
    device: 'Living room',
    error: `Failure ${String(index)}`,
  })),
  ...errorWindow,
})

// One Home building and its one ATA device, as `/home/targets` lists them.
const homeBuildingTargets = (name: string, id: string): unknown[] => [
  {
    buildingName: name,
    hasAta: true,
    hasAtw: false,
    id,
    level: 0,
    model: 'homeBuildings',
    name,
  },
  {
    buildingName: name,
    deviceType: 'ata',
    id: `${id}_unit`,
    level: 1,
    model: 'homeDevices',
    name: 'Salon',
  },
]

// The Classic building "Domicile" and its one unit, as
// `/classic/buildings` lists them.
const classicDomicile = (): unknown[] => [
  {
    areas: [],
    devices: [{ id: 11, level: 1, model: 'devices', name: 'Living room' }],
    floors: [],
    id: 1,
    level: 0,
    model: 'buildings',
    name: 'Domicile',
  },
]

const HOUSE = 'mergedBuildings_1_building_2'

// The Home building "Domicile" holding an air-to-water unit alone.
const homeDomicileWithoutAta = (): unknown[] => [
  {
    buildingName: 'Domicile',
    hasAta: false,
    hasAtw: true,
    id: 'building_2',
    level: 0,
    model: 'homeBuildings',
    name: 'Domicile',
  },
  {
    buildingName: 'Domicile',
    deviceType: 'atw',
    id: 'ecodan',
    level: 1,
    model: 'homeDevices',
    name: 'Ecodan',
  },
]

const defaultRoutes = (): Record<string, unknown> => ({
  'DELETE /sessions/classic': undefined,
  'DELETE /sessions/home': undefined,
  'GET /classic/buildings': classicBuildingsFixture(),
  'GET /home/targets': [],
  'GET /language': 'fr',
  'GET /sessions/classic': true,
  'GET /sessions/classic/empty': false,
  'GET /sessions/home': false,
  'GET /sessions/home/empty': false,
  'GET /settings/devices': deviceSettingsFixture(),
  'GET /settings/drivers': driverSettingsFixture(),
  'GET /targets/buildings_1/settings/frost-protection': protectionFixture(),
  'GET /targets/buildings_1/settings/holiday-mode': holidayFixture(),
  'GET /webview-hashes': {},
  'POST /boot-error': undefined,
  'POST /sessions/classic': { isAccountEmpty: false, isDeviceListStale: false },
  'POST /sessions/home': { isAccountEmpty: false, isDeviceListStale: false },
  'PUT /settings/devices': undefined,
})

const bothAccountsRoutes = (
  homeTargets: readonly unknown[],
): Record<string, unknown> => ({
  ...defaultRoutes(),
  'GET /home/targets': homeTargets,
  'GET /sessions/home': true,
  'GET /settings/devices': {
    ...deviceSettingsFixture(),
    'home-melcloud': { always_on: true },
  },
})

// Both accounts signed in and listing "Domicile": the house they make,
// beside whatever else the Home account lists.
const houseRoutes = (
  homeTargets: readonly unknown[] = homeBuildingTargets(
    'Domicile',
    'building_2',
  ),
): Record<string, unknown> => ({
  ...bothAccountsRoutes(homeTargets),
  'GET /classic/buildings': classicDomicile(),
})

const apiImplementation =
  (
    failures: Readonly<Record<string, Error>>,
    routes: Record<string, unknown>,
  ): ((...callArgs: ApiCallArgs) => void) =>
  (...callArgs) => {
    const [method, path] = callArgs
    const callback = callArgs.findLast(
      (argument): argument is ApiCallback => typeof argument === 'function',
    )
    const key = `${method} ${path}`
    const failure = failures[key]
    if (failure === undefined) {
      callback?.(null, routes[key])
      return
    }
    callback?.(failure, null)
  }

const createApiMock = (
  failures: Readonly<Record<string, Error>>,
  routes: Record<string, unknown>,
): ReturnType<typeof vi.fn<(...callArgs: ApiCallArgs) => void>> =>
  vi.fn<(...callArgs: ApiCallArgs) => void>(apiImplementation(failures, routes))

// Replace the live routing after boot: the login flows re-probe routes
// the boot already answered differently.
const swapRoutes = (
  harness: Harness,
  routes: Record<string, unknown>,
  failures: Readonly<Record<string, Error>> = {},
): void => {
  harness.api.mockImplementation(apiImplementation(failures, routes))
}

const createHarness = (options: HarnessOptions = {}): Harness => {
  const {
    failures = {},
    isConfirmed = true,
    routes = {},
    storedError = null,
    storedSettings = {},
    translations = {},
  } = options
  const listeners = new Map<string, ((...args: unknown[]) => void)[]>()
  const api = createApiMock(failures, routes)
  const alert = vi
    .fn<(message: string) => Promise<void>>()
    .mockResolvedValue(undefined)
  const openURL = vi
    .fn<(url: string) => Promise<void>>()
    .mockResolvedValue(undefined)
  const ready = vi.fn<() => void>()
  const homey = mock<Homey>({
    alert,
    api,
    openURL,
    ready,
    __: (key: string, tokens?: Record<string, string>): string => {
      const text = translations[key] ?? key
      return tokens === undefined ? text : `${text} ${JSON.stringify(tokens)}`
    },
    confirm: (
      _message: string,
      _icon: string | null,
      callback: (error: Error | null, result: boolean) => void,
    ): void => {
      callback(null, isConfirmed)
    },
    get: (callback: (error: Error | null, settings: unknown) => void): void => {
      callback(storedError, storedSettings)
    },
    on: (event: string, listener: (...args: unknown[]) => void): void => {
      const bucket = listeners.get(event) ?? []
      bucket.push(listener)
      listeners.set(event, bucket)
    },
  })
  return {
    alert,
    api,
    homey,
    openURL,
    ready,
    emit: (event: string, data?: unknown): void => {
      const bucket = listeners.get(event)
      if (bucket === undefined) {
        return
      }
      for (const listener of bucket) {
        listener(data)
      }
    },
  }
}

const bootPage = async (options: HarnessOptions = {}): Promise<Harness> => {
  const harness = createHarness({ routes: defaultRoutes(), ...options })
  await start(harness.homey)
  await settleDetached()
  await settleDetached()
  return harness
}

// A Home-only account: home signed in with paired Home devices, classic
// signed out — the shape every overheat-panel scenario starts from.
const bootHome = async (options: HarnessOptions = {}): Promise<Harness> =>
  bootPage({
    ...options,
    routes: {
      ...defaultRoutes(),
      'GET /home/targets': homeTargetsFixture(),
      'GET /sessions/classic': false,
      'GET /sessions/home': true,
      'GET /settings/devices': { 'home-melcloud': { always_on: true } },
      'GET /settings/drivers': {
        login: loginSettings(),
        options: commonSettings(),
      },
      ...options.routes,
    },
  })

// DOMParser never executes scripts, which is exactly why it is the
// sanctioned way to load the real page into the simulated DOM; appended
// nodes are auto-adopted across documents.
const loadPage = (): void => {
  const parser = new DOMParser()
  const parsed = parser.parseFromString(pageHtml, 'text/html')
  document.head.replaceChildren(...parsed.head.children)
  document.body.replaceChildren(...parsed.body.children)
}

interface HTMLValueElementLike extends HTMLElement {
  value: string
}

const commit = (element: HTMLValueElementLike, value: string): void => {
  element.value = value
  element.dispatchEvent(new Event('change', { bubbles: true }))
}

const commonSelect = (settingId: string): HTMLSelectElement => {
  const element = document.querySelector(
    `#settings_common select[data-setting-id="${CSS.escape(settingId)}"]`,
  )
  if (element instanceof HTMLSelectElement) {
    return element
  }
  throw new TypeError(`No generated select for setting \`${settingId}\``)
}

const driverCheckbox = (id: string): HTMLInputElement =>
  getInput(`${id}_melcloud`)

const lastCallBody = (harness: Harness, key: string): unknown => {
  const call = harness.api.mock.calls.findLast(
    ([method, path]) => `${method} ${path}` === key,
  )

  expect(call).toBeDefined()

  return call?.find((argument) => typeof argument === 'object')
}

// A page whose stamp is not the one the app serves now: a cached one.
const stampStale = (): void => {
  const stamp = document.createElement('script')
  stamp.setAttribute('src', 'index.js?v=aaaaaaaa')
  document.head.append(stamp)
}

const zoneOptions = (): { label: string | null; value: string }[] =>
  [...getSelect('zones').options].map(({ textContent, value }) => ({
    label: textContent,
    value,
  }))

const calledPaths = (harness: Harness): string[] =>
  harness.api.mock.calls.map(([method, path]) => `${method} ${path}`)

// The no-device hint's lines, one per account it names.
const hintLines = (): (string | null)[] =>
  [...getDiv('unpaired_accounts').querySelectorAll('p')].map(
    ({ textContent }) => textContent,
  )

// The rows the error log lists, cell by cell.
const errorCells = (): (string | null)[] =>
  [...document.querySelectorAll('#error_log td')].map(
    ({ textContent }) => textContent,
  )

// The error-log reads among the routes the page called.
const errorLogReads = (harness: Harness): string[] =>
  calledPaths(harness).filter((path) => path.includes('/logs/errors'))

// Boots with the error-log windows answered, and lists the default range.
const showErrors = async (
  routes: Readonly<Record<string, unknown>>,
): Promise<Harness> => {
  const harness = await bootPage({ routes: { ...defaultRoutes(), ...routes } })
  getButton('see').click()
  await settleDetached()
  return harness
}

// Asks for the month before the listed range.
const showOlderErrors = async (): Promise<void> => {
  getButton('see_older').click()
  await settleDetached()
}

// Counts reaching every plural category the 13 languages use.
const pluralProbeCounts = [1, 2, 3, 5, 11, 21, 22, 100, 1_000_000]

describe('settings page', () => {
  beforeEach(() => {
    sessionStorage.clear()
    loadPage()
    document.documentElement.lang = 'en'
  })

  describe('boot', () => {
    it('should boot, build the sections and call ready once', async () => {
      const harness = await bootPage()

      expect(harness.ready).toHaveBeenCalledTimes(1)
      expect(document.documentElement.lang).toBe('fr')
      expect(getDiv('content').hidden).toBe(false)
      // Credential fields generated from the login group.
      expect(getInput('username').placeholder).toBe('user@example.com')
      expect(getInput('password').type).toBe('password')
      // Common section: one select per dropdown/checkbox option, the
      // duplicate id and the number type skipped.
      expect(document.querySelectorAll('#settings_common select')).toHaveLength(
        2,
      )
      // Driver section: checkboxes from the melcloud driver only (the
      // ATW driver has no checkbox settings, home drivers no entry).
      expect(driverCheckbox('always_on').checked).toBe(true)
      expect(driverCheckbox('power_sync').checked).toBe(false)
      // The ATA extension link section shows for the classic ATA driver.
      expect(getDiv('auto_adjust_section').hidden).toBe(false)
      // Classic-only: the auth panel stays open on the signed-out Home.
      expect(getDetails('authentication').open).toBe(true)
    })

    it('should translate aria labels at start', async () => {
      await bootPage({ translations: { 'widgets.zones': 'Zones!' } })

      expect(getSelect('zones').ariaLabel).toBe('Zones!')
    })

    it('should populate the zone select from the classic tree', async () => {
      await bootPage()

      expect(zoneOptions()).toStrictEqual([
        { label: ' Home', value: 'buildings_1' },
        { label: '··· Living room', value: 'devices_11' },
        { label: '··· Upstairs', value: 'floors_21' },
        { label: '······ Corner', value: 'areas_31' },
      ])
    })

    it('should fill the zone panels from the fetched settings', async () => {
      await bootPage()

      expect(getSelect('enabled_frost_protection').value).toBe('true')
      expect(getInput('min').value).toBe('8')
      expect(getInput('max').value).toBe('12')
      expect(getSelect('enabled_holiday_mode').value).toBe('true')
      expect(getInput('start_date').value).toBe('2026-08-10T10:00')
      expect(getInput('end_date').value).toBe('2026-08-20T10:00')
    })

    it('should hide the content when no account is signed in', async () => {
      const harness = await bootPage({
        routes: { ...defaultRoutes(), 'GET /sessions/classic': false },
      })

      expect(getDiv('content').hidden).toBe(true)
      expect(getDetails('authentication').open).toBe(true)
      expect(harness.ready).toHaveBeenCalledTimes(1)
    })

    it('should keep a classic session with no paired device valid', async () => {
      await bootPage({
        routes: { ...defaultRoutes(), 'GET /classic/buildings': [] },
      })

      // NoClassicDeviceError is not an auth failure: content stays shown.
      expect(getDiv('content').hidden).toBe(false)
    })

    it('should drop the classic session when the building fetch fails', async () => {
      await bootPage({
        failures: { 'GET /classic/buildings': new Error('offline') },
      })

      expect(getDiv('content').hidden).toBe(true)
    })

    it('should load home targets when home has devices', async () => {
      await bootPage({
        routes: {
          ...defaultRoutes(),
          'GET /home/targets': homeTargetsFixture(),
          'GET /sessions/classic': false,
          'GET /sessions/home': true,
          'GET /settings/devices': { 'home-melcloud': { always_on: true } },
        },
      })

      expect(getDiv('content').hidden).toBe(false)

      const values = [...getSelect('zones').options].map(({ value }) => value)

      expect(values).toStrictEqual([
        'homeBuildings_building_1',
        'homeDevices_ata_device',
        'homeDevices_atw_device',
      ])
      // The extension link also covers the Home ATA driver.
      expect(getDiv('auto_adjust_section').hidden).toBe(false)
    })

    // Classic answers first and its first building is selected; the Home
    // list then sorts its buildings into place, one on either side of the
    // Classic one, without moving the selection, so without a second
    // read of its panels.
    it('should list the two accounts building by building', async () => {
      const harness = await bootPage({
        routes: bothAccountsRoutes([
          ...homeBuildingTargets('Atelier', 'building_2'),
          ...homeBuildingTargets('Villa', 'building_3'),
        ]),
      })
      const values = [...getSelect('zones').options].map(({ value }) => value)

      expect(
        calledPaths(harness).filter((called) => called.includes('/targets/')),
      ).toStrictEqual([
        'GET /targets/buildings_1/settings/frost-protection',
        'GET /targets/buildings_1/settings/holiday-mode',
      ])

      expect(values).toStrictEqual([
        'homeBuildings_building_2',
        'homeDevices_building_2_unit',
        'buildings_1',
        'devices_11',
        'floors_21',
        'areas_31',
        'homeBuildings_building_3',
        'homeDevices_building_3_unit',
      ])
      expect(getSelect('zones').value).toBe('buildings_1')
    })

    // A house both accounts list under one name is ONE entry, no
    // account named, over the units of both, each still selectable on
    // its own. Classic answers first and its building is selected: when
    // the Home list makes it a house, the selection follows it there,
    // past the building that now heads the list, and the panels read
    // the house.
    it('should list a house both accounts share once and follow it', async () => {
      const harness = await bootPage({
        routes: houseRoutes([
          ...homeBuildingTargets('Atelier', 'building_3'),
          ...homeBuildingTargets('Domicile', 'building_2'),
          ...homeBuildingTargets('Villa', 'building_4'),
        ]),
      })

      expect(zoneOptions()).toStrictEqual([
        { label: ' Atelier', value: 'homeBuildings_building_3' },
        { label: '··· Salon', value: 'homeDevices_building_3_unit' },
        { label: ' Domicile', value: HOUSE },
        { label: '··· Living room', value: 'devices_11' },
        { label: '··· Salon', value: 'homeDevices_building_2_unit' },
        { label: ' Villa', value: 'homeBuildings_building_4' },
        { label: '··· Salon', value: 'homeDevices_building_4_unit' },
      ])
      expect(getSelect('zones').value).toBe(HOUSE)
      expect(calledPaths(harness)).toStrictEqual(
        expect.arrayContaining([
          `GET /targets/${HOUSE}/settings/frost-protection`,
          `GET /targets/${HOUSE}/settings/holiday-mode`,
        ]),
      )
    })

    // The Classic fill starts a chain of reads on its building, the Home
    // fill moves the selection to the house and starts another: the
    // first ends where the picker left its zone, so each panel of the
    // house is read once.
    it('should read a house once per panel at page open', async () => {
      const harness = await bootPage({ routes: houseRoutes() })

      expect(
        calledPaths(harness).filter((path) =>
          path.includes(`/targets/${HOUSE}/`),
        ),
      ).toStrictEqual([
        `GET /targets/${HOUSE}/settings/frost-protection`,
        `GET /targets/${HOUSE}/settings/holiday-mode`,
        `GET /targets/${HOUSE}/settings/overheat-protection`,
      ])
    })

    // The zones are what an account lists, whatever Homey holds of it,
    // on either account: a house is one entry here as soon as both list
    // it, as it is in the holiday cards.
    it('should list a signed-in Home account with no device added', async () => {
      await bootPage({
        routes: {
          ...defaultRoutes(),
          'GET /classic/buildings': classicDomicile(),
          'GET /home/targets': homeBuildingTargets('Domicile', 'building_2'),
          'GET /sessions/home': true,
        },
      })

      expect(zoneOptions().map(({ value }) => value)).toStrictEqual([
        HOUSE,
        'devices_11',
        'homeDevices_building_2_unit',
      ])
    })

    // A name either account holds twice is no single house: its
    // buildings stay, each tagged with its account. Only the labels
    // move: the option values stay the targetIds the routes resolve.
    it('should tag a name either account holds twice', async () => {
      await bootPage({
        routes: houseRoutes([
          ...homeBuildingTargets('Domicile', 'building_2'),
          ...homeBuildingTargets('Domicile', 'building_3'),
        ]),
      })

      expect(zoneOptions()).toStrictEqual([
        { label: ' Domicile [Classic]', value: 'buildings_1' },
        { label: '··· Living room', value: 'devices_11' },
        { label: ' Domicile [Home]', value: 'homeBuildings_building_2' },
        { label: '··· Salon', value: 'homeDevices_building_2_unit' },
        { label: ' Domicile [Home]', value: 'homeBuildings_building_3' },
        { label: '··· Salon', value: 'homeDevices_building_3_unit' },
      ])
    })

    // The page names no driver: the `home-` prefix alone tells the two
    // APIs apart, so a Home driver it has never heard of still counts.
    it('should count an unnamed home-* driver as home devices', async () => {
      await bootPage({
        routes: {
          ...defaultRoutes(),
          'GET /home/targets': homeTargetsFixture(),
          'GET /sessions/classic': false,
          'GET /sessions/home': true,
          'GET /settings/devices': { 'home-melcloud_erv': { always_on: true } },
        },
      })

      const values = [...getSelect('zones').options].map(({ value }) => value)

      expect(values).toContain('homeDevices_ata_device')
    })

    it('should alert when a signed-in home account has no device', async () => {
      const harness = await bootPage({
        routes: {
          ...defaultRoutes(),
          'GET /sessions/classic': false,
          'GET /sessions/home': true,
          'GET /settings/devices': {},
        },
      })

      // The alert path is the post-login one: booting stays silent.
      expect(harness.alert).not.toHaveBeenCalled()
      expect(getDiv('content').hidden).toBe(false)
      expect(harness.ready).toHaveBeenCalledTimes(1)
    })

    it('should fall back to empty stored settings on a get error', async () => {
      const harness = await bootPage({ storedError: new Error('storage down') })

      expect(harness.alert).toHaveBeenCalledWith('storage down')
      expect(getInput('username').value).toBe('')
    })

    it('should keep the page language when the fetch fails', async () => {
      await bootPage({ failures: { 'GET /language': new Error('nope') } })

      expect(document.documentElement.lang).toBe('en')
    })

    it('should alert after ready when the boot load fails', async () => {
      const harness = await bootPage({
        failures: { 'GET /sessions/classic': new Error('boot down') },
      })

      expect(harness.ready).toHaveBeenCalledTimes(1)
      expect(harness.alert).toHaveBeenCalledWith('boot down')
    })

    it('should skip the boot when the page is stale', async () => {
      stampStale()
      const harness = await bootPage({
        routes: {
          ...defaultRoutes(),
          'GET /webview-hashes': { settings: 'bbbbbbbb' },
        },
      })

      // The document is about to be replaced: no section is built.
      expect(document.querySelector('#username')).toBeNull()
      expect(harness.ready).not.toHaveBeenCalled()
    })

    // The page that needs replacing is an earlier version's, which lacks
    // what this bundle reads from it: the freshness check comes before
    // anything is built on the document. Built first, the bundle dies
    // on the missing element and the overlay stays up at every open.
    it('should refetch a stale page of an earlier version, whatever it lacks', async () => {
      getSpan('overheat_protection_house_scope').remove()
      stampStale()
      const harness = await bootPage({
        routes: {
          ...defaultRoutes(),
          'GET /webview-hashes': { settings: 'bbbbbbbb' },
        },
      })

      expect(calledPaths(harness)).toContain('GET /webview-hashes')
      expect(harness.ready).not.toHaveBeenCalled()
    })

    it('should open the extension store page from the link button', async () => {
      const harness = await bootPage()
      getButton('auto_adjust').click()
      await settleDetached()

      expect(harness.openURL).toHaveBeenCalledWith(
        'https://homey.app/a/com.mecloud.extension',
      )
    })
  })

  describe('device settings', () => {
    it('should apply a common change to every driver', async () => {
      const harness = await bootPage()
      commit(commonSelect('fan_mode'), 'fast')
      const apply = getButton('apply_settings_common')

      expect(apply.disabled).toBe(false)

      apply.click()
      await settleDetached()

      expect(lastCallBody(harness, 'PUT /settings/devices')).toStrictEqual({
        fan_mode: 'fast',
      })
      expect(harness.alert).toHaveBeenCalledWith('settings.success')
      // The cache took the write: re-selecting the same value nets no
      // change, and Apply dropped back to disabled.
      expect(apply.disabled).toBe(true)
    })

    it('should convert boolean selects on write', async () => {
      const harness = await bootPage()
      commit(commonSelect('always_on'), 'false')
      getButton('apply_settings_common').click()
      await settleDetached()

      expect(lastCallBody(harness, 'PUT /settings/devices')).toStrictEqual({
        always_on: false,
      })
    })

    it('should alert nothing-to-update when a dirty edit nets none', async () => {
      const harness = await bootPage()
      // Blank means "no instruction": dirty against the snapshot, empty
      // in the body.
      commit(commonSelect('fan_mode'), '')
      const apply = getButton('apply_settings_common')

      expect(apply.disabled).toBe(false)

      apply.click()
      await settleDetached()

      expect(calledPaths(harness)).not.toContain('PUT /settings/devices')
      expect(harness.alert).toHaveBeenCalledWith('settings.devices.nothing')
      // The sync restored the cached value and re-baselined the gate.
      expect(commonSelect('fan_mode').value).toBe('slow')
      expect(apply.disabled).toBe(true)
    })

    it('should alert nothing-to-update on a driver edit netting none', async () => {
      const harness = await bootPage()
      // Re-marking a resolved checkbox mixed arms the gate (the snapshot
      // carries the flag) while the read yields "no instruction".
      const checkbox = driverCheckbox('always_on')
      checkbox.indeterminate = true
      checkbox.dispatchEvent(new Event('change', { bubbles: true }))
      const apply = getButton('apply_settings_melcloud')

      expect(apply.disabled).toBe(false)

      apply.click()
      await settleDetached()

      expect(calledPaths(harness)).not.toContain(
        'PUT /settings/devices?driverId=melcloud',
      )
      expect(harness.alert).toHaveBeenCalledWith('settings.devices.nothing')
      expect(apply.disabled).toBe(true)
    })

    it('should treat a null driver entry as no baseline', async () => {
      const harness = await bootPage({
        routes: {
          ...defaultRoutes(),
          'GET /settings/devices': { melcloud: null },
        },
      })

      // No values to fold: the common selects render blank and the driver
      // checkboxes mixed.
      expect(commonSelect('always_on').value).toBe('')

      const checkbox = driverCheckbox('power_sync')

      expect(checkbox.indeterminate).toBe(true)

      checkbox.checked = true
      checkbox.dispatchEvent(new Event('change', { bubbles: true }))
      getButton('apply_settings_melcloud').click()
      await settleDetached()

      expect(
        lastCallBody(harness, 'PUT /settings/devices?driverId=melcloud'),
      ).toStrictEqual({ power_sync: true })
    })

    it('should skip a foreign select on refresh and apply', async () => {
      // A select the page did not generate (no setting id) lands in the
      // section's registered controls but never in a body or a sync.
      const rogue = document.createElement('select')
      getDiv('settings_common').append(rogue)
      const harness = await bootPage()
      getButton('refresh_settings_common').click()
      commit(commonSelect('fan_mode'), 'fast')
      getButton('apply_settings_common').click()
      await settleDetached()

      expect(lastCallBody(harness, 'PUT /settings/devices')).toStrictEqual({
        fan_mode: 'fast',
      })
    })

    it('should refresh the common section from the cache', async () => {
      await bootPage()
      const select = commonSelect('fan_mode')
      commit(select, 'fast')
      const apply = getButton('apply_settings_common')

      expect(apply.disabled).toBe(false)

      getButton('refresh_settings_common').click()

      expect(select.value).toBe('slow')
      expect(apply.disabled).toBe(true)
    })

    it('should build no common control without an options group', async () => {
      await bootPage({
        routes: {
          ...defaultRoutes(),
          'GET /settings/drivers': { login: loginSettings() },
        },
      })

      expect(document.querySelector('#settings_common select')).toBeNull()
    })

    it('should show a blank select when drivers disagree', async () => {
      await bootPage({
        routes: {
          ...defaultRoutes(),
          'GET /settings/devices': {
            melcloud: { always_on: true },
            melcloud_atw: { always_on: false },
          },
        },
      })

      expect(commonSelect('always_on').value).toBe('')
    })

    it('should apply a driver checkbox change to that driver only', async () => {
      const harness = await bootPage()
      const checkbox = driverCheckbox('power_sync')
      checkbox.checked = true
      checkbox.dispatchEvent(new Event('change', { bubbles: true }))
      const apply = getButton('apply_settings_melcloud')

      expect(apply.disabled).toBe(false)

      apply.click()
      await settleDetached()

      expect(
        lastCallBody(harness, 'PUT /settings/devices?driverId=melcloud'),
      ).toStrictEqual({ power_sync: true })
      expect(harness.alert).toHaveBeenCalledWith('settings.success')
    })

    it('should render a mixed driver setting indeterminate', async () => {
      await bootPage({
        routes: {
          ...defaultRoutes(),
          'GET /settings/devices': { melcloud: { always_on: true } },
        },
      })
      const checkbox = driverCheckbox('power_sync')

      expect(checkbox.indeterminate).toBe(true)

      // The first change resolves the mixed state.
      checkbox.checked = true
      checkbox.dispatchEvent(new Event('change', { bubbles: true }))

      expect(checkbox.indeterminate).toBe(false)
    })

    it('should refresh a driver section from the cache', async () => {
      await bootPage()
      const checkbox = driverCheckbox('always_on')
      checkbox.checked = false
      checkbox.dispatchEvent(new Event('change', { bubbles: true }))
      getButton('refresh_settings_melcloud').click()

      expect(checkbox.checked).toBe(true)
      expect(getButton('apply_settings_melcloud').disabled).toBe(true)
    })

    it('should alert and keep the form when the write fails', async () => {
      const harness = await bootPage({
        failures: { 'PUT /settings/devices': new Error('write down') },
      })
      commit(commonSelect('fan_mode'), 'fast')
      getButton('apply_settings_common').click()
      await settleDetached()

      expect(harness.alert).toHaveBeenCalledWith('write down')
      expect(getButton('apply_settings_common').disabled).toBe(false)
    })

    it('should alert when the device settings fetch fails', async () => {
      const harness = await bootPage({
        failures: { 'GET /settings/devices': new Error('devices down') },
      })

      expect(harness.alert).toHaveBeenCalledWith('devices down')
    })

    it('should alert and build nothing when the driver fetch fails', async () => {
      const harness = await bootPage({
        failures: { 'GET /settings/drivers': new Error('drivers down') },
      })

      expect(harness.alert).toHaveBeenCalledWith('drivers down')
      expect(document.querySelectorAll('#settings_common select')).toHaveLength(
        0,
      )
    })
  })

  describe('credentials', () => {
    it('should sign in and reveal the account content', async () => {
      const harness = await bootPage({
        routes: { ...defaultRoutes(), 'GET /sessions/classic': false },
      })

      expect(getDiv('content').hidden).toBe(true)

      commit(getInput('username'), 'user@example.com')
      commit(getInput('password'), 'secret')
      const authenticate = getButton('authenticate')

      expect(authenticate.disabled).toBe(false)

      harness.api.mockClear()
      swapRoutes(harness, defaultRoutes())
      authenticate.click()
      await settleDetached()
      await settleDetached()

      expect(lastCallBody(harness, 'POST /sessions/classic')).toStrictEqual({
        password: 'secret',
        username: 'user@example.com',
      })
      expect(getDiv('content').hidden).toBe(false)
    })

    it('should trim the username before submitting', async () => {
      const harness = await bootPage()
      commit(getSelect('api'), 'classic')
      commit(getInput('username'), 'user@example.com ')
      commit(getInput('password'), 'secret')
      getButton('authenticate').click()
      await settleDetached()

      expect(lastCallBody(harness, 'POST /sessions/classic')).toStrictEqual({
        password: 'secret',
        username: 'user@example.com',
      })
    })

    it('should alert instead of submitting an emptied form', async () => {
      const harness = await bootPage()
      commit(getInput('username'), '')
      commit(getInput('password'), '')
      // Keyboard activation of a stale reference: dispatch on the
      // disabled button directly.
      getButton('authenticate').dispatchEvent(new Event('click'))
      await settleDetached()

      expect(calledPaths(harness)).not.toContain('POST /sessions/classic')
      expect(harness.alert).toHaveBeenCalledWith(
        'settings.authenticate.failure',
      )
    })

    it('should alert the classified reason when the login fails', async () => {
      const harness = await bootPage({
        failures: { 'POST /sessions/classic': new Error('Wrong credentials') },
      })
      commit(getSelect('api'), 'classic')
      commit(getInput('username'), 'user@example.com')
      commit(getInput('password'), 'wrong')
      getButton('authenticate').click()
      await settleDetached()

      expect(harness.alert).toHaveBeenCalledWith('Wrong credentials')
    })

    it('should alert unverified when the session probe denies', async () => {
      const routes: Record<string, unknown> = {
        ...defaultRoutes(),
        'GET /sessions/classic': false,
      }
      const harness = await bootPage({ routes })
      commit(getInput('username'), 'user@example.com')
      commit(getInput('password'), 'secret')
      getButton('authenticate').click()
      await settleDetached()

      expect(harness.alert).toHaveBeenCalledWith(
        'settings.authenticate.unverified',
      )
    })

    it('should treat a failed session probe as signed out', async () => {
      const harness = await bootPage()
      // The probe only fails after boot: the login path reads it fresh.
      swapRoutes(harness, defaultRoutes(), {
        'GET /sessions/home': new Error('probe down'),
      })
      commit(getSelect('api'), 'home')
      commit(getInput('username'), 'user@example.com')
      commit(getInput('password'), 'secret')
      getButton('authenticate').click()
      await settleDetached()

      expect(harness.alert).toHaveBeenCalledWith(
        'settings.authenticate.unverified',
      )
    })

    it('should load the home targets after a home sign-in', async () => {
      const harness = await bootPage({
        routes: {
          ...defaultRoutes(),
          'GET /settings/devices': {
            ...deviceSettingsFixture(),
            'home-melcloud': { always_on: true },
          },
        },
      })
      // The picker already sits on home (the account needing attention).
      commit(getInput('username'), 'home@example.com')
      commit(getInput('password'), 'secret')
      swapRoutes(harness, {
        ...defaultRoutes(),
        'GET /home/targets': homeTargetsFixture(),
        'GET /sessions/home': true,
      })
      getButton('authenticate').click()
      await settleDetached()
      await settleDetached()
      const values = [...getSelect('zones').options].map(({ value }) => value)

      expect(values).toContain('homeDevices_ata_device')
    })

    // A Home sign-in whose account lists units none of which is added
    // alerts where pairing starts and still fills the zone panel from
    // what the account lists, as a Classic one does.
    it('should alert after a home sign-in with no home device', async () => {
      const harness = await bootPage()
      commit(getSelect('api'), 'home')
      commit(getInput('username'), 'home@example.com')
      commit(getInput('password'), 'secret')
      swapRoutes(harness, {
        ...defaultRoutes(),
        'GET /home/targets': homeTargetsFixture(),
        'GET /sessions/home': true,
      })
      getButton('authenticate').click()
      await settleDetached()

      expect(harness.alert).toHaveBeenCalledWith('settings.devices.none.home')
      expect(zoneOptions().map(({ value }) => value)).toContain(
        'homeBuildings_building_1',
      )
    })

    // A Classic sign-in whose account lists units none of which is added
    // alerts where pairing starts, in Classic's own words, and still
    // fills the zone panel from the buildings.
    it('should alert after a classic sign-in with no classic device', async () => {
      const harness = await bootPage({
        routes: {
          ...defaultRoutes(),
          'GET /sessions/classic': false,
          'GET /settings/devices': {},
        },
      })
      commit(getSelect('api'), 'classic')
      commit(getInput('username'), 'user@example.com')
      commit(getInput('password'), 'secret')
      swapRoutes(harness, defaultRoutes())
      getButton('authenticate').click()
      await settleDetached()
      await settleDetached()

      expect(harness.alert).toHaveBeenCalledWith(
        'settings.devices.none.classic',
      )
      expect(harness.alert).not.toHaveBeenCalledWith(
        'settings.devices.none.home',
      )
      // The zone panel is filled from the account's buildings regardless.
      expect(getSelect('zones').value).toBe('buildings_1')
      expect(getDiv('unpaired_accounts').hidden).toBe(false)
      expect(getDiv('unpaired_accounts').textContent).toBe(
        'settings.devices.none.classic',
      )
    })

    it('should alert verbatim when the target load fails', async () => {
      const harness = await bootPage({
        routes: {
          ...defaultRoutes(),
          'GET /settings/devices': { 'home-melcloud': { always_on: true } },
        },
      })
      commit(getInput('username'), 'home@example.com')
      commit(getInput('password'), 'secret')
      swapRoutes(
        harness,
        { ...defaultRoutes(), 'GET /sessions/home': true },
        { 'GET /home/targets': new Error('targets down') },
      )
      getButton('authenticate').click()
      await settleDetached()

      expect(harness.alert).toHaveBeenCalledWith('targets down')
    })

    // The route answers a stale device list on a sign-in the server
    // accepted but whose registry refresh failed. That is a warning
    // over a live session, never a credential failure: the page must
    // keep the account, open its content and say what actually broke.
    it('should reveal the account content when the device list came back stale', async () => {
      const harness = await bootPage({
        routes: { ...defaultRoutes(), 'GET /sessions/classic': false },
      })
      commit(getInput('username'), 'user@example.com')
      commit(getInput('password'), 'secret')
      swapRoutes(harness, {
        ...defaultRoutes(),
        'POST /sessions/classic': { isDeviceListStale: true },
      })
      getButton('authenticate').click()
      await settleDetached()
      await settleDetached()

      expect(getDiv('content').hidden).toBe(false)
      expect(harness.alert).toHaveBeenCalledWith(
        'settings.authenticate.staleDevices',
      )
      expect(harness.alert).not.toHaveBeenCalledWith(
        'settings.authenticate.rejected.classic',
      )
    })

    // A refresh that failed is WHY the list came back empty, so it is
    // the message the user gets — "add a device" would send them after
    // a device they already own.
    it('should let the stale warning outrank the device check complaint', async () => {
      const harness = await bootPage()
      commit(getSelect('api'), 'home')
      commit(getInput('username'), 'home@example.com')
      commit(getInput('password'), 'secret')
      swapRoutes(harness, {
        ...defaultRoutes(),
        'GET /sessions/home': true,
        'POST /sessions/home': { isDeviceListStale: true },
      })
      getButton('authenticate').click()
      await settleDetached()

      expect(harness.alert).toHaveBeenCalledWith(
        'settings.authenticate.staleDevices',
      )
      expect(harness.alert).not.toHaveBeenCalledWith(
        'settings.devices.none.home',
      )
    })

    // An account in use whose session lists no unit at all is a chore:
    // the panel opens on it and the hint says where the units may be.
    it('should open on an emptied account in use and say where its units went', async () => {
      await bootPage({
        routes: { ...defaultRoutes(), 'GET /sessions/classic/empty': true },
        storedSettings: {
          password: 'classic-secret',
          username: 'classic@example.com',
        },
      })

      expect(getSelect('api').value).toBe('classic')
      expect(getDetails('authentication').open).toBe(true)
      expect(getDiv('empty_account').hidden).toBe(false)
      expect(getDiv('empty_account').textContent).toBe(
        'settings.authenticate.emptyAccount.classic',
      )
    })

    // The hint belongs to its own account: a user looking at the other
    // one never reads about it, and an emptied account nothing is paired
    // to keeps the panel folded.
    it('should show the hint for the selected account only', async () => {
      await bootPage({
        routes: {
          ...defaultRoutes(),
          'GET /classic/buildings': [],
          'GET /sessions/classic/empty': true,
          'GET /settings/devices': {},
        },
        storedSettings: {
          password: 'classic-secret',
          username: 'classic@example.com',
        },
      })

      expect(getDetails('authentication').open).toBe(false)
      expect(getDiv('empty_account').hidden).toBe(false)
      // An emptied account has nothing to add: no no-device hint either.
      expect(getDiv('unpaired_accounts').hidden).toBe(true)

      commit(getSelect('api'), 'home')

      expect(getDiv('empty_account').hidden).toBe(true)
    })

    it('should boot without the hint when the empty-account probe fails', async () => {
      const harness = await bootPage({
        failures: { 'GET /sessions/classic/empty': new Error('probe down') },
        storedSettings: {
          password: 'classic-secret',
          username: 'classic@example.com',
        },
      })

      expect(getDiv('empty_account').hidden).toBe(true)
      expect(getDetails('authentication').open).toBe(false)
      expect(harness.alert).not.toHaveBeenCalled()
    })

    // Signing in to an account that lists no unit explains why there is
    // nothing to set up, where the device check would ask for a device
    // pairing cannot offer.
    it('should say where the units may be after signing in to an emptied account', async () => {
      const harness = await bootPage()
      commit(getSelect('api'), 'home')
      commit(getInput('username'), 'home@example.com')
      commit(getInput('password'), 'secret')
      swapRoutes(harness, {
        ...defaultRoutes(),
        'GET /sessions/home': true,
        'POST /sessions/home': {
          isAccountEmpty: true,
          isDeviceListStale: false,
        },
      })
      getButton('authenticate').click()
      await settleDetached()

      expect(harness.alert).toHaveBeenCalledWith(
        'settings.authenticate.emptyAccount.home',
      )
      expect(harness.alert).not.toHaveBeenCalledWith(
        'settings.devices.none.home',
      )
      expect(getDiv('empty_account').hidden).toBe(false)
      // Nothing to add from an account that lists nothing.
      expect(getDiv('unpaired_accounts').hidden).toBe(true)
    })

    it('should drop the hint once the emptied account is reset', async () => {
      await bootPage({
        routes: { ...defaultRoutes(), 'GET /sessions/classic/empty': true },
        storedSettings: {
          password: 'classic-secret',
          username: 'classic@example.com',
        },
      })
      getButton('reset_credentials').click()
      await settleDetached()

      expect(getDiv('empty_account').hidden).toBe(true)
    })

    it('should swap the fields when switching accounts', async () => {
      await bootPage({
        storedSettings: {
          homePassword: 'home-secret',
          homeUsername: 'home@example.com',
          password: 'classic-secret',
          username: 'classic@example.com',
        },
      })
      // Home holds no device here, so it never grabs the form: select it
      // and switch back, checking each account keeps its own pair.
      const api = getSelect('api')
      commit(api, 'home')

      expect(getInput('username').value).toBe('home@example.com')

      commit(api, 'classic')

      expect(getInput('username').value).toBe('classic@example.com')
      expect(getInput('password').value).toBe('classic-secret')
    })

    it('should collapse the auth panel when both accounts settle', async () => {
      await bootPage({
        routes: { ...defaultRoutes(), 'GET /sessions/home': true },
        storedSettings: {
          homePassword: 'home-secret',
          homeUsername: 'home@example.com',
          password: 'classic-secret',
          username: 'classic@example.com',
        },
      })

      expect(getDetails('authentication').open).toBe(false)
    })

    it('should open the picker on an incomplete stored account', async () => {
      await bootPage({
        routes: {
          ...defaultRoutes(),
          'GET /home/targets': homeTargetsFixture(),
          'GET /sessions/home': true,
          'GET /settings/devices': {
            ...deviceSettingsFixture(),
            'home-melcloud': { always_on: true },
          },
        },
        storedSettings: {
          homeUsername: 'home@example.com',
          password: 'classic-secret',
          username: 'classic@example.com',
        },
      })

      // Both signed in and both in use, but home lost its password:
      // attention there.
      expect(getSelect('api').value).toBe('home')
      expect(getDetails('authentication').open).toBe(true)
    })

    it('should leave an unused account alone', async () => {
      // Classic signed in and in use, home signed out with nothing
      // paired to it: the panel has no chore to show, and the form must
      // not open on an account the user never adopted.
      await bootPage({
        routes: { ...defaultRoutes(), 'GET /sessions/home': false },
        storedSettings: {
          password: 'classic-secret',
          username: 'classic@example.com',
        },
      })

      expect(getSelect('api').value).toBe('classic')
      expect(getDetails('authentication').open).toBe(false)
    })

    it('should open on Home for a fresh install', async () => {
      // Nothing signed in, nothing saved, nothing paired: the picker's
      // own default — Home, the platform a new account is on.
      await bootPage({
        routes: {
          ...defaultRoutes(),
          'GET /sessions/classic': false,
          'GET /settings/devices': {},
        },
        storedSettings: {},
      })

      expect(getSelect('api').value).toBe('home')
    })

    it('should open on a signed-in account that has no device yet', async () => {
      // Classic signed in with saved credentials but nothing paired:
      // the account in use wins over the fresh-install default.
      await bootPage({
        routes: { ...defaultRoutes(), 'GET /settings/devices': {} },
        storedSettings: {
          password: 'classic-secret',
          username: 'classic@example.com',
        },
      })

      expect(getSelect('api').value).toBe('classic')
    })

    it('should open on a signed-out account that has devices', async () => {
      await bootPage({
        routes: {
          ...defaultRoutes(),
          'GET /sessions/home': false,
          'GET /settings/devices': {
            ...deviceSettingsFixture(),
            'home-melcloud': { always_on: true },
          },
        },
        storedSettings: {
          homePassword: 'home-secret',
          homeUsername: 'home@example.com',
          password: 'classic-secret',
          username: 'classic@example.com',
        },
      })

      expect(getSelect('api').value).toBe('home')
      expect(getDetails('authentication').open).toBe(true)
    })

    it('should reset the selected account after confirmation', async () => {
      const harness = await bootPage({
        storedSettings: { password: 'secret', username: 'user@example.com' },
      })
      commit(getSelect('api'), 'classic')

      expect(getInput('username').value).toBe('user@example.com')

      getButton('reset_credentials').click()
      await settleDetached()

      expect(calledPaths(harness)).toContain('DELETE /sessions/classic')
      expect(getInput('username').value).toBe('')
      expect(getInput('password').value).toBe('')
      // Logged out: the content follows the remaining account (none).
      expect(getDiv('content').hidden).toBe(true)
      expect(getDetails('authentication').open).toBe(true)
    })

    // Each account's list is replaced on its next fill, never added to: a
    // building the account no longer lists leaves the picker.
    it("should replace an account's zones on its next sign-in", async () => {
      const harness = await bootPage()
      swapRoutes(harness, {
        ...defaultRoutes(),
        'GET /classic/buildings': [
          {
            areas: [],
            devices: [{ id: 12, level: 1, model: 'devices', name: 'Office' }],
            floors: [],
            id: 2,
            level: 0,
            model: 'buildings',
            name: 'Bureau',
          },
        ],
      })
      commit(getSelect('api'), 'classic')
      commit(getInput('username'), 'user@example.com')
      commit(getInput('password'), 'secret')
      getButton('authenticate').click()
      await settleDetached()

      expect(
        [...getSelect('zones').options].map(({ value }) => value),
      ).toStrictEqual(['buildings_2', 'devices_12'])
      expect(calledPaths(harness)).toContain(
        'GET /targets/buildings_2/settings/frost-protection',
      )
    })

    it("should drop an emptied account's zones", async () => {
      const harness = await bootPage({
        routes: bothAccountsRoutes(homeBuildingTargets('Villa', 'building_3')),
      })
      swapRoutes(harness, {
        ...bothAccountsRoutes(homeBuildingTargets('Villa', 'building_3')),
        'GET /classic/buildings': [],
        'POST /sessions/classic': {
          isAccountEmpty: true,
          isDeviceListStale: false,
        },
      })
      commit(getSelect('api'), 'classic')
      commit(getInput('username'), 'user@example.com')
      commit(getInput('password'), 'secret')
      getButton('authenticate').click()
      await settleDetached()

      expect(
        [...getSelect('zones').options].map(({ value }) => value),
      ).toStrictEqual([
        'homeBuildings_building_3',
        'homeDevices_building_3_unit',
      ])
      expect(getSelect('zones').value).toBe('homeBuildings_building_3')
    })

    // A house is two accounts' doing: when one signs out, the other's
    // building is back on its own, and the selection goes to it, past
    // the building that heads the list, the panels reading it.
    it('should give a house back to the account that stays', async () => {
      const harness = await bootPage({
        routes: houseRoutes([
          ...homeBuildingTargets('Atelier', 'building_3'),
          ...homeBuildingTargets('Domicile', 'building_2'),
        ]),
        storedSettings: { password: 'secret', username: 'user@example.com' },
      })

      expect(getSelect('zones').value).toBe(HOUSE)

      commit(getSelect('api'), 'classic')
      getButton('reset_credentials').click()
      await settleDetached()

      expect(zoneOptions()).toStrictEqual([
        { label: ' Atelier', value: 'homeBuildings_building_3' },
        { label: '··· Salon', value: 'homeDevices_building_3_unit' },
        { label: ' Domicile', value: 'homeBuildings_building_2' },
        { label: '··· Salon', value: 'homeDevices_building_2_unit' },
      ])
      expect(getSelect('zones').value).toBe('homeBuildings_building_2')
      expect(calledPaths(harness)).toContain(
        'GET /targets/homeBuildings_building_2/settings/frost-protection',
      )
    })

    it("should drop a signed-out account's zones and follow the selection", async () => {
      const harness = await bootPage({
        routes: bothAccountsRoutes(homeBuildingTargets('Villa', 'building_3')),
        storedSettings: { password: 'secret', username: 'user@example.com' },
      })
      commit(getSelect('api'), 'classic')
      getButton('reset_credentials').click()
      await settleDetached()

      expect(
        [...getSelect('zones').options].map(({ value }) => value),
      ).toStrictEqual([
        'homeBuildings_building_3',
        'homeDevices_building_3_unit',
      ])
      expect(calledPaths(harness)).toContain(
        'GET /targets/homeBuildings_building_3/settings/frost-protection',
      )
      expect(getDiv('content').hidden).toBe(false)
    })

    it('should do nothing when the reset is declined', async () => {
      const harness = await bootPage({
        isConfirmed: false,
        storedSettings: { password: 'secret', username: 'user@example.com' },
      })
      commit(getSelect('api'), 'classic')
      getButton('reset_credentials').click()
      await settleDetached()

      expect(calledPaths(harness)).not.toContain('DELETE /sessions/classic')
      expect(getInput('username').value).toBe('user@example.com')
    })

    it('should alert when the reset fails', async () => {
      const harness = await bootPage({
        failures: { 'DELETE /sessions/classic': new Error('reset down') },
        storedSettings: { password: 'secret', username: 'user@example.com' },
      })
      commit(getSelect('api'), 'classic')
      getButton('reset_credentials').click()
      await settleDetached()

      expect(harness.alert).toHaveBeenCalledWith('reset down')
      expect(getInput('username').value).toBe('user@example.com')
    })

    it('should build no credential field without a login group', async () => {
      await bootPage({
        routes: {
          ...defaultRoutes(),
          'GET /settings/drivers': { options: commonSettings() },
        },
      })

      expect(document.querySelector('#username')).toBeNull()
      // The arming predicate reads empty strings from the null inputs.
      expect(getButton('authenticate').disabled).toBe(true)
    })
  })

  describe('error log', () => {
    // The clock is pinned through `Temporal.Now`, never `Date`: the page
    // reads today at boot, so the default range opens on 2 July 2026.
    beforeEach(() => {
      vi.spyOn(Temporal.Now, 'plainDateISO').mockReturnValue(
        Temporal.PlainDate.from('2026-07-31'),
      )
    })

    afterEach(() => {
      vi.restoreAllMocks()
    })

    // Listing stays on the click: the field states the default range
    // without reading anything.
    it('should open on the default range, reading nothing', async () => {
      const harness = await bootPage()

      expect(getInput('since').value).toBe('2026-07-02')
      expect(getInput('since').max).toBe('2026-07-31')
      expect(getSpan('error_summary').textContent).toBe('')
      expect(getDiv('error_log_older').hidden).toBe(true)
      expect(errorLogReads(harness)).toStrictEqual([])
    })

    it('should list the errors since the date in one summary line', async () => {
      await showErrors({ [newestErrorsKey]: errorLogFixture(1) })

      expect(getSpan('error_summary').textContent).toBe(
        'settings.errorLog.summary.one {"count":"1","from":"2 Jul 2026"}',
      )
      expect(errorCells()).toStrictEqual([
        '2026-07-01',
        'Living room',
        'Failure 0',
      ])
      expect(getInput('since').value).toBe('2026-07-02')
      expect(getDiv('error_log_older').hidden).toBe(false)
    })

    // The page language words the count and writes it: Egyptian Arabic
    // reads 2 in its dual and in its own digit (U+0662), where English
    // reads a plural and "2". No language Homey speaks writes a count
    // under a thousand unlike English, hence the regional tag.
    it('should word and write the count in the page language', async () => {
      await showErrors({
        'GET /language': 'ar-EG',
        [newestErrorsKey]: errorLogFixture(2),
      })

      expect(getSpan('error_summary').textContent).toBe(
        `settings.errorLog.summary.two {"count":"${ARABIC_INDIC_DIGIT_TWO}","from":"2 Jul 2026"}`,
      )
    })

    it('should say so when the range holds no error', async () => {
      await showErrors({ [newestErrorsKey]: errorLogFixture(0) })

      expect(getSpan('error_summary').textContent).toBe(
        'settings.errorLog.empty {"from":"2 Jul 2026"}',
      )
      expect(document.querySelector('#error_log table')).toBeNull()
      expect(getDiv('error_log_older').hidden).toBe(false)
    })

    // Show again replaces what the page holds: the list, its summary,
    // the field, and the month "previous month" then asks for.
    it('should replace the list when Show runs again', async () => {
      const harness = await showErrors({
        [newestErrorsKey]: errorLogFixture(3),
      })
      const monthBeforeKey =
        'GET /logs/errors?from=2026-06-20&period=29&to=2026-07-19'
      swapRoutes(harness, {
        ...defaultRoutes(),
        'GET /logs/errors?from=2026-07-20&period=29&to=': errorLogFixture(1, {
          fromDateHuman: '20 Jul 2026',
          nextFromDate: '2026-06-20',
          nextToDate: '2026-07-19',
        }),
        [monthBeforeKey]: errorLogFixture(0, olderErrorWindow),
      })
      commit(getInput('since'), '2026-07-20')
      getButton('see').click()
      await settleDetached()

      expect(document.querySelectorAll('#error_log tbody tr')).toHaveLength(1)
      expect(getSpan('error_summary').textContent).toBe(
        'settings.errorLog.summary.one {"count":"1","from":"20 Jul 2026"}',
      )
      expect(getInput('since').value).toBe('2026-07-20')

      await showOlderErrors()

      expect(errorLogReads(harness).at(-1)).toBe(monthBeforeKey)
    })

    // "Previous month" asks for the window before the listed range, lists
    // it under the same table, counts both and moves the field back.
    it('should append the month before under the list', async () => {
      await showErrors({
        [newestErrorsKey]: errorLogFixture(3),
        [olderErrorsKey]: errorLogFixture(10, olderErrorWindow),
      })
      await showOlderErrors()

      expect(document.querySelectorAll('#error_log table')).toHaveLength(1)
      expect(document.querySelectorAll('#error_log tbody tr')).toHaveLength(13)
      expect(getSpan('error_summary').textContent).toBe(
        'settings.errorLog.summary.other {"count":"13","from":"2 Jun 2026"}',
      )
      expect(getInput('since').value).toBe('2026-06-02')
    })

    // Each listed window names the one before it, so a second click
    // reads one month further back, never the same month twice.
    it('should walk one month further back at each click', async () => {
      const harness = await showErrors({
        [newestErrorsKey]: errorLogFixture(3),
        [olderErrorsKey]: errorLogFixture(10, olderErrorWindow),
        [oldestErrorsKey]: errorLogFixture(2, oldestErrorWindow),
      })
      await showOlderErrors()
      await showOlderErrors()

      expect(errorLogReads(harness)).toStrictEqual([
        newestErrorsKey,
        olderErrorsKey,
        oldestErrorsKey,
      ])
      expect(getSpan('error_summary').textContent).toBe(
        'settings.errorLog.summary.other {"count":"15","from":"3 May 2026"}',
      )
      expect(getInput('since').value).toBe('2026-05-03')
    })

    // The button stays hidden until a range is listed; a click it could
    // still receive asks nothing.
    it('should ask nothing for a previous month before any listing', async () => {
      const harness = await bootPage()
      await showOlderErrors()

      expect(errorLogReads(harness)).toStrictEqual([])
    })

    it('should hold a since date past today to today', async () => {
      const harness = await bootPage()
      commit(getInput('since'), '2026-08-15')

      expect(getInput('since').value).toBe('2026-07-31')
      expect(harness.alert).not.toHaveBeenCalled()
    })

    it('should keep a since date up to today', async () => {
      await bootPage()
      commit(getInput('since'), '2026-06-01')

      expect(getInput('since').value).toBe('2026-06-01')
    })

    it('should list the default range once the field was cleared', async () => {
      await bootPage({
        routes: { ...defaultRoutes(), [newestErrorsKey]: errorLogFixture(1) },
      })
      commit(getInput('since'), '')
      getButton('see').click()
      await settleDetached()

      expect(getInput('since').value).toBe('2026-07-02')
      expect(getSpan('error_summary').textContent).toBe(
        'settings.errorLog.summary.one {"count":"1","from":"2 Jul 2026"}',
      )
    })

    // One read at a time: the whole section is disabled and busy while
    // the read runs, and released after it.
    it('should freeze the section while a read runs', async () => {
      const harness = await bootPage()
      const section = getFieldset('error_log_section')
      const answer = apiImplementation(
        {},
        { ...defaultRoutes(), [newestErrorsKey]: errorLogFixture(1) },
      )
      const states: string[] = []
      harness.api.mockImplementation((...callArgs: ApiCallArgs) => {
        states.push(
          `${String(section.disabled)} ${String(section.getAttribute('aria-busy'))}`,
        )
        answer(...callArgs)
      })
      getButton('see').click()
      await settleDetached()

      expect(states).toStrictEqual(['true true'])
      expect(section.disabled).toBe(false)
      expect(section.getAttribute('aria-busy')).toBe('false')
    })

    // A failed read changes nothing on the page: the list it would have
    // replaced stays, with its summary.
    it('should alert a failed read and keep the list shown', async () => {
      const harness = await showErrors({
        [newestErrorsKey]: errorLogFixture(3),
      })
      swapRoutes(harness, defaultRoutes(), {
        [newestErrorsKey]: new Error('log down'),
      })
      getButton('see').click()
      await settleDetached()

      expect(harness.alert).toHaveBeenCalledWith('log down')
      expect(document.querySelectorAll('#error_log tbody tr')).toHaveLength(3)
      expect(getSpan('error_summary').textContent).toBe(
        'settings.errorLog.summary.other {"count":"3","from":"2 Jul 2026"}',
      )
      expect(getFieldset('error_log_section').disabled).toBe(false)
    })

    // Every language words the summary in each plural form its rules give
    // a count of listed errors: these counts reach Arabic's dual, few and
    // many, the Slavic few and many, and the Romance millions.
    it.each(Object.entries(locales))(
      'should word every %s plural form of the summary',
      (language, { settings }) => {
        const rules = new Intl.PluralRules(language)

        expect(Object.keys(settings.errorLog.summary)).toStrictEqual(
          expect.arrayContaining(
            pluralProbeCounts.map((count) => rules.select(count)),
          ),
        )
      },
    )
  })

  describe('zone panels', () => {
    it('should refetch the panels when the zone changes', async () => {
      const harness = await bootPage()
      harness.api.mockClear()
      commit(getSelect('zones'), 'devices_11')
      await settleDetached()

      expect(calledPaths(harness)).toStrictEqual([
        'GET /targets/devices_11/settings/frost-protection',
        'GET /targets/devices_11/settings/holiday-mode',
      ])
    })

    // The zone picker is NOT inside the panel fieldset the dirty gate
    // freezes, so it stays live across a panel request and the zone
    // moves under it. Anything the landing writes must belong to the
    // zone the request targeted: cached under the live one it would
    // hold another zone's values, and rebaselining there would make a
    // pristine form read as dirty.
    it('should drop a panel write the user has navigated away from', async () => {
      const harness = await bootPage()
      const pending: ApiCallback[] = []
      const passThrough = apiImplementation({}, defaultRoutes())
      harness.api.mockImplementation((...callArgs: ApiCallArgs) => {
        const [method] = callArgs
        const callback = callArgs.findLast(
          (argument): argument is ApiCallback => typeof argument === 'function',
        )
        if (method === 'PUT' && callback !== undefined) {
          pending.push(callback)
          return
        }
        passThrough(...callArgs)
      })
      commit(getInput('min'), '6')
      commit(getInput('max'), '10')
      getButton('apply_frost_protection').click()
      await settleDetached()
      commit(getSelect('zones'), 'devices_11')
      await settleDetached()

      expect(pending).toHaveLength(1)

      for (const landing of pending) {
        landing(null, undefined)
      }
      await settleDetached()

      expect(harness.alert).not.toHaveBeenCalledWith('settings.success')
    })

    it('should drop a panel read the user has navigated away from', async () => {
      const harness = await bootPage()
      const pending: ApiCallback[] = []
      const passThrough = apiImplementation(
        {},
        {
          ...defaultRoutes(),
          'GET /targets/devices_11/settings/frost-protection': {
            isEnabled: true,
            max: 30,
            min: 29,
          },
        },
      )
      harness.api.mockImplementation((...callArgs: ApiCallArgs) => {
        const [, path] = callArgs
        const callback = callArgs.findLast(
          (argument): argument is ApiCallback => typeof argument === 'function',
        )
        if (
          path === '/targets/devices_11/settings/frost-protection' &&
          callback !== undefined
        ) {
          pending.push(callback)
          return
        }
        passThrough(...callArgs)
      })
      commit(getSelect('zones'), 'devices_11')
      await settleDetached()
      commit(getSelect('zones'), 'buildings_1')
      await settleDetached()

      expect(pending).toHaveLength(1)

      for (const landing of pending) {
        landing(null, { isEnabled: true, max: 30, min: 29 })
      }
      await settleDetached()

      expect(getInput('min').value).toBe('8')
    })

    // A panel is a statement about the zone it shows: the three of them
    // leave the previous zone the moment the picker moves, before any
    // read lands, so an Apply pressed meanwhile has nothing of the old
    // zone to send.
    it('should send nothing made for one zone to the zone picked next', async () => {
      const harness = await bootPage()
      const pending: ApiCallback[] = []
      const passThrough = apiImplementation({}, defaultRoutes())
      harness.api.mockImplementation((...callArgs: ApiCallArgs) => {
        const [, path] = callArgs
        const callback = callArgs.findLast(
          (argument): argument is ApiCallback => typeof argument === 'function',
        )
        if (
          path === '/targets/devices_11/settings/frost-protection' &&
          callback !== undefined
        ) {
          pending.push(callback)
          return
        }
        passThrough(...callArgs)
      })
      commit(getInput('end_date'), '2026-08-25T10:00')
      commit(getSelect('zones'), 'devices_11')
      getButton('apply_holiday_mode').click()
      await settleDetached()

      expect(pending).toHaveLength(1)
      expect(
        calledPaths(harness).filter((path) => path.startsWith('PUT ')),
      ).toStrictEqual([])
      expect(getButton('apply_holiday_mode').disabled).toBe(true)
      expect(getInput('end_date').value).toBe('')
    })

    // A zone whose read fails shows the page's defaults, never the
    // settings of the zone shown before it.
    it('should show the defaults for a zone whose read fails', async () => {
      const harness = await bootPage()
      swapRoutes(harness, defaultRoutes(), {
        'GET /targets/devices_11/settings/frost-protection': new Error(
          'panel down',
        ),
        'GET /targets/devices_11/settings/holiday-mode': new Error(
          'panel down',
        ),
      })
      commit(getSelect('zones'), 'devices_11')
      await settleDetached()

      expect(getSelect('enabled_frost_protection').value).toBe('false')
      expect(getInput('min').value).toBe('')
      expect(getInput('max').value).toBe('')
      expect(getSelect('enabled_holiday_mode').value).toBe('false')
      expect(getInput('start_date').value).toBe('')
      expect(getInput('end_date').value).toBe('')
    })

    it('should fall back to defaults when the panel fetch fails', async () => {
      await bootPage({
        failures: {
          'GET /targets/buildings_1/settings/frost-protection': new Error(
            'panel down',
          ),
        },
      })

      expect(getSelect('enabled_frost_protection').value).toBe('false')
      expect(getInput('min').value).toBe('')
    })

    // Refresh is the way back to what is known of the zone: with
    // nothing known, that is the page's defaults, and an edit goes.
    it('should return an uncached panel to the defaults on refresh', async () => {
      await bootPage({
        failures: {
          'GET /targets/buildings_1/settings/frost-protection': new Error(
            'panel down',
          ),
          'GET /targets/buildings_1/settings/holiday-mode': new Error(
            'panel down',
          ),
        },
      })
      commit(getInput('min'), '5')
      getButton('refresh_frost_protection').click()

      expect(getInput('min').value).toBe('')
      expect(getButton('apply_frost_protection').disabled).toBe(true)

      commit(getInput('start_date'), '2026-09-01T08:00')
      getButton('refresh_holiday_mode').click()

      expect(getInput('start_date').value).toBe('')
      expect(getSelect('enabled_holiday_mode').value).toBe('false')
      expect(getButton('apply_holiday_mode').disabled).toBe(true)
    })

    it('should render a mixed panel blank', async () => {
      await bootPage({
        routes: {
          ...defaultRoutes(),
          'GET /targets/buildings_1/settings/frost-protection': {
            isEnabled: null,
            max: null,
            min: null,
          },
          'GET /targets/buildings_1/settings/holiday-mode': {
            endDate: null,
            isEnabled: null,
            startDate: null,
          },
        },
      })

      expect(getSelect('enabled_frost_protection').value).toBe('')
      expect(getInput('min').value).toBe('')
      expect(getSelect('enabled_holiday_mode').value).toBe('')
      expect(getInput('start_date').value).toBe('')
    })

    it('should render an unconfigured panel as disabled', async () => {
      await bootPage({
        routes: {
          ...defaultRoutes(),
          'GET /targets/buildings_1/settings/holiday-mode': null,
        },
      })

      expect(getSelect('enabled_holiday_mode').value).toBe('false')
      expect(getInput('start_date').value).toBe('')
    })

    it('should apply frost protection and cache the write', async () => {
      const harness = await bootPage()
      commit(getInput('min'), '6')
      commit(getInput('max'), '10')
      getButton('apply_frost_protection').click()
      await settleDetached()

      expect(
        lastCallBody(
          harness,
          'PUT /targets/buildings_1/settings/frost-protection',
        ),
      ).toStrictEqual({ isEnabled: true, max: 10, min: 6 })
      expect(harness.alert).toHaveBeenCalledWith('settings.success')
      expect(getButton('apply_frost_protection').disabled).toBe(true)
    })

    // The input bounds derive from the library clamp's fixed points at
    // the extremes — the same source the write goes through, so the
    // form can never admit a pair the clamp would rewrite past its own
    // field.
    it('should derive the protection input bounds from the library clamp', async () => {
      await bootPage()

      expect([getInput('min').min, getInput('min').max]).toStrictEqual([
        '4',
        '14',
      ])
      expect([getInput('max').min, getInput('max').max]).toStrictEqual([
        '6',
        '16',
      ])
      expect([
        getInput('overheat_min').min,
        getInput('overheat_min').max,
      ]).toStrictEqual(['31', '38'])
      expect([
        getInput('overheat_max').min,
        getInput('overheat_max').max,
      ]).toStrictEqual(['33', '40'])
    })

    // An inverted pair is the range the user drew, so the page orders
    // it before handing it to the library clamp. Without that, the
    // clamp — which has no notion of order — would read 11 as the low
    // bound and write 11..13, a range nobody typed.
    it('should write an inverted frost range as the range typed', async () => {
      const harness = await bootPage()
      commit(getInput('min'), '11')
      commit(getInput('max'), '10')
      getButton('apply_frost_protection').click()
      await settleDetached()

      expect(
        lastCallBody(
          harness,
          'PUT /targets/buildings_1/settings/frost-protection',
        ),
      ).toStrictEqual({ isEnabled: true, max: 12, min: 10 })
    })

    it('should alert an out-of-range frost temperature', async () => {
      const harness = await bootPage()
      commit(getInput('min'), '2')
      getButton('apply_frost_protection').click()
      await settleDetached()

      expect(calledPaths(harness)).not.toContain(
        'PUT /targets/buildings_1/settings/frost-protection',
      )

      const [message] = harness.alert.mock.calls.at(-1) ?? []

      expect(message).toContain('settings.intError')
    })

    it('should name a labelless input blank in the range error', async () => {
      const harness = await bootPage()
      document.querySelector('label[for="min"]')?.remove()
      commit(getInput('min'), '2')
      getButton('apply_frost_protection').click()
      await settleDetached()
      const [message] = harness.alert.mock.calls.at(-1) ?? []

      expect(message).toContain('"name":""')
    })

    it('should enable frost protection when a bound is set', async () => {
      await bootPage({
        routes: {
          ...defaultRoutes(),
          'GET /targets/buildings_1/settings/frost-protection': {
            isEnabled: false,
            max: 12,
            min: 8,
          },
        },
      })

      expect(getSelect('enabled_frost_protection').value).toBe('false')

      commit(getInput('min'), '7')

      expect(getSelect('enabled_frost_protection').value).toBe('true')
    })

    it('should require an explicit choice on a mixed enabled', async () => {
      const harness = await bootPage({
        routes: {
          ...defaultRoutes(),
          'GET /targets/buildings_1/settings/frost-protection': {
            isEnabled: null,
            max: 12,
            min: 8,
          },
        },
      })

      expect(getSelect('enabled_frost_protection').value).toBe('')

      // Editing a bound arms the gate; the mixed enabled stays unchosen.
      commit(getInput('min'), '9')
      getButton('apply_frost_protection').click()
      await settleDetached()

      expect(harness.alert).toHaveBeenCalledWith(
        'settings.zones.enabledRequired',
      )
      expect(calledPaths(harness)).not.toContain(
        'PUT /targets/buildings_1/settings/frost-protection',
      )
    })

    it('should refresh a frost edit back to the cache', async () => {
      await bootPage()
      commit(getInput('min'), '5')
      getButton('refresh_frost_protection').click()

      expect(getInput('min').value).toBe('8')
      expect(getButton('apply_frost_protection').disabled).toBe(true)
    })

    it('should alert when the frost write fails', async () => {
      const harness = await bootPage({
        failures: {
          'PUT /targets/buildings_1/settings/frost-protection': new Error(
            'frost down',
          ),
        },
      })
      commit(getInput('min'), '6')
      getButton('apply_frost_protection').click()
      await settleDetached()

      expect(harness.alert).toHaveBeenCalledWith('frost down')
    })

    it('should apply holiday mode with explicit dates', async () => {
      const harness = await bootPage()
      commit(getInput('start_date'), '2026-09-01T08:00')
      commit(getInput('end_date'), '2026-09-15T18:00')
      getButton('apply_holiday_mode').click()
      await settleDetached()

      expect(
        lastCallBody(harness, 'PUT /targets/buildings_1/settings/holiday-mode'),
      ).toStrictEqual({
        endDate: '2026-09-15T18:00',
        isEnabled: true,
        startDate: '2026-09-01T08:00',
      })
    })

    // The page no longer stamps a clock at all: an absent bound is the
    // app's to complete, on the HOMEY's clock — the phone stamping its
    // own here was #1595.
    it('should submit an empty start date as absent', async () => {
      const harness = await bootPage()
      commit(getInput('start_date'), '')
      commit(getInput('end_date'), '2026-09-15T18:00')
      getButton('apply_holiday_mode').click()
      await settleDetached()

      expect(
        lastCallBody(harness, 'PUT /targets/buildings_1/settings/holiday-mode'),
      ).toStrictEqual({ endDate: '2026-09-15T18:00', isEnabled: true })
    })

    it('should require an end date to enable the window', async () => {
      const harness = await bootPage({
        routes: {
          ...defaultRoutes(),
          'GET /targets/buildings_1/settings/holiday-mode': null,
        },
      })
      commit(getSelect('enabled_holiday_mode'), 'true')
      getButton('apply_holiday_mode').click()
      await settleDetached()

      expect(harness.alert).toHaveBeenCalledWith(
        'settings.holidayMode.endDateMissing',
      )
      expect(calledPaths(harness)).not.toContain(
        'PUT /targets/buildings_1/settings/holiday-mode',
      )
    })

    it('should send the disable without requiring dates', async () => {
      const harness = await bootPage()
      commit(getSelect('enabled_holiday_mode'), 'false')
      getButton('apply_holiday_mode').click()
      await settleDetached()

      expect(
        lastCallBody(harness, 'PUT /targets/buildings_1/settings/holiday-mode'),
      ).toStrictEqual({ isEnabled: false })
      // Disabling cleared the dates in the form.
      expect(getInput('start_date').value).toBe('')
      expect(getInput('end_date').value).toBe('')
    })

    it('should enable the window when a date lands', async () => {
      await bootPage({
        routes: {
          ...defaultRoutes(),
          'GET /targets/buildings_1/settings/holiday-mode': {
            endDate: null,
            isEnabled: false,
            startDate: null,
          },
        },
      })
      commit(getInput('end_date'), '2026-09-15T18:00')

      expect(getSelect('enabled_holiday_mode').value).toBe('true')
    })

    it('should render an enabled window with mixed dates blank', async () => {
      await bootPage({
        routes: {
          ...defaultRoutes(),
          'GET /targets/buildings_1/settings/holiday-mode': {
            endDate: null,
            isEnabled: true,
            startDate: null,
          },
        },
      })

      expect(getSelect('enabled_holiday_mode').value).toBe('true')
      expect(getInput('start_date').value).toBe('')
      expect(getInput('end_date').value).toBe('')
    })

    it('should require a choice on a mixed holiday enabled', async () => {
      const harness = await bootPage({
        routes: {
          ...defaultRoutes(),
          'GET /targets/buildings_1/settings/holiday-mode': {
            endDate: null,
            isEnabled: null,
            startDate: null,
          },
        },
      })
      // A landing date arms the gate without resolving the mixed enabled.
      commit(getInput('end_date'), '2026-09-15T18:00')

      expect(getSelect('enabled_holiday_mode').value).toBe('')

      getButton('apply_holiday_mode').click()
      await settleDetached()

      expect(harness.alert).toHaveBeenCalledWith(
        'settings.zones.enabledRequired',
      )
      expect(calledPaths(harness)).not.toContain(
        'PUT /targets/buildings_1/settings/holiday-mode',
      )
    })

    it('should disable the window when both dates clear', async () => {
      await bootPage()
      commit(getInput('start_date'), '')

      expect(getSelect('enabled_holiday_mode').value).toBe('true')

      commit(getInput('end_date'), '')

      expect(getSelect('enabled_holiday_mode').value).toBe('false')
    })

    it('should refresh holiday mode back to the cache', async () => {
      await bootPage()
      commit(getInput('start_date'), '2027-01-01T00:00')
      getButton('refresh_holiday_mode').click()

      expect(getInput('start_date').value).toBe('2026-08-10T10:00')
    })
  })

  describe('overheat panel', () => {
    it('should stay hidden for a classic zone', async () => {
      await bootPage()

      expect(getFieldset('overheat_protection_panel').hidden).toBe(true)
    })

    it('should show with the scope qualifier on a mixed building', async () => {
      await bootHome()
      commit(getSelect('zones'), 'homeBuildings_building_1')
      await settleDetached()

      expect(getFieldset('overheat_protection_panel').hidden).toBe(false)
      expect(getSpan('overheat_protection_scope').hidden).toBe(false)
    })

    // Overheat protection is MELCloud Home's alone: on a house both
    // accounts share, the panel says so, in place of the plain
    // air-to-air note, and reads and writes the house's value.
    it('should show on a shared house with its own scope note', async () => {
      const harness = await bootPage({
        routes: {
          ...houseRoutes(),
          [`GET /targets/${HOUSE}/settings/overheat-protection`]: {
            isEnabled: true,
            max: 38,
            min: 33,
          },
        },
      })

      expect(getSelect('zones').value).toBe(HOUSE)
      expect(getFieldset('overheat_protection_panel').hidden).toBe(false)
      expect(getSpan('overheat_protection_house_scope').hidden).toBe(false)
      expect(getSpan('overheat_protection_scope').hidden).toBe(true)
      expect(getInput('overheat_min').value).toBe('33')

      commit(getInput('overheat_max'), '39')
      getButton('apply_overheat_protection').click()
      await settleDetached()

      expect(
        lastCallBody(
          harness,
          `PUT /targets/${HOUSE}/settings/overheat-protection`,
        ),
      ).toStrictEqual({ isEnabled: true, max: 39, min: 33 })
    })

    // The note is the house's alone: a unit of it, or a Home building
    // on its own, keeps the panel it had.
    it.each([
      { isShown: true, target: 'homeDevices_building_2_unit' },
      { isShown: true, target: 'homeBuildings_building_4' },
      { isShown: false, target: 'devices_11' },
    ])(
      'should keep the house note off $target',
      async ({ isShown, target }) => {
        await bootPage({
          routes: houseRoutes([
            ...homeBuildingTargets('Domicile', 'building_2'),
            ...homeBuildingTargets('Villa', 'building_4'),
          ]),
        })
        commit(getSelect('zones'), target)
        await settleDetached()

        expect(getFieldset('overheat_protection_panel').hidden).toBe(!isShown)
        expect(getSpan('overheat_protection_house_scope').hidden).toBe(true)
      },
    )

    // A house whose Home building holds no air-to-air unit has nothing
    // the setting reaches.
    it('should stay hidden on a house with no Home air-to-air unit', async () => {
      const harness = await bootPage({
        routes: houseRoutes(homeDomicileWithoutAta()),
      })

      expect(getSelect('zones').value).toBe(HOUSE)
      expect(getFieldset('overheat_protection_panel').hidden).toBe(true)
      expect(calledPaths(harness)).not.toContain(
        `GET /targets/${HOUSE}/settings/overheat-protection`,
      )
    })

    // The panel follows what the lists say now: a house whose Home
    // building has lost its last air-to-air unit loses the panel, and
    // its note, at the next fill.
    it('should leave a house whose Home air-to-air units are gone', async () => {
      const harness = await bootPage({ routes: houseRoutes() })

      expect(getFieldset('overheat_protection_panel').hidden).toBe(false)

      swapRoutes(harness, houseRoutes(homeDomicileWithoutAta()))
      commit(getSelect('api'), 'home')
      commit(getInput('username'), 'home@example.com')
      commit(getInput('password'), 'secret')
      getButton('authenticate').click()
      await settleDetached()
      await settleDetached()

      expect(getSelect('zones').value).toBe(HOUSE)
      expect(getFieldset('overheat_protection_panel').hidden).toBe(true)
      expect(getSpan('overheat_protection_house_scope').hidden).toBe(true)
    })

    it('should show without the qualifier on an ata device', async () => {
      const harness = await bootHome()
      harness.api.mockClear()
      commit(getSelect('zones'), 'homeDevices_ata_device')
      await settleDetached()

      expect(getFieldset('overheat_protection_panel').hidden).toBe(false)
      expect(getSpan('overheat_protection_scope').hidden).toBe(true)
      // The capable target also fetched its overheat panel.
      expect(calledPaths(harness)).toContain(
        'GET /targets/homeDevices_ata_device/settings/overheat-protection',
      )
    })

    it('should hide again on an atw device', async () => {
      const harness = await bootHome()
      harness.api.mockClear()
      commit(getSelect('zones'), 'homeDevices_atw_device')
      await settleDetached()

      expect(getFieldset('overheat_protection_panel').hidden).toBe(true)
      expect(calledPaths(harness)).not.toContain(
        'GET /targets/homeDevices_atw_device/settings/overheat-protection',
      )
    })

    // The third panel leaves the previous target with the two others:
    // a unit whose read fails shows the defaults, not its building's
    // thresholds.
    it('should show the defaults for a target whose overheat read fails', async () => {
      await bootHome({
        failures: {
          'GET /targets/homeDevices_ata_device/settings/overheat-protection':
            new Error('down'),
        },
        routes: {
          'GET /targets/homeBuildings_building_1/settings/overheat-protection':
            { isEnabled: true, max: 38, min: 33 },
        },
      })
      commit(getSelect('zones'), 'homeBuildings_building_1')
      await settleDetached()

      expect(getInput('overheat_min').value).toBe('33')

      commit(getSelect('zones'), 'homeDevices_ata_device')
      await settleDetached()

      expect(getSelect('enabled_overheat_protection').value).toBe('false')
      expect(getInput('overheat_min').value).toBe('')
      expect(getInput('overheat_max').value).toBe('')
    })

    it('should apply overheat protection to a home building', async () => {
      const harness = await bootHome()
      commit(getSelect('zones'), 'homeBuildings_building_1')
      await settleDetached()
      commit(getSelect('enabled_overheat_protection'), 'true')
      commit(getInput('overheat_min'), '33')
      commit(getInput('overheat_max'), '38')
      getButton('apply_overheat_protection').click()
      await settleDetached()

      expect(
        lastCallBody(
          harness,
          'PUT /targets/homeBuildings_building_1/settings/overheat-protection',
        ),
      ).toStrictEqual({ isEnabled: true, max: 38, min: 33 })
    })

    // The overheat panel hands its pair to clampOverheatProtection —
    // the overheat clamp, not frost's: an in-field pair (33/34 both
    // pass their input bounds) still gets the gap spaced to min + 2.
    it('should space an under-gapped overheat range like the library', async () => {
      const harness = await bootHome()
      commit(getSelect('zones'), 'homeBuildings_building_1')
      await settleDetached()
      commit(getSelect('enabled_overheat_protection'), 'true')
      commit(getInput('overheat_min'), '33')
      commit(getInput('overheat_max'), '34')
      getButton('apply_overheat_protection').click()
      await settleDetached()

      expect(
        lastCallBody(
          harness,
          'PUT /targets/homeBuildings_building_1/settings/overheat-protection',
        ),
      ).toStrictEqual({ isEnabled: true, max: 35, min: 33 })
    })

    it('should alert an invalid overheat range', async () => {
      const harness = await bootHome()
      commit(getSelect('zones'), 'homeDevices_ata_device')
      await settleDetached()
      commit(getSelect('enabled_overheat_protection'), 'true')
      commit(getInput('overheat_min'), 'not-a-number')
      getButton('apply_overheat_protection').click()
      await settleDetached()

      expect(calledPaths(harness)).not.toContain(
        'PUT /targets/homeDevices_ata_device/settings/overheat-protection',
      )

      const [message] = harness.alert.mock.calls.at(-1) ?? []

      expect(message).toContain('settings.intError')
    })

    it('should require a choice on a mixed building overheat', async () => {
      const harness = await bootHome({
        routes: {
          'GET /targets/homeBuildings_building_1/settings/overheat-protection':
            { isEnabled: null, max: null, min: null },
        },
      })
      commit(getSelect('zones'), 'homeBuildings_building_1')
      await settleDetached()

      expect(getSelect('enabled_overheat_protection').value).toBe('')

      commit(getInput('overheat_min'), '33')
      getButton('apply_overheat_protection').click()
      await settleDetached()

      expect(harness.alert).toHaveBeenCalledWith(
        'settings.zones.enabledRequired',
      )
      expect(calledPaths(harness)).not.toContain(
        'PUT /targets/homeBuildings_building_1/settings/overheat-protection',
      )
    })

    it('should return an unfetched target to the defaults on refresh', async () => {
      await bootHome({
        failures: {
          'GET /targets/homeDevices_ata_device/settings/frost-protection':
            new Error('down'),
          'GET /targets/homeDevices_ata_device/settings/holiday-mode':
            new Error('down'),
          'GET /targets/homeDevices_ata_device/settings/overheat-protection':
            new Error('down'),
        },
      })
      commit(getSelect('zones'), 'homeDevices_ata_device')
      await settleDetached()
      commit(getInput('overheat_min'), '35')
      getButton('refresh_overheat_protection').click()

      expect(getInput('overheat_min').value).toBe('')
      expect(getButton('apply_overheat_protection').disabled).toBe(true)
    })

    it('should mark a buildingless device capable on its own', async () => {
      // Two devices: happy-dom only resolves a select's default selection
      // once a second option lands, and real targets never come alone
      // anyway (a lone device implies a building-less account snapshot).
      await bootHome({
        routes: {
          'GET /home/targets': [
            {
              buildingName: 'Villa',
              deviceType: 'ata',
              id: 'ata_device',
              level: 1,
              model: 'homeDevices',
              name: 'Salon',
            },
            {
              buildingName: 'Villa',
              deviceType: 'ata',
              id: 'ata_device_2',
              level: 1,
              model: 'homeDevices',
              name: 'Bureau',
            },
          ],
        },
      })

      // No building precedes the ATA devices in the flat target list: each
      // device carries the panel alone, with no scope qualifier anywhere.
      expect(getSelect('zones').value).toBe('homeDevices_ata_device')
      expect(getFieldset('overheat_protection_panel').hidden).toBe(false)
      expect(getSpan('overheat_protection_scope').hidden).toBe(true)
    })

    it('should refresh the overheat panel from the cache', async () => {
      await bootHome()
      commit(getSelect('zones'), 'homeDevices_ata_device')
      await settleDetached()
      commit(getInput('overheat_min'), '35')
      getButton('refresh_overheat_protection').click()

      expect(getInput('overheat_min').value).toBe('')
      expect(getButton('apply_overheat_protection').disabled).toBe(true)
    })
  })

  // A signed-in account that lists units none of which is added to Homey
  // is in order: it takes no alert at page open and never the credentials
  // form (#1608) — a hint in the device-settings area says where pairing
  // starts, per account, and follows every sign-in and sign-out.
  describe('unpaired account hints', () => {
    it('should hint at boot without alerting or opening the form', async () => {
      const harness = await bootPage({
        routes: { ...defaultRoutes(), 'GET /settings/devices': {} },
        storedSettings: {
          password: 'classic-secret',
          username: 'classic@example.com',
        },
      })

      expect(harness.alert).not.toHaveBeenCalled()
      expect(getDetails('authentication').open).toBe(false)
      expect(getDiv('content').hidden).toBe(false)
      expect(getDiv('unpaired_accounts').hidden).toBe(false)
      expect(hintLines()).toStrictEqual(['settings.devices.none.classic'])
    })

    it('should hint for the accounts with nothing added only', async () => {
      await bootPage({
        routes: {
          ...defaultRoutes(),
          'GET /home/targets': homeTargetsFixture(),
          'GET /sessions/home': true,
          'GET /settings/devices': { 'home-melcloud': { always_on: true } },
        },
      })

      // Home has its devices, Classic is signed in with none of its own.
      expect(hintLines()).toStrictEqual(['settings.devices.none.classic'])
    })

    it('should hint once per account when neither has a unit added', async () => {
      await bootPage({
        routes: {
          ...defaultRoutes(),
          'GET /sessions/home': true,
          'GET /settings/devices': {},
        },
      })

      expect(hintLines()).toStrictEqual([
        'settings.devices.none.home',
        'settings.devices.none.classic',
      ])
    })

    it('should never hint for a signed-out account', async () => {
      await bootPage({
        routes: {
          ...defaultRoutes(),
          'GET /sessions/classic': false,
          'GET /settings/devices': {},
        },
      })

      expect(getDiv('unpaired_accounts').hidden).toBe(true)
      expect(hintLines()).toStrictEqual([])
    })

    it('should drop the hint once the account signs out', async () => {
      await bootPage({
        routes: { ...defaultRoutes(), 'GET /settings/devices': {} },
        storedSettings: {
          password: 'classic-secret',
          username: 'classic@example.com',
        },
      })

      expect(getDiv('unpaired_accounts').hidden).toBe(false)

      getButton('reset_credentials').click()
      await settleDetached()

      expect(getDiv('unpaired_accounts').hidden).toBe(true)
    })

    // The hints send the user to their own dialect's drivers, whose names
    // carry a language-neutral prefix: every locale must spell that prefix
    // verbatim, and never the other dialect's — a Home-only user never
    // reads about Classic, and vice versa.
    it.each(Object.entries(locales))(
      'keeps the %s no-device hints on their own driver prefix',
      (_locale, { settings }) => {
        const { classic, home } = settings.devices.none

        expect(classic).toContain('[Classic]')
        expect(classic).not.toContain('[Home]')
        expect(home).toContain('[Home]')
        expect(home).not.toContain('[Classic]')
      },
    )
  })

  // The app pushes `sessionlost` when an account's session is lost for
  // good, which nothing else tells a page that holds it signed in: the
  // page drops the account as it does after a reset.
  describe('a lost session', () => {
    const credentials = {
      homePassword: 'home-secret',
      homeUsername: 'home@example.com',
      password: 'classic-secret',
      username: 'classic@example.com',
    }

    it('should drop the account and open the form on it', async () => {
      const harness = await bootPage({
        routes: bothAccountsRoutes(homeBuildingTargets('Villa', 'building_3')),
        storedSettings: credentials,
      })

      expect(getDetails('authentication').open).toBe(false)
      expect(getSelect('api').value).toBe('home')

      harness.emit('sessionlost', 'classic')

      expect(zoneOptions().map(({ value }) => value)).toStrictEqual([
        'homeBuildings_building_3',
        'homeDevices_building_3_unit',
      ])
      expect(getDetails('authentication').open).toBe(true)
      expect(getSelect('api').value).toBe('classic')
      expect(getInput('username').value).toBe('classic@example.com')
      expect(getButton('authenticate').disabled).toBe(false)
    })

    // A form can fold over an account whose fields are empty, by hand
    // or on a push, its button greyed: turned to the account to fix, it
    // judges the button on the credentials it now shows.
    it('should arm sign-in for the account a folded form turns to', async () => {
      const { password, username } = credentials
      const harness = await bootPage({
        routes: bothAccountsRoutes(homeBuildingTargets('Villa', 'building_3')),
        storedSettings: { password, username },
      })
      const form = getDetails('authentication')
      form.open = true
      commit(getSelect('api'), 'home')

      expect(getInput('username').value).toBe('')
      expect(getButton('authenticate').disabled).toBe(true)

      form.open = false
      harness.emit('sessionlost', 'classic')

      expect(form.open).toBe(true)
      expect(getSelect('api').value).toBe('classic')
      expect(getInput('username').value).toBe('classic@example.com')
      expect(getButton('authenticate').disabled).toBe(false)
    })

    // Someone may be typing in a form that is already open: it keeps its
    // account and what was typed.
    it('should leave an open form on its account', async () => {
      const harness = await bootPage({
        routes: {
          ...defaultRoutes(),
          'GET /settings/devices': {
            ...deviceSettingsFixture(),
            'home-melcloud': { always_on: true },
          },
        },
        storedSettings: credentials,
      })
      commit(getInput('password'), 'typed')

      expect(getDetails('authentication').open).toBe(true)
      expect(getSelect('api').value).toBe('home')

      harness.emit('sessionlost', 'classic')

      expect(zoneOptions()).toStrictEqual([])
      expect(getSelect('api').value).toBe('home')
      expect(getInput('password').value).toBe('typed')
      expect(getDiv('content').hidden).toBe(true)
    })

    it.each([
      { data: 'home', label: 'an account it holds signed out' },
      { data: 'elsewhere', label: 'an account it does not know' },
      { data: undefined, label: 'no account at all' },
    ])('should ignore the loss of $label', async ({ data }) => {
      const harness = await bootPage({ storedSettings: credentials })
      const zones = zoneOptions()
      harness.api.mockClear()

      harness.emit('sessionlost', data)
      await settleDetached()

      expect(zoneOptions()).toStrictEqual(zones)
      expect(getDetails('authentication').open).toBe(false)
      expect(getDiv('content').hidden).toBe(false)
      expect(harness.api).not.toHaveBeenCalled()
    })

    // The app can sign back in by itself later: the page holds again
    // what the loss made it drop, without being reopened.
    it('should take the account back once its session is restored', async () => {
      const harness = await bootPage({ storedSettings: credentials })
      const zones = zoneOptions()
      harness.emit('sessionlost', 'classic')

      expect(zoneOptions()).toStrictEqual([])
      expect(getDiv('content').hidden).toBe(true)

      harness.emit('sessionrestored', 'classic')
      await settleDetached()

      expect(zoneOptions()).toStrictEqual(zones)
      expect(getDetails('authentication').open).toBe(false)
      expect(getDiv('content').hidden).toBe(false)
      expect(harness.alert).not.toHaveBeenCalled()
    })

    it.each([
      { data: 'elsewhere', label: 'an account it does not know' },
      { data: undefined, label: 'no account at all' },
    ])('should ignore the recovery of $label', async ({ data }) => {
      const harness = await bootPage({ storedSettings: credentials })
      harness.api.mockClear()

      harness.emit('sessionrestored', data)
      await settleDetached()

      expect(harness.api).not.toHaveBeenCalled()
    })
  })

  // The app pushes `accountupdate` whenever an account's unit counts
  // move, the only moments the hints can change: the page re-probes both,
  // fills the zones it could not read yet and re-judges the attention
  // state as the boot path does, never alerting — a hint is an
  // explanation.
  describe('account updates', () => {
    // An app that has just restarted answers a stored MELCloud Home session
    // at once, its zones not listed yet: a page opened then has an empty
    // picker, which nothing but this push would ever fill.
    it('should list the zones of an account whose first listing lands while the page is open', async () => {
      const routes = {
        ...bothAccountsRoutes([]),
        'GET /sessions/classic': false,
      }
      const harness = await bootPage({ routes })

      expect(zoneOptions()).toStrictEqual([])

      swapRoutes(harness, {
        ...routes,
        'GET /home/targets': homeBuildingTargets('Domicile', 'building_2'),
      })
      harness.emit('accountupdate')
      await settleDetached()

      expect(zoneOptions()).toStrictEqual([
        { label: ' Domicile', value: 'homeBuildings_building_2' },
        { label: '··· Salon', value: 'homeDevices_building_2_unit' },
      ])
      expect(calledPaths(harness)).toContain(
        'GET /targets/homeBuildings_building_2/settings/frost-protection',
      )
      expect(harness.alert).not.toHaveBeenCalled()
    })

    // The late list makes the building picked a house both accounts share:
    // the target changed, so the panels read the house.
    it('should follow the zone picked into the house a late list makes of it', async () => {
      const harness = await bootPage({ routes: houseRoutes([]) })

      expect(getSelect('zones').value).toBe('buildings_1')

      swapRoutes(harness, houseRoutes())
      harness.emit('accountupdate')
      await settleDetached()

      expect(getSelect('zones').value).toBe(HOUSE)
      expect(calledPaths(harness)).toContain(
        `GET /targets/${HOUSE}/settings/frost-protection`,
      )
    })

    // An app that restarts under an open page lists nothing for a moment
    // either. The zones held stay, and with them the zone picked and what
    // the user is typing in its panels.
    it('should leave alone the zones it holds when the app restarts under the page', async () => {
      const harness = await bootPage({
        routes: bothAccountsRoutes(homeBuildingTargets('Villa', 'building_3')),
      })
      commit(getSelect('zones'), 'homeDevices_building_3_unit')
      await settleDetached()
      commit(getInput('min'), '10')
      const held = zoneOptions()
      swapRoutes(harness, {
        ...bothAccountsRoutes([]),
        'GET /classic/buildings': [],
      })
      harness.api.mockClear()
      harness.emit('accountupdate')
      await settleDetached()

      expect(zoneOptions()).toStrictEqual(held)
      expect(getSelect('zones').value).toBe('homeDevices_building_3_unit')
      expect(getInput('min').value).toBe('10')
      expect(
        calledPaths(harness).filter((called) =>
          /buildings|targets/v.test(called),
        ),
      ).toStrictEqual([])
    })

    // A read that fails says nothing of the account: the page still holds
    // it signed in, the hints are re-judged anyway, and the next push reads
    // the zones again.
    it('should read the zones again at the next push when a read fails', async () => {
      const routes = {
        ...defaultRoutes(),
        'GET /classic/buildings': [],
        'GET /settings/devices': {},
      }
      const harness = await bootPage({ routes })

      expect(getDiv('unpaired_accounts').hidden).toBe(false)

      swapRoutes(harness, defaultRoutes(), {
        'GET /classic/buildings': new Error('read down'),
      })
      harness.emit('accountupdate')
      await settleDetached()

      expect(zoneOptions()).toStrictEqual([])
      expect(getDiv('content').hidden).toBe(false)
      expect(getDiv('unpaired_accounts').hidden).toBe(true)

      swapRoutes(harness, defaultRoutes())
      harness.emit('accountupdate')
      await settleDetached()

      expect(getSelect('zones').value).toBe('buildings_1')
      expect(harness.alert).not.toHaveBeenCalled()
    })

    it('should not read the zones of a signed-out account', async () => {
      const harness = await bootPage()
      harness.emit('accountupdate')
      await settleDetached()

      expect(calledPaths(harness)).not.toContain('GET /home/targets')
    })

    // The page opened across the restored session's first sync: the boot
    // probe read an unlisted registry as not empty, so the no-device hint
    // stood in; the sync lands, the account turns out to list nothing,
    // and the hints swap — with no alert and the form left alone.
    it('should explain an account the first sync finds empty while the page is open', async () => {
      const harness = await bootPage({
        routes: { ...defaultRoutes(), 'GET /settings/devices': {} },
        storedSettings: {
          password: 'classic-secret',
          username: 'classic@example.com',
        },
      })

      expect(getDiv('empty_account').hidden).toBe(true)
      expect(getDiv('unpaired_accounts').hidden).toBe(false)

      swapRoutes(harness, {
        ...defaultRoutes(),
        'GET /sessions/classic/empty': true,
        'GET /settings/devices': {},
      })
      harness.emit('accountupdate')
      await settleDetached()

      expect(getDiv('empty_account').hidden).toBe(false)
      expect(getDiv('empty_account').textContent).toBe(
        'settings.authenticate.emptyAccount.classic',
      )
      expect(getDiv('unpaired_accounts').hidden).toBe(true)
      expect(getInput('username').value).toBe('classic@example.com')
      expect(harness.alert).not.toHaveBeenCalled()
    })

    it('should drop the no-device hint once a device is added while the page is open', async () => {
      const harness = await bootPage({
        routes: { ...defaultRoutes(), 'GET /settings/devices': {} },
        storedSettings: {
          password: 'classic-secret',
          username: 'classic@example.com',
        },
      })

      expect(getDiv('unpaired_accounts').hidden).toBe(false)

      swapRoutes(harness, defaultRoutes())
      harness.emit('accountupdate')
      await settleDetached()

      expect(getDiv('unpaired_accounts').hidden).toBe(true)
      expect(harness.alert).not.toHaveBeenCalled()
    })

    // A failed probe reads as "not empty" and a failed device read as "no
    // change": the hints stand as they were, and nothing is alerted.
    it('should keep the hints as they were when the re-probe fails', async () => {
      const harness = await bootPage({
        routes: { ...defaultRoutes(), 'GET /settings/devices': {} },
        storedSettings: {
          password: 'classic-secret',
          username: 'classic@example.com',
        },
      })
      swapRoutes(
        harness,
        { ...defaultRoutes(), 'GET /settings/devices': {} },
        {
          'GET /sessions/classic/empty': new Error('probe down'),
          'GET /sessions/home/empty': new Error('probe down'),
          'GET /settings/devices': new Error('probe down'),
        },
      )
      harness.emit('accountupdate')
      await settleDetached()

      expect(getDiv('empty_account').hidden).toBe(true)
      expect(getDiv('unpaired_accounts').hidden).toBe(false)
      expect(harness.alert).not.toHaveBeenCalled()
    })
  })
})
