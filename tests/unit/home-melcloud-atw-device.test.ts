import type * as Home from '@olivierzal/melcloud-api/home'
import type HomeyModule from 'homey'
import { NotFoundError } from '@olivierzal/homey-kit'
import { type InteropModule, mock } from '@olivierzal/homey-kit/testing'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { HomeEnergyReport } from '../../drivers/home-report.mts'
import { homeTagMappingsAtw } from '../../types/home-atw.mts'
import {
  createCapabilityListenerCallbackGetter,
  testEnergyReportConfigs,
  testThermostatMode,
} from '../device-descriptors.ts'
import HomeMELCloudDeviceAtw from '../../drivers/home-melcloud_atw/device.mts'
import { createInstance } from './create-test-instance.ts'

const requiredCapabilities = vi.hoisted(() => [
  'hot_water_mode',
  'measure_temperature',
  'measure_temperature.tank_water',
  'measure_temperature.zone2',
  'onoff',
  'operational_state',
  'operational_state.hot_water',
  'operational_state.zone1',
  'operational_state.zone2',
  'target_temperature',
  'target_temperature.tank_water',
  'target_temperature.zone2',
  'thermostat_mode',
  'thermostat_mode.zone2',
])

const {
  getHomeFacadeMock,
  hasCapabilityMock,
  registerMultipleCapabilityListenerMock,
  setCapabilityValueMock,
  superSetWarningMock,
} = vi.hoisted(() => ({
  getHomeFacadeMock: vi.fn<(id: string, type: Home.DeviceType) => unknown>(),
  hasCapabilityMock: vi
    .fn<(capability: string) => boolean>()
    .mockReturnValue(true),
  registerMultipleCapabilityListenerMock:
    vi.fn<
      (
        capabilities: string[],
        listener: (values: Record<string, unknown>) => Promise<void>,
        debounce: number,
      ) => void
    >(),
  setCapabilityValueMock:
    vi.fn<(capability: string, value: unknown) => Promise<void>>(),
  superSetWarningMock: vi.fn<(...args: readonly unknown[]) => unknown>(),
}))

vi.mock(import('homey'), async () => {
  const { createMockDeviceClass } = await import('../helpers.ts')
  const { mock: mockModule } = await import('@olivierzal/homey-kit/testing')
  const { homeTagMappingsAtw: tagMappings } =
    await import('../../types/home-atw.mts')
  return mockModule<InteropModule<typeof HomeyModule>>({
    default: {
      Device: createMockDeviceClass({
        overrides: {
          driver: {
            manifest: { capabilities: requiredCapabilities },
            tagMappings,
            type: 'airToWater',
            getCapabilitiesOptions: (): Record<string, unknown> => ({}),
            getRequiredCapabilities: (): string[] => requiredCapabilities,
          },
          getData: vi
            .fn<() => { id: string }>()
            .mockReturnValue({ id: 'atw-1' }),
          hasCapability: hasCapabilityMock,
          homey: {
            __: vi
              .fn<(key: string) => string>()
              .mockImplementation((key: string) => key),
            api: {
              realtime: vi
                .fn<(event: string, data: unknown) => Promise<void>>()
                .mockResolvedValue(undefined),
            },
            app: {
              getHomeFacade: getHomeFacadeMock,
              isAccountEmpty: vi.fn<(api: string) => boolean>(() => false),
              isRegistryListed: vi.fn<(api: string) => boolean>(() => false),
            },
            clearTimeout: vi.fn<(timer: NodeJS.Timeout | null) => void>(),
            setTimeout:
              vi.fn<(callback: () => void, ms: number) => NodeJS.Timeout>(),
          },
          registerMultipleCapabilityListener:
            registerMultipleCapabilityListenerMock,
          setCapabilityValue: setCapabilityValueMock,
        },
        superMocks: { setWarning: superSetWarningMock },
      }),
    },
  })
})

const mockFacade = (
  overrides: Partial<Record<keyof Home.DeviceAtwFacade, unknown>> = {},
): Home.DeviceAtwFacade =>
  mock<Home.DeviceAtwFacade>({
    capabilities: {
      hasHotWater: true,
      hasZone2: true,
      maxSetTankTemperature: 60,
      maxSetTemperature: 30,
      minSetTankTemperature: 40,
      minSetTemperature: 10,
    },
    forcedHotWaterMode: false,
    hasCoolingMode: true,
    hotWaterOperationalState: 'dhw',
    isAvailable: true,
    isOwner: true,
    operationalState: 'dhw',
    operationalStateZone1: 'idle',
    operationalStateZone2: 'idle',
    operationModeZone1: 'room',
    operationModeZone2: 'curve',
    power: true,
    roomTemperatureZone1: 21,
    roomTemperatureZone2: 19,
    rssi: -42,
    setTankWaterTemperature: 50,
    setTemperatureZone1: 22,
    setTemperatureZone2: 20,
    tankWaterTemperature: 48,
    updateValues: vi.fn<() => Promise<void>>().mockResolvedValue(),
    ...overrides,
  })

