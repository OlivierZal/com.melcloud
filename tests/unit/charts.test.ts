// @vitest-environment happy-dom
// @vitest-environment-options {"settings": {"disableJavaScriptFileLoading": true, "handleDisabledFileLoadingAsSuccess": true, "navigation": {"disableMainFrameNavigation": true}}}

import { readFileSync } from 'node:fs'

import type * as ChartJs from 'chart.js'
import type { ChartConfiguration, Plugin as ChartPlugin } from 'chart.js'
import { getDiv, getSelect } from '@olivierzal/homey-kit/dom'
import { mock, settleDetached } from '@olivierzal/homey-kit/testing'
import { Temporal } from 'temporal-polyfill'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { Homey } from '../../public/widget.mts'
import type { ChartsWidgetSettings } from '../../types/widgets.mts'
import { ChartArcElement } from '../chart-arc.ts'
import { stubRandomUint32, UINT32_RANGE } from '../random.ts'

// ── Chart.js stand-in ──
// The real library needs a painting canvas happy-dom does not provide.
// The fake records every construction, exposes the instance API the
// widget drives, and lets a test run the widget's own plugins against a
// recording 2D context.

interface FakeContext {
  readonly fillRect: ReturnType<typeof vi.fn<() => void>>
  fillStyle: string
  readonly fillText: ReturnType<typeof vi.fn<() => void>>
  font: string
  readonly restore: ReturnType<typeof vi.fn<() => void>>
  readonly save: ReturnType<typeof vi.fn<() => void>>
  textAlign: string
  textBaseline: string
}

const createContext = (): FakeContext => ({
  fillRect: vi.fn<() => void>(),
  fillStyle: '',
  fillText: vi.fn<() => void>(),
  font: '',
  restore: vi.fn<() => void>(),
  save: vi.fn<() => void>(),
  textAlign: '',
  textBaseline: '',
})

class FakeChart {
  // Indexed so the shared `mock` helper accepts the instance itself:
  // the plugins look their bands up by chart identity, so a spread
  // copy would silently lose them.
  readonly [key: string]: unknown

  public static readonly defaults = { font: { family: '' } }

  public static readonly instances: FakeChart[] = []

  public static readonly register = vi.fn<() => void>()

  public readonly chartArea = { bottom: 100, left: 0, right: 200, top: 0 }

  public readonly config: ChartConfiguration

  public readonly ctx = createContext()

  public data: ChartConfiguration['data']

  public readonly destroy = vi.fn<() => void>()

  public readonly hiddenDatasets = new Set<number>()

  public readonly hiddenPoints = new Set<number>()

  public readonly meta: { data: ChartArcElement[] } = { data: [] }

  public options: ChartConfiguration['options']

  public readonly scales: Record<
    string,
    { getPixelForValue: (value: number) => number } | undefined
  > = { xAxis: { getPixelForValue: (value: number): number => value * 10 } }

  public readonly toggled: number[] = []

  public readonly update = vi.fn<() => void>()

  public constructor(_canvas: HTMLCanvasElement, config: ChartConfiguration) {
    this.config = config
    this.data = config.data
    this.options = config.options
    FakeChart.instances.push(this)
  }

  public readonly getDatasetMeta = (): { data: ChartArcElement[] } => this.meta

  public readonly getDataVisibility = (index: number): boolean =>
    !this.hiddenPoints.has(index)

  public readonly isDatasetVisible = (index: number): boolean =>
    !this.hiddenDatasets.has(index)

  public readonly toggleDataVisibility = (index: number): void => {
    this.toggled.push(index)
    if (this.hiddenPoints.has(index)) {
      this.hiddenPoints.delete(index)
      return
    }
    this.hiddenPoints.add(index)
  }
}

vi.mock(import('chart.js'), () =>
  mock<typeof ChartJs>({
    ArcElement: ChartArcElement,
    BarController: {},
    BarElement: {},
    CategoryScale: {},
    Chart: FakeChart,
    Legend: {},
    LinearScale: {},
    LineController: {},
    LineElement: {},
    PieController: {},
    PointElement: {},
    Title: {},
    Tooltip: {},
  }),
)

const { start } = await import('../../widgets/charts/public/index.mts')

// ── Page ──

const chartsHtml = readFileSync('widgets/charts/public/index.html', 'utf8')

const loadChartsPage = (): void => {
  const parser = new DOMParser()
  const parsed = parser.parseFromString(chartsHtml, 'text/html')
  document.head.replaceChildren(...parsed.head.children)
  document.body.replaceChildren(...parsed.body.children)
}

// ── Fixtures ──

const device = (
  id: number | string,
  name: string,
  {
    deviceType = 'ata',
    model = 'devices',
  }: { deviceType?: string; model?: string } = {},
): unknown => ({ deviceType, id, level: 1, model, name })

const lineOptions = (
  overrides: Record<string, unknown> = {},
): Record<string, unknown> => ({
  from: '2026-07-01',
  labels: ['Mon', 'Tue', 'Wed'],
  series: [{ data: [1, 2, 3], name: 'RoomTemperature' }],
  to: '2026-07-03',
  unit: '°C',
  ...overrides,
})

