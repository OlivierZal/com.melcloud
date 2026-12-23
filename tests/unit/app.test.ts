import type { DriverManifest } from 'homey/types/manifest'
import {
  getMockCallArg,
  mock,
  settleDetached,
} from '@olivierzal/homey-kit/testing'
import {
  type ApiRequestError,
  type HolidayModeState,
  type HolidayModeUpdate,
  type HomeBuildingZone,
  type LoginCredentials,
  type ProtectionUpdate,
  type ReportChartLineOptions,
  type ReportChartPieOptions,
  type Result,
  type SyncCallback,
  err,
  NoChangesError,
  ok,
  UpdateRejectedError,
} from '@olivierzal/melcloud-api'
import { Temporal } from 'temporal-polyfill'
import {
  type Mock,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest'
import * as Classic from '@olivierzal/melcloud-api/classic'
import * as Home from '@olivierzal/melcloud-api/home'

import type * as FilesModule from '../../files.mts'
import type * as HomeyLib from '../../lib/homey.mts'
import type { ClassicMELCloudDevice } from '../../types/classic.mts'
import type { Settings } from '../../types/device-settings.mts'
import { locales } from '../locales.ts'
import {
  createTransportFailure,
  TRANSPORT_FAILURE_CHAIN,
} from '../transport-failure.ts'
import settingsOptions from '../../.homeycompose/drivers/settings/options.json' with { type: 'json' }
import manifest from '../../app.json' with { type: 'json' }

vi.mock(import('../../lib/homey.mts'), async () => {
  const { mock: mockModule } = await import('@olivierzal/homey-kit/testing')
  return mockModule<typeof HomeyLib>({ App: Function })
})

vi.mock(import('../../files.mts'), async (importOriginal) => {
  const { mock: mockModule } = await import('@olivierzal/homey-kit/testing')
  const original = await importOriginal()
  return mockModule<typeof FilesModule>({
    ...original,
    changelog: {
      ...original.changelog,
      '1.0.0': { en: 'English changelog', nl: 'Dutch changelog' },
    },
    fanSpeed: { title: { en: 'Fan speed' }, type: 'enum' },
    horizontal: {
      title: { en: 'Horizontal' },
      type: 'enum',
      values: [{ id: 'auto', title: { en: 'Auto' } }],
    },
    power: { title: { en: 'Power' }, type: 'boolean' },
    targetTemperature: {
      // Shaped like the vendored capability: no root step, the stated
      // one riding on its flow argument.
      $flow: { actions: [{ args: [{ step: 0.5 }] }] },
      title: { en: 'Set temperature' },
      type: 'number',
    },
    // The vendored list, `off` included: what the mode picker falls back
    // to when the driver manifest narrows none.
    thermostatMode: {
      title: { en: 'Thermostat mode' },
      type: 'enum',
      values: [
        { id: 'auto', title: { en: 'Auto' } },
        { id: 'heat', title: { en: 'Heat' } },
        { id: 'cool', title: { en: 'Cool' } },
        { id: 'off', title: { en: 'Off' } },
      ],
    },
    vertical: {
      title: { en: 'Vertical' },
      type: 'enum',
      values: [{ id: 'auto', title: { en: 'Auto' } }],
    },
  })
})

// The registry mocks model only what app.mts still reads directly:
// device names for the error log and the per-type device listings —
// facade lookups go through the facade managers.
const mockApiInstance = {
  authenticate: vi.fn<() => Promise<void>>(),
  clearSync: vi.fn<() => void>(),
  fetch: vi.fn<() => Promise<unknown[]>>(),
  getErrorLog: vi.fn<() => Promise<Result<Classic.ErrorLog>>>(),
  isAuthenticated: vi.fn<() => boolean>().mockReturnValue(true),
  registry: {
    devices: { getById: vi.fn<(id: number) => unknown>() },
    getDevices: vi.fn<() => unknown[]>().mockReturnValue([]),
    getDevicesByType: vi
      .fn<(type: Classic.DeviceType) => unknown[]>()
      .mockReturnValue([]),
  },
}

const mockHomeRegistry = {
  getDevices: vi.fn<() => unknown[]>().mockReturnValue([]),
  getDevicesByType: vi
    .fn<(type: Home.DeviceType) => unknown[]>()
    .mockReturnValue([]),
}

const mockHomeApiInstance = {
  authenticate: vi.fn<() => Promise<void>>(),
  clearSync: vi.fn<() => void>(),
  fetch: vi.fn<() => Promise<unknown[]>>(),
  isAuthenticated: vi.fn<() => boolean>().mockReturnValue(true),
  list: vi.fn<() => Promise<unknown[]>>(),
  registry: mockHomeRegistry,
}

const mockFacadeManagerGetBuildings =
  vi.fn<(options?: { type?: Classic.DeviceType }) => unknown[]>()
const mockFacadeManagerGetById =
  vi.fn<(zoneType: string, id: number) => unknown>()
const mockFacadeManagerGetZones = vi
  .fn<(options?: { type?: Classic.DeviceType }) => unknown[]>()
  .mockReturnValue([])
const mockHomeFacadeManagerGetById = vi.fn<(id: string) => unknown>()
const mockHomeFacadeManagerGetZones =
  vi.fn<(params?: { type?: Home.DeviceType }) => unknown[]>()
const mockHomeFacadeManagerGetBuilding = vi.fn<(id: string) => unknown>()

const {
  mockCreate,
  mockFacadeManagerConstructor,
  mockHomeCreate,
  mockHomeFacadeManagerConstructor,
} = vi.hoisted(() => ({
  mockCreate: vi.fn<(options: unknown) => Promise<unknown>>(),
  mockFacadeManagerConstructor: vi.fn<(...args: unknown[]) => unknown>(),
  mockHomeCreate: vi.fn<(options: unknown) => Promise<unknown>>(),
  mockHomeFacadeManagerConstructor: vi.fn<(...args: unknown[]) => unknown>(),
}))

vi.mock(import('@olivierzal/melcloud-api/classic'), async (importOriginal) => {
  const { mock: mockModule } = await import('@olivierzal/homey-kit/testing')
  return mockModule<typeof Classic>({
    ...(await importOriginal()),
    API: { create: mockCreate },
    FacadeManager: mockFacadeManagerConstructor,
  })
})

vi.mock(import('@olivierzal/melcloud-api/home'), async (importOriginal) => {
  const { mock: mockModule } = await import('@olivierzal/homey-kit/testing')
  return mockModule<typeof Home>({
    ...(await importOriginal()),
    API: { create: mockHomeCreate },
    FacadeManager: mockHomeFacadeManagerConstructor,
  })
})

const { default: MelCloudApp } = await import('../../app.mts')

const mockGetLanguage = vi.fn<() => string>().mockReturnValue('en')
const mockGetTimezone = vi.fn<() => string>().mockReturnValue('Europe/Paris')
// Homey's settings.get is untyped (`any`): the manager must survive
// non-string values, so the mock mirrors that width.
const mockSettingsGet = vi.fn<(key: string) => unknown>()
const mockSettingsSet = vi.fn<(key: string, value: string) => void>()
const mockSettingsUnset = vi.fn<(key: string) => void>()
const mockClearTimeout = vi.fn<(timer?: NodeJS.Timeout) => void>()
const mockSetTimeout = vi.fn<(callback: () => void, ms: number) => unknown>()
const mockCreateNotification = vi.fn<() => Promise<void>>()

const mockRealtime = vi
  .fn<(event: string, data: unknown) => Promise<void>>()
  .mockResolvedValue(undefined)
const mockHomeyReady = vi.fn<() => Promise<void>>().mockResolvedValue()
const mockWidgetRegister =
  vi.fn<(id: string, listener: (query: string) => unknown) => void>()
const mockGetWidget = vi
  .fn<
    (id: string) => {
      registerSettingAutocompleteListener: typeof mockWidgetRegister
    }
  >()
  .mockReturnValue({ registerSettingAutocompleteListener: mockWidgetRegister })
const mockGetDrivers = vi
  .fn<() => Record<string, unknown>>()
  .mockReturnValue({})
const mockActionRegisterAutocomplete =
  vi.fn<(name: string, listener: (query: string) => unknown) => void>()
const mockActionRegisterRun =
  vi.fn<(listener: (args: never) => Promise<unknown>) => void>()
const mockGetActionCard =
  vi.fn<
    (id: string) => {
      registerArgumentAutocompleteListener: typeof mockActionRegisterAutocomplete
      registerRunListener: typeof mockActionRegisterRun
    }
  >()
const mockConditionRegisterAutocomplete =
  vi.fn<(name: string, listener: (query: string) => unknown) => void>()
const mockConditionRegisterRun =
  vi.fn<(listener: (args: never) => Promise<unknown>) => void>()
const mockGetConditionCard =
  vi.fn<
    (id: string) => {
      registerArgumentAutocompleteListener: typeof mockConditionRegisterAutocomplete
      registerRunListener: typeof mockConditionRegisterRun
    }
  >()
const mockTranslate = vi
  .fn<(key: string) => string>()
  .mockImplementation((key: string) => key)

// No capability card by default: the suites that wire them declare
// their own cards and drivers.
const mockManifestFlow: {
  actions: { id: string }[]
  conditions: { id: string }[]
} = { actions: [], conditions: [] }

const mockManifestDrivers: DriverManifest[] = [
  {
    capabilities: [],
    capabilitiesOptions: {
      target_temperature: { max: 31, min: 10 },
      thermostat_mode: {
        values: [
          { id: 'heat', title: { en: 'Heat' } },
          { id: 'cool', title: { en: 'Cool' } },
          { id: 'eco', title: { en: 'Eco' } },
          { id: 'off', title: { en: 'Off' } },
        ],
      },
    },
    class: 'thermostat',
    id: 'melcloud',
    name: { en: 'melcloud' },
    settings: [
      {
        children: [
          {
            id: 'setting1',
            label: { en: 'Setting 1', nl: 'Instelling 1' },
            type: 'number',
          },
        ],
        id: 'group1',
        label: { en: 'Group 1', nl: 'Groep 1' },
        type: 'group',
      },
    ],
  },
  {
    capabilities: [],
    class: 'thermostat',
    id: 'melcloud-login',
    name: { en: 'melcloud-login' },
    pair: [
      {
        id: 'login',
        options: {
          passwordLabel: { en: 'Password' },
          passwordPlaceholder: 'Your password',
          usernameLabel: { en: 'Email', nl: 'E-mail' },
          usernamePlaceholder: 'Your email',
        },
      },
    ],
  },
  {
    capabilities: [],
    class: 'thermostat',
    id: 'melcloud-odd',
    name: { en: 'melcloud-odd' },
    settings: [
      {
        children: [
          {
            id: 'orphan',
            label: { en: 'Orphan' },
            type: 'dropdown',
            values: [{ id: 'first', label: { en: 'First' } }],
          },
        ],
        label: { en: 'No group id' },
        type: 'group',
      },
    ],
  },
]

// `new`-able (arrows are not constructible): vitest instantiates the
// implementation when the mocked FacadeManager class is constructed.
const newMockFacadeManager =
  function newMockFacadeManager(): Classic.FacadeManager {
    return mock<Classic.FacadeManager>({
      getBuildings: mockFacadeManagerGetBuildings,
      getById: mockFacadeManagerGetById,
      getZones: mockFacadeManagerGetZones,
    })
  }

const newMockHomeFacadeManager =
  function newMockHomeFacadeManager(): Home.FacadeManager {
    return mock<Home.FacadeManager>({
      getBuilding: mockHomeFacadeManagerGetBuilding,
      getById: mockHomeFacadeManagerGetById,
      getZones: mockHomeFacadeManagerGetZones,
    })
  }

const setupMocks = (): void => {
  mockCreate.mockResolvedValue(mockApiInstance)
  mockHomeCreate.mockResolvedValue(mockHomeApiInstance)
  mockFacadeManagerConstructor.mockImplementation(newMockFacadeManager)
  mockHomeFacadeManagerConstructor.mockImplementation(newMockHomeFacadeManager)
  mockFacadeManagerGetBuildings.mockReturnValue([])
  mockHomeFacadeManagerGetZones.mockReturnValue([])
  mockGetLanguage.mockReturnValue('en')
  mockGetTimezone.mockReturnValue('Europe/Paris')
  mockTranslate.mockImplementation((key: string) => key)
  mockGetWidget.mockReturnValue({
    registerSettingAutocompleteListener: mockWidgetRegister,
  })
  mockGetActionCard.mockReturnValue({
    registerArgumentAutocompleteListener: mockActionRegisterAutocomplete,
    registerRunListener: mockActionRegisterRun,
  })
  mockGetConditionCard.mockReturnValue({
    registerArgumentAutocompleteListener: mockConditionRegisterAutocomplete,
    registerRunListener: mockConditionRegisterRun,
  })
}

const createApp = (): InstanceType<typeof MelCloudApp> => {
  const app = new MelCloudApp()
  // The mocked App base is a bare Function: give every instance the
  // log/error methods the boot marks rely on (tests override at will).
  Object.defineProperties(app, {
    error: { configurable: true, value: vi.fn<(...args: unknown[]) => void>() },
    homey: {
      configurable: true,
      value: {
        __: mockTranslate,
        api: { realtime: mockRealtime },
        clearTimeout: mockClearTimeout,
        clock: { getTimezone: mockGetTimezone },
        dashboards: { getWidget: mockGetWidget },
        drivers: { getDrivers: mockGetDrivers },
        flow: {
          getActionCard: mockGetActionCard,
          getConditionCard: mockGetConditionCard,
        },
        i18n: { getLanguage: mockGetLanguage },
        manifest: {
          drivers: mockManifestDrivers,
          flow: mockManifestFlow,
          version: '1.0.0',
        },
        notifications: { createNotification: mockCreateNotification },
        ready: mockHomeyReady,
        setTimeout: mockSetTimeout,
        settings: {
          get: mockSettingsGet,
          set: mockSettingsSet,
          unset: mockSettingsUnset,
        },
      },
      writable: false,
    },
    log: { configurable: true, value: vi.fn<(...args: unknown[]) => void>() },
  })
  return app
}

const initWithFacade = async (
  app: InstanceType<typeof MelCloudApp>,
  facade: Classic.BuildingFacade | Classic.ZoneFacade,
): Promise<void> => {
  mockFacadeManagerGetById.mockReturnValue(facade)
  await app.onInit()
}

const initWithDeviceFacade = async (
  app: InstanceType<typeof MelCloudApp>,
  method: string,
  mockData: unknown,
): Promise<void> => {
  mockFacadeManagerGetById.mockReturnValue(
    mock({
      [method]: vi
        .fn<() => Promise<Result<unknown>>>()
        .mockResolvedValue(ok(mockData)),
    }),
  )
  await app.onInit()
}

const initWithHomeDeviceFacade = async ({
  app,
  method,
  mockData,
  type = Home.DeviceType.Ata,
}: {
  app: InstanceType<typeof MelCloudApp>
  method: string
  mockData: unknown
  type?: Home.DeviceType
}): Promise<void> => {
  // The facade carries its own `type`: the typed routes gate on it.
  mockHomeFacadeManagerGetById.mockReturnValue(
    mock({
      [method]: vi
        .fn<() => Promise<Result<unknown>>>()
        .mockResolvedValue(ok(mockData)),
      type,
    }),
  )
  await app.onInit()
}

const createMockDriver = (
  devices: ClassicMELCloudDevice[],
  id = 'melcloud',
): {
  getDevices: ReturnType<typeof vi.fn>
  id: string
  ready: ReturnType<typeof vi.fn>
} => ({
  getDevices: vi.fn<() => ClassicMELCloudDevice[]>().mockReturnValue(devices),
  id,
  ready: vi.fn<() => Promise<void>>().mockResolvedValue(),
})

const setupDriver = (
  devices: ClassicMELCloudDevice[],
  id = 'melcloud',
): void => {
  mockGetDrivers.mockReturnValue({ [id]: createMockDriver(devices, id) })
}

const createClassicDevice = (
  overrides: Partial<ClassicMELCloudDevice> = {},
): ClassicMELCloudDevice =>
  mock<ClassicMELCloudDevice>({
    driver: { id: 'melcloud' },
    getSettings: vi.fn<() => Record<string, unknown>>().mockReturnValue({}),
    ...overrides,
  })

// The app's `log` is a bare `vi.fn` per instance: swap it for one the
// test holds, so the lines it asserts on are the ones this run wrote.
const spyOnLog = (
  app: InstanceType<typeof MelCloudApp>,
): ReturnType<typeof vi.fn<(...args: unknown[]) => void>> => {
  const logMock = vi.fn<(...args: unknown[]) => void>()
  Object.defineProperty(app, 'log', { configurable: true, value: logMock })
  return logMock
}

// The app's `error` the same way, for the failure lines a test asserts.
const spyOnError = (
  app: InstanceType<typeof MelCloudApp>,
): ReturnType<typeof vi.fn<(...args: unknown[]) => void>> => {
  const errorMock = vi.fn<(...args: unknown[]) => void>()
  Object.defineProperty(app, 'error', { configurable: true, value: errorMock })
  return errorMock
}

// The unit-count lines alone, the boot marks left aside.
const unitCountLines = (
  logMock: ReturnType<typeof vi.fn<(...args: unknown[]) => void>>,
): unknown[] =>
  logMock.mock.calls
    .map(([line]) => line)
    .filter((line) => typeof line === 'string' && line.startsWith('MELCloud '))

// The settings page's push, one per unit-count line written.
const accountUpdates = (): number =>
  mockRealtime.mock.calls.filter(([event]) => event === 'accountupdate').length

const setupWidgetListeners = (): {
  mockRegisterAta: ReturnType<typeof vi.fn>
  mockRegisterCharts: ReturnType<typeof vi.fn>
} => {
  const mockRegisterAta =
    vi.fn<(id: string, listener: (query: string) => unknown) => void>()
  const mockRegisterCharts =
    vi.fn<(id: string, listener: (query: string) => unknown) => void>()
  mockGetWidget.mockImplementation((widgetId: string) => ({
    registerSettingAutocompleteListener:
      widgetId === 'ata-group-setting' ? mockRegisterAta : mockRegisterCharts,
  }))
  return { mockRegisterAta, mockRegisterCharts }
}

// Mutations resolve void and throw UpdateRejectedError on a wire
// rejection (melcloud-api 45.0.0): `null` models the accepted write.
// The holiday windows the flow cards write are all stamped from one
// instant, so the suites that assert on them freeze the clock rather
// than each test wrapping its own spy in a try/finally.
const FIXED_NOW = '2026-07-19T08:30:00'

// "Disable shutdown from Homey" as each language's device settings
// label it.
const ALWAYS_ON_LABELS: Readonly<Record<string, string>> =
  settingsOptions.children.find(({ id }) => id === 'always_on')?.label ?? {}

const mockUpdateResult = (
  attributeErrors: Record<string, string[]> | null,
): ReturnType<typeof vi.fn> =>
  attributeErrors === null
    ? vi.fn<() => Promise<void>>().mockResolvedValue()
    : vi
        .fn<() => Promise<void>>()
        .mockRejectedValue(new UpdateRejectedError(attributeErrors))

// A Classic zone whose one paired member Homey may not switch off:
// answers the zone's group write, for the test to judge.
const initWithAlwaysOnMember = async (
  app: InstanceType<typeof MelCloudApp>,
  type: Classic.DeviceType,
): Promise<ReturnType<typeof vi.fn>> => {
  const updateGroupState = mockUpdateResult(null)
  setupDriver([
    mock<ClassicMELCloudDevice>({
      driver: { type },
      forgetWrites: vi.fn<() => void>(),
      id: 1,
      isAlwaysOn: true,
      getName: () => 'Salon',
    }),
  ])
  await initWithFacade(
    app,
    mock<Classic.BuildingFacade>({ devices: [{ id: 1 }], updateGroupState }),
  )
  return updateGroupState
}

// The merged-house write outcomes the naming table combines.
const classicApplied = (): ReturnType<typeof vi.fn> => mockUpdateResult(null)
const classicRefused = (): ReturnType<typeof vi.fn> =>
  mockUpdateResult({ temp: ['Invalid value'] })
const homeUnitsFailed = (): Error =>
  new AggregateError(
    [createTransportFailure(), createTransportFailure()],
    'Group update failed on members',
  )
const homeClocksFailed = (): Error =>
  new AggregateError(
    [createTransportFailure(), createTransportFailure()],
    'Holiday mode update failed on unit clocks',
  )
const BOTH_ACCOUNTS_FAILED =
  /^Group update failed on groups: MELCloud Classic: temp: Invalid value; MELCloud Home: fetch failed$/v

// A Classic building named "Maison", as both the tree and the flat
// Classic lists carry it.
const maisonZone = (id: number): Record<string, unknown> => ({
  areas: [],
  buildingName: 'Maison',
  devices: [],
  floors: [],
  id,
  level: 0,
  model: 'buildings',
  name: 'Maison',
})

// The Home building of that name, as the flat Home list carries it.
const homeMaison = {
  buildingName: 'Maison',
  id: 'b-1',
  level: 0,
  model: 'homeBuildings',
  name: 'Maison',
}

// The holiday action card's zone list, as its autocomplete answers it.
const listHolidayZones = (): unknown =>
  getMockCallArg<(query: string) => unknown>(
    mockActionRegisterAutocomplete,
    0,
    1,
  )('')

// A read answering `result`, the merged-house legs' double.
const mockRead = (result: Result<unknown>): ReturnType<typeof vi.fn> =>
  vi.fn<() => Promise<Result<unknown>>>().mockResolvedValue(result)

const initWithHolidayModeFacade = async (
  app: InstanceType<typeof MelCloudApp>,
  overrides: Partial<Record<keyof Classic.ZoneFacade, unknown>>,
): Promise<void> => {
  await initWithFacade(
    app,
    mock<Classic.ZoneFacade>({ name: 'Home', ...overrides }),
  )
}

// A holiday flow target as the run listeners receive it: a flat item whose
// `id` is the `${model}_${id}` option value the run listeners parse to route.
interface TestHolidayZone {
  id: string
}

const getActionRunListener = (): ((args: {
  duration: unknown
  zone: TestHolidayZone
}) => Promise<unknown>) => getMockCallArg(mockActionRegisterRun, 0, 0)

const getWithTimeRunListener = (): ((args: {
  duration: unknown
  time: unknown
  zone: TestHolidayZone
}) => Promise<unknown>) => getMockCallArg(mockActionRegisterRun, 1, 0)

const getFalseRunListener = (): ((args: {
  zone: TestHolidayZone
}) => Promise<unknown>) => getMockCallArg(mockActionRegisterRun, 2, 0)

// The single Home device the holiday autocomplete branch returns, as its run
// listener receives it: only the option value survives.
const homeHolidayZone = { id: 'homeDevices_guid-1' } as const

// Point the Home registry/facade at one ATA device so the Home holiday and
// frost paths resolve for `guid-1`.
// The picker tree now comes from the library; the app filters its leaves
// and suffixes them, so tests drive the manager's flat list directly.
const stubHomeZones = (
  devices: {
    buildingName: string
    id: string
    name: string
    deviceType?: 'ata' | 'atw'
  }[],
): void => {
  mockHomeFacadeManagerGetZones.mockReturnValue(
    devices.map(({ buildingName, deviceType = 'ata', id, name }) => ({
      buildingName,
      deviceType,
      id,
      level: 1,
      model: 'homeDevices',
      name,
    })),
  )
}

const stubHomeDevice = (facade: unknown): void => {
  mockHomeFacadeManagerGetById.mockReturnValue(facade)
}

// A Classic error-log page holding no entry, its window from March 1st.
const stubEmptyClassicErrorLog = (): void => {
  mockApiInstance.getErrorLog.mockResolvedValue(
    ok({
      entries: [],
      fromDate: '2026-03-01',
      nextFromDate: '2026-02-01',
      nextToDate: '2026-02-28',
    }),
  )
}

// The ATA routes gate on the facade's own `type`.
const setupHomeAtaFacade = (
  overrides: Partial<Record<keyof Home.DeviceAtaFacade, unknown>>,
): void => {
  mockHomeFacadeManagerGetById.mockReturnValue(
    mock<Home.DeviceAtaFacade>({ type: Home.DeviceType.Ata, ...overrides }),
  )
}

const getSyncCallbackFrom = (
  mockCreateFunction: ReturnType<typeof vi.fn>,
): SyncCallback =>
  getMockCallArg<{ events: { onSyncComplete: SyncCallback } }>(
    mockCreateFunction,
    0,
    0,
  ).events.onSyncComplete

const getSyncCallback = (): SyncCallback => getSyncCallbackFrom(mockCreate)

const getHomeSyncCallback = (): SyncCallback =>
  getSyncCallbackFrom(mockHomeCreate)

const createSyncDevice = (
  id: number,
  syncFromDevice = vi.fn<() => Promise<void>>().mockResolvedValue(),
): {
  device: ClassicMELCloudDevice
  syncFromDevice: ReturnType<typeof vi.fn>
} => ({
  device: mock<ClassicMELCloudDevice>({
    driver: { id: 'melcloud' },
    getSettings: vi.fn<() => Record<string, unknown>>().mockReturnValue({}),
    id,
    syncFromDevice,
  }),
  syncFromDevice,
})

// Every card lookup is followed by exactly one run-listener
// registration, so the lookup's index finds the card's listener.
const getRunListener = (
  getCardMock: typeof mockGetActionCard | typeof mockGetConditionCard,
  registerRunMock:
    typeof mockActionRegisterRun | typeof mockConditionRegisterRun,
  id: string,
): ((args: Record<string, unknown>) => unknown) =>
  getMockCallArg<(args: Record<string, unknown>) => unknown>(
    registerRunMock,
    getCardMock.mock.calls.findIndex(([cardId]) => cardId === id),
    0,
  )

const getRefresh = (): ((args: Record<string, unknown>) => unknown) =>
  getRunListener(mockGetActionCard, mockActionRegisterRun, 'refresh_action')

// A house both accounts list under one name, and the value its one
// entry carries.
const MERGED_VALUE = 'mergedBuildings_1_b_1'
const classicHouse = {
  areas: [],
  devices: [],
  floors: [],
  id: 1,
  level: 0,
  model: 'buildings',
  name: 'Domicile',
} satisfies Classic.BuildingZone
const homeHouse = {
  buildingName: 'Domicile',
  hasAta: true,
  hasAtw: false,
  id: 'b_1',
  level: 0,
  model: 'homeBuildings',
  name: 'Domicile',
} satisfies HomeBuildingZone

const setupHouse = ({
  classic = {},
  home = {},
  homeName = 'Domicile',
}: {
  classic?: Partial<Record<keyof Classic.BuildingFacade, unknown>>
  home?: Partial<Record<keyof Home.BuildingFacade, unknown>>
  homeName?: string
} = {}): void => {
  mockFacadeManagerGetBuildings.mockReturnValue([classicHouse])
  mockHomeFacadeManagerGetZones.mockReturnValue([
    { ...homeHouse, buildingName: homeName, name: homeName },
  ])
  mockFacadeManagerGetById.mockReturnValue(
    mock<Classic.BuildingFacade>({ devices: [{ id: 10 }], ...classic }),
  )
  mockHomeFacadeManagerGetBuilding.mockReturnValue(
    mock<Home.BuildingFacade>({ devices: [{ id: 'home-1' }], ...home }),
  )
}

// What makes a merged value one no pair matches any more.
const unknownHouses = [
  {
    description: 'a renamed building',
    value: MERGED_VALUE,
    setup: (): void => {
      setupHouse({ homeName: 'Villa' })
    },
  },
  {
    description: 'a signed-out account',
    value: MERGED_VALUE,
    setup: (): void => {
      setupHouse()
      mockHomeFacadeManagerGetZones.mockReturnValue([])
    },
  },
  {
    description: 'a second building of that name',
    value: MERGED_VALUE,
    setup: (): void => {
      setupHouse()
      mockFacadeManagerGetBuildings.mockReturnValue([
        classicHouse,
        { ...classicHouse, id: 2 },
      ])
    },
  },
  {
    description: 'another pair',
    value: 'mergedBuildings_1_b_2',
    setup: (): void => {
      setupHouse()
    },
  },
]

describe('melCloudApp', () => {
  let app: InstanceType<typeof MelCloudApp>

  beforeEach(() => {
    setupMocks()
    mockSettingsGet.mockReturnValue(null)
    mockGetDrivers.mockReturnValue({})
    mockFacadeManagerGetById.mockReturnValue(null)
    mockFacadeManagerGetZones.mockReturnValue([])
    mockApiInstance.fetch.mockResolvedValue([])
    mockApiInstance.isAuthenticated.mockReturnValue(true)
    mockApiInstance.registry.getDevices.mockReturnValue([])
    mockHomeApiInstance.fetch.mockResolvedValue([])
    mockHomeApiInstance.isAuthenticated.mockReturnValue(true)
    mockHomeFacadeManagerGetById.mockReturnValue(null)
    mockHomeRegistry.getDevices.mockReturnValue([])
    mockHomeRegistry.getDevicesByType.mockReturnValue([])
    app = createApp()
  })

  describe('initialization', () => {
    // A restart disconnects every open page before `onInit` ends, so
    // no realtime poke can reach one: the freshness guarantee is the
    // boot check and the foreground trigger, never an event from here.
    it('should emit no freshness poke at boot', async () => {
      await app.onInit()

      expect(mockRealtime.mock.calls.map(([event]) => event)).not.toContain(
        'webview_hashes_changed',
      )
    })

    it('should initialize the API and facade manager', async () => {
      await app.onInit()

      expect(mockCreate).toHaveBeenCalledWith(
        expect.objectContaining({
          abortSignal: expect.any(AbortSignal) as unknown,
          language: 'en',
          locale: 'en',
          shouldResumeSessionInBackground: true,
          timezone: 'Europe/Paris',
        }),
      )
      expect(mockHomeCreate).toHaveBeenCalledWith(
        expect.objectContaining({
          abortSignal: expect.any(AbortSignal) as unknown,
          logger: expect.objectContaining({
            error: expect.any(Function) as unknown,
            log: expect.any(Function) as unknown,
          }) as unknown,
          settingManager: expect.objectContaining({
            get: expect.any(Function) as unknown,
            set: expect.any(Function) as unknown,
          }) as unknown,
          shouldResumeSessionInBackground: true,
        }),
      )
      expect(Classic.FacadeManager).toHaveBeenCalledTimes(1)
    })

    it.each([
      ['classic', (): typeof mockCreate => mockCreate, 'melcloud'],
      ['home', (): typeof mockHomeCreate => mockHomeCreate, 'home-melcloud'],
    ])(
      'should turn a lost %s session into a Homey notification',
      async (api, getCreateMock, driverId) => {
        setupDriver([createClassicDevice()], driverId)
        await app.onInit()
        const { events } = getMockCallArg<{
          events: { onAuthenticationLost?: () => void }
        }>(getCreateMock(), 0, 0)

        events.onAuthenticationLost?.()
        // The notification is deferred through homey.setTimeout
        // (best-effort, off the event callstack): run the scheduled
        // callback to observe it.
        const scheduled = getMockCallArg<() => void>(
          mockSetTimeout,
          mockSetTimeout.mock.calls.length - 1,
          0,
        )
        scheduled()
        await settleDetached()

        expect(mockCreateNotification).toHaveBeenCalledWith({
          excerpt: `notifications.sessionExpired.${api}`,
        })
      },
    )

    // A settings page left open holds the account signed in, and nothing
    // but this push tells it otherwise: paired device or not, the page
    // shows the account either way.
    it.each([
      {
        api: 'classic',
        driverId: 'melcloud',
        hasPairedDevice: true,
        label: 'classic session',
        getCreateMock: (): typeof mockCreate => mockCreate,
      },
      {
        api: 'home',
        driverId: 'home-melcloud',
        hasPairedDevice: true,
        label: 'home session',
        getCreateMock: (): typeof mockHomeCreate => mockHomeCreate,
      },
      {
        api: 'classic',
        driverId: 'melcloud',
        hasPairedDevice: false,
        label: 'session no device is paired on',
        getCreateMock: (): typeof mockCreate => mockCreate,
      },
    ])(
      'should tell the settings page of a lost $label',
      async ({ api, driverId, getCreateMock, hasPairedDevice }) => {
        spyOnLog(app)
        setupDriver(hasPairedDevice ? [createClassicDevice()] : [], driverId)
        await app.onInit()
        const { events } = getMockCallArg<{
          events: { onAuthenticationLost?: () => void }
        }>(getCreateMock(), 0, 0)
        mockRealtime.mockClear()

        events.onAuthenticationLost?.()
        getMockCallArg<() => void>(
          mockSetTimeout,
          mockSetTimeout.mock.calls.length - 1,
          0,
        )()
        await settleDetached()

        expect(mockRealtime).toHaveBeenCalledWith('sessionlost', api)
      },
    )

    it.each([
      ['classic', (): typeof mockCreate => mockCreate, 'melcloud'],
      ['home', (): typeof mockHomeCreate => mockHomeCreate, 'home-melcloud'],
    ])(
      'should only log a lost %s session when the API has no paired device',
      async (api, getCreateMock, emptyDriverId) => {
        const logMock = spyOnLog(app)
        // A device paired on the OTHER API must not qualify, nor must a
        // device-less driver of the lost API.
        const otherDriverId =
          api === 'classic' ? 'home-melcloud' : 'melcloud_atw'
        mockGetDrivers.mockReturnValue({
          [emptyDriverId]: createMockDriver([], emptyDriverId),
          [otherDriverId]: createMockDriver(
            [createClassicDevice()],
            otherDriverId,
          ),
        })
        await app.onInit()
        const { events } = getMockCallArg<{
          events: { onAuthenticationLost?: () => void }
        }>(getCreateMock(), 0, 0)

        events.onAuthenticationLost?.()
        const scheduled = getMockCallArg<() => void>(
          mockSetTimeout,
          mockSetTimeout.mock.calls.length - 1,
          0,
        )
        scheduled()
        await settleDetached()

        expect(mockCreateNotification).not.toHaveBeenCalled()
        expect(logMock).toHaveBeenCalledWith(
          'Session lost on',
          api,
          'ignored: no paired device',
        )
      },
    )

    it.each([
      ['classic', (): typeof mockCreate => mockCreate, 'melcloud'],
      ['home', (): typeof mockHomeCreate => mockHomeCreate, 'home-melcloud'],
    ])(
      'should mirror a notified lost %s session with a signed-in-again notification',
      async (api, getCreateMock, driverId) => {
        setupDriver([createClassicDevice()], driverId)
        await app.onInit()
        const { events } = getMockCallArg<{
          events: {
            onAuthenticationLost?: () => void
            onAuthenticationRestored?: () => void
          }
        }>(getCreateMock(), 0, 0)

        events.onAuthenticationLost?.()
        getMockCallArg<() => void>(
          mockSetTimeout,
          mockSetTimeout.mock.calls.length - 1,
          0,
        )()
        await settleDetached()
        events.onAuthenticationRestored?.()
        getMockCallArg<() => void>(
          mockSetTimeout,
          mockSetTimeout.mock.calls.length - 1,
          0,
        )()
        await settleDetached()

        expect(mockCreateNotification).toHaveBeenLastCalledWith({
          excerpt: `notifications.sessionRestored.${api}`,
        })
      },
    )

    // The page dropped the account on the loss, whether or not that loss
    // earned a notification, so the recovery reaches it either way.
    it.each([
      {
        api: 'classic',
        devices: [createClassicDevice()],
        driverId: 'melcloud',
        label: 'classic session',
        getCreateMock: (): typeof mockCreate => mockCreate,
      },
      {
        api: 'home',
        devices: [createClassicDevice()],
        driverId: 'home-melcloud',
        label: 'home session',
        getCreateMock: (): typeof mockHomeCreate => mockHomeCreate,
      },
      {
        api: 'classic',
        devices: [],
        driverId: 'melcloud',
        label: 'session no device is paired on',
        getCreateMock: (): typeof mockCreate => mockCreate,
      },
    ])(
      'should tell the settings page of a restored $label',
      async ({ api, devices, driverId, getCreateMock }) => {
        spyOnLog(app)
        setupDriver(devices, driverId)
        await app.onInit()
        const { events } = getMockCallArg<{
          events: {
            onAuthenticationLost?: () => void
            onAuthenticationRestored?: () => void
          }
        }>(getCreateMock(), 0, 0)
        mockRealtime.mockClear()

        events.onAuthenticationLost?.()
        getMockCallArg<() => void>(
          mockSetTimeout,
          mockSetTimeout.mock.calls.length - 1,
          0,
        )()
        await settleDetached()
        events.onAuthenticationRestored?.()
        await settleDetached()

        expect(mockRealtime.mock.calls).toStrictEqual([
          ['sessionlost', api],
          ['sessionrestored', api],
        ])
      },
    )

    it('should not announce a recovery when the loss was never notified', async () => {
      setupDriver([createClassicDevice()], 'melcloud')
      await app.onInit()
      const { events } = getMockCallArg<{
        events: { onAuthenticationRestored?: () => void }
      }>(mockCreate, 0, 0)
      // `onInit` already schedules the changelog notification: only the
      // count staying flat proves the recovery scheduled nothing.
      const scheduledCalls = mockSetTimeout.mock.calls.length

      events.onAuthenticationRestored?.()

      expect(mockSetTimeout).toHaveBeenCalledTimes(scheduledCalls)
      expect(mockCreateNotification).not.toHaveBeenCalled()
    })

    it('should keep the recovery silent when the loss notification was gated off', async () => {
      spyOnLog(app)
      // A device-less driver: the loss is logged, never notified.
      setupDriver([], 'melcloud')
      await app.onInit()
      const { events } = getMockCallArg<{
        events: {
          onAuthenticationLost?: () => void
          onAuthenticationRestored?: () => void
        }
      }>(mockCreate, 0, 0)

      events.onAuthenticationLost?.()
      getMockCallArg<() => void>(
        mockSetTimeout,
        mockSetTimeout.mock.calls.length - 1,
        0,
      )()
      await settleDetached()
      const scheduledCalls = mockSetTimeout.mock.calls.length
      events.onAuthenticationRestored?.()

      expect(mockSetTimeout).toHaveBeenCalledTimes(scheduledCalls)
      expect(mockCreateNotification).not.toHaveBeenCalled()
    })

    it('should drop both notifications when the recovery outruns the deferred loss handler', async () => {
      setupDriver([createClassicDevice()], 'melcloud')
      await app.onInit()
      const { events } = getMockCallArg<{
        events: {
          onAuthenticationLost?: () => void
          onAuthenticationRestored?: () => void
        }
      }>(mockCreate, 0, 0)

      events.onAuthenticationLost?.()
      const parkedLoss = getMockCallArg<() => void>(
        mockSetTimeout,
        mockSetTimeout.mock.calls.length - 1,
        0,
      )
      // The session self-heals while the loss handler is still parked
      // (in the field: on `homey.ready()` during boot).
      events.onAuthenticationRestored?.()
      const scheduledCalls = mockSetTimeout.mock.calls.length
      mockRealtime.mockClear()
      parkedLoss()
      await settleDetached()

      expect(mockSetTimeout).toHaveBeenCalledTimes(scheduledCalls)
      expect(mockCreateNotification).not.toHaveBeenCalled()
      expect(mockRealtime).not.toHaveBeenCalled()
    })

    it('should keep the recovery silent when the loss notification failed to display', async () => {
      setupDriver([createClassicDevice()], 'melcloud')
      await app.onInit()
      const { events } = getMockCallArg<{
        events: {
          onAuthenticationLost?: () => void
          onAuthenticationRestored?: () => void
        }
      }>(mockCreate, 0, 0)
      mockCreateNotification.mockRejectedValueOnce(new Error('fail'))

      events.onAuthenticationLost?.()
      getMockCallArg<() => void>(
        mockSetTimeout,
        mockSetTimeout.mock.calls.length - 1,
        0,
      )()
      await settleDetached()
      const scheduledCalls = mockSetTimeout.mock.calls.length
      events.onAuthenticationRestored?.()

      expect(mockSetTimeout).toHaveBeenCalledTimes(scheduledCalls)
      expect(mockCreateNotification).toHaveBeenCalledTimes(1)
    })

    it('should not resurrect an episode when the recovery lands during the loss notification', async () => {
      setupDriver([createClassicDevice()], 'melcloud')
      await app.onInit()
      const { events } = getMockCallArg<{
        events: {
          onAuthenticationLost?: () => void
          onAuthenticationRestored?: () => void
        }
      }>(mockCreate, 0, 0)
      mockCreateNotification.mockImplementationOnce(async () => {
        await Promise.resolve()
        events.onAuthenticationRestored?.()
      })

      events.onAuthenticationLost?.()
      getMockCallArg<() => void>(
        mockSetTimeout,
        mockSetTimeout.mock.calls.length - 1,
        0,
      )()
      await settleDetached()
      const scheduledCalls = mockSetTimeout.mock.calls.length
      // A later recovery must find no episode to mirror either.
      events.onAuthenticationRestored?.()

      expect(mockSetTimeout).toHaveBeenCalledTimes(scheduledCalls)
      expect(mockCreateNotification).toHaveBeenCalledTimes(1)
    })

    it('should log the boot marks around init and readiness', async () => {
      await app.onInit()
      await settleDetached()

      expect(app.log).toHaveBeenCalledWith(
        'Boot: onInit after',
        expect.any(String),
        's',
      )
      expect(app.log).toHaveBeenCalledWith(
        'Boot: ready after',
        expect.any(String),
        's',
      )
    })

    it('should log a boot readiness tracking failure', async () => {
      mockHomeyReady.mockRejectedValueOnce(new Error('never ready'))
      await app.onInit()
      await settleDetached()

      expect(app.error).toHaveBeenCalledWith(
        'Boot readiness tracking failed:',
        expect.any(Error),
      )
    })

    it('should not fetch Home devices itself (the API create contract owns it)', async () => {
      await app.onInit()

      // Boot-time fetch + auto-sync arming live in melcloud-api's
      // `create()`, identically for both APIs: an app-side `list()`
      // would duplicate the fetch when authenticated and, for a
      // Classic-only user, 401 on every rescheduled cycle.
      expect(mockHomeApiInstance.list).not.toHaveBeenCalled()
    })

    it('should pass logger callbacks that delegate to app.log and app.error', async () => {
      const logMock = vi.fn<(...args: unknown[]) => void>()
      const errorMock = vi.fn<(...args: unknown[]) => void>()
      Object.defineProperties(app, {
        error: { configurable: true, value: errorMock },
        log: { configurable: true, value: logMock },
      })
      await app.onInit()

      const { logger } = getMockCallArg<{
        logger: {
          error: (...args: unknown[]) => void
          log: (...args: unknown[]) => void
        }
      }>(mockCreate, 0, 0)
      logger.log('test log')
      logger.error('test error')

      expect(logMock).toHaveBeenCalledWith('test log')
      expect(errorMock).toHaveBeenCalledWith('test error')
    })

    it('should create notification when version differs', async () => {
      mockSettingsGet.mockReturnValue('0.9.0')

      await app.onInit()

      expect(mockSetTimeout).toHaveBeenCalledTimes(1)
    })

    it('should not create notification when version matches', async () => {
      mockSettingsGet.mockReturnValue('1.0.0')

      await app.onInit()

      expect(mockSetTimeout).not.toHaveBeenCalled()
    })

    it('should register widget listeners', async () => {
      await app.onInit()

      expect(mockGetWidget).toHaveBeenCalledWith('ata-group-setting')
      expect(mockGetWidget).toHaveBeenCalledWith('charts')
      expect(mockWidgetRegister).toHaveBeenCalledTimes(2)
    })
  })

  describe('uninitialization', () => {
    it('should clear sync', async () => {
      await app.onInit()
      await app.onUninit()

      expect(mockApiInstance.clearSync).toHaveBeenCalledTimes(1)
      expect(mockHomeApiInstance.clearSync).toHaveBeenCalledTimes(1)
    })

    it('should abort the shutdown signal shared with the API clients', async () => {
      await app.onInit()
      const signal = getMockCallArg<{ abortSignal: AbortSignal }>(
        mockCreate,
        0,
        0,
      ).abortSignal

      expect(signal.aborted).toBe(false)

      await app.onUninit()

      expect(signal.aborted).toBe(true)
    })
  })

  describe('ata capabilities', () => {
    it('should return localized capability configs', async () => {
      await app.onInit()
      const capabilities = app.getClassicAtaCapabilities()

      expect(capabilities).toBeInstanceOf(Array)
      expect(capabilities.length).toBeGreaterThan(0)

      const [firstCapability] = capabilities

      expect(firstCapability).toBeDefined()

      const [firstKey, firstOptions] = firstCapability ?? ['', {}]

      expect(firstKey).toBe('Power')
      expect(firstOptions).toHaveProperty('title')
      expect(firstOptions).toHaveProperty('type')
    })

    it('should carry the declared numeric grid to the widget', async () => {
      await app.onInit()
      const capabilities = app.getClassicAtaCapabilities()
      const [, temperature] =
        capabilities.find(([key]) => key === 'SetTemperature') ?? []
      const [, power] = capabilities.find(([key]) => key === 'Power') ?? []

      // The picker reads its grid at the source: the manifest narrows
      // the bounds, and the step is the capability's own stated one —
      // neither is written here.
      expect(temperature).toMatchObject({ max: 31, min: 10, step: 0.5 })
      // A capability with no numeric grid carries none.
      expect(power).not.toHaveProperty('step')
      expect(power).not.toHaveProperty('min')
      expect(power).not.toHaveProperty('max')
    })

    it('should filter out off mode from thermostat values', async () => {
      await app.onInit()
      const capabilities = app.getClassicAtaCapabilities()
      const [, operationModeOptions] =
        capabilities.find(([key]) => key === 'OperationMode') ?? []

      expect(operationModeOptions).toBeDefined()
      expect(
        operationModeOptions?.values?.find((value) => value.id === 'off'),
      ).toBeUndefined()
    })

    it('should keep value ids absent from the wire enum unmapped', async () => {
      await app.onInit()
      const capabilities = app.getClassicAtaCapabilities()
      const [, operationModeOptions] =
        capabilities.find(([key]) => key === 'OperationMode') ?? []

      expect(
        operationModeOptions?.values?.find((value) => value.id === 'eco'),
      ).toBeDefined()
    })

    // The manifest narrows the vendored definition; a driver entry that
    // declares no mode list leaves the vendored modes in place rather
    // than an empty picker, `off` dropped from that list too and the
    // ids mapped onto the Classic wire numbers like any other.
    it('should serve the vendored modes minus off when the manifest declares none', async () => {
      const [melcloudDriver] = mockManifestDrivers
      Object.defineProperty(app.homey, 'manifest', {
        configurable: true,
        value: {
          drivers: [{ ...melcloudDriver, capabilitiesOptions: {} }],
          flow: mockManifestFlow,
          version: '1.0.0',
        },
      })
      await app.onInit()
      const [, operationModeOptions] =
        app
          .getClassicAtaCapabilities()
          .find(([key]) => key === 'OperationMode') ?? []

      expect(operationModeOptions?.values?.map(({ id }) => id)).toStrictEqual([
        '8',
        '1',
        '3',
      ])
    })
  })

  describe('target ata modes', () => {
    it('should ask the classic zone facade for powered member modes', async () => {
      const getMemberOperationModes = vi
        .fn<() => Classic.OperationMode[]>()
        .mockReturnValue([
          Classic.OperationMode.cool,
          Classic.OperationMode.heat,
        ])
      await initWithFacade(
        app,
        mock<Classic.ZoneFacade>({ getMemberOperationModes }),
      )

      expect(app.getTargetAtaModes('buildings_1')).toStrictEqual([
        Classic.OperationMode.cool,
        Classic.OperationMode.heat,
      ])
      expect(getMemberOperationModes).toHaveBeenCalledWith({
        poweredOnly: true,
      })
    })

    it('should reject an invalid classic zone type', async () => {
      await app.onInit()

      expect(() => app.getTargetAtaModes('constructor_1')).toThrow(RangeError)
    })
  })

  describe('target ata state', () => {
    it('should delegate to facade getGroup', async () => {
      const mockGroupState = mock<Classic.GroupState>()
      const mockFacade = mock<Classic.BuildingFacade>({
        getGroup: vi
          .fn<() => Promise<Result<Classic.GroupState>>>()
          .mockResolvedValue(ok(mockGroupState)),
      })
      await initWithFacade(app, mockFacade)

      const groupState = await app.getTargetAtaState('buildings_1')

      expect(groupState).toBe(mockGroupState)
    })

    it('should treat a single ata device as a group of one', async () => {
      // Models the group surface the ATA device facade gains with the
      // melcloud-api device-as-group-of-one contract this feature tracks.
      type ClassicAtaDeviceGroupFacade = Classic.DeviceFacade<
        typeof Classic.DeviceType.Ata
      > &
        Pick<Classic.ZoneFacade, 'getGroup' | 'updateGroupState'>

      const mockGroupState = mock<Classic.GroupState>()
      const mockFacade = mock<ClassicAtaDeviceGroupFacade>({
        getGroup: vi
          .fn<() => Promise<Result<Classic.GroupState>>>()
          .mockResolvedValue(ok(mockGroupState)),
        type: Classic.DeviceType.Ata,
      })
      mockFacadeManagerGetById.mockReturnValue(mockFacade)
      await app.onInit()

      const groupState = await app.getTargetAtaState('devices_1')

      expect(groupState).toBe(mockGroupState)
      expect(mockFacadeManagerGetById).toHaveBeenCalledWith('devices', 1)
    })

    it('should reject a non-ata device as group target', async () => {
      mockFacadeManagerGetById.mockReturnValue(
        mock<Classic.DeviceFacade<typeof Classic.DeviceType.Atw>>({
          type: Classic.DeviceType.Atw,
        }),
      )
      await app.onInit()

      await expect(app.getTargetAtaState('devices_1')).rejects.toThrow(
        'errors.deviceNotFound',
      )
    })
  })

  describe('device settings retrieval', () => {
    it('should aggregate device settings', async () => {
      setupDriver([
        createClassicDevice({
          getSettings: vi
            .fn<() => Record<string, unknown>>()
            .mockReturnValue({ always_on: true }),
        }),
        createClassicDevice({
          getSettings: vi
            .fn<() => Record<string, unknown>>()
            .mockReturnValue({ always_on: true }),
        }),
      ])
      await app.onInit()

      const deviceSettings = app.getDeviceSettings()

      expect(deviceSettings.melcloud?.always_on).toBe(true)
    })

    it('should set to null when settings differ between devices', async () => {
      setupDriver([
        createClassicDevice({
          getSettings: vi
            .fn<() => Record<string, unknown>>()
            .mockReturnValue({ always_on: true }),
        }),
        createClassicDevice({
          getSettings: vi
            .fn<() => Record<string, unknown>>()
            .mockReturnValue({ always_on: false }),
        }),
      ])
      await app.onInit()

      const deviceSettings = app.getDeviceSettings()

      expect(deviceSettings.melcloud?.always_on).toBeNull()
    })

    it('should keep folding the settings after an earlier conflict', async () => {
      setupDriver([
        createClassicDevice({
          getSettings: vi
            .fn<() => Record<string, unknown>>()
            .mockReturnValue({ always_on: true, max_power: 30 }),
        }),
        createClassicDevice({
          getSettings: vi
            .fn<() => Record<string, unknown>>()
            .mockReturnValue({ always_on: false, max_power: 50 }),
        }),
      ])
      await app.onInit()

      const deviceSettings = app.getDeviceSettings()

      expect(deviceSettings.melcloud?.always_on).toBeNull()
      expect(deviceSettings.melcloud?.max_power).toBeNull()
    })
  })

  describe('driver settings retrieval', () => {
    it('should return driver settings grouped by ID', async () => {
      await app.onInit()

      const driverSettings = app.getDriverSettings()

      expect(driverSettings).toBeDefined()
      expect(driverSettings.group1).toBeInstanceOf(Array)
    })

    it('should use language-specific labels', async () => {
      mockGetLanguage.mockReturnValue('nl')
      app = createApp()
      await app.onInit()

      const { group1: settings } = app.getDriverSettings()

      expect(settings?.[0]?.groupLabel).toBe('Groep 1')
      expect(settings?.[0]?.title).toBe('Instelling 1')
    })

    it('should fall back to English group and setting labels', async () => {
      mockGetLanguage.mockReturnValue('fr')
      app = createApp()
      await app.onInit()

      const { group1 = [] } = app.getDriverSettings()
      const [setting] = group1

      expect(setting?.groupLabel).toBe('Group 1')
      expect(setting?.title).toBe('Setting 1')
    })

    it('should fall back to English login labels and keep plain placeholders', async () => {
      mockGetLanguage.mockReturnValue('fr')
      app = createApp()
      await app.onInit()

      const { login = [] } = app.getDriverSettings()
      const [password, username] = login

      expect(password?.title).toBe('Password')
      expect(password?.placeholder).toBe('Your password')
      expect(username?.title).toBe('Email')
      expect(username?.placeholder).toBe('Your email')
    })

    it('should fall back to English value labels and capability titles', async () => {
      mockGetLanguage.mockReturnValue('fr')
      app = createApp()
      await app.onInit()

      const [orphan] = app.getDriverSettings()['melcloud-odd'] ?? []

      expect(orphan?.values?.[0]?.label).toBe('First')
      expect(app.getClassicAtaCapabilities().length).toBeGreaterThan(0)
    })

    it('should group settings without a group ID under the driver ID', async () => {
      await app.onInit()

      const driverSettings = app.getDriverSettings()

      expect(driverSettings['melcloud-odd']?.[0]?.id).toBe('orphan')
      expect(driverSettings['melcloud-odd']?.[0]?.groupLabel).toBe(
        'No group id',
      )
    })
  })

  describe('error retrieval', () => {
    const homeAtaDevice = {
      id: 'home-1',
      name: 'Studeerkamer',
      type: Home.DeviceType.Ata,
    }

    // Entries arrive with the library's `atEpochMs` (derived from the
    // instant-form `at` here; pass `null` explicitly for a stamp the
    // wire could not say). Answers the unit's log read, to count them.
    const stubHomeAtaDevice = (
      entries: {
        at: string
        deviceId: string
        atEpochMs?: number | null
        code?: string
        message?: string
      }[],
    ): Mock<() => Promise<unknown>> => {
      const getErrorLog = vi
        .fn<() => Promise<unknown>>()
        .mockResolvedValue(
          ok(
            entries.map((entry) => ({
              atEpochMs: Temporal.Instant.from(entry.at).epochMilliseconds,
              ...entry,
            })),
          ),
        )
      mockHomeRegistry.getDevices.mockReturnValue([homeAtaDevice])
      mockHomeFacadeManagerGetById.mockReturnValue({
        getErrorLog,
        type: Home.DeviceType.Ata,
      })
      return getErrorLog
    }

    // A unit answers its whole log, so the older windows only filter the
    // one the newest window read; asking for the newest again reads anew.
    it('should read each Home log once for the windows after the newest', async () => {
      stubEmptyClassicErrorLog()
      const getErrorLog = stubHomeAtaDevice([
        { at: '2026-03-20T10:00:00Z', deviceId: 'guid-1', message: 'Recent' },
        { at: '2026-03-10T10:00:00Z', deviceId: 'guid-1', message: 'Older' },
      ])
      await app.onInit()

      const newest = await app.getErrorLog(mock<Classic.ErrorLogQuery>())
      const older = await app.getErrorLog(
        mock<Classic.ErrorLogQuery>({ to: '2026-03-14' }),
      )

      expect(newest.errors.map(({ error }) => error)).toStrictEqual([
        'Recent',
        'Older',
      ])
      expect(older.errors.map(({ error }) => error)).toStrictEqual(['Older'])
      expect(getErrorLog).toHaveBeenCalledTimes(1)

      await app.getErrorLog(mock<Classic.ErrorLogQuery>({ to: '' }))

      expect(getErrorLog).toHaveBeenCalledTimes(2)
    })

    // A failed read keeps nothing: the next window asks the unit again,
    // and keeps the log it then gets.
    it('should read a failed Home log again with the next window', async () => {
      stubEmptyClassicErrorLog()
      const getErrorLog = stubHomeAtaDevice([
        { at: '2026-03-10T10:00:00Z', deviceId: 'guid-1', message: 'Older' },
      ])
      getErrorLog.mockResolvedValueOnce(
        err({ cause: createTransportFailure(), kind: 'network' }),
      )
      await app.onInit()

      const newest = await app.getErrorLog(mock<Classic.ErrorLogQuery>())
      const older = await app.getErrorLog(
        mock<Classic.ErrorLogQuery>({ to: '2026-03-14' }),
      )
      await app.getErrorLog(mock<Classic.ErrorLogQuery>({ to: '2026-03-12' }))

      expect(newest.errors).toStrictEqual([])
      expect(older.errors.map(({ error }) => error)).toStrictEqual(['Older'])
      expect(getErrorLog).toHaveBeenCalledTimes(2)
    })

    it('should merge Home errors chronologically into the Classic window', async () => {
      mockApiInstance.getErrorLog.mockResolvedValue(
        ok({
          entries: [
            {
              at: '2026-03-28T14:30:00.000Z',
              atEpochMs: Temporal.Instant.from('2026-03-28T14:30:00.000Z')
                .epochMilliseconds,
              deviceId: 42,
              message: 'test',
            },
          ],
          fromDate: '2026-03-01',
          nextFromDate: '2026-03-15',
          nextToDate: '2026-03-31',
        }),
      )
      mockApiInstance.registry.devices.getById.mockReturnValue({
        name: 'Living Room',
      })
      stubHomeAtaDevice([
        {
          at: '2026-03-20T10:00:00Z',
          code: 'E101',
          deviceId: 'guid-1',
          message: 'Sensor failure',
        },
        { at: '2026-03-25T08:00:00Z', code: 'E202', deviceId: 'guid-1' },
        {
          at: '2026-02-15T10:00:00Z',
          code: 'E303',
          deviceId: 'guid-1',
          message: 'Too old',
        },
      ])
      await app.onInit()

      const errorLog = await app.getErrorLog(mock<Classic.ErrorLogQuery>())

      expect(errorLog.errors.map(({ error }) => error)).toStrictEqual([
        'test',
        'E202',
        'Sensor failure',
      ])
      expect(errorLog.errors[1]?.device).toBe('Studeerkamer')
    })

    it('renders an empty text for a Home entry with neither message nor code', async () => {
      mockApiInstance.getErrorLog.mockResolvedValue(
        ok({
          entries: [],
          fromDate: '2026-03-01',
          nextFromDate: '2026-03-15',
          nextToDate: '2026-03-31',
        }),
      )
      stubHomeAtaDevice([{ at: '2026-03-20T10:00:00Z', deviceId: 'guid-1' }])
      await app.onInit()

      const errorLog = await app.getErrorLog(mock<Classic.ErrorLogQuery>())

      expect(errorLog.errors[0]?.error).toBe('')
    })

    it('should show an em dash for sentinel dates and sink them last', async () => {
      mockApiInstance.getErrorLog.mockResolvedValue(
        ok({
          entries: [
            {
              at: '0001-01-01T00:09:00',
              atEpochMs: null,
              deviceId: 42,
              message: 'Unknown Error',
            },
            {
              at: '2026-03-28T14:30:00.000Z',
              atEpochMs: Temporal.Instant.from('2026-03-28T14:30:00.000Z')
                .epochMilliseconds,
              deviceId: 42,
              message: 'test',
            },
          ],
          fromDate: '2026-03-01',
          nextFromDate: '2026-03-15',
          nextToDate: '2026-03-31',
        }),
      )
      mockApiInstance.registry.devices.getById.mockReturnValue({
        name: 'Hydrobox',
      })
      await app.onInit()

      const errorLog = await app.getErrorLog(mock<Classic.ErrorLogQuery>())

      expect(errorLog.errors[0]?.date).not.toBe('—')
      expect(errorLog.errors[1]?.date).toBe('—')
      expect(errorLog.errors[1]?.error).toBe('Unknown Error')
    })

    // A Home entry the wire could not stamp cannot be judged against a
    // dated window: it rides the open-ended newest page only — shown
    // once, dated with the em dash, sunk to the end.
    it('should sink an instantless Home entry to the end of the open-ended page', async () => {
      mockApiInstance.getErrorLog.mockResolvedValue(
        ok({
          entries: [],
          fromDate: '2026-03-01',
          nextFromDate: '2026-03-15',
          nextToDate: '2026-03-31',
        }),
      )
      stubHomeAtaDevice([
        {
          at: '2026-03-05T10:00:00Z',
          atEpochMs: null,
          code: 'E404',
          deviceId: 'guid-1',
          message: 'Unstamped failure',
        },
        {
          at: '2026-03-20T10:00:00Z',
          code: 'E101',
          deviceId: 'guid-1',
          message: 'Sensor failure',
        },
      ])
      await app.onInit()

      const errorLog = await app.getErrorLog(mock<Classic.ErrorLogQuery>())

      expect(errorLog.errors.map(({ error }) => error)).toStrictEqual([
        'Sensor failure',
        'Unstamped failure',
      ])
      expect(errorLog.errors[1]?.date).toBe('—')
    })

    it('should exclude an instantless Home entry from a dated page', async () => {
      mockApiInstance.getErrorLog.mockResolvedValue(
        ok({
          entries: [],
          fromDate: '2026-03-01',
          nextFromDate: '2026-03-15',
          nextToDate: '2026-03-31',
        }),
      )
      stubHomeAtaDevice([
        {
          at: '2026-03-05T10:00:00Z',
          atEpochMs: null,
          code: 'E404',
          deviceId: 'guid-1',
          message: 'Unstamped failure',
        },
      ])
      await app.onInit()

      const errorLog = await app.getErrorLog(
        mock<Classic.ErrorLogQuery>({ to: '2026-03-31' }),
      )

      expect(errorLog.errors).toStrictEqual([])
    })

    // A page's days are the Homey's, never the host process's: an error
    // logged at one in the morning on 1 March in Auckland opens that
    // page, while UTC and Paris still read 28 February.
    it('should read the day of a Home entry in the Homey time zone', async () => {
      mockGetTimezone.mockReturnValue('Pacific/Auckland')
      stubEmptyClassicErrorLog()
      stubHomeAtaDevice([
        {
          at: '2026-02-28T12:00:00Z',
          deviceId: 'guid-1',
          message: 'First of the month',
        },
      ])
      await app.onInit()

      const errorLog = await app.getErrorLog(mock<Classic.ErrorLogQuery>())

      expect(errorLog.errors.map(({ error }) => error)).toStrictEqual([
        'First of the month',
      ])
    })

    // A row is dated as the Homey reads the entry's moment, in its
    // language and its time zone, to the minute: 14:30 UTC on the 28th
    // is 03:30 on the 29th in Auckland.
    it('should date a row in the Homey language and time zone', async () => {
      mockGetLanguage.mockReturnValue('fr')
      mockGetTimezone.mockReturnValue('Pacific/Auckland')
      stubEmptyClassicErrorLog()
      stubHomeAtaDevice([
        { at: '2026-03-28T14:30:00Z', deviceId: 'guid-1', message: 'Dated' },
      ])
      await app.onInit()

      const errorLog = await app.getErrorLog(mock<Classic.ErrorLogQuery>())

      expect(errorLog.errors[0]?.date).toMatch(/^29 mars 2026\D+03:30$/v)
    })

    // One Classic entry and a Home unit whose error log fails: the log
    // keeps the entry, and the failure line names the unit by its id —
    // the SDK's own convention, never the name — and the failure the
    // SDK's `logFailure` way: ONE line naming the cause chain of a
    // failure the SDK has a class for, the descriptor itself (a small
    // object, no stack) for the two the SDK answers without one.
    const stubFailingHomeErrorLog = (failure: ApiRequestError): void => {
      mockApiInstance.getErrorLog.mockResolvedValue(
        ok({
          entries: [
            {
              at: '2026-03-28T14:30:00.000Z',
              atEpochMs: Temporal.Instant.from('2026-03-28T14:30:00.000Z')
                .epochMilliseconds,
              deviceId: 42,
              message: 'test',
            },
          ],
          fromDate: '2026-03-01',
          nextFromDate: '2026-03-15',
          nextToDate: '2026-03-31',
        }),
      )
      mockApiInstance.registry.devices.getById.mockReturnValue({
        name: 'Living Room',
      })
      mockHomeRegistry.getDevices.mockReturnValue([homeAtaDevice])
      mockHomeFacadeManagerGetById.mockReturnValue({
        getErrorLog: vi
          .fn<() => Promise<unknown>>()
          .mockResolvedValue(err(failure)),
        type: Home.DeviceType.Ata,
      })
    }

    it('should keep the log and name a classified Home failure on one line', async () => {
      stubFailingHomeErrorLog({
        cause: createTransportFailure(),
        kind: 'network',
      })
      const errorSpy = vi.fn<(...args: unknown[]) => void>()
      await app.onInit()
      Object.defineProperty(app, 'error', {
        configurable: true,
        value: errorSpy,
      })

      const errorLog = await app.getErrorLog(mock<Classic.ErrorLogQuery>())

      expect(errorLog.errors).toHaveLength(1)
      expect(errorSpy).toHaveBeenCalledWith(
        `Home error log fetch failed for unit home-1: ${TRANSPORT_FAILURE_CHAIN}`,
      )
    })

    it('should keep the log and the descriptor when a Home unit is not found', async () => {
      stubFailingHomeErrorLog({ entityId: 'home-1', kind: 'not-found' })
      const errorSpy = vi.fn<(...args: unknown[]) => void>()
      await app.onInit()
      Object.defineProperty(app, 'error', {
        configurable: true,
        value: errorSpy,
      })

      const errorLog = await app.getErrorLog(mock<Classic.ErrorLogQuery>())

      expect(errorLog.errors).toHaveLength(1)
      expect(errorSpy).toHaveBeenCalledWith(
        'Home error log fetch failed for unit home-1:',
        { entityId: 'home-1', kind: 'not-found' },
      )
    })

    // The window tiling itself is melcloud-api's (resolveErrorLogWindow,
    // kernel-pinned there since 50.0.0); what belongs here is the wiring:
    // signed out, the app skips the Classic fetch, filters the Home
    // entries into the queried window and keeps the paging fields.
    it('should serve a synthetic window with Home errors when Classic is signed out', async () => {
      mockApiInstance.isAuthenticated.mockReturnValue(false)
      stubHomeAtaDevice([
        {
          at: '2026-03-15T10:00:00Z',
          code: 'E101',
          deviceId: 'guid-1',
          message: 'Sensor failure',
        },
      ])
      await app.onInit()

      const errorLog = await app.getErrorLog(
        mock<Classic.ErrorLogQuery>({ period: 29, to: '2026-03-31' }),
      )

      expect(mockApiInstance.getErrorLog).not.toHaveBeenCalled()
      expect(errorLog.errors.map(({ device }) => device)).toStrictEqual([
        'Studeerkamer',
      ])
      expect(errorLog.nextToDate).toMatch(/^\d{4}-\d{2}-\d{2}$/v)
      expect(errorLog.nextFromDate).toMatch(/^\d{4}-\d{2}-\d{2}$/v)
    })

    // An empty `to` is the webview's "no upper bound": the window stays
    // open-ended and the synthetic page still carries its paging fields.
    it('should serve an open-ended synthetic window for an empty upper bound', async () => {
      mockApiInstance.isAuthenticated.mockReturnValue(false)
      await app.onInit()

      const errorLog = await app.getErrorLog(
        mock<Classic.ErrorLogQuery>({ to: '' }),
      )

      expect(mockApiInstance.getErrorLog).not.toHaveBeenCalled()
      expect(errorLog.errors).toStrictEqual([])
      expect(errorLog.nextToDate).toMatch(/^\d{4}-\d{2}-\d{2}$/v)
    })

    it('should format dates and resolve device names from api error log', async () => {
      const deviceName = 'Living Room'
      mockApiInstance.getErrorLog.mockResolvedValue(
        ok({
          entries: [
            {
              at: '2026-03-28T14:30:00.000Z',
              atEpochMs: Temporal.Instant.from('2026-03-28T14:30:00.000Z')
                .epochMilliseconds,
              deviceId: 42,
              message: 'test',
            },
          ],
          fromDate: '2026-03-01',
          nextFromDate: '2026-03-15',
          nextToDate: '2026-03-31',
        }),
      )
      mockApiInstance.registry.devices.getById.mockReturnValue({
        name: deviceName,
      })
      await app.onInit()

      const query = mock<Classic.ErrorLogQuery>()
      const errorLog = await app.getErrorLog(query)

      expect(mockApiInstance.getErrorLog).toHaveBeenCalledWith(query)
      expect(errorLog).toStrictEqual({
        errors: [
          {
            date: expect.not.stringContaining('2026-03-28T') as unknown,
            device: deviceName,
            error: 'test',
          },
        ],
        // The short month the page's date field shows.
        fromDateHuman: 'Mar 1, 2026',
        nextFromDate: '2026-03-15',
        nextToDate: '2026-03-31',
      })
    })

    it('should fall back to empty device name when device is not in registry', async () => {
      mockApiInstance.getErrorLog.mockResolvedValue(
        ok({
          entries: [
            {
              at: '2026-03-28T14:30:00',
              atEpochMs: Temporal.ZonedDateTime.from(
                '2026-03-28T14:30:00[Europe/Paris]',
              ).epochMilliseconds,
              deviceId: 999,
              message: 'test',
            },
          ],
          fromDate: '2026-03-01',
          nextFromDate: '2026-03-15',
          nextToDate: '2026-03-31',
        }),
      )
      mockApiInstance.registry.devices.getById.mockReset()
      await app.onInit()

      const query = mock<Classic.ErrorLogQuery>()
      const errorLog = await app.getErrorLog(query)

      expect(errorLog.errors[0]?.device).toBe('')
    })
  })

  describe('classic building retrieval', () => {
    it('should read the whole building tree from the facade manager', async () => {
      const buildings = [mock<Classic.BuildingZone>({ id: 1, name: 'Home' })]
      mockFacadeManagerGetBuildings.mockReturnValue(buildings)
      await app.onInit()

      expect(app.getClassicBuildings()).toBe(buildings)
      expect(mockFacadeManagerGetBuildings).toHaveBeenCalledWith({
        type: undefined,
      })
    })

    it('should narrow the tree to one device type', async () => {
      mockFacadeManagerGetBuildings.mockReturnValue([])
      await app.onInit()

      app.getClassicBuildings(Classic.DeviceType.Ata)

      expect(mockFacadeManagerGetBuildings).toHaveBeenCalledWith({
        type: Classic.DeviceType.Ata,
      })
    })
  })

  describe('facade retrieval', () => {
    it('should return facade for a valid zone', async () => {
      const mockFacade = mock<Classic.BuildingFacade>()
      mockFacadeManagerGetById.mockReturnValue(mockFacade)
      await app.onInit()

      const facade = app.getClassicFacade('buildings', '1')

      expect(facade).toBe(mockFacade)
      expect(mockFacadeManagerGetById).toHaveBeenCalledWith('buildings', 1)
    })

    it('should throw for zone not found', async () => {
      await app.onInit()

      expect(() => app.getClassicFacade('buildings', '999')).toThrow(
        'errors.zoneNotFound',
      )
      expect(mockTranslate).toHaveBeenCalledWith('errors.zoneNotFound')
    })

    it('should throw with device error for device type', async () => {
      await app.onInit()

      expect(() => app.getClassicFacade('devices', '999')).toThrow(
        'errors.deviceNotFound',
      )
      expect(mockTranslate).toHaveBeenCalledWith('errors.deviceNotFound')
    })
  })

  // The devices' arbiter for a failed facade lookup: a registry no sync
  // has filled is the boot race, a listed one — empty included — the
  // account's own answer.
  describe('registry listing', () => {
    it('should read a registry no sync has filled as unlisted', async () => {
      mockApiInstance.registry.getDevices.mockReturnValue([{ id: 1 }])
      await app.onInit()

      expect(app.isRegistryListed('classic')).toBe(false)
      expect(app.isRegistryListed('home')).toBe(false)
    })

    it('should list each account on its own sync only', async () => {
      await app.onInit()
      await getSyncCallback()()

      expect(app.isRegistryListed('classic')).toBe(true)
      expect(app.isRegistryListed('home')).toBe(false)

      await getHomeSyncCallback()()

      expect(app.isRegistryListed('home')).toBe(true)
    })

    // A sign-out wipes the registry and a sign-in replaces it. Since
    // melcloud-api 63.0.0 a Home client reads signed in as soon as a
    // sign-in stores its tokens, before that sign-in's listing lands:
    // the session's own reading no longer covers the window, so the
    // listing the account last gave is forgotten when either begins.
    it.each(['classic', 'home'] as const)(
      'should forget the %s listing until the next sync lists it again',
      async (api) => {
        await app.onInit()
        await getSyncCallback()()
        await getHomeSyncCallback()()

        app.forgetListing(api)

        expect(app.isRegistryListed(api)).toBe(false)
        expect(app.isAccountEmpty(api)).toBe(false)

        await (api === 'classic' ? getSyncCallback : getHomeSyncCallback)()()

        expect(app.isRegistryListed(api)).toBe(true)
      },
    )

    // A logout wipes the registry, and a cycle it raced still notifies
    // over the wiped one: the session decides, at call time.
    it('should read a signed-out account as unlisted', async () => {
      await app.onInit()
      await getSyncCallback()()
      mockApiInstance.isAuthenticated.mockReturnValue(false)

      expect(app.isRegistryListed('classic')).toBe(false)
    })
  })

  describe('empty account', () => {
    it('should read a listed registry holding no unit as empty', async () => {
      mockHomeRegistry.getDevices.mockReturnValue([{ id: 'device-1' }])
      await app.onInit()
      await getSyncCallback()()
      await getHomeSyncCallback()()

      expect(app.isAccountEmpty('classic')).toBe(true)
      expect(app.isAccountEmpty('home')).toBe(false)
    })

    // Before the first sync, an empty registry is the boot race.
    it('should never read an unlisted registry as empty', async () => {
      await app.onInit()

      expect(app.isAccountEmpty('classic')).toBe(false)
      expect(app.isAccountEmpty('home')).toBe(false)
    })
  })

  // The pairing wrong-driver hint fires on this: a dialect whose account
  // holds no device in Homey while the OTHER one is signed in and lists
  // units — never on an account in use, whatever the other lists.
  describe('misdirected pairing', () => {
    it('should read a dialect with no paired device as misdirected when the other lists units', async () => {
      mockApiInstance.registry.getDevices.mockReturnValue([{ id: 1 }])
      await app.onInit()
      await getSyncCallback()()
      await getHomeSyncCallback()()

      expect(app.isPairingMisdirected('home')).toBe(true)
      expect(app.isPairingMisdirected('classic')).toBe(false)
    })

    // The dual-account household, and every repair: the refused account
    // already serves a device, so its failure is its own.
    it('should never read a dialect holding a paired device as misdirected', async () => {
      mockApiInstance.registry.getDevices.mockReturnValue([{ id: 1 }])
      setupDriver([createSyncDevice(2).device], 'home-melcloud')
      await app.onInit()
      await getSyncCallback()()
      await getHomeSyncCallback()()

      expect(app.isPairingMisdirected('home')).toBe(false)
    })

    // Before the other account's first sync, its filled registry is not
    // its answer.
    it('should never read a dialect as misdirected on an unlisted other registry', async () => {
      mockApiInstance.registry.getDevices.mockReturnValue([{ id: 1 }])
      await app.onInit()

      expect(app.isPairingMisdirected('home')).toBe(false)
    })
  })

  // Diagnostic reports omit list bodies over 4 KiB, so this line is the
  // only trace of how many units an account lists: one per account on
  // its first sync and on every change of the pair, never on a repeat.
  // The same gate pushes `accountupdate` to the settings page, whose
  // account hints can only move when these counts do — one push per
  // line written.
  describe('unit counts', () => {
    beforeEach(() => {
      mockRealtime.mockClear()
    })

    it("should log the listed and added counts on each account's first sync", async () => {
      const logMock = spyOnLog(app)
      mockApiInstance.registry.getDevices.mockReturnValue([
        { id: 1 },
        { id: 2 },
      ])
      mockHomeRegistry.getDevices.mockReturnValue([{ id: 'device-1' }])
      setupDriver([createSyncDevice(1).device], 'melcloud')
      await app.onInit()
      await getSyncCallback()()
      await getHomeSyncCallback()()

      expect(unitCountLines(logMock)).toStrictEqual([
        'MELCloud Classic: 2 units listed, 1 added in Homey',
        'MELCloud Home: 1 unit listed, 0 added in Homey',
      ])
      expect(mockRealtime).toHaveBeenCalledWith('accountupdate', null)
      expect(accountUpdates()).toBe(2)
    })

    it('should not repeat unchanged counts', async () => {
      const logMock = spyOnLog(app)
      mockApiInstance.registry.getDevices.mockReturnValue([{ id: 1 }])
      await app.onInit()
      await getSyncCallback()()
      await getSyncCallback()()

      expect(unitCountLines(logMock)).toStrictEqual([
        'MELCloud Classic: 1 unit listed, 0 added in Homey',
      ])
      expect(accountUpdates()).toBe(1)
    })

    // The restored session's first sync lands during `App#onInit`, when
    // `getDrivers()` exposes nothing: the count waits for readiness so a
    // report filed right after a restart opens on the real added count.
    it('should count the added devices once the drivers are ready', async () => {
      const logMock = spyOnLog(app)
      mockApiInstance.registry.getDevices.mockReturnValue([
        { id: 1 },
        { id: 2 },
        { id: 3 },
      ])
      await app.onInit()
      const { promise, resolve }: PromiseWithResolvers<void> =
        Promise.withResolvers()
      mockHomeyReady.mockReturnValueOnce(promise)
      await getSyncCallback()()
      setupDriver(
        [1, 2, 3].map((id) => createSyncDevice(id).device),
        'melcloud',
      )
      resolve()
      await settleDetached()

      expect(unitCountLines(logMock)).toStrictEqual([
        'MELCloud Classic: 3 units listed, 3 added in Homey',
      ])
      expect(accountUpdates()).toBe(1)
    })

    it('should log once for the syncs queued before the drivers are ready', async () => {
      const logMock = spyOnLog(app)
      mockApiInstance.registry.getDevices.mockReturnValue([{ id: 1 }])
      await app.onInit()
      const { promise, resolve }: PromiseWithResolvers<void> =
        Promise.withResolvers()
      mockHomeyReady.mockReturnValueOnce(promise).mockReturnValueOnce(promise)
      await getSyncCallback()()
      await getSyncCallback()()
      const linesBeforeReady = unitCountLines(logMock)
      const updatesBeforeReady = accountUpdates()
      resolve()
      await settleDetached()

      expect(linesBeforeReady).toStrictEqual([])
      expect(updatesBeforeReady).toBe(0)
      expect(unitCountLines(logMock)).toStrictEqual([
        'MELCloud Classic: 1 unit listed, 0 added in Homey',
      ])
      expect(accountUpdates()).toBe(1)
    })

    // Either side of the pair moving earns a line: a unit leaving the
    // account, a device added in Homey — the Home drivers never count
    // for the Classic account.
    it('should log the counts again when either side changes', async () => {
      const logMock = spyOnLog(app)
      mockApiInstance.registry.getDevices.mockReturnValue([{ id: 1 }])
      await app.onInit()
      await getSyncCallback()()
      mockApiInstance.registry.getDevices.mockReturnValue([])
      await getSyncCallback()()
      mockGetDrivers.mockReturnValue({
        'home-melcloud': createMockDriver(
          [createSyncDevice(2).device],
          'home-melcloud',
        ),
        melcloud: createMockDriver([createSyncDevice(1).device]),
      })
      await getSyncCallback()()

      expect(unitCountLines(logMock)).toStrictEqual([
        'MELCloud Classic: 1 unit listed, 0 added in Homey',
        'MELCloud Classic: 0 units listed, 0 added in Homey',
        'MELCloud Classic: 0 units listed, 1 added in Homey',
      ])
      expect(accountUpdates()).toBe(3)
    })
  })

  describe('device listing by type', () => {
    it('should delegate to registry getDevicesByType', async () => {
      const mockDevices = [{ id: 1, name: 'Device 1' }]
      mockApiInstance.registry.getDevicesByType.mockReturnValue(mockDevices)
      await app.onInit()

      const result = app.getDevicesByType(Classic.DeviceType.Ata)

      expect(result).toBe(mockDevices)
      expect(mockApiInstance.registry.getDevicesByType).toHaveBeenCalledWith(
        Classic.DeviceType.Ata,
      )
    })
  })

  describe('home device listing by type', () => {
    it('should delegate to registry getByType', async () => {
      const mockModels = [{ id: 'device-1', name: 'Living Room' }]
      mockHomeRegistry.getDevicesByType.mockReturnValue(mockModels)
      await app.onInit()

      const result = app.getHomeDevicesByType(Home.DeviceType.Ata)

      expect(result).toBe(mockModels)
      expect(mockHomeRegistry.getDevicesByType).toHaveBeenCalledWith(
        Home.DeviceType.Ata,
      )
    })
  })

  describe('home facade retrieval', () => {
    it('should return an ATA facade for a matching ATA device', async () => {
      const mockFacade = mock<Home.DeviceAtaFacade>({
        type: Home.DeviceType.Ata,
      })
      mockHomeFacadeManagerGetById.mockReturnValue(mockFacade)
      await app.onInit()

      const facade = app.getHomeFacade('device-1', Home.DeviceType.Ata)

      expect(facade).toBe(mockFacade)
      expect(mockHomeFacadeManagerGetById).toHaveBeenCalledWith('device-1')
    })

    it('should return an ATW facade for a matching ATW device', async () => {
      const mockFacade = mock<Home.DeviceAtwFacade>({
        type: Home.DeviceType.Atw,
      })
      mockHomeFacadeManagerGetById.mockReturnValue(mockFacade)
      await app.onInit()

      const facade = app.getHomeFacade('device-1', Home.DeviceType.Atw)

      expect(facade).toBe(mockFacade)
    })

    it('should throw when the device is unknown', async () => {
      await app.onInit()

      expect(() => app.getHomeFacade('device-1', Home.DeviceType.Ata)).toThrow(
        'errors.deviceNotFound',
      )
      expect(mockTranslate).toHaveBeenCalledWith('errors.deviceNotFound')
    })

    it('should throw when the device type does not match', async () => {
      mockHomeFacadeManagerGetById.mockReturnValue(
        mock<Home.DeviceAtwFacade>({ type: Home.DeviceType.Atw }),
      )
      await app.onInit()

      expect(() => app.getHomeFacade('device-1', Home.DeviceType.Ata)).toThrow(
        'errors.deviceNotFound',
      )
    })
  })

  describe('home ata targets', () => {
    it('should serve the library picker list, narrowed to the asked type', async () => {
      const zones = [
        {
          buildingName: 'Appartement',
          id: 'building-1',
          level: 0,
          model: 'homeBuildings',
          name: 'Appartement',
        },
        {
          buildingName: 'Appartement',
          deviceType: 'ata',
          id: 'device-3',
          level: 1,
          model: 'homeDevices',
          name: 'Woonkamer',
        },
      ]
      mockHomeFacadeManagerGetZones.mockReturnValue(zones)
      await app.onInit()

      expect(app.getHomeTargets(Home.DeviceType.Ata)).toStrictEqual(zones)
      expect(mockHomeFacadeManagerGetZones).toHaveBeenCalledWith({
        type: Home.DeviceType.Ata,
      })
    })
  })

  describe('home ata state', () => {
    const groupState = {
      FanSpeed: Classic.FanSpeed.slow,
      OperationMode: Classic.OperationMode.cool,
      Power: true,
      SetTemperature: 21,
      VaneHorizontalDirection: Classic.Horizontal.wide,
      VaneVerticalDirection: Classic.Vertical.swing,
    }

    it('should return the facade group state', async () => {
      setupHomeAtaFacade({
        getGroup: vi
          .fn<() => Promise<unknown>>()
          .mockResolvedValue({ ok: true, value: groupState }),
      })
      await app.onInit()

      await expect(
        app.getTargetAtaState('homeDevices_device-1'),
      ).resolves.toStrictEqual(groupState)
    })

    it('should push the update delta through the group contract', async () => {
      const mockUpdateGroupState = vi
        .fn<(state: unknown) => Promise<unknown>>()
        .mockResolvedValue({ AttributeErrors: null, Success: true })
      setupHomeAtaFacade({ updateGroupState: mockUpdateGroupState })
      await app.onInit()

      await app.updateTargetAtaState('homeDevices_device-1', {
        Power: true,
        SetTemperature: 20,
      })

      expect(mockUpdateGroupState).toHaveBeenCalledWith({
        Power: true,
        SetTemperature: 20,
      })
    })

    // The library syncs every device from the refreshed model before the
    // write resolves, so the paired device's watches must be gone first.
    it('should end the paired device read-back watches before the write', async () => {
      const forgetWrites = vi.fn<() => void>()
      const mockUpdateGroupState = vi
        .fn<(state: unknown) => Promise<unknown>>()
        .mockResolvedValue({ AttributeErrors: null, Success: true })
      setupDriver(
        [
          mock<ClassicMELCloudDevice>({
            driver: { id: 'home-melcloud' },
            forgetWrites,
            id: 'device-1',
          }),
        ],
        'home-melcloud',
      )
      setupHomeAtaFacade({ updateGroupState: mockUpdateGroupState })
      await app.onInit()

      await app.updateTargetAtaState('homeDevices_device-1', { Power: true })

      expect(forgetWrites).toHaveBeenCalledBefore(mockUpdateGroupState)
    })

    // No-change tolerance is the library's own (every `updateGroupState`
    // resolves an already-matching delta as success), so the app-side
    // contract is plain propagation of whatever the facade rejects.
    it('should propagate update failures', async () => {
      setupHomeAtaFacade({
        updateGroupState: vi
          .fn<(state: unknown) => Promise<unknown>>()
          .mockRejectedValue(new Error('BFF failure')),
      })
      await app.onInit()

      await expect(
        app.updateTargetAtaState('homeDevices_device-1', { Power: true }),
      ).rejects.toThrow('BFF failure')
    })
  })

  describe('home building ata group', () => {
    const groupState = { Power: true }

    it('should return the building group state', async () => {
      mockHomeFacadeManagerGetBuilding.mockReturnValue(
        mock<Home.BuildingFacade>({
          getGroup: vi
            .fn<() => Promise<unknown>>()
            .mockResolvedValue({ ok: true, value: groupState }),
        }),
      )
      await app.onInit()

      await expect(
        app.getTargetAtaState('homeBuildings_building-1'),
      ).resolves.toStrictEqual(groupState)
      expect(mockHomeFacadeManagerGetBuilding).toHaveBeenCalledWith(
        'building-1',
      )
    })

    it('should fan the update out through the building facade', async () => {
      const mockUpdateGroupState = vi
        .fn<(state: unknown) => Promise<unknown>>()
        .mockResolvedValue({ AttributeErrors: null, Success: true })
      mockHomeFacadeManagerGetBuilding.mockReturnValue(
        mock<Home.BuildingFacade>({
          devices: [],
          updateGroupState: mockUpdateGroupState,
        }),
      )
      await app.onInit()

      await app.updateTargetAtaState('homeBuildings_building-1', groupState)

      expect(mockUpdateGroupState).toHaveBeenCalledWith(groupState)
    })

    it('should end the paired members read-back watches before the write', async () => {
      const forgetWrites = vi.fn<() => void>()
      const mockUpdateGroupState = vi
        .fn<(state: unknown) => Promise<unknown>>()
        .mockResolvedValue({ AttributeErrors: null, Success: true })
      setupDriver(
        [
          mock<ClassicMELCloudDevice>({
            driver: { id: 'home-melcloud' },
            forgetWrites,
            id: 'device-1',
          }),
        ],
        'home-melcloud',
      )
      mockHomeFacadeManagerGetBuilding.mockReturnValue(
        mock<Home.BuildingFacade>({
          devices: [{ id: 'device-1' }],
          updateGroupState: mockUpdateGroupState,
        }),
      )
      await app.onInit()

      await app.updateTargetAtaState('homeBuildings_building-1', groupState)

      expect(forgetWrites).toHaveBeenCalledBefore(mockUpdateGroupState)
    })

    describe('with members Homey may not switch off', () => {
      const mockUpdateGroupState = vi.fn<(state: unknown) => Promise<unknown>>()

      const member = (
        name: string,
        isAlwaysOn: boolean,
        type: Home.DeviceType = Home.DeviceType.Ata,
      ): ClassicMELCloudDevice =>
        mock<ClassicMELCloudDevice>({
          driver: { type },
          forgetWrites: vi.fn<() => void>(),
          id: name,
          isAlwaysOn,
          getName: () => name,
        })

      beforeEach(async () => {
        mockUpdateGroupState
          .mockReset()
          .mockResolvedValue({ AttributeErrors: null, Success: true })
        mockGetDrivers.mockReturnValue({
          'home-melcloud': createMockDriver(
            [
              member('Salon', true),
              member('Bureau', false),
              member('Chambre', true),
            ],
            'home-melcloud',
          ),
          'home-melcloud_atw': createMockDriver(
            [member('Chauffe-eau', true, Home.DeviceType.Atw)],
            'home-melcloud_atw',
          ),
        })
        mockHomeFacadeManagerGetBuilding.mockReturnValue(
          mock<Home.BuildingFacade>({
            devices: [
              { id: 'Salon' },
              { id: 'Bureau' },
              { id: 'Chambre' },
              { id: 'Chauffe-eau' },
            ],
            updateGroupState: mockUpdateGroupState,
          }),
        )
        await app.onInit()
      })

      // A group write reaches every air-to-air unit of its target at
      // once, so the switch-off stops for all of them, before anything
      // is sent. The air-to-water unit is none of its business.
      it('should refuse the switch-off, name those air-to-air members and send nothing', async () => {
        await expect(
          app.updateTargetAtaState('homeBuildings_building-1', {
            Power: false,
            SetTemperature: 20,
          }),
        ).rejects.toThrow('errors.shutdownDisabled')
        expect(mockTranslate).toHaveBeenCalledWith('errors.shutdownDisabled', {
          names: 'Salon, Chambre',
        })
        expect(mockUpdateGroupState).not.toHaveBeenCalled()
      })

      it.each([
        ['a switch-on', { Power: true }],
        ['a change that leaves the power alone', { SetTemperature: 20 }],
      ])('should send %s', async (_name, state) => {
        await app.updateTargetAtaState('homeBuildings_building-1', state)

        expect(mockUpdateGroupState).toHaveBeenCalledWith(state)
      })

      // The refusal sends its reader to a setting: it quotes the label
      // that setting carries on the device's own page, language by
      // language, and keeps the place of the names.
      it.each(Object.entries(locales))(
        'quotes the setting as the %s device settings spell it',
        (language, { errors: { shutdownDisabled } }) => {
          expect(shutdownDisabled).toContain(ALWAYS_ON_LABELS[language])
          expect(shutdownDisabled).toContain('__names__')
        },
      )
    })

    it('should list the member modes in the classic vocabulary', async () => {
      const getMemberOperationModes = vi
        .fn<() => Classic.OperationMode[]>()
        .mockReturnValue([Classic.OperationMode.heat])
      mockHomeFacadeManagerGetBuilding.mockReturnValue(
        mock<Home.BuildingFacade>({ getMemberOperationModes }),
      )
      await app.onInit()

      expect(app.getTargetAtaModes('homeBuildings_building-1')).toStrictEqual([
        Classic.OperationMode.heat,
      ])
      expect(getMemberOperationModes).toHaveBeenCalledWith({
        poweredOnly: true,
      })
    })

    // Several units failing come back as one message, each failure on
    // its own log line.
    it('should report each unit failure of the fan-out', async () => {
      const failures = new AggregateError(
        [createTransportFailure(), new Error('Unit refused')],
        'Group update failed on devices',
      )
      mockHomeFacadeManagerGetBuilding.mockReturnValue(
        mock<Home.BuildingFacade>({
          devices: [],
          updateGroupState: vi
            .fn<() => Promise<void>>()
            .mockRejectedValue(failures),
        }),
      )
      await app.onInit()
      const errorSpy = spyOnError(app)

      await expect(
        app.updateTargetAtaState('homeBuildings_building-1', groupState),
      ).rejects.toThrow(
        /^Group update failed on devices: fetch failed; Unit refused$/v,
      )
      expect(errorSpy).toHaveBeenNthCalledWith(
        1,
        `Group write failed: ${TRANSPORT_FAILURE_CHAIN}`,
      )
      expect(errorSpy).toHaveBeenNthCalledWith(
        2,
        'Group write failed:',
        new Error('Unit refused'),
      )
    })

    it('should throw not-found for an unknown building', async () => {
      mockHomeFacadeManagerGetBuilding.mockReturnValue(null)
      await app.onInit()

      // A Home building is a zone in the picker vocabulary, so a missing
      // one answers the same error class as its Classic counterpart.
      await expect(
        app.getTargetAtaState('homeBuildings_missing'),
      ).rejects.toThrow('errors.zoneNotFound')
    })
  })

  // A house both accounts list under one name: the ATA routes resolve its
  // value by looking it up among the pairs the registries hold now, and
  // the SDK combines the two buildings.
  describe('merged building ata group', () => {
    it('should fold the two buildings into one group state', async () => {
      setupHouse({
        classic: {
          getGroup: mockRead(ok({ Power: true, SetTemperature: 20 })),
        },
        home: { getGroup: mockRead(ok({ Power: true, SetTemperature: 22 })) },
      })
      await app.onInit()

      await expect(app.getTargetAtaState(MERGED_VALUE)).resolves.toStrictEqual({
        FanSpeed: null,
        OperationMode: null,
        Power: true,
        SetTemperature: null,
        VaneHorizontalDirection: null,
        VaneVerticalDirection: null,
      })
      expect(mockFacadeManagerGetById).toHaveBeenCalledWith('buildings', 1)
      expect(mockHomeFacadeManagerGetBuilding).toHaveBeenCalledWith('b_1')
    })

    // Half the house is never shown as the whole of it.
    it('should fail the read when one building cannot answer', async () => {
      setupHouse({
        classic: { getGroup: mockRead(ok({ Power: true })) },
        home: {
          getGroup: mockRead(err({ kind: 'rate-limited', retryAfterMs: null })),
        },
      })
      await app.onInit()

      await expect(app.getTargetAtaState(MERGED_VALUE)).rejects.toThrow(
        'MELCloud request failed: rate-limited',
      )
    })

    it('should list both buildings member modes', async () => {
      const classicModes = vi
        .fn<() => Classic.OperationMode[]>()
        .mockReturnValue([Classic.OperationMode.heat])
      const homeModes = vi
        .fn<() => Classic.OperationMode[]>()
        .mockReturnValue([Classic.OperationMode.cool])
      setupHouse({
        classic: { getMemberOperationModes: classicModes },
        home: { getMemberOperationModes: homeModes },
      })
      await app.onInit()

      expect(app.getTargetAtaModes(MERGED_VALUE)).toStrictEqual([
        Classic.OperationMode.heat,
        Classic.OperationMode.cool,
      ])
      expect(classicModes).toHaveBeenCalledWith({ poweredOnly: true })
      expect(homeModes).toHaveBeenCalledWith({ poweredOnly: true })
    })

    it('should write both buildings once every member watch has ended', async () => {
      const forgetClassicWrites = vi.fn<() => void>()
      const forgetHomeWrites = vi.fn<() => void>()
      const classicUpdate = mockUpdateResult(null)
      const homeUpdate = mockUpdateResult(null)
      mockGetDrivers.mockReturnValue({
        'home-melcloud': createMockDriver(
          [
            mock<ClassicMELCloudDevice>({
              driver: { id: 'home-melcloud' },
              forgetWrites: forgetHomeWrites,
              id: 'home-1',
            }),
          ],
          'home-melcloud',
        ),
        melcloud: createMockDriver([
          createClassicDevice({ forgetWrites: forgetClassicWrites, id: 10 }),
        ]),
      })
      setupHouse({
        classic: { updateGroupState: classicUpdate },
        home: { updateGroupState: homeUpdate },
      })
      await app.onInit()
      const state = { SetTemperature: 21 }

      await app.updateTargetAtaState(MERGED_VALUE, state)

      expect(classicUpdate).toHaveBeenCalledExactlyOnceWith(state)
      expect(homeUpdate).toHaveBeenCalledExactlyOnceWith(state)
      expect(forgetClassicWrites).toHaveBeenCalledBefore(classicUpdate)
      expect(forgetHomeWrites).toHaveBeenCalledBefore(classicUpdate)
      expect(forgetClassicWrites).toHaveBeenCalledBefore(homeUpdate)
      expect(forgetHomeWrites).toHaveBeenCalledBefore(homeUpdate)
    })

    it.each(unknownHouses)(
      'should refuse $description before any watch ends',
      async ({ setup, value }) => {
        const forgetWrites = vi.fn<() => void>()
        const classicUpdate = mockUpdateResult(null)
        setupDriver([createClassicDevice({ forgetWrites, id: 10 })])
        setup()
        mockFacadeManagerGetById.mockReturnValue(
          mock<Classic.BuildingFacade>({
            devices: [{ id: 10 }],
            updateGroupState: classicUpdate,
          }),
        )
        await app.onInit()

        await expect(
          app.updateTargetAtaState(value, { Power: true }),
        ).rejects.toThrow('errors.zoneNotFound')
        expect(forgetWrites).not.toHaveBeenCalled()
        expect(classicUpdate).not.toHaveBeenCalled()
      },
    )

    // The account that applied the change stays applied: the message says
    // which one did not, each distinct reason once, and a retry sends the
    // same values to both. Each failure is its own log line, a unit of
    // the Home building's fan-out included.
    it.each([
      {
        classicUpdate: classicApplied,
        description: 'the account that did not apply the change',
        homeFailure: createTransportFailure,
        lines: 1,
        message: /^MELCloud Home: fetch failed$/v,
      },
      {
        classicUpdate: classicRefused,
        description: 'both accounts when neither applied the change',
        homeFailure: createTransportFailure,
        lines: 2,
        message: BOTH_ACCOUNTS_FAILED,
      },
      {
        classicUpdate: classicRefused,
        description: 'both accounts when every Home unit failed too',
        homeFailure: homeUnitsFailed,
        lines: 3,
        message: BOTH_ACCOUNTS_FAILED,
      },
      {
        classicUpdate: classicApplied,
        description: 'the account of every Home unit that did not apply it',
        homeFailure: homeUnitsFailed,
        lines: 2,
        message:
          /^Group update failed on members: MELCloud Home: fetch failed$/v,
      },
    ])(
      'should name $description',
      async ({ classicUpdate, homeFailure, lines, message }) => {
        setupHouse({
          classic: { updateGroupState: classicUpdate() },
          home: {
            updateGroupState: vi
              .fn<() => Promise<void>>()
              .mockRejectedValue(homeFailure()),
          },
        })
        await app.onInit()
        const errorSpy = spyOnError(app)

        await expect(
          app.updateTargetAtaState(MERGED_VALUE, { Power: true }),
        ).rejects.toThrow(message)
        expect(errorSpy).toHaveBeenCalledTimes(lines)
        expect(errorSpy).toHaveBeenLastCalledWith(
          `Group write failed: Error: MELCloud Home: fetch failed — caused by ${TRANSPORT_FAILURE_CHAIN}`,
        )
      },
    )

    // The Classic facade answers an empty delta with `NoChangesError`, which
    // the combination counts as a success: the account label must not
    // hide it.
    it('should count a building that has nothing to change as applied', async () => {
      setupHouse({
        classic: {
          updateGroupState: vi
            .fn<() => Promise<void>>()
            .mockRejectedValue(new NoChangesError(1)),
        },
        home: { updateGroupState: mockUpdateResult(null) },
      })
      await app.onInit()
      const errorSpy = spyOnError(app)

      await expect(
        app.updateTargetAtaState(MERGED_VALUE, {}),
      ).resolves.toBeUndefined()
      expect(errorSpy).not.toHaveBeenCalled()
    })

    // The widget pairs the buildings that hold an air-to-air unit: a
    // house one account has none in is no group for it, whatever the
    // settings routes make of it.
    it('should pair from the air-to-air lists alone', async () => {
      const forgetWrites = vi.fn<() => void>()
      setupDriver([createClassicDevice({ forgetWrites, id: 10 })])
      setupHouse()
      mockFacadeManagerGetBuildings.mockImplementation(({ type } = {}) =>
        type === Classic.DeviceType.Ata ? [] : [classicHouse],
      )
      await app.onInit()

      await expect(app.getTargetAtaState(MERGED_VALUE)).rejects.toThrow(
        'errors.zoneNotFound',
      )
      // The write is refused on the same pairs, before any watch ends.
      await expect(
        app.updateTargetAtaState(MERGED_VALUE, { Power: true }),
      ).rejects.toThrow('errors.zoneNotFound')
      expect(forgetWrites).not.toHaveBeenCalled()
    })
  })

  // The same house on the settings routes: frost protection and holiday
  // mode read as one fold and written to both accounts, the SDK
  // combining the two buildings; overheat protection is MELCloud Home's
  // alone and goes to the Home building.
  describe('merged building settings', () => {
    const FROST = { isEnabled: true, max: 16, min: 10 }
    const WINDOW = {
      endDate: '2099-08-05T00:00',
      isEnabled: true,
      startDate: '2099-08-01T00:00',
    }

    it('should fold the two buildings into one frost protection', async () => {
      setupHouse({
        classic: { getFrostProtection: mockRead(ok(FROST)) },
        home: { getFrostProtection: mockRead(ok({ ...FROST, max: null })) },
      })
      await app.onInit()

      await expect(
        app.getTargetFrostProtection(MERGED_VALUE),
      ).resolves.toStrictEqual({ ...FROST, max: null })
      expect(mockFacadeManagerGetById).toHaveBeenCalledWith('buildings', 1)
      expect(mockHomeFacadeManagerGetBuilding).toHaveBeenCalledWith('b_1')
    })

    // A bound the two accounts hold differently reads as mixed, as does
    // a window only one of them has on.
    it('should fold the two buildings into one holiday window', async () => {
      setupHouse({
        classic: { getHolidayMode: mockRead(ok(WINDOW)) },
        home: {
          getHolidayMode: mockRead(
            ok({ ...WINDOW, startDate: '2099-08-01T00:01:00' }),
          ),
        },
      })
      await app.onInit()

      await expect(
        app.getTargetHolidayMode(MERGED_VALUE),
      ).resolves.toStrictEqual({ ...WINDOW, startDate: null })
    })

    // Half the house is never shown as the whole of it.
    it.each([
      {
        setting: 'frost protection',
        read: async (): Promise<unknown> =>
          app.getTargetFrostProtection(MERGED_VALUE),
      },
      {
        setting: 'holiday mode',
        read: async (): Promise<unknown> =>
          app.getTargetHolidayMode(MERGED_VALUE),
      },
    ])(
      'should fail the $setting read when one building cannot answer',
      async ({ read }) => {
        const failed = mockRead(
          err({ kind: 'rate-limited', retryAfterMs: null }),
        )
        setupHouse({
          classic: {
            getFrostProtection: mockRead(ok(FROST)),
            getHolidayMode: mockRead(ok(WINDOW)),
          },
          home: { getFrostProtection: failed, getHolidayMode: failed },
        })
        await app.onInit()

        await expect(read()).rejects.toThrow(
          'MELCloud request failed: rate-limited',
        )
      },
    )

    it('should write the frost protection to both buildings', async () => {
      const classicUpdate = mockUpdateResult(null)
      const homeUpdate = mockUpdateResult(null)
      setupHouse({
        classic: { updateFrostProtection: classicUpdate },
        home: { updateFrostProtection: homeUpdate },
      })
      await app.onInit()

      await app.updateTargetFrostProtection(MERGED_VALUE, FROST)

      expect(classicUpdate).toHaveBeenCalledExactlyOnceWith(FROST)
      expect(homeUpdate).toHaveBeenCalledExactlyOnceWith(FROST)
    })

    // One window for the house, completed and checked once on the
    // Homey's clock before either account is asked.
    it('should write one holiday window to both buildings', async () => {
      const classicUpdate = mockUpdateResult(null)
      const homeUpdate = mockUpdateResult(null)
      setupHouse({
        classic: { updateHolidayMode: classicUpdate },
        home: { updateHolidayMode: homeUpdate },
      })
      await app.onInit()
      vi.spyOn(Temporal.Now, 'plainDateTimeISO').mockReturnValue(
        Temporal.PlainDateTime.from(FIXED_NOW),
      )
      try {
        await app.updateTargetHolidayMode(MERGED_VALUE, {
          endDate: WINDOW.endDate,
          isEnabled: true,
        })
      } finally {
        vi.mocked(Temporal.Now.plainDateTimeISO).mockRestore()
      }
      const completed = { ...WINDOW, startDate: FIXED_NOW }

      expect(classicUpdate).toHaveBeenCalledExactlyOnceWith(completed)
      expect(homeUpdate).toHaveBeenCalledExactlyOnceWith(completed)
    })

    // The settings pair every building the two accounts list, whatever
    // its units: a house with no air-to-air unit on one side is still
    // one house here.
    it('should pair from every building the accounts list', async () => {
      setupHouse({
        classic: { getFrostProtection: mockRead(ok(FROST)) },
        home: {
          getFrostProtection: mockRead(ok(FROST)),
          getOverheatProtection: mockRead(ok(FROST)),
        },
      })
      mockFacadeManagerGetBuildings.mockImplementation(({ type } = {}) =>
        type === undefined ? [classicHouse] : [],
      )
      mockHomeFacadeManagerGetZones.mockImplementation(({ type } = {}) =>
        type === undefined ? [homeHouse] : [],
      )
      await app.onInit()

      await expect(
        app.getTargetFrostProtection(MERGED_VALUE),
      ).resolves.toStrictEqual(FROST)
      await expect(app.getTargetOverheatProtection(MERGED_VALUE)).resolves.toBe(
        FROST,
      )
    })

    // The house is one more target, not a new meaning for its two
    // buildings: a Flow saved on either before the house was listed
    // keeps writing that account alone, and overheat protection stays
    // unknown to the Classic one.
    it('should keep each building of a house to its own account', async () => {
      const classicUpdate = mockUpdateResult(null)
      const homeUpdate = mockUpdateResult(null)
      setupHouse({
        classic: { updateHolidayMode: classicUpdate },
        home: {
          getOverheatProtection: mockRead(ok(FROST)),
          updateHolidayMode: homeUpdate,
        },
      })
      await app.onInit()

      await app.updateTargetHolidayMode('buildings_1', WINDOW)

      expect(classicUpdate).toHaveBeenCalledExactlyOnceWith(WINDOW)
      expect(homeUpdate).not.toHaveBeenCalled()

      await app.updateTargetHolidayMode('homeBuildings_b_1', WINDOW)

      expect(homeUpdate).toHaveBeenCalledExactlyOnceWith(WINDOW)
      expect(classicUpdate).toHaveBeenCalledTimes(1)
      await expect(
        app.getTargetOverheatProtection('buildings_1'),
      ).resolves.toBeNull()
    })

    it.each(unknownHouses)(
      'should refuse $description before any write',
      async ({ setup, value }) => {
        const classicUpdate = mockUpdateResult(null)
        setup()
        mockFacadeManagerGetById.mockReturnValue(
          mock<Classic.BuildingFacade>({
            updateFrostProtection: classicUpdate,
            updateHolidayMode: classicUpdate,
          }),
        )
        await app.onInit()

        await expect(
          app.updateTargetFrostProtection(value, FROST),
        ).rejects.toThrow('errors.zoneNotFound')
        await expect(
          app.updateTargetHolidayMode(value, WINDOW),
        ).rejects.toThrow('errors.zoneNotFound')
        await expect(app.getTargetOverheatProtection(value)).rejects.toThrow(
          'errors.zoneNotFound',
        )
        expect(classicUpdate).not.toHaveBeenCalled()
      },
    )

    // The account that applied the change stays applied: the message
    // says which one did not, each distinct reason once.
    it.each([
      {
        classicUpdate: classicApplied,
        description: 'the account that did not apply a frost change',
        homeFailure: createTransportFailure,
        message: /^MELCloud Home: fetch failed$/v,
        method: 'updateFrostProtection',
        write: async (): Promise<void> =>
          app.updateTargetFrostProtection(MERGED_VALUE, FROST),
      },
      {
        classicUpdate: classicRefused,
        description: 'both accounts when neither applied a frost change',
        homeFailure: createTransportFailure,
        message:
          /^Frost protection update failed on targets: MELCloud Classic: temp: Invalid value; MELCloud Home: fetch failed$/v,
        method: 'updateFrostProtection',
        write: async (): Promise<void> =>
          app.updateTargetFrostProtection(MERGED_VALUE, FROST),
      },
      {
        classicUpdate: classicRefused,
        description: 'both accounts when neither applied a holiday window',
        homeFailure: createTransportFailure,
        message:
          /^Holiday mode update failed on targets: MELCloud Classic: temp: Invalid value; MELCloud Home: fetch failed$/v,
        method: 'updateHolidayMode',
        write: async (): Promise<void> =>
          app.updateTargetHolidayMode(MERGED_VALUE, WINDOW),
      },
      {
        classicUpdate: classicApplied,
        description: 'the account of every Home clock that refused a window',
        homeFailure: homeClocksFailed,
        message:
          /^Holiday mode update failed on unit clocks: MELCloud Home: fetch failed$/v,
        method: 'updateHolidayMode',
        write: async (): Promise<void> =>
          app.updateTargetHolidayMode(MERGED_VALUE, WINDOW),
      },
    ])(
      'should name $description',
      async ({ classicUpdate, homeFailure, message, method, write }) => {
        setupHouse({
          classic: { [method]: classicUpdate() },
          home: {
            [method]: vi
              .fn<() => Promise<void>>()
              .mockRejectedValue(homeFailure()),
          },
        })
        await app.onInit()

        await expect(write()).rejects.toThrow(message)
      },
    )

    // MELCloud Classic has no such setting: the house answers through
    // its Home building, and its Classic one is left alone.
    it('should read and write overheat protection on the Home building alone', async () => {
      const state = { isEnabled: true, max: 37, min: 35 }
      const getOverheatProtection = mockRead(ok(state))
      const updateOverheatProtection = mockUpdateResult(null)
      setupHouse({ home: { getOverheatProtection, updateOverheatProtection } })
      await app.onInit()

      await expect(app.getTargetOverheatProtection(MERGED_VALUE)).resolves.toBe(
        state,
      )

      await app.updateTargetOverheatProtection(MERGED_VALUE, state)

      expect(updateOverheatProtection).toHaveBeenCalledExactlyOnceWith(state)
      expect(mockHomeFacadeManagerGetBuilding).toHaveBeenCalledWith('b_1')
    })
  })

  describe('frost protection settings retrieval', () => {
    it('should delegate to facade', async () => {
      const mockData = mock<Classic.FrostProtectionData>()
      const mockFacade = mock<Classic.ZoneFacade>({
        getFrostProtection: vi
          .fn<() => Promise<Result<Classic.FrostProtectionData>>>()
          .mockResolvedValue(ok(mockData)),
      })
      await initWithFacade(app, mockFacade)

      const frostProtection = await app.getTargetFrostProtection('buildings_1')

      expect(frostProtection).toBe(mockData)
    })
  })

  describe('holiday mode settings retrieval', () => {
    it('should delegate to facade', async () => {
      const mockData = mock<Classic.HolidayModeData>()
      const mockFacade = mock<Classic.ZoneFacade>({
        getHolidayMode: vi
          .fn<() => Promise<Result<Classic.HolidayModeData>>>()
          .mockResolvedValue(ok(mockData)),
      })
      await initWithFacade(app, mockFacade)

      const holidayMode = await app.getTargetHolidayMode('buildings_1')

      expect(holidayMode).toBe(mockData)
    })
  })

  describe('hourly temperature retrieval', () => {
    it('should delegate to the classic device facade', async () => {
      const mockData = mock<ReportChartLineOptions>()
      await initWithDeviceFacade(app, 'getHourlyTemperatures', mockData)

      const temperatures = await app.getTargetHourlyTemperatures('devices_1')

      expect(temperatures).toBe(mockData)
    })
  })

  describe('operation mode retrieval', () => {
    it('should delegate to the classic device facade with date range', async () => {
      const mockData = mock<ReportChartPieOptions>()
      await initWithDeviceFacade(app, 'getOperationModes', mockData)

      const operationModes = await app.getTargetOperationModes({
        days: 7,
        targetId: 'devices_1',
      })

      expect(operationModes).toBe(mockData)
    })
  })

  describe('signal retrieval', () => {
    it('should delegate to the classic device facade', async () => {
      const mockData = mock<ReportChartLineOptions>()
      await initWithDeviceFacade(app, 'getSignalStrength', mockData)

      const signal = await app.getTargetSignal('devices_1')

      expect(signal).toBe(mockData)
    })

    it('should reject a classic zone target above the device leaves', async () => {
      await app.onInit()

      await expect(app.getTargetSignal('buildings_1')).rejects.toThrow(
        'errors.deviceNotFound',
      )
    })
  })

  describe('temperature retrieval', () => {
    it('should delegate to the classic device facade with date range', async () => {
      const mockData = mock<ReportChartLineOptions>()
      await initWithDeviceFacade(app, 'getTemperatures', mockData)

      const temperatures = await app.getTargetTemperatures({
        days: 30,
        targetId: 'devices_1',
      })

      expect(temperatures).toBe(mockData)
    })
  })

  describe('energy report retrieval', () => {
    it('should delegate the Classic report to the device facade', async () => {
      const mockData = mock<ReportChartLineOptions>()
      await initWithDeviceFacade(app, 'getEnergyReport', mockData)

      const report = await app.getTargetEnergyReport({
        days: 7,
        targetId: 'devices_1',
      })

      expect(report).toBe(mockData)
    })

    it('should delegate the Home report to the device facade', async () => {
      const mockData = mock<ReportChartLineOptions>()
      await initWithHomeDeviceFacade({
        app,
        method: 'getEnergyReport',
        mockData,
      })

      const report = await app.getTargetEnergyReport({
        days: 7,
        targetId: 'homeDevices_guid-1',
      })

      expect(report).toBe(mockData)
    })

    it('should anchor an N-day report window on local midnight', async () => {
      vi.spyOn(Temporal.Now, 'zonedDateTimeISO').mockReturnValue(
        Temporal.ZonedDateTime.from('2026-07-19T08:30:00+02:00[Europe/Paris]'),
      )
      try {
        const getEnergyReport = vi
          .fn<() => Promise<Result<unknown>>>()
          .mockResolvedValue(ok(mock<ReportChartLineOptions>()))
        mockFacadeManagerGetById.mockReturnValue(mock({ getEnergyReport }))
        await app.onInit()

        await app.getTargetEnergyReport({ days: 2, targetId: 'devices_1' })

        // Two days: yesterday and today, from yesterday's local midnight.
        expect(getEnergyReport).toHaveBeenCalledWith({
          from: '2026-07-18T00:00:00',
        })
        // The anchor must come from Homey's clock, not a hardcoded zone:
        // the mocked `Temporal.Now` ignores its argument, so without this
        // the timezone source is unpinned.
        expect(Temporal.Now.zonedDateTimeISO).toHaveBeenCalledWith(
          'Europe/Paris',
        )
      } finally {
        vi.mocked(Temporal.Now.zonedDateTimeISO).mockRestore()
      }
    })

    it('should keep the last-24-hours report window rolling', async () => {
      vi.spyOn(Temporal.Now, 'plainDateTimeISO').mockReturnValue(
        Temporal.PlainDateTime.from('2026-07-19T08:30:00'),
      )
      try {
        const getEnergyReport = vi
          .fn<() => Promise<Result<unknown>>>()
          .mockResolvedValue(ok(mock<ReportChartLineOptions>()))
        mockHomeFacadeManagerGetById.mockReturnValue(mock({ getEnergyReport }))
        await app.onInit()

        await app.getTargetEnergyReport({
          days: 0,
          targetId: 'homeDevices_guid-1',
        })

        expect(getEnergyReport).toHaveBeenCalledWith({
          from: '2026-07-18T08:30:00',
        })
      } finally {
        vi.mocked(Temporal.Now.plainDateTimeISO).mockRestore()
      }
    })
  })

  describe('home chart retrieval', () => {
    it('should delegate temperatures to any Home device facade', async () => {
      const mockData = mock<ReportChartLineOptions>()
      await initWithHomeDeviceFacade({
        app,
        method: 'getTemperatures',
        mockData,
      })

      const temperatures = await app.getTargetTemperatures({
        days: 1,
        targetId: 'homeDevices_guid-1',
      })

      expect(temperatures).toBe(mockData)
    })

    it('should delegate the signal chart to any Home device facade', async () => {
      const mockData = mock<ReportChartLineOptions>()
      await initWithHomeDeviceFacade({
        app,
        method: 'getSignalStrength',
        mockData,
      })

      const signal = await app.getTargetSignal('homeDevices_guid-1')

      expect(signal).toBe(mockData)
    })

    it('should route an ATW device through the shared chart surface', async () => {
      const mockData = mock<ReportChartLineOptions>()
      await initWithHomeDeviceFacade({
        app,
        method: 'getTemperatures',
        mockData,
        type: Home.DeviceType.Atw,
      })

      const temperatures = await app.getTargetTemperatures({
        days: 1,
        targetId: 'homeDevices_guid-1',
      })

      expect(temperatures).toBe(mockData)
    })

    it('should reject an unknown Home device', async () => {
      mockHomeFacadeManagerGetById.mockReturnValue(null)
      await app.onInit()

      await expect(app.getTargetSignal('homeDevices_missing')).rejects.toThrow(
        'errors.deviceNotFound',
      )
    })

    it('should delegate hourly temperatures to the ATW facade', async () => {
      const mockData = mock<ReportChartLineOptions>()
      await initWithHomeDeviceFacade({
        app,
        method: 'getHourlyTemperatures',
        mockData,
        type: Home.DeviceType.Atw,
      })

      const temperatures =
        await app.getTargetHourlyTemperatures('homeDevices_guid-1')

      expect(temperatures).toBe(mockData)
    })

    it('should delegate operation modes to the ATW facade', async () => {
      const mockData = mock<ReportChartPieOptions>()
      await initWithHomeDeviceFacade({
        app,
        method: 'getOperationModes',
        mockData,
        type: Home.DeviceType.Atw,
      })

      const operationModes = await app.getTargetOperationModes({
        days: 7,
        targetId: 'homeDevices_guid-1',
      })

      expect(operationModes).toBe(mockData)
    })

    // The ATW-only charts pin the Home leg: absence stays absent, so a
    // Home ATA target answers not-found instead of an emulated chart.
    it('should reject an ATW-only chart for an ATA device', async () => {
      const mockData = mock<ReportChartPieOptions>()
      await initWithHomeDeviceFacade({
        app,
        method: 'getOperationModes',
        mockData,
      })

      await expect(
        app.getTargetOperationModes({
          days: 7,
          targetId: 'homeDevices_guid-1',
        }),
      ).rejects.toThrow('errors.deviceNotFound')
    })
  })

  describe('device zones', () => {
    it('should merge both dialects into one suffixed, sorted device list', async () => {
      // The Classic source flattens the whole tree, each zone stamped
      // with its building; only the device leaves survive. Same-named
      // devices on different buildings stay tellable apart, wire names
      // are trimmed before suffixing, and the two dialects sort as one
      // alphabetical list.
      mockFacadeManagerGetZones.mockReturnValue([
        {
          buildingName: 'Casa',
          id: 1,
          level: 0,
          model: 'buildings',
          name: 'Casa',
        },
        {
          buildingName: 'Verkstan',
          deviceType: 'ata',
          id: 20,
          level: 1,
          model: 'devices',
          name: 'Garage',
        },
        {
          buildingName: 'Casa',
          deviceType: 'atw',
          id: 10,
          level: 1,
          model: 'devices',
          name: 'Hydrobox',
        },
      ])
      stubHomeZones([
        { buildingName: 'Vinkenstraat 22', id: 'b', name: 'Garage' },
        { buildingName: 'Verkstan', id: 'a', name: 'Garage ' },
      ])
      await app.onInit()

      expect(app.getDeviceZones()).toStrictEqual([
        {
          deviceType: 'ata',
          id: 20,
          level: 1,
          model: 'devices',
          name: 'Garage (Verkstan)',
        },
        {
          buildingName: 'Verkstan',
          deviceType: 'ata',
          id: 'a',
          level: 1,
          model: 'homeDevices',
          name: 'Garage (Verkstan)',
        },
        {
          buildingName: 'Vinkenstraat 22',
          deviceType: 'ata',
          id: 'b',
          level: 1,
          model: 'homeDevices',
          name: 'Garage (Vinkenstraat 22)',
        },
        {
          deviceType: 'atw',
          id: 10,
          level: 1,
          model: 'devices',
          name: 'Hydrobox (Casa)',
        },
      ])
    })
  })

  describe('authentication', () => {
    it('should expose classicApi getter', async () => {
      await app.onInit()

      expect(app.classicApi).toBe(mockApiInstance)
    })

    it('should delegate to api authenticate', async () => {
      mockApiInstance.authenticate.mockResolvedValue()
      await app.onInit()

      const credentials = mock<LoginCredentials>({
        password: 'pass',
        username: 'user',
      })
      await app.classicApi.authenticate(credentials)

      expect(mockApiInstance.authenticate).toHaveBeenCalledWith(credentials)
    })

    it('should propagate authenticate errors', async () => {
      const error = new Error('invalid credentials')
      mockApiInstance.authenticate.mockRejectedValue(error)
      await app.onInit()

      await expect(
        app.classicApi.authenticate(mock<LoginCredentials>()),
      ).rejects.toThrow(error)
    })
  })

  describe('home api', () => {
    it('should expose homeApi getter', async () => {
      await app.onInit()

      expect(app.homeApi).toBe(mockHomeApiInstance)
    })

    it('should delegate the home login to homeApi authenticate', async () => {
      mockHomeApiInstance.authenticate.mockResolvedValue()
      await app.onInit()
      const credentials = mock<LoginCredentials>()

      await app.homeApi.authenticate(credentials)

      expect(mockHomeApiInstance.authenticate).toHaveBeenCalledWith(credentials)
    })

    it('should create home setting manager with camelCase key prefixing', async () => {
      await app.onInit()

      const { settingManager } = getMockCallArg<{
        settingManager: {
          get: (key: string) => unknown
          set: (key: string, value: string) => void
          unset: (key: string) => void
        }
      }>(mockHomeCreate, 0, 0)
      settingManager.get('username')

      expect(mockSettingsGet).toHaveBeenCalledWith('homeUsername')

      settingManager.set('password', 'secret')

      expect(mockSettingsSet).toHaveBeenCalledWith('homePassword', 'secret')

      settingManager.unset('accessToken')

      expect(mockSettingsUnset).toHaveBeenCalledWith('homeAccessToken')
    })

    // The runtime half of the contract app-settings-contract.test.ts
    // pins statically: loginBackoffUntil went undeclared for releases
    // while the library wrote it under both namespaces.
    it('should prefix the login backoff key like any other', async () => {
      await app.onInit()

      const { settingManager } = getMockCallArg<{
        settingManager: { get: (key: string) => unknown }
      }>(mockHomeCreate, 0, 0)
      settingManager.get('loginBackoffUntil')

      expect(mockSettingsGet).toHaveBeenCalledWith('homeLoginBackoffUntil')
    })

    it('should create classic setting manager without key prefixing', async () => {
      await app.onInit()

      const { settingManager } = getMockCallArg<{
        settingManager: {
          get: (key: string) => unknown
          set: (key: string, value: string) => void
          unset: (key: string) => void
        }
      }>(mockCreate, 0, 0)
      settingManager.get('contextKey')

      expect(mockSettingsGet).toHaveBeenCalledWith('contextKey')

      settingManager.set('expiry', '2026-12-31')

      expect(mockSettingsSet).toHaveBeenCalledWith('expiry', '2026-12-31')

      settingManager.unset('contextKey')

      expect(mockSettingsUnset).toHaveBeenCalledWith('contextKey')
    })

    it('should leave the login backoff key unprefixed', async () => {
      await app.onInit()

      const { settingManager } = getMockCallArg<{
        settingManager: { get: (key: string) => unknown }
      }>(mockCreate, 0, 0)
      settingManager.get('loginBackoffUntil')

      expect(mockSettingsGet).toHaveBeenCalledWith('loginBackoffUntil')
    })

    it('should pass through string and null settings and coerce the rest to undefined', async () => {
      await app.onInit()

      const { settingManager } = getMockCallArg<{
        settingManager: {
          get: (key: string) => unknown
          set: (key: string, value: string) => void
        }
      }>(mockCreate, 0, 0)
      mockSettingsGet
        .mockReturnValueOnce('stored')
        .mockReturnValueOnce(null)
        .mockReturnValueOnce(42)

      expect(settingManager.get('contextKey')).toBe('stored')
      expect(settingManager.get('contextKey')).toBeNull()
      expect(settingManager.get('contextKey')).toBeUndefined()
    })
  })

  describe('ata value update', () => {
    it('should set group values and not throw on success', async () => {
      await initWithFacade(
        app,
        mock<Classic.BuildingFacade>({
          devices: [],
          updateGroupState: mockUpdateResult(null),
        }),
      )

      await expect(
        app.updateTargetAtaState('buildings_1', mock<Classic.GroupState>()),
      ).resolves.toBeUndefined()
    })

    // The library patches every member model and syncs every device from
    // them before the write resolves, so the paired members' watches must
    // be gone first — and only theirs.
    it('should end the paired members read-back watches before the write', async () => {
      const forgetWrites = vi.fn<() => void>()
      const forgetOtherWrites = vi.fn<() => void>()
      const updateGroupState = mockUpdateResult(null)
      setupDriver([
        createClassicDevice({ forgetWrites, id: 1 }),
        createClassicDevice({ forgetWrites: forgetOtherWrites, id: 3 }),
      ])
      await initWithFacade(
        app,
        mock<Classic.BuildingFacade>({
          devices: [{ id: 1 }, { id: 2 }],
          updateGroupState,
        }),
      )

      await app.updateTargetAtaState('buildings_1', mock<Classic.GroupState>())

      expect(forgetWrites).toHaveBeenCalledBefore(updateGroupState)
      expect(forgetOtherWrites).not.toHaveBeenCalled()
    })

    // "Disable shutdown from Homey" holds for a group write as it does
    // for the device's own tile, on the units that write reaches: the
    // air-to-air ones.
    describe('with a member Homey may not switch off', () => {
      it('should refuse the switch-off when that member is an air-to-air unit', async () => {
        const updateGroupState = await initWithAlwaysOnMember(
          app,
          Classic.DeviceType.Ata,
        )

        await expect(
          app.updateTargetAtaState('buildings_1', { Power: false }),
        ).rejects.toThrow('errors.shutdownDisabled')
        expect(mockTranslate).toHaveBeenCalledWith('errors.shutdownDisabled', {
          names: 'Salon',
        })
        expect(updateGroupState).not.toHaveBeenCalled()
      })

      it('should send the switch-off when that member is of another type', async () => {
        const updateGroupState = await initWithAlwaysOnMember(
          app,
          Classic.DeviceType.Atw,
        )

        await app.updateTargetAtaState('buildings_1', { Power: false })

        expect(updateGroupState).toHaveBeenCalledWith({ Power: false })
      })
    })

    it('should throw on attribute errors', async () => {
      await initWithFacade(
        app,
        mock<Classic.BuildingFacade>({
          devices: [],
          updateGroupState: mockUpdateResult({ temp: ['Invalid value'] }),
        }),
      )

      await expect(
        app.updateTargetAtaState('buildings_1', mock<Classic.GroupState>()),
      ).rejects.toThrow('temp: Invalid value')
    })

    // The rejection still reaches the widget, which shows its message;
    // the diagnostic log keeps the SDK's one line for it.
    it('should log a refused write once and rethrow it', async () => {
      const failure = createTransportFailure()
      await initWithFacade(
        app,
        mock<Classic.BuildingFacade>({
          devices: [],
          updateGroupState: vi
            .fn<() => Promise<void>>()
            .mockRejectedValue(failure),
        }),
      )
      const errorSpy = spyOnError(app)

      await expect(
        app.updateTargetAtaState('buildings_1', mock<Classic.GroupState>()),
      ).rejects.toBe(failure)
      expect(errorSpy).toHaveBeenCalledExactlyOnceWith(
        `Group write failed: ${TRANSPORT_FAILURE_CHAIN}`,
      )
    })
  })

  describe('device settings update', () => {
    it('should update changed settings on matching devices', async () => {
      const mockSetSettings = vi.fn<() => Promise<void>>().mockResolvedValue()
      const mockOnSettings = vi.fn<() => Promise<void>>().mockResolvedValue()
      setupDriver([
        createClassicDevice({
          getSetting: vi
            .fn<ClassicMELCloudDevice['getSetting']>()
            .mockReturnValue(false),
          getSettings: vi
            .fn<() => Record<string, unknown>>()
            .mockReturnValue({ always_on: true }),
          onSettings: mockOnSettings,
          setSettings: mockSetSettings,
        }),
      ])
      await app.onInit()

      const settings = mock<Settings>({ always_on: true })
      await app.updateDeviceSettings({ settings })

      expect(mockSetSettings).toHaveBeenCalledWith({ always_on: true })
      expect(mockOnSettings).toHaveBeenCalledTimes(1)
    })

    it('should skip devices with no changed keys', async () => {
      const mockSetSettings = vi.fn<() => Promise<void>>()
      setupDriver([
        createClassicDevice({
          getSetting: vi
            .fn<ClassicMELCloudDevice['getSetting']>()
            .mockReturnValue(true),
          getSettings: vi
            .fn<() => Record<string, unknown>>()
            .mockReturnValue({ always_on: true }),
          setSettings: mockSetSettings,
        }),
      ])
      await app.onInit()

      const settings = mock<Settings>({ always_on: true })
      await app.updateDeviceSettings({ settings })

      expect(mockSetSettings).not.toHaveBeenCalled()
    })

    it('should filter by driverId when provided', async () => {
      const mockDevice = createClassicDevice({
        getSetting: vi
          .fn<ClassicMELCloudDevice['getSetting']>()
          .mockReturnValue(false),
        getSettings: vi
          .fn<() => Record<string, unknown>>()
          .mockReturnValue({ always_on: true }),
        onSettings: vi.fn<() => Promise<void>>().mockResolvedValue(),
        setSettings: vi.fn<() => Promise<void>>().mockResolvedValue(),
      })
      const otherDevice = mock<ClassicMELCloudDevice>({
        driver: { id: 'melcloud_atw' },
        getSetting: vi
          .fn<ClassicMELCloudDevice['getSetting']>()
          .mockReturnValue(false),
        getSettings: vi
          .fn<() => Record<string, unknown>>()
          .mockReturnValue({ always_on: true }),
        onSettings: vi.fn<() => Promise<void>>().mockResolvedValue(),
        setSettings: vi.fn<() => Promise<void>>().mockResolvedValue(),
      })
      mockGetDrivers.mockReturnValue({
        melcloud: createMockDriver([mockDevice]),
        melcloud_atw: createMockDriver([otherDevice], 'melcloud_atw'),
      })
      await app.onInit()

      const settings = mock<Settings>({ always_on: true })
      await app.updateDeviceSettings({ driverId: 'melcloud', settings })

      expect(mockDevice.setSettings).toHaveBeenCalledWith({ always_on: true })
      expect(otherDevice.setSettings).not.toHaveBeenCalled()
    })
  })

  describe('frost protection settings update', () => {
    it('should delegate to facade and not throw on success', async () => {
      await initWithFacade(
        app,
        mock<Classic.ZoneFacade>({
          updateFrostProtection: mockUpdateResult(null),
        }),
      )

      await expect(
        app.updateTargetFrostProtection(
          'buildings_1',
          mock<ProtectionUpdate>(),
        ),
      ).resolves.toBeUndefined()
    })

    it('should throw on attribute errors', async () => {
      await initWithFacade(
        app,
        mock<Classic.ZoneFacade>({
          updateFrostProtection: mockUpdateResult({ min: ['Too low'] }),
        }),
      )

      await expect(
        app.updateTargetFrostProtection(
          'buildings_1',
          mock<ProtectionUpdate>(),
        ),
      ).rejects.toThrow('min: Too low')
    })
  })

  describe('holiday mode settings update', () => {
    it('should delegate to facade and not throw on success', async () => {
      await initWithFacade(
        app,
        mock<Classic.ZoneFacade>({ updateHolidayMode: mockUpdateResult(null) }),
      )

      await expect(
        app.updateTargetHolidayMode('buildings_1', mock<HolidayModeUpdate>()),
      ).resolves.toBeUndefined()
    })

    // One clock for every entry point: an absent bound is completed on
    // the HOMEY's clock, never the caller's — the settings page used to
    // stamp the phone's here (#1595).
    it("should complete absent bounds on the Homey's clock", async () => {
      const updateHolidayMode = mockUpdateResult(null)
      await initWithFacade(app, mock<Classic.ZoneFacade>({ updateHolidayMode }))
      vi.spyOn(Temporal.Now, 'plainDateTimeISO').mockReturnValue(
        Temporal.PlainDateTime.from('2026-08-18T09:30:00'),
      )
      try {
        await app.updateTargetHolidayMode('buildings_1', {
          endDate: '2026-08-25T12:00',
          isEnabled: true,
        })
      } finally {
        vi.mocked(Temporal.Now.plainDateTimeISO).mockRestore()
      }

      expect(updateHolidayMode).toHaveBeenCalledWith({
        endDate: '2026-08-25T12:00',
        isEnabled: true,
        startDate: '2026-08-18T09:30:00',
      })
    })

    it('should throw on attribute errors', async () => {
      const mockFacade = mock<Classic.ZoneFacade>({
        updateHolidayMode: mockUpdateResult({ date: ['Invalid date'] }),
      })
      await initWithFacade(app, mockFacade)

      await expect(
        app.updateTargetHolidayMode('buildings_1', mock<HolidayModeUpdate>()),
      ).rejects.toThrow('date: Invalid date')
    })

    // One rule for every entry point, said in the user's language
    // before any account is asked: MELCloud Home stores a window that
    // ends before it starts without a word, and the library's own
    // refusal of one is in English.
    describe('window checks', () => {
      beforeEach(() => {
        vi.spyOn(Temporal.Now, 'plainDateTimeISO').mockReturnValue(
          Temporal.PlainDateTime.from('2026-08-18T09:30:00'),
        )
      })

      afterEach(() => {
        vi.mocked(Temporal.Now.plainDateTimeISO).mockRestore()
      })

      it.each([
        {
          expected: 'errors.invalidHolidayModeEnd',
          label: 'ends in the past',
          settings: { endDate: '2026-08-17T12:00', isEnabled: true },
        },
        {
          expected: 'errors.invalidHolidayModeEnd',
          label: 'ends now',
          settings: { endDate: '2026-08-18T09:30', isEnabled: true },
        },
        {
          expected: 'errors.invalidHolidayModeEnd',
          label: 'has no end',
          settings: { isEnabled: true },
        },
        {
          expected: 'errors.invalidHolidayModeOrder',
          label: 'ends before it starts',
          settings: {
            endDate: '2026-08-25T12:00',
            isEnabled: true,
            startDate: '2026-08-26T08:00',
          },
        },
        {
          expected: 'errors.invalidHolidayModeOrder',
          label: 'ends as it starts',
          settings: {
            endDate: '2026-08-25T12:00',
            isEnabled: true,
            startDate: '2026-08-25T12:00',
          },
        },
      ])(
        'should refuse an enabled window that $label',
        async ({ expected, settings }) => {
          const updateHolidayMode = mockUpdateResult(null)
          await initWithFacade(
            app,
            mock<Classic.ZoneFacade>({ updateHolidayMode }),
          )

          await expect(
            app.updateTargetHolidayMode('buildings_1', settings),
          ).rejects.toThrow(expected)
          expect(updateHolidayMode).not.toHaveBeenCalled()
        },
      )

      // A start already past reads "from now", which is the library's to
      // send; and a window that is turned off is not judged at all.
      it.each([
        {
          label: 'a window already begun',
          settings: {
            endDate: '2026-08-25T12:00',
            isEnabled: true,
            startDate: '2026-08-11T08:00',
          },
        },
        {
          label: 'the dates of a window it turns off, whatever they say',
          settings: {
            endDate: '2026-08-11T08:00',
            isEnabled: false,
            startDate: '2026-08-17T12:00',
          },
        },
      ])('should pass on $label', async ({ settings }) => {
        const updateHolidayMode = mockUpdateResult(null)
        await initWithFacade(
          app,
          mock<Classic.ZoneFacade>({ updateHolidayMode }),
        )

        await app.updateTargetHolidayMode('buildings_1', settings)

        expect(updateHolidayMode).toHaveBeenCalledWith(settings)
      })
    })
  })

  // The capability cards are app-level and shared by every driver their
  // device filter names: one listener per declared card, generic over the
  // device, and none for an id naming no capability.
  describe('capability flow cards', () => {
    beforeEach(() => {
      mockGetActionCard.mockClear()
      mockActionRegisterRun.mockClear()
      mockGetConditionCard.mockClear()
      mockConditionRegisterRun.mockClear()
      Object.defineProperty(app.homey, 'manifest', {
        configurable: true,
        value: {
          drivers: [
            {
              capabilities: [
                'alarm_generic.defrost',
                'onoff',
                'thermostat_mode.zone2',
              ],
              id: 'melcloud_atw',
            },
            { capabilities: ['onoff'], id: 'home-melcloud_atw' },
          ],
          flow: {
            actions: [
              { id: 'holiday_mode_action' },
              { id: 'onoff_action' },
              { id: 'thermostat_mode.zone2_action' },
            ],
            conditions: [
              { id: 'alarm_generic.defrost_condition' },
              { id: 'holiday_mode_condition' },
              { id: 'thermostat_mode.zone2_condition' },
            ],
          },
          version: '1.0.0',
        },
      })
    })

    it('should register each declared capability card once, whatever drivers share it', async () => {
      await app.onInit()

      expect(mockGetActionCard.mock.calls.map(([id]) => id)).toStrictEqual([
        'holiday_mode_action',
        'holiday_mode_with_time_action',
        'holiday_mode_false_action',
        'refresh_action',
        'onoff_action',
        'thermostat_mode.zone2_action',
      ])
      expect(mockGetConditionCard.mock.calls.map(([id]) => id)).toStrictEqual([
        'holiday_mode_condition',
        'alarm_generic.defrost_condition',
        'thermostat_mode.zone2_condition',
      ])
    })

    it('should compare a condition with the argument named after the capability root', async () => {
      await app.onInit()
      const listener = getRunListener(
        mockGetConditionCard,
        mockConditionRegisterRun,
        'thermostat_mode.zone2_condition',
      )
      const getCapabilityValue = vi
        .fn<(capability: string) => unknown>()
        .mockReturnValue('heat')

      expect(
        listener({ device: { getCapabilityValue }, thermostat_mode: 'heat' }),
      ).toBe(true)
      expect(
        listener({ device: { getCapabilityValue }, thermostat_mode: 'cool' }),
      ).toBe(false)
      expect(getCapabilityValue).toHaveBeenCalledWith('thermostat_mode.zone2')
    })

    it('should answer a boolean capability condition with its value', async () => {
      await app.onInit()
      const listener = getRunListener(
        mockGetConditionCard,
        mockConditionRegisterRun,
        'alarm_generic.defrost_condition',
      )

      expect(
        listener({
          device: {
            getCapabilityValue: vi
              .fn<(capability: string) => unknown>()
              .mockReturnValue(true),
          },
        }),
      ).toBe(true)
    })

    it('should forward an action argument to the device capability listener', async () => {
      await app.onInit()
      const listener = getRunListener(
        mockGetActionCard,
        mockActionRegisterRun,
        'thermostat_mode.zone2_action',
      )
      const triggerCapabilityListener = vi
        .fn<(capability: string, value: unknown) => Promise<void>>()
        .mockResolvedValue()
      await listener({
        device: { triggerCapabilityListener },
        thermostat_mode: 'cool',
      })

      expect(triggerCapabilityListener).toHaveBeenCalledWith(
        'thermostat_mode.zone2',
        'cool',
      )
    })

    // A declared card the runtime cannot hand out is a contract break: the
    // throw surfaces from \`onInit\` instead of being swallowed.
    it('should surface a declared card the runtime cannot hand out', async () => {
      const failure = new Error('Card not found')
      mockGetActionCard.mockImplementation((id) => {
        if (id === 'onoff_action') {
          throw failure
        }
        return {
          registerArgumentAutocompleteListener: mockActionRegisterAutocomplete,
          registerRunListener: mockActionRegisterRun,
        }
      })

      await expect(app.onInit()).rejects.toBe(failure)
    })
  })

  describe('holiday mode flow cards', () => {
    const zoneArg = { id: 'buildings_1' } as const

    beforeEach(() => {
      vi.spyOn(Temporal.Now, 'plainDateTimeISO').mockReturnValue(
        Temporal.PlainDateTime.from(FIXED_NOW),
      )
    })

    afterEach(() => {
      vi.mocked(Temporal.Now.plainDateTimeISO).mockRestore()
    })

    describe('zone autocomplete', () => {
      it('should filter zones by query, suffixing leaves and carrying the value', async () => {
        mockFacadeManagerGetZones.mockReturnValue([
          {
            buildingName: 'Home',
            id: 1,
            level: 0,
            model: 'buildings',
            name: 'Home',
          },
          {
            buildingName: 'Home',
            id: 2,
            level: 1,
            model: 'devices',
            name: 'Living room unit',
          },
        ])
        await app.onInit()

        const autocomplete = getMockCallArg<(query: string) => unknown>(
          mockActionRegisterAutocomplete,
          0,
          1,
        )

        // The item carries only its `${model}_${id}` value and a
        // building-suffixed display name — the run listener parses the value.
        expect(autocomplete('liv')).toStrictEqual([
          { id: 'devices_2', name: 'Living room unit (Home)' },
        ])

        expect(autocomplete('')).toHaveLength(2)
      })

      // One house, one holiday: a building both accounts list under one
      // name is ONE item in place of its two buildings, no account
      // named, and its units keep their building suffix.
      it('should offer a house both accounts share once', async () => {
        // Paired from every building the accounts list, not only those
        // that hold an air-to-air unit.
        mockFacadeManagerGetBuildings.mockImplementation(({ type } = {}) =>
          type === undefined ? [maisonZone(1)] : [],
        )
        mockFacadeManagerGetZones.mockReturnValue([
          maisonZone(1),
          {
            buildingName: 'Maison',
            id: 10,
            level: 1,
            model: 'devices',
            name: 'Salon',
          },
        ])
        mockHomeFacadeManagerGetZones.mockImplementation(({ type } = {}) =>
          type === undefined
            ? [
                homeMaison,
                {
                  buildingName: 'Maison',
                  deviceType: 'atw',
                  id: 'guid-9',
                  level: 1,
                  model: 'homeDevices',
                  name: 'Ecodan',
                },
              ]
            : [],
        )
        await app.onInit()

        expect(listHolidayZones()).toStrictEqual([
          { id: 'homeDevices_guid-9', name: 'Ecodan (Maison)' },
          { id: 'mergedBuildings_1_b-1', name: 'Maison' },
          { id: 'devices_10', name: 'Salon (Maison)' },
        ])
      })

      // A name either account holds twice is no single house: a holiday
      // Flow bound to the wrong building would put another house on
      // holiday, so each keeps its own account's tag.
      it('should tag a name either account holds twice', async () => {
        const maisons = [maisonZone(1), maisonZone(2)]
        mockFacadeManagerGetBuildings.mockReturnValue(maisons)
        mockFacadeManagerGetZones.mockReturnValue(maisons)
        mockHomeFacadeManagerGetZones.mockReturnValue([homeMaison])
        await app.onInit()

        expect(listHolidayZones()).toStrictEqual([
          { id: 'buildings_1', name: 'Maison [Classic]' },
          { id: 'buildings_2', name: 'Maison [Classic]' },
          { id: 'homeBuildings_b-1', name: 'Maison [Home]' },
        ])
      })

      it('should serve the condition card with the same autocomplete', async () => {
        mockFacadeManagerGetZones.mockReturnValue([
          {
            buildingName: 'Home',
            id: 1,
            level: 0,
            model: 'buildings',
            name: 'Home',
          },
        ])
        await app.onInit()

        const autocomplete = getMockCallArg<(query: string) => unknown>(
          mockConditionRegisterAutocomplete,
          0,
          1,
        )

        expect(autocomplete('home')).toStrictEqual([
          { id: 'buildings_1', name: 'Home' },
        ])
      })

      it('should mix Classic zones with Home buildings and devices, sorted', async () => {
        mockFacadeManagerGetZones.mockReturnValue([
          {
            buildingName: 'Maison',
            id: 1,
            level: 0,
            model: 'buildings',
            name: 'Maison',
          },
        ])
        mockHomeFacadeManagerGetZones.mockReturnValue([
          {
            buildingName: 'Chalet',
            id: 'chalet-1',
            level: 0,
            model: 'homeBuildings',
            name: 'Chalet',
          },
          {
            buildingName: 'Chalet',
            deviceType: 'ata',
            id: 'guid-9',
            level: 1,
            model: 'homeDevices',
            name: 'Salon',
          },
        ])
        await app.onInit()

        const autocomplete = getMockCallArg<(query: string) => unknown>(
          mockActionRegisterAutocomplete,
          0,
          1,
        )

        // One sorted list: the Classic building, the Home building (a batched
        // group) and its suffixed device — each keyed by its routing value.
        expect(autocomplete('')).toStrictEqual([
          { id: 'homeBuildings_chalet-1', name: 'Chalet' },
          { id: 'buildings_1', name: 'Maison' },
          { id: 'homeDevices_guid-9', name: 'Salon (Chalet)' },
        ])
      })
    })

    describe('action run listener', () => {
      it('should end at midnight, N days out, starting now', async () => {
        const mockUpdateHolidayMode = mockUpdateResult(null)
        await initWithHolidayModeFacade(app, {
          updateHolidayMode: mockUpdateHolidayMode,
        })

        await getActionRunListener()({ duration: 3, zone: zoneArg })

        // Start = now; end = the start of the day 3 days out (00:00), not
        // the trigger time.
        expect(
          getMockCallArg<HolidayModeUpdate>(mockUpdateHolidayMode, 0, 0),
        ).toStrictEqual({
          endDate: '2026-07-22T00:00:00',
          isEnabled: true,
          startDate: '2026-07-19T08:30:00',
        })
      })

      it('should disable holiday mode for a zero duration', async () => {
        const mockUpdateHolidayMode = mockUpdateResult(null)
        await initWithHolidayModeFacade(app, {
          updateHolidayMode: mockUpdateHolidayMode,
        })

        await getActionRunListener()({ duration: 0, zone: zoneArg })

        // Disabled: the window bounds are stamped at now and ignored.
        expect(
          getMockCallArg<HolidayModeUpdate>(mockUpdateHolidayMode, 0, 0),
        ).toStrictEqual({
          endDate: '2026-07-19T08:30:00',
          isEnabled: false,
          startDate: '2026-07-19T08:30:00',
        })
      })

      it('should batch a Home device window via the Home endpoint', async () => {
        await app.onInit()
        const updateHolidayMode = vi
          .fn<() => Promise<void>>()
          .mockResolvedValue()
        stubHomeDevice({ updateHolidayMode })

        await getActionRunListener()({ duration: 3, zone: homeHolidayZone })

        // Start = now (matching the Classic path's omitted `from`), end =
        // midnight 3 days out; the device facade writes its own unit.
        expect(updateHolidayMode).toHaveBeenCalledWith({
          endDate: '2026-07-22T00:00:00',
          isEnabled: true,
          startDate: '2026-07-19T08:30:00',
        })
      })

      it('should batch a Home building window across its devices', async () => {
        await app.onInit()
        const updateHolidayMode = vi
          .fn<() => Promise<void>>()
          .mockResolvedValue()
        mockHomeFacadeManagerGetBuilding.mockReturnValue({ updateHolidayMode })

        await getActionRunListener()({
          duration: 3,
          zone: { id: 'homeBuildings_b1' },
        })

        // A whole Home building batches the one window over its members
        // — the fan-out lives in the library's building facade.
        expect(updateHolidayMode).toHaveBeenCalledWith({
          endDate: '2026-07-22T00:00:00',
          isEnabled: true,
          startDate: '2026-07-19T08:30:00',
        })
      })

      // Tokens dropped into the duration field arrive as numbers or
      // numeric strings and bypass the manifest min/max/step.
      it('should accept a numeric string duration from a token', async () => {
        const mockUpdateHolidayMode = mockUpdateResult(null)
        await initWithHolidayModeFacade(app, {
          updateHolidayMode: mockUpdateHolidayMode,
        })

        await getActionRunListener()({ duration: '3', zone: zoneArg })

        expect(
          getMockCallArg<HolidayModeUpdate>(mockUpdateHolidayMode, 0, 0)
            .endDate,
        ).toBe('2026-07-22T00:00:00')
      })

      it.each([1.5, -1, 366, 'holidays', '', false, true, null])(
        'should reject the out-of-contract duration %j',
        async (duration) => {
          const mockUpdateHolidayMode = mockUpdateResult(null)
          await initWithHolidayModeFacade(app, {
            updateHolidayMode: mockUpdateHolidayMode,
          })

          await expect(
            getActionRunListener()({ duration, zone: zoneArg }),
          ).rejects.toThrow('errors.invalidDuration')

          expect(mockUpdateHolidayMode).not.toHaveBeenCalled()
        },
      )
    })

    describe('with-time action run listener', () => {
      it('should end at the chosen time, N days out, starting now', async () => {
        const mockUpdateHolidayMode = mockUpdateResult(null)
        await initWithHolidayModeFacade(app, {
          updateHolidayMode: mockUpdateHolidayMode,
        })

        await getWithTimeRunListener()({
          duration: 5,
          time: '10:00',
          zone: zoneArg,
        })

        // Start = now; end is that time 5 days out.
        expect(
          getMockCallArg<HolidayModeUpdate>(mockUpdateHolidayMode, 0, 0),
        ).toStrictEqual({
          endDate: '2026-07-24T10:00:00',
          isEnabled: true,
          startDate: '2026-07-19T08:30:00',
        })
      })

      // Zero days is not a disable here: it ends the same day at the time.
      it('should end today for a zero duration', async () => {
        const mockUpdateHolidayMode = mockUpdateResult(null)
        await initWithHolidayModeFacade(app, {
          updateHolidayMode: mockUpdateHolidayMode,
        })

        await getWithTimeRunListener()({
          duration: 0,
          time: '10:00',
          zone: zoneArg,
        })

        expect(
          getMockCallArg<HolidayModeUpdate>(mockUpdateHolidayMode, 0, 0),
        ).toStrictEqual({
          endDate: '2026-07-19T10:00:00',
          isEnabled: true,
          startDate: '2026-07-19T08:30:00',
        })
      })

      it('should reject an end that is not after now', async () => {
        const mockUpdateHolidayMode = mockUpdateResult(null)
        await initWithHolidayModeFacade(app, {
          updateHolidayMode: mockUpdateHolidayMode,
        })

        await expect(
          getWithTimeRunListener()({
            duration: 0,
            time: '06:00',
            zone: zoneArg,
          }),
        ).rejects.toThrow('errors.invalidHolidayModeEnd')

        expect(mockUpdateHolidayMode).not.toHaveBeenCalled()
      })

      it.each([1.5, -1, 366, 'holidays', '', false, true, null])(
        'should reject the out-of-contract duration %j',
        async (duration) => {
          const mockUpdateHolidayMode = mockUpdateResult(null)
          await initWithHolidayModeFacade(app, {
            updateHolidayMode: mockUpdateHolidayMode,
          })

          await expect(
            getWithTimeRunListener()({
              duration,
              time: '10:00',
              zone: zoneArg,
            }),
          ).rejects.toThrow('errors.invalidDuration')

          expect(mockUpdateHolidayMode).not.toHaveBeenCalled()
        },
      )

      it.each(['24:00', '10:60', '1000', 'noon', '', 15, null])(
        'should reject the invalid end time %j',
        async (time) => {
          const mockUpdateHolidayMode = mockUpdateResult(null)
          await initWithHolidayModeFacade(app, {
            updateHolidayMode: mockUpdateHolidayMode,
          })

          await expect(
            getWithTimeRunListener()({ duration: 5, time, zone: zoneArg }),
          ).rejects.toThrow('errors.invalidTime')

          expect(mockUpdateHolidayMode).not.toHaveBeenCalled()
        },
      )
    })

    describe('false action run listener', () => {
      it('should clear the holiday mode window', async () => {
        const mockUpdateHolidayMode = mockUpdateResult(null)
        await initWithHolidayModeFacade(app, {
          updateHolidayMode: mockUpdateHolidayMode,
        })

        await getFalseRunListener()({ zone: zoneArg })

        expect(
          getMockCallArg<HolidayModeUpdate>(mockUpdateHolidayMode, 0, 0),
        ).toStrictEqual({
          endDate: '2026-07-19T08:30:00',
          isEnabled: false,
          startDate: '2026-07-19T08:30:00',
        })
      })

      it('should disable holiday mode on a Home device', async () => {
        await app.onInit()
        const updateHolidayMode = vi
          .fn<() => Promise<void>>()
          .mockResolvedValue()
        stubHomeDevice({ updateHolidayMode })

        await getFalseRunListener()({ zone: homeHolidayZone })

        expect(updateHolidayMode).toHaveBeenCalledWith({
          endDate: '2026-07-19T08:30:00',
          isEnabled: false,
          startDate: '2026-07-19T08:30:00',
        })
      })
    })

    describe('condition run listener', () => {
      it.each([true, false])(
        'should mirror the holiday mode state %s',
        async (isEnabled) => {
          await initWithHolidayModeFacade(app, {
            getHolidayMode: vi
              .fn<() => Promise<Result<HolidayModeState | null>>>()
              .mockResolvedValue(ok(mock<HolidayModeState>({ isEnabled }))),
          })

          const run = getMockCallArg<
            (args: { zone: typeof zoneArg }) => Promise<boolean>
          >(mockConditionRegisterRun, 0, 0)

          await expect(run({ zone: zoneArg })).resolves.toBe(isEnabled)
        },
      )

      it.each([
        { holidayMode: { isEnabled: true }, shouldBeOn: true },
        { holidayMode: { isEnabled: false }, shouldBeOn: false },
        // No holiday data on the facade reads as "off".
        { holidayMode: null, shouldBeOn: false },
      ])(
        'should mirror a Home device holiday state ($shouldBeOn)',
        async ({ holidayMode, shouldBeOn }) => {
          await app.onInit()
          stubHomeDevice({
            getHolidayMode: vi
              .fn<() => Promise<unknown>>()
              .mockResolvedValue(ok(holidayMode)),
          })

          const run = getMockCallArg<
            (args: { zone: TestHolidayZone }) => Promise<boolean>
          >(mockConditionRegisterRun, 0, 0)

          await expect(run({ zone: homeHolidayZone })).resolves.toBe(shouldBeOn)
        },
      )

      // A house both accounts share is on holiday when both say so.
      it.each([
        { isClassicOn: true, isHomeOn: true, shouldBeOn: true },
        { isClassicOn: true, isHomeOn: false, shouldBeOn: false },
        // The Home building's own units disagree.
        { isClassicOn: true, isHomeOn: null, shouldBeOn: false },
        { isClassicOn: false, isHomeOn: false, shouldBeOn: false },
      ])(
        'should read a shared house as on holiday when both accounts are ($isClassicOn, $isHomeOn)',
        async ({ isClassicOn, isHomeOn, shouldBeOn }) => {
          const bounds = { endDate: null, startDate: null }
          setupHouse({
            classic: {
              getHolidayMode: mockRead(
                ok({ ...bounds, isEnabled: isClassicOn }),
              ),
            },
            home: {
              getHolidayMode: mockRead(ok({ ...bounds, isEnabled: isHomeOn })),
            },
          })
          await app.onInit()

          const run = getMockCallArg<
            (args: { zone: TestHolidayZone }) => Promise<boolean>
          >(mockConditionRegisterRun, 0, 0)

          await expect(run({ zone: { id: MERGED_VALUE } })).resolves.toBe(
            shouldBeOn,
          )
        },
      )

      it.each([
        { isAggregateEnabled: true, shouldBeOn: true },
        // Devices disagree: the building aggregate is "mixed", read as off.
        { isAggregateEnabled: null, shouldBeOn: false },
      ])(
        'should mirror a Home building holiday state ($shouldBeOn)',
        async ({ isAggregateEnabled, shouldBeOn }) => {
          await app.onInit()
          mockHomeFacadeManagerGetBuilding.mockReturnValue({
            getHolidayMode: vi
              .fn<() => Promise<unknown>>()
              .mockResolvedValue(
                ok({
                  endDate: null,
                  isEnabled: isAggregateEnabled,
                  startDate: null,
                }),
              ),
          })

          const run = getMockCallArg<
            (args: { zone: TestHolidayZone }) => Promise<boolean>
          >(mockConditionRegisterRun, 0, 0)

          await expect(run({ zone: { id: 'homeBuildings_b1' } })).resolves.toBe(
            shouldBeOn,
          )
        },
      )
    })
  })

  // The card a Flow runs when a change was made outside Homey, such as
  // the one the MELCloud connector for Claude starts after each write.
  describe('refresh flow card', () => {
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
      mockSetTimeout.mockImplementation((callback, ms) =>
        setTimeout(callback, ms),
      )
      mockClearTimeout.mockImplementation((timer) => {
        clearTimeout(timer)
      })
    })

    afterEach(() => {
      vi.useRealTimers()
      mockSetTimeout.mockReset()
      mockClearTimeout.mockReset()
    })

    it('should read each account once the settle window of a write is over', async () => {
      await app.onInit()

      const done = getRefresh()({})
      await vi.advanceTimersByTimeAsync(2999)

      expect(mockApiInstance.fetch).not.toHaveBeenCalled()
      expect(mockHomeApiInstance.fetch).not.toHaveBeenCalled()

      await vi.advanceTimersByTimeAsync(1)
      await done

      expect(mockApiInstance.fetch).toHaveBeenCalledTimes(1)
      expect(mockHomeApiInstance.fetch).toHaveBeenCalledTimes(1)
    })

    // A change made 2.9 s after the first gets the whole window: read
    // sooner, it would show the value from before until the next sync.
    it('should restart the window at each request, and read once after the last', async () => {
      await app.onInit()
      const refresh = getRefresh()

      const first = refresh({})
      await vi.advanceTimersByTimeAsync(2900)
      const second = refresh({})
      await vi.advanceTimersByTimeAsync(2999)

      expect(mockApiInstance.fetch).not.toHaveBeenCalled()

      await vi.advanceTimersByTimeAsync(1)
      await Promise.all([first, second])

      expect(mockApiInstance.fetch).toHaveBeenCalledTimes(1)
      expect(mockHomeApiInstance.fetch).toHaveBeenCalledTimes(1)
    })

    it('should end once the read is over, and wait anew for a request made while it reads', async () => {
      await app.onInit()
      const refresh = getRefresh()
      const read = Promise.withResolvers<unknown[]>()
      mockApiInstance.fetch.mockReturnValueOnce(read.promise)
      const onEnd = vi.fn<() => void>()

      const first = (async (): Promise<void> => {
        await refresh({})
        onEnd()
      })()
      await vi.advanceTimersByTimeAsync(3000)
      const second = refresh({})

      expect(onEnd).not.toHaveBeenCalled()

      read.resolve([])
      await first

      expect(mockApiInstance.fetch).toHaveBeenCalledTimes(1)

      await vi.advanceTimersByTimeAsync(3000)
      await second

      expect(mockApiInstance.fetch).toHaveBeenCalledTimes(2)
      expect(mockHomeApiInstance.fetch).toHaveBeenCalledTimes(2)
    })

    it('should read only the accounts signed in when the window is over', async () => {
      await app.onInit()

      const done = getRefresh()({})
      mockHomeApiInstance.isAuthenticated.mockReturnValue(false)
      await vi.advanceTimersByTimeAsync(3000)
      await done

      expect(mockApiInstance.fetch).toHaveBeenCalledTimes(1)
      expect(mockHomeApiInstance.fetch).not.toHaveBeenCalled()
    })
  })

  describe('home target settings', () => {
    it('reads a Home device frost protection through the target route', async () => {
      await app.onInit()
      const state = { isEnabled: true, max: 12, min: 6 }
      stubHomeDevice({
        getFrostProtection: vi
          .fn<() => Promise<unknown>>()
          .mockResolvedValue(ok(state)),
      })

      await expect(
        app.getTargetFrostProtection('homeDevices_guid-1'),
      ).resolves.toBe(state)
    })

    it('writes a Home device frost protection through its facade', async () => {
      await app.onInit()
      const updateFrostProtection = vi
        .fn<() => Promise<void>>()
        .mockResolvedValue()
      stubHomeDevice({ updateFrostProtection })

      await app.updateTargetFrostProtection('homeDevices_guid-1', {
        isEnabled: true,
        max: 16,
        min: 4,
      })

      expect(updateFrostProtection).toHaveBeenCalledWith({
        isEnabled: true,
        max: 16,
        min: 4,
      })
    })

    it('reads a Home device overheat protection without a type guard', async () => {
      await app.onInit()
      const state = { isEnabled: true, max: 37, min: 35 }
      stubHomeDevice({
        getOverheatProtection: vi
          .fn<() => Promise<unknown>>()
          .mockResolvedValue(ok(state)),
      })

      await expect(
        app.getTargetOverheatProtection('homeDevices_guid-1'),
      ).resolves.toBe(state)
    })

    it('reads null overheat protection for a Classic target', async () => {
      await app.onInit()

      await expect(
        app.getTargetOverheatProtection('devices_1'),
      ).resolves.toBeNull()
    })

    it('refuses an overheat write addressed to a Classic target', async () => {
      await app.onInit()

      await expect(
        app.updateTargetOverheatProtection('devices_1', {
          isEnabled: true,
          max: 37,
          min: 35,
        }),
      ).rejects.toThrow('errors.deviceNotFound')
    })

    it('writes a Home device overheat protection through its facade', async () => {
      await app.onInit()
      const updateOverheatProtection = vi
        .fn<() => Promise<void>>()
        .mockResolvedValue()
      stubHomeDevice({ updateOverheatProtection })

      await app.updateTargetOverheatProtection('homeDevices_guid-1', {
        isEnabled: true,
        max: 37,
        min: 35,
      })

      expect(updateOverheatProtection).toHaveBeenCalledWith({
        isEnabled: true,
        max: 37,
        min: 35,
      })
    })

    it('reads the building aggregates through the building facade', async () => {
      await app.onInit()
      const aggregate = { isEnabled: true, max: null, min: 6 }
      mockHomeFacadeManagerGetBuilding.mockReturnValue({
        getFrostProtection: vi
          .fn<() => Promise<unknown>>()
          .mockResolvedValue(ok(aggregate)),
      })

      await expect(
        app.getTargetFrostProtection('homeBuildings_b1'),
      ).resolves.toBe(aggregate)
      expect(mockHomeFacadeManagerGetBuilding).toHaveBeenCalledWith('b1')
    })

    it('writes the building batches through the building facade', async () => {
      await app.onInit()
      const updateHolidayMode = vi.fn<() => Promise<void>>().mockResolvedValue()
      const updateOverheatProtection = vi
        .fn<() => Promise<void>>()
        .mockResolvedValue()
      mockHomeFacadeManagerGetBuilding.mockReturnValue({
        updateHolidayMode,
        updateOverheatProtection,
      })

      await app.updateTargetHolidayMode('homeBuildings_b1', {
        endDate: '2099-08-05T00:00',
        isEnabled: true,
        startDate: '2099-08-01T00:00',
      })
      await app.updateTargetOverheatProtection('homeBuildings_b1', {
        isEnabled: false,
        max: 37,
        min: 35,
      })

      expect(updateHolidayMode).toHaveBeenCalledWith({
        endDate: '2099-08-05T00:00',
        isEnabled: true,
        startDate: '2099-08-01T00:00',
      })
      expect(updateOverheatProtection).toHaveBeenCalledWith({
        isEnabled: false,
        max: 37,
        min: 35,
      })
    })

    // A window that reaches units on several clocks is one write per
    // clock: their failures travel as one message, each reason once.
    it('reports each clock failure of a building holiday write', async () => {
      await app.onInit()
      mockHomeFacadeManagerGetBuilding.mockReturnValue({
        updateHolidayMode: vi
          .fn<() => Promise<void>>()
          .mockRejectedValue(
            new AggregateError(
              [createTransportFailure(), new Error('Unit refused')],
              'Holiday mode update failed on unit clocks',
            ),
          ),
      })

      await expect(
        app.updateTargetHolidayMode('homeBuildings_b1', {
          endDate: '2099-08-05T00:00',
          isEnabled: true,
          startDate: '2099-08-01T00:00',
        }),
      ).rejects.toThrow(
        /^Holiday mode update failed on unit clocks: fetch failed; Unit refused$/v,
      )
    })

    it('serves the library picker list unfiltered when no type is given', async () => {
      const zones = [
        {
          buildingName: 'Alpha',
          id: 'b1',
          level: 0,
          model: 'homeBuildings',
          name: 'Alpha',
        },
        {
          buildingName: 'Alpha',
          deviceType: 'ata',
          id: 'd1',
          level: 1,
          model: 'homeDevices',
          name: 'Xray',
        },
      ]
      mockHomeFacadeManagerGetZones.mockReturnValue(zones)
      await app.onInit()

      expect(app.getHomeTargets()).toStrictEqual(zones)
      expect(mockHomeFacadeManagerGetZones).toHaveBeenCalledWith({
        type: undefined,
      })
    })
  })

  describe('getDriverSettings with login settings', () => {
    it('should extract login settings from pair config', async () => {
      const driversWithLogin: DriverManifest[] = [
        {
          capabilities: [],
          class: 'thermostat',
          id: 'melcloud',
          name: { en: 'melcloud' },
          pair: [
            {
              id: 'login',
              options: {
                passwordLabel: { en: 'Password' },
                passwordPlaceholder: 'Enter password',
                usernameLabel: { en: 'Username' },
                usernamePlaceholder: 'Enter username',
              },
            },
          ],
        },
      ]
      Object.defineProperty(app.homey, 'manifest', {
        configurable: true,
        value: {
          drivers: driversWithLogin,
          flow: mockManifestFlow,
          version: '1.0.0',
        },
      })
      await app.onInit()

      const { login: loginSettings } = app.getDriverSettings()

      expect(loginSettings).toBeDefined()
      expect(loginSettings?.length).toBe(2)
    })
  })

  describe('changelog language fallback', () => {
    it('should still announce in English when the language is not in the changelog', async () => {
      mockGetLanguage.mockReturnValue('ja')
      mockSettingsGet.mockReturnValue('0.9.0')
      app = createApp()
      await app.onInit()

      expect(mockSetTimeout).toHaveBeenCalledTimes(1)

      const callback = getMockCallArg<() => void>(mockSetTimeout, 0, 0)
      callback()
      await settleDetached()

      expect(mockCreateNotification).toHaveBeenCalledWith({
        excerpt: 'English changelog',
      })
    })

    it('should still announce the versions in between when the running version has no entry', async () => {
      mockSettingsGet.mockReturnValue('0.9.0')
      app = createApp()
      Object.defineProperty(app.homey, 'manifest', {
        configurable: true,
        value: { drivers: [], flow: mockManifestFlow, version: '9.9.9' },
      })
      await app.onInit()

      expect(mockSetTimeout).toHaveBeenCalledTimes(1)
    })
  })

  describe('notification setTimeout callback', () => {
    it('should create notification and set notifiedVersion on success', async () => {
      mockSettingsGet.mockReturnValue('0.9.0')
      mockCreateNotification.mockResolvedValue()
      await app.onInit()

      expect(mockSetTimeout).toHaveBeenCalledTimes(1)

      const callback = getMockCallArg<() => void>(mockSetTimeout, 0, 0)
      callback()
      await settleDetached()

      expect(mockCreateNotification).toHaveBeenCalledWith({
        excerpt: 'English changelog',
      })
      expect(mockSettingsSet).toHaveBeenCalledWith('notifiedVersion', '1.0.0')
    })

    it('should not throw when notification creation fails', async () => {
      mockSettingsGet.mockReturnValue('0.9.0')
      mockCreateNotification.mockRejectedValue(new Error('fail'))
      await app.onInit()

      const callback = getMockCallArg<() => void>(mockSetTimeout, 0, 0)
      callback()
      await settleDetached()

      expect(mockCreateNotification).toHaveBeenCalledTimes(1)
    })
  })

  describe('widget listener query filtering', () => {
    it('should serve matching classic zones, classic devices and home devices to the ata-group-setting widget', async () => {
      const { mockRegisterAta } = setupWidgetListeners()
      mockFacadeManagerGetZones.mockReturnValue([
        {
          buildingName: 'Building 1',
          id: 1,
          level: 0,
          model: 'buildings',
          name: 'Building 1',
        },
        {
          buildingName: 'Office',
          id: 2,
          level: 0,
          model: 'buildings',
          name: 'Office',
        },
        {
          buildingName: 'Building 1',
          id: 10,
          level: 1,
          model: 'devices',
          name: 'Building unit',
        },
        {
          buildingName: 'Office',
          id: 11,
          level: 1,
          model: 'devices',
          name: 'Building two',
        },
      ])
      // The library sorts each list on its own; the two come back as one,
      // name-sorted on the building-suffixed names: the two `Building two`
      // leaves order by their building, Maison before Office.
      stubHomeZones([
        { buildingName: 'Maison', id: 'home-3', name: 'Bedroom' },
        { buildingName: 'Maison', id: 'home-1', name: 'Building one' },
        { buildingName: 'Maison', id: 'home-2', name: 'Building two' },
      ])
      await app.onInit()

      const ataCallback = getMockCallArg<(query: string) => unknown[]>(
        mockRegisterAta,
        0,
        1,
      )
      const result = ataCallback('build')

      // Leaves suffixed with their building, buildings kept bare, both
      // dialects interleaved by name; the query matches the suffixed names.
      expect(result).toStrictEqual([
        {
          buildingName: 'Building 1',
          id: 1,
          level: 0,
          model: 'buildings',
          name: 'Building 1',
        },
        {
          buildingName: 'Maison',
          deviceType: 'ata',
          id: 'home-1',
          level: 1,
          model: 'homeDevices',
          name: 'Building one (Maison)',
        },
        {
          buildingName: 'Maison',
          deviceType: 'ata',
          id: 'home-2',
          level: 1,
          model: 'homeDevices',
          name: 'Building two (Maison)',
        },
        {
          buildingName: 'Office',
          id: 11,
          level: 1,
          model: 'devices',
          name: 'Building two (Office)',
        },
        {
          buildingName: 'Building 1',
          id: 10,
          level: 1,
          model: 'devices',
          name: 'Building unit (Building 1)',
        },
      ])
      expect(mockFacadeManagerGetZones).toHaveBeenCalledWith({
        type: Classic.DeviceType.Ata,
      })
    })

    // The leaves keep their building suffix; a house both accounts list
    // under one name is ONE item, no account named and its name trimmed,
    // in place of its two buildings.
    // A name either account holds twice is no single house: each of its
    // buildings stays, tagged with its account.
    it('should tag the buildings of a name held twice by one account for the ata-group-setting widget', async () => {
      const { mockRegisterAta } = setupWidgetListeners()
      mockFacadeManagerGetBuildings.mockReturnValue([
        maisonZone(1),
        maisonZone(3),
      ])
      mockFacadeManagerGetZones.mockReturnValue([maisonZone(1), maisonZone(3)])
      mockHomeFacadeManagerGetZones.mockReturnValue([
        {
          buildingName: 'Maison',
          id: 'b_1',
          level: 0,
          model: 'homeBuildings',
          name: 'Maison',
        },
      ])
      await app.onInit()

      const ataCallback = getMockCallArg<
        (query: string) => { model: string; name: string }[]
      >(mockRegisterAta, 0, 1)

      expect(
        ataCallback('').map(({ model, name }) => `${model}: ${name}`),
      ).toStrictEqual([
        'buildings: Maison [Classic]',
        'buildings: Maison [Classic]',
        'homeBuildings: Maison [Home]',
      ])
    })

    it('should offer a house both accounts share once to the ata-group-setting widget', async () => {
      const { mockRegisterAta } = setupWidgetListeners()
      // Paired from the buildings that hold an air-to-air unit.
      mockFacadeManagerGetBuildings.mockImplementation(({ type } = {}) =>
        type === Classic.DeviceType.Ata
          ? [
              {
                areas: [],
                devices: [],
                floors: [],
                id: 1,
                level: 0,
                model: 'buildings',
                name: ' Domicile',
              },
            ]
          : [],
      )
      mockFacadeManagerGetZones.mockReturnValue([
        {
          buildingName: ' Domicile',
          id: 1,
          level: 0,
          model: 'buildings',
          name: ' Domicile',
        },
        {
          buildingName: ' Domicile',
          id: 10,
          level: 1,
          model: 'devices',
          name: 'Salon',
        },
        {
          buildingName: 'Office',
          id: 2,
          level: 0,
          model: 'buildings',
          name: 'Office',
        },
      ])
      mockHomeFacadeManagerGetZones.mockReturnValue([
        {
          buildingName: 'Domicile',
          id: 'b_1',
          level: 0,
          model: 'homeBuildings',
          name: 'Domicile',
        },
        {
          buildingName: 'Domicile',
          deviceType: 'ata',
          id: 'home-1',
          level: 1,
          model: 'homeDevices',
          name: 'Chambre',
        },
      ])
      await app.onInit()

      const ataCallback = getMockCallArg<(query: string) => unknown[]>(
        mockRegisterAta,
        0,
        1,
      )

      expect(ataCallback('')).toStrictEqual([
        {
          buildingName: 'Domicile',
          deviceType: 'ata',
          id: 'home-1',
          level: 1,
          model: 'homeDevices',
          name: 'Chambre (Domicile)',
        },
        {
          buildingName: 'Domicile',
          id: '1_b_1',
          level: 0,
          model: 'mergedBuildings',
          name: 'Domicile',
        },
        {
          buildingName: 'Office',
          id: 2,
          level: 0,
          model: 'buildings',
          name: 'Office',
        },
        {
          buildingName: ' Domicile',
          id: 10,
          level: 1,
          model: 'devices',
          name: 'Salon (Domicile)',
        },
      ])
    })

    it('should serve building-suffixed device zones to the charts widget', async () => {
      const { mockRegisterCharts } = setupWidgetListeners()
      mockFacadeManagerGetZones.mockReturnValue([
        {
          buildingName: 'Casa',
          deviceType: 'ata',
          id: 10,
          level: 1,
          model: 'devices',
          name: 'Device 1',
        },
        {
          buildingName: 'Casa',
          deviceType: 'ata',
          id: 11,
          level: 1,
          model: 'devices',
          name: 'Device 2',
        },
      ])
      stubHomeZones([
        { buildingName: 'Antwerpen', id: 'guid-1', name: 'Device 1' },
      ])
      await app.onInit()

      const chartsCallback = getMockCallArg<(query: string) => unknown[]>(
        mockRegisterCharts,
        0,
        1,
      )
      const result = chartsCallback('device 1')

      // One alphabetical list across vendors (the Home entry sorts
      // before the Classic one); the query matches the suffixed names.
      expect(result).toStrictEqual([
        {
          buildingName: 'Antwerpen',
          deviceType: 'ata',
          id: 'guid-1',
          level: 1,
          model: 'homeDevices',
          name: 'Device 1 (Antwerpen)',
        },
        {
          deviceType: 'ata',
          id: 10,
          level: 1,
          model: 'devices',
          name: 'Device 1 (Casa)',
        },
      ])
    })
  })

  describe('device synchronization via onSync callback', () => {
    it('should sync devices from onSync callback', async () => {
      const { device, syncFromDevice } = createSyncDevice(1)
      setupDriver([device])
      await app.onInit()

      await getSyncCallback()({ type: Classic.DeviceType.Ata })

      expect(syncFromDevice).toHaveBeenCalledTimes(1)
    })

    it('should sync devices with ids filter', async () => {
      const { device: device1, syncFromDevice } = createSyncDevice(1)
      const { device: device2 } = createSyncDevice(2)
      setupDriver([device1, device2])
      await app.onInit()

      await getSyncCallback()({ ids: [1], type: Classic.DeviceType.Ata })

      expect(syncFromDevice).toHaveBeenCalledTimes(1)
    })

    it('should sync all devices when no type specified', async () => {
      const { device, syncFromDevice } = createSyncDevice(1)
      setupDriver([device])
      await app.onInit()

      await getSyncCallback()()

      expect(syncFromDevice).toHaveBeenCalledTimes(1)
    })

    it('should log error when device sync fails', async () => {
      const errorSpy = vi.fn<(...args: unknown[]) => void>()
      Object.defineProperty(app, 'error', {
        configurable: true,
        value: errorSpy,
      })
      const { device } = createSyncDevice(
        1,
        vi.fn<() => Promise<void>>().mockRejectedValue(new Error('sync error')),
      )
      setupDriver([device])
      await app.onInit()

      await getSyncCallback()()

      expect(errorSpy).toHaveBeenCalledWith(
        'Device sync failed:',
        expect.any(Error),
      )
    })

    it('should continue syncing other devices when one fails', async () => {
      const errorSpy = vi.fn<(...args: unknown[]) => void>()
      Object.defineProperty(app, 'error', {
        configurable: true,
        value: errorSpy,
      })
      const { device: failingDevice } = createSyncDevice(
        1,
        vi.fn<() => Promise<void>>().mockRejectedValue(new Error('sync error')),
      )
      const { device: healthyDevice, syncFromDevice: healthySync } =
        createSyncDevice(2)
      setupDriver([failingDevice, healthyDevice])
      await app.onInit()

      await getSyncCallback()()

      expect(healthySync).toHaveBeenCalledTimes(1)
      expect(errorSpy).toHaveBeenCalledWith(
        'Device sync failed:',
        expect.any(Error),
      )
    })
  })

  describe('home device synchronization via onSync callback', () => {
    it('should sync home devices from onSync callback', async () => {
      const syncMock = vi.fn<() => Promise<void>>().mockResolvedValue()
      setupDriver(
        [mock<ClassicMELCloudDevice>({ syncFromDevice: syncMock })],
        'home-melcloud',
      )
      await app.onInit()

      await getHomeSyncCallback()()

      expect(syncMock).toHaveBeenCalledTimes(1)
    })

    it('should filter home devices by string UUID ids', async () => {
      const syncTarget = vi.fn<() => Promise<void>>().mockResolvedValue()
      const syncOther = vi.fn<() => Promise<void>>().mockResolvedValue()
      setupDriver(
        [
          mock<ClassicMELCloudDevice>({
            id: 'e9f997d3-d537-4628-aeed-ad638fad6515',
            syncFromDevice: syncTarget,
          }),
          mock<ClassicMELCloudDevice>({
            id: '6b0cb3af-d35e-4c03-bb26-e837c50f218d',
            syncFromDevice: syncOther,
          }),
        ],
        'home-melcloud',
      )
      await app.onInit()

      await getHomeSyncCallback()({
        ids: ['e9f997d3-d537-4628-aeed-ad638fad6515'],
      })

      expect(syncTarget).toHaveBeenCalledTimes(1)
      expect(syncOther).not.toHaveBeenCalled()
    })

    it('should silently skip sync when driver is not yet registered', async () => {
      const syncMock = vi.fn<() => Promise<void>>().mockResolvedValue()
      mockGetDrivers.mockReturnValue({})
      await app.onInit()

      await getHomeSyncCallback()()

      expect(syncMock).not.toHaveBeenCalled()
    })
  })

  describe('getDriverSettings with setting values', () => {
    it('should include values in driver settings when defined', async () => {
      const driversWithValues: DriverManifest[] = [
        {
          capabilities: [],
          class: 'thermostat',
          id: 'melcloud',
          name: { en: 'melcloud' },
          settings: [
            {
              children: [
                {
                  id: 'setting_dropdown',
                  label: { en: 'Dropdown Setting' },
                  type: 'dropdown',
                  values: [
                    { id: 'val1', label: { en: 'Value 1', nl: 'Waarde 1' } },
                  ],
                },
              ],
              id: 'group1',
              label: { en: 'Group 1' },
              type: 'group',
            },
          ],
        },
      ]
      Object.defineProperty(app.homey, 'manifest', {
        configurable: true,
        value: {
          drivers: driversWithValues,
          flow: mockManifestFlow,
          version: '1.0.0',
        },
      })
      await app.onInit()

      const { group1: settings } = app.getDriverSettings()

      expect(settings?.[0]?.values?.[0]?.label).toBe('Value 1')
    })
  })

  // The SDK types the manifest's `drivers` and `flow` as optional: an app
  // declaring neither reads empty lists, and only its own cards exist.
  describe('a manifest declaring neither drivers nor flow cards', () => {
    beforeEach(() => {
      mockGetActionCard.mockClear()
      mockGetConditionCard.mockClear()
      Object.defineProperty(app.homey, 'manifest', {
        configurable: true,
        value: { version: '1.0.0' },
      })
    })

    it('should list no driver setting', async () => {
      await app.onInit()

      expect(Object.keys(app.getDriverSettings())).toHaveLength(0)
    })

    // The runtime hands out the declared cards alone and throws for any
    // other, which fails `onInit`: each id registered here is one
    // `app.json` holds.
    it("should register the app's own cards alone, each one declared", async () => {
      await app.onInit()

      const actions = mockGetActionCard.mock.calls.map(([id]) => id)
      const conditions = mockGetConditionCard.mock.calls.map(([id]) => id)

      expect(actions).toStrictEqual([
        'holiday_mode_action',
        'holiday_mode_with_time_action',
        'holiday_mode_false_action',
        'refresh_action',
      ])
      expect(conditions).toStrictEqual(['holiday_mode_condition'])
      expect(manifest.flow.actions.map(({ id }) => id)).toStrictEqual(
        expect.arrayContaining(actions),
      )
      expect(manifest.flow.conditions.map(({ id }) => id)).toStrictEqual(
        expect.arrayContaining(conditions),
      )
    })
  })
})