const defineEnergyContext = (
  device: object,
  flags?: Partial<Record<string, boolean>>,
): void => {
  Object.defineProperties(device, {
    cachedFacade: {
      configurable: true,
      get: () =>
        flags === undefined
          ? undefined
          : {
              capabilities: {
                hasEstimatedEnergyConsumption: false,
                hasEstimatedEnergyProduction: false,
                hasMeasuredEnergyConsumption: false,
                hasMeasuredEnergyProduction: false,
                ...flags,
              },
            },
    },
    driver: {
      configurable: true,
      value: {
        manifest: {
          capabilities: [
            'measure_power',
            'measure_power.produced',
            'meter_power.cop',
            'measure_temperature',
          ],
        },
        tagMappings: {
          energy: {
            measure_power: ['consumed'],
            'measure_power.produced': ['produced'],
            'meter_power.cop': ['consumed', 'produced'],
          },
        },
      },
    },
  })
}

const getCapabilityListenerCallback = createCapabilityListenerCallbackGetter(
  registerMultipleCapabilityListenerMock,
)

// The members the device keeps to itself, read under their own types.
class TestDevice extends HomeMELCloudDeviceAtw {
  public get exposedCapabilityToDevice(): typeof this.capabilityToDevice {
    return this.capabilityToDevice
  }

  public get exposedDeviceToCapability(): typeof this.deviceToCapability {
    return this.deviceToCapability
  }

  public get exposedEnergyReports(): typeof this.energyReports {
    return this.energyReports
  }

  public exposedIsCapabilitySupported(capability: string): boolean {
    return this.isCapabilitySupported(capability)
  }
}

