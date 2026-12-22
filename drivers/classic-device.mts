import type * as Classic from '@olivierzal/melcloud-api/classic'
import { fireAndForget } from '@olivierzal/homey-kit'
import { readAnsweredSilence } from '@olivierzal/melcloud-api'

import type {
  Capabilities,
  CapabilitiesOptions,
  ConvertFromDevice,
  ConvertToDevice,
  OperationalCapabilities,
  OperationalCapabilityTagEntry,
  SetCapabilities,
} from '../types/classic-capabilities.mts'
import type { Settings } from '../types/device-settings.mts'
import {
  formatCutOff,
  formatLastCommunicationDate,
} from '../lib/last-communication-date.mts'
import type { EnergyReportConfig } from './base-report.mts'
import type { ClassicMELCloudDriver } from './classic-driver.mts'
import { BaseMELCloudDevice } from './base-device.mts'

// Both Classic totals are one lifetime read a night, each device at its
// own instant between 01:30 and 01:55. The hour is a summer- and
// winter-time safety, and must stay one: the day MELCloud closes is not
// guaranteed to turn with the clocks, so the reads keep an hour's
// margin on midnight. The minutes keep them 25 past the :05 where
// MELCloud Classic leaves reads unanswered for minutes (00:05 UK time,
// 01:05 in Central Europe) and short of the top of the hour, where the
// clocks change. Only the day the read stops at (`minus`) is
// type-specific. `meter_power` is all Homey Energy counts a Classic
// unit's consumption from, so a night without this read is a day at
// 0 kWh.
export const CLASSIC_ENERGY_REPORT_TOTAL: EnergyReportConfig = {
  duration: { days: 1 },
  mode: 'total',
  spread: { minutes: 25 },
  values: { hour: 1, millisecond: 0, minute: 30, second: 0 },
}

export abstract class ClassicMELCloudDevice<
  T extends Classic.DeviceType,
> extends BaseMELCloudDevice<Classic.DeviceFacade<T>, number> {
  declare public readonly driver: ClassicMELCloudDriver<T>

  declare public readonly getCapabilityOptions: <
    TKey extends string & keyof CapabilitiesOptions<T>,
  >(
    capability: TKey,
  ) => CapabilitiesOptions<T>[TKey]

  declare public readonly getCapabilityValue: <
    TKey extends string & keyof Capabilities<T>,
  >(
    capability: TKey,
  ) => Capabilities<T>[TKey]

  declare public readonly getSetting: <TKey extends keyof Settings>(
    setting: TKey,
  ) => NonNullable<Settings[TKey]>

  declare public readonly getSettings: () => Settings

  declare public readonly setCapabilityOptions: <
    TKey extends string & keyof CapabilitiesOptions<T>,
  >(
    capability: TKey,
    options: CapabilitiesOptions<T>[TKey] & Record<string, unknown>,
  ) => Promise<void>

  declare public readonly setCapabilityValue: <
    TKey extends string & keyof Capabilities<T>,
  >(
    capability: TKey,
    value: Capabilities<T>[TKey],
  ) => Promise<void>

  declare public readonly setSettings: (settings: Settings) => Promise<void>

  protected abstract override readonly capabilityToDevice: Partial<
    Record<keyof SetCapabilities<T>, ConvertToDevice<T>>
  >

  protected abstract readonly deviceToCapability: Partial<
    Record<keyof OperationalCapabilities<T>, ConvertFromDevice<T>>
  >

  protected override readonly api = 'classic'

  // An emptied Classic account is the move to MELCloud Home (see
  // `emptyAccountReason`).
  protected override readonly emptyAccountReason = 'classicAccountEmpty'

  // The listing stamps a unit's last communication; a stamp with no date
  // to show answers `null`.
  protected override get unreachableSince(): string | null {
    return formatLastCommunicationDate(
      this.#data?.LastTimeStamp,
      this.homey.i18n.getLanguage(),
    )
  }

  get #capabilityTagEntries(): OperationalCapabilityTagEntry<T>[] {
    /* eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion --
       narrowing shared [string, string][] to typed entries */
    return this
      .operationalCapabilityTagEntries as OperationalCapabilityTagEntry<T>[]
  }

  get #data(): Readonly<Classic.ListDeviceData<T>> | undefined {
    return this.cachedFacade?.data
  }

  protected override getCapabilitiesOptions(): Partial<
    Record<string, unknown>
  > {
    const data = this.#data
    return data === undefined ? {} : this.driver.getCapabilitiesOptions(data)
  }

  protected override getFacade(): Classic.DeviceFacade<T> {
    return this.homey.app.getClassicFacade('devices', this.id)
  }

  protected override getRequiredCapabilities(): string[] {
    const data = this.#data
    return data === undefined ? [] : this.driver.getRequiredCapabilities(data)
  }

  // The listing holds one tag per capability; a tag the listing lacks has
  // no value to read.
  protected override getSyncedCapabilityValue(
    facade: Classic.DeviceFacade<T>,
    capability: string,
  ): unknown {
    const { data } = facade
    const entry = this.#capabilityTagEntries.find(
      ([entryCapability, tag]) =>
        entryCapability === capability && Object.hasOwn(data, tag),
    )
    return entry === undefined
      ? undefined
      : this.#convertFromDevice(...entry, data)
  }

  // MELCloud takes an order for a unit it has lost like any other, and its
  // answer dates the last contact: the user is told that the unit has not
  // received it. The unit stays available, or its Flows would be refused.
  protected override reportOrder(answer: Classic.SetDeviceData<T>): void {
    const since = readAnsweredSilence(answer)
    if (since === null) {
      return
    }
    this.error(
      `Order taken by MELCloud, not received by the unit, silent since ${since.toString()}Z`,
    )
    const { clock, i18n } = this.homey
    const date = formatCutOff(since, {
      locale: i18n.getLanguage(),
      timeZone: clock.getTimezone(),
    })
    fireAndForget(
      this.setWarning(this.homey.__('errors.unitStaleSince', { date })),
      this,
      'Order warning failed:',
    )
  }

  protected async setCapabilityValues(
    data: Readonly<Classic.ListDeviceData<T>>,
  ): Promise<void> {
    fireAndForget(
      this.homey.api.realtime('deviceupdate', null),
      this,
      'Device update push failed:',
    )
    await Promise.all(
      this.#capabilityTagEntries.map(async ([capability, tag]) => {
        if (Object.hasOwn(data, tag)) {
          await this.setSyncedCapabilityValue(
            capability,
            this.#convertFromDevice(capability, tag, data),
          )
        }
      }),
    )
  }

  protected override async syncCapabilityValues(
    facade: Classic.DeviceFacade<T>,
  ): Promise<void> {
    await this.setCapabilityValues(facade.data)
  }

  #convertFromDevice<TKey extends keyof Capabilities<T>>(
    capability: TKey,
    tag: keyof Classic.ListDeviceData<T>,
    data: Readonly<Classic.ListDeviceData<T>>,
  ): Capabilities<T>[TKey] {
    /* eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion --
       raw tag values and union-returning converters narrow to the capability's
       type */
    return (this.deviceToCapability[capability]?.(data) ??
      data[tag]) as Capabilities<T>[TKey]
  }
}
