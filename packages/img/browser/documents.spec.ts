import type { Server } from 'node:http'

import type { Locator } from '@playwright/test'
import type axe from 'axe-core'

import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { basename } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

import { test as base, expect } from '@playwright/test'
import { build } from 'esbuild'

declare global {
  interface Window {
    axe: typeof axe
  }
}

async function pixelRow(reader: Locator): Promise<number[][]> {
  const png = await reader.screenshot({ scale: 'css' })
  return reader.page().evaluate(
    async (bytes) => {
      const bitmap = await createImageBitmap(
        new Blob([new Uint8Array(bytes)], { type: 'image/png' }),
      )
      const image = document.createElement('canvas')
      image.width = bitmap.width
      image.height = bitmap.height
      const ctx = image.getContext('2d')
      if (!ctx) throw new Error('Missing screenshot context')
      ctx.drawImage(bitmap, 0, 0)
      const row = ctx.getImageData(0, bitmap.height - 20, bitmap.width, 1).data
      return Array.from({ length: bitmap.width }, (_, i) => [...row.slice(i * 4, i * 4 + 3)])
    },
    [...png],
  )
}

function luminance(rgb: number[]): number {
  const [r, g, b] = rgb.map((channel) => {
    const s = channel / 255
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function contrastRatio(foreground: string, background: string): number {
  function opaqueLuminance(color: string): number {
    const channels = /^rgb\((\d+), (\d+), (\d+)\)$/.exec(color)
    if (!channels) throw new Error(`Expected an opaque RGB color, got ${color}`)
    return luminance(channels.slice(1).map(Number))
  }
  const fg = opaqueLuminance(foreground)
  const bg = opaqueLuminance(background)
  return (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05)
}

// Paint solid colors so the test can distinguish rasterized pages from blank or stale canvases.
function slideDeck(sparse = false, handbook = false, pageCount = 125, broken = false): Buffer {
  const scan = '36FFFF001001>'
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    sparse
      ? '<< /Type /Pages /Kids [3 0 R 4 0 R 9 0 R 10 0 R 11 0 R] /Count 5 >>'
      : '<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 100] /Resources << /Font << /F1 8 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 100] /Resources << /XObject << /Scan 7 0 R >> >> /Contents 6 0 R >>',
    ...[
      '1 0 0 rg 0 0 200 100 re f BT /F1 12 Tf 10 10 Td (Lecture notes) Tj ET\n',
      'q 200 0 0 100 0 0 cm /Scan Do Q\n',
    ].map((content) => {
      return `<< /Length ${content.length} >>\nstream\n${content}endstream`
    }),
    // An 8×8 Group 4 fax strip containing a black half and a white half.
    `<< /Type /XObject /Subtype /Image /Width 8 /Height 8 /ColorSpace /DeviceGray /BitsPerComponent 1 /Filter [/ASCIIHexDecode /CCITTFaxDecode] /DecodeParms [null << /K -1 /Columns 8 /Rows 8 >>] /Length ${scan.length} >>\nstream\n${scan}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ]
  if (sparse) {
    // Page five uses the header's text stream. Page two's scan requires a later range.
    objects.push(objects[2], objects[2], objects[2])
  }
  if (handbook) {
    const page = '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] >>'
    objects.splice(2, objects.length - 2, ...Array<string>(pageCount).fill(page))
    objects[4] = page.replace('595 842', '800 400')
    const font = objects.length + 1
    const content = [
      '0.14 0.21 0.25 rg BT /F1 32 Tf 54 730 Td (Exhibition schedule) Tj ET',
      '0.35 0.4 0.44 rg BT /F1 14 Tf 54 698 Td (Saturday, 12 December) Tj ET',
      '0.65 0.69 0.70 RG 54 670 m 541 670 l S',
      '0.14 0.21 0.25 rg BT /F1 16 Tf 54 624 Td (09:30     Gallery opens) Tj',
      '0 -44 Td (11:00     Guided tour) Tj 0 -44 Td (14:00     Artist talk) Tj ET',
    ].join('\n')
    objects[2] = page.replace(
      ' >>',
      ` /Resources << /Font << /F1 ${font} 0 R >> >> /Contents ${font + 1} 0 R >>`,
    )
    objects.push(
      '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
      `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    )
    // A damaged subtree with a valid count lets PDF.js open the document and fail on page two only.
    if (broken) objects[3] = '<< /Type /Pages /Parent 2 0 R /Kids [42] /Count 1 >>'
    const kids = Array.from({ length: pageCount }, (_, i) => `${i + 3} 0 R`).join(' ')
    objects[1] = `<< /Type /Pages /Kids [${kids}] /Count ${pageCount} >>`
  }
  let pdf = '%PDF-1.4\n'
  const offsets: number[] = []
  for (const [i, object] of objects.entries()) {
    // Keep page two outside the header and trailer chunks until the reader navigates.
    if (sparse && (i === 5 || i === 7)) pdf += `%padding\n${'%pad\n'.repeat(65536)}`
    offsets.push(pdf.length)
    pdf += `${i + 1} 0 obj\n${object}\nendobj\n`
  }
  const xref = pdf.length
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (const offset of offsets) pdf += `${String(offset).padStart(10, '0')} 00000 n \n`
  return Buffer.from(
    `${pdf}trailer\n<< /Root 1 0 R /Size ${objects.length + 1} >>\nstartxref\n${xref}\n%%EOF\n`,
  )
}

async function listen(server: Server): Promise<string> {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Missing test server port')
  return `http://127.0.0.1:${address.port}`
}

const test = base.extend({
  // biome-ignore lint/correctness/noEmptyPattern: Playwright discovers fixture dependencies from the destructured parameter.
  baseURL: async ({}, use) => {
    const deck = slideDeck(true)
    let expired = false
    let resume: () => void = () => {}
    const resumed = new Promise<void>((resolve) => {
      resume = resolve
    })
    await using files = createServer(async (req, res) => {
      res.setHeader('Access-Control-Allow-Origin', '*')
      if (req.url === '/expire') {
        expired = true
        res.writeHead(204).end()
      } else if (req.url === '/resume') {
        resume()
        res.writeHead(204).end()
      } else if (req.url === '/frame') {
        res.writeHead(200, { 'Content-Type': 'text/html' }).end('<p>Frame loaded</p>')
      } else if (req.url === '/stalled') {
        res.writeHead(200, { 'Content-Type': 'application/pdf' })
        res.write('%PDF-1.4\n')
      } else if (req.url?.startsWith('/ranges/')) {
        if (req.url === '/ranges/fresh') await resumed
        res.setHeader(
          'Access-Control-Expose-Headers',
          'Accept-Ranges, Content-Range, Content-Length',
        )
        res.setHeader('Accept-Ranges', 'bytes')
        res.setHeader('Content-Type', 'application/octet-stream')
        if (expired && req.url === '/ranges/old') {
          res.writeHead(403).end()
          return
        }
        const range = /^bytes=(\d+)-(\d+)$/.exec(req.headers.range ?? '')
        if (!range) {
          res.writeHead(200, { 'Content-Length': deck.length })
          res.flushHeaders()
          return
        }
        const start = Number(range[1])
        const end = Number(range[2])
        res
          .writeHead(206, {
            'Content-Range': `bytes ${start}-${end}/${deck.length}`,
            'Content-Length': end - start + 1,
          })
          .end(deck.subarray(start, end + 1))
      } else if (req.url === '/slow-report') {
        const body = slideDeck()
        res.writeHead(200, { 'Content-Type': 'application/pdf', 'Content-Length': body.length })
        const chunkSize = Math.ceil(body.length / 6)
        for (let offset = 0; offset < body.length; offset += chunkSize) {
          res.write(body.subarray(offset, offset + chunkSize))
          await delay(350)
        }
        res.end()
      } else if (req.url === '/long') {
        res.writeHead(200, { 'Content-Type': 'application/pdf' }).end(slideDeck(false, true, 1000))
      } else if (req.url === '/broken') {
        res
          .writeHead(200, { 'Content-Type': 'application/pdf' })
          .end(slideDeck(false, true, 10, true))
      } else if (req.url === '/handbook') {
        res.writeHead(200, { 'Content-Type': 'application/pdf' }).end(slideDeck(false, true))
      } else if (req.url === '/report') {
        res.writeHead(200, { 'Content-Type': 'application/pdf' }).end(slideDeck())
      } else if (req.url === '/notes') {
        res
          .writeHead(200, { 'Content-Type': 'text/markdown; charset=windows-1252' })
          .end(
            Buffer.concat([
              Buffer.from([0xe9]),
              Buffer.alloc(2 * 1024 * 1024, 65),
              Buffer.from('OMITTED'),
            ]),
          )
      } else res.writeHead(404).end()
    })
    const fileOrigin = await listen(files)
    const { outputFiles } = await build({
      entryPoints: [new URL('./fixture.tsx', import.meta.url).pathname],
      outdir: 'browser-build',
      bundle: true,
      splitting: true,
      format: 'esm',
      write: false,
      minify: true,
      jsx: 'automatic',
      define: { fileOrigin: JSON.stringify(fileOrigin) },
    })
    const assets = new Map(
      outputFiles.map((file) => [basename(file.path), Buffer.from(file.contents)]),
    )
    assets.set(
      'host.css',
      Buffer.from('[hidden] { display: none !important } .tall-loader { height: 100dvh }'),
    )
    assets.set(
      'assets/transloadit-viewer/pdf.worker.min.mjs',
      await readFile(new URL(import.meta.resolve('@transloadit/viewer/pdf.worker.mjs'))),
    )
    assets.set(
      'assets/transloadit-viewer/wasm/jbig2_nowasm_fallback.js',
      await readFile(
        new URL(
          './wasm/jbig2_nowasm_fallback.js',
          import.meta.resolve('@transloadit/viewer/pdf.worker.mjs'),
        ),
      ),
    )
    assets.set(
      'assets/transloadit-viewer/standard_fonts/LiberationSans-Regular.ttf',
      await readFile(
        new URL(
          './standard_fonts/LiberationSans-Regular.ttf',
          import.meta.resolve('@transloadit/viewer/pdf.worker.mjs'),
        ),
      ),
    )
    assets.set('axe.js', await readFile(new URL(import.meta.resolve('axe-core/axe.min.js'))))
    await using app = createServer((req, res) => {
      if (req.url?.split('?')[0] === '/') {
        res
          .writeHead(200, {
            'Content-Type': 'text/html',
            'Content-Security-Policy': `default-src 'none'; script-src 'self'; worker-src 'self'; connect-src ${fileOrigin}; font-src 'self'; style-src 'self'${req.url.includes('rich') && !req.url.includes('strict') ? " 'unsafe-inline'" : ''}; frame-src ${fileOrigin}; base-uri ${req.url.includes('&base') ? "'self'" : "'none'"}`,
          })
          .end(
            `<!doctype html>${req.url.includes('&base') ? '<base href="/other/">' : ''}<meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"><link rel="stylesheet" href="/host.css"><div id="root"></div><script type="module" src="/fixture.js"></script>`,
          )
        return
      }
      const path = req.url?.slice(1) ?? ''
      const bytes = assets.get(path)
      if (!bytes) {
        res.writeHead(404).end()
        return
      }
      res
        .writeHead(200, {
          'Content-Security-Policy': "default-src 'none'; script-src 'self'; connect-src 'self'",
          'Content-Type': path.endsWith('.css')
            ? 'text/css'
            : path.endsWith('.ttf')
              ? 'font/ttf'
              : 'application/javascript',
        })
        .end(bytes)
    })
    await use(await listen(app))
  },
})

test('mobile-sized PDF pages render in a same-origin worker and oversized notes show their prefix', async ({
  page,
  baseURL,
}) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text())
  })
  const worker = page.waitForEvent('worker')
  await page.goto('/')
  const first = page.getByRole('img', { name: 'PDF page 1' })
  await expect(first).toBeVisible()
  expect((await worker).url()).toBe(`${baseURL}/assets/transloadit-viewer/pdf.worker.min.mjs`)
  function pixel(element: Element, fraction: number): number[] {
    if (!(element instanceof HTMLCanvasElement)) throw new Error('Expected PDF page canvas')
    const ctx = element.getContext('2d')
    if (!ctx) throw new Error('Missing canvas context')
    return [...ctx.getImageData(Math.floor(element.width * fraction), 5, 1, 1).data]
  }
  expect(await first.evaluate(pixel, 0.25)).toEqual([255, 0, 0, 255])
  const reader = page.getByRole('region', { name: 'Lecture slides' })
  await reader.focus()
  await reader.press('ArrowRight')
  const second = page.getByRole('img', { name: 'PDF page 2' })
  await expect(second).toBeVisible()
  expect([await second.evaluate(pixel, 0.25), await second.evaluate(pixel, 0.75)].sort()).toEqual([
    [0, 0, 0, 255],
    [255, 255, 255, 255],
  ])
  await expect(reader.getByRole('img')).toHaveCount(1)
  await expect(reader).toBeFocused()
  await expect(reader.getByRole('link', { name: 'Open original PDF' })).toHaveCount(0)
  await expect(page.getByLabel('PDF loads')).toHaveText('1')
  await page.setViewportSize({ width: 320, height: 600 })
  await expect
    .poll(() =>
      second.evaluate((el) =>
        el instanceof HTMLCanvasElement ? el.width / window.devicePixelRatio : 0,
      ),
    )
    .toBeCloseTo(304, 0)
  await page.getByRole('button', { name: 'Open notes' }).click()
  const notes = page.getByRole('article', { name: 'Notes' })
  await expect(notes.getByText('Preview truncated to the first 2 MiB.')).toBeVisible()
  await expect(notes.getByText(/Showing Markdown as plain text/)).toBeVisible()
  await notes.evaluate((el) => el.style.setProperty('--tl-viewer-padding', '11px'))
  await expect(notes).toHaveCSS('padding-left', '11px')
  const literal = await notes.locator('pre').textContent()
  expect(literal?.length).toBe(2 * 1024 * 1024)
  expect(literal?.at(0)).toBe('é')
  expect(errors).toEqual([])
})

