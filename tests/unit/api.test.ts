import type { DriverSetting } from '@olivierzal/homey-kit/manifest'
import type * as Classic from '@olivierzal/melcloud-api/classic'
import type * as Home from '@olivierzal/melcloud-api/home'
import type { Homey } from 'homey'
import { mock } from '@olivierzal/homey-kit/testing'
import {
  type HolidayModeState,
  type HolidayModeUpdate,
  type HomeBuildingZone,
  type HomeDeviceZone,
  type LoginCredentials,
  type ProtectionState,
  AuthenticationError,
  AuthenticationThrottledError,
  HttpError,
  RegistrySyncError,
} from '@olivierzal/melcloud-api'
import { describe, expect, it, vi } from 'vitest'

import type { DeviceSettings, Settings } from '../../types/device-settings.mts'
import type {
  ErrorLogQueryParams,
  FormattedErrorLog,
} from '../../types/error-log.mts'
import { locales } from '../locales.ts'
import api from '../../api.mts'

const mockGetBuildings =
  vi.fn<(type?: Classic.DeviceType) => Classic.BuildingZone[]>()

const mockEnsureClassicAuthenticated = vi.fn<() => Promise<boolean>>()
const mockEnsureHomeAuthenticated = vi.fn<() => Promise<boolean>>()
const mockGetHomeBuildings = vi.fn<Home.Registry['getBuildings']>()
const mockClassicAuthenticate = vi.fn<() => Promise<void>>()
const mockHomeAuthenticate = vi.fn<() => Promise<void>>()
const mockClassicIsAuthenticated = vi.fn<() => boolean>()
const mockHomeIsAuthenticated = vi.fn<() => boolean>()
const mockClassicLogOut = vi.fn<() => void>()
const mockHomeLogOut = vi.fn<() => void>()
const mockIsAccountEmpty = vi.fn<(api: string) => boolean>(() => false)
const mockForgetListing = vi.fn<(api: string) => void>()

const mockApp = {
  classicApi: {
    authenticate: mockClassicAuthenticate,
    ensureAuthenticated: mockEnsureClassicAuthenticated,
    isAuthenticated: mockClassicIsAuthenticated,
    logOut: mockClassicLogOut,
  },
  error: vi.fn<(...args: readonly unknown[]) => void>(),
  forgetListing: mockForgetListing,
  getClassicBuildings: mockGetBuildings,
  getDeviceSettings: vi.fn<() => DeviceSettings>(),
  getDriverSettings: vi.fn<() => Partial<Record<string, DriverSetting[]>>>(),
  getErrorLog: vi.fn<() => Promise<FormattedErrorLog>>(),
  getHomeTargets: vi.fn<() => (HomeBuildingZone | HomeDeviceZone)[]>(),
  getTargetFrostProtection: vi.fn<() => Promise<ProtectionState | null>>(),
  getTargetHolidayMode: vi.fn<() => Promise<HolidayModeState | null>>(),
  getTargetOverheatProtection: vi.fn<() => Promise<ProtectionState | null>>(),
  homeApi: {
    authenticate: mockHomeAuthenticate,
    ensureAuthenticated: mockEnsureHomeAuthenticated,
    isAuthenticated: mockHomeIsAuthenticated,
    logOut: mockHomeLogOut,
    registry: { getBuildings: mockGetHomeBuildings },
  },
  isAccountEmpty: mockIsAccountEmpty,
  log: vi.fn<(...args: readonly unknown[]) => void>(),
  updateDeviceSettings: vi.fn<() => Promise<void>>(),
  updateTargetFrostProtection: vi.fn<() => Promise<void>>(),
  updateTargetHolidayMode: vi.fn<() => Promise<void>>(),
  updateTargetOverheatProtection: vi.fn<() => Promise<void>>(),
}

const mockI18n = { getLanguage: vi.fn<() => string>() }

const mockTranslate = vi.fn<(key: string, tags?: object) => string>(
  (key) => key,
)

const homey = mock<Homey>({ __: mockTranslate, app: mockApp, i18n: mockI18n })

