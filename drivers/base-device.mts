import { format } from 'node:util'

import {
  fireAndForget,
  getErrorMessage,
  NotFoundError,
  sequential,
  settleAll,
} from '@olivierzal/homey-kit'
import {
  type AvailabilityAware,
  type FaultAware,
  EntityNotFoundError,
  isAPIError,
  logFailure,
  NoChangesError,
} from '@olivierzal/melcloud-api'
import { Temporal } from 'temporal-polyfill'

import type { Api } from '../types/api.mts'
import type { CapabilityConverter } from '../types/bases.mts'
import type {
  ClassicDeviceFacade,
  EnergyReportMode,
  EnergyReportOperation,
} from '../types/device.mts'
import { Device } from '../lib/homey.mts'
import { isTotalEnergyKey } from '../lib/is-total-energy-key.mts'
import { withoutOptInCapabilities } from '../lib/opt-in-capabilities.mts'
import type { BaseMELCloudDriver } from './base-driver.mts'
import type { EnergyReportConfig } from './base-report.mts'

const DEBOUNCE_DELAY = 1000
const modes: EnergyReportMode[] = ['regular', 'total']

// A write MELCloud accepted can still come back with the previous value
// at the next listing — the unit kept its own setpoint, or the cloud a
// stale one — and Homey then mirrors it, so the tile seems to change its
// mind on its own. The listing bodies are not logged, so the device logs
// the read-back mismatch itself, once per write. The watch holds the
// value the model carries once the write resolved — the library refreshes
// it from the write first (Classic merges the POST echo's flagged fields,
// Home re-syncs the registry after the PUT) — which is what the wire was
// asked for, the library's clamps and `always_on` included: a later
// read-back differing from it is the cloud's doing, not the app's. The
// grace covers a listing racing the write (Classic lists every 5 minutes,
// Home every minute, and either can still carry the previous value for
// one cycle): a read-back inside it, equal or not, is never judged. The
// window bounds how long a write is watched.
const READ_BACK_GRACE_MINUTES = 1
const READ_BACK_WINDOW_MINUTES = 15

interface RecentWrite {
  readonly at: Temporal.Instant
  readonly value: unknown
}

// Homey exposes its status-indicator picker on some device classes only:
// a thermostat gets none, a heat pump does. The setting therefore drives
// the class, `heatpump` being the closest Homey class to these units. It
// is declared on the four thermostat drivers alone — the ERV is an
// airtreatment device, which already gets the picker.
const STATUS_INDICATOR_SETTING = 'custom_status_indicator'

// The lasting conditions a tile can carry, highest priority first: a
// device has ONE bubble, so it shows the first held reason, and releasing
// a reason uncovers the next instead of clearing the tile. An unreadable
// unit explains everything else (its energy reports fail too), so it
// outranks them; a fault the unit itself reports (`unitError`, an `E6`
// indoor/outdoor communication error) outranks failing energy reports
// too — the unit is the cause the user can act on — and is worded with
// MELCloud's own text when the dialect carries one (`#renderHeldWarning`);
// the two energy reports of a device share a wording but are separate
// conditions (own fetch, own schedule), so one recovering never clears
// the bubble the other still earns. `classicAccountEmpty` is the
// unreadable unit's other wording, never held beside it (see
// `emptyAccountReason`).
const HELD_WARNINGS = [
  { message: 'errors.classicAccountEmpty', reason: 'classicAccountEmpty' },
  { message: 'errors.unitUnreadable', reason: 'unreadable' },
  { message: 'errors.unitError', reason: 'unitError' },
  { message: 'errors.energyReportsFailing', reason: 'regularEnergyReports' },
  { message: 'errors.energyReportsFailing', reason: 'totalEnergyReports' },
] as const

// A device reports energy with both cadences or not at all: the factory
// and the two configs travel together.
export interface EnergyReports {
  readonly regular: EnergyReportConfig
  readonly total: EnergyReportConfig
  readonly create: (config: EnergyReportConfig) => EnergyReportOperation
}

export type HeldWarningReason = (typeof HELD_WARNINGS)[number]['reason']

// The unit fault as the diagnostic log states it: MELCloud's own words
// when it gave some (Classic), a plain mention otherwise (Home, or a
// Classic fault listed without a text).
const describeFault = (fault: string | null): string =>
  fault ?? 'MELCloud gave no wording'

export abstract class BaseMELCloudDevice<
  TFacade extends AvailabilityAware & ClassicDeviceFacade & FaultAware =
    AvailabilityAware & ClassicDeviceFacade & FaultAware,
  TId extends number | string = number | string,
