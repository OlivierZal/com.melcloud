import type { DriverSetting } from '@olivierzal/homey-kit/manifest'
import type {
  HolidayModeState,
  HomeBuildingZone,
  HomeDeviceZone,
  LoginCredentials,
} from '@olivierzal/melcloud-api'
import type * as Classic from '@olivierzal/melcloud-api/classic'
import type Homey from 'homey/lib/HomeySettings'
import { getErrorMessage } from '@olivierzal/homey-kit'
import {
  type HTMLValueElement,
  booleanOptions,
  createInput,
  createLabel as createPlainLabel,
  createSelect,
  getButton,
  getDetails,
  getDiv,
  getFieldset,
  getInput,
  getSelect,
  getSpan,
  parseFormValue,
} from '@olivierzal/homey-kit/dom'
import {
  homeyApiDelete,
  homeyApiGet,
  homeyApiPost,
  homeyApiPut,
  homeyCallback,
  homeyConfirm,
  watchSettingsFreshness,
} from '@olivierzal/homey-kit/settings'
import {
  type DirtyGate,
  createDirtyGate,
  fireAndForget,
  runWebview,
  trySetDocumentLanguage,
} from '@olivierzal/homey-kit/webview'
import {
  type ProtectionState,
  type ProtectionUpdate,
  clampFrostProtection,
  clampOverheatProtection,
} from '@olivierzal/melcloud-api/protection'
import {
  type SameNamePair,
  type TopLevelZone,
  getZoneId,
  isMergedBuildingValue,
  mergeSameNameBuildings,
  pairSameNameBuildings,
  sortByBuilding,
  tagSameNameBuildings,
  toMergedValue,
} from '@olivierzal/melcloud-api/zones'
import { Temporal } from 'temporal-polyfill'

import type {
  Api,
  AuthenticationResult,
  HolidayModeSettings,
} from '../types/api.mts'
import type { HomeySettings } from '../types/app-settings.mts'
import type {
  DeviceSetting,
  DeviceSettings,
  Settings,
} from '../types/device-settings.mts'
import type { LoginDriverSetting } from '../types/driver-settings.mts'
import type {
  ErrorLogQueryParams,
  FormattedErrorDetails,
  FormattedErrorLog,
} from '../types/error-log.mts'
import {
  applySelectValue,
  populateZoneOptions as populateZoneSelect,
  translateAriaLabels,
} from '../public/dom.mts'
import { toFollowedValues } from '../public/zones.mts'

// ── Helpers ──

interface CheckboxGroup {
  readonly label: string
  readonly settings: DriverSetting[]
}

const openGroup = (groups: CheckboxGroup[], label: string): DriverSetting[] => {
  const settings: DriverSetting[] = []
  groups.push({ label, settings })
  return settings
}

// Checkbox settings grouped by consecutive group label (a repeated
// label later in the list deliberately opens a new group, matching the
// manifest order).
const groupCheckboxSettings = (
  driverSetting: readonly DriverSetting[],
): CheckboxGroup[] => {
  const checkboxes = driverSetting.filter(({ type }) => type === 'checkbox')
  const groups: CheckboxGroup[] = []
  let current: DriverSetting[] = []
  let currentLabel: string | null = null
  for (const setting of checkboxes) {
    if ((setting.groupLabel ?? '') !== currentLabel) {
      currentLabel = setting.groupLabel ?? ''
      current = openGroup(groups, currentLabel)
    }
    current.push(setting)
  }
  return groups
}

// Password-manager and keyboard hints: the username is an email
// address, so iOS auto-capitalization and autocorrect only get in the
// way.
const applyCredentialHints = (
  input: HTMLInputElement,
  credentialKey: keyof LoginCredentials,
): void => {
  if (credentialKey === 'password') {
    input.autocomplete = 'current-password'
    return
  }
  input.autocomplete = 'username'
  input.autocapitalize = 'none'
  input.spellcheck = false
}

// ── DOM helpers ──

// The error history's window length as the library counts it: a window
// spans `period + 1` days, so the default range and each "previous
// month" step cover 30 days.
const ERROR_LOG_PERIOD_DAYS = 29

// The "since" field opens on the default range, so it never reads
// empty, and offers no day past today.
const initSinceInput = (input: HTMLInputElement): void => {
  const today = Temporal.Now.plainDateISO()
  input.max = today.toString()
  input.value = today.subtract({ days: ERROR_LOG_PERIOD_DAYS }).toString()
}

const commonElementTypes = new Set(['checkbox', 'dropdown'])

// Driver ids are a store compat contract: Home drivers are namespaced
// `home-*`, Classic ids are bare — the rule the app applies, spelled
// once here rather than as a list to keep in step with the drivers. An
// account counts as "has devices" when any driver of its API paired
// one (an ATW-only account is as real as an ATA-only one).
const toApi = (driverId: string): Api =>
  driverId.startsWith('home-') ? 'home' : 'classic'

// The two APIs, in the order the picker offers them — Home first, the
// platform a fresh install is most likely to need, Classic being the one
// MELCloud is retiring (46.11.0; Classic led until then, which is what
// sent #1699's Home account to the Classic server). Also the priority
// order when auto-selecting the account to open on.
const API_VALUES: readonly Api[] = ['home', 'classic']

// What deciding "which account needs attention" takes: who is signed
// out, who is signed in to an account that lists no unit at all (the
// app's own answer), and where the devices are — the last known only to
// the page, the first only meaningful together with the credential
// state the authentication manager owns.
interface AttentionInputs {
  readonly emptyApis: readonly Api[]
  readonly unauthenticatedApis: readonly Api[]
  readonly hasDevices: (api: Api) => boolean
}

// An account with nothing the device-scoped surfaces can show, never an
// auth failure: the message names the account, so a user of one
// platform never reads about the other's devices.
class NoDeviceError extends Error {
  public override name = 'NoDeviceError'

  public constructor(homey: Homey, api: Api, options?: ErrorOptions) {
    super(homey.__(`settings.devices.none.${api}`), options)
  }
}

// The zone/device settings fieldset (frost protection + holiday mode) is
// shown whenever either account is signed in: Classic contributes its zone
// tree, Home its individual devices.
const toggleZoneDeviceSettings = (isVisible: boolean): void => {
  for (const fieldset of document.querySelectorAll<HTMLFieldSetElement>(
    '.zone-device-settings',
  )) {
    fieldset.hidden = !isVisible
  }
}

const addTextToCheckbox = (
  label: HTMLLabelElement,
  checkbox: HTMLInputElement,
  text: string,
): void => {
  const checkmarkSpan = document.createElement('span')
  checkmarkSpan.classList.add('homey-form-checkbox-checkmark')
  const textSpan = document.createElement('span')
  textSpan.classList.add('homey-form-checkbox-text')
  textSpan.textContent = text
  label.append(checkbox, checkmarkSpan, textSpan)
}

const createLabel = (
  formControl: HTMLValueElement,
  text: string,
): HTMLLabelElement => {
  if (formControl.type !== 'checkbox') {
    return createPlainLabel(formControl, text, 'homey-form-label')
  }
  const label = document.createElement('label')
  label.classList.add('homey-form-checkbox')
  label.htmlFor = formControl.id
  addTextToCheckbox(label, formControl, text)
  return label
}

const createDiv = (label: HTMLLabelElement): HTMLDivElement => {
  const div = document.createElement('div')
  div.classList.add('homey-form-group')
  div.append(label)
  return div
}

const appendFormControl = (
  parent: HTMLElement,
  { formControl, title }: { formControl: HTMLValueElement; title: string },
  shouldWrapWithDiv = true,
): void => {
  const label = createLabel(formControl, title)
  parent.append(shouldWrapWithDiv ? createDiv(label) : label)
}

const createLegend = (fieldSet: HTMLFieldSetElement, text: string): void => {
  const legend = document.createElement('legend')
  legend.classList.add('homey-form-checkbox-set-title')
  legend.textContent = text
  fieldSet.append(legend)
}

// The generated buttons carry snake_case ids (html lint) while driver ids
// may carry a hyphen (the Home drivers): the two are kept in lockstep here,
// so generation and lookup never drift.
const toSectionId = (driverId: string): string => driverId.replaceAll('-', '_')

// The temperature auto-adjust link (the companion extension app) covers
// both air-to-air drivers — the extension targets the Classic and the Home
// ATA driver ids alike — so its section shows when either has devices.
const ATA_DRIVER_IDS = ['melcloud', 'home-melcloud']

const createSettingsButton = (
  homey: Homey,
  action: 'apply' | 'refresh',
  sectionId: string,
): HTMLButtonElement => {
  const button = document.createElement('button')
  button.type = 'button'
  button.id = `${action}_settings_${sectionId}`
  button.classList.add(
    action === 'apply'
      ? 'homey-button-danger-shadow'
      : 'homey-button-secondary-shadow',
  )
  button.textContent = homey.__(
    action === 'apply' ? 'settings.update' : 'settings.refresh',
  )
  return button
}

const createSectionShell = (
  legendText: string,
): { controls: HTMLDivElement; section: HTMLFieldSetElement } => {
  const section = document.createElement('fieldset')
  section.classList.add('homey-form-fieldset')
  const legend = document.createElement('legend')
  legend.classList.add('homey-form-legend')
  legend.textContent = legendText
  const controls = document.createElement('div')
  controls.classList.add('homey-form-group')
  section.append(legend, controls)
  return { controls, section }
}

const createSettingsButtonRow = (
  homey: Homey,
  sectionId: string,
): HTMLDivElement => {
  const buttons = document.createElement('div')
  buttons.classList.add('homey-form-group', 'container')
  buttons.append(
    createSettingsButton(homey, 'refresh', sectionId),
    createSettingsButton(homey, 'apply', sectionId),
  )
  return buttons
}

const createCheckbox = (id: string, driverId: string): HTMLInputElement => {
  const checkbox = document.createElement('input')
  checkbox.classList.add('homey-form-checkbox-input')
  checkbox.type = 'checkbox'
  checkbox.id = `${id}_${driverId}`
  checkbox.dataset.settingId = id
  checkbox.dataset.driverId = driverId
  return checkbox
}

