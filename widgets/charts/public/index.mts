import type {
  ReportChartBand,
  ReportChartLineOptions,
  ReportChartPieOptions,
} from '@olivierzal/melcloud-api'
import { createOption, getDiv, getSelect } from '@olivierzal/homey-kit/dom'
import {
  fireAndForget,
  runWebview,
  surfaceError,
  trySetDocumentLanguage,
} from '@olivierzal/homey-kit/webview'
import { homeyApiGet, watchWidgetFreshness } from '@olivierzal/homey-kit/widget'
import { getZoneId } from '@olivierzal/melcloud-api/zones'
import {
  type ChartConfiguration,
  type ChartData,
  type ChartDataset,
  type ChartOptions,
  type Plugin as ChartPlugin,
  type Scale,
  ArcElement,
  BarController,
  BarElement,
  CategoryScale,
  Chart,
  Legend,
  LinearScale,
  LineController,
  LineElement,
  PieController,
  PointElement,
  Title,
  Tooltip,
} from 'chart.js'
import { Temporal } from 'temporal-polyfill'

import type { FlatDeviceZone } from '../../../types/zone.mts'
import {
  applySelectValue,
  hideErrorLine,
  showErrorLine,
  translateAriaLabels,
} from '../../../public/dom.mts'
import { randomFraction } from '../../../public/random.mts'
import {
  type Homey,
  type ListedCounts,
  hasGrown,
  NOTHING_LISTED,
} from '../../../public/widget.mts'
import {
  type DaysQuery,
  type ChartsWidgetSettings as HomeySettings,
  DAYS_MAX,
} from '../../../types/widgets.mts'

// Historical widget font stack, kept over the Homey font variables so the
// rendered charts keep their established look.
const FONT_FAMILY = 'Helvetica, Arial, sans-serif'
Chart.defaults.font.family = FONT_FAMILY

// The window a widget's refresh of a daily chart is drawn in, from five
// past the hour (`getTimeout`).
const DAILY_CHART_REFRESH_SPREAD_MS = 300_000
const FONT_SIZE_VERY_SMALL = 12
const GRID_LINE_DASH_PX = 3
const HALF_TURN_DEGREES = 180
const HOURLY_CHART_REFRESH_MS = 60_000
const HOURS_PER_DAY = 24
const LINE_WIDTH = 3
const MIN_WIDGET_HEIGHT = 400
const PERCENT_FACTOR = 100
// Slices narrower than this angle get no percentage label.
const PIE_LABEL_MIN_ANGLE_DEGREES = 10
const PIE_LABEL_RADIUS_RATIO = 0.8

interface ChartSelection {
  readonly chart: HomeySettings['chart']
  readonly days: number
  readonly zoneValue: string
}

type DevicesByChart = Record<HomeySettings['chart'], readonly FlatDeviceZone[]>

type FontWeight = number | 'bold' | 'bolder' | 'lighter' | 'normal'

// Chart.js leaves `labels` and every dataset `label` optional, but this
// widget always builds what each chart kind needs: a pie names its slices
// through `labels` and carries one unlabelled dataset, while bar and line
// name every series. Splitting the two states that shape, so each read
// below stands without a fallback the data can never reach.
type WidgetChartConfig = WidgetPieChartConfig | WidgetSeriesChartConfig

type WidgetChartData<T extends WidgetChartType> = Omit<
  ChartData<T, (number | null)[], string>,
  'labels'
> & { labels: string[] }

type WidgetChartOptions = ChartOptions<WidgetChartType>

type WidgetChartType = 'bar' | 'line' | 'pie'

type WidgetPieChartConfig = Omit<
  ChartConfiguration<'pie', (number | null)[], string>,
  'data' | 'options'
> & { data: WidgetChartData<'pie'>; options: WidgetChartOptions }

type WidgetSeriesChartConfig = Omit<
  ChartConfiguration<'bar' | 'line', (number | null)[], string>,
  'data' | 'options'
> & {
  data: Omit<WidgetChartData<'bar' | 'line'>, 'datasets'> & {
    datasets: WidgetSeriesDataset[]
  }
  options: WidgetChartOptions
}

type WidgetSeriesDataset = ChartDataset<'bar' | 'line', (number | null)[]> & {
  label: string
}

// Picker line-up, in the order the widget settings dropdown lists them.
const CHARTS: readonly HomeySettings['chart'][] = [
  'operation_modes',
  'temperatures',
  'hourly_temperatures',
  'signal',
  'report',
]

// Curated day counts offered by the picker, string-typed because they feed
// `<option>` values; the configured default is merged in so an off-ladder
// value stays selectable.
const DAY_CHOICES: readonly `${number}`[] = [
  '1',
  '2',
  '3',
  '4',
  '5',
  '6',
  '7',
  '14',
  '21',
  '30',
  '60',
  '90',
  '180',
  '365',
]

const chartsWithDays = new Set<HomeySettings['chart']>([
  'operation_modes',
  'report',
  'temperatures',
])
const hourlyCharts = new Set<HomeySettings['chart']>([
  'hourly_temperatures',
  'signal',
])

const colors = [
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
]
const hidden: ReadonlySet<string> = new Set([
  'FlowTemperatureBoiler',
  'FlowTemperatureZone1',
  'FlowTemperatureZone2',
  'MixingTankWaterTemperature',
  'ReturnTemperatureBoiler',
  'ReturnTemperatureZone1',
  'ReturnTemperatureZone2',
])

