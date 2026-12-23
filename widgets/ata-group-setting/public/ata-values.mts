// `Classic.GroupState` is the CROSS-FAMILY group vocabulary, not a
// Classic-only branch: both families' ATA facades implement `getGroup`
// and `updateGroupState` against it, the Home ones projecting their own
// dialect at their boundary. So every value this widget reads or writes
// — `OperationMode` included, always Classic-numbered — carries one
// spelling whatever API backs the target, and the constants below apply
// to both (`ClassicTemperature` says what the units read so far
// advertise, not limits every model holds). Even the address is
// family-neutral: the option value IS the `/targets/:targetId/ata`
// targetId, resolved app-side.
import type * as Classic from '@olivierzal/melcloud-api/classic'
import {
  booleanOptions,
  createOption,
  createSelect,
  getButton,
  parseFormValue,
} from '@olivierzal/homey-kit/dom'
import { type DirtyGate, createDirtyGate } from '@olivierzal/homey-kit/webview'
import { homeyApiGet, homeyApiPut } from '@olivierzal/homey-kit/widget'
import {
  ClassicTemperature,
  classicCoolModes,
} from '@olivierzal/melcloud-api/constants'
import { type ListedZone, getZoneId } from '@olivierzal/melcloud-api/zones'

import type { Homey } from '../../../public/widget.mts'
import type { DriverCapabilitiesOptions } from '../../../types/driver-settings.mts'
import type { AtaGroupSettingWidgetSettings } from '../../../types/widgets.mts'
import {
  appendFormControl,
  applySelectValue,
  hideErrorLine,
  populateZoneOptions,
  showErrorLine,
} from '../../../public/dom.mts'

// The generated controls are styled by element selectors in
// `styles/layout.css` (Homey design tokens) — no utility classes needed,
// so the shared builders run without their class hooks. Every control is
// a SELECT: a boolean or enum lists its values, `SetTemperature` its
// grid (see #createAtaControl); a capability of any other type gets no
// control, never a free-text input.
const elementTypes = new Set(['boolean', 'enum'])

// ── Value processing ──

// Safe widening: lets the runtime `number` select value be probed without
// asserting it down to ClassicOperationMode.
const coolModeNumbers: ReadonlySet<number> = classicCoolModes

// `SetTemperature` is the only control built with bounds (see
// #createAtaControl), so the bounded-number strategy IS the temperature
// clamp — no id dispatch. Cooling modes raise the floor to the API's
// cooling minimum.
// The target temperature is a SELECT of the grid the driver manifest
// declares, not a free-text number: a phone keyboard let a decimal
// separator through and the widget sent the truncated integer
// ("23," → 23), which a picker cannot express at all — and MELCloud
// works in half degrees, so a whole-degree picker would forbid what the
// old input merely mangled.
//
// The step and the bounds are READ AT THE SOURCE: they ride on the
// capability options the app serves straight from the manifest
// (`target_temperature`: min 10, max 31, step 0.5). Only the
// cooling floor comes from melcloud-api (`ClassicTemperature.coolingMin`)
// — it is mode-dependent, which no manifest can express. A capability
// arriving without a grid falls back to the library's own envelope, so
// a manifest that loses its options degrades to whole degrees instead
// of rendering nothing.
const FALLBACK_TEMPERATURE_STEP = 1

// The floor follows the mode the user CHOSE: an untouched (or mixed)
// mode leaves the device's own mode in place, so the widest range is
// the only honest offer — as does a device with no mode control.
const getTemperatureMin = (declaredMin: number): number => {
  const mode = document.querySelector('#OperationMode')
  return mode instanceof HTMLSelectElement &&
    coolModeNumbers.has(Number(mode.value))
    ? ClassicTemperature.coolingMin
    : declaredMin
}

// Labels follow the page language (a comma in French); the option VALUE
// stays the wire form, so what is sent never depends on the locale.
const formatTemperature = (degrees: number): string => {
  // An empty `lang` is not a valid tag: hand `undefined` over so the
  // runtime default applies instead of throwing mid-render.
  const { lang } = document.documentElement
  const formatter = new Intl.NumberFormat(lang === '' ? undefined : lang, {
    maximumFractionDigits: 1,
    style: 'unit',
    unit: 'celsius',
  })
  return formatter.format(degrees)
}