test('recovers from a missing worker on the same document', async ({ page }) => {
  await page.goto('/?missingWorker')
  await expect(page.getByText('network', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Retry PDF' }).click()
  await expect(page.getByRole('img', { name: 'PDF page 1' })).toBeVisible()
  await expect(page.getByLabel('PDF loads')).toHaveText('1')
})

test('opens by range, then renews the denied range when jumping to another page', async ({
  page,
  request,
}) => {
  const ranges: { url: string; range?: string; status: number }[] = []
  page.on('response', (response) => {
    if (response.url().includes('/ranges/'))
      ranges.push({
        url: response.url(),
        range: response.request().headers().range,
        status: response.status(),
      })
  })
  await page.goto('/?ranges')
  await expect(page.getByText('Lecture notes', { exact: true })).toBeVisible()
  const firstRange = ranges.find((entry) => entry.status === 206)
  expect(firstRange?.range).toMatch(/^bytes=/)
  if (!firstRange) throw new Error('Missing first range')
  expect((await request.get(new URL('/expire', firstRange.url).href)).status()).toBe(204)
  const input = page.getByRole('spinbutton', { name: 'Page number' })
  const renewed = page.waitForRequest('**/ranges/fresh')
  await input.fill('2')
  await input.press('Enter')
  await renewed
  await expect(page.getByRole('img', { name: 'PDF page 1' })).toBeVisible()
  expect((await request.get(new URL('/resume', firstRange.url).href)).status()).toBe(204)
  await expect(page.getByRole('img', { name: 'PDF page 2' })).toBeVisible()
  await expect(page.getByRole('status').filter({ hasText: 'Page 2 of 5' })).toBeVisible()
  const denied = ranges.find((entry) => entry.status === 403)
  expect(denied?.range).toMatch(/^bytes=/)
  expect(ranges).toContainEqual({
    url: new URL('/ranges/fresh', firstRange.url).href,
    range: denied?.range,
    status: 206,
  })
  await expect(page.getByLabel('PDF loads')).toHaveText('1')
  await page.getByRole('region', { name: 'Lecture slides' }).press('PageUp')
  await expect(page.getByRole('img', { name: 'PDF page 1' })).toBeVisible()
  await expect(input).toHaveValue('1')
})

test('times out a stalled PDF response body', async ({ page }) => {
  await page.goto('/?stalled')
  await expect(page.getByText('network', { exact: true })).toBeVisible()
})

test('zooms selectable text with the canvas and fits the available page height', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1100, height: 800 })
  await page.goto('/')
  const reader = page.getByRole('region', { name: 'Lecture slides' })
  await reader.evaluate((el) => el.style.setProperty('--tl-viewer-pdf-height', '120px'))
  const text = reader.getByText('Lecture notes', { exact: true })
  await expect(text).toBeVisible()
  const selected = await text.evaluate((el) => {
    const range = document.createRange()
    range.selectNodeContents(el)
    const selection = window.getSelection()
    selection?.removeAllRanges()
    selection?.addRange(range)
    return selection?.toString()
  })
  expect(selected).toBe('Lecture notes')

  await expect(reader.getByRole('button', { name: 'Fit page', pressed: true })).toBeVisible()
  const canvas = reader.getByRole('img', { name: 'PDF page 1' })
  await expect(canvas).toHaveCSS('height', '120px')
  await reader.getByRole('button', { name: 'Zoom in' }).click()
  await expect(canvas).toHaveCSS('height', '150px')
  await expect(reader.getByRole('button', { name: 'Fit page', pressed: false })).toBeVisible()
  await expect(reader.getByRole('button', { name: 'Fit width', pressed: false })).toBeVisible()
  await reader.getByRole('button', { name: 'Zoom out' }).click()
  await expect(canvas).toHaveCSS('height', '120px')
  await reader.evaluate((el) => el.style.setProperty('--tl-viewer-pdf-height', '0px'))
  await expect(canvas).toHaveCSS('height', '120px')
  await reader.evaluate((el) => el.style.setProperty('--tl-viewer-pdf-height', '160px'))
  await expect(canvas).toHaveCSS('height', '120px')
  await reader.getByRole('button', { name: 'Fit page' }).click()
  await expect(canvas).toHaveCSS('height', '160px')
  await reader.getByRole('button', { name: 'Fit width' }).click()
  await expect.poll(() => canvas.evaluate((el) => el.clientHeight)).toBeGreaterThan(120)
  const zoomIn = reader.getByRole('button', { name: 'Zoom in' })
  const zoomOut = reader.getByRole('button', { name: 'Zoom out' })
  await zoomIn.click({ clickCount: 7 })
  await expect(zoomIn).toBeDisabled()
  await reader.getByRole('button', { name: 'Fit width' }).click()
  await zoomOut.click({ clickCount: 7 })
  await expect(zoomOut).toBeDisabled()
})

test('rotates the grant on page five and uses it for the next range', async ({ page }) => {
  await page.goto('/?ranges')
  const input = page.getByRole('spinbutton', { name: 'Page number' })
  await input.fill('5')
  await input.press('Enter')
  const fifth = page.getByRole('img', { name: 'PDF page 5' })
  await expect(fifth).toBeVisible()
  await page.getByRole('button', { name: 'Extend expiry' }).click()
  await expect(fifth).toBeVisible()
  await page.getByRole('button', { name: 'Rotate URL' }).click()
  await expect(fifth).toBeVisible()
  await expect(input).toHaveValue('5')
  const range = page.waitForRequest(
    (request) => request.url().includes('/ranges/') && !!request.headers().range,
  )
  await input.fill('2')
  await input.press('Enter')
  expect(new URL((await range).url()).pathname).toBe('/ranges/rotated')
  await expect(page.getByRole('img', { name: 'PDF page 2' })).toBeVisible()
  await expect(page.getByLabel('PDF loads')).toHaveText('1')
  await expect(page.getByLabel('Grant renewals')).toHaveText('0')
  await page.getByRole('button', { name: 'Switch version' }).click()
  await expect(page.getByRole('img', { name: 'PDF page 1' })).toBeVisible()
  await expect(page.getByLabel('PDF loads')).toHaveText('2')
})

test('opens a portal PDF from a lazy grant with Safari 17.0 APIs', async ({ page }) => {
  function safari17(): void {
    Reflect.deleteProperty(URL, 'parse')
    Reflect.deleteProperty(AbortSignal, 'any')
    Reflect.deleteProperty(Promise, 'withResolvers')
    Reflect.deleteProperty(ArrayBuffer.prototype, 'transferToFixedLength')
    Reflect.deleteProperty(Response.prototype, 'bytes')
    Reflect.deleteProperty(Blob.prototype, 'bytes')
  }
  await page.addInitScript(safari17)
  // Page init scripts don't run in module workers.
  await page.route('**/pdf.worker.min.mjs', async (route) => {
    const response = await route.fetch()
    await route.fulfill({ response, body: `(${safari17.toString()})();\n${await response.text()}` })
  })
  await page.goto('/?lazy')
  await expect(page.getByText('Lecture notes', { exact: true })).toBeVisible()
  await expect(page.getByLabel('Grant renewals')).toHaveText('1')
  await page.getByRole('button', { name: 'Next page' }).click()
  await expect(page.getByRole('img', { name: 'PDF page 2' })).toBeVisible()
})

test('built-in Retry returns keyboard focus to the reader', async ({ page }) => {
  await page.route(
    '**/report',
    (route) => route.fulfill({ status: 503, headers: { 'Access-Control-Allow-Origin': '*' } }),
    { times: 1 },
  )
  await page.goto('/?defaultError')
  const retry = page.getByRole('button', { name: 'Retry PDF' })
  await retry.focus()
  await retry.press('Enter')
  await expect(page.getByRole('img', { name: 'PDF page 1' })).toBeVisible()
  const reader = page.getByRole('region', { name: 'Lecture slides' })
  await expect(reader).toBeFocused()
  await expect(reader).toHaveCSS('outline-style', 'solid', { pseudo: 'after' })
})

test('native frame times out, retries and clears its loading indicator', async ({ page }) => {
  let unblock = () => {}
  const hold = new Promise<void>((resolve) => {
    unblock = resolve
  })
  await page.route(
    '**/frame',
    async (route) => {
      await hold
      await route.abort()
    },
    { times: 1 },
  )
  await page.goto('/?frame', { waitUntil: 'domcontentloaded' })
  await expect(page.getByRole('status')).toHaveText('Loading PDF…')
  const retry = page.getByRole('button', { name: 'Retry PDF' })
  await expect(retry).toBeVisible()
  unblock()
  await retry.press('Enter')
  await expect(page.frameLocator('iframe').getByText('Frame loaded')).toHaveCount(1)
  await expect(page.getByRole('status')).toHaveCount(0)
  await expect(page.getByTitle('Native slides')).toBeFocused()
})

test('horizontal swipes turn pages in both directions', async ({ page }) => {
  await page.goto('/')
  const first = page.getByRole('img', { name: 'PDF page 1' })
  const second = page.getByRole('img', { name: 'PDF page 2' })
  await expect(first).toBeVisible()
  await first.dispatchEvent('touchstart', {
    touches: [{ identifier: 1, clientX: 240, clientY: 80 }],
  })
  await first.dispatchEvent('touchend', {
    touches: [],
    changedTouches: [{ identifier: 1, clientX: 70, clientY: 84 }],
  })
  await expect(second).toBeVisible()
  await second.dispatchEvent('touchstart', {
    touches: [{ identifier: 1, clientX: 70, clientY: 84 }],
  })
  await second.dispatchEvent('touchend', {
    touches: [],
    changedTouches: [{ identifier: 1, clientX: 240, clientY: 80 }],
  })
  await expect(first).toBeVisible()
})

test('a failed page jump retains the requested page, zoom and controls through retry', async ({
  page,
}) => {
  await page.goto('/?ranges')
  const reader = page.getByRole('region', { name: 'Lecture slides' })
  const status = reader.getByRole('status')
  await expect(status).toContainText('Page 1 of 5')
  const fitted = await status.textContent()
  await reader.getByRole('button', { name: 'More actions' }).click()
  await reader.getByRole('button', { name: 'Zoom in' }).click()
  await expect(status).not.toHaveText(fitted ?? '')
  const zoomed = await status.textContent()
  if (!zoomed) throw new Error('Missing zoomed position')
  await page.route(
    '**/ranges/old',
    (route) =>
      route.fulfill({
        status: 500,
        headers: { 'Access-Control-Allow-Origin': '*' },
      }),
    { times: 1 },
  )
  const input = reader.getByRole('spinbutton', { name: 'Page number' })
  await input.fill('2')
  const retry = reader.getByRole('button', { name: 'Retry PDF' })
  await expect(retry).toBeVisible()
  await expect(input).toHaveValue('2')
  await expect(status).toHaveText(zoomed.replace('Page 1', 'Page 2'))
  let resume = () => {}
  const response = new Promise<void>((resolve) => {
    resume = resolve
  })
  await page.route(
    '**/ranges/old',
    async (route) => {
      await response
      await route.continue()
    },
    { times: 1 },
  )
  await retry.click()
  try {
    await expect(status).toHaveText('Loading PDF…')
    await expect(reader.getByRole('img')).toHaveCount(0)
  } finally {
    resume()
  }
  await expect(reader.getByRole('img', { name: 'PDF page 2' })).toBeVisible()
  await expect(status).toHaveText(zoomed.replace('Page 1', 'Page 2'))
})