// One color per wire series/mode name, stable across charts and
// devices, semantic where a convention exists (cooling blue, heating
// red, hot water orange); set-point and produced series take the
// pastel pair of their measured/consumed counterpart. Unknown names
// (the signal chart's device name) fall back to the palette above.
const seriesColors: Record<string, string> = {
  ActualRecovery: '#2CA02C',
  Auto: '#2CA02C',
  AutoMode: '#2CA02C',
  Consumed: '#1F77B4',
  Cooling: '#1F77B4',
  CoolMode: '#1F77B4',
  Dry: '#E7BA52',
  DryMode: '#E7BA52',
  Fan: '#17BECF',
  FansStopped: '#C7C7C7',
  FlowTemperature: '#FFDB58',
  FlowTemperatureBoiler: '#8C564B',
  FlowTemperatureZone1: '#E377C2',
  FlowTemperatureZone2: '#E7BA52',
  FreezeStat: '#AEC7E8',
  Heating: '#D62728',
  HeatMode: '#D62728',
  HotWater: '#FF7F0E',
  LegionellaPrevention: '#9467BD',
  MixingTankWaterTemperature: '#C7C7C7',
  Other: '#7F7F7F',
  OutdoorTemperature: '#2CA02C',
  Power: '#393B79',
  PowerOff: '#393B79',
  Produced: '#2CA02C',
  ProducedCooling: '#AEC7E8',
  ProducedHeating: '#FF9896',
  ProducedHotWater: '#FFBB78',
  ReturnTemperature: '#17BECF',
  ReturnTemperatureBoiler: '#C49C94',
  ReturnTemperatureZone1: '#7F7F7F',
  ReturnTemperatureZone2: '#393B79',
  RoomTemperature: '#D62728',
  RoomTemperatureZone1: '#D62728',
  RoomTemperatureZone2: '#9467BD',
  SetTankWaterTemperature: '#FFBB78',
  SetTemperature: '#FF9896',
  SetTemperatureZone1: '#FF9896',
  SetTemperatureZone2: '#C5B0D5',
  Stop: '#7F7F7F',
  TankWaterTemperature: '#FF7F0E',
  VentilationMode: '#17BECF',
}

// The palette packed into one string of 7-character hex codes and read
// back with `slice`: a string read is total where an indexed array read
// is not, so the cyclic pick stands without an unreachable undefined
// fallback — every entry above must keep that length.
const packedColors = colors.join('')
const COLOR_LENGTH = '#000000'.length

const colorForSeries = (name: string, index: number): string => {
  const offset = (index % colors.length) * COLOR_LENGTH
  return seriesColors[name] ?? packedColors.slice(offset, offset + COLOR_LENGTH)
}
// ── Style helpers ──

// Read live, never memoized: the injected design tokens change with the
// Homey theme, and a widget outlives that change on an open dashboard —
// a cached palette would keep painting the previous theme until the
// dashboard recreated the page.
const getStyle = (property: string): string =>
  getComputedStyle(document.documentElement).getPropertyValue(property).trim()

const getFontWeight = (property: string): FontWeight => {
  const value = getStyle(property)
  switch (value) {
    case 'bold':
    case 'bolder':
    case 'lighter':
    case 'normal': {
      return value
    }
    default: {
      return Number(value)
    }
  }
}

type SeriesLocalizer = (name: string, fallback: string) => string

const SERIES_I18N_PREFIX = 'widgets.charts.series.'

// Legend labels in the widget language, keyed by the wire series
// vocabulary; names without a translation (e.g. the device name on the
// signal chart) keep their cleaned form.
const createSeriesLocalizer =
  (homey: Homey): SeriesLocalizer =>
  (name, fallback) => {
    const key = `${SERIES_I18N_PREFIX}${name}`
    const translated = homey.__(key)
    return translated === '' || translated === key ? fallback : translated
  }

const toRadians = (degrees: number): number =>
  (degrees * Math.PI) / HALF_TURN_DEGREES

// ── Select helpers ──

// The bounds filter shields the picker from a value the wire may carry
// despite the manifest bounds: a pre-rename instance (no stored value) or
// a default saved before the bounds existed, e.g. above the API cap.
const getDayValues = (defaultDays: number): number[] =>
  [...new Set([...DAY_CHOICES.map(Number), defaultDays])]
    .filter(
      (days) => Number.isSafeInteger(days) && days > 0 && days <= DAYS_MAX,
    )
    .toSorted((first, second) => first - second)

// Per-chart device line-up: temperature and signal history exist for
// every device; the hourly temperatures and the operation modes are
// ATW-only on the Home side (comfort-graph) and, for the hourly one,
// on the Classic side too; the energy report skips Classic ERV
// (no energy data).
const getDevicesByChart = (
  devices: readonly FlatDeviceZone[],
): DevicesByChart => ({
  hourly_temperatures: devices.filter((zone) => zone.deviceType === 'atw'),
  operation_modes: devices.filter(
    (zone) => zone.model === 'devices' || zone.deviceType === 'atw',
  ),
  report: devices.filter(
    (zone) => !(zone.model === 'devices' && zone.deviceType === 'erv'),
  ),
  signal: devices,
  temperatures: devices,
})

// How many devices each account lists: the Classic ones carry the
// `devices` model.
const countListed = (devices: readonly FlatDeviceZone[]): ListedCounts => {
  const classic = devices.filter(({ model }) => model === 'devices').length
  return { classic, home: devices.length - classic }
}