const pieOptions = (
  overrides: Record<string, unknown> = {},
): Record<string, unknown> => ({
  from: '2026-07-01',
  labels: ['Heating', 'HotWater'],
  series: [3, 1],
  to: '2026-07-03',
  ...overrides,
})

// The one merged listing arrives app-sorted; the widget derives every
// per-chart line-up from the `deviceType`/`model` tags.
const defaultRoutes = (): Record<string, unknown> => ({
  'GET /devices': [
    device('h1', 'Attic', { deviceType: 'atw', model: 'homeDevices' }),
    device(11, 'Bedroom'),
    device(12, 'Kitchen', { deviceType: 'atw' }),
  ],
  'GET /language': 'fr',
})

const withLogs = (routes = defaultRoutes()): Record<string, unknown> => ({
  ...routes,
  line: lineOptions(),
  pie: pieOptions(),
})

// ── Widget SDK ──

interface Harness {
  readonly api: ReturnType<
    typeof vi.fn<(method: string, path: string) => Promise<unknown>>
  >
  readonly homey: Homey<ChartsWidgetSettings>
  readonly ready: ReturnType<typeof vi.fn<() => void>>
  readonly setHeight: ReturnType<typeof vi.fn<() => Promise<void>>>
  readonly emit: (event: string) => void
}

const createHarness = (
  options: {
    readonly failures?: Readonly<Record<string, Error>>
    readonly routes?: Record<string, unknown>
    readonly settings?: Partial<ChartsWidgetSettings>
  } = {},
): Harness => {
  const { failures = {}, routes = withLogs(), settings = {} } = options
  const api = vi
    .fn<(method: string, path: string) => Promise<unknown>>()
    .mockImplementation(async (method, path) => {
      await Promise.resolve()
      const key = `${method} ${path}`
      const failure = failures[key]
      if (failure !== undefined) {
        throw failure
      }
      if (path.includes('/logs/operation-modes')) {
        return routes.pie
      }
      return path.includes('/logs/') ? routes.line : routes[key]
    })
  const ready = vi.fn<() => void>()
  const setHeight = vi.fn<() => Promise<void>>().mockResolvedValue(undefined)
  const listeners = new Map<string, (() => void)[]>()
  return {
    api,
    homey: mock<Homey<ChartsWidgetSettings>>({
      api,
      ready,
      setHeight,
      __: (key: string): string => key,
      getSettings: (): ChartsWidgetSettings =>
        mock<ChartsWidgetSettings>({
          chart: 'temperatures',
          days: 7,
          default_zone: null,
          height: '400',
          ...settings,
        }),
      on: (event: string, listener: () => void): void => {
        listeners.set(event, [...(listeners.get(event) ?? []), listener])
      },
    }),
    ready,
    setHeight,
    emit: (event: string): void => {
      const bucket = listeners.get(event)
      if (bucket === undefined) {
        return
      }
      for (const listener of bucket) {
        listener()
      }
    },
  }
}

// The clock is stubbed through `Temporal.Now`, never `Date`:
// `temporal-polyfill` delegates to a runtime-provided `Temporal`,
// where a faked `Date` would never be read.
const pinZoned = (zoned: string): void => {
  vi.spyOn(Temporal.Now, 'zonedDateTimeISO').mockReturnValue(
    Temporal.ZonedDateTime.from(zoned),
  )
}

const pinClock = (time: string): void => {
  pinZoned(`2026-08-10T${time}[UTC]`)
}

const boot = async (
  options: Parameters<typeof createHarness>[0] = {},
): Promise<Harness> => {
  const harness = createHarness(options)
  await start(harness.homey)
  await settleDetached()
  return harness
}

// Whether the next refresh came a millisecond short of `ms` from now,
// and whether it had come at `ms`.
const awaitRefresh = async (
  { api }: Harness,
  ms: number,
): Promise<{ early: boolean; onTime: boolean }> => {
  const before = api.mock.calls.length
  await vi.advanceTimersByTimeAsync(ms - 1)
  await settleDetached()
  const isEarly = api.mock.calls.length > before
  await vi.advanceTimersByTimeAsync(1)
  await settleDetached()
  return { early: isEarly, onTime: api.mock.calls.length > before }
}

const ON_TIME = { early: false, onTime: true }

// The app's push that what an account lists has changed, and the
// detached work it starts.
const hearAccountUpdate = async (harness: Harness): Promise<void> => {
  harness.emit('accountupdate')
  await settleDetached()
  await settleDetached()
}

const logReads = ({ api }: Harness): string[] =>
  api.mock.calls
    .map(([, path]) => path)
    .filter((path) => path.includes('/logs/'))

const lastChart = (): FakeChart => {
  const chart = FakeChart.instances.at(-1)
  if (chart === undefined) {
    throw new TypeError('No chart was created')
  }
  return chart
}

const optionValues = (select: HTMLSelectElement): string[] =>
  [...select.options].map(({ value }) => value)

const commit = (select: HTMLSelectElement, value: string): void => {
  select.value = value
  select.dispatchEvent(new Event('change', { bubbles: true }))
}

// The hooks read the live chart and its context; everything past that
// is renderer bookkeeping the widget's plugins never touch.
type PluginHook = 'afterDatasetsDraw' | 'beforeDatasetsDraw'