test('a worker that never answers times out and can be retried', async ({ page }) => {
  await page.route(
    '**/pdf.worker.min.mjs',
    (route) =>
      route.fulfill({
        contentType: 'application/javascript',
        body: '/* Worker accepts messages but never replies. */',
      }),
    { times: 1 },
  )
  await page.goto('/?deadline')
  const retry = page.getByRole('button', { name: 'Retry PDF' })
  await expect(retry).toBeVisible()
  await retry.click()
  await expect(page.getByRole('img', { name: 'PDF page 1' })).toBeVisible()
})

test('a slowly progressing response may outlive the inactivity timeout', async ({ page }) => {
  await page.goto('/?slow&deadline')
  await expect(page.getByRole('img', { name: 'PDF page 1' })).toBeVisible()
})

test('a render suspended in a hidden tab gets its deadline when the reader returns', async ({
  page,
}) => {
  await page.goto('/?deadline')
  await expect(page.getByRole('img', { name: 'PDF page 1' })).toBeVisible()
  await page.getByRole('button', { name: 'Next page' }).evaluate(async (button) => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true })
    document.dispatchEvent(new Event('visibilitychange'))
    const requestFrame = window.requestAnimationFrame
    window.requestAnimationFrame = () => 0
    if (button instanceof HTMLButtonElement) button.click()
    // Keep the page suspended for longer than the fixture's 1.2 s render budget.
    await new Promise((resolve) => setTimeout(resolve, 1600))
    window.requestAnimationFrame = requestFrame
  })
  await expect(page.getByRole('navigation')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Retry PDF' })).toHaveCount(0)
  await page.evaluate(() => {
    Reflect.deleteProperty(document, 'hidden')
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await page.getByRole('button', { name: 'Retry PDF' }).click()
  await expect(page.getByRole('img', { name: 'PDF page 2' })).toBeVisible()
})

test('a font that never loads exposes Retry before the first paint', async ({ page }) => {
  await page.addInitScript(() => {
    const load = FontFace.prototype.load
    FontFace.prototype.load = () => {
      FontFace.prototype.load = load
      document.title = 'Waiting for PDF font'
      return new Promise<FontFace>(() => {})
    }
  })
  await page.goto('/?deadline')
  await expect(page).toHaveTitle('Waiting for PDF font')
  await page.getByRole('button', { name: 'Retry PDF' }).click()
  await expect(page.getByRole('img', { name: 'PDF page 1' })).toBeVisible()
})

test('a stalled render after the first paint times out', async ({ page }) => {
  await page.goto('/?deadline')
  await expect(page.getByRole('img', { name: 'PDF page 1' })).toBeVisible()
  const next = page.getByRole('button', { name: 'Next page' })
  await next.evaluate((button) => {
    window.requestAnimationFrame = () => 0
    if (button instanceof HTMLButtonElement) button.click()
  })
  await expect(page.getByRole('button', { name: 'Retry PDF' })).toHaveCount(1)
})

test('a 390px reader shows one toolbar row and sizes landscape slides to the page', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/?focus&start=2')
  const reader = page.getByRole('region', { name: 'Lecture slides' })
  await reader.evaluate((el) => el.parentElement?.style.setProperty('height', '620px'))
  const canvas = reader.getByRole('img', { name: 'PDF page 2' })
  await expect(canvas).toBeVisible()
  await expect(reader).toBeFocused()
  await expect(reader).toHaveCSS('outline-style', 'solid')
  await expect(reader).toHaveCSS('outline-style', 'solid', { pseudo: 'after' })
  const nav = reader.getByRole('navigation')
  const more = nav.getByRole('button', { name: 'More actions' })
  const previous = nav.getByRole('button', { name: 'Previous page' })
  expect((await previous.boundingBox())?.y).toBe((await more.boundingBox())?.y)
  await expect(nav.getByRole('spinbutton')).toBeVisible()
  await expect(reader.getByRole('status')).toContainText('Page 2 of 2')
  const bounds = await canvas.boundingBox()
  expect(bounds?.height).toBeCloseTo((bounds?.width ?? 0) / 2, 0)
  expect(await reader.evaluate((el) => el.getBoundingClientRect().bottom)).toBeCloseTo(
    (bounds?.y ?? 0) + (bounds?.height ?? 0),
    0,
  )
  await more.click()
  await nav.getByRole('button', { name: 'Fit page' }).click()
  await expect(more).toBeFocused()
  await more.click()
  await expect(nav.getByRole('button', { name: 'Fit page', pressed: true })).toBeVisible()
})

test('all toolbar controls fit a 322px reader under a host hidden reset', async ({ page }) => {
  await page.goto('/')
  const reader = page.getByRole('region', { name: 'Lecture slides' })
  await reader.evaluate((el) => {
    el.style.width = '322px'
  })
  const nav = reader.getByRole('navigation')
  const previous = nav.getByRole('button', { name: 'Previous page' })
  const more = nav.getByRole('button', { name: 'More actions' })
  await expect(previous).toHaveAttribute('title', 'Previous page')
  await expect(previous.locator('svg')).toBeVisible()
  await expect(nav.getByRole('button', { name: 'Next page' })).toHaveAttribute('title', 'Next page')
  await expect(nav.getByRole('button', { name: 'Expand reader' })).toHaveAttribute(
    'title',
    'Expand reader',
  )
  await expect(more).toHaveAttribute('title', 'More actions')
  const buttons = await nav.getByRole('button').all()
  const bounds = await nav.boundingBox()
  if (!bounds) throw new Error('Missing toolbar')
  for (const control of [...buttons, nav.getByRole('spinbutton')]) {
    const box = await control.boundingBox()
    if (!box) throw new Error('Missing toolbar control')
    expect(box.width).toBeGreaterThanOrEqual(44)
    expect(box.height).toBeGreaterThanOrEqual(44)
    expect(box.y + box.height / 2).toBeCloseTo(bounds.y + bounds.height / 2, 0)
    expect(box.x).toBeGreaterThanOrEqual(bounds.x)
    expect(box.x + box.width).toBeLessThanOrEqual(bounds.x + 322)
  }
  await more.click()
  await expect(nav.getByRole('button', { name: 'Zoom in' })).toBeVisible()
  await expect(nav.getByRole('button', { name: 'Zoom out' })).toBeVisible()
})

for (const fallback of [false, true]) {
  test(`expands the reader and restores focus on Escape (fallback ${fallback})`, async ({
    page,
  }) => {
    if (fallback)
      await page.addInitScript(() => {
        Object.defineProperty(Element.prototype, 'requestFullscreen', { value: undefined })
        HTMLElement.prototype.hidePopover = () => {
          throw new Error('Popover already dismissed')
        }
      })
    await page.goto('/')
    const reader = page.getByRole('region', { name: 'Lecture slides' })
    const expand = reader.getByRole('button', { name: 'Expand reader' })
    await expand.click()
    await expect(reader.getByRole('button', { name: 'Exit fullscreen' })).toBeVisible()
    expect(await reader.evaluate((el) => el.clientHeight)).toBeCloseTo(
      await page.evaluate(() => innerHeight),
      -1,
    )
    if (fallback) {
      await page.getByText('Switch version', { exact: true }).evaluate((button) => {
        if (button instanceof HTMLButtonElement) button.focus()
      })
      await expect(reader.getByRole('button', { name: 'Exit fullscreen' })).toBeFocused()
    }
    const more = reader.getByRole('button', { name: 'More actions' })
    await more.click()
    await reader.getByRole('button', { name: 'Fit page' }).focus()
    await page.keyboard.press('Escape')
    await expect(more).toBeFocused()
    await expect(more).toHaveAttribute('aria-expanded', 'false')
    await expect(
      reader.getByRole('button', { name: 'Exit fullscreen', pressed: true }),
    ).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(expand).toBeFocused()
    const hostButton = page.getByRole('button', { name: 'Switch version' })
    await hostButton.focus()
    await expect(hostButton).toBeFocused()
    await expect(reader.getByRole('img', { name: 'PDF page 1' })).toBeVisible()
  })
}

for (const mode of ['expanded controls', 'popover', 'More actions', 'pending request']) {
  test(`immediate Escape stays in the PDF reader (${mode})`, async ({ page }) => {
    await page.goto('/?lightbox')
    const dialog = page.getByRole('dialog', { name: 'Album preview' })
    const reader = dialog.getByRole('region', { name: 'Exhibition schedule' })
    const slide = reader.getByRole('img', { name: 'PDF page 1' })
    await expect(slide).toBeVisible()
    const trigger =
      mode === 'More actions'
        ? reader.getByRole('button', { name: 'More actions', expanded: false })
        : reader.getByRole('button', { name: 'Expand reader', pressed: false })

    // Some browsers leave focus on the host when a button is clicked.
    await dialog.focus()
    // A round trip to Playwright would give a passive effect time to install the listener.
    await trigger.evaluate((button, mode) => {
      if (!(button instanceof HTMLButtonElement)) throw new Error('Expected a toolbar button')
      const reader = button.closest('section')
      if (!reader) throw new Error('Missing PDF reader')
      const pressEscape = (): void => {
        const target = mode === 'More actions' ? document.activeElement : button
        if (!target) throw new Error('Missing keyboard target')
        target.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
        )
      }
      const fallback = mode === 'popover'
      if (fallback || mode === 'pending request')
        reader.requestFullscreen = () => Promise.reject(new TypeError('Fullscreen denied'))
      if (mode === 'pending request') {
        button.click()
        pressEscape()
        return
      }
      const attribute = mode === 'More actions' ? 'aria-expanded' : 'aria-pressed'
      return new Promise<void>((resolve) => {
        const observer = new MutationObserver(() => {
          const open = fallback
            ? reader.matches(':popover-open')
            : button.getAttribute(attribute) === 'true'
          if (!open) return
          observer.disconnect()
          pressEscape()
          resolve()
        })
        observer.observe(fallback ? reader : button, {
          attributeFilter: [fallback ? 'popover' : attribute],
        })
        button.click()
      })
    }, mode)

    await expect(trigger).toBeFocused()
    await expect(slide).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('button', { name: 'Open PDF' })).toBeVisible()
  })
}

for (const timing of ['before entry', 'at entry', 'browser exit']) {
  test(`immediate Escape during native fullscreen (${timing})`, async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'Desktop fullscreen API')
    await page.goto('/?lightbox')
    const dialog = page.getByRole('dialog', { name: 'Album preview' })
    await expect(dialog.getByRole('img', { name: 'PDF page 1' })).toBeVisible()
    const expand = dialog.getByRole('button', { name: 'Expand reader', pressed: false })
    await expand.evaluate((button, timing) => {
      const reader = button.closest('section')
      if (!reader || !(button instanceof HTMLButtonElement)) throw new Error('Missing reader')
      const request = reader.requestFullscreen.bind(reader)
      const pressEscape = (): void => {
        button.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
        )
      }
      let entry: Promise<void> | undefined
      reader.requestFullscreen = () => {
        entry = request().then(async () => {
          if (document.fullscreenElement !== reader) throw new Error('Expected native fullscreen')
          if (timing === 'at entry') pressEscape()
          // Browsers can consume Escape themselves without dispatching a keydown.
          if (timing === 'browser exit') await document.exitFullscreen()
        })
        return entry
      }
      button.click()
      if (!entry) throw new Error('Expected a fullscreen request')
      if (timing === 'before entry') pressEscape()
      return entry
    }, timing)
    await expect.poll(() => page.evaluate(() => !document.fullscreenElement)).toBe(true)
    await expect(expand).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('button', { name: 'Open PDF' })).toBeVisible()
  })
}