const parseNumericInput = (
  homey: Homey,
  { id, max, min, value }: HTMLInputElement,
): number => {
  const numberValue = Number(value)
  if (
    !Number.isFinite(numberValue) ||
    numberValue < Number(min) ||
    numberValue > Number(max)
  ) {
    const label = document.querySelector<HTMLLabelElement>(
      `label[for="${CSS.escape(id)}"]`,
    )
    throw new Error(
      homey.__('settings.intError', {
        max,
        min,
        name: homey.__(label?.textContent ?? ''),
      }),
    )
  }
  return numberValue
}

// The library's clamp is the one protection-bounds authority: the pair
// every write goes through, and — via its fixed points at the extremes
// (the lowest and highest pairs it would keep) — the source of the
// input `min`/`max` attributes, so the form bounds can never drift
// from what the write enforces.
type ProtectionClamp = (
  min: number,
  max: number,
) => { max: number; min: number }

const initProtectionMin = (
  id: string,
  clamp: ProtectionClamp,
): HTMLInputElement => {
  const element = getInput(id)
  element.min = String(
    clamp(Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY).min,
  )
  element.max = String(
    clamp(Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY).min,
  )
  return element
}

const initProtectionMax = (
  id: string,
  clamp: ProtectionClamp,
): HTMLInputElement => {
  const element = getInput(id)
  element.min = String(
    clamp(Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY).max,
  )
  element.max = String(
    clamp(Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY).max,
  )
  return element
}

// One zone-panel DirtyGate: Apply/Refresh and the panel's fieldset are
// looked up from the panel's id prefix, pristine = the serialized values
// of its controls.
const createValuesGate = (
  prefix: string,
  elements: readonly HTMLValueElement[],
): DirtyGate =>
  createDirtyGate({
    applyElement: getButton(`apply_${prefix}`),
    fieldsetElements: [getFieldset(`${prefix}_panel`)],
    refreshElements: [getButton(`refresh_${prefix}`)],
    serialize: (): string =>
      JSON.stringify(elements.map((element) => element.value)),
  })

// Option values driving the Home-only overheat panel, read off the
// membership flags each served building node carries: `capable` lists
// every Home ATA device, each building owning one and the house such a
// building makes with a Classic one of its name; `atwBuildings` lists
// the buildings owning at least one ATW, so a capable building can show
// the "(air-to-air)" scope qualifier when its bulk write skips ATW.
const collectOverheatZoneValues = (
  zones: readonly TopLevelZone[],
): { atwBuildings: string[]; capable: string[] } => ({
  atwBuildings: zones
    .filter((zone) => zone.model === 'homeBuildings' && zone.hasAtw)
    .map((zone) => getZoneId(zone.id, zone.model)),
  capable: [
    ...zones
      .filter(
        (zone) =>
          (zone.model === 'homeBuildings' && zone.hasAta) ||
          (zone.model === 'homeDevices' && zone.deviceType === 'ata'),
      )
      .map((zone) => getZoneId(zone.id, zone.model)),
    ...pairSameNameBuildings(zones)
      .filter(({ home }) => home.hasAta)
      .map((pair) => toMergedValue(pair)),
  ],
})

// Serialize a device-settings section's controls as a pure form snapshot for
// its DirtyGate — the same value-only shape the frost/holiday gates use. A
// checkbox contributes its checked state plus its indeterminate ("mixed
// across devices") flag; every other control contributes its value.
const serializeSettingElements = (elements: HTMLValueElement[]): string =>
  JSON.stringify(
    elements.map((element) =>
      element instanceof HTMLInputElement && element.type === 'checkbox'
        ? [element.checked, element.indeterminate]
        : element.value,
    ),
  )

// One error-history window as the query spells it: ISO dates, `to`
// empty for the newest range, which runs to today.
type ErrorLogRange = Pick<ErrorLogQueryParams, 'from' | 'to'>

// Panel values, where a field may be `null` to mean "mixed" across a Home
// building's devices — rendered indeterminate (blank).
// A field reads `null` when a Home building's devices disagree on it
// ("mixed"), which the panels render as blank.
type Mixable<T> = { readonly [K in keyof T]: T[K] | null }

// The three panels share one cache entry per target, so each keeps its own
// slot: frost and overheat carry the same neutral protection shape and
// would otherwise overwrite each other.
interface MixableZoneSettings {
  readonly frost_protection?: Mixable<ProtectionState> | null
  readonly holiday_mode?: Mixable<HolidayModeState> | null
  readonly overheat_protection?: Mixable<ProtectionState> | null
}

// One protection panel — frost, holiday or overheat: its button-pair
// id, its endpoint suffix, and the display refresh bound to it.
interface ZoneSettingDescriptor {
  readonly id: 'frost_protection' | 'holiday_mode' | 'overheat_protection'
  readonly path: 'frost-protection' | 'holiday-mode' | 'overheat-protection'
  readonly display: () => void
}

// ── AuthManager ──
class AuthManager {
  readonly #apiSelect: HTMLSelectElement

  readonly #authenticateButton: HTMLButtonElement

  readonly #authenticationSection: HTMLDetailsElement

  #credentialsByApi: Record<Api, Partial<LoginCredentials>> = {
    classic: {},
    home: {},
  }

  readonly #emptyAccountHint: HTMLDivElement

  #emptyApis: readonly Api[] = []

  readonly #gate: DirtyGate

  readonly #homey: Homey

  readonly #loadPostLoginCallback: (
    api: Api,
    result: AuthenticationResult,
  ) => Promise<void>

  readonly #loginSection: HTMLDivElement

  readonly #onLogOutCallback: (api: Api) => void

  #passwordInput: HTMLInputElement | null = null

  readonly #resetButton: HTMLButtonElement

  #usernameInput: HTMLInputElement | null = null

  get #currentApi(): Api {
    return this.#apiSelect.value === 'home' ? 'home' : 'classic'
  }

  // Trimmed: mobile keyboards append a space after autocompleted
  // email addresses, invisible in the field and rejected by MELCloud.
  get #loginInput(): LoginCredentials {
    return {
      password: this.#passwordInput?.value ?? '',
      username: (this.#usernameInput?.value ?? '').trim(),
    }
  }

  public constructor(
    homey: Homey,
    loadPostLoginCallback: (
      api: Api,
      result: AuthenticationResult,
    ) => Promise<void>,
    onLogOutCallback: (api: Api) => void,
  ) {
    this.#homey = homey
    this.#loadPostLoginCallback = loadPostLoginCallback
    this.#onLogOutCallback = onLogOutCallback
    this.#apiSelect = getSelect('api')
    this.#authenticateButton = getButton('authenticate')
    this.#authenticationSection = getDetails('authentication')
    this.#emptyAccountHint = getDiv('empty_account')
    this.#loginSection = getDiv('login')
    this.#resetButton = getButton('reset_credentials')
    this.#gate = createDirtyGate({
      applyElement: this.#authenticateButton,
      fieldsetElements: [getFieldset('login_panel')],
      refreshElements: [this.#resetButton],
      // Arms only when both fields carry something: an empty field
      // could only produce the "missing credentials" alert, never a
      // request.
      isActionable: (): boolean => {
        const { password, username } = this.#loginInput
        return username !== '' && password !== ''
      },
    })
  }

  public addEventListeners(): void {
    this.#apiSelect.addEventListener('change', () => {
      this.#syncInputsFromCredentials()
      this.#syncEmptyAccountHint()
    })
    this.#authenticateButton.addEventListener('click', () => {
      fireAndForget(this.login())
    })
    this.#resetButton.addEventListener('click', () => {
      fireAndForget(this.resetCredentials())
    })
    // Wired last so the dirty recompute runs after the API cascade has
    // resynced the fields the snapshot reads.
    this.#gate.wire(
      [this.#apiSelect, this.#usernameInput, this.#passwordInput].filter(
        (element) => element !== null,
      ),
    )
  }

  // Folded when the credentials are settled, expanded while attention
  // is needed.
  public collapseAuthenticationSection(isCollapsed: boolean): void {
    this.#authenticationSection.open = !isCollapsed
  }

  public createCredentialFields(
    driverSettings: Partial<Record<string, DriverSetting[]>>,
    credentials: Record<Api, Partial<LoginCredentials>>,
    attention: AttentionInputs,
  ): void {
    this.#credentialsByApi = credentials
    this.#usernameInput = this.#createCredentialInput(
      'username',
      driverSettings,
    )
    this.#passwordInput = this.#createCredentialInput(
      'password',
      driverSettings,
    )
    this.#selectApiToOpenOn(attention)
    this.#syncInputsFromCredentials()
    this.#gate.markSaved()
  }

  // The accounts the user actually relies on and that cannot serve them
  // right now: signed out, holding half a credential pair, or signed in
  // to an account that lists no unit at all, while they have paired
  // devices. Residual credentials on an account with no device are
  // nothing to fix — the same rule the app applies before nagging the
  // timeline about a lost session — so such an account never steals the
  // form from the one in use. Ranked in that order, each account once: a
  // signed-out account stopped serving devices, one that lost half its
  // pair still does, and an emptied one is explained by the hint under
  // the picker.
  public getApisNeedingAttention({
    emptyApis,
    hasDevices,
    unauthenticatedApis,
  }: AttentionInputs): Api[] {
    const apisInUse = API_VALUES.filter((api) => hasDevices(api))
    const incompleteApis = new Set(this.getIncompleteApis())
    return [
      ...new Set([
        ...apisInUse.filter((api) => unauthenticatedApis.includes(api)),
        ...apisInUse.filter((api) => incompleteApis.has(api)),
        ...apisInUse.filter((api) => emptyApis.includes(api)),
      ]),
    ]
  }

  // APIs whose stored credentials are missing a username or password —
  // the accounts the app cannot sign back in to.
  public getIncompleteApis(): Api[] {
    return API_VALUES.filter((api) => !this.#hasCompleteCredentials(api))
  }

  /**
   * @alerts Displays authentication errors to the user.
   */
  public async login(): Promise<void> {
    const api = this.#currentApi
    const { password, username } = this.#loginInput
    // Belt for the arming predicate: keyboard activation of a stale
    // reference could still submit an emptied form.
    if (username === '' || password === '') {
      fireAndForget(
        this.#homey.alert(this.#homey.__('settings.authenticate.failure')),
      )
      return
    }
    await this.#gate.runBusy(async () => {
      try {
        const result = await homeyApiPost<AuthenticationResult>(
          this.#homey,
          `/sessions/${api}`,
          { password, username } satisfies LoginCredentials,
        )
        this.#credentialsByApi[api] = { password, username }
        await this.#loadPostLoginCallback(api, result)
      } catch (error) {
        // The app-side handler already classified the failure into a
        // user-facing reason (rejected / throttled / transport).
        await this.#homey.alert(getErrorMessage(error))
      }
    })
  }

  // A folded form is nobody's: before it reopens, it turns to the
  // account that needs attention, as at boot. An open one keeps its
  // account and what may be being typed in it. The turn is made in
  // code, which fires no event: the sign-in button is judged again here,
  // on the credentials the form now shows.
  public reopenOn(attention: AttentionInputs): void {
    if (this.#authenticationSection.open) {
      return
    }
    this.#selectApiToOpenOn(attention)
    this.#syncInputsFromCredentials()
    this.#gate.markSaved()
  }

  /**
   * @alerts Displays reset failures to the user.
   */
  public async resetCredentials(): Promise<void> {
    if (
      !(await homeyConfirm(
        this.#homey,
        this.#homey.__('settings.authenticate.resetConfirm'),
      ))
    ) {
      return
    }
    const api = this.#currentApi
    await this.#gate.runBusy(async () => {
      try {
        // The app-side logout owns the teardown (session, credentials,
        // backoff, sync timer, registry) — the webview never touches the
        // library's persisted keys.
        await homeyApiDelete(this.#homey, `/sessions/${api}`)
        this.#credentialsByApi[api] = {}
        this.#syncInputsFromCredentials()
        this.#gate.markSaved()
        this.#onLogOutCallback(api)
      } catch (error) {
        await this.#homey.alert(getErrorMessage(error))
      }
    })
  }

  public showEmptyAccountHint(emptyApis: readonly Api[]): void {
    this.#emptyApis = emptyApis
    this.#syncEmptyAccountHint()
  }

  #createCredentialInput(
    credentialKey: keyof LoginCredentials,
    driverSettings: Partial<Record<string, DriverSetting[]>>,
  ): HTMLInputElement | null {
    const loginSetting = driverSettings.login?.find(
      (setting): setting is LoginDriverSetting => setting.id === credentialKey,
    )
    if (loginSetting !== undefined) {
      const { id, placeholder, title, type } = loginSetting
      const formControl = createInput({
        className: 'homey-form-input',
        id,
        placeholder,
        type,
      })
      applyCredentialHints(formControl, credentialKey)
      appendFormControl(this.#loginSection, { formControl, title })
      return formControl
    }
    return null
  }

  #hasCompleteCredentials(api: Api): boolean {
    const { password = '', username = '' } = this.#credentialsByApi[api]
    return username !== '' && password !== ''
  }

  // Open on the account that needs attention so what the user sees first
  // is the account to fix; the caller owns which accounts qualify, because
  // only it knows where the devices are. With no chore, open on the
  // account in use — devices paired, else credentials saved — so a
  // Classic-only install never lands on an empty Home form; the picker's
  // own default, Home, is what a fresh install sees.
  #selectApiToOpenOn(attention: AttentionInputs): void {
    const [api] = [
      ...this.getApisNeedingAttention(attention),
      ...API_VALUES.filter((candidate) => attention.hasDevices(candidate)),
      ...API_VALUES.filter((candidate) =>
        this.#hasCompleteCredentials(candidate),
      ),
    ]
    if (api !== undefined) {
      this.#apiSelect.value = api
    }
  }

  // Under the picker, for the selected account only: a signed-in
  // account that lists no unit is told where its units may be, so a
  // user on one platform never reads about the other's account.
  #syncEmptyAccountHint(): void {
    const api = this.#currentApi
    this.#emptyAccountHint.hidden = !this.#emptyApis.includes(api)
    this.#emptyAccountHint.textContent = this.#homey.__(
      `settings.authenticate.emptyAccount.${api}`,
    )
  }

  #syncInputsFromCredentials(): void {
    const { password = '', username = '' } =
      this.#credentialsByApi[this.#currentApi]
    if (this.#usernameInput !== null) {
      this.#usernameInput.value = username
    }
    if (this.#passwordInput !== null) {
      this.#passwordInput.value = password
    }
  }
}

