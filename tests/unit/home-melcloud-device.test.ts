import type { InteropModule } from '@olivierzal/homey-kit/testing'
import type * as Home from '@olivierzal/melcloud-api/home'
import type HomeyModule from 'homey'
import {
  fanSpeedFromClassic,
  horizontalFromClassic,
  verticalFromClassic,
} from '@olivierzal/melcloud-api'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as Classic from '@olivierzal/melcloud-api/classic'

import { HomeEnergyReport } from '../../drivers/home-report.mts'
import { ThermostatModeAta } from '../../types/ata.mts'
import {
  testEnergyReportConfigs,
  testThermostatMode,
} from '../device-descriptors.ts'
import HomeMELCloudDeviceAta from '../../drivers/home-melcloud/device.mts'
import { createInstance } from './create-test-instance.ts'

vi.mock(import('@olivierzal/melcloud-api/home'), async (importOriginal) => {
  const { mock: mockModule } = await import('@olivierzal/homey-kit/testing')
  return mockModule<typeof Home>({
    ...(await importOriginal()),
    DeviceAtaFacade: vi.fn<new (...args: unknown[]) => unknown>(),
  })
})

vi.mock(import('homey'), async () => {
  const { createMockDeviceClass: create } = await import('../helpers.ts')
  const { mock: mockModule } = await import('@olivierzal/homey-kit/testing')
  return mockModule<InteropModule<typeof HomeyModule>>({
    default: { Device: create() },
  })
})

const mockFacade = (
  overrides: Partial<Home.DeviceAtaFacade>,
): Home.DeviceAtaFacade => overrides as Home.DeviceAtaFacade

const defineEnergyContext = (
  device: object,
  hasEnergyConsumedMeter?: boolean,
): void => {
  Object.defineProperties(device, {
    cachedFacade: {
      configurable: true,
      get: () =>
        hasEnergyConsumedMeter === undefined
          ? undefined
          : { capabilities: { hasEnergyConsumedMeter } },
    },
    driver: {
      configurable: true,
      value: {
        manifest: { capabilities: ['meter_power', 'measure_temperature'] },
        tagMappings: { energy: { meter_power: ['consumed'] } },
      },
    },
  })
}