test('fullscreen entry and exit follow the reader inside a shadow root', async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== 'chromium', 'Desktop fullscreen API')
  await page.goto('/?lightbox')
  const dialog = page.getByRole('dialog', { name: 'Album preview' })
  await expect(dialog.getByRole('img', { name: 'PDF page 1' })).toBeVisible()
  await dialog.evaluate((element) => {
    const root = element.parentElement
    if (!root) throw new Error('Missing host root')
    const host = document.createElement('div')
    document.body.append(host)
    host.attachShadow({ mode: 'open' }).append(root)
  })
  const expand = dialog.getByRole('button', { name: 'Expand reader' })
  await expand.click()
  await expect(dialog.getByRole('button', { name: 'Exit fullscreen' })).toBeFocused()
  await page.evaluate(() => document.exitFullscreen())
  await expect(expand).toBeFocused()
})

test('a pending request lets an unrelated dialog handle Escape', async ({ page }) => {
  await page.goto('/')
  const reader = page.getByRole('region', { name: 'Lecture slides' })
  await reader.evaluate((element) => {
    element.requestFullscreen = () => new Promise(() => {})
  })
  await reader.getByRole('button', { name: 'Expand reader' }).click()
  await page.evaluate(() => {
    const dialog = document.createElement('dialog')
    dialog.textContent = 'Other dialog'
    document.body.append(dialog)
    dialog.showModal()
  })
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
})

test('detaching a fullscreen reader releases Escape to the host', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Desktop fullscreen API')
  await page.goto('/?lightbox')
  const dialog = page.getByRole('dialog', { name: 'Album preview' })
  const expand = dialog.getByRole('button', { name: 'Expand reader' })
  await expand.click()
  await expect(dialog.getByRole('button', { name: 'Exit fullscreen' })).toBeVisible()
  await dialog.evaluate(async (element) => {
    const parent = element.parentElement
    if (!parent || !document.fullscreenElement) throw new Error('Expected native fullscreen')
    const exited = new Promise((resolve) =>
      document.addEventListener('fullscreenchange', resolve, { once: true }),
    )
    element.remove()
    await exited
    parent.append(element)
  })
  await expect(expand).toBeVisible()
  await expand.focus()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('button', { name: 'Open PDF' })).toBeVisible()
})

test('a fullscreen request resolving after detachment leaves the reader collapsed', async ({
  page,
}) => {
  await page.goto('/')
  const expand = page.getByRole('button', { name: 'Expand reader' })
  await expand.evaluate(async (button) => {
    const reader = button.closest('section')
    const parent = reader?.parentElement
    if (!reader || !parent || !(button instanceof HTMLButtonElement))
      throw new Error('Missing reader')
    reader.requestFullscreen = () => {
      reader.remove()
      return Promise.resolve()
    }
    button.click()
    await new Promise(requestAnimationFrame)
    parent.prepend(reader)
  })
  await expect(expand).toHaveAttribute('aria-pressed', 'false')
})

test.describe('host dialog wheel scrolling', () => {
  // Playwright can send native wheel input to WebKit in desktop mode.
  test.use({ isMobile: false })

  test('wheel scrolling over a focused fitted page scrolls the host dialog', async ({ page }) => {
    await page.goto('/?focus')
    const reader = page.getByRole('region', { name: 'Lecture slides' })
    const slide = reader.getByRole('img', { name: 'PDF page 1' })
    await expect(slide).toBeVisible()
    await reader.evaluate((el) => {
      const root = el.parentElement
      if (!root) throw new Error('Missing reader root')
      const dialog = document.createElement('dialog')
      dialog.style.height = '300px'
      dialog.style.width = '340px'
      dialog.style.overflowY = 'auto'
      document.body.append(dialog)
      dialog.append(root)
      root.style.paddingBottom = '600px'
      dialog.showModal()
    })
    await reader.focus()
    await expect(reader).toBeFocused()
    await reader.getByText('Lecture notes', { exact: true }).hover()
    await page.mouse.wheel(0, 90)
    await expect
      .poll(() => page.getByRole('dialog').evaluate((el) => el.scrollTop))
      .toBeGreaterThan(0)
    await expect(reader.getByRole('spinbutton')).toHaveValue('1')
  })
})

test('fits the remaining container height and turns a wheel gesture at the page edge', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1100, height: 800 })
  await page.goto('/')
  const reader = page.getByRole('region', { name: 'Lecture slides' })
  await reader.evaluate((el) => el.parentElement?.style.setProperty('height', '300px'))
  await reader.getByRole('button', { name: 'Fit page' }).click()
  const first = reader.getByRole('img', { name: 'PDF page 1' })
  await expect
    .poll(() =>
      first.evaluate((el) =>
        Math.abs(
          el.getBoundingClientRect().bottom -
            (el.closest('section')?.getBoundingClientRect().bottom ?? 0),
        ),
      ),
    )
    .toBeLessThan(1)
  expect(await first.evaluate((el) => el.getBoundingClientRect().left)).toBeGreaterThan(150)
  await reader.getByRole('button', { name: 'Fit width' }).click()
  await expect.poll(() => first.evaluate((el) => el.clientHeight)).toBeGreaterThan(400)
  const viewport = reader.locator('.tl-pdf-viewport')
  await viewport.evaluate((el) => {
    el.scrollTop = el.scrollHeight
  })
  await first.dispatchEvent('wheel', { deltaY: 75 })
  const second = reader.getByRole('img', { name: 'PDF page 2' })
  await expect(second).toBeVisible()
  await expect.poll(() => viewport.evaluate((el) => el.scrollTop)).toBe(0)
  // A later gesture at the top goes back. Momentum from the first one must not skip pages.
  await expect(async () => {
    await second.dispatchEvent('wheel', { deltaY: -75 }, { timeout: 500 })
    await expect(first).toBeVisible({ timeout: 250 })
  }).toPass({ timeout: 3000 })
})

test('a fresh edge gesture turns one page and trackpad momentum cannot turn another', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1100, height: 800 })
  await page.goto('/?ranges&start=3')
  const reader = page.getByRole('region', { name: 'Lecture slides' })
  await reader.evaluate((el) => el.style.setProperty('--tl-viewer-pdf-height', '120px'))
  await expect(reader.getByRole('img', { name: 'PDF page 3' })).toBeVisible()
  await reader.getByRole('button', { name: 'Fit width' }).click()
  await expect(reader.getByRole('img')).toHaveCSS('width', '1084px')
  const input = reader.getByRole('spinbutton')
  const viewport = reader.locator('.tl-pdf-viewport')
  const startOutside = await viewport.evaluate((el) => {
    const init = { bubbles: true, cancelable: true, deltaY: 60 }
    el.scrollTop = el.scrollHeight
    document.dispatchEvent(new WheelEvent('wheel', init))
    return el.dispatchEvent(new WheelEvent('wheel', init))
  })
  expect(startOutside).toBe(true)
  await expect(input).toHaveValue('3')

  // A pause separates physical gestures. Within one flick the browser can reach the
  // bottom and deliver many more wheel events, even after a replacement page paints.
  await delay(250)
  const reachedEdge = await viewport.evaluate((el) => {
    const init = { bubbles: true, cancelable: true, deltaY: 60 }
    el.scrollTop = 0
    el.dispatchEvent(new WheelEvent('wheel', init))
    el.scrollTop = el.scrollHeight
    return el.dispatchEvent(new WheelEvent('wheel', init))
  })
  expect(reachedEdge).toBe(true)
  await expect(input).toHaveValue('3')

  await delay(250)
  const momentum = await viewport.evaluate((el) => {
    const wheel = () =>
      el.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: 60 }))
    wheel()
    return window.setInterval(wheel, 16)
  })
  try {
    await expect(reader.getByRole('img', { name: 'PDF page 4' })).toBeVisible()
    const continuation = await viewport.evaluate((el) => {
      el.scrollTop = el.scrollHeight
      return el.dispatchEvent(
        new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: 60 }),
      )
    })
    expect(continuation).toBe(true)
    await expect(input).toHaveValue('4')
  } finally {
    await page.evaluate((id) => clearInterval(id), momentum)
  }
})

test('fit page respects a clipping dialog around an auto-height reader', async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 800 })
  await page.goto('/')
  const reader = page.getByRole('region', { name: 'Lecture slides' })
  await reader.evaluate((el) => {
    const parent = el.parentElement
    if (!parent) throw new Error('Missing dialog')
    parent.style.overflow = 'hidden'
    const dialog = document.createElement('div')
    dialog.setAttribute('role', 'dialog')
    dialog.style.maxHeight = '255px'
    dialog.style.overflow = 'auto'
    parent.before(dialog)
    dialog.append(parent)
  })
  await reader.getByRole('button', { name: 'Fit page' }).click()
  const dialog = page.getByRole('dialog')
  await expect
    .poll(async () => {
      const container = await dialog.boundingBox()
      const sheet = await dialog.getByRole('img').boundingBox()
      if (!container || !sheet) return Number.POSITIVE_INFINITY
      return Math.abs(sheet.y + sheet.height - (container.y + container.height))
    })
    .toBeLessThan(1)
})

test('a narrow reader in a wide lightbox opens at Fit width and localizes the counter and zoom', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/?lightbox&narrow&language=fr-FR')
  const reader = page.getByRole('region', { name: 'Exhibition schedule' })
  const more = reader.getByRole('button', { name: 'More actions' })
  await more.click()
  await expect(reader.getByRole('button', { name: 'Fit width', pressed: true })).toBeVisible()
  await expect(reader.getByRole('spinbutton')).toHaveAttribute('aria-valuetext', 'Page 1 sur 125')
  const format = new Intl.NumberFormat('fr-FR', { style: 'percent' })
  const scale = 322 / 595
  await expect(reader.getByText(format.format(scale), { exact: true })).toBeVisible()
  await reader.getByRole('button', { name: 'Zoom in' }).click()
  const percentage = format.format(scale * 1.25)
  await expect(reader.getByText(percentage, { exact: true })).toBeVisible()
  await expect(reader.getByRole('status')).toContainText(percentage)
  await reader.getByRole('button', { name: 'Next page' }).click()
  await expect(reader.getByRole('spinbutton')).toHaveAttribute('aria-valuetext', 'Page 2 sur 125')
  await reader.getByRole('spinbutton').fill('')
  await expect(reader.getByRole('spinbutton')).not.toHaveAttribute('aria-valuetext', /.+/)
  await reader.evaluate((el) => {
    const host = el.closest<HTMLElement>('[lang]')
    if (!host) throw new Error('Missing language on fixture')
    host.lang = 'tr'
  })
  await more.click()
  await expect(
    reader.getByText(new Intl.NumberFormat('tr', { style: 'percent' }).format(scale * 1.25), {
      exact: true,
    }),
  ).toBeVisible()
})

test('a landscape lightbox fits the whole page when it clips a taller reader', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 1000 })
  await page.goto('/?lightbox&shortStage')
  const reader = page.getByRole('region', { name: 'Exhibition schedule' })
  await expect(reader.getByRole('img')).toBeVisible()
  await reader.getByRole('button', { name: 'More actions' }).click()
  await expect(reader.getByRole('button', { name: 'Fit page', pressed: true })).toBeVisible()
})

test('a full-height loading indicator gives way to the fitted PDF', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/?lightbox&fullLoader')
  const reader = page.getByRole('region', { name: 'Exhibition schedule' })
  await expect(reader.getByRole('img')).toBeVisible()
  await expect(reader.getByRole('button', { name: 'Fit page', pressed: true })).toBeVisible()
})

test('an explicit Fit width overrides the wide reader default', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/?lightbox&fitWidth')
  await expect(page.getByRole('button', { name: 'Fit width', pressed: true })).toBeVisible()
  await expect(page.getByRole('img')).toHaveCSS('width', '1248px')
})

test('opening by pointer or keyboard moves focus and preserves the keyboard ring', async ({
  page,
}) => {
  await page.goto('/?lightbox&opener')
  const open = page.getByRole('button', { name: 'Open PDF' })
  const reader = page.getByRole('region', { name: 'Exhibition schedule' })
  await open.click()
  await expect(reader).toBeFocused()
  await expect(reader).toHaveCSS('outline-style', 'none')
  await expect(reader).toHaveCSS('content', 'none', { pseudo: 'after' })
  await page.reload()
  await open.press('Enter')
  await expect(reader).toBeFocused()
  await expect(reader).toHaveCSS('outline-style', 'solid')
  await expect(reader).toHaveCSS('outline-style', 'solid', { pseudo: 'after' })
})