// ── DeviceSettingsManager ──
class DeviceSettingsManager {
  public get deviceSettings(): Partial<DeviceSettings> {
    return this.#deviceSettings
  }

  // Folded with a Map rather than `Object.groupBy`: the webview must run
  // on engines older than Safari 17.4, and esbuild only lowers syntax,
  // never runtime APIs.
  public get flatDeviceSettings(): Partial<DeviceSetting> {
    const valuesById = new Map<string, Set<unknown>>()
    const allSettings = Object.values(this.#deviceSettings)
    for (const settings of allSettings) {
      const entries = Object.entries(settings ?? {})
      for (const [id, values] of entries) {
        const set = valuesById.get(id) ?? new Set()
        set.add(values)
        valuesById.set(id, set)
      }
    }
    return Object.fromEntries(
      [...valuesById].map(([id, set]) => [
        id,
        set.size === 1 ? set.values().next().value : null,
      ]),
    )
  }

  #deviceSettings: Partial<DeviceSettings> = {}

  // One DirtyGate per device-settings section, keyed by section id
  // (`common` or a driver's `toSectionId`). The per-driver gates are added
  // as their sections are appended, so a common apply — which writes every
  // driver — can reach and lock them all for the round-trip.
  readonly #dirtyGates = new Map<string, DirtyGate>()

  readonly #homey: Homey

  readonly #settingsCommon: HTMLDivElement

  public constructor(homey: Homey) {
    this.#homey = homey
    this.#settingsCommon = getDiv('settings_common')
  }

  /**
   * @alerts Displays fetch errors to the user.
   */
  public async fetchDeviceSettings(): Promise<void> {
    try {
      await this.refreshDeviceSettings()
    } catch (error) {
      await this.#homey.alert(getErrorMessage(error))
    }
  }

  /**
   * @alerts Displays fetch errors to the user. Returns empty fallback on error.
   */
  public async fetchDriverSettings(): Promise<
    Partial<Record<string, DriverSetting[]>>
  > {
    try {
      const settings = await homeyApiGet<
        Partial<Record<string, DriverSetting[]>>
      >(this.#homey, '/settings/drivers')
      this.#createSettingControls(settings)
      return settings
    } catch (error) {
      await this.#homey.alert(getErrorMessage(error))
      return {}
    }
  }

  // Where the devices are, as the app answers now — the read behind the
  // page's `hasDevices`. Throws on failure, so the caller decides between
  // alerting it (boot) and keeping what the page holds (the account
  // hints).
  public async refreshDeviceSettings(): Promise<void> {
    this.#deviceSettings = await homeyApiGet<DeviceSettings>(
      this.#homey,
      '/settings/devices',
    )
  }

  #alertNoChanges(elements: HTMLValueElement[], driverId?: string): void {
    if (driverId === undefined) {
      this.#syncCommonSettings(
        elements.filter((element) => element instanceof HTMLSelectElement),
      )
    }
    fireAndForget(this.#homey.alert(this.#homey.__('settings.devices.nothing')))
  }