const runPlugin = (id: string, hook: PluginHook, chart: FakeChart): void => {
  // `beforeDatasetsDraw` carries the cancelable flag in its ARGS (its
  // second parameter); `afterDatasetsDraw` takes a bare object there and a
  // trailing `false`. Calling through a union of both demands the
  // intersection, so the args argument comes from the cancelable hook.
  type CancelableArguments = Parameters<
    NonNullable<ChartPlugin['beforeDatasetsDraw']>
  >

  type HookArguments = Parameters<NonNullable<ChartPlugin['afterDatasetsDraw']>>

  // Called through the plugin rather than extracted: the hook keeps its
  // own `this`, as the renderer would give it.
  pluginOf(id)[hook]?.(
    mock<HookArguments[0]>(chart),
    mock<CancelableArguments[1] & HookArguments[1]>({ cancelable: true }),
    // The renderer's own draw options and trailing flag; the widget's
    // plugins never read either.
    mock<HookArguments[2]>(),
    mock<HookArguments[3]>(),
  )
}

const pluginOf = (id: string): ChartPlugin => {
  const plugin = lastChart().config.plugins?.find(
    (candidate) => candidate.id === id,
  )
  if (plugin === undefined) {
    throw new TypeError(`No \`${id}\` plugin on the built config`)
  }
  return plugin
}