test('Fit page follows a flex lightbox clipping an auto-height scroll container', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/?lightbox')
  const reader = page.getByRole('region', { name: 'Exhibition schedule' })
  const paper = reader.getByRole('img', { name: 'PDF page 1' })
  const stage = page.getByRole('region', { name: 'Preview area' })
  const fit = reader.getByRole('button', { name: 'Fit page' })
  await expect(fit).toHaveAttribute('aria-pressed', 'true')
  await fit.focus()
  await fit.press('Enter')
  await expect(fit).toBeFocused()
  await expect(fit).toHaveCSS('outline-style', 'solid')
  await expect(fit).toHaveAttribute('aria-pressed', 'true')
  const checkFit = async (): Promise<void> => {
    await expect(async () => {
      const area = await stage.boundingBox()
      const canvas = await paper.boundingBox()
      const toolbar = await reader.getByRole('navigation').boundingBox()
      if (!area || !canvas || !toolbar) throw new Error('Missing lightbox content')
      expect(canvas.y).toBeGreaterThanOrEqual(toolbar.y + toolbar.height - 1)
      expect(canvas.height).toBeCloseTo(area.y + area.height - toolbar.y - toolbar.height, 0)
      expect(canvas.y + canvas.height).toBeLessThanOrEqual(area.y + area.height + 0.5)
    }).toPass({ timeout: 5000 })
  }
  await checkFit()
  await stage.evaluate((el) => {
    el.style.flex = '0 0 220px'
  })
  await checkFit()
  await stage.evaluate((el) => {
    el.style.flexBasis = '222px'
  })
  await checkFit()
  await stage.evaluate((el) => {
    el.scrollTop = 1
  })
  await expect.poll(() => stage.evaluate((el) => el.scrollTop)).toBe(1)
  await checkFit()
  await page.getByRole('dialog').evaluate((dialog) => {
    dialog.style.transform = 'scale(0.75)'
    dialog.style.transformOrigin = 'top left'
  })
  await stage.evaluate((el) => {
    el.style.flexBasis = '240px'
  })
  await checkFit()
})

test('Fit page refreshes its intersection once per frame during a scroll burst', async ({
  page,
}) => {
  await page.goto('/?lightbox')
  await expect(page.getByText('Exhibition schedule', { exact: true })).toBeVisible()
  const stage = page.getByRole('region', { name: 'Preview area' })
  const counts = await stage.evaluate(async (el) => {
    const nextFrame = (): Promise<void> =>
      new Promise((resolve) => requestAnimationFrame(() => resolve()))
    // Let the resize observer process the portrait page's intrinsic height after first paint.
    await nextFrame()
    await nextFrame()
    let refreshes = 0
    const original = IntersectionObserver.prototype.unobserve
    IntersectionObserver.prototype.unobserve = function (target) {
      refreshes++
      original.call(this, target)
    }
    try {
      el.dispatchEvent(new Event('scroll'))
      document.dispatchEvent(new Event('scroll'))
      const beforeFrame = refreshes
      await nextFrame()
      const afterFrame = refreshes
      el.dispatchEvent(new Event('scroll'))
      await nextFrame()
      return [beforeFrame, afterFrame, refreshes]
    } finally {
      IntersectionObserver.prototype.unobserve = original
    }
  })
  expect(counts).toEqual([0, 1, 2])
})

for (const scheme of ['light', 'dark'] as const) {
  test(`PDF control borders have 3:1 contrast in ${scheme} mode`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme })
    await page.setViewportSize({ width: 390, height: 720 })
    await page.goto('/?lightbox')
    const toolbar = page.getByRole('navigation', { name: 'PDF pages' })
    const input = toolbar.getByRole('spinbutton', { name: 'Page number' })
    await toolbar.getByRole('button', { name: 'More actions' }).click()
    const popover = toolbar.locator('.tl-pdf-actions')
    await expect(popover).toBeVisible()
    const fit = toolbar.getByRole('button', { name: 'Fit width', pressed: true })
    await fit.press('ArrowDown')
    await expect(fit).toBeFocused()
    await expect(fit).toHaveCSS('outline-style', 'solid')
    const ring = await fit.evaluate((el) => getComputedStyle(el).outlineColor)
    const trigger = await toolbar.getByRole('button', { name: 'More actions' }).boundingBox()
    const menu = await popover.boundingBox()
    if (!trigger || !menu) throw new Error('Missing More actions')
    expect(menu.x + menu.width).toBeCloseTo(trigger.x + trigger.width, 0)
    await expect(fit).toHaveCSS('border-right-width', '2px', { pseudo: 'after' })
    const toolbarColor = await toolbar.evaluate((el) => getComputedStyle(el).backgroundColor)
    const inputBorder = await input.evaluate((el) => getComputedStyle(el).borderTopColor)
    const [popoverBorder, popoverColor] = await popover.evaluate((el) => {
      const style = getComputedStyle(el)
      return [style.borderTopColor, style.backgroundColor]
    })
    await expect(input).toHaveCSS('border-top-width', '1px')
    await expect(popover).toHaveCSS('border-top-width', '1px')
    expect(contrastRatio(ring, popoverColor)).toBeGreaterThanOrEqual(3)
    expect(contrastRatio(inputBorder, toolbarColor)).toBeGreaterThanOrEqual(3)
    expect(contrastRatio(popoverBorder, popoverColor)).toBeGreaterThanOrEqual(3)

    await page.getByRole('dialog').evaluate((el) => {
      el.style.setProperty('--tl-viewer-control-border', '#abcded')
    })
    await expect(input).toHaveCSS('border-top-color', 'rgb(171, 205, 237)')
    await expect(popover).toHaveCSS('border-top-color', 'rgb(171, 205, 237)')
  })

  for (const width of [390, 1280]) {
    test(`PDF toolbar and paper in ${scheme} at ${width}px`, async ({ page }, testInfo) => {
      await page.emulateMedia({ colorScheme: scheme })
      await page.setViewportSize({ width, height: width === 390 ? 720 : 800 })
      await page.goto('/?lightbox')
      const reader = page.getByRole('region', { name: 'Exhibition schedule' })
      const nav = reader.getByRole('navigation')
      const status = reader.getByRole('status')
      const more = nav.getByRole('button', { name: 'More actions' })
      await expect(status).toHaveText(/Page 1 of 125, \d+%/)
      await expect(status).toHaveCSS('clip-path', 'inset(50%)')
      await expect(nav.getByRole('button', { name: 'Previous page' })).toBeDisabled()
      await expect(reader.getByText('Exhibition schedule', { exact: true })).toBeVisible()
      if (width === 390) {
        await more.press('Enter')
        await expect(nav.getByRole('button', { name: 'Fit width', pressed: true })).toBeVisible()
        if (scheme === 'light') await more.press('Escape')
      } else {
        await expect(nav.getByRole('button', { name: 'Fit page', pressed: true })).toBeVisible()
        await nav.getByRole('button', { name: 'Fit width' }).press('ArrowDown')
      }
      const expand = await nav.getByRole('button', { name: 'Expand reader' }).boundingBox()
      expect(expand?.width).toBeGreaterThanOrEqual(44)
      expect(expand?.height).toBeGreaterThanOrEqual(44)
      const desk = reader.locator('.tl-pdf-viewport')
      await expect(desk).toHaveCSS(
        'background-color',
        scheme === 'dark' ? 'rgb(32, 35, 39)' : 'rgb(230, 232, 235)',
      )
      const paper = reader.getByRole('img', { name: 'PDF page 1' })
      await expect(async () => {
        const canvas = await paper.boundingBox()
        const stage = await page.getByRole('region', { name: 'Preview area' }).boundingBox()
        if (!canvas || !stage) throw new Error('Missing lightbox content')
        if (width === 390) expect(canvas.width).toBeCloseTo(stage.width, 0)
        else expect(canvas.y + canvas.height).toBeCloseTo(stage.y + stage.height, 0)
      }).toPass({ timeout: 5000 })
      await page.getByRole('dialog').screenshot({
        path: testInfo.outputPath(`pdf-${scheme}-${width}.png`),
        scale: 'css',
      })
      await page.getByRole('dialog').evaluate((el) => {
        el.style.setProperty('--tl-viewer-background', '#181818')
        el.style.setProperty('--tl-viewer-color', '#f4f4f4')
      })
      await expect(desk).toHaveCSS('background-color', 'rgb(24, 24, 24)')
      await expect(nav).toHaveCSS('color', 'rgb(244, 244, 244)')
      await page.getByRole('dialog').evaluate((el) => {
        el.style.setProperty('--tl-viewer-desk', '#443322')
        el.style.setProperty('--tl-viewer-toolbar-background', '#112233')
      })
      await expect(desk).toHaveCSS('background-color', 'rgb(68, 51, 34)')
      await expect(nav).toHaveCSS('background-color', 'rgb(17, 34, 51)')
    })
  }
}

test('an auto-width modal reader opens and consumes Escape in More actions', async ({ page }) => {
  await page.goto('/')
  const reader = page.getByRole('region', { name: 'Lecture slides' })
  await reader.evaluate((el) => {
    const dialog = document.createElement('dialog')
    // Move the React root as a unit to retain delegated event handling.
    const root = el.parentElement
    if (!root) throw new Error('Missing reader root')
    for (const sibling of root.children) {
      if (sibling !== el && sibling instanceof HTMLElement) sibling.hidden = true
    }
    document.body.append(dialog)
    dialog.append(root)
    dialog.showModal()
  })
  await expect(reader.getByRole('img', { name: 'PDF page 1' })).toBeVisible()
  const more = reader.getByRole('button', { name: 'More actions' })
  await more.click()
  await expect(reader.getByRole('button', { name: 'Fit page' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toBeVisible()
  await expect(more).toHaveAttribute('aria-expanded', 'false')
})

test('the host can control and restore the requested page', async ({ page }) => {
  await page.goto('/?ranges&controlled')
  await expect(page.getByRole('img', { name: 'PDF page 2' })).toBeVisible()
  await page.getByRole('button', { name: 'Restore page five' }).click()
  await expect(page.getByRole('img', { name: 'PDF page 5' })).toBeVisible()
  await page.getByRole('button', { name: 'Previous page' }).click()
  await expect(page.getByRole('img', { name: 'PDF page 4' })).toBeVisible()
})

test('dark mode keeps paper light and remaps only low-contrast themed RTF text', async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.goto('/?rich')
  const paper = page.getByTitle('Paper letter').contentFrame().getByText('Maroon', { exact: true })
  const themed = page.getByTitle('Themed letter').contentFrame()
  await expect(paper).toHaveCSS('color', 'rgb(128, 0, 0)')
  expect(
    await paper.evaluate((el) => getComputedStyle(el.ownerDocument.body).backgroundColor),
  ).toBe('rgb(255, 255, 255)')
  await expect(themed.getByText('Fixed width')).toHaveCSS('font-family', 'ui-monospace, monospace')
  const maroon = themed.getByText('Maroon', { exact: true })
  await expect(maroon).toHaveCSS('font-family', 'system-ui, sans-serif')
  await expect(maroon).toHaveCSS('color', 'rgb(238, 238, 238)')
  await expect(themed.getByText('Yellow', { exact: true })).toHaveCSS('color', 'rgb(255, 255, 0)')
  await expect(themed.getByText('Below threshold', { exact: true })).toHaveCSS(
    'color',
    'rgb(238, 238, 238)',
  )
  await expect(themed.getByText('Above threshold', { exact: true })).toHaveCSS(
    'color',
    'rgb(137, 137, 137)',
  )
  const [ink, background] = await maroon.evaluate((el) => [
    getComputedStyle(el).color,
    getComputedStyle(el.ownerDocument.body).backgroundColor,
  ])
  expect(contrastRatio(ink, background)).toBeGreaterThanOrEqual(4.5)
})

test('a wide Markdown table scrolls independently and keeps ordinary words intact', async ({
  page,
}) => {
  await page.goto('/?rich')
  const article = page.getByRole('article', { name: 'Wide table' })
  const table = article.getByRole('table')
  await expect(table).toBeVisible()
  await article.focus()
  await page.keyboard.press('Tab')
  await expect(table.locator('..')).toBeFocused()
  await expect(table.getByRole('cell').first()).toHaveCSS('overflow-wrap', 'normal')
  for (const token of ['none', 'string']) {
    const code = table.getByText(token, { exact: true }).first()
    expect(
      await code.evaluate((el) => {
        const range = document.createRange()
        range.selectNodeContents(el)
        return range.getClientRects().length
      }),
    ).toBe(1)
  }
  expect(
    await table.evaluate((el) => {
      const container = el.parentElement
      if (!container) throw new Error('Missing table container')
      container.scrollLeft = 80
      return container.scrollLeft
    }),
  ).toBe(80)
  expect(await article.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
})

test('paper remains a light reading surface with a strict host style CSP', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.goto('/?rich&strict')
  const frame = page.getByTitle('Paper letter')
  expect(await frame.getAttribute('style')).toBeNull()
  await expect(frame).toHaveCSS('background-color', 'rgb(255, 255, 255)')
  await expect(frame).toHaveCSS('color-scheme', 'light')
  await expect(frame.contentFrame().getByText('Maroon', { exact: true })).toHaveCSS(
    'color',
    'rgb(0, 0, 0)',
  )
})

test('the compact page field fits 25 and 125 alongside the total', async ({ page }) => {
  await page.goto('/?handbook')
  const nav = page.getByRole('navigation')
  const input = nav.getByRole('spinbutton')
  await input.evaluate((el) => {
    el.style.paddingInline = '0.5rem'
  })
  for (const value of ['25', '125']) {
    await input.fill(value)
    await input.press('Enter')
    await expect(page.getByRole('img', { name: `PDF page ${value}` })).toBeVisible()
    await expect(input).toHaveValue(value)
    await expect(input).toHaveCSS('appearance', 'textfield')
    expect(
      await input.evaluate((el) => {
        if (!(el instanceof HTMLInputElement)) throw new Error('Missing page field')
        const style = getComputedStyle(el)
        const ctx = document.createElement('canvas').getContext('2d')
        if (!ctx) throw new Error('Missing text metrics')
        ctx.font = `${style.fontSize} ${style.fontFamily}`
        return (
          el.clientWidth -
          Number.parseFloat(style.paddingLeft) -
          Number.parseFloat(style.paddingRight) -
          ctx.measureText(el.value).width
        )
      }),
    ).toBeGreaterThanOrEqual(0)
  }
  await expect(nav.getByText('/ 125', { exact: true })).toBeVisible()
  expect(await nav.evaluate((el) => [el.clientWidth, el.scrollWidth, el.clientHeight])).toEqual([
    322, 322, 44,
  ])
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '12px'
  })
  await page.getByRole('region', { name: 'Handbook' }).evaluate((el) => {
    el.style.width = '240px'
  })
  await expect(nav.getByRole('button', { name: 'More actions' })).toBeInViewport()
  expect(await nav.evaluate((el) => el.scrollWidth)).toBe(240)
  await expect(nav.getByText('/ 125', { exact: true })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Handbook' }).getByRole('status')).toContainText(
    'of 125',
  )
})

