import type PairSession from 'homey/lib/PairSession'
import { mock } from '@olivierzal/homey-kit/testing'
import {
  AuthenticationError,
  AuthenticationThrottledError,
  RegistrySyncError,
} from '@olivierzal/melcloud-api'
import { describe, expect, it, vi } from 'vitest'

import type { Api } from '../types/api.mts'
import { createListDevicesSession } from './pair-session.ts'

export const testDriverType = (
  getDriver: () => { type: unknown },
  expectedType: unknown,
): void => {
  describe('type', () => {
    it(`should be ${JSON.stringify(expectedType)}`, () => {
      expect(getDriver().type).toBe(expectedType)
    })
  })
}

export const testTagMappings = (
  getDriver: () => object,
  mappings: Record<string, unknown>,
): void => {
  describe('tag mappings', () => {
    it.each(Object.entries(mappings))(
      'should use the correct %s mapping',
      (name, expected) => {
        expect(
          (getDriver() as { tagMappings: Record<string, unknown> }).tagMappings[
            name
          ],
        ).toBe(expected)
      },
    )
  })
}

const createShowViewSession = (
  showViewMock: ReturnType<typeof vi.fn>,
  viewName: string,
): PairSession =>
  mock<PairSession>({
    setHandler: vi
      .fn<(event: string, handler: (...args: unknown[]) => unknown) => void>()
      .mockImplementation(
        (event: string, handler: (...args: unknown[]) => unknown) => {
          if (event === 'showView') {
            handler(viewName)
          }
        },
      ),
    showView: showViewMock,
  })

const createLoginSession = (
  showViewMock: ReturnType<typeof vi.fn>,
): {
  reference: { loginHandler: (data: unknown) => Promise<unknown> }
  session: PairSession
} => {
  const reference: { loginHandler: (data: unknown) => Promise<unknown> } = {
    loginHandler: vi.fn<() => Promise<void>>().mockResolvedValue(),
  }
  const session = mock<PairSession>({
    setHandler: vi
      .fn<
        (event: string, handler: (data: unknown) => Promise<unknown>) => void
      >()
      .mockImplementation(
        (event: string, handler: (data: unknown) => Promise<unknown>) => {
          if (event === 'login') {
            reference.loginHandler = handler
          }
        },
      ),
    showView: showViewMock,
  })
  return { reference, session }
}

// An account listing no unit at all answers with where its units may
// be, which Homey shows in place of the empty list: both dialects, each
// naming its own account.
export const testEmptyAccountPairing = (
  getDriver: () => { onPair: (session: PairSession) => Promise<void> },
  {
    api,
    isAccountEmptyMock,
    showViewMock,
  }: {
    readonly api: Api
    readonly isAccountEmptyMock: ReturnType<typeof vi.fn>
    readonly showViewMock: ReturnType<
      typeof vi.fn<(view: string) => Promise<void>>
    >
  },
): void => {
  describe('emptied account pairing', () => {
    it('should explain the emptied account instead of listing nothing', async () => {
      isAccountEmptyMock.mockReturnValueOnce(true)
      const { listHandler, session } = createListDevicesSession(showViewMock)
      await getDriver().onPair(session)

      await expect(listHandler()).rejects.toThrow(`pair.accountEmpty.${api}`)
      expect(isAccountEmptyMock).toHaveBeenCalledWith(api)
    })
  })
}

// Refused credentials on a pairing the app judges misdirected (this
// account holds no device in Homey while the OTHER one is signed in and
// lists units): the login handler throws the hint Homey shows in place
// of its generic failure, naming that account's devices. Both dialects,
// each asking about its own account.
export const testRejectedPairingHint = (
  getDriver: () => { onPair: (session: PairSession) => Promise<void> },
  {
    api,
    authenticateMock,
    isPairingMisdirectedMock,
    showViewMock,
  }: {
    readonly api: Api
    readonly authenticateMock: ReturnType<typeof vi.fn>
    readonly isPairingMisdirectedMock: ReturnType<typeof vi.fn>
    readonly showViewMock: ReturnType<
      typeof vi.fn<(view: string) => Promise<void>>
    >
  },
): void => {
  describe('rejected pairing hint', () => {
    it("should name the other account's devices when the pairing is misdirected", async () => {
      authenticateMock.mockRejectedValue(
        new AuthenticationError('invalid credentials'),
      )
      isPairingMisdirectedMock.mockReturnValueOnce(true)
      const { reference, session } = createLoginSession(showViewMock)
      await getDriver().onPair(session)

      await expect(
        reference.loginHandler({ password: 'wrong', username: 'user' }),
      ).rejects.toThrow(`pair.rejected.${api}`)
      expect(isPairingMisdirectedMock).toHaveBeenCalledWith(api)
    })
  })
}