// The rolling last-24-hours picker entry, localized like the day
// counts (no locale files needed).
const last24HoursLabel = (): string => {
  const formatter = new Intl.NumberFormat(document.documentElement.lang, {
    style: 'unit',
    unit: 'hour',
    unitDisplay: 'long',
  })
  return formatter.format(HOURS_PER_DAY)
}

const isChart = (value: string): value is HomeySettings['chart'] => {
  // Widened, not asserted: `includes` on the union-typed array rejects a
  // plain string argument.
  const charts: readonly string[] = CHARTS
  return charts.includes(value)
}

const isSameSelection = (
  first: ChartSelection,
  second: ChartSelection,
): boolean =>
  first.chart === second.chart &&
  first.days === second.days &&
  first.zoneValue === second.zoneValue

// ── Operation-mode bands plugin ──
// The Home ATW temperature charts carry `bands`: operation-mode spans as
// inclusive index ranges on the label grid. Rectangles paint behind the
// series; a ghost legend entry per mode names the color and toggles it.

const FALLBACK_BAND_COLOR = 'rgba(127, 127, 127, 0.2)'

// Alpha versions of the `seriesColors` hues of the same modes, so a
// band, its pie slice and its energy bars all read as one metric.
const bandColors: Record<string, string> = {
  Cooling: 'rgba(31, 119, 180, 0.2)',
  FreezeStat: 'rgba(174, 199, 232, 0.4)',
  Heating: 'rgba(214, 39, 40, 0.2)',
  HotWater: 'rgba(255, 127, 14, 0.25)',
  LegionellaPrevention: 'rgba(148, 103, 189, 0.25)',
}

const getBandColor = (label: string): string =>
  bandColors[label] ?? FALLBACK_BAND_COLOR

// A band ready to draw: grid range plus the resolved color and the
// localized legend label its ghost dataset shares.
interface RenderBand {
  readonly color: string
  readonly from: number
  readonly label: string
  readonly to: number
}

// Bands ride outside the Chart.js config type: keyed per built config,
// then re-keyed onto the live chart on every create/update.
const configModeBands = new WeakMap<object, readonly RenderBand[]>()
const chartModeBands = new WeakMap<object, readonly RenderBand[]>()

const getHiddenModes = (chart: Chart<WidgetChartType>): Set<string> =>
  new Set(
    chart.data.datasets.flatMap(({ label }, index) =>
      label === undefined || chart.isDatasetVisible(index) ? [] : label,
    ),
  )

// Half-a-category margins make a band cover its buckets fully.
const HALF_BUCKET = 0.5

const drawModeBand = ({
  band: { color, from, to },
  chart: { chartArea, ctx },
  scale,
}: {
  band: RenderBand
  chart: Chart<WidgetChartType>
  scale: Scale
}): void => {
  const left = Math.max(
    scale.getPixelForValue(from - HALF_BUCKET),
    chartArea.left,
  )
  const right = Math.min(
    scale.getPixelForValue(to + HALF_BUCKET),
    chartArea.right,
  )
  ctx.fillStyle = color
  ctx.fillRect(
    left,
    chartArea.top,
    right - left,
    chartArea.bottom - chartArea.top,
  )
}

const modeBandsPlugin: ChartPlugin<WidgetChartType> = {
  id: 'modeBands',
  beforeDatasetsDraw: (chart): void => {
    const scale = chart.scales.xAxis
    const bands = chartModeBands.get(chart) ?? []
    if (scale === undefined || bands.length === 0) {
      return
    }
    const hiddenModes = getHiddenModes(chart)
    chart.ctx.save()
    for (const band of bands) {
      if (!hiddenModes.has(band.label)) {
        drawModeBand({ band, chart, scale })
      }
    }
    chart.ctx.restore()
  },
}

// ── Pie data labels plugin ──
// Chart.js has no built-in data labels; this plugin draws each slice's
// percentage at 80% of the radius, skipping slices too narrow to fit one.

const applyPieLabelStyle = (ctx: CanvasRenderingContext2D): void => {
  ctx.fillStyle = getStyle('--homey-text-color')
  ctx.font = `${getStyle('--homey-font-weight-bold')} ${getStyle('--homey-font-size-small')} ${FONT_FAMILY}`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
}

const drawPieLabel = (
  ctx: CanvasRenderingContext2D,
  arc: ArcElement,
  text: string,
): void => {
  const {
    endAngle,
    outerRadius,
    startAngle,
    x: centerX,
    y: centerY,
  } = arc.getProps(['endAngle', 'outerRadius', 'startAngle', 'x', 'y'], true)
  if (centerX === null || centerY === null) {
    return
  }
  const angle = (startAngle + endAngle) / 2
  const radius = outerRadius * PIE_LABEL_RADIUS_RATIO
  ctx.fillText(
    text,
    centerX + Math.cos(angle) * radius,
    centerY + Math.sin(angle) * radius,
  )
}

const formatPieLabel = (value: number, total: number): string =>
  `${((value / total) * PERCENT_FACTOR).toFixed(1)}%`

const getVisiblePieTotal = (chart: Chart<WidgetChartType>): number => {
  let total = 0
  const values = chart.data.datasets.flatMap(({ data }) => data)
  for (const [index, value] of values.entries()) {
    if (typeof value === 'number' && chart.getDataVisibility(index)) {
      total += value
    }
  }
  return total
}

