import { readFile } from 'node:fs/promises'
import { brotliCompressSync } from 'node:zlib'

import { build } from 'esbuild'
import { expect, test } from 'vitest'

test('Viewer installs browser renderers without runtime schema or Node SDK dependencies', async () => {
  const viewer = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
  const utils = JSON.parse(
    await readFile(new URL('../../utils/package.json', import.meta.url), 'utf8'),
  )
  expect(utils.dependencies ?? {}).toEqual({})
  expect(Object.keys(viewer.dependencies).sort()).toEqual([
    '@noble/ciphers',
    '@transloadit/utils',
    'hast-util-to-jsx-runtime',
    'hls.js',
    'remark-gfm',
    'remark-parse',
    'remark-rehype',
    'rtf.js',
    'server-only',
    'thumbhash',
    'unified',
  ])
})

test.each([
  ['@transloadit/viewer', 'neutral', 20_000, 7_000],
  ['@transloadit/viewer/react', 'browser', 24_000, 8_000],
  ['@transloadit/viewer/react/video', 'browser', 12_000, 4_000],
  ['@transloadit/viewer/server', 'neutral', 20_000, 7_000],
  ['@transloadit/viewer/documents', 'browser', 8_000, 3_000],
] as const)('%s stays small and imports no Next, Node SDK or generated schemas', async (entry, platform, rawBudget, compressedBudget) => {
  const bundled = await build({
    stdin: { contents: `export * from '${entry}'`, resolveDir: import.meta.dirname },
    bundle: true,
    write: false,
    format: 'esm',
    platform,
    minify: true,
    metafile: true,
    external: entry.startsWith('@transloadit/viewer/react')
      ? ['react', 'react-dom', 'react/jsx-runtime']
      : [],
    define: { 'process.env.NODE_ENV': '"production"' },
  })
  const output = bundled.outputFiles[0]?.contents
  expect(output).toBeDefined()
  if (output === undefined) throw new Error('No bundle emitted')
  expect(output.byteLength).toBeLessThan(rawBudget)
  expect(brotliCompressSync(output).byteLength).toBeLessThan(compressedBudget)
  expect(
    Object.keys(bundled.metafile.inputs).some((file) =>
      /node_modules\/(?:next|zod)\/|packages\/(?:node|zod)\//.test(file),
    ),
  ).toBe(false)
  expect(new TextDecoder().decode(output)).not.toMatch(/node:|\bBuffer\b/)
})

test('the published video entry keeps its React client boundary', async () => {
  const source = await readFile(new URL('../dist/video.js', import.meta.url), 'utf8')
  expect(source).toMatch(/^['"]use client['"]/)
  const { Video } = await import('@transloadit/viewer/react/video')
  expect(typeof Video).toBe('function')
})

test('the shared Viewer entry imports and renders native media from its public export', async () => {
  const { createElement } = await import('react')
  const { renderToStaticMarkup } = await import('react-dom/server')
  const { Viewer, useMediaPlayback } = await import('@transloadit/viewer/react/viewer')
  const { documentPreviewKind } = await import('@transloadit/viewer/documents')
  expect(typeof useMediaPlayback).toBe('function')
  expect(typeof documentPreviewKind).toBe('function')
  expect(
    renderToStaticMarkup(createElement(Viewer, { kind: 'video', 'aria-label': 'Movie' })),
  ).toContain('aria-label="Movie"')
})

test('PDF SSR waits for the client origin without announcing a false error', async () => {
  const { createElement } = await import('react')
  const { renderToStaticMarkup } = await import('react-dom/server')
  const { Viewer } = await import('@transloadit/viewer/react/viewer')
  expect(
    renderToStaticMarkup(
      createElement(Viewer, {
        kind: 'pdf',
        src: 'https://cdn.invalid/report.pdf',
        title: 'Report',
        errorFallback: createElement('p', { role: 'alert' }, 'Unavailable'),
      }),
    ),
  ).toBe('')
})

test('the initial Viewer bundle defers document parsers and HLS', async () => {
  const bundled = await build({
    stdin: {
      contents: "export * from '@transloadit/viewer/react/viewer'",
      resolveDir: import.meta.dirname,
    },
    bundle: true,
    write: false,
    splitting: true,
    outdir: '/tmp/viewer-bundle-test',
    format: 'esm',
    platform: 'browser',
    minify: true,
    metafile: true,
    external: ['react', 'react-dom', 'react/jsx-runtime'],
    define: { 'process.env.NODE_ENV': '"production"' },
  })
  const entry = Object.entries(bundled.metafile.outputs).find(
    ([, output]) => output.entryPoint === '<stdin>',
  )
  if (!entry) throw new Error('No Viewer entry emitted')
  const initialInputs = new Set<string>()
  function inspect(path: string): void {
    const output = bundled.metafile.outputs[path]
    if (!output) throw new Error(`Missing output ${path}`)
    for (const input of Object.keys(output.inputs)) initialInputs.add(input)
    for (const imported of output.imports) {
      if (!imported.external && imported.kind !== 'dynamic-import') inspect(imported.path)
    }
  }
  inspect(entry[0])
  expect(
    [...initialInputs].some(
      (file) =>
        file.endsWith('/pdf.min.mjs') ||
        /node_modules\/(?:unified|micromark[^/]*|hls.js|pdfjs-dist|rtf.js|codepage)\//.test(file),
    ),
  ).toBe(false)
  expect(entry[1].bytes).toBeLessThan(40_000)
  expect(
    Object.values(bundled.metafile.outputs).some((output) =>
      Object.keys(output.inputs).some((file) => file.includes('/unified/')),
    ),
  ).toBe(true)
})

test.each([
  ['@transloadit/viewer/server', 'createStorageRoute'],
  ['@transloadit/viewer/next', 'createNextStorageRoute'],
])('browser bundles cannot import the credential-bearing factory from %s', async (entry, factory) => {
  await expect(
    build({
      stdin: {
        contents: `import { ${factory} } from '${entry}'; console.log(${factory})`,
        resolveDir: import.meta.dirname,
      },
      bundle: true,
      write: false,
      platform: 'browser',
      logLevel: 'silent',
    }),
  ).rejects.toThrow(/No matching export/)
})

test.each([
  'workerd',
  'edge-light',
])('%s server bundles resolve the Web handler before the browser guard', async (condition) => {
  const bundled = await build({
    stdin: {
      contents: "export { createStorageRoute } from '@transloadit/viewer/server'",
      resolveDir: import.meta.dirname,
    },
    bundle: true,
    write: false,
    platform: 'browser',
    conditions: [condition, 'worker', 'browser'],
    format: 'esm',
    metafile: true,
    logLevel: 'silent',
  })
  expect(Object.keys(bundled.metafile.inputs)).toContain('dist/server.js')
  expect(new TextDecoder().decode(bundled.outputFiles[0]?.contents)).not.toMatch(/node:|\bBuffer\b/)
})
