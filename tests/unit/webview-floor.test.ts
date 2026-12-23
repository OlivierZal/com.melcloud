import { fileURLToPath } from 'node:url'
import path from 'node:path'

import { type Metafile, build } from 'esbuild'
import { describe, expect, it } from 'vitest'

import {
  entryPoints,
  webviewFloorFiles,
} from '../../scripts/webview-perimeter.mts'

// The es2023 webview floor must cover every file a webview bundle
// emits: a reached file outside the floor globs would ship API the
// phone engines lack without any lint saying so. The bundler is the
// authority on what it emits, so its metafile — the real entry points,
// bundled in memory — is the measurement; a text walk of the import
// graph could only approximate it. A file of this app is held to the
// floor globs. A module of one of the family's libraries is floored by
// that library's own lint, through a list no test here can read: the
// ones the bundles emit are named, so that the set cannot change
// unseen.

const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url))

const DEPENDENCIES = 'node_modules/'

const FAMILY_SCOPE = '@olivierzal/'

// Each is a floor file of its library (`WEBVIEW_FLOOR_FILES` in that
// library's `eslint.config.ts`), read there on 2026-12-23. A module that
// joins this set is read against that list by whoever adds it here:
// outside it, a module is linted for the Homey's Node alone, and a fixer
// is free to write, under a page, an API the page's engine lacks.
const LIBRARY_MODULES = [
  '@olivierzal/homey-kit/dist/dom/index.js',
  '@olivierzal/homey-kit/dist/get-error-message.js',
  '@olivierzal/homey-kit/dist/settings/callback-api.js',
  '@olivierzal/homey-kit/dist/settings/watch-settings-freshness.js',
  '@olivierzal/homey-kit/dist/webview/boot.js',
  '@olivierzal/homey-kit/dist/webview/dirty-gate.js',
  '@olivierzal/homey-kit/dist/webview/webview-freshness.js',
  '@olivierzal/homey-kit/dist/widget/promise-api.js',
  '@olivierzal/homey-kit/dist/widget/watch-widget-freshness.js',
  '@olivierzal/melcloud-api/dist/constants.js',
  '@olivierzal/melcloud-api/dist/protection.js',
  '@olivierzal/melcloud-api/dist/zones.js',
]

const bundle = async (): Promise<Metafile> => {
  const { metafile } = await build({
    absWorkingDir: REPO_ROOT,
    bundle: true,
    entryPoints: [...entryPoints],
    format: 'esm',
    logLevel: 'silent',
    metafile: true,
    outdir: 'unused',
    write: false,
  })
  return metafile
}

const isFloored = (input: string): boolean =>
  webviewFloorFiles.some((glob) => path.matchesGlob(input, glob))

// What a bundle holds of a module, and not what the bundler read on its
// way: a barrel it passed through emits nothing.
const getEmittedInputs = ({ outputs }: Metafile): string[] =>
  Object.values(outputs).flatMap(({ inputs }) =>
    Object.entries(inputs)
      .filter(([, { bytesInOutput }]) => bytesInOutput > 0)
      .map(([input]) => input),
  )

// A dependency's module under the name its package gives it, whichever
// copy of the package the bundler resolved.
const toModuleName = (input: string): string =>
  input.slice(input.lastIndexOf(DEPENDENCIES) + DEPENDENCIES.length)

describe('webview floor closure', () => {
  it('floors every file a webview bundle emits', async () => {
    const { inputs: read } = await bundle()
    const inputs = Object.keys(read).filter(
      (input) => !input.startsWith(DEPENDENCIES),
    )

    // `types/widgets.mts` reaches the charts bundle through a value
    // import, so a measurement that saw only the entry points would be
    // a broken one.
    expect(inputs.length).toBeGreaterThan(entryPoints.length)
    expect(inputs.filter((input) => !isFloored(input))).toStrictEqual([])
  })

  it('names every library module a webview bundle emits', async () => {
    const libraryModules = getEmittedInputs(await bundle())
      .filter((input) => input.includes(DEPENDENCIES))
      .map((input) => toModuleName(input))
      .filter((name) => name.startsWith(FAMILY_SCOPE))

    // Compared as sets: one module reaches several bundles, and the
    // metafile's key order is the bundler's, not a fact.
    expect(new Set(libraryModules)).toStrictEqual(new Set(LIBRARY_MODULES))
  })
})