const isPieLabelVisible = (arc: ArcElement): boolean =>
  arc.getProps(['circumference'], true).circumference >=
  toRadians(PIE_LABEL_MIN_ANGLE_DEGREES)

const pieDataLabelsPlugin: ChartPlugin<WidgetChartType> = {
  id: 'pieDataLabels',
  afterDatasetsDraw: (chart): void => {
    const { ctx } = chart
    const values = chart.data.datasets.flatMap(({ data }) => data)
    const total = getVisiblePieTotal(chart)
    ctx.save()
    applyPieLabelStyle(ctx)
    for (const [index, element] of chart.getDatasetMeta(0).data.entries()) {
      const value = values[index]
      if (
        typeof value === 'number' &&
        element instanceof ArcElement &&
        isPieLabelVisible(element)
      ) {
        drawPieLabel(ctx, element, formatPieLabel(value, total))
      }
    }
    ctx.restore()
  },
}

// ── Shared chart config ──

const getFontConfig = (): { size: number; weight: FontWeight } => ({
  size: FONT_SIZE_VERY_SMALL,
  weight: getFontWeight('--homey-font-weight-regular'),
})

// Line charts show the legend at the bottom; pie charts show it on the
// right, top-aligned.
const getLegendConfig = (
  position: 'bottom' | 'right',
): {
  align: 'center' | 'start'
  labels: {
    boxHeight: number
    boxWidth: number
    color: string
    font: { size: number; weight: FontWeight }
  }
  position: 'bottom' | 'right'
} => ({
  align: position === 'right' ? 'start' : 'center',
  labels: {
    boxHeight: FONT_SIZE_VERY_SMALL,
    boxWidth: FONT_SIZE_VERY_SMALL,
    color: getStyle('--homey-text-color-light'),
    font: getFontConfig(),
  },
  position,
})

// ── Chart options ──

const getLineDatasets = (
  series: ReportChartLineOptions['series'],
  localize: SeriesLocalizer,
): WidgetSeriesChartConfig['data']['datasets'] =>
  series.map(({ data, name }, index) => {
    const color = colorForSeries(name, index)
    return {
      backgroundColor: color,
      borderColor: color,
      data: [...data],
      // Default visibility keys on the wire vocabulary, not the
      // language-dependent display label.
      hidden: hidden.has(name),
      // Untranslated names (the signal chart's device name, unknown
      // wire series) pass through untouched.
      label: localize(name, name),
      xAxisID: 'xAxis',
      yAxisID: 'yAxis',
    }
  })

const getLineScalesConfig = (
  unit: string,
): NonNullable<WidgetChartOptions['scales']> => {
  const colorLight = getStyle('--homey-text-color-light')
  const ticksStyle = { color: colorLight, font: getFontConfig() }
  // Rounds off float artifacts without collapsing sub-unit axes
  // (a 0-0.5 kWh hourly report showed nothing but zeros).
  const tickFormatter = new Intl.NumberFormat(document.documentElement.lang, {
    maximumFractionDigits: 2,
  })
  return {
    // Chart.js infers the axis from the leading `x`/`y` of the scale id.
    xAxis: {
      border: { color: colorLight, display: true },
      grid: {
        drawOnChartArea: false,
        drawTicks: true,
        tickColor: colorLight,
        tickLength: 6,
      },
      ticks: { ...ticksStyle, maxRotation: 0, maxTicksLimit: 4 },
    },
    yAxis: {
      // In Chart.js v4, `border.dash` styles the grid lines
      // (`_computeGridLineItems` reads it per line), while `drawBorder`
      // always strokes the axis border solid.
      border: {
        color: colorLight,
        dash: [GRID_LINE_DASH_PX, GRID_LINE_DASH_PX],
        display: true,
      },
      grid: {
        color: colorLight,
        drawTicks: true,
        tickColor: colorLight,
        tickLength: 6,
      },
      ticks: {
        ...ticksStyle,
        // Keeps the historical ~5 y-axis intervals.
        maxTicksLimit: 6,
        callback: (value) => tickFormatter.format(Number(value)),
      },
      ...(unit === 'dBm' && { max: 0, min: -100 }),
    },
  }
}

// One empty dataset per distinct band mode: names the band color in the
// legend and lets its toggle hide the band (the plugin skips hidden
// mode labels).
const getModeLegendDatasets = (
  bands: readonly RenderBand[],
): WidgetSeriesChartConfig['data']['datasets'] => {
  const byLabel = new Map(bands.map((band) => [band.label, band.color]))
  return [...byLabel].map(([label, color]) => ({
    backgroundColor: color,
    borderColor: color,
    data: [],
    label,
    xAxisID: 'xAxis',
    yAxisID: 'yAxis',
  }))
}

// Resolve wire bands once per config: color from the mode vocabulary,
// label in the widget language (shared with the ghost legend entry).
const toRenderBands = (
  bands: readonly ReportChartBand[],
  localize: SeriesLocalizer,
): RenderBand[] =>
  bands.map(({ from, label, to }) => ({
    color: getBandColor(label),
    from,
    label: localize(label, label),
    to,
  }))

