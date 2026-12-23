import type HomeyWidget from 'homey/lib/HomeyWidget'

/**
 * The widget SDK instance, with the settings this app stores on its
 * widgets. Module augmentation cannot be packaged, so the tie to the SDK
 * type stays here; the promise-native transport over it is the kit's
 * (`@olivierzal/homey-kit/widget`).
 * @template TSettings - The widget's stored settings shape.
 */
export interface Homey<
  TSettings extends Record<string, unknown> = Record<string, unknown>,
> extends HomeyWidget {
  readonly getSettings: () => TSettings
}

/**
 * How many entries each account lists, as a widget last filled its
 * pickers from them.
 */
export interface ListedCounts {
  readonly classic: number
  readonly home: number
}

/**
 * What a widget holds before any list has landed.
 */
export const NOTHING_LISTED: ListedCounts = { classic: 0, home: 0 }

/**
 * Whether the accounts list more than a widget was filled from, neither
 * listing less. The app pushes `accountupdate` when what an account
 * lists changes: a widget loaded before the first listing landed has
 * nothing to show until then, and one account can list seconds after
 * the other. An app that has just restarted lists nothing for a moment,
 * which is no reason to take away what a widget shows.
 * @param listed - What the accounts list now.
 * @param held - What the widget was filled from.
 * @returns Whether the widget has more to show.
 */
export const hasGrown = (listed: ListedCounts, held: ListedCounts): boolean =>
  listed.classic >= held.classic &&
  listed.home >= held.home &&
  listed.classic + listed.home > held.classic + held.home