test('a compact portrait page refits the reader and keeps More actions open through zoom steps', async ({
  page,
}) => {
  await page.goto('/?handbook')
  const reader = page.getByRole('region', { name: 'Handbook' })
  await reader.evaluate((el) => el.style.setProperty('--tl-viewer-pdf-height', '186px'))
  const canvas = reader.getByRole('img')
  const more = reader.getByRole('button', { name: 'More actions' })
  await more.click()
  await reader.getByRole('button', { name: 'Fit page' }).click()
  await expect(canvas).toHaveCSS('height', '186px')
  expect(
    await canvas.evaluate(
      (el) =>
        el.getBoundingClientRect().left -
        (el.closest('section')?.getBoundingClientRect().left ?? 0),
    ),
  ).toBeCloseTo((322 - (186 * 595) / 842) / 2, 0)
  await more.click()
  await reader.getByRole('button', { name: 'Fit width' }).click()
  await expect(canvas).toHaveCSS('width', '322px')
  await more.click()
  await reader.getByRole('button', { name: 'Zoom in' }).click()
  await expect(canvas).toHaveCSS('width', '402.5px')
  await reader.getByRole('button', { name: 'Zoom out' }).click()
  await expect(canvas).toHaveCSS('width', '322px')
  await reader.getByRole('button', { name: 'Download' }).click()
  await expect(more).toHaveAttribute('aria-expanded', 'false')
  await more.click()
  await reader.click({ position: { x: 22, y: 110 } })
  await expect(more).toHaveAttribute('aria-expanded', 'false')
  await expect(reader.getByRole('button', { name: 'Expand reader' })).toBeVisible()
})

test('fit page restores the compact height after fullscreen and a landscape page turn', async ({
  page,
}) => {
  await page.goto('/?handbook')
  const reader = page.getByRole('region', { name: 'Handbook' })
  const canvas = reader.getByRole('img')
  const more = reader.getByRole('button', { name: 'More actions' })
  await reader.evaluate((el) => el.style.setProperty('--tl-viewer-pdf-height', '340px'))
  await more.click()
  await reader.getByRole('button', { name: 'Fit page' }).click()
  await expect(canvas).toHaveCSS('height', '340px')
  await reader.getByRole('button', { name: 'Next page' }).click()
  const landscape = reader.getByRole('img', { name: 'PDF page 3' })
  await expect(landscape).toHaveCSS('width', '322px')
  const viewport = reader.locator('.tl-pdf-viewport')
  await expect.poll(() => viewport.evaluate((el) => el.clientHeight)).toBe(161)
  await reader.getByRole('button', { name: 'Expand reader' }).click()
  await expect.poll(() => viewport.evaluate((el) => el.clientHeight)).toBeGreaterThan(340)
  // An observer may deliver its first intersection well after the user returns inline.
  await page.evaluate(() => {
    IntersectionObserver.prototype.observe = () => {}
  })
  await reader.getByRole('button', { name: 'Exit fullscreen' }).click()
  await expect(landscape).toHaveCSS('width', '322px')
  await expect.poll(() => viewport.evaluate((el) => el.clientHeight)).toBe(161)
})

test('fullscreen exit restores the inline fit after three zoom steps', async ({ page }) => {
  await page.goto('/?handbook')
  const reader = page.getByRole('region', { name: 'Handbook' })
  const canvas = reader.getByRole('img')
  const more = reader.getByRole('button', { name: 'More actions' })
  await reader.evaluate((el) => el.style.setProperty('--tl-viewer-pdf-height', '186px'))
  await more.click()
  await reader.getByRole('button', { name: 'Fit page' }).click()
  await expect(canvas).toHaveCSS('height', '186px')
  await reader.getByRole('button', { name: 'Expand reader' }).click()
  await more.click()
  await expect(reader.getByRole('button', { name: 'Fit page', pressed: true })).toBeVisible()
  const zoomIn = reader.getByRole('button', { name: 'Zoom in' })
  const canvasHeight = (): Promise<number> =>
    canvas.evaluate((el) => el.getBoundingClientRect().height)
  await expect.poll(canvasHeight).toBeGreaterThan(186)
  const fitted = await canvasHeight()
  await zoomIn.click({ clickCount: 3 })
  await expect.poll(canvasHeight).toBeCloseTo(fitted * 1.25 ** 3, 0)
  await page.keyboard.press('Escape')
  await reader.getByRole('button', { name: 'Exit fullscreen' }).click()
  await expect(canvas).toHaveCSS('height', '186px')
  await more.click()
  await expect(reader.getByRole('button', { name: 'Fit page', pressed: true })).toBeVisible()
})

test('a host zoom override during fullscreen becomes the new inline scale', async ({ page }) => {
  await page.goto('/?handbook&pageZoom')
  const reader = page.getByRole('region', { name: 'Handbook' })
  const canvas = reader.getByRole('img')
  const more = reader.getByRole('button', { name: 'More actions' })
  await reader.getByRole('button', { name: 'Expand reader' }).click()
  await reader.getByRole('button', { name: 'Previous page' }).click()
  await expect(canvas).toHaveCSS('width', '1190px')
  await more.click()
  await reader.getByRole('button', { name: 'Zoom in' }).click()
  await expect(canvas).toHaveCSS('width', '1487.5px')
  await page.keyboard.press('Escape')
  await reader.getByRole('button', { name: 'Exit fullscreen' }).click()
  await expect(canvas).toHaveCSS('width', '1190px')
})

test('manual zoom and fit choices survive fullscreen and hand off to a separate larger reader', async ({
  page,
}) => {
  await page.goto('/?handbook&tap')
  const reader = page.getByRole('region', { name: 'Handbook', exact: true })
  const more = reader.getByRole('button', { name: 'More actions' })
  const input = reader.getByRole('spinbutton')
  await input.fill('25')
  await input.press('Enter')
  const canvas = reader.getByRole('img', { name: 'PDF page 25' })
  await more.click()
  await reader.getByRole('button', { name: 'Zoom in' }).click()
  await expect(canvas).toHaveCSS('width', '402.5px')
  await page.keyboard.press('Escape')
  const point = { position: { x: 22, y: 110 } }
  if (test.info().project.use.hasTouch) await reader.tap(point)
  else await reader.click(point)
  await reader.getByRole('button', { name: 'Exit fullscreen' }).click()
  await expect(canvas).toHaveCSS('width', '402.5px')
  await page.getByRole('button', { name: 'Switch reader' }).click()
  const large = page.getByRole('region', { name: 'Larger handbook' })
  await expect(large.getByRole('img', { name: 'PDF page 25' })).toHaveCSS('width', '402.5px')
  await large.getByRole('button', { name: 'Expand reader' }).click()
  await large.getByRole('button', { name: 'More actions' }).click()
  await large.getByRole('button', { name: 'Fit width' }).click()
  await large.getByRole('button', { name: 'Exit fullscreen' }).click()
  await expect(large.getByRole('img')).toHaveCSS('width', '402.5px')
  await large.getByRole('button', { name: 'More actions' }).click()
  await large.getByRole('button', { name: 'Fit width' }).click()
  await expect(large.getByRole('img')).toHaveCSS('width', '700px')
  await page.getByRole('button', { name: 'Switch reader' }).click()
  await expect(canvas).toHaveCSS('width', '322px')
})

test('light paper has a 3:1 edge and keyboard focus paints above the full-width canvas', async ({
  page,
}) => {
  await page.goto('/?handbook')
  const reader = page.getByRole('region', { name: 'Handbook' })
  const more = reader.getByRole('button', { name: 'More actions' })
  await reader.evaluate((el) => el.style.setProperty('--tl-viewer-pdf-height', '186px'))
  await more.click()
  await reader.getByRole('button', { name: 'Fit page' }).click()
  const canvas = reader.getByRole('img')
  await expect(canvas).toHaveCSS('height', '186px')
  const edge = await canvas.evaluate((el) =>
    Math.round(
      el.getBoundingClientRect().left - (el.closest('section')?.getBoundingClientRect().left ?? 0),
    ),
  )
  const fitted = await pixelRow(reader)
  const darkest = Math.min(...fitted.slice(edge - 1, edge + 2).map(luminance))
  expect((luminance(fitted[5]) + 0.05) / (darkest + 0.05)).toBeGreaterThanOrEqual(3)
  await more.click()
  await reader.getByRole('button', { name: 'Fit width' }).click()
  await expect(canvas).toHaveCSS('width', '322px')
  await reader.getByRole('button', { name: 'Previous page' }).focus()
  await page.keyboard.press('Shift+Tab')
  await expect(reader).toBeFocused()
  const focused = await pixelRow(reader)
  expect(focused[0]).toEqual([37, 99, 235])
  expect(focused.at(-1)).toEqual([37, 99, 235])
})

test('keyboard zoom keeps the open menu and focus at both zoom limits', async ({ page }) => {
  await page.goto('/?handbook')
  const reader = page.getByRole('region', { name: 'Handbook' })
  const more = reader.getByRole('button', { name: 'More actions' })
  await expect(reader.getByRole('img')).toHaveCSS('width', '322px')
  await more.click()
  const zoomIn = reader.getByRole('button', { name: 'Zoom in' })
  const zoomOut = reader.getByRole('button', { name: 'Zoom out' })
  await zoomIn.focus()
  await page.keyboard.press('PageDown')
  await expect(reader.getByRole('img', { name: 'PDF page 3' })).toBeVisible()
  await expect(zoomIn).toBeFocused()
  for (let step = 0; step < 7; step++) await page.keyboard.press('Enter')
  await expect(reader.getByRole('img')).toHaveCSS('width', '1288px')
  await expect(zoomIn).toBeDisabled()
  await expect(zoomIn).toBeFocused()
  await zoomOut.focus()
  for (let step = 0; step < 13; step++) await page.keyboard.press('Enter')
  await expect(reader.getByRole('img')).toHaveCSS('width', '80.5px')
  await expect(zoomOut).toBeDisabled()
  await expect(zoomOut).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(more).toBeFocused()
})