const getChartLineConfig = (
  { bands = [], labels, series, unit }: ReportChartLineOptions,
  localize: SeriesLocalizer,
): WidgetSeriesChartConfig => {
  const renderBands = toRenderBands(bands, localize)
  const config: WidgetSeriesChartConfig = {
    data: {
      datasets: [
        ...getLineDatasets(series, localize),
        ...getModeLegendDatasets(renderBands),
      ],
      labels: [...labels],
    },
    options: {
      elements: {
        // Monotone interpolation smooths the line without overshooting data
        // points (and ignores `tension`).
        line: { borderWidth: LINE_WIDTH, cubicInterpolationMode: 'monotone' },
        point: { radius: 0 },
      },
      interaction: { intersect: false, mode: 'index' },
      maintainAspectRatio: false,
      plugins: {
        // Single-series charts do not need a legend.
        legend: {
          ...getLegendConfig('bottom'),
          display: series.length + bands.length > 1,
        },
        title: {
          align: 'start',
          color: getStyle('--homey-text-color-light'),
          display: true,
          font: getFontConfig(),
          text: unit,
        },
      },
      scales: getLineScalesConfig(unit),
      // Break the line at missing data points instead of bridging them.
      spanGaps: false,
    },
    plugins: [modeBandsPlugin],
    type: 'line',
  }
  configModeBands.set(config, renderBands)
  return config
}

// The energy report renders as stacked bars: consumed series in one
// stack, produced series (`Produced*`) in another, so an ATW's output
// stands next to its input instead of summing with it.
const getChartBarConfig = (
  { labels, series, unit }: ReportChartLineOptions,
  localize: SeriesLocalizer,
): WidgetSeriesChartConfig => ({
  data: {
    datasets: series.map(({ data, name }, index) => {
      const color = colorForSeries(name, index)
      return {
        backgroundColor: color,
        borderColor: color,
        data: [...data],
        label: localize(name, name),
        // The stack split keys on the wire vocabulary, not the label.
        stack: name.startsWith('Produced') ? 'produced' : 'consumed',
        xAxisID: 'xAxis',
        yAxisID: 'yAxis',
      }
    }),
    labels: [...labels],
  },
  options: {
    maintainAspectRatio: false,
    plugins: {
      legend: { ...getLegendConfig('bottom'), display: series.length > 1 },
      title: {
        align: 'start',
        color: getStyle('--homey-text-color-light'),
        display: true,
        font: getFontConfig(),
        text: unit,
      },
    },
    scales: getBarScalesConfig(unit),
  },
  type: 'bar',
})

const getBarScalesConfig = (
  unit: string,
): NonNullable<WidgetChartOptions['scales']> => {
  const scales = getLineScalesConfig(unit)
  return {
    xAxis: { ...scales.xAxis, stacked: true },
    yAxis: { ...scales.yAxis, stacked: true },
  }
}

const getChartPieConfig = (
  { labels, series }: ReportChartPieOptions,
  localize: SeriesLocalizer,
): WidgetPieChartConfig => ({
  data: {
    datasets: [
      {
        // Slice colors key on the wire mode names, matching the band
        // and bar colors of the same modes on the other charts.
        backgroundColor: labels.map((label, index) =>
          colorForSeries(label, index),
        ),
        borderWidth: 0,
        data: [...series],
      },
    ],
    // Every known wire mode has a series translation; an unknown one
    // shows its wire name untouched.
    labels: labels.map((label) => localize(label, label)),
  },
  options: {
    maintainAspectRatio: false,
    plugins: {
      // Always shown: the legend is the only place the mode names appear
      // (slices only carry percentages), even for a single-mode report.
      legend: getLegendConfig('right'),
    },
  },
  plugins: [pieDataLabelsPlugin],
  type: 'pie',
})

const getChartConfig = (
  data: ReportChartLineOptions | ReportChartPieOptions,
  chart: HomeySettings['chart'],
  localize: SeriesLocalizer,
): WidgetChartConfig => {
  if (!('unit' in data)) {
    return getChartPieConfig(data, localize)
  }
  return (chart === 'report' ? getChartBarConfig : getChartLineConfig)(
    data,
    localize,
  )
}

// ── Chart data fetching ──

const fetchChartData = async (
  homey: Homey,
  { chart, days, zoneValue }: ChartSelection,
): Promise<ReportChartLineOptions | ReportChartPieOptions> => {
  const daysQuery = chartsWithDays.has(chart)
    ? `?${new URLSearchParams({ days: String(days) } satisfies DaysQuery)}`
    : ''
  return homeyApiGet<ReportChartLineOptions | ReportChartPieOptions>(
    homey,
    `/targets/${zoneValue}/logs/${chart.replaceAll('_', '-')}${daysQuery}`,
  )
}

// Charts of hourly data poll every minute so the latest point shows up
// promptly; daily aggregates only change after the full hour plus
// MELCloud's 5-minute aggregation delay, so wait for that instant — and
// for the widget's own offset past it: five past the hour to the
// millisecond is one instant for every open widget, the kind of burst
// the energy reports are spread to avoid.
const getTimeout = (
  chart: HomeySettings['chart'],
  offsetMs: number,
): number => {
  if (hourlyCharts.has(chart)) {
    return HOURLY_CHART_REFRESH_MS
  }
  const now = Temporal.Now.zonedDateTimeISO()
  // The NEXT such instant — which is still this hour's when the draw
  // happens before it (adding a flat hour there would delay the freshly
  // aggregated hour by a full cycle). Where the clocks repeat part of an
  // hour, this hour's five past is its first pass's and one hour more is
  // still behind: hours are added until the instant is ahead, since a
  // refresh armed behind the clock runs at once, again and again.
  let next = now
    .with({
      microsecond: 0,
      millisecond: 0,
      minute: 5,
      nanosecond: 0,
      second: 0,
    })
    .add({ milliseconds: offsetMs })
  while (Temporal.ZonedDateTime.compare(next, now) <= 0) {
    next = next.add({ hours: 1 })
  }
  return now.until(next).total('milliseconds')
}