// The declared grid for the active floor, plus `current` when the device
// sits off it: a value with no option would blank the picker and
// silently drop what the device holds.
const temperatureOptions = (
  { max, min, step }: { max: number; min: number; step: number },
  current: number | null,
): { id: string; label: string }[] => {
  const values = new Set<number>()
  // Stepped by index: adding a fractional step repeatedly drifts.
  for (let index = 0; min + index * step <= max; index++) {
    values.add(Number((min + index * step).toFixed(1)))
  }
  if (current !== null && current >= min && current <= max) {
    values.add(current)
  }
  // Warmest first: the picker reads like the thermometer it sets, and
  // the order is pinned by test so it is not "corrected" to ascending.
  return [...values]
    .toSorted((first, second) => second - first)
    .map((degrees) => ({
      id: String(degrees),
      label: formatTemperature(degrees),
    }))
}

// The one state route for every target: the `${model}_${id}` option
// value is the targetId verbatim (the settings routes' addressing), so
// no family branch remains in the path.
const getAtaStatePath = (value: string): string => `/targets/${value}/ata`

// The picker's value while no zone is selected: no target to read or to
// write.
const NO_ZONE = ''

// The line under the buttons that says why an Update failed: the widget
// SDK has no alert, and a rejection would otherwise reach the dev tools
// alone.
const UPDATE_ERROR_ID = 'update_error'

// ── AtaValueManager class ──

export class AtaValueManager {
  #ataCapabilities: [keyof Classic.GroupState, DriverCapabilitiesOptions][] = []

  readonly #ataValues: HTMLFieldSetElement

  #defaultAtaValues: Partial<Record<keyof Classic.GroupState, null>> = {}

  // Owns Update (greyed until the form diverges from its saved baseline)
  // and Refresh (greyed during a request alone).
  readonly #dirtyGate: DirtyGate

  readonly #homey: Homey

  readonly #zone: HTMLSelectElement

  readonly #zoneMapping: Partial<Record<string, Partial<Classic.GroupState>>> =
    {}