test('a zoom step uses the selected fit while the previous canvas is still visible', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1100, height: 800 })
  await page.goto('/')
  const reader = page.getByRole('region', { name: 'Lecture slides' })
  await reader.evaluate((el) => el.style.setProperty('--tl-viewer-pdf-height', '120px'))
  const canvas = reader.getByRole('img')
  await reader.getByRole('button', { name: 'Fit width' }).click()
  await expect(canvas).toHaveCSS('width', '1084px')
  const resume = await page.evaluateHandle(() => {
    const requestFrame = window.requestAnimationFrame
    window.requestAnimationFrame = () => 0
    return () => {
      window.requestAnimationFrame = requestFrame
    }
  })
  try {
    await reader.getByRole('button', { name: 'Fit page' }).dispatchEvent('click')
  } finally {
    await resume.evaluate((restore) => restore())
    await resume.dispose()
  }
  await reader.getByRole('button', { name: 'Zoom in' }).dispatchEvent('click')
  await expect(canvas).toHaveCSS('height', '150px')
})

test('a page tap dismisses More actions and preserves the inline reader', async ({ page }) => {
  await page.goto('/?handbook&tap')
  const reader = page.getByRole('region', { name: 'Handbook' })
  await expect(reader.getByRole('img')).toBeVisible()
  const more = reader.getByRole('button', { name: 'More actions' })
  const point = { position: { x: 22, y: 110 } }
  const tap = () => (test.info().project.use.hasTouch ? reader.tap(point) : reader.click(point))
  await more.click()
  await expect(more).toHaveAttribute('aria-expanded', 'true')
  await page.clock.install()
  await tap()
  await page.clock.runFor(500)
  await expect(more).toHaveAttribute('aria-expanded', 'false')
  await expect(reader.getByRole('button', { name: 'Expand reader' })).toBeVisible()
})

test('a host rerender preserves a pending touch tap', async ({ page, hasTouch }) => {
  test.skip(!hasTouch, 'Touch gesture')
  await page.goto('/?tap')
  const reader = page.getByRole('region', { name: 'Lecture slides' })
  await expect(reader.getByRole('img')).toBeVisible()
  await page.clock.install()
  await reader.tap({ position: { x: 22, y: 110 } })
  // Change unrelated host state without a second pointer gesture.
  await page.getByRole('button', { name: 'Rotate URL' }).dispatchEvent('click')
  await page.clock.runFor(500)
  await expect(reader.getByRole('button', { name: 'Exit fullscreen' })).toBeVisible()
})

test('a touch double tap leaves the reader inline', async ({ page, hasTouch }) => {
  test.skip(!hasTouch, 'Touch gesture')
  await page.goto('/?handbook&tap')
  const reader = page.getByRole('region', { name: 'Handbook' })
  await expect(reader.getByRole('img')).toBeVisible()
  await page.clock.install()
  const point = { position: { x: 22, y: 110 } }
  await reader.tap(point)
  await reader.tap(point)
  await page.clock.runFor(500)
  await expect(reader.getByRole('button', { name: 'Expand reader' })).toBeVisible()
})

test('a desktop page click enters native fullscreen within the pointer gesture', async ({
  page,
  hasTouch,
}) => {
  test.skip(hasTouch, 'Desktop pointer gesture')
  await page.goto('/?handbook&tap')
  const reader = page.getByRole('region', { name: 'Handbook' })
  const canvas = reader.getByRole('img')
  await expect(canvas).toHaveCSS('width', '322px')
  // A paused clock makes a timer-delayed request distinguishable even in Chromium.
  await page.clock.install({ time: new Date('2025-01-01T00:00:00Z') })
  await page.clock.pauseAt(new Date('2025-01-01T00:00:01Z'))
  await canvas.click({ position: { x: 22, y: 40 }, force: true })
  await expect.poll(() => reader.evaluate((el) => document.fullscreenElement === el)).toBe(true)
})

test('mouse users can select a word when tap-to-expand is on', async ({ page }) => {
  await page.goto('/?tap')
  const reader = page.getByRole('region', { name: 'Lecture slides' })
  await reader.getByText('Lecture notes', { exact: true }).dblclick({ position: { x: 5, y: 5 } })
  await expect(reader.getByRole('button', { name: 'Expand reader' })).toBeVisible()
  await expect
    .poll(() => page.evaluate(() => window.getSelection()?.toString().trim()))
    .toBe('Lecture')
  await page.clock.install()
  await reader.click({ position: { x: 22, y: 110 } })
  await page.clock.runFor(500)
  await expect(reader.getByRole('button', { name: 'Expand reader' })).toBeVisible()
})

test('a selection gesture that collapses before pointerup stays inline', async ({ page }) => {
  await page.goto('/?tap')
  const reader = page.getByRole('region', { name: 'Lecture slides' })
  const text = reader.getByText('Lecture notes', { exact: true })
  await expect(text).toBeVisible()
  await page.clock.install()
  const point = { pointerType: 'touch', pointerId: 1, button: 0, isPrimary: true }
  await text.dispatchEvent('pointerdown', point)
  await text.evaluate(async (el) => {
    const selection = window.getSelection()
    if (!selection) throw new Error('Selection unavailable')
    const changed = new Promise<void>((resolve) =>
      document.addEventListener('selectionchange', () => resolve(), { once: true }),
    )
    selection.selectAllChildren(el)
    await changed
    selection.collapseToEnd()
  })
  await text.dispatchEvent('pointerup', point)
  await page.clock.runFor(500)
  await expect(reader.getByRole('button', { name: 'Expand reader' })).toBeVisible()
})

test('a fixed zoom preserves the selected PDF text when the viewport resizes', async ({ page }) => {
  await page.goto('/')
  const reader = page.getByRole('region', { name: 'Lecture slides' })
  const text = reader.getByText('Lecture notes', { exact: true })
  await expect(text).toBeVisible()
  await reader.getByRole('button', { name: 'More actions' }).click()
  await reader.getByRole('button', { name: 'Zoom in' }).click()
  await expect(reader.getByRole('img')).toHaveCSS('width', '467.5px')
  await text.evaluate((el) => {
    const range = document.createRange()
    range.selectNodeContents(el)
    const selection = window.getSelection()
    selection?.removeAllRanges()
    selection?.addRange(range)
  })
  await page.setViewportSize({ width: 320, height: 600 })
  await expect(reader).toHaveCSS('width', '304px')
  // Allow the renderer to present frames at the new reader size.
  await page.evaluate(async () => {
    for (let frame = 0; frame < 10; frame++) await new Promise(requestAnimationFrame)
  })
  expect(await page.evaluate(() => window.getSelection()?.toString())).toBe('Lecture notes')
})

test('a fixed zoom renders at the new display density', async ({ browserName, page }) => {
  test.skip(browserName !== 'chromium', 'Changing the emulated display density requires CDP.')
  await page.goto('/')
  const reader = page.getByRole('region', { name: 'Lecture slides' })
  const canvas = reader.getByRole('img')
  await reader.getByRole('button', { name: 'More actions' }).click()
  await reader.getByRole('button', { name: 'Zoom in' }).click()
  await expect(canvas).toHaveCSS('width', '467.5px')
  const display = await page.context().newCDPSession(page)
  await display.send('Emulation.setDeviceMetricsOverride', {
    width: 320,
    height: 844,
    deviceScaleFactor: 2,
    mobile: false,
  })
  await expect(canvas).toHaveAttribute('width', '935')
  await expect(canvas).toHaveCSS('width', '467.5px')
})

test('scroll opens at a readable size and toggles each fit', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/?scroll')
  const first = page.getByRole('img', { name: 'PDF page 1', exact: true })
  const fitWidth = page.getByRole('button', { name: 'Fit width' })
  await expect(first).toHaveCSS('width', '743.75px')
  await expect(fitWidth).toHaveAttribute('aria-pressed', 'false')
  await fitWidth.click()
  await expect(first).toHaveCSS('width', '1264px')
  await expect(fitWidth).toHaveAttribute('aria-pressed', 'true')
  // Pressing an active fit again goes back to the opening size.
  await fitWidth.click()
  await expect(first).toHaveCSS('width', '743.75px')
  await expect(fitWidth).toHaveAttribute('aria-pressed', 'false')
  const fitPage = page.getByRole('button', { name: 'Fit page' })
  await fitPage.click()
  await expect(fitPage).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('button', { name: 'Zoom in' }).click()
  await expect(fitPage).toHaveAttribute('aria-pressed', 'false')
  await fitPage.click()
  await fitPage.click()
  await expect(first).toHaveCSS('width', '743.75px')
})

test('scroll at Fit width follows keys, and frees distant canvases and text', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/?scroll&zoom=width')
  const reader = page.getByRole('region', { name: 'Lecture slides' })
  const field = page.getByRole('spinbutton', { name: 'Page number' })
  const first = reader.getByRole('img', { name: 'PDF page 1', exact: true })
  await expect(first).toHaveCSS('width', '1264px')
  await expect(page.getByRole('button', { name: 'Fit width', pressed: true })).toBeVisible()
  await expect(reader.getByText('Exhibition schedule')).toBeVisible()
  await page.getByRole('button', { name: 'Expand reader' }).focus()
  await page.keyboard.press('Tab')
  await expect(reader).toBeFocused()
  await expect(reader).toHaveCSS('outline-style', 'solid')
  const focused = await pixelRow(reader)
  expect(focused[0]).toEqual([37, 99, 235])
  expect(focused.at(-1)).toEqual([37, 99, 235])
  await page.screenshot({ path: testInfo.outputPath('scroll-1280.png'), scale: 'css' })
  const old = await first.evaluateHandle((canvas) => canvas)
  await reader.press('PageDown')
  // WebKit can fire scrollend on every frame. Wait for native paging to settle before reversing.
  await expect
    .poll(() =>
      reader.evaluate(async (el) => {
        const top = el.scrollTop
        await new Promise(requestAnimationFrame)
        await new Promise(requestAnimationFrame)
        return top === el.scrollTop ? top : 0
      }),
    )
    .toBeGreaterThan(100)
  await reader.press('PageUp')
  await expect.poll(() => reader.evaluate((el) => el.scrollTop)).toBe(0)
  await reader.press('End')
  await expect(field).toHaveValue('125')
  await expect(page.getByLabel('Reported page')).toHaveText('125')
  await expect(page.getByRole('status').filter({ hasText: 'Page 125 of 125' })).toBeVisible()
  await expect(reader.getByRole('img', { name: 'PDF page 125' })).toBeInViewport()
  await expect(reader.getByRole('img')).toHaveCount(1)
  await expect(reader.getByText('Exhibition schedule')).toHaveCount(0)
  expect(
    await old.evaluate((el) => el instanceof HTMLCanvasElement && [el.width, el.height]),
  ).toEqual([0, 0])
  await old.dispose()
  await reader.press('Home')
  await expect(first).toBeInViewport()
  await expect(field).toHaveValue('1')
  await expect(page.getByLabel('PDF loads')).toHaveText('1')
})

test('scroll supports mixed sizes and zoom anchored to the text', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/?scroll&start=75&zoom=page')
  const reader = page.getByRole('region', { name: 'Lecture slides' })
  const field = page.getByRole('spinbutton', { name: 'Page number' })
  await expect(field).toHaveValue('75')
  await expect(reader.getByRole('img', { name: 'PDF page 75' })).toBeInViewport()
  await expect(page.getByRole('button', { name: 'Fit page', pressed: true })).toBeVisible()
  await page.getByRole('button', { name: 'Fit width' }).click()
  await field.fill('3')
  await field.press('Enter')
  await expect(page.getByLabel('Reported page')).toHaveText('3')
  await expect(reader.getByRole('img', { name: 'PDF page 3', exact: true })).toHaveCSS(
    'height',
    '632px',
  )
  await field.fill('50')
  await field.press('Enter')
  const sheet = reader.getByRole('img', { name: 'PDF page 50' })
  await expect(sheet).toBeInViewport()
  await reader.evaluate((el) => el.scrollBy(0, 550))
  const center = () =>
    sheet.evaluate((el) => {
      const paper = el.getBoundingClientRect()
      const viewport = el.closest('[role="region"]')?.getBoundingClientRect()
      if (!viewport) throw new Error('Missing reader viewport')
      return (viewport.top + viewport.height / 2 - paper.top) / paper.height
    })
  const before = await center()
  await page.getByRole('button', { name: 'Zoom in' }).click()
  await expect(sheet).toHaveCSS('width', '1580px')
  expect(await center()).toBeCloseTo(before, 2)
  await expect(field).toHaveValue('50')
  await expect(reader.getByRole('img')).toHaveCount(1)
  await page.getByRole('button', { name: 'Rotate URL' }).click()
  expect(await center()).toBeCloseTo(before, 2)
  await expect(page.getByLabel('PDF loads')).toHaveText('1')
})