export const testPairing = (
  getDriver: () => { onPair: (session: PairSession) => Promise<void> },
  mocks: {
    authenticateMock: ReturnType<typeof vi.fn>
    isAuthenticatedMock: ReturnType<typeof vi.fn>
    setHandlerMock: ReturnType<typeof vi.fn>
    showViewMock: ReturnType<typeof vi.fn>
  },
): void => {
  const {
    authenticateMock,
    isAuthenticatedMock,
    setHandlerMock,
    showViewMock,
  } = mocks

  describe('pairing', () => {
    it('should set handlers on the session', async () => {
      const session = mock<PairSession>({
        setHandler: setHandlerMock,
        showView: showViewMock,
      })
      await getDriver().onPair(session)

      expect(setHandlerMock).toHaveBeenCalledWith(
        'showView',
        expect.any(Function),
      )
      expect(setHandlerMock).toHaveBeenCalledWith('login', expect.any(Function))
      expect(setHandlerMock).toHaveBeenCalledWith(
        'list_devices',
        expect.any(Function),
      )
    })

    it('should show list_devices when authenticated on loading view', async () => {
      isAuthenticatedMock.mockReturnValue(true)
      const session = createShowViewSession(showViewMock, 'loading')
      await getDriver().onPair(session)

      expect(showViewMock).toHaveBeenCalledWith('list_devices')
    })

    it('should show login when not authenticated on loading view', async () => {
      isAuthenticatedMock.mockReturnValue(false)
      const session = createShowViewSession(showViewMock, 'loading')
      await getDriver().onPair(session)

      expect(showViewMock).toHaveBeenCalledWith('login')
    })

    it('should do nothing when showView is called with a non-loading view', async () => {
      const session = createShowViewSession(showViewMock, 'other')
      await getDriver().onPair(session)

      expect(showViewMock).not.toHaveBeenCalled()
    })

    it('should invoke authenticate via the login handler', async () => {
      authenticateMock.mockResolvedValue(true)
      const { reference, session } = createLoginSession(showViewMock)
      await getDriver().onPair(session)
      const result = await reference.loginHandler({
        password: 'pass',
        username: 'user',
      })

      expect(result).toBe(true)
      expect(authenticateMock).toHaveBeenCalledWith({
        password: 'pass',
        username: 'user',
      })
    })

    it('should return false when authenticate throws AuthenticationError', async () => {
      authenticateMock.mockRejectedValue(
        new AuthenticationError('invalid credentials'),
      )
      const { reference, session } = createLoginSession(showViewMock)
      await getDriver().onPair(session)
      const result = await reference.loginHandler({
        password: 'wrong',
        username: 'user',
      })

      expect(result).toBe(false)
    })

    // Homey words `false` as wrong credentials: a sign-in nobody judged
    // throws what the wizard shows instead.
    it.each([
      {
        error: new AuthenticationThrottledError('blocked'),
        label: 'MELCloud blocks sign-ins for a while',
        reason: 'settings.authenticate.throttled',
      },
      {
        error: new Error('network down'),
        label: 'MELCloud does not answer',
        reason: 'settings.authenticate.unanswered',
      },
    ])('should say so in the wizard when $label', async ({ error, reason }) => {
      authenticateMock.mockRejectedValue(error)
      const { reference, session } = createLoginSession(showViewMock)
      await getDriver().onPair(session)

      await expect(
        reference.loginHandler({ password: 'pass', username: 'user' }),
      ).rejects.toThrow(reason)
    })

    // The library enforces a registry sync AFTER the server accepted
    // the credentials and wraps that failure as `RegistrySyncError`.
    // Pairing follows the TYPE, not the session — an account that IS
    // signed in reaches its device list.
    it('should pair through a registry sync failure on an accepted sign-in', async () => {
      authenticateMock.mockRejectedValue(
        new RegistrySyncError(
          'Signed in, but the registry could not be verified',
          { cause: new Error('registry sync down') },
        ),
      )
      const { reference, session } = createLoginSession(showViewMock)
      await getDriver().onPair(session)

      await expect(
        reference.loginHandler({ password: 'pass', username: 'user' }),
      ).resolves.toBe(true)
    })

    // The retired heuristic's confirmed false positive: a transport
    // failure during the sign-in round-trip over a PRE-EXISTING live
    // session read "signed in, stale list" while the new credentials
    // were never accepted. It is a LOGIN FAILURE, and the session is
    // never consulted.
    it('should fail the login on a transport failure over a pre-existing live session', async () => {
      authenticateMock.mockRejectedValue(new Error('transport down'))
      isAuthenticatedMock.mockReturnValue(true)
      const { reference, session } = createLoginSession(showViewMock)
      await getDriver().onPair(session)

      await expect(
        reference.loginHandler({ password: 'pass', username: 'user' }),
      ).rejects.toThrow('settings.authenticate.unanswered')
      expect(isAuthenticatedMock).not.toHaveBeenCalled()
    })

    it('should never pair through a credential rejection', async () => {
      authenticateMock.mockRejectedValue(
        new AuthenticationError('invalid credentials'),
      )
      isAuthenticatedMock.mockReturnValue(true)
      const { reference, session } = createLoginSession(showViewMock)
      await getDriver().onPair(session)

      await expect(
        reference.loginHandler({ password: 'wrong', username: 'user' }),
      ).resolves.toBe(false)
    })
  })
}