  public constructor(
    homey: Homey,
    ataValuesElement: HTMLFieldSetElement,
    zoneElement: HTMLSelectElement,
  ) {
    this.#homey = homey
    this.#ataValues = ataValuesElement
    this.#zone = zoneElement
    // Update starts greyed even when no zone resolves and the first
    // fetch never runs. Arming goes through `isActionable`: an emptied
    // field means "no instruction" and a value equal to the zone's known
    // state is filtered out, so Update arms only when the request would
    // actually carry something.
    this.#dirtyGate = createDirtyGate({
      applyElement: getButton('apply_values_melcloud'),
      fieldsetElements: [ataValuesElement],
      refreshElements: [getButton('refresh_values_melcloud')],
      isActionable: (): boolean =>
        this.#zone.value !== NO_ZONE &&
        Object.keys(this.#buildAtaValuesBody()).length > 0,
    })
  }

  // A stored default the lists no longer hold opens on NO zone, behind a
  // placeholder: left on the first option, the widget would hand every
  // write meant for one unit to the first building, unasked — a unit
  // registered again, or moved to the other account, is all it takes.
  public applyDefaultZone(
    defaultZone: AtaGroupSettingWidgetSettings['default_zone'],
  ): void {
    if (defaultZone === null) {
      return
    }

    const { id, model } = defaultZone
    if (!applySelectValue(this.#zone, getZoneId(id, model))) {
      this.#offerNoZone()
    }
  }

  public createAtaFormControls(): void {
    const formControls: HTMLSelectElement[] = []
    for (const [id, { title, type, values }] of this.#ataCapabilities) {
      const formControl = this.#createAtaControl({ id, type, values })
      if (formControl !== null) {
        formControls.push(formControl)
      }
      appendFormControl(this.#ataValues, { formControl, title })
    }
    this.#wireTemperatureRange()
    // Every control feeds the dirty check so Update tracks edits live; the
    // freshly built (still empty) controls are the pristine baseline.
    this.#dirtyGate.wire(formControls)
    this.#dirtyGate.markSaved()
  }

  public displayValues(): void {
    this.#syncAtaValues()
    this.#dirtyGate.markSaved()
  }

  // Asked with every list until the app has answered it: one that was
  // starting as the widget loaded had nothing to say of either.
  public async fetchCapabilities(): Promise<void> {
    if (this.#ataCapabilities.length > 0) {
      return
    }
    this.#ataCapabilities = await homeyApiGet<
      [keyof Classic.GroupState, DriverCapabilitiesOptions][]
    >(this.#homey, '/classic/capabilities/ata')
    this.#defaultAtaValues = Object.fromEntries(
      this.#ataCapabilities.map(([ataKey]) => [ataKey, null]),
    )
  }

  // The FULL sync: initial load, zone switch and Refresh all mean "show
  // me the zone as it stands", so every control takes the server state,
  // edits included — an edit is a zone-scoped statement, not a portable
  // one. The form therefore leaves the previous zone BEFORE the read,
  // not when it lands: until then it shows what is known of the target
  // (nothing, for one never read) and Update is greyed, so a tap in
  // between carries no value made for another zone. The real-time path
  // is `fetchValuesKeepingEdits`.
  public async fetchValues(): Promise<Classic.GroupState | null> {
    this.displayValues()
    const values = await this.#readZone(this.#zone.value)
    if (values !== null) {
      this.#syncAtaValues()
      // `runBusy`'s generation guard keeps this from releasing a save
      // that a live PUT still owns.
      this.#dirtyGate.markSaved()
    }
    return values
  }

  // The real-time sync (`deviceupdate`): a control still showing what
  // the zone held follows the stream; one the user moved keeps the
  // edit. No baseline moves — the gate runs in predicate mode, so
  // `recompute` re-judges the kept edits against the zone's NEW state:
  // Update greys exactly when every edit was caught up (a no-op button
  // must not arm) and re-arms the moment one diverges again.
  public async fetchValuesKeepingEdits(): Promise<Classic.GroupState | null> {
    const target = this.#zone.value
    const previous = { ...this.#zoneMapping[target] }
    const values = await this.#readZone(target)
    if (values !== null) {
      this.#syncPristineAtaValues(previous)
      this.#dirtyGate.recompute()
    }
    return values
  }

  // Dropped once a write lands or its zone is left, never by a
  // background refetch; the widget shrinks back only when the line was
  // showing.
  public async hideUpdateError(): Promise<void> {
    if (hideErrorLine(UPDATE_ERROR_ID)) {
      await this.#homey.setHeight(document.body.scrollHeight)
    }
  }

  // Replaces what the picker offers, the "no zone" placeholder included:
  // a list that lands after the load fills it a second time.
  public populateZoneOptions(zones: ListedZone[]): void {
    this.#zone.replaceChildren()
    populateZoneOptions(this.#zone, zones)
  }

  public async setValues(): Promise<void> {
    // The gate's `isActionable` arms Update only on a non-empty body —
    // never re-derive that invariant here.
    await this.#dirtyGate.runBusy(async () => {
      // The picker stays live across the request, so the zone can move
      // under it: the target is pinned once, addresses the route and
      // takes the accepted body, and the form is rebaselined only while
      // it still shows that target.
      const target = this.#zone.value
      const body = this.#buildAtaValuesBody()
      try {
        await homeyApiPut(
          this.#homey,
          getAtaStatePath(target),
          body satisfies Classic.GroupState,
        )
      } catch (error) {
        // The edit stays armed for a retry, and the error shows only
        // under the zone it was sent to.
        if (this.#zone.value === target) {
          await this.#showUpdateError(error)
        }
        return
      }
      await this.#absorbWrite(target, body)
    })
  }

  // The target's known state absorbs the accepted write immediately: the
  // debounced `deviceupdate` refetch confirms or corrects it later, but
  // until then the body filter (and so `isActionable`) must judge
  // against what was asked, not the pre-write state.
  async #absorbWrite(
    target: string,
    body: Partial<Classic.GroupState>,
  ): Promise<void> {
    this.#updateZoneMapping(target, body)
    if (this.#zone.value === target) {
      this.#dirtyGate.markSaved()
    }
    await this.hideUpdateError()
  }

  #buildAtaValuesBody(): Classic.GroupState {
    return Object.fromEntries(
      [...this.#ataValues.querySelectorAll('select')]
        .filter(
          ({ id, value }) =>
            this.#isGroupAtaState(id) &&
            ![
              '',
              this.#zoneMapping[this.#zone.value]?.[id]?.toString(),
            ].includes(value),
        )
        .map((element) => [element.id, parseFormValue(element)]),
    )
  }

  #createAtaControl({
    id,
    type,
    values,
  }: {
    id: string
    type: string
    values?: readonly { id: string; label: string }[] | undefined
  }): HTMLSelectElement | null {
    if (elementTypes.has(type)) {
      return createSelect(
        id,
        values ?? booleanOptions((key) => this.#homey.__(key)),
      )
    }
    return id === 'SetTemperature'
      ? createSelect(id, temperatureOptions(this.#temperatureGrid(), null))
      : null
  }

  #isGroupAtaState(value: string): value is keyof Classic.GroupState {
    return Object.hasOwn(this.#defaultAtaValues, value)
  }

  // The placeholder that stands for "no zone": shown, never selectable
  // again once a zone is picked.
  #offerNoZone(): void {
    const placeholder = document.createElement('option')
    placeholder.value = NO_ZONE
    placeholder.textContent = this.#homey.__('widgets.selectZone')
    placeholder.disabled = true
    this.#zone.prepend(placeholder)
    this.#zone.value = NO_ZONE
  }

  // Reads one target's state and files it under that target. Without a
  // target there is nothing to read, and an answer the picker moved
  // away from is filed and nothing more: `null` either way, the zone
  // now shown having a read of its own.
  async #readZone(target: string): Promise<Classic.GroupState | null> {
    if (target === NO_ZONE) {
      return null
    }
    const values = await homeyApiGet<Classic.GroupState>(
      this.#homey,
      getAtaStatePath(target),
    )
    this.#updateZoneMapping(target, { ...this.#defaultAtaValues, ...values })
    return this.#zone.value === target ? values : null
  }

  // Rebuilds the temperature picker for the active floor, keeping the
  // wanted value when the new range still offers it (an out-of-range one
  // falls back to blank, i.e. "no instruction").
  #refreshTemperatureOptions(wanted: string): void {
    const select = document.querySelector('#SetTemperature')
    if (!(select instanceof HTMLSelectElement)) {
      return
    }
    const current = this.#zoneMapping[this.#zone.value]?.SetTemperature
    const options = temperatureOptions(
      this.#temperatureGrid(),
      typeof current === 'number' ? current : null,
    )
    select.replaceChildren()
    createOption(select, { id: '', label: '' })
    for (const option of options) {
      createOption(select, option)
    }
    select.value = wanted
  }

  // The widget grows to show the line: `ready` heights are one-shot.
  async #showUpdateError(error: unknown): Promise<void> {
    showErrorLine(UPDATE_ERROR_ID, error)
    await this.#homey.setHeight(document.body.scrollHeight)
  }

  #syncAtaValues(): void {
    for (const [ataKey] of this.#ataCapabilities) {
      this.#updateAtaValue(ataKey)
    }
  }

  // `SetTemperature` runs LAST so its grid rebuild reads the mode this
  // same sync settled (a programmatic mode write fires no `change`
  // event for the rebuild wiring to catch). A kept edit the new floor
  // no longer offers blanks to "no instruction": the form never
  // displays a value no request could carry.
  #syncPristineAtaValues(previous: Partial<Classic.GroupState>): void {
    const ataKeys = this.#ataCapabilities
      .map(([ataKey]) => ataKey)
      .toSorted(
        (first, second) =>
          Number(first === 'SetTemperature') -
          Number(second === 'SetTemperature'),
      )
    for (const ataKey of ataKeys) {
      const control = this.#ataValues.querySelector(`#${CSS.escape(ataKey)}`)
      if (!(control instanceof HTMLSelectElement)) {
        continue
      }
      if (control.value === (previous[ataKey]?.toString() ?? '')) {
        this.#updateAtaValue(ataKey)
      } else if (ataKey === 'SetTemperature') {
        this.#refreshTemperatureOptions(control.value)
      }
    }
  }

  // The grid the app served for `SetTemperature`, with the mode-dependent
  // floor applied. A capability without declared bounds degrades to the
  // library's own envelope in whole degrees rather than rendering an
  // empty picker.
  #temperatureGrid(): { max: number; min: number; step: number } {
    const declared = this.#ataCapabilities.find(
      ([key]) => key === 'SetTemperature',
    )?.[1]
    const min = declared?.min ?? ClassicTemperature.min
    return {
      max: declared?.max ?? ClassicTemperature.max,
      min: getTemperatureMin(min),
      step: declared?.step ?? FALLBACK_TEMPERATURE_STEP,
    }
  }

  #updateAtaValue(id: keyof Classic.GroupState): void {
    const ataValue = this.#ataValues.querySelector(`#${CSS.escape(id)}`)
    if (!(ataValue instanceof HTMLSelectElement)) {
      return
    }
    const value = this.#zoneMapping[this.#zone.value]?.[id]?.toString() ?? ''
    // The picker must offer the device's own value before taking it —
    // a half degree set elsewhere would otherwise blank the control.
    if (id === 'SetTemperature') {
      this.#refreshTemperatureOptions(value)
      return
    }
    ataValue.value = value
  }

  // The target is passed in, never re-read: every caller files an answer
  // after an await, and the picker stays live throughout, so reading it
  // here would file the answer under whichever zone the user has since
  // selected.
  #updateZoneMapping(target: string, data: Partial<Classic.GroupState>): void {
    this.#zoneMapping[target] = { ...this.#zoneMapping[target], ...data }
  }

  // The offered temperatures depend on the chosen mode, so the picker is
  // rebuilt whenever that choice moves.
  #wireTemperatureRange(): void {
    const mode = document.querySelector('#OperationMode')
    if (mode instanceof HTMLSelectElement) {
      mode.addEventListener('change', () => {
        const temperature = document.querySelector('#SetTemperature')
        this.#refreshTemperatureOptions(
          temperature instanceof HTMLSelectElement ? temperature.value : '',
        )
      })
    }
  }
}
