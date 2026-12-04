import { homeyApp } from '@olivierzal/configs/eslint'
import { type Config, defineConfig } from 'eslint/config'

import { webviewFloorFiles } from './scripts/webview-perimeter.mts'

const config: Config[] = defineConfig([
  { ignores: ['.homeybuild/', 'coverage/'] },
  ...homeyApp({
    bundledSourceGlobs: ['widgets/**'],
    defaultExportFiles: [
      '**/api.mts',
      'app.mts',
      'drivers/*/{device,driver}.mts',
    ],
    // The setup file vitest runs before the device suites
    // (`vitest.config.ts`): it is loaded by its path and exports nothing.
    entryPointFiles: ['tests/setup-device-mocks.ts'],
    jsdocFiles: [
      '{api,app,files}.mts',
      'drivers/**/*.mts',
      'lib/**/*.mts',
      'types/**/*.mts',
    ],
    // The two melcloud-api dialect entries are consumed as namespaces by
    // the library's own design (`import * as Classic/Home`): the value
    // namespaces `import-x/avoid-namespace-import` admits here.
    namespaceImportAllow: [
      '@olivierzal/melcloud-api/classic',
      '@olivierzal/melcloud-api/home',
    ],
    templateExpressionAllow: [
      // Query-string serialization: interpolating URLSearchParams IS
      // its canonical stringification.
      { from: 'lib', name: 'URLSearchParams' },
    ],
    untypedDoubleTestFiles: [
      'tests/unit/app.test.ts',
      'tests/unit/*-{device,driver}.test.ts',
    ],
    webviewFloorFiles,
    wireNamingEntries: [
      // MELCloud Classic state fields: the ATA group widget posts these
      // names verbatim, so they are the wire's, not ours. Enumerated so
      // that a new PascalCase property fails until it is recognised as
      // wire vocabulary.
      {
        filter: {
          match: true,
          regex:
            '^(FanSpeed|OperationMode|Power|SetTemperature|VaneHorizontalDirection|VaneHorizontalSwing|VaneVerticalDirection|VaneVerticalSwing)$',
        },
        format: null,
        selector: 'typeProperty',
      },
      // The charts widget keys its color maps by the report series and
      // mode names the wire speaks — the lookup is by runtime name, and
      // the locales translate the same vocabulary under
      // `widgets.charts.series.*`.
      {
        filter: {
          match: true,
          regex:
            '^(ActualRecovery|Auto|AutoMode|Consumed|CoolMode|Cooling|Dry|DryMode|Fan|FansStopped|FlowTemperature|FlowTemperatureBoiler|FlowTemperatureZone1|FlowTemperatureZone2|FreezeStat|HeatMode|Heating|HotWater|LegionellaPrevention|MixingTankWaterTemperature|Other|OutdoorTemperature|Power|PowerOff|Produced|ProducedCooling|ProducedHeating|ProducedHotWater|ReturnTemperature|ReturnTemperatureBoiler|ReturnTemperatureZone1|ReturnTemperatureZone2|RoomTemperature|RoomTemperatureZone1|RoomTemperatureZone2|SetTankWaterTemperature|SetTemperature|SetTemperatureZone1|SetTemperatureZone2|Stop|TankWaterTemperature|VentilationMode)$',
        },
        format: null,
        selector: 'objectLiteralProperty',
      },
    ],
  }),
  {
    // `unicorn/filename-case` also checks directory names: `melcloud_atw`,
    // `melcloud_erv` and `home-melcloud_atw` are Homey driver ids, and a
    // driver id IS its folder name — historical, and unrenamable without
    // breaking every installed device. `ignore` patterns match path
    // SEGMENTS, so only the files under those three folders are exempt and
    // the rule stays live everywhere else, where the former blanket `off`
    // silenced it (measured 2026-09-27: 0 reports on 142 files).
    files: ['**/*.{ts,mts}'],
    rules: {
      'unicorn/filename-case': [
        'error',
        { case: 'kebabCase', ignore: ['^(home-)?melcloud_(atw|erv)$'] },
      ],
    },
  },
  {
    files: ['settings/index.mts'],
    rules: {
      // The settings webview is a single esbuild entry point; its
      // manager classes live in one bundled file by design.
      'max-classes-per-file': 'off',
    },
  },
])

export default config