// A sign-in from the pairing or repair wizard replaces the account's
// session: the listing it last gave is forgotten before the sign-in
// begins, so that nothing reads it as the new session's while that
// sign-in's own listing has not landed.
export const testSignInForgetsListing = (
  getDriver: () => {
    onPair: (session: PairSession) => Promise<void>
    onRepair: (session: PairSession) => Promise<void>
  },
  {
    api,
    authenticateMock,
    forgetListingMock,
  }: {
    readonly api: Api
    readonly authenticateMock: ReturnType<typeof vi.fn>
    readonly forgetListingMock: ReturnType<typeof vi.fn>
  },
): void => {
  describe('sign-in from a wizard', () => {
    it.each(['onPair', 'onRepair'] as const)(
      'should forget the listing before the sign-in of %s',
      async (wizard) => {
        authenticateMock.mockResolvedValue(true)
        const { reference, session } = createLoginSession(vi.fn())
        await getDriver()[wizard](session)

        await reference.loginHandler({ password: 'pass', username: 'user' })

        expect(forgetListingMock).toHaveBeenCalledWith(api)
        expect(forgetListingMock.mock.invocationCallOrder[0]).toBeLessThan(
          authenticateMock.mock.invocationCallOrder[0] ?? 0,
        )
      },
    )
  })
}

export const testRepairing = (
  getDriver: () => { onRepair: (session: PairSession) => Promise<void> },
  mocks: {
    authenticateMock: ReturnType<typeof vi.fn>
    setHandlerMock: ReturnType<typeof vi.fn>
  },
): void => {
  const { authenticateMock, setHandlerMock } = mocks

  describe('repairing', () => {
    it('should set login handler on the session', async () => {
      const session = mock<PairSession>({ setHandler: setHandlerMock })
      await getDriver().onRepair(session)

      expect(setHandlerMock).toHaveBeenCalledWith('login', expect.any(Function))
    })

    it('should invoke authenticate via the repair login handler', async () => {
      authenticateMock.mockResolvedValue(true)
      const { reference, session } = createLoginSession(vi.fn())
      await getDriver().onRepair(session)
      const result = await reference.loginHandler({
        password: 'pass',
        username: 'user',
      })

      expect(result).toBe(true)
      expect(authenticateMock).toHaveBeenCalledWith({
        password: 'pass',
        username: 'user',
      })
    })

    // The device under repair is this account's, which the app's
    // predicate reads as an account in use: a refused credential fails
    // plainly, never with the wrong-driver hint.
    it('should fail a refused repair credential plainly', async () => {
      authenticateMock.mockRejectedValue(
        new AuthenticationError('invalid credentials'),
      )
      const { reference, session } = createLoginSession(vi.fn())
      await getDriver().onRepair(session)

      await expect(
        reference.loginHandler({ password: 'wrong', username: 'user' }),
      ).resolves.toBe(false)
    })
  })
}
