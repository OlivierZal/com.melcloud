import type * as Classic from '@olivierzal/melcloud-api/classic'
import type HomeyModule from 'homey'
import { NotFoundError } from '@olivierzal/homey-kit'
import {
  type InteropModule,
  mock,
  settleDetached,
} from '@olivierzal/homey-kit/testing'
import { EntityNotFoundError } from '@olivierzal/melcloud-api'
import { Temporal } from 'temporal-polyfill'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { EnergyReports } from '../../drivers/base-device.mts'
import type { ClassicMELCloudDriver } from '../../drivers/classic-driver.mts'
import type * as BaseReportModule from '../../drivers/classic-report.mts'
import type {
  EnergyCapabilityTagMapping,
  GetCapabilityTagMapping,
  ListCapabilityTagMapping,
  SetCapabilityTagMapping,
} from '../../types/classic-capabilities.mts'
import {
  CLASSIC_ENERGY_REPORT_TOTAL,
  ClassicMELCloudDevice,
} from '../../drivers/classic-device.mts'
import { EnergyReport } from '../../drivers/classic-report.mts'
import {
  createCapabilityListenerCallbackGetter,
  testDeletion,
  testEnsureDeviceNull,
  testOnoffCoercion,
  testPostUpdateSync,
  testSetValuesErrorHandling,
  testThermostatModeOff,
  testUninitialisation,
  testWarningManagement,
} from '../device-descriptors.ts'
import {
  type TestDeviceType,
  TestDevice,
} from './classic-device-test-device.ts'

const {
  getFacadeMock,
  getSettingMock,
  isAccountEmptyMock,
  isRegistryListedMock,
  realtimeMock,
  registerMultipleCapabilityListenerMock,
  setValuesMock,
  superAddCapabilityMock,
  superRemoveCapabilityMock,
  superSetWarningMock,
  triggerCapabilityListenerMock,
} = vi.hoisted(() => ({
  getFacadeMock: vi.fn<(kind: string, id: number) => unknown>(),
  getSettingMock: vi.fn<(key: string) => unknown>(),
  isAccountEmptyMock: vi.fn<(api: string) => boolean>(),
  isRegistryListedMock: vi.fn<(api: string) => boolean>(),
  realtimeMock: vi
    .fn<(event: string, data: unknown) => Promise<void>>()
    .mockResolvedValue(undefined),
  registerMultipleCapabilityListenerMock:
    vi.fn<
      (
        capabilities: readonly string[],
        listener: (values: Record<string, unknown>) => Promise<void>,
        delay?: number,
      ) => void
    >(),
  setValuesMock: vi.fn<(data: Record<string, unknown>) => Promise<unknown>>(),
  superAddCapabilityMock: vi.fn<(...args: readonly unknown[]) => unknown>(),
  superRemoveCapabilityMock: vi.fn<(...args: readonly unknown[]) => unknown>(),
  superSetWarningMock: vi.fn<(...args: readonly unknown[]) => unknown>(),
  triggerCapabilityListenerMock:
    vi.fn<(capability: string, value: unknown) => Promise<void>>(),
}))

const mockDeviceData = { FanSpeed: 3, Power: true, SetTemperature: 22 }

const { energyReportStartMock, energyReportUnscheduleMock } = vi.hoisted(
  () => ({
    energyReportStartMock: vi
      .fn<() => Promise<void>>()
      .mockResolvedValue(undefined),
    energyReportUnscheduleMock: vi.fn<() => void>(),
  }),
)

// Overrides the setup-level base-report mock so the shared `start` can be
// driven per test (e.g. a rejected restart). The implementation is a
// `new`-able function expression (arrows are not constructible): its
// returned object becomes the constructed report.
vi.mock(import('../../drivers/classic-report.mts'), async () => {
  const { mock: mockModule } = await import('@olivierzal/homey-kit/testing')
  const newEnergyReportMock = function newEnergyReportMock(): {
    start: () => Promise<void>
    unschedule: () => void
  } {
    return {
      start: energyReportStartMock,
      unschedule: energyReportUnscheduleMock,
    }
  }
  return mockModule<typeof BaseReportModule>({
    EnergyReport: vi.fn<typeof newEnergyReportMock>(newEnergyReportMock),
  })
})

vi.mock(import('homey'), async () => {
  const { createMockDeviceClass } = await import('../helpers.ts')
  const { mock: mockModule } = await import('@olivierzal/homey-kit/testing')
  return mockModule<InteropModule<typeof HomeyModule>>({
    default: {
      Device: createMockDeviceClass({
        overrides: {
          getSetting: getSettingMock,
          homey: {
            // A tagged call renders its tags after the key, so a
            // wording that follows the wire (the unit's own fault) is
            // observable; a bare key stays a bare key.
            __: vi
              .fn<(key: string, tags?: Record<string, string>) => string>()
              .mockImplementation(
                (key: string, tags?: Record<string, string>) =>
                  tags === undefined ? key : `${key} ${JSON.stringify(tags)}`,
              ),
            api: { realtime: realtimeMock },
            app: {
              getClassicFacade: getFacadeMock,
              isAccountEmpty: isAccountEmptyMock,
              isRegistryListed: isRegistryListedMock,
            },
            clearTimeout: vi.fn<(timer: NodeJS.Timeout | null) => void>(),
            clock: { getTimezone: vi.fn<() => string>(() => 'Europe/Paris') },
            i18n: { getLanguage: vi.fn<() => string>(() => 'en') },
            setTimeout:
              vi.fn<(callback: () => void, ms: number) => NodeJS.Timeout>(),
          },
          registerMultipleCapabilityListener:
            registerMultipleCapabilityListenerMock,
          triggerCapabilityListener: triggerCapabilityListenerMock,
        },
        superMocks: {
          addCapability: superAddCapabilityMock,
          removeCapability: superRemoveCapabilityMock,
          setWarning: superSetWarningMock,
        },
      }),
    },
  })
})