test('scroll at 390px tracks the most visible page without snapping on a controlled echo', async ({
  hasTouch,
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/?scroll&controlled#host')
  const reader = page.getByRole('region', { name: 'Lecture slides' })
  const field = page.getByRole('spinbutton', { name: 'Page number' })
  await expect(reader.getByRole('img', { name: 'PDF page 2', exact: true })).toBeInViewport()
  await page.screenshot({ path: testInfo.outputPath('scroll-390.png'), scale: 'css' })
  await page.getByRole('button', { name: 'Restore page five' }).click()
  const fifth = reader.getByRole('img', { name: 'PDF page 5', exact: true })
  await expect(fifth).toBeInViewport()
  await expect(fifth).toHaveCSS('width', '374px')
  const offset = await reader.evaluate((el) => {
    el.scrollBy(0, 345)
    return el.scrollTop
  })
  await expect(field).toHaveValue('6')
  await expect(page.getByLabel('Reported page')).toHaveText('6')
  expect(await reader.evaluate((el) => el.scrollTop)).toBe(offset)
  await expect(page).toHaveURL(/#host$/)
  await page.getByRole('button', { name: 'More actions' }).click()
  await page.getByRole('button', { name: 'Zoom in' }).click({ clickCount: 7 })
  await expect(page.getByRole('button', { name: 'Zoom in' })).toBeDisabled()
  await expect(reader.getByRole('img', { name: 'PDF page 6', exact: true })).toHaveCSS(
    'width',
    '1496px',
  )
  const budget = await reader.getByRole('img').evaluateAll((pages) => {
    const canvases = pages.filter((el) => el instanceof HTMLCanvasElement)
    return {
      total: canvases.reduce((sum, el) => sum + el.width * el.height, 0),
      largest: Math.max(...canvases.map((el) => el.width * el.height)),
      longest: Math.max(...canvases.map((el) => Math.max(el.width, el.height))),
    }
  })
  expect(budget.total).toBeLessThanOrEqual(hasTouch ? 12_000_000 : 16_000_000)
  expect(budget.largest).toBeLessThanOrEqual(hasTouch ? 3_000_000 : 4_000_000)
  expect(budget.longest).toBeLessThanOrEqual(hasTouch ? 4096 : 8192)
})

test('scroll has a named keyboard region and accessible controls', async ({ page }) => {
  await page.goto('/?scroll')
  const reader = page.getByRole('region', { name: 'Lecture slides' })
  await expect(reader.getByText('Exhibition schedule')).toBeVisible()
  await page.addScriptTag({ url: '/axe.js' })
  const violations = await reader.evaluate(async (el) => {
    const section = el.closest('section')
    if (!section) throw new Error('Missing reader controls')
    const result = await window.axe.run(section)
    return result.violations.map(({ id, help }) => ({ id, help }))
  })
  expect(violations).toEqual([])
})

test('scroll renews a denied range in place while jumping back to the scan', async ({
  page,
  request,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  const opening = page.waitForResponse('**/ranges/old')
  await page.goto('/?scroll&ranges&start=5&zoom=width')
  const reader = page.getByRole('region', { name: 'Lecture slides' })
  await expect(reader.getByRole('img', { name: 'PDF page 5' })).toBeInViewport()
  const url = (await opening).url()
  expect((await request.get(new URL('/expire', url).href)).status()).toBe(204)
  const field = page.getByRole('spinbutton', { name: 'Page number' })
  const renewing = page.waitForRequest('**/ranges/fresh')
  await field.fill('2')
  await field.press('Enter')
  await renewing
  const offset = await reader.evaluate((el) => el.scrollTop)
  expect(offset).toBeGreaterThan(0)
  expect((await request.get(new URL('/resume', url).href)).status()).toBe(204)
  await expect(reader.getByRole('img', { name: 'PDF page 2' })).toBeInViewport()
  await page.getByRole('button', { name: 'Extend expiry' }).click()
  await page.getByRole('button', { name: 'Rotate URL' }).click()
  expect(await reader.evaluate((el) => el.scrollTop)).toBe(offset)
  await expect(field).toHaveValue('2')
  await expect(page.getByLabel('Grant renewals')).toHaveText('1')
  await expect(page.getByLabel('PDF loads')).toHaveText('1')
})

test('scroll follows the final position when another scroll follows in the same frame', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/?scroll&controlled')
  const reader = page.getByRole('region', { name: 'Lecture slides' })
  await expect(reader.getByRole('img', { name: 'PDF page 2', exact: true })).toBeInViewport()
  await reader.evaluate(async (el) => {
    el.scrollTop = el.scrollHeight
    await new Promise(requestAnimationFrame)
    el.scrollTop = 0
  })
  await expect(page.getByRole('spinbutton', { name: 'Page number' })).toHaveValue('1')
  await expect(reader.getByText('Exhibition schedule')).toBeInViewport()
  await expect(page.getByRole('button', { name: 'Zoom in' })).toBeEnabled()
})

test('scroll keeps a short slide on screen when zooming in from 25%', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/?scroll&start=3&zoom=25')
  const slide = page.getByRole('img', { name: 'PDF page 3', exact: true })
  await expect(slide).toHaveCSS('height', '100px')
  await page.getByRole('button', { name: 'More actions' }).click()
  await page.getByRole('button', { name: 'Zoom in' }).click({ clickCount: 7 })
  await expect(slide).toHaveCSS('height', '400px')
  await expect(slide).toBeInViewport()
  await expect(page.getByRole('spinbutton', { name: 'Page number' })).toHaveValue('3')
})

test('scroll returns to the controlled page if the host declines native navigation', async ({
  page,
}) => {
  await page.goto('/?scroll&controlled&locked')
  const reader = page.getByRole('region', { name: 'Lecture slides' })
  const second = reader.getByRole('img', { name: 'PDF page 2', exact: true })
  await expect(second).toBeInViewport()
  await reader.press('End')
  await expect(page.getByLabel('Reported page')).toHaveText('125')
  await expect(second).toBeInViewport()
  await expect(page.getByRole('spinbutton', { name: 'Page number' })).toHaveValue('2')
})

test('scroll reaches the end of a thousand pages at a very high zoom', async ({ page }) => {
  await page.goto('/?scroll&long&start=1000&zoom=6400')
  await expect(page.getByRole('img', { name: 'PDF page 1000' })).toBeInViewport()
  const reader = page.getByRole('region', { name: 'Lecture slides' })
  await reader.press('Home')
  await expect(page.getByRole('img', { name: 'PDF page 1', exact: true })).toBeInViewport()
  await reader.press('PageDown')
  await expect.poll(() => reader.evaluate((el) => el.scrollTop)).toBeGreaterThan(50)
  await expect.poll(() => reader.evaluate((el) => el.scrollTop)).toBeLessThan(200)
  await reader.press('End')
  await expect(page.getByRole('spinbutton', { name: 'Page number' })).toHaveValue('1000')
})

test('scroll rechecks the visible area after a short landscape page loads', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/?scroll&start=50')
  const reader = page.getByRole('region', { name: 'Lecture slides' })
  await expect(reader.getByRole('img', { name: 'PDF page 50' })).toBeInViewport()
  await reader.evaluate((el) => {
    el.scrollTop = 2 * ((374 * 842) / 595 + 12)
  })
  await expect(reader.getByRole('img', { name: 'PDF page 3', exact: true })).toBeInViewport()
  await expect(page.getByRole('spinbutton', { name: 'Page number' })).toHaveValue('4')
})

test('scroll accepts a return to the original page before the host renders', async ({ page }) => {
  await page.goto('/?scroll&controlled')
  const reader = page.getByRole('region', { name: 'Lecture slides' })
  await expect(reader.getByRole('img', { name: 'PDF page 2', exact: true })).toBeInViewport()
  await reader.evaluate(async (el) => {
    const start = el.scrollTop
    el.scrollTop = el.scrollHeight
    el.dispatchEvent(new Event('scroll'))
    el.scrollTop = start
    el.dispatchEvent(new Event('scroll'))
    await new Promise(requestAnimationFrame)
    await new Promise(requestAnimationFrame)
  })
  await expect(page.getByRole('spinbutton', { name: 'Page number' })).toHaveValue('2')
})

test('scroll preserves the position when the controlled host echoes on a later frame', async ({
  page,
}) => {
  await page.goto('/?scroll&controlled&delay')
  const reader = page.getByRole('region', { name: 'Lecture slides' })
  await expect(reader.getByRole('img', { name: 'PDF page 2', exact: true })).toBeInViewport()
  await expect(reader.getByRole('img', { name: 'PDF page 3', exact: true })).toHaveCSS(
    'height',
    '187px',
  )
  const offset = await reader.evaluate((el) => {
    el.scrollTop = 61 * ((374 * 842) / 595 + 12) + 187 + 12 + 95
    return el.scrollTop
  })
  await expect(page.getByRole('spinbutton', { name: 'Page number' })).toHaveValue('63')
  expect(await reader.evaluate((el) => el.scrollTop)).toBe(offset)
})

test('scroll normalizes horizontal pan coordinates under an RTL host', async ({ page }) => {
  await page.goto('/?scroll&zoom=200')
  await page.evaluate(() => {
    document.documentElement.dir = 'rtl'
  })
  const reader = page.getByRole('region', { name: 'Lecture slides' })
  await expect(reader.getByRole('img', { name: 'PDF page 1', exact: true })).toBeInViewport()
  expect(
    await reader.evaluate((el) => {
      el.scrollLeft = 110
      return el.scrollLeft
    }),
  ).toBe(110)
})

test('scroll End selects the last short page even when already at the bottom', async ({ page }) => {
  await page.goto('/?scroll&start=124&zoom=10')
  const reader = page.getByRole('region', { name: 'Lecture slides' })
  await expect(reader.getByRole('img', { name: 'PDF page 124' })).toBeInViewport()
  await reader.press('End')
  await expect(page.getByRole('spinbutton', { name: 'Page number' })).toHaveValue('125')
})

test('scroll keeps the rest of a document readable around a damaged page', async ({ page }) => {
  await page.goto('/?scroll&broken')
  const reader = page.getByRole('region', { name: 'Lecture slides' })
  const field = page.getByRole('spinbutton', { name: 'Page number' })
  await expect(reader.getByText('Exhibition schedule')).toBeVisible()
  await field.fill('2')
  await field.press('Enter')
  await expect(reader.getByText('Could not display this page.')).toBeInViewport()
  await expect(page.getByRole('status').filter({ hasText: 'Page 2 of 10' })).toBeVisible()
  await page.getByRole('button', { name: 'Next page' }).click()
  await expect(reader.getByRole('img', { name: 'PDF page 3' })).toBeInViewport()
})

test('scroll at Fit page opens past a loading message that fills the reader', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/?scroll&zoom=page&tallLoader')
  const reader = page.getByRole('region', { name: 'Lecture slides' })
  await expect(reader.getByRole('img', { name: 'PDF page 1', exact: true })).toBeInViewport()
  await expect(page.getByRole('button', { name: 'Fit page', pressed: true })).toBeVisible()
})

test('scroll keeps its place while a slow host echoes several pages', async ({ page }) => {
  await page.goto('/?scroll&controlled&delay')
  const reader = page.getByRole('region', { name: 'Lecture slides' })
  await expect(reader.getByRole('img', { name: 'PDF page 2', exact: true })).toBeInViewport()
  const offset = await reader.evaluate(async (el) => {
    const step = (el.clientWidth * 842) / 595
    for (const pages of [20, 40, 60.3]) {
      el.scrollTop = pages * step
      await new Promise((resolve) => setTimeout(resolve, 40))
    }
    return el.scrollTop
  })
  await page.waitForTimeout(500)
  expect(await reader.evaluate((el) => el.scrollTop)).toBe(offset)
})