// Line-dataset visibility flows through `dataset.hidden`: replacing the data
// rebuilds the metas (they key on dataset object identity), and Chart.js then
// falls back to `dataset.hidden`, so writing the captured state there is what
// carries legend toggles across refreshes.
const applyHiddenByLabel = (
  config: WidgetChartConfig,
  hiddenByLabel: ReadonlyMap<string, boolean>,
): void => {
  if (config.type === 'pie') {
    return
  }
  for (const dataset of config.data.datasets) {
    const isHidden = hiddenByLabel.get(dataset.label)
    if (isHidden !== undefined) {
      dataset.hidden = isHidden
    }
  }
}

// Pie-slice visibility cannot be seeded through the config (Chart.js only
// exposes the index-keyed `toggleDataVisibility`), so a recreated pie
// re-applies the captured state by label after construction.
const applyPieHiddenByLabel = (
  chart: Chart<WidgetChartType, (number | null)[], string>,
  config: WidgetPieChartConfig,
  hiddenByLabel: ReadonlyMap<string, boolean>,
): void => {
  const hiddenIndices = config.data.labels.flatMap((label, index) =>
    hiddenByLabel.get(label) === true ? index : [],
  )
  if (hiddenIndices.length === 0) {
    return
  }

  for (const index of hiddenIndices) {
    chart.toggleDataVisibility(index)
  }
  chart.update()
}

// ── ChartWidget class ──
class ChartWidget {
  #chart: Chart<WidgetChartType, (number | null)[], string> | null = null

  readonly #chartSelect: HTMLSelectElement

  #config: WidgetChartConfig | null = null

  // The Classic ATW zones, as last listed: their report never buckets
  // energy under a day.
  #dailyOnlyZones: ReadonlySet<string> = new Set()

  readonly #daySelect: HTMLSelectElement

  readonly #defaultChart: HomeySettings['chart']

  readonly #defaultDays: number

  readonly #defaultZone: HomeySettings['default_zone']

  // Per-chart device line-up, as last listed.
  #devicesByChart = getDevicesByChart([])

  readonly #height: number

  readonly #homey: Homey<HomeySettings>

  #isReady = false

  // Set by the first pick the user makes: from then on no list refills
  // the pickers under their hand.
  #isTouched = false

  // What the pickers were last filled from.
  #listedCounts = NOTHING_LISTED

