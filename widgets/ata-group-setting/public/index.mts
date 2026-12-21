import type { HomeBuildingZone, HomeDeviceZone } from '@olivierzal/melcloud-api'
import type * as Classic from '@olivierzal/melcloud-api/classic'
import {
  getButton,
  getDiv,
  getFieldset,
  getSelect,
} from '@olivierzal/homey-kit/dom'
import {
  fireAndForget,
  runWebview,
  surfaceError,
  trySetDocumentLanguage,
} from '@olivierzal/homey-kit/webview'
import { homeyApiGet, watchWidgetFreshness } from '@olivierzal/homey-kit/widget'
import {
  type TopLevelZone,
  mergeSameNameBuildings,
  pairSameNameBuildings,
  sortByBuilding,
  tagSameNameBuildings,
} from '@olivierzal/melcloud-api/zones'

import type { Homey } from '../../../public/widget.mts'
import type { AtaGroupSettingWidgetSettings as HomeySettings } from '../../../types/widgets.mts'
import {
  hideErrorLine,
  showErrorLine,
  translateAriaLabels,
} from '../../../public/dom.mts'
import { toHouseDefault } from '../../../public/zones.mts'
import { AnimationController, AnimationDelay } from './animation.mts'
import { AtaValueManager } from './ata-values.mts'

// Selector sources are independent: a failing Classic fetch must not hide
// the Home devices (and vice versa) — e.g. an account on only one API.
const fetchList = async <T,>(homey: Homey, path: string): Promise<T[]> => {
  try {
    return await homeyApiGet<T[]>(homey, path)
  } catch (error) {
    surfaceError(error)
    return []
  }
}

// ── WidgetApp class ──

class WidgetApp {
  readonly #animationController: AnimationController

  readonly #ataValueManager: AtaValueManager

  #debounceTimeout: NodeJS.Timeout | null = null

  readonly #homey: Homey<HomeySettings>

  #isReady = false

  public constructor(homey: Homey<HomeySettings>) {
    this.#homey = homey
    const animation = getDiv('animation')
    const ataValues = getFieldset('values_melcloud')
    const zone = getSelect('zones')
    this.#animationController = new AnimationController(homey, animation)
    this.#ataValueManager = new AtaValueManager(homey, ataValues, zone)
  }

  // `ready()` always fires — an unbounded await here would hold Homey's
  // loading overlay open forever on a single hung or failed call.
  public async init(): Promise<void> {
    await runWebview(this.#homey, this.#run(), {
      height: () => document.body.scrollHeight,
      onError: (error) => {
        showErrorLine('init_error', error)
      },
    })
    this.#isReady = true
  }

  #addEventListeners(): void {
    const zone = getSelect('zones')
    const refreshAtaValues = getButton('refresh_values_melcloud')
    const updateAtaValues = getButton('apply_values_melcloud')
    zone.addEventListener('change', () => {
      // A write error belongs to the zone the write was sent to.
      fireAndForget(this.#ataValueManager.hideUpdateError())
      fireAndForget(this.#fetchAndAnimate())
    })
    refreshAtaValues.addEventListener('click', () => {
      this.#homey.hapticFeedback()
      this.#ataValueManager.displayValues()
    })
    updateAtaValues.addEventListener('click', () => {
      this.#homey.hapticFeedback()
      fireAndForget(this.#ataValueManager.setValues())
    })
    this.#homey.on('deviceupdate', () => {
      if (this.#debounceTimeout !== null) {
        clearTimeout(this.#debounceTimeout)
      }
      this.#debounceTimeout = setTimeout(() => {
        fireAndForget(this.#refreshKeepingEdits())
      }, AnimationDelay.debounce)
    })
  }

  // Zone switch and initial load take the full sync ("show me the zone
  // as it stands"); the real-time stream must not clobber an edit in
  // progress, so it goes through the edit-keeping sync instead.
  // An answer the picker moved away from paints nothing.
  async #fetchAndAnimate(): Promise<void> {
    const values = await this.#ataValueManager.fetchValues()
    if (values !== null) {
      await this.#animationController.applyAnimation(values)
    }
  }

  async #initTargets(): Promise<void> {
    const [buildings, homeTargets] = await Promise.all([
      fetchList<Classic.BuildingZone>(this.#homey, '/classic/buildings'),
      fetchList<HomeBuildingZone | HomeDeviceZone>(
        this.#homey,
        '/home/targets/ata',
      ),
    ])
    if (buildings.length === 0 && homeTargets.length === 0) {
      return
    }
    this.#addEventListeners()
    this.#ataValueManager.createAtaFormControls()
    this.#populateTargets([...buildings, ...homeTargets])
    await this.#fetchAndAnimate()
  }

  // A house both accounts list under one name is ONE entry over
  // everything its two buildings hold, and a default stored on either
  // building opens on it.
  #populateTargets(listed: readonly TopLevelZone[]): void {
    const zones = sortByBuilding(mergeSameNameBuildings(listed))
    this.#ataValueManager.populateZoneOptions(tagSameNameBuildings(zones))
    this.#ataValueManager.applyDefaultZone(
      toHouseDefault(
        this.#homey.getSettings().default_zone,
        pairSameNameBuildings(listed),
      ),
    )
  }

  async #refreshKeepingEdits(): Promise<void> {
    const values = await this.#ataValueManager.fetchValuesKeepingEdits()
    if (values !== null) {
      await this.#animationController.applyAnimation(values)
    }
  }

  async #run(): Promise<void> {
    translateAriaLabels((key) => this.#homey.__(key))
    await Promise.all([
      trySetDocumentLanguage(async () =>
        homeyApiGet<string>(this.#homey, '/language'),
      ),
      this.#ataValueManager.fetchCapabilities(),
    ])
    await this.#initTargets()
    // A load that outlived its timeout recovers here: drop the message
    // and resize to the recovered content (`ready` heights are one-shot).
    hideErrorLine('init_error')
    if (this.#isReady) {
      await this.#homey.setHeight(document.body.scrollHeight)
    }
  }
}

// ── Entry point ──

/**
 * Page entry point, invoked by the HTML's canonical `onHomeyReady` once
 * the SDK has dispatched (see the inline script in the page head).
 * @param homey - The Homey instance handed to `onHomeyReady`.
 */
export const start = async (homey: Homey<HomeySettings>): Promise<void> => {
  // A stale cached page refetches itself once (never-cached address)
  // instead of booting: the document is about to be replaced. It is an
  // earlier version's, so the check comes before anything is built on
  // it: this bundle may read from the page what that version lacks.
  if (await watchWidgetFreshness(homey, 'ata-group-setting')) {
    return
  }
  const app = new WidgetApp(homey)
  await app.init()
}