const getCapabilityListenerCallback = createCapabilityListenerCallbackGetter(
  registerMultipleCapabilityListenerMock,
)

const mockDriver = mock<ClassicMELCloudDriver<TestDeviceType>>({
  getCapabilitiesOptions: vi
    .fn<() => Record<string, unknown>>()
    .mockReturnValue({}),
  getRequiredCapabilities: vi
    .fn<() => string[]>()
    .mockReturnValue(['onoff', 'measure_temperature']),
  manifest: mock({
    capabilities: ['onoff', 'measure_temperature', 'fan_speed'],
    id: 'test',
  }),
  tagMappings: {
    energy: mock<EnergyCapabilityTagMapping<TestDeviceType>>({}),
    get: mock<GetCapabilityTagMapping<TestDeviceType>>({
      measure_temperature: 'RoomTemperature',
    }),
    list: mock<ListCapabilityTagMapping<TestDeviceType>>({}),
    set: mock<SetCapabilityTagMapping<TestDeviceType>>({ onoff: 'Power' }),
  },
})

interface UnitFault {
  errorMessage: string | null
  isInError: boolean
}

// The fault is read through getters: the device caches its facade, so a
// test that rewords the fault mutates the object it handed in.
const mockFacade = (
  data: Record<string, unknown> = mockDeviceData,
  isAvailable = true,
  fault?: UnitFault,
): void => {
  getFacadeMock.mockReturnValue({
    data,
    getEnergy: vi.fn<(query?: unknown) => Promise<unknown>>(),
    isAvailable,
    updateValues: setValuesMock,
    get errorMessage(): string | null {
      return fault?.errorMessage ?? null
    },
    get isInError(): boolean {
      return fault?.isInError ?? false
    },
  })
}

// A unit reporting the one fault the 2026-11-06 report showed, worded as
// MELCloud words it, synced once.
const FAULT = 'E6 : Elektrisk / kommunikasjons feil (E6)'

const syncFaulted = async (): Promise<{
  fault: UnitFault
  faultedDevice: TestDevice
}> => {
  const faultedDevice = new TestDevice()
  setDriver(faultedDevice)
  const fault: UnitFault = { errorMessage: FAULT, isInError: true }
  mockFacade(mockDeviceData, true, fault)
  await faultedDevice.syncFromDevice()
  return { fault, faultedDevice }
}

const setDriver = (
  target: TestDevice,
  driver: ClassicMELCloudDriver<TestDeviceType> = mockDriver,
): void => {
  Object.defineProperty(target, 'driver', { configurable: true, value: driver })
}

// The ATA bundle, wired onto a test device the way the concrete devices
// declare theirs; `EnergyReport` is the mocked constructor above.
const wireEnergyReports = (target: TestDevice): void => {
  const energyReports: EnergyReports = {
    regular: {
      duration: { hours: 1 },
      minus: { hours: 1 },
      mode: 'regular',
      spread: { minutes: 5 },
      values: { millisecond: 0, minute: 5, second: 0 },
    },
    total: { ...CLASSIC_ENERGY_REPORT_TOTAL, minus: { hours: 1 } },
    create: (config) => new EnergyReport(target, config),
  }
  Object.defineProperty(target, 'energyReports', { value: energyReports })
}

// A device initialised with its energy bundle, deferred init included.
const initWithEnergyReports = async (
  driver: ClassicMELCloudDriver<TestDeviceType> = mockDriver,
): Promise<TestDevice> => {
  const target = new TestDevice()
  wireEnergyReports(target)
  setDriver(target, driver)
  await target.onInit()
  await settleDetached()
  return target
}

// A driver whose `measure_power` is an energy capability: saving that
// setting restarts the regular report.
const createEnergyDriver = (): typeof mockDriver => {
  const driverWithEnergy = Object.create(mockDriver) as typeof mockDriver
  Object.assign(driverWithEnergy, {
    manifest: mock({
      capabilities: ['onoff', 'measure_temperature', 'measure_power'],
      id: 'test',
    }),
    tagMappings: {
      ...mockDriver.tagMappings,
      energy: mock<EnergyCapabilityTagMapping<TestDeviceType>>({
        measure_power: ['Auto', 'Cooling'],
      }),
    },
  })
  return driverWithEnergy
}

const MEASURE_POWER_SAVED = {
  changedKeys: ['measure_power'],
  newSettings: { measure_power: true },
}

// The read-back watch stamps the write and the syncs off `Temporal.Now`,
// never `Date` (`.claude/rules/code-style.md`): the clock is pinned to
// the write's instant plus the given duration.
const pinAfterWrite = (sinceWrite: Temporal.DurationLike): void => {
  vi.spyOn(Temporal.Now, 'instant').mockReturnValue(
    Temporal.Instant.from('2026-11-02T10:00:00Z').add(sinceWrite),
  )
}