  // Drawn once, when the widget loads: its refreshes of a daily chart
  // keep to one instant of the hour, an hour apart.
  readonly #refreshOffsetMs = Math.floor(
    randomFraction() * DAILY_CHART_REFRESH_SPREAD_MS,
  )

  #timeout: NodeJS.Timeout | null = null

  readonly #zoneSelect: HTMLSelectElement

  public constructor(homey: Homey<HomeySettings>) {
    this.#homey = homey
    const {
      chart: defaultChart,
      days: defaultDays,
      default_zone: defaultZone,
      height,
    } = homey.getSettings()
    this.#defaultChart = defaultChart
    this.#defaultDays = defaultDays
    this.#defaultZone = defaultZone
    // Instances saved before the small size was retired clamp up to the
    // smallest offered height: its canvas cannot fit multi-series legends.
    this.#height = Math.max(MIN_WIDGET_HEIGHT, Number(height))
    this.#chartSelect = getSelect('charts')
    this.#daySelect = getSelect('days')
    this.#zoneSelect = getSelect('zones')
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

  // The listeners read the line-up as it stands when they run: a list
  // that lands later replaces it under them.
  #addEventListeners(): void {
    for (const select of this.#pickers()) {
      select.addEventListener('change', () => {
        this.#isTouched = true
      })
    }
    this.#chartSelect.addEventListener('change', () => {
      this.#repopulateZoneOptions(this.#devicesByChart[this.#getChart()])
      this.#populateDayOptions(this.#canUseLast24Hours())
      this.#redraw()
    })
    this.#daySelect.addEventListener('change', () => {
      this.#redraw()
    })
    this.#zoneSelect.addEventListener('change', () => {
      this.#populateDayOptions(this.#canUseLast24Hours())
      this.#redraw()
    })
  }

  #applyDefaultZone(): void {
    if (this.#defaultZone === null) {
      return
    }
    const { id, model } = this.#defaultZone
    applySelectValue(this.#zoneSelect, getZoneId(id, model))
  }

  // «24 h» is the rolling intra-day view every day chart offers —
  // midnight-anchored windows start near-empty each morning. The one
  // exception is the Classic ATW report, whose wire never buckets
  // energy under a day.
  #canUseLast24Hours(): boolean {
    return (
      this.#getChart() !== 'report' ||
      !this.#dailyOnlyZones.has(this.#zoneSelect.value)
    )
  }

  // Chart.js keeps legend-toggle state where it does not survive this
  // widget's refreshes (line metas key on dataset object identity) or a pie
  // recreation (`_hiddenIndices` is index-keyed), so the live visibility is
  // captured by label and re-applied to each freshly fetched config.
  // Names come from the config this widget built, visibility from the
  // live chart: the two stay index-aligned because the capture runs
  // before `#config` is replaced by the incoming one.
  #captureHiddenByLabel(): ReadonlyMap<string, boolean> {
    const chart = this.#chart
    const config = this.#config
    if (chart === null || config === null) {
      return new Map()
    }
    if (config.type === 'pie') {
      return new Map(
        config.data.labels.map((label, index): [string, boolean] => [
          label,
          !chart.getDataVisibility(index),
        ]),
      )
    }
    return new Map(
      config.data.datasets.map(({ label }, index): [string, boolean] => [
        label,
        !chart.isDatasetVisible(index),
      ]),
    )
  }

  #clearRefreshTimer(): void {
    if (this.#timeout === null) {
      return
    }
    clearTimeout(this.#timeout)
    this.#timeout = null
  }

  #createChart(
    config: WidgetChartConfig,
    hiddenByLabel: ReadonlyMap<string, boolean>,
  ): void {
    const container = getDiv('chart')
    container.style.height = `${String(this.#height)}px`
    const canvas = document.createElement('canvas')
    container.replaceChildren(canvas)
    const chart = new Chart(canvas, config)
    chartModeBands.set(chart, configModeBands.get(config) ?? [])
    this.#chart = chart
    if (config.type === 'pie') {
      applyPieHiddenByLabel(chart, config, hiddenByLabel)
    }
  }

  // Never rejects: `init()` awaits the first draw, so a transient failure
  // must neither block `homey.ready()` nor stop the auto-refresh loop —
  // the timer rearmed in `finally` retries it.
  async #draw(): Promise<void> {
    try {
      await this.#refreshChart()
      await this.#homey.setHeight(document.body.scrollHeight)
    } catch (error) {
      // Surfaces in the widget dev tools; the rearmed timer retries.
      surfaceError(new Error('Chart refresh failed', { cause: error }))
    } finally {
      // A picker change can start a second draw while this one is in
      // flight; clearing the tracked timer here collapses both chains back
      // into one instead of leaving an orphaned timer refreshing forever.
      this.#clearRefreshTimer()
      this.#timeout = setTimeout(
        () => {
          fireAndForget(this.#draw())
        },
        getTimeout(this.#getChart(), this.#refreshOffsetMs),
      )
    }
  }

  // Resolves to null when a picker change landed while the fetch was in
  // flight: the response is stale, and the change listener's own draw
  // renders the new selection.
  async #fetchFreshConfig(): Promise<WidgetChartConfig | null> {
    const selection = this.#readSelection()
    const config = getChartConfig(
      await fetchChartData(this.#homey, selection),
      selection.chart,
      createSeriesLocalizer(this.#homey),
    )
    return isSameSelection(selection, this.#readSelection()) ? config : null
  }

  // Fills the pickers from the devices the accounts list, at load and
  // again when a list lands later, and answers whether it did: only with
  // more than they hold (`hasGrown`), and never under the user's hand.
  // Nothing is awaited between that judgement and the filled pickers, so
  // of two reads in flight only one is the first.
  async #fillControls(): Promise<boolean> {
    // ONE fetch: the app serves both dialects' device leaves as a single
    // alphabetical list, each tagged with its `deviceType` and `model`,
    // so every line-up is a filter that preserves the order.
    const devices = await homeyApiGet<FlatDeviceZone[]>(this.#homey, '/devices')
    const listedCounts = countListed(devices)
    if (this.#isTouched || !hasGrown(listedCounts, this.#listedCounts)) {
      return false
    }
    if (this.#listedCounts === NOTHING_LISTED) {
      this.#addEventListeners()
    }
    this.#listedCounts = listedCounts
    this.#populateControls(devices)
    return true
  }

  // The picker only ever holds ids from `CHARTS`; the fallback is
  // type-level only.
  #getChart(): HomeySettings['chart'] {
    const { value } = this.#chartSelect
    return isChart(value) ? value : 'operation_modes'
  }

  #pickers(): HTMLSelectElement[] {
    return [this.#chartSelect, this.#zoneSelect, this.#daySelect]
  }

  // A chart is only offered when at least one device supports it (e.g. no
  // hourly temperatures without an ATW device, no operation modes on a
  // Home-only ATA account); the picker then falls back to its first option
  // if the configured default was omitted.
  #populateChartOptions(): void {
    for (const chart of CHARTS) {
      if (this.#devicesByChart[chart].length > 0) {
        createOption(this.#chartSelect, {
          id: chart,
          label: this.#homey.__(`widgets.charts.${chart}`),
        })
      }
    }
    applySelectValue(this.#chartSelect, this.#defaultChart)
  }

  // The pickers an account with at least one chartable device gets,
  // filled from empty ones as a load fills them: a list that lands later
  // starts over from the stored defaults, where a rebuild in place would
  // keep the selections the shorter list had left.
  #populateControls(devices: readonly FlatDeviceZone[]): void {
    this.#devicesByChart = getDevicesByChart(devices)
    this.#dailyOnlyZones = new Set(
      devices
        .filter((zone) => zone.model === 'devices' && zone.deviceType === 'atw')
        .map(({ id, model }) => getZoneId(id, model)),
    )
    for (const select of this.#pickers()) {
      select.replaceChildren()
    }
    this.#populateChartOptions()
    this.#repopulateZoneOptions(this.#devicesByChart[this.#getChart()])
    this.#populateDayOptions(this.#canUseLast24Hours())
  }

  // The rolling «24 h» choice (id `'0'`) tops the report day picker
  // when the selected device buckets hourly; the day counts follow.
  // Rebuilt on chart and device change: the previous selection wins,
  // then the configured default.
  #populateDayOptions(shouldOfferLast24Hours: boolean): void {
    const previous = this.#daySelect.value
    this.#daySelect.replaceChildren()
    if (shouldOfferLast24Hours) {
      createOption(this.#daySelect, { id: '0', label: last24HoursLabel() })
    }
    const formatter = new Intl.NumberFormat(document.documentElement.lang, {
      style: 'unit',
      unit: 'day',
      unitDisplay: 'long',
    })
    for (const days of getDayValues(this.#defaultDays)) {
      createOption(this.#daySelect, {
        id: String(days),
        label: formatter.format(days),
      })
    }
    applySelectValue(this.#daySelect, String(this.#defaultDays))
    applySelectValue(this.#daySelect, previous)
    this.#syncDayVisibility()
  }

  #readSelection(): ChartSelection {
    return {
      chart: this.#getChart(),
      days: Number(this.#daySelect.value),
      zoneValue: this.#zoneSelect.value,
    }
  }

  #redraw(): void {
    this.#clearRefreshTimer()
    fireAndForget(this.#draw())
  }

  async #refreshChart(): Promise<void> {
    const config = await this.#fetchFreshConfig()
    if (config === null) {
      return
    }
    const hiddenByLabel = this.#captureHiddenByLabel()
    applyHiddenByLabel(config, hiddenByLabel)
    if (this.#shouldRecreateChart(config)) {
      this.#chart?.destroy()
      this.#chart = null
    }
    this.#config = config
    this.#renderOrUpdateChart(config, hiddenByLabel)
  }

  #renderOrUpdateChart(
    config: WidgetChartConfig,
    hiddenByLabel: ReadonlyMap<string, boolean>,
  ): void {
    if (this.#chart === null) {
      this.#createChart(config, hiddenByLabel)
      return
    }
    chartModeBands.set(this.#chart, configModeBands.get(config) ?? [])
    this.#chart.data = config.data
    this.#chart.options = config.options
    this.#chart.update()
  }

  // The zone line-up depends on the selected chart (ATW-only for the hourly
  // temperatures), so the options are rebuilt on every chart change: the
  // previous selection wins, then the configured default, then the first
  // option as the final fallback.
  #repopulateZoneOptions(devices: readonly FlatDeviceZone[]): void {
    const previous = this.#zoneSelect.value
    this.#zoneSelect.replaceChildren()
    for (const { id, model, name } of devices) {
      createOption(this.#zoneSelect, { id: getZoneId(id, model), label: name })
    }
    applySelectValue(this.#zoneSelect, previous)
    if (this.#zoneSelect.value !== previous) {
      this.#applyDefaultZone()
    }
  }

  async #run(): Promise<void> {
    translateAriaLabels((key) => this.#homey.__(key))
    // Sequenced, not parallel: the day picker labels are formatted with
    // the app language, so it must land before the pickers are populated
    // (a failed fetch is cosmetic and falls back to the authored default).
    await trySetDocumentLanguage(async () =>
      homeyApiGet<string>(this.#homey, '/language'),
    )
    // Heard before the first read, so no listing falls between the two.
    this.#homey.on('accountupdate', () => {
      fireAndForget(this.#showLateDevices())
    })
    if (await this.#fillControls()) {
      await this.#draw()
    }
    // A load that outlived its timeout recovers here: drop the message
    // and resize to the recovered content (`ready` heights are one-shot).
    hideErrorLine('init_error')
    if (this.#isReady) {
      await this.#homey.setHeight(document.body.scrollHeight)
    }
  }

  // Verified against chart.umd.js in a headless browser: line-dataset legend
  // toggles live in metas keyed by dataset object identity, so they never
  // survive this widget's full-config refreshes and recreating buys nothing.
  // Pie slice toggles live in the chart-level, index-keyed `_hiddenIndices`,
  // which does survive in-place updates: recreate when the slice line-up
  // shifts so a stale index cannot hide the wrong slice. A type flip
  // (line <-> pie, reachable from the chart picker) always recreates:
  // a live Chart.js instance keeps the type it was constructed with.
  #shouldRecreateChart({ data, type }: WidgetChartConfig): boolean {
    const previous = this.#config
    if (previous === null) {
      return false
    }
    if (type !== previous.type) {
      return true
    }
    if (type !== 'pie') {
      return false
    }
    const previousLabels = previous.data.labels
    return (
      previousLabels.length !== data.labels.length ||
      previousLabels.some((label, index) => label !== data.labels[index])
    )
  }

  // A list that lands after the load shows what a load at that moment
  // would. The draw sizes the widget, as every draw does.
  async #showLateDevices(): Promise<void> {
    if (!(await this.#fillControls())) {
      return
    }
    hideErrorLine('init_error')
    this.#redraw()
  }

  // The day count only applies to the daily aggregate charts; the picker
  // hides for the hourly ones.
  #syncDayVisibility(): void {
    this.#daySelect.hidden = !chartsWithDays.has(this.#getChart())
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
  if (await watchWidgetFreshness(homey, 'charts')) {
    return
  }
  // Register only what the chart types use so esbuild tree-shakes the rest.
  Chart.register(
    ArcElement,
    BarController,
    BarElement,
    CategoryScale,
    Legend,
    LinearScale,
    LineController,
    LineElement,
    PieController,
    PointElement,
    Title,
    Tooltip,
  )
  const widget = new ChartWidget(homey)
  await widget.init()
}
