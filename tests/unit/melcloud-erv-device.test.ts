import type HomeyModule from 'homey'
import { type InteropModule, mock } from '@olivierzal/homey-kit/testing'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as Classic from '@olivierzal/melcloud-api/classic'

import { ThermostatModeErv } from '../../types/erv.mts'
import {
  testCapabilityToDeviceConverters,
  testNoEnergyReports,
  testThermostatMode,
} from '../device-descriptors.ts'
import ClassicMELCloudDeviceErv from '../../drivers/melcloud_erv/device.mts'
import { createInstance } from './create-test-instance.ts'

vi.mock(import('homey'), async () => {
  const { createMockDeviceClass } = await import('../helpers.ts')
  const { mock: mockModule } = await import('@olivierzal/homey-kit/testing')
  return mockModule<InteropModule<typeof HomeyModule>>({
    default: { Device: createMockDeviceClass() },
  })
})

// The table the device keeps to itself, read under its own type.
class TestDevice extends ClassicMELCloudDeviceErv {
  public get exposedDeviceToCapability(): typeof this.deviceToCapability {
    return this.deviceToCapability
  }
}

describe(ClassicMELCloudDeviceErv, () => {
  let device: TestDevice

  beforeEach(() => {
    device = createInstance(TestDevice)
  })

  testThermostatMode(() => device, ThermostatModeErv)

  testNoEnergyReports(() => device)

  describe('device-to-capability conversions', () => {
    it.each([
      [Classic.VentilationMode.auto, true, 'auto'],
      [Classic.VentilationMode.auto, false, ThermostatModeErv.off],
      [Classic.VentilationMode.recovery, true, 'recovery'],
      [Classic.VentilationMode.bypass, true, 'bypass'],
    ])(
      'thermostat_mode(%s, Power: %s) should return %s',
      (input, isPoweredOn, expected) => {
        const {
          exposedDeviceToCapability: { thermostat_mode: converter },
        } = device
        const data = mock<Classic.ListDeviceDataErv>({
          Power: isPoweredOn,
          VentilationMode: input,
        })

        expect(converter?.(data)).toBe(expected)
      },
    )
  })

  testCapabilityToDeviceConverters(
    () => device,
    [
      ['thermostat_mode', 'auto', Classic.VentilationMode.auto],
      ['thermostat_mode', 'recovery', Classic.VentilationMode.recovery],
      ['thermostat_mode', 'bypass', Classic.VentilationMode.bypass],
    ],
  )
})