> extends Device {
  declare public readonly driver: BaseMELCloudDriver

  declare public readonly getData: () => { id: TId }

  declare public readonly getSettings: () => Record<string, unknown>

  // The account the unit belongs to — names the registry a failed facade
  // lookup is judged against (see `ensureDevice`).
  protected abstract readonly api: Api

  protected abstract readonly capabilityToDevice: Partial<
    Record<string, CapabilityConverter>
  >

  // When MELCloud last heard from the unit, spelled for its owner: each
  // dialect has its own way to know it.
  protected abstract get unreachableSince(): string | null

  public get id(): TId {
    return this.getData().id
  }

  public get isAlwaysOn(): boolean {
    return Boolean(this.getSetting('always_on'))
  }

  // How an unreadable unit is worded when its whole account lists no
  // unit at all. A Classic account emptied that way is the signature of
  // the move to MELCloud Home, which the Classic tiles then name; a Home
  // account has no such move to name, so it keeps the cause-neutral
  // wording (the strict `/context` parse refusing every entry empties it
  // too).
  protected readonly emptyAccountReason: 'classicAccountEmpty' | 'unreadable' =
    'unreadable'

  // No energy reports unless a subclass wires the bundle; the ERV, whose
  // wire carries no energy, keeps the null default.
  protected readonly energyReports: EnergyReports | null = null

  protected readonly thermostatMode: Record<string, string> | null = null

  protected get cachedFacade(): TFacade | undefined {
    return this.#deviceFacade
  }

  protected get operationalCapabilityTagEntries(): [string, string][] {
    return Object.entries({
      ...this.#tagMappings.set,
      ...this.#tagMappings.get,
      ...this.#tagMappings.list,
    }).filter((entry): entry is [string, string] => entry[1] !== undefined)
  }

  // What a unit MELCloud cannot reach shows its owner: since when, or
  // that it has been over a day where nothing dates it.
  protected get unreachableMessage(): string {
    const date = this.unreachableSince
    return date === null
      ? this.homey.__('errors.unitStale')
      : this.homey.__('errors.unitStaleSince', { date })
  }

  #deviceFacade?: TFacade

  // The lasting conditions currently held; the tile shows the first of
  // `HELD_WARNINGS` among them (`#heldWarning`), and the toast override
  // returns to that message instead of to a bare `null`.
  readonly #heldReasons = new Set<HeldWarningReason>()

  // Homey has deleted or unloaded the device. Its deferred init or a
  // settings change may still be on its way, and starts no report from
  // there on.
  #isGone = false

  // What each capability was last written with — the Homey-domain value
  // the model held once the write resolved — and when: the syncs of the
  // next `READ_BACK_WINDOW_MINUTES` compare what the cloud reads back
  // with it (`#checkReadBack`).
  readonly #recentWrites = new Map<string, RecentWrite>()

  readonly #reports: {
    regular?: EnergyReportOperation
    total?: EnergyReportOperation
  } = {}

  #syncTimeout: NodeJS.Timeout | undefined

  readonly #tagMappings: {
    get: Partial<Readonly<Record<string, string>>>
    list: Partial<Readonly<Record<string, string>>>
    set: Partial<Readonly<Record<string, string>>>
  } = { get: {}, list: {}, set: {} }

  // The fault as MELCloud last worded it while `unitError` is held —
  // `null` when it gave no wording — so the bubble carries the unit's own
  // text and follows a rewording.
  #unitFault: string | null = null

  // What the tile should carry: the highest-priority held reason's
  // message, `null` when nothing is held.
  get #heldWarning(): string | null {
    const held = HELD_WARNINGS.find(({ reason }) =>
      this.#heldReasons.has(reason),
    )
    return held === undefined ? null : this.#renderHeldWarning(held)
  }

  public override async onInit(): Promise<void> {
    await this.setWarning(null)
    this.#registerCapabilityListeners()
    await this.ensureDevice()
  }

  public override async onSettings({
    changedKeys,
    newSettings,
  }: {
    changedKeys: string[]
    newSettings: Record<string, unknown>
  }): Promise<void> {
    const changedCapabilities = changedKeys.filter(
      (setting) =>
        this.isCapabilitySupported(setting) &&
        typeof newSettings[setting] === 'boolean',
    )
    if (changedKeys.includes(STATUS_INDICATOR_SETTING)) {
      await this.setClass(
        newSettings[STATUS_INDICATOR_SETTING] === true
          ? 'heatpump'
          : 'thermostat',
      )
    }
    await this.#updateDeviceOnSettings(
      changedKeys,
      changedCapabilities,
      newSettings,
    )
    const changedEnergyKeys = changedCapabilities.filter((setting) =>
      this.isEnergyCapability(setting),
    )
    if (changedEnergyKeys.length > 0) {
      await this.#updateEnergyReportsOnSettings(changedEnergyKeys)
    }
  }

  public override onDeleted(): void {
    this.#isGone = true
    this.homey.clearTimeout(this.#syncTimeout)
    this.#syncTimeout = undefined
    this.#reports.regular?.unschedule()
    this.#reports.total?.unschedule()
  }

  public override async onUninit(): Promise<void> {
    this.onDeleted()
    await Promise.resolve()
  }

  // The capability sets and options are driver- and facade-specific: each
  // intermediate class derives them from its own facade shape.
  protected abstract getCapabilitiesOptions(): Partial<Record<string, unknown>>

  protected abstract getFacade(): TFacade

  protected abstract getRequiredCapabilities(): string[]

  // The Homey-domain value a sync writes for a capability from this
  // facade — `undefined` when it writes none — read the way the sync
  // itself reads it, so a landed write is watched on the model's value.
  protected abstract getSyncedCapabilityValue(
    facade: TFacade,
    capability: string,
  ): unknown

  // Where the dialects genuinely differ: each reads its own payload shape.
  protected abstract syncCapabilityValues(facade: TFacade): Promise<void>

  public override async addCapability(capability: string): Promise<void> {
    if (!this.hasCapability(capability)) {
      await super.addCapability(capability)
    }
  }

  public cleanMapping<TMapping extends Readonly<Record<string, unknown>>>(
    capabilityTagMapping: TMapping,
  ): Partial<TMapping> {
    /* eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion --
       fromEntries widens the filtered entries to Record<string, unknown> */
    return Object.fromEntries(
      Object.entries(capabilityTagMapping).filter(([capability]) =>
        this.hasCapability(capability),
      ),
    ) as Partial<TMapping>
  }

  public async ensureDevice(): Promise<TFacade | null> {
    try {
      return await this.#ensureDeviceFacade()
    } catch (error) {
      if (
        error instanceof NotFoundError &&
        this.homey.app.isRegistryListed(this.api)
      ) {
        // The account's own registry, empty included, does not list this
        // unit: a prune the facade cache did not survive (an app restart,
        // a unit never cached), i.e. the lasting condition
        // `syncFromDevice` holds for, reached before any facade exists.
        // Held, never toasted — a toast every sync is the flash over
        // frozen values the hold exists to end.
        await this.#holdUnreadableWarning(error)
      } else if (isAPIError(error) || error instanceof NotFoundError) {
        // Expected one-shot failures surface as the toast: a MELCloud
        // API error, or a lookup on a registry no sync has filled yet —
        // the boot race, expected for up to a minute after start, which
        // is not a prune. Anything else is a programming error and is
        // only logged, so real bugs are not masked as device warnings.
        await this.setWarning(error)
      } else {
        this.error('Unexpected error while ensuring device:', error)
      }
      return null
    }
  }

  // A device line names the unit by its MELCloud id, the one the SDK's
  // own lines carry: the name is what its owner typed, and a diagnostic
  // report pasted into a public issue reproduces every line.
  public override error(...args: unknown[]): void {
    super.error(this.id, '-', ...args)
  }

  // A write landing outside this device's own door — the ATA widget's
  // group write — rewrites the model the watches are judged against, so
  // they end BEFORE it: the library syncs every device from the refreshed
  // models before the write resolves, and a stale watch would judge that
  // sync.
  public forgetWrites(): void {
    this.#recentWrites.clear()
  }

  // A LASTING condition (a unit the registry no longer resolves, sync
  // after sync; an energy report failing run after run) keeps its bubble
  // on the tile until `releaseWarning`: the toast below would flash it for
  // an instant and leave frozen values unexplained. Re-holding a reason
  // already held is skipped — Homey renders a message idempotently, so the
  // call would only cost IPC. The hold is recorded BEFORE the IPC call, so
  // the syncs that overlap in practice (init's detached pass, a post-write
  // sync, the app-level cycle) do not hold the same reason twice, and
  // rolled back when the call fails, so the next sync retries it. Never
  // throws: the warning is IPC, and its failure must not break the sync
  // that reported the condition. Answers whether THIS call recorded the
  // reason — on the tile, or behind a higher-priority one until that one
  // lifts — so the caller writes the condition to the diagnostic log once,
  // never per sync.
  public async holdWarning(reason: HeldWarningReason): Promise<boolean> {
    if (this.#heldReasons.has(reason)) {
      return false
    }
    const shown = this.#heldWarning
    this.#heldReasons.add(reason)
    if (await this.#showHeldWarning(shown)) {
      return true
    }
    this.#heldReasons.delete(reason)
    return false
  }

  public override log(...args: unknown[]): void {
    super.log(this.id, '-', ...args)
  }

  // Clears a held reason on the first pass that found its condition over;
  // a no-op when it is not held, so the per-minute sync costs no IPC. The
  // same bookkeeping as the hold: released before the call, restored when
  // the call fails so the next pass retries the clear. Any other reason
  // still held keeps the bubble, under its own message when the wording
  // differs. Answers whether the reason was released, for the caller's one
  // closing log line.
  public async releaseWarning(reason: HeldWarningReason): Promise<boolean> {
    if (!this.#heldReasons.has(reason)) {
      return false
    }
    const shown = this.#heldWarning
    this.#heldReasons.delete(reason)
    if (await this.#showHeldWarning(shown)) {
      return true
    }
    this.#heldReasons.add(reason)
    return false
  }

  public override async removeCapability(capability: string): Promise<void> {
    if (this.hasCapability(capability)) {
      await super.removeCapability(capability)
    }
  }

  // The transient toast for ONE-SHOT errors (a failed write, a refused
  // setting). Homey keeps a warning bubble on the device tile until it is
  // cleared: setting the message and resetting it right away shows the
  // toast without permanently flagging the device. The immediate reset is
  // intentional — do not "fix" it. A LASTING condition takes
  // `holdWarning`/`releaseWarning` instead, and the reset lands on the
  // held message (the highest-priority held reason's) rather than on
  // `null`: a write on an unreadable unit fails the same way and raises
  // this toast, which must not wipe the explanation off the tile until
  // the unit recovers.
  public override async setWarning(error: unknown): Promise<void> {
    if (error !== null) {
      await super.setWarning(getErrorMessage(error))
    }
    await super.setWarning(this.#heldWarning)
  }

  // One skeleton for both dialects, which the facades' neutral
  // `isAvailable` contract makes possible — the contract is pinned in
  // melcloud-api's tests/contracts/is-available.test.ts.
  public async syncFromDevice(): Promise<void> {
    const device = await this.ensureDevice()
    if (device === null) {
      return
    }
    try {
      await this.syncAvailability(device.isAvailable)
      await this.#syncLastingConditions(device)
      await this.syncCapabilityValues(device)
    } catch (error) {
      if (!(error instanceof EntityNotFoundError)) {
        throw error
      }
      // A cached facade over an id the registry no longer holds keeps the
      // last known availability under a held warning; the next sync that
      // resolves the fresh model releases it transparently.
      await this.#holdUnreadableWarning(error)
    }
  }

  protected async applyCapabilitiesOptions(): Promise<void> {
    await sequential(
      Object.entries(this.getCapabilitiesOptions()),
      async ([capability, options]) => {
        if (typeof options === 'object' && options !== null) {
          await this.setCapabilityOptions(capability, options)
        }
      },
    )
  }

  // Manifest membership plus device-level support: subclasses veto
  // capabilities the hardware cannot serve (e.g. energy without a meter).
  protected isCapabilitySupported(capability: string): boolean {
    return this.driver.manifest.capabilities.includes(capability)
  }

  protected isEnergyCapability(setting: string): boolean {
    return Object.hasOwn(this.driver.tagMappings.energy, setting)
  }

  // What MELCloud's answer to an order says of the unit, on the account
  // whose answer says anything.
  protected reportOrder?(answer: unknown): void

  protected async scheduleEnergyReports(): Promise<void> {
    await this.#startReport('regular')
    await this.#startReport('total')
  }

  protected async sendUpdate(values: Record<string, unknown>): Promise<void> {
    const device = await this.ensureDevice()
    if (device === null) {
      return
    }
    this.log('Requested data:', values)
    const { capabilities, updateData } = this.#prepareUpdate(values)
    const forgotten = this.#forgetWrites(capabilities, values)
    if (
      capabilities.length > 0 &&
      (await this.#pushUpdate(device, updateData))
    ) {
      this.#watchReadBack(device, capabilities)
    } else {
      this.#restoreWrites(forgotten)
    }
    this.#scheduleSyncFromDevice()
  }

  // The one door a sync writes a capability through: what the cloud reads
  // back is judged against the recent write of the capability, if any,
  // before it lands on the tile.
  protected async setSyncedCapabilityValue(
    capability: string,
    value: unknown,
  ): Promise<void> {
    this.#checkReadBack(capability, value)
    await this.setCapabilityValue(capability, value)
  }

  // MELCloud accepting a write is not delivery: when the unit's cloud
  // link is down, writes are silently dropped and readings go stale —
  // an unreachable unit truly cannot be controlled, so surface it as
  // device availability. Only the facades' `isAvailable` contract may
  // feed this: the raw Classic `Offline` flag flaps on healthy units
  // (#1479/#1481).
  protected async syncAvailability(isAvailable: boolean): Promise<void> {
    await (isAvailable
      ? this.setAvailable()
      : this.setUnavailable(this.unreachableMessage))
  }

  // A mismatch past the grace is logged once, values as they are in the
  // twin apps' one line form (`node:util`'s `%s` renders any value), and
  // the watch ends. An equal read-back is NOT a confirmation: the model
  // was refreshed from the write, so equality is expected until the next
  // real listing — the watch simply expires.
  #checkReadBack(capability: string, value: unknown): void {
    const written = this.#recentWrites.get(capability)
    if (written === undefined) {
      return
    }
    const elapsedMinutes = written.at
      .until(Temporal.Now.instant())
      .total('minutes')
    if (elapsedMinutes <= READ_BACK_WINDOW_MINUTES) {
      if (elapsedMinutes < READ_BACK_GRACE_MINUTES || value === written.value) {
        return
      }
      this.log(
        format(
          '%s written as %s, read back as %s after %d min',
          capability,
          written.value,
          value,
          Math.floor(elapsedMinutes),
        ),
      )
    }
    // Judged, or expired unjudged: the watch ends either way.
    this.#recentWrites.delete(capability)
  }

  async #ensureDeviceFacade(): Promise<TFacade> {
    if (this.#deviceFacade === undefined) {
      this.#deviceFacade = this.getFacade()
      await this.#init()
    }
    return this.#deviceFacade
  }

  // The per-capability IPC bulk (options reapplication, value sync)
  // and the network energy fetches: detached from the ready path — an
  // Early 2018 Homey burns the SDK's 30 s budget on serialized IPC
  // alone (a v45.7.8 field report still hit `ready_timeout` after the
  // fetches left). `#setCapabilities` stays awaited: its post-pairing
  // delta is usually empty and the tag mappings must exist before the
  // capability listeners fire.
  async #finishInit(): Promise<void> {
    await this.applyCapabilitiesOptions()
    await this.syncFromDevice()
    await this.scheduleEnergyReports()
  }

  // A write replaces the watches of the capabilities it names, and a
  // switch-off the mode's as well: the power-gated `thermostat_mode` read
  // answers `off` for a unit switched off, so a mode written earlier has
  // no read-back left to judge. Both end BEFORE the push — the library
  // syncs every device from the refreshed model before the write
  // resolves, and a stale watch would judge that sync.
  #forgetWrites(
    capabilities: string[],
    values: Record<string, unknown>,
  ): Map<string, RecentWrite> {
    const forgotten = new Map<string, RecentWrite>()
    const ended =
      this.#outgoingValue('onoff', values.onoff) === false
        ? [...capabilities, 'thermostat_mode']
        : capabilities
    for (const capability of ended) {
      const written = this.#recentWrites.get(capability)
      if (written === undefined) {
        continue
      }
      forgotten.set(capability, written)
      this.#recentWrites.delete(capability)
    }
    return forgotten
  }

  // The registry no longer holds the id — on Home an entry the strict
  // `/context` parse refused, on either dialect a unit removed from the
  // account or a registry rebuilt on logout. Two entry points report it:
  // a cached facade throwing `EntityNotFoundError` on a read, and a
  // facade lookup failing (`NotFoundError`) on a populated registry when
  // no facade was ever cached. Neither error names the cause, and only
  // the first names the id (the device name prefixes the line either
  // way), so the warning text is dialect- and cause-neutral and points
  // at the diagnostic log, which this hold feeds ONCE: the SDK prunes in
  // silence, and a unit gone from the account would otherwise leave no
  // trace there. The wording follows the account (`emptyAccountReason`),
  // and a change of wording holds the new reason before releasing the old
  // one, so it costs one IPC call: the new reason outranks the old, or is
  // recorded behind it until the release uncovers it.
  // A fault the unit itself reports — relayed by MELCloud, never raised
  // by it: the unit stays reachable and keeps answering writes, so
  // nothing else on the tile would say so (a unit in `E6` echoed every
  // write with `200`, diagnostic report of 2026-11-06). Logged once with
  // MELCloud's wording, and re-rendered — logged again — when that
  // wording changes under a hold already recorded.
  async #holdUnitFault(fault: string | null): Promise<void> {
    const shown = this.#heldWarning
    const previous = this.#unitFault
    const isReworded = this.#heldReasons.has('unitError') && fault !== previous
    this.#unitFault = fault
    if (await this.holdWarning('unitError')) {
      this.error(
        'Unit fault reported by MELCloud, warning held:',
        describeFault(fault),
      )
    } else if (isReworded) {
      await this.#rewordUnitFault(shown, previous)
    }
  }

  async #holdUnreadableWarning(
    error: EntityNotFoundError | NotFoundError,
  ): Promise<void> {
    const reason = this.homey.app.isAccountEmpty(this.api)
      ? this.emptyAccountReason
      : 'unreadable'
    if (await this.holdWarning(reason)) {
      this.error('Unit unreadable, warning held:', error)
    }
    await this.releaseWarning(
      reason === 'unreadable' ? 'classicAccountEmpty' : 'unreadable',
    )
  }

  async #init(): Promise<void> {
    await this.#setCapabilities()
    fireAndForget(this.#finishInit(), this, 'Deferred device init failed:')
  }

  #isThermostatModeSupportingOff(): boolean {
    return this.thermostatMode !== null && 'off' in this.thermostatMode
  }

  // `always_on` devices never switch off from Homey: the outgoing value is
  // coerced before any converter runs.
  #outgoingValue(capability: string, value: unknown): unknown {
    return (capability === 'onoff' && this.isAlwaysOn) || value
  }

  // What a write names, decided in one loop: the set capabilities of
  // `values` — the ones a landed write is watched on — and the wire body,
  // `always_on` applied, then the converters, keyed by tag.
  #prepareUpdate(values: Record<string, unknown>): {
    capabilities: string[]
    updateData: Record<string, unknown>
  } {
    const capabilities: string[] = []
    const updateData: Record<string, unknown> = {}
    for (const [capability, value] of Object.entries(values)) {
      const tag = this.#tagMappings.set[capability]
      if (tag === undefined) {
        continue
      }
      const coerced = this.#outgoingValue(capability, value)
      updateData[tag] =
        this.capabilityToDevice[capability]?.(coerced) ?? coerced
      capabilities.push(capability)
    }
    return { capabilities, updateData }
  }

  // The library's observability seam logs a write that LANDS
  // (`dataType: 'API request'`, full body and `EffectiveFlags`), and its
  // error seam logs an `HttpError`. Neither covers the two failures
  // that matter here. A FOLDED write makes no request at all, so the
  // only trace would be an absence — worthless in a truncated
  // diagnostic report; the refusal stays non-fatal, the user asked for
  // a state the app already believes the unit holds. A failure OFF the
  // HTTP path — a timeout, an abort, a DNS failure — reaches no seam
  // either: only an `HttpError` is serialised, the transient-retry rung
  // is installed for GET alone, and `setWarning` is a toast that clears
  // its own message in the same call, so such a write is invisible
  // everywhere at once — the flow reports success, the tile keeps the
  // new value, and the unit never moved. Every failed write is logged
  // rather than only the two uncovered ones: sorting them would mean
  // re-deriving the seam's own predicate here, and a duplicated line
  // for an HTTP failure costs nothing beside a silent one. The line is
  // the SDK's `logFailure` form — one line naming the cause chain for a
  // failure the SDK has a class for, the error object with its stack for
  // a bug — and names no body: `sendUpdate` logged the request as
  // 'Requested data:' already. Answers whether the write reached the
  // cloud — only such a write has a read-back to watch.
  async #pushUpdate(
    device: TFacade,
    updateData: Record<string, unknown>,
  ): Promise<boolean> {
    let answer: unknown
    try {
      answer = await device.updateValues(updateData)
    } catch (error) {
      await this.#reportFailedUpdate(error, updateData)
      return false
    }
    this.reportOrder?.(answer)
    return true
  }

  #registerCapabilityListeners(): void {
    this.registerMultipleCapabilityListener(
      Object.keys(this.driver.tagMappings.set),
      async (values) => {
        if (
          'thermostat_mode' in values &&
          this.#isThermostatModeSupportingOff()
        ) {
          const isOn = values.thermostat_mode !== 'off'
          values.onoff = isOn
          if (!isOn) {
            delete values.thermostat_mode
          }
        }
        await this.sendUpdate(values)
      },
      DEBOUNCE_DELAY,
    )
  }

  // One closing line pairs with the hold's opening one, whichever
  // wording was held; nothing is written on the syncs in between.
  async #releaseUnreadableWarning(): Promise<void> {
    const released = [
      await this.releaseWarning('classicAccountEmpty'),
      await this.releaseWarning('unreadable'),
    ]
    if (released.includes(true)) {
      this.log('Unit readable again, warning released')
    }
  }

  // Nothing reached the wire (a folded or failed write), so the watches
  // it would have replaced still have a read-back to judge.
  // The unit's own fault is the one reason whose wording is not a fixed
  // key: MELCloud words it on Classic (`E6 : …`, in the account's
  // language) and gives the code alone on Home (`E6`), so the bubble
  // carries the wording when there is one and the dialect-neutral
  // sentence otherwise.
  #renderHeldWarning({
    message,
    reason,
  }: (typeof HELD_WARNINGS)[number]): string {
    if (reason !== 'unitError') {
      return this.homey.__(message)
    }
    return this.#unitFault === null
      ? this.homey.__('errors.unitErrorUnworded')
      : this.homey.__(message, { fault: this.#unitFault })
  }

  async #reportFailedUpdate(
    error: unknown,
    updateData: Record<string, unknown>,
  ): Promise<void> {
    // The SDK compares what it would SEND with what the unit holds: a
    // setpoint is rounded and bounded first, so the request logged
    // above can differ from the synced state and still change nothing.
    if (error instanceof NoChangesError) {
      this.log('Not sent, it would change nothing on the unit:', updateData)
      return
    }
    logFailure(this, 'Write failed:', error)
    await this.setWarning(error)
  }

  #restoreWrites(forgotten: Map<string, RecentWrite>): void {
    for (const [capability, written] of forgotten) {
      this.#recentWrites.set(capability, written)
    }
  }

  // Delay sync to let Homey's optimistic UI update and debounce settle.
  // The handle is kept so deletion cancels a pending sync, and failures are
  // logged instead of becoming unhandled rejections.
  // A rewording under a hold already recorded: the bubble follows the
  // wire, and a failed update puts the previous wording back on record,
  // so the next sync retries the rewording instead of believing the tile
  // current — the same rollback the hold and release verbs make.
  async #rewordUnitFault(
    shown: string | null,
    previous: string | null,
  ): Promise<void> {
    if (await this.#showHeldWarning(shown)) {
      this.error(
        'Unit fault reworded by MELCloud:',
        describeFault(this.#unitFault),
      )
      return
    }
    this.#unitFault = previous
  }

  #scheduleSyncFromDevice(): void {
    this.homey.clearTimeout(this.#syncTimeout)
    this.#syncTimeout = this.homey.setTimeout(() => {
      this.#syncTimeout = undefined
      fireAndForget(this.syncFromDevice(), this, 'Post-update sync failed:')
    }, DEBOUNCE_DELAY)
  }

  async #setCapabilities(): Promise<void> {
    const settings = this.getSettings()
    const currentCapabilities = new Set(this.getCapabilities())

    const requiredCapabilities = new Set(
      [
        ...Object.keys(settings).filter(
          (setting) => settings[setting] === true,
        ),
        ...withoutOptInCapabilities(this.getRequiredCapabilities()),
      ].filter((capability) => this.isCapabilitySupported(capability)),
    )

    await sequential(
      [...currentCapabilities.symmetricDifference(requiredCapabilities)],
      async (capability) => {
        await (requiredCapabilities.has(capability)
          ? this.addCapability(capability)
          : this.removeCapability(capability))
      },
    )

    this.#tagMappings.set = this.cleanMapping(this.driver.tagMappings.set)
    this.#tagMappings.get = this.cleanMapping(this.driver.tagMappings.get)
    this.#tagMappings.list = this.cleanMapping(this.driver.tagMappings.list)
  }

  // Brings the tile to the held message when the reason just recorded or
  // released changed it; a reason hidden behind a higher-priority one, or
  // sharing its wording, costs no IPC. The update is IPC: its own failure
  // is logged, never thrown, and the answer says whether the tile now
  // agrees with the record.
  async #showHeldWarning(shown: string | null): Promise<boolean> {
    const held = this.#heldWarning
    if (held === shown) {
      return true
    }
    try {
      await super.setWarning(held)
      return true
    } catch (error) {
      this.error('Failed to update the device warning:', error)
      return false
    }
  }

  // A report cancels its own chain when the device goes during its
  // start-up fetch, but one started after that would arm: a device
  // deleted in its first seconds would keep a report fetching, and
  // failing to write, until the app restarts.
  async #startReport(mode: EnergyReportMode): Promise<void> {
    if (this.energyReports === null || this.#isGone) {
      return
    }
    const report = this.energyReports.create(this.energyReports[mode])
    this.#reports[mode] = report
    await report.start()
  }

  // The unit was read again: the read says whether the unit itself
  // reports a fault, and the first success lifts the unreadable hold,
  // with no threshold on either side — a one-minute bubble is honest, and
  // an entry that flaps in and out of the registry is a wire fact the
  // SDK's own drift streak logs, not something to hide. The fault is
  // judged FIRST: under a still-held unreadable warning its hold or
  // rewording is recorded without IPC, so the release lands the tile on
  // the right message in one call — no blank flash, no stale wording,
  // when a pruned unit comes back faulted.
  async #syncLastingConditions(device: TFacade): Promise<void> {
    await this.#syncUnitFault(device)
    await this.#releaseUnreadableWarning()
  }

  async #syncOptionalCapabilities(
    newSettings: Record<string, unknown>,
    changedCapabilities: string[],
  ): Promise<void> {
    await sequential(changedCapabilities, async (capability) => {
      await (newSettings[capability] === true
        ? this.addCapability(capability)
        : this.removeCapability(capability))
    })
    this.#tagMappings.list = this.cleanMapping(this.driver.tagMappings.list)
  }

  // The unit's own fault, judged on every read that resolves the unit
  // (`#syncLastingConditions`): held while the unit reports one, with
  // MELCloud's wording when the dialect carries it, released on the
  // first read that finds it gone.
  async #syncUnitFault(device: TFacade): Promise<void> {
    if (device.isInError) {
      await this.#holdUnitFault(device.errorMessage)
      return
    }
    if (await this.releaseWarning('unitError')) {
      this.log('Unit fault cleared, warning released')
    }
    // Forgotten once nothing holds it: a failed release keeps the reason,
    // and its wording with it, for the next sync's retry.
    if (!this.#heldReasons.has('unitError')) {
      this.#unitFault = null
    }
  }

  async #updateDeviceOnSettings(
    changedKeys: string[],
    changedCapabilities: string[],
    newSettings: Record<string, unknown>,
  ): Promise<void> {
    if (changedCapabilities.length > 0) {
      await this.#syncOptionalCapabilities(newSettings, changedCapabilities)
      await this.setWarning(this.homey.__('warnings.dashboard'))
    }
    // A device without onoff (a driver may compute its capabilities and
    // omit it) cannot be switched from Homey at all: always_on is inert
    // there, and triggering the listener would error on the missing
    // capability.
    if (
      changedKeys.includes('always_on') &&
      newSettings.always_on === true &&
      this.hasCapability('onoff')
    ) {
      await this.triggerCapabilityListener('onoff', true)
      return
    }
    // The status-indicator setting is purely Homey-side, like always_on:
    // neither carries a value the unit could report back.
    if (
      changedKeys.some(
        (setting) =>
          setting !== 'always_on' &&
          setting !== STATUS_INDICATOR_SETTING &&
          !this.isEnergyCapability(setting),
      )
    ) {
      await this.syncFromDevice()
    }
  }

  // A settings change can still be waiting on Homey when the device
  // goes: its restart would arm, like a report started after it.
  async #updateEnergyReportsOnSettings(changedKeys: string[]): Promise<void> {
    if (this.#isGone) {
      return
    }
    await settleAll(
      modes.map(async (mode) => {
        if (
          changedKeys.some(
            (setting) => isTotalEnergyKey(setting) === (mode === 'total'),
          )
        ) {
          await this.#reports[mode]?.start()
        }
      }),
      this,
      'Energy report update failed:',
    )
  }

  // Remembers what a landed write asked for, per capability written, as
  // the model the library refreshed from the write reads it; a capability
  // the sync has no value for is not watched.
  #watchReadBack(device: TFacade, capabilities: string[]): void {
    const at = Temporal.Now.instant()
    for (const capability of capabilities) {
      const value = this.getSyncedCapabilityValue(device, capability)
      if (value !== undefined) {
        this.#recentWrites.set(capability, { at, value })
      }
    }
  }
}