describe('api', () => {
  describe('building retrieval', () => {
    it('should delegate to app.getClassicBuildings', () => {
      const buildings = [
        mock<Classic.BuildingZone>({ id: 1, name: 'ClassicBuilding 1' }),
      ]
      mockGetBuildings.mockReturnValue(buildings)

      const result = api.getClassicBuildings({ homey })

      expect(result).toBe(buildings)
      expect(mockGetBuildings).toHaveBeenCalledTimes(1)
    })
  })

  describe('device groups retrieval', () => {
    it('should flatten both dialects into named groups sorted by name', () => {
      mockGetBuildings.mockReturnValue([
        mock<Classic.BuildingZone>({
          areas: [mock<Classic.AreaZone>({ devices: [{ id: 3 }] })],
          devices: [{ id: 1 }, { id: 2 }],
          floors: [
            mock<Classic.FloorZone>({
              areas: [mock<Classic.AreaZone>({ devices: [{ id: 5 }] })],
              devices: [{ id: 4 }],
            }),
          ],
          name: 'Ma maison',
        }),
        mock<Classic.BuildingZone>({
          areas: [],
          devices: [],
          floors: [],
          name: 'Bâtiment vide',
        }),
      ])
      // The registry merges a mixed building's connection types itself.
      mockGetHomeBuildings.mockReturnValue([
        {
          devices: [
            mock<Home.Device>({ id: 'uuid-1' }),
            mock<Home.Device>({ id: 'uuid-2' }),
          ],
          id: 'home-building-1',
          name: 'Appartement',
        },
      ])

      expect(api.getDeviceGroups({ homey })).toStrictEqual([
        { deviceIds: ['uuid-1', 'uuid-2'], name: 'Appartement' },
        { deviceIds: ['1', '2', '3', '4', '5'], name: 'Ma maison' },
      ])
    })

    it('should serve Home groups from the registry without a wire call', () => {
      mockGetBuildings.mockReturnValue([])
      mockGetHomeBuildings.mockReturnValue([
        {
          devices: [mock<Home.Device>({ id: 'uuid-1' })],
          id: 'home-building-1',
          name: 'Appartement',
        },
      ])

      expect(api.getDeviceGroups({ homey })).toStrictEqual([
        { deviceIds: ['uuid-1'], name: 'Appartement' },
      ])
      expect(mockEnsureHomeAuthenticated).not.toHaveBeenCalled()
    })

    it('should return no groups when both dialects are empty', () => {
      mockGetBuildings.mockReturnValue([])
      mockGetHomeBuildings.mockReturnValue([])

      expect(api.getDeviceGroups({ homey })).toStrictEqual([])
    })
  })

  describe('device settings retrieval', () => {
    it('should delegate to app.getDeviceSettings', () => {
      const deviceSettings = mock<DeviceSettings>()
      mockApp.getDeviceSettings.mockReturnValue(deviceSettings)

      const result = api.getDeviceSettings({ homey })

      expect(result).toBe(deviceSettings)
      expect(mockApp.getDeviceSettings).toHaveBeenCalledTimes(1)
    })
  })

  describe('driver settings retrieval', () => {
    it('should delegate to app.getDriverSettings', () => {
      const driverSettings = mock<Partial<Record<string, DriverSetting[]>>>()
      mockApp.getDriverSettings.mockReturnValue(driverSettings)

      const result = api.getDriverSettings({ homey })

      expect(result).toBe(driverSettings)
      expect(mockApp.getDriverSettings).toHaveBeenCalledTimes(1)
    })
  })

  describe('error retrieval', () => {
    it('should parse numeric query params before delegating to app.getErrorLog', async () => {
      const errorLog = mock<FormattedErrorLog>()
      const query = mock<ErrorLogQueryParams>({
        from: '2026-01-01',
        period: '7',
        to: '2026-01-31',
      })
      mockApp.getErrorLog.mockResolvedValue(errorLog)

      const result = await api.getErrorLog({ homey, query })

      expect(result).toBe(errorLog)
      expect(mockApp.getErrorLog).toHaveBeenCalledWith({
        from: '2026-01-01',
        period: 7,
        to: '2026-01-31',
      })
    })

    it('should omit missing numeric query params', async () => {
      const errorLog = mock<FormattedErrorLog>()
      mockApp.getErrorLog.mockResolvedValue(errorLog)

      await api.getErrorLog({
        homey,
        query: mock<Partial<ErrorLogQueryParams>>(),
      })

      expect(mockApp.getErrorLog).toHaveBeenCalledWith({})
    })

    // A period that is no count of days never reaches the app: an empty
    // string, a word and an infinity are each refused by name.
    it.each(['', 'abc', 'Infinity'])(
      'should throw on the period "%s"',
      async (period) => {
        await expect(
          api.getErrorLog({
            homey,
            query: mock<Partial<ErrorLogQueryParams>>({ period }),
          }),
        ).rejects.toThrow(
          `period: expected non-negative integer, got ${period}`,
        )
        expect(mockApp.getErrorLog).not.toHaveBeenCalled()
      },
    )
  })

  describe('home targets retrieval', () => {
    it('should delegate to app.getHomeTargets', () => {
      const targets = [mock<HomeBuildingZone>({ id: 'b1' })]
      mockApp.getHomeTargets.mockReturnValue(targets)

      expect(api.getHomeTargets({ homey })).toBe(targets)
    })
  })

  describe('target settings retrieval', () => {
    it.each([
      'getTargetFrostProtection',
      'getTargetHolidayMode',
      'getTargetOverheatProtection',
    ] as const)('should delegate %s with the raw targetId', async (handler) => {
      const value = mock<HolidayModeState & ProtectionState>()
      mockApp[handler].mockResolvedValue(value)

      const result = await api[handler]({
        homey,
        params: { targetId: 'homeDevices_guid-1' },
      })

      expect(result).toBe(value)
      expect(mockApp[handler]).toHaveBeenCalledWith('homeDevices_guid-1')
    })
  })

  describe('target settings update', () => {
    it.each([
      'updateTargetFrostProtection',
      'updateTargetOverheatProtection',
    ] as const)(
      'should delegate %s with targetId and body',
      async (handler) => {
        const body = { isEnabled: true, max: 16, min: 4 }
        mockApp[handler].mockResolvedValue()

        await api[handler]({ body, homey, params: { targetId: 'buildings_1' } })

        expect(mockApp[handler]).toHaveBeenCalledWith('buildings_1', body)
      },
    )

    it('should delegate updateTargetHolidayMode with targetId and body', async () => {
      const body = mock<HolidayModeUpdate>()
      mockApp.updateTargetHolidayMode.mockResolvedValue()

      await api.updateTargetHolidayMode({
        body,
        homey,
        params: { targetId: 'homeBuildings_b1' },
      })

      expect(mockApp.updateTargetHolidayMode).toHaveBeenCalledWith(
        'homeBuildings_b1',
        body,
      )
    })
  })

  describe('webview boot logging', () => {
    it('should log the boot failure body via app.error', () => {
      api.logWebviewBoot({ body: { message: 'boom' }, homey })

      expect(mockApp.error).toHaveBeenCalledTimes(1)
    })
  })

  describe('language retrieval', () => {
    it('should return the language from i18n', () => {
      mockI18n.getLanguage.mockReturnValue('en')

      const result = api.getLanguage({ homey })

      expect(result).toBe('en')
      expect(mockI18n.getLanguage).toHaveBeenCalledTimes(1)
    })
  })

  describe('authentication', () => {
    it.each([
      { authenticate: mockClassicAuthenticate, service: 'classic' },
      { authenticate: mockHomeAuthenticate, service: 'home' },
    ])(
      'should forget the $service listing before signing in',
      async ({ authenticate, service }) => {
        authenticate.mockResolvedValue()

        await api.authenticate({
          body: { password: 'pass', username: 'user' },
          homey,
          params: { api: service },
        })

        expect(mockForgetListing).toHaveBeenCalledWith(service)
        expect(mockForgetListing.mock.invocationCallOrder[0]).toBeLessThan(
          authenticate.mock.invocationCallOrder[0] ?? 0,
        )
      },
    )

    it('should delegate the classic login to app.classicApi.authenticate', async () => {
      const credentials = mock<LoginCredentials>({
        password: 'pass',
        username: 'user',
      })
      mockClassicAuthenticate.mockResolvedValue()

      const result = await api.authenticate({
        body: credentials,
        homey,
        params: { api: 'classic' },
      })

      expect(result).toStrictEqual({
        isAccountEmpty: false,
        isDeviceListStale: false,
      })
      expect(mockClassicAuthenticate).toHaveBeenCalledWith(credentials)
      expect(mockHomeAuthenticate).not.toHaveBeenCalled()
    })

    // The sign-in awaited its enforced sync, so the registry answers for
    // the account: one that lists no unit at all says so to the page.
    it('should report an account that lists no unit once signed in', async () => {
      mockHomeAuthenticate.mockResolvedValue()
      mockIsAccountEmpty.mockReturnValueOnce(true)

      await expect(
        api.authenticate({
          body: mock<LoginCredentials>(),
          homey,
          params: { api: 'home' },
        }),
      ).resolves.toStrictEqual({
        isAccountEmpty: true,
        isDeviceListStale: false,
      })
      expect(mockIsAccountEmpty).toHaveBeenCalledWith('home')
    })

    it('should delegate the home login to app.homeApi.authenticate', async () => {
      mockHomeAuthenticate.mockResolvedValue()
      const body = mock<LoginCredentials>()

      await api.authenticate({ body, homey, params: { api: 'home' } })

      expect(mockHomeAuthenticate).toHaveBeenCalledWith(body)
      expect(mockClassicAuthenticate).not.toHaveBeenCalled()
    })

    it('should reject an unknown API id before touching any client', async () => {
      await expect(
        api.authenticate({
          body: mock<LoginCredentials>(),
          homey,
          params: { api: 'legacy' },
        }),
      ).rejects.toThrow('Invalid API: legacy')
      expect(mockClassicAuthenticate).not.toHaveBeenCalled()
      expect(mockHomeAuthenticate).not.toHaveBeenCalled()
    })
  })

  describe('login failure classification', () => {
    // The rejection is keyed per API so the message can say how to
    // switch: the selector defaults to Classic until an account is
    // saved, and a MELCloud Home account left on it must be sent to
    // Home (#1699), the Home leg to Classic.
    it.each([
      {
        authenticateMock: mockClassicAuthenticate,
        name: 'MELCloud Classic',
        service: 'classic',
      },
      {
        authenticateMock: mockHomeAuthenticate,
        name: 'MELCloud Home',
        service: 'home',
      },
    ])(
      'translates a $service credential rejection into its own localized reason',
      async ({ authenticateMock, name, service }) => {
        authenticateMock.mockRejectedValueOnce(
          new AuthenticationError(`${name} rejected the credentials`),
        )

        await expect(
          api.authenticate({
            body: mock<LoginCredentials>(),
            homey,
            params: { api: service },
          }),
        ).rejects.toThrow(`settings.authenticate.rejected.${service}`)
        expect(mockTranslate).toHaveBeenCalledWith(
          `settings.authenticate.rejected.${service}`,
          { name },
        )
      },
    )

    // The hints name the API selector's option labels, which are
    // language-neutral by design (settings/index.html), so every locale
    // must spell them verbatim — and the Home leg must name the two
    // sign-in providers whose accounts carry no usable password.
    it.each(Object.entries(locales))(
      'keeps the %s rejection hints on the verbatim switch targets',
      (_locale, { settings }) => {
        const { classic, home } = settings.authenticate.rejected

        expect(classic).toContain('__name__')
        expect(classic).toContain('Home')
        expect(home).toContain('__name__')
        expect(home).toContain('Classic')
        expect(home).toContain('Apple')
        expect(home).toContain('Google')
      },
    )

    // Each points to where its account signs in by hand: a user sure of
    // the password can tell the app's fault from the account's.
    it.each(Object.entries(locales))(
      'sends a refused %s user to the site of that account',
      (_locale, { settings }) => {
        const { classic, home } = settings.authenticate.rejected

        expect(classic).toContain('app.melcloud.com')
        expect(classic).not.toContain('melcloudhome.com')
        expect(home).toContain('melcloudhome.com')
        expect(home).not.toContain('app.melcloud.com')
      },
    )

    it('translates the login throttle into its localized reason', async () => {
      mockHomeAuthenticate.mockRejectedValueOnce(
        new AuthenticationThrottledError('blocked'),
      )

      await expect(
        api.authenticate({
          body: mock<LoginCredentials>(),
          homey,
          params: { api: 'home' },
        }),
      ).rejects.toThrow('settings.authenticate.throttled')
      expect(mockTranslate).toHaveBeenCalledWith(
        'settings.authenticate.throttled',
        { name: 'MELCloud Home' },
      )
    })
  })

  // Nobody judged the credentials: a network down, a server down. The
  // user reads so, in their language; the library's own line keeps the
  // technical reason for a report.
  describe('unanswered sign-in', () => {
    it.each([
      { error: new TypeError('fetch failed'), label: 'a transport failure' },
      {
        error: new HttpError('Request failed with status 503', {
          response: { data: '', headers: {}, status: 503 },
        }),
        label: 'a server error',
      },
    ])('says that nothing was refused on $label', async ({ error }) => {
      mockHomeAuthenticate.mockRejectedValueOnce(error)

      await expect(
        api.authenticate({
          body: mock<LoginCredentials>(),
          homey,
          params: { api: 'home' },
        }),
      ).rejects.toThrow('settings.authenticate.unanswered')
      expect(mockTranslate).toHaveBeenCalledWith(
        'settings.authenticate.unanswered',
        { name: 'MELCloud Home' },
      )
    })
  })

  // The library enforces a registry sync AFTER the server accepted the
  // credentials and wraps that failure as `RegistrySyncError`: the TYPE
  // is the arbiter, and such a rejection reports a stale device list,
  // never a login failure. The session is never consulted — it reads
  // "signed in" on a transport failure over a pre-existing live one.
  describe('accepted sign-in whose registry sync failed', () => {
    it.each([
      { authenticateMock: mockClassicAuthenticate, service: 'classic' },
      { authenticateMock: mockHomeAuthenticate, service: 'home' },
    ])(
      'should answer a stale device list on $service rather than reject',
      async ({ authenticateMock, service }) => {
        authenticateMock.mockRejectedValueOnce(
          new RegistrySyncError(
            'Signed in, but the registry could not be verified',
            { cause: new Error('registry sync down') },
          ),
        )

        await expect(
          api.authenticate({
            body: mock<LoginCredentials>(),
            homey,
            params: { api: service },
          }),
        ).resolves.toStrictEqual({
          isAccountEmpty: false,
          isDeviceListStale: true,
        })
        expect(mockTranslate).not.toHaveBeenCalled()
      },
    )

    it('should report a login failure on a transport failure over a pre-existing live session', async () => {
      mockClassicAuthenticate.mockRejectedValueOnce(new Error('transport down'))
      mockClassicIsAuthenticated.mockReturnValue(true)

      await expect(
        api.authenticate({
          body: mock<LoginCredentials>(),
          homey,
          params: { api: 'classic' },
        }),
      ).rejects.toThrow('settings.authenticate.unanswered')
      expect(mockClassicIsAuthenticated).not.toHaveBeenCalled()
    })

    it('should never rescue a credential rejection over a live session', async () => {
      mockHomeAuthenticate.mockRejectedValueOnce(
        new AuthenticationError('MELCloud Home rejected the credentials'),
      )
      mockHomeIsAuthenticated.mockReturnValue(true)

      await expect(
        api.authenticate({
          body: mock<LoginCredentials>(),
          homey,
          params: { api: 'home' },
        }),
      ).rejects.toThrow('settings.authenticate.rejected.home')
      expect(mockHomeIsAuthenticated).not.toHaveBeenCalled()
    })
  })

  describe('empty-account retrieval', () => {
    it.each(['classic', 'home'] as const)(
      'should answer whether the %s account lists no unit',
      (service) => {
        mockIsAccountEmpty.mockReturnValueOnce(true)

        expect(api.isAccountEmpty({ homey, params: { api: service } })).toBe(
          true,
        )
        expect(mockIsAccountEmpty).toHaveBeenCalledWith(service)
      },
    )

    it('should refuse a path naming no API', () => {
      expect(() =>
        api.isAccountEmpty({ homey, params: { api: 'other' } }),
      ).toThrow('Invalid API: other')
    })
  })

  describe('logout', () => {
    it.each([
      { logOut: mockClassicLogOut, service: 'classic' },
      { logOut: mockHomeLogOut, service: 'home' },
    ])(
      'should forget the $service listing as the session ends',
      ({ logOut, service }) => {
        api.logOut({ homey, params: { api: service } })

        expect(mockForgetListing).toHaveBeenCalledWith(service)
        expect(mockForgetListing.mock.invocationCallOrder[0]).toBeLessThan(
          logOut.mock.invocationCallOrder[0] ?? 0,
        )
      },
    )

    it('should delegate the Classic logout to app.classicApi.logOut', () => {
      api.logOut({ homey, params: { api: 'classic' } })

      expect(mockClassicLogOut).toHaveBeenCalledTimes(1)
      expect(mockHomeLogOut).not.toHaveBeenCalled()
    })

    it('should delegate the Home logout to app.homeApi.logOut', () => {
      api.logOut({ homey, params: { api: 'home' } })

      expect(mockHomeLogOut).toHaveBeenCalledTimes(1)
      expect(mockClassicLogOut).not.toHaveBeenCalled()
    })
  })

  describe('session retrieval', () => {
    it('should delegate the classic probe to app.classicApi.ensureAuthenticated', async () => {
      mockEnsureClassicAuthenticated.mockResolvedValue(true)

      await expect(
        api.isAuthenticated({ homey, params: { api: 'classic' } }),
      ).resolves.toBe(true)
      expect(mockEnsureClassicAuthenticated).toHaveBeenCalledTimes(1)
    })

    it('should delegate the home lazy self-heal to the SDK contract', async () => {
      mockEnsureHomeAuthenticated.mockResolvedValue(true)

      await expect(
        api.isAuthenticated({ homey, params: { api: 'home' } }),
      ).resolves.toBe(true)
      expect(mockEnsureHomeAuthenticated).toHaveBeenCalledTimes(1)
    })

    it('should return false when the SDK cannot restore the session', async () => {
      mockEnsureHomeAuthenticated.mockResolvedValue(false)

      await expect(
        api.isAuthenticated({ homey, params: { api: 'home' } }),
      ).resolves.toBe(false)
    })
  })

  describe('device settings update', () => {
    it('should delegate to app.updateDeviceSettings with body and driverId', async () => {
      const body = mock<Settings>({ always_on: true })
      mockApp.updateDeviceSettings.mockResolvedValue()

      await api.updateDeviceSettings({
        body,
        homey,
        query: { driverId: 'melcloud' },
      })

      expect(mockApp.updateDeviceSettings).toHaveBeenCalledWith({
        driverId: 'melcloud',
        settings: body,
      })
    })

    it('should pass undefined driverId', async () => {
      const body = mock<Settings>()
      mockApp.updateDeviceSettings.mockResolvedValue()

      await api.updateDeviceSettings({ body, homey, query: {} })

      expect(mockApp.updateDeviceSettings).toHaveBeenCalledWith({
        driverId: undefined,
        settings: body,
      })
    })
  })

  describe('webview hashes', () => {
    it('should serve the packaged manifest map', async () => {
      // A dev suite run packages no manifest: the empty map is the
      // documented fresh-by-default answer.
      await expect(api.getWebviewHashes({ homey })).resolves.toStrictEqual({})
    })
  })
})