  #appendDriverSection(
    driverId: string,
    driverLabel: string,
    checkboxSets: HTMLFieldSetElement[],
  ): void {
    const { controls, section } = createSectionShell(driverLabel)
    controls.append(...checkboxSets)
    section.append(createSettingsButtonRow(this.#homey, toSectionId(driverId)))
    getDiv('device_settings').append(section)
    this.#registerSettingsSection(
      checkboxSets.flatMap((checkboxSet) => [
        ...checkboxSet.querySelectorAll('input'),
      ]),
      section,
      driverId,
    )
  }

  async #applyDeviceSettings(body: Settings, driverId?: string): Promise<void> {
    const driverQuery =
      driverId === undefined
        ? ''
        : `?${new URLSearchParams({ driverId } satisfies { driverId: string })}`
    await homeyApiPut<unknown>(
      this.#homey,
      `/settings/devices${driverQuery}`,
      body satisfies Settings,
    )
    this.#updateDeviceSettings(body, driverId)
    await this.#homey.alert(this.#homey.__('settings.success'))
  }

  // The section controls are selects and checkboxes only, so the value
  // reads cannot throw (the bounded-number strategy never runs).
  #buildSettingsBody(elements: HTMLValueElement[]): Settings {
    const settings: Settings = {}
    for (const element of elements) {
      this.#setSetting(settings, element)
    }
    return settings
  }

  // One fieldset per checkbox group, its (single) legend as first
  // child: several legends in one fieldset are invalid HTML and screen
  // readers name the whole set after the first one only.
  #createCheckboxSet(
    label: string,
    settings: DriverSetting[],
  ): HTMLFieldSetElement {
    const checkboxSet = document.createElement('fieldset')
    checkboxSet.classList.add('homey-form-checkbox-set')
    if (label !== '') {
      createLegend(checkboxSet, label)
    }
    for (const { driverId, id, title } of settings) {
      const formControl = createCheckbox(id, driverId)
      appendFormControl(checkboxSet, { formControl, title }, false)
      this.#updateDriverSetting(formControl)
    }
    return checkboxSet
  }

  #createCheckboxSets(driverSetting: DriverSetting[]): HTMLFieldSetElement[] {
    return groupCheckboxSettings(driverSetting).map(({ label, settings }) =>
      this.#createCheckboxSet(label, settings),
    )
  }

  #createCommonSettingControls(
    driverSettings: Partial<Record<string, DriverSetting[]>>,
  ): void {
    const options = driverSettings.options ?? []
    for (const { id, title, type, values } of options) {
      if (!(
        this.#settingsCommon.querySelector(
          `select[data-setting-id="${CSS.escape(id)}"]`,
        ) === null && commonElementTypes.has(type)
      )) {
        continue
      }

      const formControl = createSelect(
        id,
        values ?? booleanOptions((key) => this.#homey.__(key)),
        'homey-form-select',
      )
      formControl.dataset.settingId = id
      formControl.dataset.driverId = 'common'
      appendFormControl(this.#settingsCommon, { formControl, title })
      this.#updateCommonSetting(formControl)
    }
    this.#registerSettingsSection(
      [...this.#settingsCommon.querySelectorAll('select')],
      getFieldset('settings_common_section'),
    )
  }

  // One section per driver that has devices, built from the driver's own
  // settings — legend is the driver's manifest name, so adding a driver
  // needs no markup. The buttons' snake_case ids match what the apply and
  // refresh listeners look up through `toSectionId`.
  #createDriverSettingSection(
    driverSettings: Partial<Record<string, DriverSetting[]>>,
    driverId: string,
  ): void {
    const driverSetting = driverSettings[driverId]
    const [firstSetting] = driverSetting ?? []
    if (driverSetting === undefined || firstSetting === undefined) {
      return
    }
    // No checkbox settings, no section: an empty shell would still
    // render its legend and buttons.
    const checkboxSets = this.#createCheckboxSets(driverSetting)
    if (checkboxSets.length > 0) {
      this.#appendDriverSection(
        driverId,
        firstSetting.driverLabel,
        checkboxSets,
      )
    }
  }

  #createSettingControls(
    driverSettings: Partial<Record<string, DriverSetting[]>>,
  ): void {
    this.#createCommonSettingControls(driverSettings)
    for (const driverId of Object.keys(this.#deviceSettings)) {
      this.#createDriverSettingSection(driverSettings, driverId)
    }
    if (
      ATA_DRIVER_IDS.some((driverId) =>
        Object.hasOwn(this.#deviceSettings, driverId),
      )
    ) {
      getDiv('auto_adjust_section').hidden = false
    }
  }

  // Re-sync a section's controls from the cached device settings (client-side,
  // no round-trip), then re-baseline its gate so Apply drops back to disabled.
  #refreshSettings(
    gate: DirtyGate,
    elements: HTMLValueElement[],
    driverId?: string,
  ): void {
    this.#syncSettings(elements, driverId)
    gate.markSaved()
  }

  // Build and wire one device-settings section's DirtyGate (the common one
  // when `driverId` is omitted, else a driver's), keyed by section id in
  // `#dirtyGates`. The gate snapshots the freshly populated controls at
  // creation, so Apply starts disabled until an edit diverges from them.
  #registerSettingsSection(
    elements: HTMLValueElement[],
    sectionElement: HTMLFieldSetElement,
    driverId?: string,
  ): void {
    const sectionId = toSectionId(driverId ?? 'common')
    const applyElement = getButton(`apply_settings_${sectionId}`)
    const refreshElement = getButton(`refresh_settings_${sectionId}`)
    const gate = createDirtyGate({
      applyElement,
      fieldsetElements: [sectionElement],
      refreshElements: [refreshElement],
      serialize: () => serializeSettingElements(elements),
    })
    this.#dirtyGates.set(sectionId, gate)
    gate.wire(elements)
    applyElement.addEventListener('click', () => {
      fireAndForget(this.#submitDeviceSettings(gate, elements, driverId))
    })
    refreshElement.addEventListener('click', () => {
      this.#refreshSettings(gate, elements, driverId)
    })
  }

  // Toggle a section's busy state on its gate(s): the common section fans
  // out to every registered gate (its apply writes all drivers), a driver
  // section touches only its own. Iterates the map directly — an old-engine
  // webview has no `Iterator#toArray`.
  #setSectionBusy(
    gate: DirtyGate,
    driverId: string | undefined,
    areBusy: boolean,
  ): void {
    if (driverId === undefined) {
      for (const sectionGate of this.#dirtyGates.values()) {
        sectionGate.setBusy(areBusy)
      }
      return
    }
    gate.setBusy(areBusy)
  }

  #setSetting(settings: Settings, element: HTMLValueElement): void {
    const {
      dataset: { driverId, settingId },
    } = element
    if (settingId === undefined) {
      return
    }
    const value = parseFormValue(element)
    if (
      this.#shouldUpdate(
        settingId,
        value,
        driverId === 'common' ? undefined : driverId,
      )
    ) {
      settings[settingId] = value
    }
  }

  #shouldUpdate(
    id: string,
    value: Settings[keyof Settings],
    driverId?: string,
  ): boolean {
    if (value === null) {
      return false
    }
    const settings =
      driverId === undefined
        ? this.flatDeviceSettings
        : (this.#deviceSettings[driverId] ?? {})
    const setting = settings[id]
    return setting === null || value !== setting
  }

  async #submitDeviceSettings(
    gate: DirtyGate,
    elements: HTMLValueElement[],
    driverId?: string,
  ): Promise<void> {
    const body = this.#buildSettingsBody(elements)
    if (Object.keys(body).length === 0) {
      // Safety net: the Apply button is disabled while the section is
      // pristine, so this is reached only when a dirty edit nets no
      // update (a blank select, a re-toggled checkbox). Re-baseline so
      // Apply drops back to disabled.
      this.#alertNoChanges(elements, driverId)
      gate.markSaved()
      return
    }
    await this.#withSectionBusy(gate, driverId, async () => {
      try {
        await this.#applyDeviceSettings(body, driverId)
        gate.markSaved()
      } catch (error) {
        await this.#homey.alert(getErrorMessage(error))
      }
    })
  }

  #syncCommonSettings(elements: HTMLSelectElement[]): void {
    for (const element of elements) {
      this.#updateCommonSetting(element)
    }
  }

  #syncDriverSettings(elements: HTMLInputElement[]): void {
    for (const element of elements) {
      this.#updateDriverSetting(element)
    }
  }

  // Dispatch a refresh to the right per-type sync: the common section holds
  // selects, a driver section holds checkbox inputs.
  #syncSettings(elements: HTMLValueElement[], driverId?: string): void {
    if (driverId === undefined) {
      this.#syncCommonSettings(
        elements.filter((element) => element instanceof HTMLSelectElement),
      )
      return
    }
    this.#syncDriverSettings(
      elements.filter((element) => element instanceof HTMLInputElement),
    )
  }

  #updateCommonSetting(element: HTMLSelectElement): void {
    const {
      dataset: { settingId },
    } = element
    if (settingId === undefined) {
      return
    }
    const value = this.flatDeviceSettings[settingId]
    element.value =
      typeof value === 'boolean' ||
      typeof value === 'number' ||
      typeof value === 'string'
        ? String(value)
        : ''
  }

  #updateDeviceSettings(body: Settings, driverId?: string): void {
    const drivers =
      driverId === undefined ? Object.keys(this.#deviceSettings) : [driverId]
    for (const [id, value] of Object.entries(body)) {
      for (const driver of drivers) {
        this.#deviceSettings[driver] ??= {}
        this.#deviceSettings[driver][id] = value
      }
    }
  }

  #updateDriverSetting(element: HTMLInputElement): void {
    // Generated checkboxes always carry both ids; the defaults only keep
    // the dataset reads total.
    const {
      dataset: { driverId = '', settingId = '' },
    } = element
    const isChecked = this.#deviceSettings[driverId]?.[settingId]
    if (typeof isChecked === 'boolean') {
      element.checked = isChecked
      return
    }
    element.indeterminate = true
    element.addEventListener(
      'change',
      () => {
        element.indeterminate = false
      },
      { once: true },
    )
  }

  // Run a section's apply with its buttons busy-locked, unlocking in a
  // `finally`. A per-driver apply locks only its own gate; a common apply
  // writes every driver, so it locks every section's gate for the round-trip
  // (preventing a concurrent submit against the settings it will overwrite).
  async #withSectionBusy(
    gate: DirtyGate,
    driverId: string | undefined,
    action: () => Promise<void>,
  ): Promise<void> {
    this.#setSectionBusy(gate, driverId, true)
    try {
      await action()
    } finally {
      this.#setSectionBusy(gate, driverId, false)
    }
  }
}

// ── ErrorLogManager ──
class ErrorLogManager {
  #errorCount = 0

  readonly #errorLog: HTMLDivElement

  #errorLogTBody: HTMLTableSectionElement | null = null

  readonly #homey: Homey

  readonly #olderButton: HTMLButtonElement

  // The window before the listed range, as "previous month" asks for it;
  // `null` until a range is listed.
  #olderRange: ErrorLogRange | null = null

  readonly #olderRow: HTMLDivElement

  readonly #section: HTMLFieldSetElement

  readonly #seeButton: HTMLButtonElement

  readonly #sinceInput: HTMLInputElement

  readonly #summary: HTMLSpanElement