describe(HomeMELCloudDeviceAtw, () => {
  let device: TestDevice

  beforeEach(() => {
    hasCapabilityMock.mockReturnValue(true)
    getHomeFacadeMock.mockReturnValue(mockFacade())
    device = createInstance(TestDevice)
  })

  describe('device identifier', () => {
    it('should return the device id from getData', () => {
      expect(device.id).toBe('atw-1')
    })
  })

  testThermostatMode(() => device, null)

  testEnergyReportConfigs(() => device, {
    regular: {
      duration: { minutes: 5 },
      mode: 'regular',
      spread: { minutes: 1 },
      values: { millisecond: 0, second: 0 },
    },
    total: {
      duration: { hours: 1 },
      mode: 'total',
      spread: { minutes: 5 },
      values: { millisecond: 0, minute: 5, second: 0 },
    },
  })

  describe('device synchronization', () => {
    it('should set every capability value from the facade', async () => {
      await device.syncFromDevice()

      expect(getHomeFacadeMock).toHaveBeenCalledWith('atw-1', 'airToWater')
      expect(setCapabilityValueMock).toHaveBeenCalledWith(
        'measure_temperature',
        21,
      )
      expect(setCapabilityValueMock).toHaveBeenCalledWith(
        'measure_temperature.tank_water',
        48,
      )
      expect(setCapabilityValueMock).toHaveBeenCalledWith(
        'measure_temperature.zone2',
        19,
      )
      expect(setCapabilityValueMock).toHaveBeenCalledWith(
        'measure_signal_strength',
        -42,
      )
      expect(setCapabilityValueMock).toHaveBeenCalledWith('onoff', true)
      expect(setCapabilityValueMock).toHaveBeenCalledWith(
        'hot_water_mode',
        'auto',
      )
      expect(setCapabilityValueMock).toHaveBeenCalledWith(
        'operational_state',
        'dhw',
      )
      expect(setCapabilityValueMock).toHaveBeenCalledWith(
        'operational_state.hot_water',
        'dhw',
      )
      expect(setCapabilityValueMock).toHaveBeenCalledWith(
        'operational_state.zone1',
        'idle',
      )
      expect(setCapabilityValueMock).toHaveBeenCalledWith(
        'operational_state.zone2',
        'idle',
      )
      expect(setCapabilityValueMock).toHaveBeenCalledWith(
        'target_temperature',
        22,
      )
      expect(setCapabilityValueMock).toHaveBeenCalledWith(
        'target_temperature.tank_water',
        50,
      )
      expect(setCapabilityValueMock).toHaveBeenCalledWith(
        'target_temperature.zone2',
        20,
      )
      expect(setCapabilityValueMock).toHaveBeenCalledWith(
        'thermostat_mode',
        'room',
      )
      expect(setCapabilityValueMock).toHaveBeenCalledWith(
        'thermostat_mode.zone2',
        'curve',
      )
    })

    it('should warn without setting values when the facade is unavailable', async () => {
      getHomeFacadeMock.mockImplementation(() => {
        throw new NotFoundError('Device not found')
      })
      await device.syncFromDevice()

      expect(setCapabilityValueMock).not.toHaveBeenCalled()
      expect(superSetWarningMock).toHaveBeenCalledWith('Device not found')
    })

    it('should skip capabilities the device does not have', async () => {
      hasCapabilityMock.mockReturnValue(false)
      await device.syncFromDevice()

      expect(setCapabilityValueMock).not.toHaveBeenCalled()
    })
  })

  describe('device-to-capability conversions', () => {
    it('should clear the zone2 values on a single-zone unit', () => {
      const { exposedDeviceToCapability: deviceToCapability } = device
      const facade = mockFacade({
        operationalStateZone2: null,
        operationModeZone2: null,
        roomTemperatureZone2: null,
        setTemperatureZone2: null,
      })

      expect(deviceToCapability['measure_temperature.zone2'](facade)).toBeNull()
      expect(deviceToCapability['target_temperature.zone2'](facade)).toBeNull()
      expect(deviceToCapability['thermostat_mode.zone2'](facade)).toBeNull()
      expect(deviceToCapability['operational_state.zone2'](facade)).toBeNull()
    })

    it('should report forced hot water as the forced mode', () => {
      const {
        exposedDeviceToCapability: { hot_water_mode: converter },
      } = device

      expect(converter(mockFacade({ forcedHotWaterMode: true }))).toBe('forced')
    })

    it('should pass the derived hot-water state through', () => {
      const {
        exposedDeviceToCapability: { 'operational_state.hot_water': converter },
      } = device

      expect(
        converter(mockFacade({ hotWaterOperationalState: 'prohibited' })),
      ).toBe('prohibited')
    })
  })

  describe('capability-to-device conversions', () => {
    it.each([
      ['forced', true],
      ['auto', false],
    ] as const)('should convert hot_water_mode %s to %s', (mode, isForced) => {
      const {
        exposedCapabilityToDevice: { hot_water_mode: converter },
      } = device

      expect(converter?.(mode)).toBe(isForced)
    })
  })

  describe('capability change handling', () => {
    it('should map capability writes to Home ATW values', async () => {
      const facade = mockFacade()
      getHomeFacadeMock.mockReturnValue(facade)
      await device.onInit()
      await getCapabilityListenerCallback()({
        'target_temperature.tank_water': 55,
        thermostat_mode: 'curve',
      })

      expect(facade.updateValues).toHaveBeenCalledWith({
        operationModeZone1: 'curve',
        setTankWaterTemperature: 55,
      })
    })

    it('should register the listener for every settable capability', async () => {
      await device.onInit()

      expect(registerMultipleCapabilityListenerMock).toHaveBeenCalledWith(
        Object.keys(homeTagMappingsAtw.set),
        expect.any(Function),
        expect.any(Number),
      )
    })
  })

  describe('energy support gating', () => {
    it('should serve consumed-side capabilities from an estimate alone', () => {
      defineEnergyContext(device, { hasEstimatedEnergyConsumption: true })

      expect(device.exposedIsCapabilitySupported('measure_power')).toBe(true)
      expect(
        device.exposedIsCapabilitySupported('measure_power.produced'),
      ).toBe(false)
      expect(device.exposedIsCapabilitySupported('meter_power.cop')).toBe(false)
    })

    it('should serve produced-side capabilities from a meter alone', () => {
      defineEnergyContext(device, { hasMeasuredEnergyProduction: true })

      expect(
        device.exposedIsCapabilitySupported('measure_power.produced'),
      ).toBe(true)
      expect(device.exposedIsCapabilitySupported('measure_power')).toBe(false)
    })

    it('should require both directions for the CoP', () => {
      defineEnergyContext(device, {
        hasEstimatedEnergyConsumption: true,
        hasEstimatedEnergyProduction: true,
      })

      expect(device.exposedIsCapabilitySupported('meter_power.cop')).toBe(true)
    })

    it('should trust the manifest before the facade is cached', () => {
      defineEnergyContext(device)

      expect(device.exposedIsCapabilitySupported('measure_power')).toBe(true)
    })

    it('should keep non-energy capabilities on manifest membership alone', () => {
      defineEnergyContext(device, {})

      expect(device.exposedIsCapabilitySupported('measure_temperature')).toBe(
        true,
      )
      expect(device.exposedIsCapabilitySupported('unknown')).toBe(false)
    })
  })

  describe('energyReports.create', () => {
    it('should build a Home energy report', () => {
      expect(
        device.exposedEnergyReports.create({
          duration: { minutes: 5 },
          mode: 'regular',
          spread: { minutes: 1 },
          values: { millisecond: 0, second: 0 },
        }),
      ).toBeInstanceOf(HomeEnergyReport)
    })
  })
})
