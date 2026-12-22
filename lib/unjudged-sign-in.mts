import type { Homey } from 'homey'
import {
  AuthenticationError,
  AuthenticationThrottledError,
} from '@olivierzal/melcloud-api'

import type { Api } from '../types/api.mts'
import { API_DISPLAY_NAMES } from './constants.mts'

/**
 * Why a sign-in failed over credentials that MELCloud did not judge, as
 * its user reads it: sign-ins are blocked for a while, or the account
 * could not be reached or did not answer. The settings page and the
 * pairing wizards say it alike; a refusal, each of them words its own way.
 * @param homey - Homey instance, for the user's language.
 * @param api - The account the sign-in was for.
 * @param error - What the sign-in threw.
 * @returns The sentence, or `null` when the credentials were refused.
 */
export const describeUnjudgedSignIn = (
  homey: Pick<Homey, '__'>,
  api: Api,
  error: unknown,
): string | null => {
  const isThrottled = error instanceof AuthenticationThrottledError
  if (!isThrottled && error instanceof AuthenticationError) {
    return null
  }
  return homey.__(
    `settings.authenticate.${isThrottled ? 'throttled' : 'unanswered'}`,
    { name: API_DISPLAY_NAMES[api] },
  )
}