// The members the device keeps to itself, read under their own types.
class TestDevice extends HomeMELCloudDeviceAta {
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

describe(HomeMELCloudDeviceAta, () => {
  let device: TestDevice

  beforeEach(() => {
    device = createInstance(TestDevice)
  })

  testThermostatMode(() => device, ThermostatModeAta)

  describe('device-to-capability conversions', () => {
    it('should pass through measure_signal_strength, measure_temperature, onoff, and target_temperature', () => {
      const { exposedDeviceToCapability: deviceToCapability } = device

      expect(
        deviceToCapability.measure_signal_strength(mockFacade({ rssi: -42 })),
      ).toBe(-42)
      expect(
        deviceToCapability.measure_temperature(
          mockFacade({ roomTemperature: 21 }),
        ),
      ).toBe(21)
      expect(deviceToCapability.onoff(mockFacade({ power: true }))).toBe(true)
      expect(
        deviceToCapability.target_temperature(
          mockFacade({ setTemperature: 22 }),
        ),
      ).toBe(22)
    })

    it('should convert fan speed from Home string to classic number', () => {
      const {
        exposedDeviceToCapability: { fan_speed: converter },
      } = device

      expect(converter(mockFacade({ setFanSpeed: 'Auto' }))).toBe(
        Classic.FanSpeed.auto,
      )
      expect(converter(mockFacade({ setFanSpeed: 'Three' }))).toBe(
        Classic.FanSpeed.moderate,
      )
    })

    it('should convert horizontal direction from Home string to classic key', () => {
      const {
        exposedDeviceToCapability: { horizontal: converter },
      } = device

      expect(converter(mockFacade({ vaneHorizontalDirection: 'Auto' }))).toBe(
        'auto',
      )
      expect(converter(mockFacade({ vaneHorizontalDirection: 'Centre' }))).toBe(
        'center',
      )
    })

    it('should convert vertical direction from Home string to classic key', () => {
      const {
        exposedDeviceToCapability: { vertical: converter },
      } = device

      expect(converter(mockFacade({ vaneVerticalDirection: 'Auto' }))).toBe(
        'auto',
      )
      expect(converter(mockFacade({ vaneVerticalDirection: 'Swing' }))).toBe(
        'swing',
      )
    })

    it('should convert thermostat_mode to key when power is on', () => {
      const {
        exposedDeviceToCapability: { thermostat_mode: converter },
      } = device

      expect(
        converter(mockFacade({ operationMode: 'Heat', power: true })),
      ).toBe('heat')
      expect(
        converter(mockFacade({ operationMode: 'Automatic', power: true })),
      ).toBe('auto')
    })

    it('should return off for thermostat_mode when power is off', () => {
      const {
        exposedDeviceToCapability: { thermostat_mode: converter },
      } = device

      expect(
        converter(mockFacade({ operationMode: 'Heat', power: false })),
      ).toBe(ThermostatModeAta.off)
    })
  })

  describe('capability-to-device conversions', () => {
    it('should convert fan_speed using fanSpeedFromClassic', () => {
      const {
        exposedCapabilityToDevice: { fan_speed: converter },
      } = device

      expect(converter?.(0)).toBe(
        fanSpeedFromClassic[0 as keyof typeof fanSpeedFromClassic],
      )
    })

    it('should return undefined for unknown fan_speed', () => {
      const {
        exposedCapabilityToDevice: { fan_speed: converter },
      } = device

      expect(converter?.(99)).toBeUndefined()
    })

    it('should convert horizontal using horizontalFromClassic', () => {
      const {
        exposedCapabilityToDevice: { horizontal: converter },
      } = device
      const mapped =
        horizontalFromClassic[
          Classic.Horizontal['center' as keyof typeof Classic.Horizontal]
        ]

      expect(converter?.('center')).toBe(mapped)
    })

    it('should convert vertical using verticalFromClassic', () => {
      const {
        exposedCapabilityToDevice: { vertical: converter },
      } = device
      const mapped =
        verticalFromClassic[
          Classic.Vertical['auto' as keyof typeof Classic.Vertical]
        ]

      expect(converter?.('auto')).toBe(mapped)
    })

    it('should return undefined for unknown horizontal', () => {
      const {
        exposedCapabilityToDevice: { horizontal: converter },
      } = device

      expect(converter?.('unknown_value')).toBeUndefined()
    })

    it('should return undefined for unknown vertical', () => {
      const {
        exposedCapabilityToDevice: { vertical: converter },
      } = device

      expect(converter?.('unknown_value')).toBeUndefined()
    })

    it('should convert thermostat_mode to Home API string', () => {
      const {
        exposedCapabilityToDevice: { thermostat_mode: converter },
      } = device

      expect(converter?.('heat')).toBe('Heat')
      expect(converter?.('cool')).toBe('Cool')
      expect(converter?.('auto')).toBe('Automatic')
      expect(converter?.('dry')).toBe('Dry')
      expect(converter?.('fan')).toBe('Fan')
    })
  })

  testEnergyReportConfigs(() => device, {
    regular: {
      duration: { hours: 1 },
      mode: 'regular',
      spread: { minutes: 5 },
      values: { millisecond: 0, minute: 5, second: 0 },
    },
    total: {
      duration: { hours: 1 },
      mode: 'total',
      spread: { minutes: 5 },
      values: { millisecond: 0, minute: 5, second: 0 },
    },
  })

  describe('energy support gating', () => {
    it('should veto energy capabilities without a consumption meter', () => {
      defineEnergyContext(device, false)

      expect(device.exposedIsCapabilitySupported('meter_power')).toBe(false)
    })

    it('should serve energy capabilities when the meter is present', () => {
      defineEnergyContext(device, true)

      expect(device.exposedIsCapabilitySupported('meter_power')).toBe(true)
    })

    it('should trust the manifest before the facade is cached', () => {
      defineEnergyContext(device)

      expect(device.exposedIsCapabilitySupported('meter_power')).toBe(true)
    })

    it('should keep non-energy capabilities on manifest membership alone', () => {
      defineEnergyContext(device, false)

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
          duration: { hours: 1 },
          mode: 'regular',
          spread: { minutes: 5 },
          values: { millisecond: 0, minute: 5, second: 0 },
        }),
      ).toBeInstanceOf(HomeEnergyReport)
    })
  })
})