  public constructor(homey: Homey) {
    this.#homey = homey
    this.#errorLog = getDiv('error_log')
    this.#olderButton = getButton('see_older')
    this.#olderRow = getDiv('error_log_older')
    this.#section = getFieldset('error_log_section')
    this.#seeButton = getButton('see')
    this.#sinceInput = getInput('since')
    this.#summary = getSpan('error_summary')
    initSinceInput(this.#sinceInput)
  }

  public addEventListeners(): void {
    this.#sinceInput.addEventListener('change', () => {
      // Both ISO YYYY-MM-DD, so string order is date order: a day past
      // today, typed where the picker does not block it, falls back to
      // today.
      if (this.#sinceInput.value > this.#sinceInput.max) {
        this.#sinceInput.value = this.#sinceInput.max
      }
    })
    this.#seeButton.addEventListener('click', () => {
      // A field cleared by hand lists the default range, and shows it.
      if (this.#sinceInput.value === '') {
        initSinceInput(this.#sinceInput)
      }
      fireAndForget(
        this.#showErrors({ from: this.#sinceInput.value, to: '' }, 0),
      )
    })
    this.#olderButton.addEventListener('click', () => {
      if (this.#olderRange !== null) {
        fireAndForget(this.#showErrors(this.#olderRange, this.#errorCount))
      }
    })
  }

  #appendErrorLogRows(errors: readonly FormattedErrorDetails[]): void {
    for (const error of errors) {
      this.#errorLogTBody ??= this.#createErrorLogTable(Object.keys(error))
      const row = this.#errorLogTBody.insertRow()
      for (const [key, value] of Object.entries(error)) {
        const cell = row.insertCell()
        // Column semantics carried by a class (not source order) so CSS does
        // not silently break if columns are reordered.
        cell.classList.add(`cell-${key}`)
        cell.textContent = String(value)
      }
    }
  }

  #createErrorLogTable(keys: string[]): HTMLTableSectionElement {
    const table = document.createElement('table')
    table.classList.add('bordered')
    const thead = table.createTHead()
    const row = thead.insertRow()
    for (const key of keys) {
      const th = document.createElement('th')
      th.textContent = this.#homey.__(`settings.errorLog.columns.${key}`)
      row.append(th)
    }
    this.#errorLog.append(table)
    return table.createTBody()
  }

  async #fetchErrors({ from, to }: ErrorLogRange): Promise<FormattedErrorLog> {
    return homeyApiGet<FormattedErrorLog>(
      this.#homey,
      `/logs/errors?${new URLSearchParams({
        from,
        period: String(ERROR_LOG_PERIOD_DAYS),
        to,
      } satisfies ErrorLogQueryParams)}`,
    )
  }

  // The count is worded by the page language's plural rules; an empty
  // range says so in a sentence of its own.
  #getSummaryText(count: number, from: string): string {
    if (count === 0) {
      return this.#homey.__('settings.errorLog.empty', { from })
    }
    const { lang } = document.documentElement
    const pluralRules = new Intl.PluralRules(lang)
    return this.#homey.__(
      `settings.errorLog.summary.${pluralRules.select(count)}`,
      { count: count.toLocaleString(lang), from },
    )
  }

  // A range's rows go under the `listedCount` already shown (zero starts
  // the list afresh); the summary and the field then state what the list
  // covers, and the window before it becomes "previous month".
  #render(
    { errors, fromDateHuman, nextFromDate, nextToDate }: FormattedErrorLog,
    { from }: ErrorLogRange,
    listedCount: number,
  ): void {
    if (listedCount === 0) {
      this.#errorLog.replaceChildren()
      this.#errorLogTBody = null
    }
    this.#appendErrorLogRows(errors)
    this.#errorCount = listedCount + errors.length
    this.#summary.textContent = this.#getSummaryText(
      this.#errorCount,
      fromDateHuman,
    )
    this.#sinceInput.value = from
    this.#olderRange = { from: nextFromDate, to: nextToDate }
    this.#olderRow.hidden = false
  }

  // Native `disabled` on the whole section (not a CSS class): it blocks
  // keyboard activation too, so a second click cannot interleave a
  // replace with an append, nor the answer overwrite a date typed
  // meanwhile; `aria-busy` mirrors the freeze.
  #setBusy(isBusy: boolean): void {
    this.#section.disabled = isBusy
    this.#section.setAttribute('aria-busy', String(isBusy))
  }

  /**
   * @alerts Displays fetch errors to the user.
   */
  async #showErrors(range: ErrorLogRange, listedCount: number): Promise<void> {
    this.#setBusy(true)
    try {
      this.#render(await this.#fetchErrors(range), range, listedCount)
    } catch (error) {
      await this.#homey.alert(getErrorMessage(error))
    } finally {
      this.#setBusy(false)
    }
  }
}

// ── SettingsApp ──
class SettingsApp {
  readonly #authManager: AuthManager

  #authState: Record<Api, boolean> = { classic: false, home: false }

  readonly #contentSection: HTMLDivElement

  readonly #deviceSettingsManager: DeviceSettingsManager

  // Which signed-in accounts list no unit at all, as the app answers it.
  #emptyState: Record<Api, boolean> = { classic: false, home: false }

  readonly #errorLogManager: ErrorLogManager

  readonly #homey: Homey

  readonly #unpairedAccountsHint: HTMLDivElement

  readonly #zoneSettingsManager: ZoneSettingsManager