describe('charts widget', () => {
  beforeEach(() => {
    sessionStorage.clear()
    loadChartsPage()
    // The Homey design tokens the charts read for their fonts: a
    // numeric weight and a keyword one, the two shapes the reader
    // handles.
    document.documentElement.style.setProperty(
      '--homey-font-weight-regular',
      '400',
    )
    document.documentElement.style.setProperty(
      '--homey-font-weight-bold',
      'bold',
    )
    FakeChart.instances.length = 0
    vi.stubGlobal('reportError', vi.fn())
    // A widget draws its refresh instant when it loads: zero keeps it
    // on five past the hour unless a case draws another.
    stubRandomUint32(0)
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('should boot, populate every picker and draw once', async () => {
    const harness = await boot()

    expect(document.documentElement.lang).toBe('fr')
    expect(optionValues(getSelect('charts'))).toStrictEqual([
      'operation_modes',
      'temperatures',
      'hourly_temperatures',
      'signal',
      'report',
    ])
    expect(optionValues(getSelect('zones'))).toStrictEqual([
      'homeDevices_h1',
      'devices_11',
      'devices_12',
    ])
    expect(getSelect('charts').value).toBe('temperatures')
    expect(FakeChart.instances).toHaveLength(1)
    expect(harness.ready).toHaveBeenCalledTimes(1)
  })

  it('should build nothing without a single device', async () => {
    const harness = await boot({
      routes: withLogs({ 'GET /devices': [], 'GET /language': 'fr' }),
    })

    expect(FakeChart.instances).toHaveLength(0)
    expect(harness.ready).toHaveBeenCalledTimes(1)
  })

  it('should clamp a legacy height up to the smallest offered one', async () => {
    await boot({ settings: { height: '200' } })

    expect(getDiv('chart').style.height).toBe('400px')
  })

  it('should apply the stored default zone and chart', async () => {
    await boot({
      settings: {
        chart: 'signal',
        default_zone: mock<ChartsWidgetSettings['default_zone']>({
          id: 12,
          model: 'devices',
        }),
      },
    })

    expect(getSelect('charts').value).toBe('signal')
    expect(getSelect('zones').value).toBe('devices_12')
  })

  it('should narrow the zone line-up per chart', async () => {
    await boot()
    commit(getSelect('charts'), 'hourly_temperatures')
    await settleDetached()

    // Hourly temperatures are ATW-only, on both sides.
    expect(optionValues(getSelect('zones'))).toStrictEqual([
      'homeDevices_h1',
      'devices_12',
    ])
  })

  it('should hide the day picker on an hourly chart', async () => {
    await boot()

    expect(getSelect('days').hidden).toBe(false)

    commit(getSelect('charts'), 'hourly_temperatures')
    await settleDetached()

    expect(getSelect('days').hidden).toBe(true)
  })

  it('should offer the rolling window except on a classic ATW report', async () => {
    await boot({ settings: { chart: 'report' } })
    commit(getSelect('zones'), 'devices_11')
    await settleDetached()

    expect(optionValues(getSelect('days')).at(0)).toBe('0')

    // The Classic ATW wire never buckets energy under a day.
    commit(getSelect('zones'), 'devices_12')
    await settleDetached()

    expect(optionValues(getSelect('days')).at(0)).not.toBe('0')
  })

  it('should open on the rolling window when it is the stored default', async () => {
    await boot({ settings: { days: 0 } })

    expect(getSelect('days').value).toBe('0')
  })

  it('should fall back to a real day count when the rolling window is gone', async () => {
    await boot({ settings: { chart: 'report', days: 0 } })
    commit(getSelect('zones'), 'devices_12')
    await settleDetached()

    // A default no option can express must not empty the picker: the
    // guarded write leaves the first real day count selected.
    expect(getSelect('days').value).toBe('1')
  })

  it('should keep the day choices within the published bounds', async () => {
    await boot({ settings: { days: 9999 } })

    expect(optionValues(getSelect('days'))).not.toContain('9999')

    const values = optionValues(getSelect('days'))
      .filter((value) => value !== '0')
      .map(Number)

    expect(values.every((days) => days > 0 && days <= 365)).toBe(true)
  })

  it('should fetch the selected chart, zone and day count', async () => {
    const harness = await boot({ settings: { chart: 'report', days: 30 } })
    commit(getSelect('zones'), 'devices_11')
    await settleDetached()
    const path = harness.api.mock.calls.findLast(([, called]) =>
      called.includes('/logs/'),
    )?.[1]

    expect(path).toBe('/targets/devices_11/logs/report?days=30')
  })

  it('should route a home device to its own endpoint', async () => {
    const harness = await boot()
    commit(getSelect('zones'), 'homeDevices_h1')
    await settleDetached()
    const path = harness.api.mock.calls.findLast(([, called]) =>
      called.includes('/logs/'),
    )?.[1]

    expect(path).toBe('/targets/homeDevices_h1/logs/temperatures?days=7')
  })

  it('should update the live chart in place on a refresh', async () => {
    await boot()
    const chart = lastChart()
    commit(getSelect('days'), '30')
    await settleDetached()

    expect(FakeChart.instances).toHaveLength(1)
    expect(chart.update).toHaveBeenCalledWith()
  })

  it('should recreate the chart when the type flips', async () => {
    await boot({ settings: { chart: 'operation_modes' } })
    const pie = lastChart()

    expect(pie.config.type).toBe('pie')

    commit(getSelect('charts'), 'temperatures')
    await settleDetached()

    expect(pie.destroy).toHaveBeenCalledWith()
    expect(FakeChart.instances).toHaveLength(2)
  })

  it('should carry a line legend toggle across refreshes', async () => {
    await boot()
    const chart = lastChart()
    chart.hiddenDatasets.add(0)
    commit(getSelect('days'), '30')
    await settleDetached()

    expect(chart.data.datasets[0]?.hidden).toBe(true)
  })

  it('should surface a failed refresh without stopping the loop', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const harness = await boot({
      failures: {
        'GET /targets/homeDevices_h1/logs/temperatures?days=7': new Error(
          'logs down',
        ),
      },
    })

    expect(vi.mocked(reportError)).toHaveBeenCalledWith(expect.any(Error))
    expect(harness.ready).toHaveBeenCalledTimes(1)

    // The rearmed timer retries on its own.
    const before = harness.api.mock.calls.length
    await vi.advanceTimersByTimeAsync(60 * 60 * 1000)
    await settleDetached()

    expect(harness.api.mock.calls.length).toBeGreaterThan(before)
  })

  // The page that needs replacing is an earlier version's and may lack
  // what this bundle reads from it: the freshness check comes before
  // anything is built on the document.
  it.each([
    { description: 'the page is stale', lacking: '#no-such-element' },
    { description: 'a stale page lacks an element', lacking: '#days' },
  ])('should skip the boot when $description', async ({ lacking }) => {
    document.querySelector(lacking)?.remove()
    const stamp = document.createElement('script')
    stamp.setAttribute('src', 'index.js?v=aaaaaaaa')
    document.head.append(stamp)
    const harness = await boot({
      routes: withLogs({
        ...defaultRoutes(),
        'GET /webview-hashes': { charts: 'bbbbbbbb' },
      }),
    })

    expect(harness.ready).not.toHaveBeenCalled()
    expect(FakeChart.instances).toHaveLength(0)
  })

  it('should paint a mode band behind the series', async () => {
    await boot({
      routes: {
        ...withLogs(),
        line: lineOptions({ bands: [{ from: 0, label: 'Heating', to: 1 }] }),
      },
    })
    const chart = lastChart()
    runPlugin('modeBands', 'beforeDatasetsDraw', chart)

    expect(chart.ctx.fillRect).toHaveBeenCalledTimes(1)
    expect(chart.ctx.save).toHaveBeenCalledTimes(1)
    expect(chart.ctx.restore).toHaveBeenCalledTimes(1)
  })

  it('should skip a band whose ghost legend entry is hidden', async () => {
    await boot({
      routes: {
        ...withLogs(),
        line: lineOptions({ bands: [{ from: 0, label: 'Heating', to: 1 }] }),
      },
    })
    const chart = lastChart()
    const hiddenIndex = chart.data.datasets.findIndex(
      ({ label }) => label === 'Heating',
    )
    chart.hiddenDatasets.add(hiddenIndex)
    runPlugin('modeBands', 'beforeDatasetsDraw', chart)

    expect(chart.ctx.fillRect).not.toHaveBeenCalled()
  })

  it('should bound the signal axis to the dBm range', async () => {
    await boot({
      routes: { ...withLogs(), line: lineOptions({ unit: 'dBm' }) },
      settings: { chart: 'signal' },
    })
    const { scales } = mock<{
      scales: { yAxis: { max: number; min: number } }
    }>(lastChart().options)

    expect(scales.yAxis).toMatchObject({ max: 0, min: -100 })
  })

  // The palette is picked by position and cycles: a twelfth unnamed
  // series takes the colour of the first, which pins both the order of
  // the palette and the arithmetic reading it back.
  it('should cycle the palette over series the vocabulary does not name', async () => {
    await boot({
      routes: {
        ...withLogs(),
        line: lineOptions({
          series: Array.from({ length: 12 }, (_unusedValue, index) => ({
            data: [index],
            name: `Device ${String(index)}`,
          })),
        }),
      },
      settings: { chart: 'signal' },
    })
    const { datasets } = lastChart().data

    expect(datasets.map(({ borderColor }) => borderColor)).toStrictEqual([
      '#1F77B4',
      '#D62728',
      '#2CA02C',
      '#FF7F0E',
      '#9467BD',
      '#FFDB58',
      '#17BECF',
      '#E377C2',
      '#7F7F7F',
      '#393B79',
      '#E7BA52',
      '#1F77B4',
    ])
  })

  it('should leave a bandless line chart unpainted', async () => {
    await boot()
    const chart = lastChart()
    runPlugin('modeBands', 'beforeDatasetsDraw', chart)

    expect(chart.ctx.fillRect).not.toHaveBeenCalled()
  })

  it('should skip a pie slice with no resolved centre', async () => {
    await boot({ settings: { chart: 'operation_modes' } })
    const chart = lastChart()
    const detached = new ChartArcElement(
      new Map([
        ['circumference', Math.PI],
        ['endAngle', Math.PI],
        ['outerRadius', 50],
        ['startAngle', 0],
        ['x', null],
        ['y', null],
      ]),
    )
    chart.meta.data = [detached]
    runPlugin('pieDataLabels', 'afterDatasetsDraw', chart)

    expect(chart.ctx.fillText).not.toHaveBeenCalled()
  })

  it('should carry hidden pie slices into a recreated chart', async () => {
    const harness = await boot({ settings: { chart: 'operation_modes' } })
    // Hide `Heating`, then shift the slice line-up so the chart must be
    // recreated: the toggle is index-keyed inside Chart.js and only
    // survives because it is re-applied by label.
    lastChart().hiddenPoints.add(0)
    harness.api.mockImplementation(async (method, path) => {
      await Promise.resolve()
      return path.includes('/logs/operation-modes')
        ? pieOptions({ labels: ['Heating', 'Cooling'], series: [3, 2] })
        : defaultRoutes()[`${method} ${path}`]
    })
    commit(getSelect('days'), '30')
    await settleDetached()

    expect(lastChart().toggled).toStrictEqual([0])
  })

  it('should recreate a pie whose slice line-up shifted', async () => {
    const harness = await boot({ settings: { chart: 'operation_modes' } })
    const first = lastChart()
    harness.api.mockImplementation(async (method, path) => {
      await Promise.resolve()
      return path.includes('/logs/operation-modes')
        ? pieOptions({ labels: ['Heating'], series: [3] })
        : defaultRoutes()[`${method} ${path}`]
    })
    commit(getSelect('days'), '30')
    await settleDetached()

    expect(first.destroy).toHaveBeenCalledWith()
    expect(FakeChart.instances).toHaveLength(2)
  })

  it('should keep the same pie in place when its slices match', async () => {
    await boot({ settings: { chart: 'operation_modes' } })
    const first = lastChart()
    commit(getSelect('days'), '30')
    await settleDetached()

    expect(first.destroy).not.toHaveBeenCalled()
    expect(first.update).toHaveBeenCalledWith()
  })

  it('should drop a response the picker already moved past', async () => {
    const logs = Promise.withResolvers<unknown>()
    const harness = await boot()
    const drawn = FakeChart.instances.length
    harness.api.mockImplementation(async (method, path) => {
      await Promise.resolve()
      return path.includes('/logs/')
        ? logs.promise
        : defaultRoutes()[`${method} ${path}`]
    })
    commit(getSelect('days'), '30')
    commit(getSelect('days'), '60')
    logs.resolve(lineOptions())
    await settleDetached()
    await settleDetached()

    // Both chains resolve, but the stale one renders nothing.
    expect(FakeChart.instances).toHaveLength(drawn)
  })

  it('should leave the bands unpainted before the scale exists', async () => {
    await boot({
      routes: {
        ...withLogs(),
        line: lineOptions({ bands: [{ from: 0, label: 'Heating', to: 1 }] }),
      },
    })
    const chart = lastChart()
    // A first paint can run before the category scale is laid out.
    chart.scales.xAxis = undefined
    runPlugin('modeBands', 'beforeDatasetsDraw', chart)

    expect(chart.ctx.fillRect).not.toHaveBeenCalled()
  })

  it('should exclude a hidden slice from the pie percentages', async () => {
    await boot({ settings: { chart: 'operation_modes' } })
    const chart = lastChart()
    // Hiding the 1-unit slice leaves 3 of 3 visible units.
    chart.hiddenPoints.add(1)
    const arc = new ChartArcElement(
      new Map([
        ['circumference', Math.PI],
        ['endAngle', Math.PI],
        ['outerRadius', 50],
        ['startAngle', 0],
        ['x', 100],
        ['y', 100],
      ]),
    )
    chart.meta.data = [arc]
    runPlugin('pieDataLabels', 'afterDatasetsDraw', chart)

    expect(chart.ctx.fillText).toHaveBeenCalledWith(
      '100.0%',
      expect.any(Number),
      expect.any(Number),
    )
  })

  it('should paint an unknown band in the neutral colour', async () => {
    await boot({
      routes: {
        ...withLogs(),
        line: lineOptions({ bands: [{ from: 0, label: 'Unknown', to: 1 }] }),
      },
    })
    const chart = lastChart()
    runPlugin('modeBands', 'beforeDatasetsDraw', chart)

    expect(chart.ctx.fillStyle).toBe('rgba(127, 127, 127, 0.2)')
  })

  it('should stack produced energy apart from consumed', async () => {
    await boot({
      routes: {
        ...withLogs(),
        line: lineOptions({
          series: [
            { data: [1], name: 'ProducedHeating' },
            { data: [2], name: 'ConsumedHeating' },
          ],
        }),
      },
      settings: { chart: 'report' },
    })
    const stacks = lastChart().data.datasets.map(({ stack }) => stack)

    expect(stacks).toStrictEqual(['produced', 'consumed'])
  })

  it('should localize a series name when a translation exists', async () => {
    const harness = createHarness()
    vi.spyOn(harness.homey, '__').mockImplementation(
      (key: object | string): string => {
        if (typeof key !== 'string') {
          return ''
        }
        return key === 'widgets.charts.series.RoomTemperature' ? 'Pièce' : key
      },
    )
    await start(harness.homey)
    await settleDetached()

    expect(lastChart().data.datasets[0]?.label).toBe('Pièce')
  })

  it('should offer no chart whose devices are all missing', async () => {
    await boot({
      routes: withLogs({
        ...defaultRoutes(),
        'GET /devices': [device(11, 'Bedroom')],
      }),
    })

    // Hourly temperatures are ATW-only: with no ATW device anywhere the
    // chart is not offered at all.
    expect(optionValues(getSelect('charts'))).not.toContain(
      'hourly_temperatures',
    )
  })

  it('should poll an hourly chart every minute, whatever instant the widget drew', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    stubRandomUint32(UINT32_RANGE / 2)
    const harness = await boot({ settings: { chart: 'signal' } })
    const before = harness.api.mock.calls.length
    await vi.advanceTimersByTimeAsync(60_000)
    await settleDetached()

    expect(harness.api.mock.calls.length).toBeGreaterThan(before)
  })

  it('should wait for the aggregation delay on a daily chart', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    pinClock('10:02')
    const harness = await boot()
    const before = harness.api.mock.calls.length

    // 10:02 → this hour's hh:05 is still ahead: three minutes.
    await vi.advanceTimersByTimeAsync(3 * 60_000)
    await settleDetached()

    expect(harness.api.mock.calls.length).toBeGreaterThan(before)

    // 10:07 → the next one is an hour out.
    pinClock('10:07')
    const afterFirst = harness.api.mock.calls.length
    await vi.advanceTimersByTimeAsync(50 * 60_000)
    await settleDetached()

    expect(harness.api.mock.calls.length).toBeGreaterThan(afterFirst)
  })

  // Five past the hour to the millisecond would be one instant for every
  // open widget: each draws its own in the five minutes that follow.
  // Half the range is half the window, so 10:07:30 — still this hour's
  // for a widget loaded before it, at 10:02 or between five past and it.
  it.each([
    { loadedAt: '10:02', ms: 5.5 * 60_000 },
    { loadedAt: '10:06', ms: 1.5 * 60_000 },
  ])(
    'should refresh a daily chart loaded at $loadedAt at the instant the widget drew',
    async ({ loadedAt, ms }) => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
      stubRandomUint32(UINT32_RANGE / 2)
      pinClock(loadedAt)

      await expect(awaitRefresh(await boot(), ms)).resolves.toStrictEqual(
        ON_TIME,
      )
    },
  )

  it('should keep that instant from one refresh to the next', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    stubRandomUint32(UINT32_RANGE / 2)
    pinClock('10:02')
    const harness = await boot()
    // An instant drawn again at each refresh would follow this answer.
    stubRandomUint32(0)
    pinClock('10:07:30')
    await vi.advanceTimersByTimeAsync(5.5 * 60_000)
    await settleDetached()

    await expect(awaitRefresh(harness, 60 * 60_000)).resolves.toStrictEqual(
      ON_TIME,
    )
  })

  // Lord Howe Island repeats 01:30 to 02:00 on the night it takes its
  // half hour back: in the second pass this hour's five past is the
  // first pass's, and one hour more is still behind. Hours are added
  // until the instant is ahead: 02:35 that night, off five past for
  // once.
  it('should never arm a refresh behind the clock', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout')
    pinZoned('2026-04-05T01:40:00+10:30[Australia/Lord_Howe]')
    await boot()

    expect(setTimeoutSpy).toHaveBeenLastCalledWith(
      expect.any(Function),
      55 * 60_000,
    )
  })

  it('should format the axis ticks through the built config', async () => {
    await boot()
    const { scales } = mock<{
      scales: { yAxis: { ticks: { callback: (value: number) => string } } }
    }>(lastChart().options)

    // The renderer never runs under the fake, so the callback is
    // exercised where it lives: on the config the widget hands over.
    expect(scales.yAxis.ticks.callback(21)).toContain('21')
  })

  it('should label the wide pie slices only', async () => {
    await boot({ settings: { chart: 'operation_modes' } })
    const chart = lastChart()
    const wide = new ChartArcElement(
      new Map([
        ['circumference', Math.PI],
        ['endAngle', Math.PI],
        ['outerRadius', 50],
        ['startAngle', 0],
        ['x', 100],
        ['y', 100],
      ]),
    )
    const narrow = new ChartArcElement(
      new Map([
        ['circumference', 0.01],
        ['endAngle', 0.01],
        ['outerRadius', 50],
        ['startAngle', 0],
        ['x', 100],
        ['y', 100],
      ]),
    )
    chart.meta.data = [wide, narrow]
    runPlugin('pieDataLabels', 'afterDatasetsDraw', chart)

    expect(chart.ctx.fillText).toHaveBeenCalledTimes(1)
    expect(chart.ctx.fillText).toHaveBeenCalledWith(
      '75.0%',
      expect.any(Number),
      expect.any(Number),
    )
  })

  it('should draw no band for a chart the band map never saw', async () => {
    await boot({
      routes: {
        ...withLogs(),
        line: lineOptions({ bands: [{ from: 0, label: 'Heating', to: 1 }] }),
      },
    })
    const orphan = new FakeChart(
      document.createElement('canvas'),
      lastChart().config,
    )
    // Constructing it registered it as the latest; restore the real one so
    // the plugin is still looked up on the booted chart.
    FakeChart.instances.pop()
    runPlugin('modeBands', 'beforeDatasetsDraw', orphan)

    expect(orphan.ctx.fillRect).not.toHaveBeenCalled()
  })

  it.each(['bold', 'bolder', 'lighter', 'normal'])(
    'should read the %s font weight from the live tokens',
    async (weight) => {
      document.documentElement.style.setProperty(
        '--homey-font-weight-regular',
        weight,
      )
      await boot()

      expect(lastChart().config.options?.plugins?.title?.font).toMatchObject({
        weight,
      })
    },
  )

  it('should fall back to the default chart when the picker holds an unknown value', async () => {
    const harness = await boot()
    const charts = getSelect('charts')
    const unknown = document.createElement('option')
    unknown.value = 'not_a_chart'
    charts.append(unknown)
    harness.api.mockClear()
    commit(charts, 'not_a_chart')
    await settleDetached()

    expect(harness.api).toHaveBeenCalledWith(
      'GET',
      expect.stringContaining('/logs/operation-modes'),
    )
  })

  // The app pushes `accountupdate` when what an account lists changes. A
  // widget loaded before the first listing landed has nothing to show
  // until then, and one account can list seconds after the other: while
  // nobody has touched it, a list that grew is shown as a load would
  // show it.
  describe('a list that lands after the widget loaded', () => {
    const homeUnit = device('h1', 'Attic', {
      deviceType: 'atw',
      model: 'homeDevices',
    })

    const classicUnits = [
      device(11, 'Bedroom'),
      device(12, 'Kitchen', { deviceType: 'atw' }),
    ]

    it('should fill a widget that found nothing', async () => {
      const routes = withLogs({ 'GET /devices': [], 'GET /language': 'fr' })
      const harness = await boot({ routes })

      expect(optionValues(getSelect('charts'))).toStrictEqual([])

      routes['GET /devices'] = [homeUnit, ...classicUnits]
      await hearAccountUpdate(harness)

      expect(optionValues(getSelect('zones'))).toStrictEqual([
        'homeDevices_h1',
        'devices_11',
        'devices_12',
      ])
      expect(getSelect('charts').value).toBe('temperatures')
      expect(getSelect('days').value).toBe('7')
      expect(FakeChart.instances).toHaveLength(1)
      expect(harness.setHeight).toHaveBeenCalledTimes(1)
    })

    // Opened on an app that was starting, the widget had no answer: the
    // line that said so goes with the first chart.
    it('should fill a widget whose first read failed', async () => {
      const failures: Record<string, Error> = {
        'GET /devices': new Error('App not running'),
      }
      const harness = await boot({ failures })
      const initError = document.querySelector('#init_error')

      expect(initError?.textContent).toBe('App not running')

      Reflect.deleteProperty(failures, 'GET /devices')
      await hearAccountUpdate(harness)

      expect(FakeChart.instances).toHaveLength(1)
      expect(initError?.textContent).toBe('')
    })

    // The stored defaults name a unit of the account that lists second,
    // and the rolling window its report offers: the pickers start over
    // from them, as a load would.
    it('should add the account that lists after the other', async () => {
      // A Classic ATW unit first: its report offers no rolling window.
      const classicOnly = [
        device(12, 'Kitchen', { deviceType: 'atw' }),
        device(13, 'Office'),
      ]
      const routes = withLogs({
        'GET /devices': classicOnly,
        'GET /language': 'fr',
      })
      const harness = await boot({
        routes,
        settings: {
          chart: 'report',
          days: 0,
          default_zone: mock<ChartsWidgetSettings['default_zone']>({
            id: 'h1',
            model: 'homeDevices',
          }),
        },
      })

      expect(getSelect('zones').value).toBe('devices_12')
      expect(getSelect('days').value).toBe('1')

      // The late list also brings a second Classic ATW unit.
      routes['GET /devices'] = [
        homeUnit,
        device(14, 'Cellar', { deviceType: 'atw' }),
        ...classicOnly,
      ]
      await hearAccountUpdate(harness)

      expect(optionValues(getSelect('zones'))).toStrictEqual([
        'homeDevices_h1',
        'devices_14',
        'devices_12',
        'devices_13',
      ])
      expect(getSelect('zones').value).toBe('homeDevices_h1')
      expect(getSelect('days').value).toBe('0')
      expect(logReads(harness).at(-1)).toBe(
        '/targets/homeDevices_h1/logs/report?days=0',
      )

      // The listeners were wired once, and read the list as it now
      // stands: one zone change, one read, no rolling window on the
      // report of the Classic ATW unit that came late, and that unit
      // among those an hourly chart offers.
      const reads = logReads(harness).length
      commit(getSelect('zones'), 'devices_14')
      await settleDetached()

      expect(logReads(harness)).toHaveLength(reads + 1)
      expect(optionValues(getSelect('days'))).not.toContain('0')

      commit(getSelect('charts'), 'hourly_temperatures')
      await settleDetached()

      expect(optionValues(getSelect('zones'))).toStrictEqual([
        'homeDevices_h1',
        'devices_14',
        'devices_12',
      ])
    })

    it.each(['charts', 'zones', 'days'])(
      'should leave the widget alone once the %s picker was used',
      async (picker) => {
        const routes = withLogs({
          'GET /devices': classicUnits,
          'GET /language': 'fr',
        })
        const harness = await boot({ routes })
        const select = getSelect(picker)
        commit(select, optionValues(select).at(-1) ?? '')
        await settleDetached()
        const zones = optionValues(getSelect('zones'))
        const reads = logReads(harness)
        routes['GET /devices'] = [homeUnit, ...classicUnits]
        await hearAccountUpdate(harness)

        expect(optionValues(getSelect('zones'))).toStrictEqual(zones)
        expect(logReads(harness)).toStrictEqual(reads)
      },
    )

    it.each([
      { label: 'the same list', listed: [homeUnit, ...classicUnits] },
      { label: 'an account that no longer answers', listed: [homeUnit] },
      {
        label: 'MELCloud Home listing more, MELCloud Classic less',
        listed: [
          homeUnit,
          device('h2', 'Barn', { model: 'homeDevices' }),
          device('h3', 'Cellar', { model: 'homeDevices' }),
          device('h4', 'Den', { model: 'homeDevices' }),
        ],
      },
      {
        label: 'MELCloud Classic listing more, MELCloud Home less',
        listed: [...classicUnits, device(13, 'Office'), device(14, 'Pantry')],
      },
    ])('should keep what it shows on $label', async ({ listed }) => {
      const routes = withLogs()
      const harness = await boot({ routes })
      const zones = optionValues(getSelect('zones'))
      const reads = logReads(harness)
      routes['GET /devices'] = listed
      await hearAccountUpdate(harness)

      expect(optionValues(getSelect('zones'))).toStrictEqual(zones)
      expect(logReads(harness)).toStrictEqual(reads)
    })

    // The push can land while the load is still reading, and its own read
    // answer first: it fills the pickers, and the load's read, answering
    // the same list after it, finds nothing to add.
    it('should wire the pickers once when the push outruns the load', async () => {
      const listed = [homeUnit, ...classicUnits]
      const loadRead = Promise.withResolvers<unknown>()
      const routes = withLogs({
        'GET /devices': loadRead.promise,
        'GET /language': 'fr',
      })
      const harness = createHarness({ routes })
      const booted = start(harness.homey)
      await settleDetached()
      routes['GET /devices'] = listed
      await hearAccountUpdate(harness)

      expect(optionValues(getSelect('zones'))).toHaveLength(3)
      expect(harness.ready).not.toHaveBeenCalled()

      loadRead.resolve(listed)
      await booted
      await settleDetached()

      expect(harness.ready).toHaveBeenCalledTimes(1)
      expect(optionValues(getSelect('charts'))).toHaveLength(5)
      expect(FakeChart.instances).toHaveLength(1)

      const reads = logReads(harness).length
      commit(getSelect('zones'), 'devices_11')
      await settleDetached()

      expect(logReads(harness)).toHaveLength(reads + 1)
    })
  })

  it('should resize when a load that outlived its timeout recovers', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const harness = createHarness()
    // The language fetch is held open past the overlay's own timeout.
    const { promise: gate, resolve: release } = Promise.withResolvers<string>()
    harness.api.mockImplementationOnce(async () => gate)
    const booting = start(harness.homey)
    // The overlay gives up first: `runWebview` resolves on its own
    // timeout, so the boot is "ready" while the load is still in flight.
    await vi.advanceTimersByTimeAsync(10_000)
    harness.setHeight.mockClear()
    release('fr')
    await booting
    await settleDetached()

    expect(harness.setHeight).toHaveBeenCalledWith(expect.any(Number))
  })
})