describe(ClassicMELCloudDevice, () => {
  let device: TestDevice

  const readBackLines = (): unknown[][] =>
    vi
      .mocked(device.log)
      .mock.calls.filter(
        ([line]) =>
          typeof line === 'string' && line.includes(', read back as '),
      )

  // The registry reads empty by default — the boot race, which keeps the
  // toast — and the prune test fills it.
  beforeEach(() => {
    mockFacade()
    setValuesMock.mockResolvedValue({})
    isAccountEmptyMock.mockReturnValue(false)
    isRegistryListedMock.mockReturnValue(false)
    device = new TestDevice()
    setDriver(device)
  })

  describe('device identifier', () => {
    it('should return the device id from getData', () => {
      expect(device.id).toBe(1)
    })
  })

  describe('initialization', () => {
    it('should clear warning, register listeners, and ensure device', async () => {
      await device.onInit()

      expect(superSetWarningMock).toHaveBeenCalledWith(null)
      expect(registerMultipleCapabilityListenerMock).toHaveBeenCalledWith(
        expect.any(Object),
        expect.any(Function),
        expect.any(Number),
      )
      expect(getFacadeMock).toHaveBeenCalledWith('devices', 1)
    })
  })

  testOnoffCoercion(() => device, getCapabilityListenerCallback, {
    getSettingMock,
    onTag: 'Power',
    setValuesMock,
  })

  testDeletion(() => device)

  testUninitialisation(() => device)

  describe('adding capabilities', () => {
    it('should add capability if not already present', async () => {
      vi.spyOn(device, 'hasCapability').mockReturnValue(false)
      await device.addCapability('fan_speed')

      expect(superAddCapabilityMock).toHaveBeenCalledWith('fan_speed')
    })

    it('should not add capability if already present', async () => {
      vi.spyOn(device, 'hasCapability').mockReturnValue(true)
      await device.addCapability('fan_speed')

      expect(superAddCapabilityMock).not.toHaveBeenCalled()
    })
  })

  describe('removing capabilities', () => {
    it('should remove capability if present', async () => {
      vi.spyOn(device, 'hasCapability').mockReturnValue(true)
      await device.removeCapability('fan_speed')

      expect(superRemoveCapabilityMock).toHaveBeenCalledWith('fan_speed')
    })

    it('should not remove capability if not present', async () => {
      vi.spyOn(device, 'hasCapability').mockReturnValue(false)
      await device.removeCapability('fan_speed')

      expect(superRemoveCapabilityMock).not.toHaveBeenCalled()
    })
  })

  testWarningManagement(() => device, superSetWarningMock)

  describe('mapping cleanup', () => {
    it('should filter mapping to only capabilities the device has', () => {
      vi.spyOn(device, 'hasCapability').mockImplementation(
        (cap: string) => cap === 'onoff',
      )
      const result = device.cleanMapping(
        mock<SetCapabilityTagMapping<TestDeviceType>>({
          fan_speed: 'SetFanSpeed',
          onoff: 'Power',
        }),
      )

      expect(result).toStrictEqual({ onoff: 'Power' })
    })
  })

  describe('device initialization', () => {
    it('should expose facade via protected getter after init', async () => {
      await device.ensureDevice()

      expect(device.exposedFacade).toBeDefined()
    })

    it('should get facade and return device', async () => {
      const result = await device.ensureDevice()

      expect(result).toBeDefined()
      expect(getFacadeMock).toHaveBeenCalledWith('devices', 1)
    })

    it('should return same device on subsequent calls', async () => {
      const first = await device.ensureDevice()
      const second = await device.ensureDevice()

      expect(first).toBe(second)
      expect(getFacadeMock).toHaveBeenCalledTimes(1)
    })

    it('should toast a failed lookup while the registry lists no unit yet', async () => {
      getFacadeMock.mockImplementation(() => {
        throw new NotFoundError('Not found')
      })
      superSetWarningMock.mockClear()
      const result = await device.ensureDevice()

      expect(result).toBeNull()
      expect(isRegistryListedMock).toHaveBeenCalledWith('classic')
      expect(superSetWarningMock.mock.calls).toStrictEqual([
        ['Not found'],
        [null],
      ])
    })

    // The shared `ensureDevice` path on the Classic leg: a lookup failing
    // on a registry the account has listed is a prune the facade cache
    // did not survive, held like the cached-facade read — no trailing
    // `null`.
    it('should hold the warning when the lookup fails on a listed registry', async () => {
      isRegistryListedMock.mockReturnValue(true)
      getFacadeMock.mockImplementation(() => {
        throw new NotFoundError('Not found')
      })
      superSetWarningMock.mockClear()
      const result = await device.ensureDevice()

      expect(result).toBeNull()
      expect(superSetWarningMock.mock.calls).toStrictEqual([
        ['errors.unitUnreadable'],
      ])
    })

    // A Classic account listing no unit at all is the move to MELCloud
    // Home: the tile names it instead of the cause-neutral wording.
    describe('emptied account', () => {
      beforeEach(() => {
        isRegistryListedMock.mockReturnValue(true)
        isAccountEmptyMock.mockReturnValue(true)
      })

      it('should name MELCloud Home when the lookup fails', async () => {
        getFacadeMock.mockImplementation(() => {
          throw new NotFoundError('Not found')
        })
        superSetWarningMock.mockClear()
        await device.ensureDevice()

        expect(isAccountEmptyMock).toHaveBeenCalledWith('classic')
        expect(superSetWarningMock.mock.calls).toStrictEqual([
          ['errors.classicAccountEmpty'],
        ])
      })

      // The account lists units again, still not this one: the wording
      // follows in one IPC call, never through a bare `null`.
      it('should switch to the cause-neutral wording once the account lists units', async () => {
        getFacadeMock.mockImplementation(() => {
          throw new NotFoundError('Not found')
        })
        await device.ensureDevice()
        isAccountEmptyMock.mockReturnValue(false)
        superSetWarningMock.mockClear()
        await device.ensureDevice()

        expect(superSetWarningMock.mock.calls).toStrictEqual([
          ['errors.unitUnreadable'],
        ])
      })

      it('should release the wording once the unit is read again', async () => {
        getFacadeMock.mockImplementationOnce(() => {
          throw new NotFoundError('Not found')
        })
        const logSpy = vi.spyOn(device, 'log')
        await device.syncFromDevice()
        superSetWarningMock.mockClear()
        await device.syncFromDevice()

        expect(superSetWarningMock.mock.calls).toStrictEqual([[null]])
        expect(logSpy).toHaveBeenCalledWith(
          'Unit readable again, warning released',
        )
      })
    })

    it('should log and return null without warning on unexpected error', async () => {
      getFacadeMock.mockImplementation(() => {
        throw new TypeError('programming error')
      })
      const result = await device.ensureDevice()

      expect(result).toBeNull()
      expect(superSetWarningMock).not.toHaveBeenCalledWith('programming error')
      expect(
        (device as unknown as { error: ReturnType<typeof vi.fn> }).error,
      ).toHaveBeenCalledWith(
        'Unexpected error while ensuring device:',
        expect.any(TypeError),
      )
    })
  })

  describe('device synchronization', () => {
    it('should set capability values from device data', async () => {
      await device.ensureDevice()
      await device.syncFromDevice()

      expect(realtimeMock).toHaveBeenCalledWith('deviceupdate', null)
    })

    it('should mark the device unavailable when the unit is unreachable', async () => {
      mockFacade(mockDeviceData, false)
      await device.syncFromDevice()

      expect(device.setUnavailable).toHaveBeenCalledWith('errors.unitStale')
      expect(device.setAvailable).not.toHaveBeenCalled()
    })

    // The listing dates the silence, so the owner reads since when: a
    // unit silent for months is not fixed by signing in again or by
    // restarting the app, which is what "over 24 hours" invited.
    it('should say since when a silent unit last communicated', async () => {
      mockFacade(
        { ...mockDeviceData, LastTimeStamp: '2026-05-03T14:22:00' },
        false,
      )
      await device.syncFromDevice()

      expect(device.setUnavailable).toHaveBeenCalledWith(
        'errors.unitStaleSince {"date":"May 3, 2026"}',
      )
    })

    it('should keep the undated wording when the listing gives no date to show', async () => {
      mockFacade(
        { ...mockDeviceData, LastTimeStamp: '0001-01-01T00:00:00' },
        false,
      )
      await device.syncFromDevice()

      expect(device.setUnavailable).toHaveBeenCalledWith('errors.unitStale')
    })

    it('should mark the device available while the unit is reachable', async () => {
      await device.syncFromDevice()

      expect(device.setAvailable).toHaveBeenCalledWith()
      expect(device.setUnavailable).not.toHaveBeenCalled()
    })
  })

  describe('capability value emission', () => {
    it('should emit realtime event', async () => {
      const data = mock<Classic.ListDeviceDataAta>({
        Power: true,
        RoomTemperature: 21,
      })
      await device.ensureDevice()
      await device.exposedSetCapabilityValues(data)

      expect(realtimeMock).toHaveBeenCalledWith('deviceupdate', null)
    })
  })

  describe('settings changes', () => {
    it('should trigger onoff when always_on changes to true', async () => {
      await device.onSettings({
        changedKeys: ['always_on'],
        newSettings: { always_on: true },
      })

      expect(triggerCapabilityListenerMock).toHaveBeenCalledWith('onoff', true)
    })

    it('should ignore always_on when the device has no onoff capability', async () => {
      vi.spyOn(device, 'hasCapability').mockReturnValue(false)
      await device.onSettings({
        changedKeys: ['always_on'],
        newSettings: { always_on: true },
      })

      expect(triggerCapabilityListenerMock).not.toHaveBeenCalled()
    })

    it('should handle optional capability changes (add)', async () => {
      vi.spyOn(device, 'hasCapability').mockReturnValue(false)
      await device.onSettings({
        changedKeys: ['fan_speed'],
        newSettings: { fan_speed: true },
      })

      expect(superAddCapabilityMock).toHaveBeenCalledWith('fan_speed')
      expect(superSetWarningMock).toHaveBeenCalledWith('warnings.dashboard')
    })

    it('should handle optional capability changes (remove)', async () => {
      vi.spyOn(device, 'hasCapability').mockReturnValue(true)
      await device.onSettings({
        changedKeys: ['fan_speed'],
        newSettings: { fan_speed: false },
      })

      expect(superRemoveCapabilityMock).toHaveBeenCalledWith('fan_speed')
    })

    it('should class the device as a heat pump when the indicator is allowed', async () => {
      await device.onSettings({
        changedKeys: ['custom_status_indicator'],
        newSettings: { custom_status_indicator: true },
      })

      expect(device.setClass).toHaveBeenCalledWith('heatpump')
    })

    it('should class the device back as a thermostat when disallowed', async () => {
      await device.onSettings({
        changedKeys: ['custom_status_indicator'],
        newSettings: { custom_status_indicator: false },
      })

      expect(device.setClass).toHaveBeenCalledWith('thermostat')
    })

    it('should not sync when only the status indicator changes', async () => {
      realtimeMock.mockClear()
      await device.onSettings({
        changedKeys: ['custom_status_indicator'],
        newSettings: { custom_status_indicator: true },
      })

      expect(realtimeMock).not.toHaveBeenCalledWith('deviceupdate', null)
    })

    it('should leave the class alone when other settings change', async () => {
      await device.onSettings({
        changedKeys: ['always_on'],
        newSettings: { always_on: true },
      })

      expect(device.setClass).not.toHaveBeenCalled()
    })

    it('should sync from device when non-always_on non-energy setting changes', async () => {
      await device.ensureDevice()
      await device.onSettings({
        changedKeys: ['some_other_setting'],
        newSettings: { some_other_setting: 'value' },
      })

      expect(realtimeMock).toHaveBeenCalledWith('deviceupdate', null)
    })

    it('should not sync when only always_on changes but is false', async () => {
      realtimeMock.mockClear()
      await device.onSettings({
        changedKeys: ['always_on'],
        newSettings: { always_on: false },
      })

      expect(triggerCapabilityListenerMock).not.toHaveBeenCalled()
    })

    it('should handle energy capability changes', async () => {
      vi.spyOn(device, 'hasCapability').mockReturnValue(false)
      const driverWithEnergy = Object.create(mockDriver) as typeof mockDriver
      Object.assign(driverWithEnergy, {
        manifest: mock({
          capabilities: [
            'onoff',
            'measure_temperature',
            'fan_speed',
            'measure_power',
          ],
          id: 'test',
        }),
        tagMappings: {
          ...mockDriver.tagMappings,
          energy: mock<EnergyCapabilityTagMapping<TestDeviceType>>({
            measure_power: ['Auto', 'Cooling'],
          }),
        },
      })
      setDriver(device, driverWithEnergy)
      await device.onSettings({
        changedKeys: ['measure_power'],
        newSettings: { measure_power: true },
      })

      expect(superAddCapabilityMock).toHaveBeenCalledWith('measure_power')
    })
  })

  describe('capability change handling', () => {
    it('should call updateValues when capability values are set', async () => {
      await device.onInit()
      const callback = getCapabilityListenerCallback()
      await callback({ onoff: true })

      expect(setValuesMock).toHaveBeenCalledWith({ Power: true })
    })

    // MELCloud takes an order for a unit it has lost, and its answer dates
    // the last contact. The user is told, in the Homey's language and on
    // its clock, and nothing is closed to them.
    it('should say since when a unit that did not receive the order has been silent', async () => {
      setValuesMock.mockResolvedValue({
        LastCommunication: '2026-05-03T12:22:31',
      })
      await device.onInit()
      superSetWarningMock.mockClear()
      await getCapabilityListenerCallback()({ onoff: true })

      expect(superSetWarningMock.mock.calls).toStrictEqual([
        ['errors.unitStaleSince {"date":"May 3, 2026 at 2:22 PM"}'],
        [null],
      ])
      expect(device.error).toHaveBeenCalledWith(
        'Order taken by MELCloud, not received by the unit, silent since 2026-05-03T12:22:31Z',
      )
      expect(device.setUnavailable).not.toHaveBeenCalled()
    })

    it('should say nothing of an order to a unit heard from just now', async () => {
      setValuesMock.mockResolvedValue({
        LastCommunication: Temporal.Now.plainDateTimeISO('UTC').toString(),
      })
      await device.onInit()
      superSetWarningMock.mockClear()
      await getCapabilityListenerCallback()({ onoff: true })

      expect(superSetWarningMock).not.toHaveBeenCalled()
    })

    it('should not call updateValues when buildUpdateData returns empty object', async () => {
      const freshDevice = new TestDevice()
      const driverWithEmptySetMapping = Object.create(
        mockDriver,
      ) as typeof mockDriver
      Object.assign(driverWithEmptySetMapping, {
        tagMappings: {
          ...mockDriver.tagMappings,
          set: mock<SetCapabilityTagMapping<TestDeviceType>>({}),
        },
      })
      setDriver(freshDevice, driverWithEmptySetMapping)
      await freshDevice.onInit()
      setValuesMock.mockClear()
      const callback = getCapabilityListenerCallback()
      await callback({})

      expect(setValuesMock).not.toHaveBeenCalled()
    })
  })

  // The Classic sync writes every capability through the base read-back
  // door too; the listing the syncs read is the mutable `data` the cached
  // facade holds. The library merges the POST echo into that listing and
  // syncs every device from it before `updateValues` resolves: the write
  // mock mirrors both.
  describe('read-back watch', () => {
    const data: Record<string, unknown> = {}

    const landWrite = async (
      updateData: Record<string, unknown>,
    ): Promise<boolean> => {
      Object.assign(data, updateData)
      await device.syncFromDevice()
      return true
    }

    beforeEach(async () => {
      Object.assign(data, mockDeviceData)
      mockFacade(data)
      setValuesMock.mockImplementation(landWrite)
      pinAfterWrite({ seconds: 0 })
      await device.onInit()
      await settleDetached()
      vi.mocked(device.log).mockClear()
    })

    afterEach(() => {
      vi.mocked(Temporal.Now.instant).mockRestore()
    })

    it('should log one line when the listing reads the switch back differently after the grace, then forget it', async () => {
      await getCapabilityListenerCallback()({ onoff: true })
      data.Power = false
      pinAfterWrite({ minutes: 2 })
      await device.syncFromDevice()
      pinAfterWrite({ minutes: 7 })
      await device.syncFromDevice()

      expect(readBackLines()).toStrictEqual([
        ['onoff written as true, read back as false after 2 min'],
      ])
    })

    it('should keep watching through an equal read-back', async () => {
      await getCapabilityListenerCallback()({ onoff: true })
      pinAfterWrite({ minutes: 2 })
      await device.syncFromDevice()

      expect(readBackLines()).toStrictEqual([])

      data.Power = false
      pinAfterWrite({ minutes: 5 })
      await device.syncFromDevice()

      expect(readBackLines()).toStrictEqual([
        ['onoff written as true, read back as false after 5 min'],
      ])
    })

    it('should not watch a capability the listing does not carry', async () => {
      setValuesMock.mockImplementationOnce(async () => {
        delete data.Power
        await device.syncFromDevice()
        return true
      })
      await getCapabilityListenerCallback()({ onoff: true })
      data.Power = false
      pinAfterWrite({ minutes: 2 })
      await device.syncFromDevice()

      expect(readBackLines()).toStrictEqual([])
    })
  })

  testThermostatModeOff(
    () => {
      const testDevice = new TestDevice()
      setDriver(testDevice)
      return testDevice
    },
    getCapabilityListenerCallback,
    {
      expectedValues: { nonOff: { Power: true }, off: { Power: false } },
      setValuesMock,
    },
  )

  testEnsureDeviceNull(
    () => {
      const testDevice = new TestDevice()
      setDriver(testDevice)
      return testDevice
    },
    getCapabilityListenerCallback,
    { facadeMock: getFacadeMock, setValuesMock },
  )

  testPostUpdateSync(() => device, getCapabilityListenerCallback)

  testSetValuesErrorHandling(() => device, getCapabilityListenerCallback, {
    setValuesMock,
    superSetWarningMock,
  })

  describe('capability value conversion', () => {
    it('should use deviceToCapability converter when present', async () => {
      const customDevice = new TestDevice()
      Object.defineProperty(customDevice, 'deviceToCapability', {
        value: {
          measure_temperature: ({
            RoomTemperature: temperature,
          }: Readonly<Classic.ListDeviceDataAta>): number => temperature * 2,
        },
      })
      setDriver(customDevice)
      mockFacade({ ...mockDeviceData, RoomTemperature: 10 })
      vi.spyOn(customDevice, 'hasCapability').mockReturnValue(true)
      await customDevice.ensureDevice()
      await customDevice.exposedSetCapabilityValues(
        mock<Classic.ListDeviceDataAta>({ Power: true, RoomTemperature: 10 }),
      )

      expect(customDevice.setCapabilityValue).toHaveBeenCalledWith(
        'measure_temperature',
        20,
      )
    })
  })

  describe('capability setup', () => {
    it('should add capabilities from required and enabled settings', async () => {
      vi.spyOn(device, 'getSettings').mockReturnValue({ fan_speed: true })
      vi.spyOn(device, 'getCapabilities').mockReturnValue([])
      vi.spyOn(device, 'hasCapability').mockReturnValue(false)
      await device.onInit()

      expect(superAddCapabilityMock).toHaveBeenCalledWith('fan_speed')
      expect(superAddCapabilityMock).toHaveBeenCalledWith('onoff')
      expect(superAddCapabilityMock).toHaveBeenCalledWith('measure_temperature')
    })

    it('should remove capabilities not in required set', async () => {
      vi.spyOn(device, 'getSettings').mockReturnValue({})
      vi.spyOn(device, 'getCapabilities').mockReturnValue([
        'onoff',
        'measure_temperature',
        'fan_speed',
      ])
      vi.spyOn(device, 'hasCapability').mockImplementation(
        (cap: string) => cap === 'fan_speed',
      )
      await device.onInit()

      expect(superRemoveCapabilityMock).toHaveBeenCalledWith('fan_speed')
    })

    // The opt-in rule at the init-reconciliation call site: the raw
    // required list carries measure_signal_strength (and the manifest
    // declares it), yet only the shared options setting may add it.
    it('should not add the opt-in measure_signal_strength from the required list', async () => {
      const driverWithSignal = Object.create(mockDriver) as typeof mockDriver
      Object.assign(driverWithSignal, {
        getRequiredCapabilities: vi
          .fn<() => string[]>()
          .mockReturnValue(['onoff', 'measure_signal_strength']),
        manifest: mock({
          capabilities: ['onoff', 'measure_signal_strength'],
          id: 'test',
        }),
      })
      setDriver(device, driverWithSignal)
      vi.spyOn(device, 'getSettings').mockReturnValue({})
      vi.spyOn(device, 'getCapabilities').mockReturnValue([])
      vi.spyOn(device, 'hasCapability').mockReturnValue(false)
      await device.onInit()

      expect(superAddCapabilityMock).toHaveBeenCalledWith('onoff')
      expect(superAddCapabilityMock).not.toHaveBeenCalledWith(
        'measure_signal_strength',
      )
    })
  })

  describe('capability options setup', () => {
    it('should skip capabilities options that are not objects', async () => {
      const driverWithBadOptions = Object.create(
        mockDriver,
      ) as typeof mockDriver
      Object.assign(driverWithBadOptions, {
        getCapabilitiesOptions: vi
          .fn<() => Record<string, unknown>>()
          .mockReturnValue({ measure_temperature: 'not-an-object' }),
      })
      setDriver(device, driverWithBadOptions)
      await device.onInit()

      expect(device.setCapabilityOptions).not.toHaveBeenCalled()
    })

    it('should set capability options from driver', async () => {
      const getCapabilitiesOptionsMock = vi
        .fn<() => Record<string, unknown>>()
        .mockReturnValue({ measure_temperature: { units: '°C' } })
      const driverWithOptions = Object.create(mockDriver) as typeof mockDriver
      Object.assign(driverWithOptions, {
        getCapabilitiesOptions: getCapabilitiesOptionsMock,
      })
      setDriver(device, driverWithOptions)
      await device.onInit()

      expect(device.setCapabilityOptions).toHaveBeenCalledWith(
        'measure_temperature',
        { units: '°C' },
      )
    })
  })

  describe('capability seams', () => {
    it('should return no capabilities options before the facade is cached', () => {
      const freshDevice = new TestDevice()
      const seams = freshDevice as unknown as {
        getCapabilitiesOptions: () => Partial<Record<string, unknown>>
        getRequiredCapabilities: () => string[]
      }

      expect(seams.getCapabilitiesOptions()).toStrictEqual({})
      expect(seams.getRequiredCapabilities()).toStrictEqual([])
    })
  })

  describe('energy report handling', () => {
    it('should skip energy reports when none are wired', async () => {
      const { length: callCountBefore } = vi.mocked(EnergyReport).mock.calls
      const deviceWithoutReports = new TestDevice()
      setDriver(deviceWithoutReports)
      await deviceWithoutReports.onInit()
      await settleDetached()

      expect(vi.mocked(EnergyReport).mock.calls.length - callCountBefore).toBe(
        0,
      )
    })

    it('should create the regular and the total reports from the bundle', async () => {
      const { length: callCountBefore } = vi.mocked(EnergyReport).mock.calls
      const deviceWithReports = await initWithEnergyReports()

      expect(vi.mocked(EnergyReport).mock.calls.length - callCountBefore).toBe(
        2,
      )
      expect(vi.mocked(EnergyReport)).toHaveBeenLastCalledWith(
        deviceWithReports,
        expect.objectContaining({ mode: 'total' }),
      )
    })

    it('should log when an energy report restart fails', async () => {
      const failure = new Error('report start failed')
      const deviceWithRegular =
        await initWithEnergyReports(createEnergyDriver())
      energyReportStartMock.mockRejectedValueOnce(failure)
      await deviceWithRegular.onSettings(MEASURE_POWER_SAVED)

      expect(deviceWithRegular.error).toHaveBeenCalledWith(
        'Energy report update failed:',
        failure,
      )
    })

    it('should become ready while the initial energy fetch is still pending', async () => {
      const { promise, resolve }: PromiseWithResolvers<void> =
        Promise.withResolvers()
      energyReportStartMock.mockReturnValueOnce(promise)
      // Resolves although the initial fetch hangs: device readiness
      // must not depend on MELCloud latency (Early 2018 Homeys hit the
      // SDK ready_timeout exactly there).
      await initWithEnergyReports()

      expect(energyReportStartMock).toHaveBeenCalledTimes(1)

      resolve()
    })

    // A device deleted in its first seconds: the deferred init is still
    // on its way. The report whose start-up fetch was in flight is the
    // one the deletion reaches, and the device starts no other.
    it('should start no further report once deleted', async () => {
      const { promise, resolve }: PromiseWithResolvers<void> =
        Promise.withResolvers()
      energyReportStartMock.mockReturnValueOnce(promise)
      const deletedDevice = await initWithEnergyReports()
      deletedDevice.onDeleted()
      resolve()
      await settleDetached()

      expect(energyReportStartMock).toHaveBeenCalledTimes(1)
      expect(energyReportUnscheduleMock).toHaveBeenCalledTimes(1)
    })

    it('should start no report when deleted before the first', async () => {
      const { promise, resolve }: PromiseWithResolvers<void> =
        Promise.withResolvers()
      const deletedDevice = new TestDevice()
      wireEnergyReports(deletedDevice)
      const driverWithOptions = Object.create(mockDriver) as typeof mockDriver
      Object.assign(driverWithOptions, {
        getCapabilitiesOptions: vi
          .fn<() => Record<string, unknown>>()
          .mockReturnValue({ measure_temperature: { units: '°C' } }),
      })
      setDriver(deletedDevice, driverWithOptions)
      // The deferred init waits on Homey before it reaches the reports.
      vi.mocked(deletedDevice.setCapabilityOptions).mockReturnValueOnce(promise)
      await deletedDevice.onInit()
      await settleDetached()
      deletedDevice.onDeleted()
      resolve()
      await settleDetached()

      expect(energyReportStartMock).not.toHaveBeenCalled()
    })

    it('should cancel both reports once deleted', async () => {
      const deletedDevice = await initWithEnergyReports()
      deletedDevice.onDeleted()

      expect(energyReportUnscheduleMock).toHaveBeenCalledTimes(2)
    })

    // A settings change still waiting on Homey when the device goes:
    // its restart would arm, like a report started after the deletion.
    it('should restart no report from a settings change once deleted', async () => {
      const deletedDevice = await initWithEnergyReports(createEnergyDriver())
      energyReportStartMock.mockClear()
      const saving = deletedDevice.onSettings(MEASURE_POWER_SAVED)
      deletedDevice.onDeleted()
      await saving

      expect(energyReportStartMock).not.toHaveBeenCalled()
    })

    it('should log a detached scheduling failure without breaking init', async () => {
      energyReportStartMock.mockRejectedValueOnce(new Error('fetch down'))
      const deviceWithRegular = await initWithEnergyReports()

      expect(deviceWithRegular.error).toHaveBeenCalledWith(
        'Deferred device init failed:',
        expect.any(Error),
      )
    })
  })

  describe('synchronization when device is unavailable', () => {
    it('should not throw when ensureDevice returns null', async () => {
      getFacadeMock.mockImplementation(() => {
        throw new NotFoundError('Not found')
      })
      await device.ensureDevice()
      await device.syncFromDevice()

      expect(superSetWarningMock).toHaveBeenCalledWith('Not found')
      expect(superSetWarningMock).toHaveBeenCalledWith(null)
    })

    it('should not set capability values when fetchData returns null via ensureDevice', async () => {
      const freshDevice = new TestDevice()
      setDriver(freshDevice)
      getFacadeMock.mockImplementation(() => {
        throw new Error('Not found')
      })
      realtimeMock.mockClear()
      await freshDevice.syncFromDevice()

      expect(realtimeMock).not.toHaveBeenCalled()
    })

    it('should skip setCapabilityValues when syncFromDevice gets null from fetchData', async () => {
      const freshDevice = new TestDevice()
      setDriver(freshDevice)
      vi.spyOn(freshDevice, 'ensureDevice').mockResolvedValue(null)
      realtimeMock.mockClear()
      await freshDevice.syncFromDevice()

      expect(realtimeMock).not.toHaveBeenCalled()
    })
  })

  // A fault the unit reports (an `E6`) is worded by MELCloud on Classic:
  // the bubble carries that text, and follows a rewording without a
  // second hold.
  describe('unit fault', () => {
    beforeEach(() => {
      superSetWarningMock.mockClear()
    })

    it('should hold the warning worded with the fault MELCloud reports', async () => {
      await syncFaulted()

      expect(superSetWarningMock.mock.calls).toStrictEqual([
        [`errors.unitError ${JSON.stringify({ fault: FAULT })}`],
      ])
    })

    it('should re-render the warning when MELCloud rewords the fault, without a second hold', async () => {
      const { fault, faultedDevice } = await syncFaulted()
      fault.errorMessage = 'E7 : Annen feil'
      await faultedDevice.syncFromDevice()
      await faultedDevice.syncFromDevice()

      expect(superSetWarningMock.mock.calls).toStrictEqual([
        [`errors.unitError ${JSON.stringify({ fault: FAULT })}`],
        [`errors.unitError ${JSON.stringify({ fault: 'E7 : Annen feil' })}`],
      ])
    })

    // The warning is IPC: a failed rewording keeps the old wording on
    // record, so the next sync retries it rather than believing the tile
    // already shows the new one.
    it('should retry a rewording whose warning update failed', async () => {
      const { fault, faultedDevice } = await syncFaulted()
      fault.errorMessage = 'E7 : Annen feil'
      superSetWarningMock.mockImplementationOnce(() => {
        throw new Error('IPC failed')
      })
      await faultedDevice.syncFromDevice()
      await faultedDevice.syncFromDevice()

      expect(superSetWarningMock.mock.calls).toStrictEqual([
        [`errors.unitError ${JSON.stringify({ fault: FAULT })}`],
        [`errors.unitError ${JSON.stringify({ fault: 'E7 : Annen feil' })}`],
        [`errors.unitError ${JSON.stringify({ fault: 'E7 : Annen feil' })}`],
      ])
    })

    // A failed release keeps the reason and its wording on record, so the
    // next healthy sync retries the release.
    it('should retry a release whose warning update failed', async () => {
      const { fault, faultedDevice } = await syncFaulted()
      fault.isInError = false
      superSetWarningMock.mockImplementationOnce(() => {
        throw new Error('IPC failed')
      })
      await faultedDevice.syncFromDevice()
      await faultedDevice.syncFromDevice()

      expect(superSetWarningMock.mock.calls).toStrictEqual([
        [`errors.unitError ${JSON.stringify({ fault: FAULT })}`],
        [null],
        [null],
      ])
    })
  })

  describe('init error handling', () => {
    // The Classic leg shares the hold: a pruned id is a lasting
    // condition on either dialect, so the warning stays up (no trailing
    // `null`) until a sync reads the unit again.
    it('should hold a warning instead of crashing when the registry drops the device', async () => {
      const errorDevice = new TestDevice()
      setDriver(errorDevice)
      getFacadeMock.mockReturnValue({
        data: mockDeviceData,
        getEnergy: vi.fn<(query?: unknown) => Promise<unknown>>(),
        updateValues: setValuesMock,
        get isAvailable(): boolean {
          throw new EntityNotFoundError('DeviceLocation', { entityId: 1 })
        },
      })
      superSetWarningMock.mockClear()
      await errorDevice.syncFromDevice()

      expect(superSetWarningMock.mock.calls).toStrictEqual([
        ['errors.unitUnreadable'],
      ])
    })

    it('should propagate unexpected sync errors untouched', async () => {
      const errorDevice = new TestDevice()
      setDriver(errorDevice)
      const unexpected = new Error('unexpected failure')
      getFacadeMock.mockReturnValue({
        data: mockDeviceData,
        getEnergy: vi.fn<(query?: unknown) => Promise<unknown>>(),
        updateValues: setValuesMock,
        get isAvailable(): boolean {
          throw unexpected
        },
      })

      await expect(errorDevice.syncFromDevice()).rejects.toThrow(unexpected)
    })
  })
})