  public constructor(homey: Homey) {
    this.#homey = homey
    this.#contentSection = getDiv('content')
    this.#unpairedAccountsHint = getDiv('unpaired_accounts')
    this.#deviceSettingsManager = new DeviceSettingsManager(homey)
    this.#zoneSettingsManager = new ZoneSettingsManager(homey)
    this.#errorLogManager = new ErrorLogManager(homey)
    this.#authManager = new AuthManager(
      homey,
      async (api, result) => this.#onLogin(api, result),
      (api) => {
        this.#onLogOut(api)
      },
    )
  }

  /**
   * @alerts Falls back to an empty settings object on error.
   */
  static async #fetchHomeySettings(homey: Homey): Promise<HomeySettings> {
    try {
      return await homeyCallback((callback) => {
        homey.get(callback)
      })
    } catch (error) {
      await homey.alert(getErrorMessage(error))
      return {}
    }
  }

  // `ready()` always fires — an unbounded await here would hold Homey's
  // loading overlay open forever on a single hung or failed call.
  public async init(): Promise<void> {
    const { error, hasFailed } = await runWebview(this.#homey, this.#run())
    if (hasFailed) {
      // After `ready` (runWebview's finally): an alert raised under the
      // overlay is never seen, and fire-and-forget keeps a rejected alert
      // from bubbling out of `start()` as an unhandled rejection.
      fireAndForget(this.#homey.alert(getErrorMessage(error)))
    }
  }

  #addEventListeners(): void {
    this.#authManager.addEventListeners()
    this.#errorLogManager.addEventListeners()
    this.#zoneSettingsManager.addEventListeners()
    getButton('auto_adjust').addEventListener('click', () => {
      fireAndForget(
        this.#homey.openURL('https://homey.app/a/com.mecloud.extension'),
      )
    })
    // The app pushes this whenever an account's unit counts move — the
    // only moments the account hints can change: the restored session's
    // first sync landing after the page opened, a device added, a unit
    // leaving the account.
    this.#homey.on('accountupdate', () => {
      fireAndForget(this.#refreshAccounts())
    })
    // The app pushes this when an account's session is lost for good —
    // its stored credentials refused, or none left to sign back in with —
    // and its counterpart once the account is signed in again.
    this.#homey.on('sessionlost', (api: unknown) => {
      this.#onSessionLost(api)
    })
    this.#homey.on('sessionrestored', (api: unknown) => {
      fireAndForget(this.#onSessionRestored(api))
    })
  }

  #attentionInputs(): AttentionInputs {
    return {
      emptyApis: API_VALUES.filter(
        (api) => this.#authState[api] && this.#emptyState[api],
      ),
      unauthenticatedApis: API_VALUES.filter((api) => !this.#authState[api]),
      hasDevices: (api) => this.#hasDevices(api),
    }
  }

  // Fills the zone panel from what the account lists, then checks what
  // Homey holds of it: a signed-in account none of whose units is added
  // yet is told where pairing starts — on either dialect, in its own
  // words. The stale-list and empty-account alerts outrank that message
  // (`#postLoginMessage`), each explaining why there is nothing to add.
  async #ensureDevicesForApi(api: Api): Promise<void> {
    await (api === 'classic'
      ? this.#fetchClassicBuildings()
      : this.#fetchHomeTargets())
    if (!this.#hasDevices(api)) {
      throw new NoDeviceError(this.#homey, api)
    }
  }

  async #fetchClassicBuildings(): Promise<void> {
    const buildings = await homeyApiGet<Classic.BuildingZone[]>(
      this.#homey,
      '/classic/buildings',
    )
    // Filled before the empty check, so an emptied account drops its
    // zones like the Home one does.
    this.#zoneSettingsManager.populateZoneOptions('classic', buildings)
    if (buildings.length === 0) {
      throw new NoDeviceError(this.#homey, 'classic')
    }
  }

  // Which accounts list no unit at all, as the app answers now.
  async #fetchEmptyState(): Promise<Record<Api, boolean>> {
    const [isClassicEmpty, isHomeEmpty] = await Promise.all([
      this.#fetchIsAccountEmpty('classic'),
      this.#fetchIsAccountEmpty('home'),
    ])
    return { classic: isClassicEmpty, home: isHomeEmpty }
  }

  async #fetchHomeTargets(): Promise<void> {
    // A tree: each Home building followed by its own devices (indented),
    // both frost/holiday targets.
    const targets = await homeyApiGet<(HomeBuildingZone | HomeDeviceZone)[]>(
      this.#homey,
      '/home/targets',
    )
    this.#zoneSettingsManager.populateZoneOptions('home', targets)
  }

  // A failed probe reads as "not empty": the hint is an explanation,
  // never a reason for the page to fail.
  async #fetchIsAccountEmpty(api: Api): Promise<boolean> {
    try {
      return await homeyApiGet<boolean>(this.#homey, `/sessions/${api}/empty`)
    } catch {
      return false
    }
  }

  // A failed probe reads as "not verified" rather than throwing: the
  // caller must not turn an accepted login into a failure alert.
  async #fetchSessionState(api: Api): Promise<boolean> {
    try {
      return await homeyApiGet<boolean>(this.#homey, `/sessions/${api}`)
    } catch {
      return false
    }
  }

  // The zones of a signed-in account the page holds none of. A stored
  // session answers before its account's first listing lands, so a page
  // opened on an app that has just restarted filled the picker off an empty
  // registry. An account whose zones it holds is left alone: an app that
  // restarts under an open page lists nothing for a moment either, and
  // reading it then would take the zones away, the user's edits with them.
  async #fillMissingZones(): Promise<void> {
    await Promise.all(
      API_VALUES.filter(
        (api) =>
          this.#authState[api] && !this.#zoneSettingsManager.hasZones(api),
      ).map(async (api) => this.#loadDevicesForApi(api)),
    )
  }

  #hasDevices(api: Api): boolean {
    return Object.keys(this.#deviceSettingsManager.deviceSettings).some(
      (driverId) => toApi(driverId) === api,
    )
  }

  async #initCredentialFields({
    homePassword,
    homeUsername,
    password,
    username,
  }: HomeySettings): Promise<void> {
    const driverSettings =
      await this.#deviceSettingsManager.fetchDriverSettings()
    // Homey Settings may return `null` for a cleared key; omit such keys
    // to match `Partial<LoginCredentials>`.
    this.#authManager.createCredentialFields(
      driverSettings,
      {
        classic: {
          ...(typeof password === 'string' && { password }),
          ...(typeof username === 'string' && { username }),
        },
        home: {
          ...(typeof homePassword === 'string' && { password: homePassword }),
          ...(typeof homeUsername === 'string' && { username: homeUsername }),
        },
      },
      this.#attentionInputs(),
    )
  }

  // Fills the zone panel from the registry and ANSWERS its failure
  // instead of throwing it, so the caller can rank that failure against
  // the sign-in's own device warning rather than alert both.
  async #loadDevicesForApi(api: Api): Promise<string | null> {
    try {
      await this.#ensureDevicesForApi(api)
    } catch (error) {
      return error instanceof NoDeviceError
        ? error.message
        : getErrorMessage(error)
    }
    return null
  }

  /**
   * @alerts Displays post-login errors to the user.
   */
  async #onLogin(api: Api, result: AuthenticationResult): Promise<void> {
    // Reflect the server truth instead of assuming success: the login
    // POST resolves on a sign-in the server accepted even when the
    // enforced post-login device sync failed, which the route reports
    // as `isDeviceListStale` rather than as a login failure.
    this.#authState[api] = await this.#fetchSessionState(api)
    this.#emptyState[api] = result.isAccountEmpty
    if (this.#authState[api]) {
      // The panel is filled from whatever the registry holds — a list
      // the sign-in could not refresh still describes real devices.
      const message = this.#postLoginMessage(
        api,
        result,
        await this.#loadDevicesForApi(api),
      )
      if (message !== null) {
        await this.#homey.alert(message)
      }
    } else {
      await this.#homey.alert(
        this.#homey.__('settings.authenticate.unverified'),
      )
    }
    this.#refreshVisibility()
  }

  // The app-side logout already killed the session and wiped the account's
  // registry, so mark this API unauthenticated, drop its zones and
  // re-render — the panel reopens on the now-empty account, and the zone
  // panels follow the selection the other account's list leaves. A reset
  // is asked from an open form, which `reopenOn` leaves alone; a lost
  // session finds it folded and turns it to the account to fix.
  #onLogOut(api: Api): void {
    this.#authState[api] = false
    this.#emptyState[api] = false
    this.#authManager.reopenOn(this.#attentionInputs())
    this.#zoneSettingsManager.populateZoneOptions(api, [])
    this.#refreshVisibility()
  }

  // A session the app lost is a sign-out nobody asked for: the page
  // treats the account as it does after a reset. The event names the
  // account and the page reads nothing back. An account it already holds
  // signed out takes the same steps, which find nothing left to drop.
  #onSessionLost(value: unknown): void {
    const api = API_VALUES.find((candidate) => candidate === value)
    if (api !== undefined) {
      this.#onLogOut(api)
    }
  }

  // The session came back, by a retry of the app or a sign-in made
  // elsewhere: what the loss made the page drop is read again, as on
  // `accountupdate`.
  async #onSessionRestored(value: unknown): Promise<void> {
    const api = API_VALUES.find((candidate) => candidate === value)
    if (api === undefined) {
      return
    }
    this.#authState[api] = true
    await this.#refreshAccounts()
  }

  // What the user hears after an accepted sign-in, the most explanatory
  // first: an unrefreshed list explains a list that came back empty or
  // out of date, and an account listing no unit at all explains why
  // there is nothing to set up — both where the device check's own "add
  // a device" would send the user after a device pairing cannot offer.
  #postLoginMessage(
    api: Api,
    { isAccountEmpty, isDeviceListStale }: AuthenticationResult,
    failure: string | null,
  ): string | null {
    if (isDeviceListStale) {
      return this.#homey.__('settings.authenticate.staleDevices')
    }
    if (isAccountEmpty) {
      return this.#homey.__(`settings.authenticate.emptyAccount.${api}`)
    }
    return failure
  }

  // Re-judges both account hints and the attention state from the app's
  // current answers, as the boot path does: which signed-in account lists
  // nothing, and where the devices are. The zones the page could not read
  // yet are filled on the way. Nothing is alerted — a hint is an
  // explanation — and the credentials fields are left alone.
  async #refreshAccounts(): Promise<void> {
    const [emptyState] = await Promise.all([
      this.#fetchEmptyState(),
      this.#refreshDeviceSettings(),
      this.#fillMissingZones(),
    ])
    this.#emptyState = emptyState
    this.#refreshVisibility()
  }

  // A failed re-read keeps the devices the page already knows of: the
  // hints are explanations, never a reason for the page to alert.
  async #refreshDeviceSettings(): Promise<void> {
    try {
      await this.#deviceSettingsManager.refreshDeviceSettings()
    } catch {
      // What the page holds still says where the devices are.
    }
  }

  #refreshVisibility(): void {
    const { classic: isClassicAuthenticated, home: isHomeAuthenticated } =
      this.#authState
    // Fold when no account in use needs attention. A reset account
    // (signed out immediately, credentials deleted) keeps the panel
    // open on its empty fields, but only while it still has devices:
    // an account the user never paired anything to is not a chore.
    const attention = this.#attentionInputs()
    this.#authManager.collapseAuthenticationSection(
      this.#authManager.getApisNeedingAttention(attention).length === 0,
    )
    this.#authManager.showEmptyAccountHint(attention.emptyApis)
    this.#showUnpairedAccountsHint()
    this.#contentSection.hidden =
      !isClassicAuthenticated && !isHomeAuthenticated
    toggleZoneDeviceSettings(isClassicAuthenticated || isHomeAuthenticated)
  }

  async #run(): Promise<void> {
    const [settings, isClassicAuthenticated, isHomeAuthenticated, emptyState] =
      await Promise.all([
        SettingsApp.#fetchHomeySettings(this.#homey),
        homeyApiGet<boolean>(this.#homey, '/sessions/classic'),
        homeyApiGet<boolean>(this.#homey, '/sessions/home'),
        this.#fetchEmptyState(),
        trySetDocumentLanguage(async () =>
          homeyApiGet<string>(this.#homey, '/language'),
        ),
        this.#deviceSettingsManager.fetchDeviceSettings(),
      ])
    this.#authState = {
      classic: isClassicAuthenticated,
      home: isHomeAuthenticated,
    }
    this.#emptyState = emptyState
    await this.#initCredentialFields(settings)
    this.#addEventListeners()
    await this.#validateInitialAuthStates()
    this.#refreshVisibility()
  }

  // In the device-settings area, one line per signed-in account that
  // lists units none of which is added to Homey yet — refreshed at boot,
  // after a sign-in, after a sign-out and on the app's `accountupdate`
  // (a device added while the page is open takes the line away), never
  // alerted at page open.
  // Such an account is in order, so it takes neither the credentials
  // form (#1608) nor an alert; a signed-out account has nothing to add
  // from, and an emptied one is explained under the picker instead.
  #showUnpairedAccountsHint(): void {
    const apis = API_VALUES.filter(
      (api) =>
        this.#authState[api] &&
        !this.#emptyState[api] &&
        !this.#hasDevices(api),
    )
    this.#unpairedAccountsHint.replaceChildren(
      ...apis.map((api) => {
        const line = document.createElement('p')
        line.textContent = this.#homey.__(`settings.devices.none.${api}`)
        return line
      }),
    )
    this.#unpairedAccountsHint.hidden = apis.length === 0
  }

  async #validateInitialAuthStates(): Promise<void> {
    if (this.#authState.classic) {
      await this.#validateInitialClassicAuth()
    }
    if (this.#authState.home) {
      await this.#fetchHomeTargets()
    }
  }

  async #validateInitialClassicAuth(): Promise<void> {
    try {
      await this.#fetchClassicBuildings()
    } catch (error) {
      // A Classic account with nothing to show is not an auth failure:
      // the session stays valid, only the device-scoped surfaces have
      // nothing to show (their gates stay pristine on empty data).
      if (!(error instanceof NoDeviceError)) {
        this.#authState.classic = false
      }
    }
  }
}

// ── ZoneSettingsManager ──
class ZoneSettingsManager {
  // Home buildings owning at least one ATW device: a capable building in
  // this set shows the "(air-to-air)" scope qualifier.
  #atwBuildingValues: ReadonlySet<string> = new Set()

  readonly #frostProtectionDirtyGate: DirtyGate

  readonly #frostProtectionEnabled = getSelect('enabled_frost_protection')

