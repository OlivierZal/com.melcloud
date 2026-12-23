import type * as Classic from '@olivierzal/melcloud-api/classic'

import type {
  Capabilities,
  EnergyCapabilities,
  EnergyCapabilityTagEntry,
} from '../types/classic-capabilities.mts'
import { KILO } from '../lib/constants.mts'
import { isTotalEnergyKey } from '../lib/is-total-energy-key.mts'
import { typedEntries } from '../lib/typed-object.mts'
import { unwrapResult } from '../lib/unwrap-result.mts'
import type { ClassicMELCloudDevice } from './classic-device.mts'
import type { ClassicMELCloudDriver } from './classic-driver.mts'
import {
  type EnergyReportConfig,
  ScheduledEnergyReport,
} from './base-report.mts'

// Non-finite tag values (missing field, non-numeric payload) count as 0 so a
// single bad tag cannot poison energy, power and COP capability values.
const sumTags = <T extends Classic.DeviceType>(
  data: Classic.EnergyData<T>,
  tags: readonly (keyof Classic.EnergyData<T>)[],
): number => {
  let sum = 0
  for (const tag of tags) {
    const value = Number(data[tag])
    if (Number.isFinite(value)) {
      sum += value
    }
  }
  return sum
}

// COP (Coefficient of Performance) = produced energy / consumed energy.
// The `Consumed` suffix tells the two sides of a capability's tags apart;
// every other tag counts as produced (a lone `CoP` tag reads as is, over
// a unit divisor). MELCloud answers `CoP` as a list, one entry per bucket
// of the report: the daily report asks for one day and so gets one entry,
// which `Number` reads as that entry, or as 0 when it is `null`, a day
// the unit consumed nothing.
const copValue = <T extends Classic.DeviceType>(
  data: Classic.EnergyData<T>,
  tags: readonly (keyof Classic.EnergyData<T>)[],
): number => {
  const { consumed = [], produced = [] } = Object.groupBy(tags, (tag) =>
    String(tag).endsWith('Consumed') ? 'consumed' : 'produced',
  )
  const consumedSum = sumTags(data, consumed)
  return sumTags(data, produced) / (consumedSum === 0 ? 1 : consumedSum)
}

export class EnergyReport<
  T extends Classic.DeviceType,
> extends ScheduledEnergyReport {
  readonly #device: ClassicMELCloudDevice<T>

  readonly #driver: ClassicMELCloudDriver<T>

  #linkedDeviceCount = 1

  get #energyCapabilityTagEntries(): EnergyCapabilityTagEntry<T>[] {
    const cleaned = this.#device.cleanMapping(this.#driver.tagMappings.energy)
    return typedEntries<
      string & keyof EnergyCapabilities<T>,
      readonly (keyof Classic.EnergyData<T>)[]
    >(cleaned).filter(
      ([capability]) =>
        isTotalEnergyKey(capability) === (this.mode === 'total'),
    )
  }

  public constructor(
    device: ClassicMELCloudDevice<T>,
    config: EnergyReportConfig,
  ) {
    super(device, config)
    this.#device = device
    this.#driver = device.driver
  }

  protected override async fetchAndApply(): Promise<Record<
    string,
    number
  > | null> {
    const device = await this.#device.ensureDevice()
    if (device === null) {
      return null
    }
    const toDateTime = this.reportDateTime()
    const to = toDateTime.toPlainDate().toString()
    // Total mode reports from the epoch: omitting `from` lets the API
    // default to its full-history lower bound.
    const query = this.mode === 'total' ? { to } : { from: to, to }
    return this.#set(
      unwrapResult(await device.getEnergy(query)),
      toDateTime.hour,
    )
  }

  protected override hasEnabledCapabilities(): boolean {
    return this.#energyCapabilityTagEntries.length > 0
  }

  #calculateEnergyValue(
    data: Classic.EnergyData<T>,
    tags: readonly (keyof Classic.EnergyData<T>)[],
  ): number {
    return sumTags(data, tags) / this.#linkedDeviceCount
  }

  // Power values are stored as 24-element kW arrays (one per hour).
  #calculatePowerValue(
    data: Classic.EnergyData<T>,
    tags: readonly (keyof Classic.EnergyData<T>)[],
    hour: number,
  ): number {
    let total = 0
    for (const tag of tags) {
      const tagData = data[tag]
      if (Array.isArray(tagData)) {
        total += (tagData[hour] ?? 0) * KILO
      }
    }

    return total / this.#linkedDeviceCount
  }

  // Per-capability number dispatch, so the capability-type cast in
  // `#set` lives once instead of per branch.
  #calculateValue({
    capability,
    data,
    hour,
    tags,
  }: {
    capability: string & keyof EnergyCapabilities<T>
    data: Classic.EnergyData<T>
    hour: number
    tags: readonly (keyof Classic.EnergyData<T>)[]
  }): number {
    if (capability.includes('cop')) {
      return copValue(data, tags)
    }
    return capability.startsWith('measure_power')
      ? this.#calculatePowerValue(data, tags, hour)
      : this.#calculateEnergyValue(data, tags)
  }

  async #set(
    data: Classic.EnergyData<T>,
    hour: number,
  ): Promise<Record<string, number>> {
    if ('UsageDisclaimerPercentages' in data) {
      this.#linkedDeviceCount =
        data.UsageDisclaimerPercentages.split(',').length
    }
    const applied = this.#energyCapabilityTagEntries.map(
      ([capability, tags]: [
        string & keyof EnergyCapabilities<T>,
        readonly (keyof Classic.EnergyData<T>)[],
      ]) =>
        [
          capability,
          this.#calculateValue({ capability, data, hour, tags }),
        ] as const,
    )
    await Promise.all(
      applied.map(async ([capability, value]) =>
        this.#device.setCapabilityValue(
          capability,
          /* eslint-disable-next-line
             @typescript-eslint/no-unsafe-type-assertion -- number result
             narrowed to energy capability type */
          value as Capabilities<T>[string & keyof EnergyCapabilities<T>],
        ),
      ),
    )
    return Object.fromEntries(applied)
  }
}