  readonly #frostProtectionMaxTemperature = initProtectionMax(
    'max',
    clampFrostProtection,
  )

  readonly #frostProtectionMinTemperature = initProtectionMin(
    'min',
    clampFrostProtection,
  )

  readonly #holidayModeDirtyGate: DirtyGate

  readonly #holidayModeEnabled = getSelect('enabled_holiday_mode')

  readonly #holidayModeEndDate = getInput('end_date')

  readonly #holidayModeStartDate = getInput('start_date')

  readonly #homey: Homey

  // Option values (devices, buildings and merged houses) eligible for
  // the Home-only overheat panel: Home ATA devices, the buildings owning
  // at least one and the houses those buildings are part of.
  #overheatCapableValues: ReadonlySet<string> = new Set()

  readonly #overheatHouseScope = getSpan('overheat_protection_house_scope')

  readonly #overheatPanel = getFieldset('overheat_protection_panel')

  readonly #overheatProtectionDirtyGate: DirtyGate

  readonly #overheatProtectionEnabled = getSelect('enabled_overheat_protection')

  readonly #overheatProtectionMaxTemperature = initProtectionMax(
    'overheat_max',
    clampOverheatProtection,
  )

  readonly #overheatProtectionMinTemperature = initProtectionMin(
    'overheat_min',
    clampOverheatProtection,
  )

  readonly #overheatScope = getSpan('overheat_protection_scope')

  readonly #zone = getSelect('zones')

  #zoneMapping: Partial<Record<string, MixableZoneSettings>> = {}

  // Each account's picker list as last fetched: the select shows both as
  // one list, sorted by building whichever account answered last.
  readonly #zonesByApi: Record<Api, readonly TopLevelZone[]> = {
    classic: [],
    home: [],
  }

  public constructor(homey: Homey) {
    this.#homey = homey
    this.#frostProtectionDirtyGate = createValuesGate('frost_protection', [
      this.#frostProtectionEnabled,
      this.#frostProtectionMinTemperature,
      this.#frostProtectionMaxTemperature,
    ])
    this.#holidayModeDirtyGate = createValuesGate('holiday_mode', [
      this.#holidayModeEnabled,
      this.#holidayModeStartDate,
      this.#holidayModeEndDate,
    ])
    this.#overheatProtectionDirtyGate = createValuesGate(
      'overheat_protection',
      [
        this.#overheatProtectionEnabled,
        this.#overheatProtectionMinTemperature,
        this.#overheatProtectionMaxTemperature,
      ],
    )
  }

  public addEventListeners(): void {
    this.#zone.addEventListener('change', () => {
      this.#refreshOverheatVisibility()
      fireAndForget(this.fetchZoneSettings())
    })
    this.#addHolidayModeEventListeners()
    this.#addFrostProtectionEventListeners()
    this.#addOverheatProtectionEventListeners()
    // Registered last so a section's dirty recompute runs after any
    // cascade handler (a date edit toggling enabled, enabled clearing the
    // dates): the recompute serializes the whole section, capturing those.
    this.#addDirtyRecomputeListeners()
    // Baseline before the first (fire-and-forget) load lands, so Apply
    // starts pristine (disabled) instead of spuriously enabled.
    this.#frostProtectionDirtyGate.markSaved()
    this.#holidayModeDirtyGate.markSaved()
    this.#overheatProtectionDirtyGate.markSaved()
  }

  // Every panel paints the zone now selected and nothing else: a zone
  // nothing is known of yet (never read, or its read failed) shows the
  // page's defaults, like a device with no such setting, never the
  // values of the zone shown before it.
  public displayFrostProtectionData(): void {
    const {
      isEnabled = false,
      max,
      min,
    } = this.#zoneMapping[this.#zone.value]?.frost_protection ?? {}
    // `null` (a Home building's devices disagree) reads as blank; a plain
    // `undefined` (a device with no frost config) reads as "No".
    this.#frostProtectionEnabled.value =
      isEnabled === null ? '' : String(isEnabled)
    this.#frostProtectionMinTemperature.value = String(min ?? '')
    this.#frostProtectionMaxTemperature.value = String(max ?? '')
    // Populating the panel re-baselines it: the freshly loaded (or saved)
    // values become the pristine state, so Apply drops back to disabled.
    this.#frostProtectionDirtyGate.markSaved()
  }

  public displayHolidayModeData(): void {
    const {
      endDate,
      isEnabled = false,
      startDate,
    } = this.#zoneMapping[this.#zone.value]?.holiday_mode ?? {}
    // `null` enabled (mixed across a building) reads as blank; dates show
    // only when the window is definitely on and itself not mixed.
    this.#holidayModeEnabled.value = isEnabled === null ? '' : String(isEnabled)
    this.#holidayModeStartDate.value =
      isEnabled === true ? (startDate ?? '') : ''
    this.#holidayModeEndDate.value = isEnabled === true ? (endDate ?? '') : ''
    // Populating the panel re-baselines it: the freshly loaded (or saved)
    // values become the pristine state, so Apply drops back to disabled.
    this.#holidayModeDirtyGate.markSaved()
  }

  public displayOverheatProtectionData(): void {
    const {
      isEnabled = false,
      max,
      min,
    } = this.#zoneMapping[this.#zone.value]?.overheat_protection ?? {}
    // `null` (a Home building's ATA devices disagree) reads as blank; a
    // plain `undefined` (no overheat config) reads as "No".
    this.#overheatProtectionEnabled.value =
      isEnabled === null ? '' : String(isEnabled)
    this.#overheatProtectionMinTemperature.value = String(min ?? '')
    this.#overheatProtectionMaxTemperature.value = String(max ?? '')
    // Populating the panel re-baselines it: the freshly loaded (or saved)
    // values become the pristine state, so Apply drops back to disabled.
    this.#overheatProtectionDirtyGate.markSaved()
  }

  /**
   * @silent Falls back to default values on error.
   */
  public async fetchFrostProtectionData(): Promise<void> {
    await this.#fetchZoneSetting({
      id: 'frost_protection',
      path: 'frost-protection',
      display: () => {
        this.displayFrostProtectionData()
      },
    })
  }

  /**
   * @silent Falls back to default values on error.
   */
  public async fetchHolidayModeData(): Promise<void> {
    await this.#fetchZoneSetting({
      id: 'holiday_mode',
      path: 'holiday-mode',
      display: () => {
        this.displayHolidayModeData()
      },
    })
  }

  /**
   * @silent Falls back to default values on error.
   */
  public async fetchOverheatProtectionData(): Promise<void> {
    await this.#fetchZoneSetting({
      id: 'overheat_protection',
      path: 'overheat-protection',
      display: () => {
        this.displayOverheatProtectionData()
      },
    })
  }

  // The three panels leave the previous zone BEFORE any read, not as
  // each read lands: the reads run one after the other, each freezing
  // its own panel alone, so until then the two others kept the previous
  // zone's values, armed if they were, and an Apply sent them to the
  // zone just picked.
  public async fetchZoneSettings(): Promise<void> {
    const target = this.#zone.value
    this.displayFrostProtectionData()
    this.displayHolidayModeData()
    this.displayOverheatProtectionData()
    await this.fetchFrostProtectionData()
    await this.#fetchWhileSelected(target, async () =>
      this.fetchHolidayModeData(),
    )
    // Home-only panel: skip the fetch entirely for targets that cannot
    // carry the feature (Classic zones, ATW devices).
    if (this.#overheatCapableValues.has(target)) {
      await this.#fetchWhileSelected(target, async () =>
        this.fetchOverheatProtectionData(),
      )
    }
  }

  // Whether the page holds any zone of the account.
  public hasZones(api: Api): boolean {
    return this.#zonesByApi[api].length > 0
  }

  public populateZoneOptions(api: Api, zones: readonly TopLevelZone[]): void {
    const formerPairs = pairSameNameBuildings(this.#listedZones())
    this.#zonesByApi[api] = zones
    const listed = this.#listedZones()
    this.#registerOverheatZones(listed)
    const { value } = this.#zone
    this.#rebuildZoneOptions(listed, formerPairs)
    // Only after the options land: on a Home-only boot the selection
    // settles during the populate, and refreshing visibility before it
    // read the pre-populate value — hiding the panel for a capable
    // first target until the user moved the picker away and back.
    this.#refreshOverheatVisibility()
    // The panels follow the selection when the fill moved it: a first
    // fill, a building that became a house, a house that came apart, or
    // a zone a signed-out or emptied account took with it. Not awaited,
    // so it never blocks `ready()`; it is silent (defaults on failure),
    // and the error log stays on its on-demand "See" button —
    // prefetching it blocked first paint on a MELCloud round-trip
    // (~350 ms on a Homey Pro 2019) and its failure alert would surface
    // unprompted.
    if (this.#zone.value !== value && this.#zone.value !== '') {
      fireAndForget(this.fetchZoneSettings())
    }
  }

  /**
   * @alerts Displays save errors to the user.
   */
  public async setFrostProtectionData({
    isEnabled,
    max,
    min,
  }: ProtectionUpdate): Promise<void> {
    await this.#putZoneSetting(
      {
        id: 'frost_protection',
        path: 'frost-protection',
        display: () => {
          this.displayFrostProtectionData()
        },
      },
      { isEnabled, max, min } satisfies ProtectionUpdate,
      { frost_protection: { isEnabled, max, min } },
    )
  }

  /**
   * @alerts Displays save errors to the user.
   */
  public async setHolidayModeData(update: HolidayModeSettings): Promise<void> {
    const { endDate = null, isEnabled, startDate = null } = update
    await this.#putZoneSetting(
      {
        id: 'holiday_mode',
        path: 'holiday-mode',
        display: () => {
          this.displayHolidayModeData()
        },
      },
      update,
      {
        // A bound the form left absent is completed on the Homey's
        // clock app-side: unknown here, so the optimistic cache holds
        // null until the display refresh reads the real window back —
        // which also makes any stale bound on a disable harmless.
        holiday_mode: { endDate, isEnabled, startDate },
      },
    )
  }

  /**
   * @alerts Displays save errors to the user.
   */
  public async setOverheatProtectionData({
    isEnabled,
    max,
    min,
  }: {
    isEnabled: boolean
    max: number
    min: number
  }): Promise<void> {
    await this.#putZoneSetting(
      {
        id: 'overheat_protection',
        path: 'overheat-protection',
        display: () => {
          this.displayOverheatProtectionData()
        },
      },
      { isEnabled, max, min },
      { overheat_protection: { isEnabled, max, min } },
    )
  }

  #addDateChangeListener(
    primaryElement: HTMLInputElement,
    otherElement: HTMLInputElement,
  ): void {
    primaryElement.addEventListener('change', () => {
      if (
        primaryElement.value !== '' &&
        this.#holidayModeEnabled.value === 'false'
      ) {
        this.#holidayModeEnabled.value = 'true'
        return
      }
      if (
        primaryElement.value === '' &&
        otherElement.value === '' &&
        this.#holidayModeEnabled.value === 'true'
      ) {
        this.#holidayModeEnabled.value = 'false'
      }
    })
  }

  #addDirtyRecomputeListeners(): void {
    this.#frostProtectionDirtyGate.wire([
      this.#frostProtectionEnabled,
      this.#frostProtectionMinTemperature,
      this.#frostProtectionMaxTemperature,
    ])
    this.#holidayModeDirtyGate.wire([
      this.#holidayModeEnabled,
      this.#holidayModeStartDate,
      this.#holidayModeEndDate,
    ])
    this.#overheatProtectionDirtyGate.wire([
      this.#overheatProtectionEnabled,
      this.#overheatProtectionMinTemperature,
      this.#overheatProtectionMaxTemperature,
    ])
  }

  #addFrostProtectionEventListeners(): void {
    for (const element of [
      this.#frostProtectionMinTemperature,
      this.#frostProtectionMaxTemperature,
    ]) {
      element.addEventListener('change', () => {
        if (
          element.value !== '' &&
          this.#frostProtectionEnabled.value === 'false'
        ) {
          this.#frostProtectionEnabled.value = 'true'
        }
      })
    }
    getButton('refresh_frost_protection').addEventListener('click', () => {
      this.displayFrostProtectionData()
    })
    getButton('apply_frost_protection').addEventListener('click', () => {
      if (!this.#requireEnabledChosen(this.#frostProtectionEnabled)) {
        return
      }
      try {
        const { max, min } = this.#getMinAndMax(
          this.#frostProtectionMinTemperature,
          this.#frostProtectionMaxTemperature,
          clampFrostProtection,
        )
        fireAndForget(
          this.setFrostProtectionData({
            isEnabled: this.#frostProtectionEnabled.value === 'true',
            max,
            min,
          }),
        )
      } catch (error) {
        fireAndForget(this.#homey.alert(getErrorMessage(error)))
      }
    })
  }

  #addHolidayModeEventListeners(): void {
    this.#holidayModeEnabled.addEventListener('change', () => {
      if (this.#holidayModeEnabled.value !== 'false') {
        return
      }

      this.#holidayModeStartDate.value = ''
      this.#holidayModeEndDate.value = ''
    })
    this.#addDateChangeListener(
      this.#holidayModeStartDate,
      this.#holidayModeEndDate,
    )
    this.#addDateChangeListener(
      this.#holidayModeEndDate,
      this.#holidayModeStartDate,
    )
    getButton('refresh_holiday_mode').addEventListener('click', () => {
      this.displayHolidayModeData()
    })
    getButton('apply_holiday_mode').addEventListener('click', () => {
      const update = this.#readHolidayModeForm()
      if (update !== null) {
        fireAndForget(this.setHolidayModeData(update))
      }
    })
  }

  #addOverheatProtectionEventListeners(): void {
    getButton('refresh_overheat_protection').addEventListener('click', () => {
      this.displayOverheatProtectionData()
    })
    getButton('apply_overheat_protection').addEventListener('click', () => {
      if (!this.#requireEnabledChosen(this.#overheatProtectionEnabled)) {
        return
      }
      try {
        const { max, min } = this.#getMinAndMax(
          this.#overheatProtectionMinTemperature,
          this.#overheatProtectionMaxTemperature,
          clampOverheatProtection,
        )
        fireAndForget(
          this.setOverheatProtectionData({
            isEnabled: this.#overheatProtectionEnabled.value === 'true',
            max,
            min,
          }),
        )
      } catch (error) {
        fireAndForget(this.#homey.alert(getErrorMessage(error)))
      }
    })
  }

  // A chain of reads ends once the picker has left its zone: the zone
  // now selected has a chain of its own, and a second read of it costs
  // MELCloud a request for nothing.
  async #fetchWhileSelected(
    target: string,
    read: () => Promise<void>,
  ): Promise<void> {
    if (this.#zone.value === target) {
      await read()
    }
  }

  // GET one zone-setting panel: refresh the cached zone mapping and
  // the panel, silent on failure (the UI falls back to default values).
  async #fetchZoneSetting({
    display,
    id,
    path,
  }: ZoneSettingDescriptor): Promise<void> {
    await this.#gateFor(id).runBusy(async () => {
      const target = this.#zone.value
      let data: MixableZoneSettings
      try {
        data = await this.#getZoneSettingData(target, id, path)
      } catch {
        // Non-critical: UI falls back to default values
        return
      }
      if (this.#zone.value !== target) {
        return
      }
      this.#updateZoneMapping(target, data)
      display()
    })
  }

  #gateFor(id: ZoneSettingDescriptor['id']): DirtyGate {
    if (id === 'frost_protection') {
      return this.#frostProtectionDirtyGate
    }
    return id === 'holiday_mode'
      ? this.#holidayModeDirtyGate
      : this.#overheatProtectionDirtyGate
  }

  // Field validation (each bound against its own input range, in the
  // user's language) is the page's, and so is the pair's ORDER; the
  // clamping itself — the range and the gap — is the library clamp's
  // verdict alone.
  #getMinAndMax(
    minElement: HTMLInputElement,
    maxElement: HTMLInputElement,
    clamp: ProtectionClamp,
  ): { max: number; min: number } {
    const errors: string[] = []
    const parse = (element: HTMLInputElement): number | null => {
      try {
        return parseNumericInput(this.#homey, element)
      } catch (error) {
        errors.push(getErrorMessage(error))
        return null
      }
    }
    const min = parse(minElement)
    const max = parse(maxElement)
    if (min === null || max === null) {
      throw new Error(errors.join('\n'))
    }
    // An inverted pair is read as the range the user drew, not as a
    // low bound of `max`: the library clamp has no notion of order, so
    // it would answer `{ min, min + gap }` and silently write a range
    // the user never typed. Ordering first reproduces what the page
    // did before 46.7.2.
    return min <= max ? clamp(min, max) : clamp(max, min)
  }

  // Read one panel's settings for the selected target. Every target kind
  // answers the same neutral shape since the cross-dialect contracts, so
  // there is nothing left to translate: a Classic zone, a Home building
  // (aggregated, `null` per field its devices disagree on) and a single
  // Home device all land in the panel's own cache slot. A `null` payload
  // (nothing configured) reads as empty, i.e. default values.
  async #getZoneSettingData(
    target: string,
    id: ZoneSettingDescriptor['id'],
    path: ZoneSettingDescriptor['path'],
  ): Promise<MixableZoneSettings> {
    return {
      [id]: await homeyApiGet<Mixable<ProtectionState> | null>(
        this.#homey,
        `/targets/${target}/settings/${path}`,
      ),
    }
  }

  // What the two accounts list now, as one list.
  #listedZones(): TopLevelZone[] {
    return [...this.#zonesByApi.classic, ...this.#zonesByApi.home]
  }

  // PUT one zone-setting panel: refresh the cached zone mapping and
  // the panel, alert success or failure.
  async #putZoneSetting(
    { display, id, path }: ZoneSettingDescriptor,
    query: HolidayModeSettings | ProtectionUpdate,
    zoneSettings: MixableZoneSettings,
  ): Promise<void> {
    await this.#gateFor(id).runBusy(async () => {
      // The picker stays live across the request, so the zone moves
      // under it. The target is pinned once, addresses the route, and
      // everything after the await is dropped when the user has moved
      // on: the new zone's panel was already repainted by its own
      // fetch, and rebaselining it against this zone's values would
      // make a pristine form read as dirty and the wrong values as
      // saved.
      const target = this.#zone.value
      try {
        await homeyApiPut<unknown>(
          this.#homey,
          `/targets/${target}/settings/${path}`,
          query,
        )
      } catch (error) {
        await this.#homey.alert(getErrorMessage(error))
        return
      }
      if (this.#zone.value !== target) {
        return
      }
      this.#updateZoneMapping(target, zoneSettings)
      display()
      await this.#homey.alert(this.#homey.__('settings.success'))
    })
  }

  // Build the holiday-mode update from the form, alerting and returning
  // `null` on a validation failure (a mixed enabled not chosen, or an
  // enabled window with no end date).
  #readHolidayModeForm(): HolidayModeSettings | null {
    if (!this.#requireEnabledChosen(this.#holidayModeEnabled)) {
      return null
    }
    const isEnabled = this.#holidayModeEnabled.value === 'true'
    const { value: startDateValue } = this.#holidayModeStartDate
    const endDate =
      this.#holidayModeEndDate.value === ''
        ? undefined
        : this.#holidayModeEndDate.value
    if (isEnabled && endDate === undefined) {
      fireAndForget(
        this.#homey.alert(
          this.#homey.__('settings.holidayMode.endDateMissing'),
        ),
      )
      return null
    }
    // An empty bound is submitted as absent: the app completes it on
    // the HOMEY's clock, the one every entry point shares — the page
    // stamping the phone's clock here was #1595.
    return {
      isEnabled,
      ...(endDate !== undefined && { endDate }),
      ...(startDateValue !== '' && { startDate: startDateValue }),
    }
  }

  // Rebuilt rather than appended, so a building sorts into place among
  // the other account's, and a house both accounts list under one name
  // is ONE entry over the units of both; the selection stays where it
  // was, going along with a building to the house it became and with a
  // house that came apart to its building that stays.
  #rebuildZoneOptions(
    listed: readonly TopLevelZone[],
    formerPairs: readonly SameNamePair[],
  ): void {
    const zones = sortByBuilding(mergeSameNameBuildings(listed))
    const followedValues = toFollowedValues(
      this.#zone.value,
      formerPairs,
      pairSameNameBuildings(listed),
    )
    this.#zone.replaceChildren()
    populateZoneSelect(this.#zone, tagSameNameBuildings(zones))
    for (const followed of followedValues) {
      if (applySelectValue(this.#zone, followed)) {
        break
      }
    }
  }

  #refreshOverheatVisibility(): void {
    const { value } = this.#zone
    const isCapable = this.#overheatCapableValues.has(value)
    this.#overheatPanel.hidden = !isCapable
    // A bulk write reaches less than its target holds, and a qualifier
    // says so: a house both accounts list, its MELCloud Home air-to-air
    // units alone, MELCloud Classic having no such setting; a mixed
    // Home building, not its ATW devices. A pure-ATA building (or a
    // device) needs none.
    this.#overheatHouseScope.hidden =
      !isCapable || !isMergedBuildingValue(value)
    this.#overheatScope.hidden =
      !isCapable || !this.#atwBuildingValues.has(value)
  }

  // Read anew at every fill, off what the two accounts list now: a
  // target that stopped being eligible leaves with the list that says so.
  #registerOverheatZones(zones: readonly TopLevelZone[]): void {
    const { atwBuildings, capable } = collectOverheatZoneValues(zones)
    this.#overheatCapableValues = new Set(capable)
    this.#atwBuildingValues = new Set(atwBuildings)
  }

  // A blank enabled select means a Home building's devices disagree
  // ("mixed") and the user has not chosen: applying would silently write a
  // single value (off) to them all, so require an explicit choice first.
  #requireEnabledChosen(select: HTMLSelectElement): boolean {
    if (select.value !== '') {
      return true
    }
    fireAndForget(
      this.#homey.alert(this.#homey.__('settings.zones.enabledRequired')),
    )
    return false
  }

  // The target is passed in, never re-read: both callers write it after
  // an await and the picker stays live throughout, so reading it here
  // would file the answer under whichever zone the user has since
  // selected.
  #updateZoneMapping(target: string, data: MixableZoneSettings): void {
    this.#zoneMapping[target] = { ...this.#zoneMapping[target], ...data }
  }
}

/**
 * Page entry point, invoked by the HTML's canonical `onHomeyReady` once
 * the SDK has dispatched (see the inline script in the page head).
 * @param homey - The Homey instance handed to `onHomeyReady`.
 */
export const start = async (homey: Homey): Promise<void> => {
  // A stale cached page refetches itself once (never-cached address)
  // instead of booting: the document is about to be replaced. It is an
  // earlier version's, so the check comes before anything is built on
  // it: this bundle may read from the page what that version lacks.
  if (await watchSettingsFreshness(homey)) {
    return
  }
  translateAriaLabels((key) => homey.__(key))
  const app = new SettingsApp(homey)
  await app.init()
}
