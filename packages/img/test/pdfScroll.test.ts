import { expect, test } from 'vitest'

import { pdfFragment, readPdfFragment } from '../src/pdfFragment.ts'
import { pdfOffset, pdfResolution, pdfStrip, pdfWindow } from '../src/pdfScroll.ts'

const viewport = { width: 400, height: 600 }
const portrait = { width: 600, height: 900 }
const landscape = { width: 900, height: 450 }

test('a long document keeps a bounded window around the most visible page', () => {
  const strip = pdfStrip(150, viewport, 'width', portrait, new Map())
  expect(pdfWindow(strip, { top: 0, left: 0 })).toEqual({ current: 1, start: 0, end: 3 })
  expect(pdfWindow(strip, { top: 612 * 50 + 305, left: 0 })).toEqual({
    current: 51,
    start: 49,
    end: 53,
  })
  expect(pdfWindow(strip, { top: 612 * 50 + 307, left: 0 }).current).toBe(52)
  expect(pdfWindow(strip, { top: strip.height - viewport.height, left: 0 })).toEqual({
    current: 150,
    start: 148,
    end: 150,
  })
})

test('auto fits narrow frames but stops enlarging at 125%', () => {
  expect(pdfStrip(3, viewport, 'auto', portrait, new Map()).sheets[0]?.width).toBe(400)
  const wide = { width: 1400, height: 900 }
  expect(pdfStrip(3, wide, 'auto', portrait, new Map()).sheets[0]?.width).toBe(750)
  expect(pdfStrip(3, wide, 'width', portrait, new Map()).sheets[0]?.width).toBe(1400)
  expect(readPdfFragment(pdfFragment('', 2, 'auto'))).toEqual({ page: 2, zoom: 'auto' })
})

test('tiny slides share the whole window when four intersect the viewport', () => {
  const strip = pdfStrip(60, viewport, 0.1, landscape, new Map())
  const { start, end } = pdfWindow(strip, { top: 610, left: 0 })
  expect(strip.sheets.slice(start, end).map((page) => page.number)).toEqual([4, 5, 6, 7])
})

test('a mixed page correction before the reader preserves the offset within the current page', () => {
  const strip = pdfStrip(150, viewport, 'width', portrait, new Map())
  const corrected = pdfStrip(150, viewport, 'width', portrait, new Map([[2, landscape]]))
  const previous = { strip, number: 3, top: 1324, left: 0 }
  expect(pdfOffset(corrected, 3, previous)).toEqual({ top: 924, left: 0 })
  expect(pdfOffset(corrected, 2, previous)).toEqual({ top: 612, left: 0 })
  expect(pdfOffset(corrected, 2, { strip, number: 2, top: 612, left: 0 })).toEqual({
    top: 612,
    left: 0,
  })
})

test('zoom anchors both axes to the same point on the visible sheet', () => {
  const strip = pdfStrip(10, viewport, 1, portrait, new Map())
  const zoomed = pdfStrip(10, viewport, 2, portrait, new Map())
  const position = { strip, number: 2, top: 912 + 150, left: 110 }
  expect(pdfOffset(zoomed, 2, position)).toEqual({ top: 1812 + 600, left: expect.closeTo(420) })
})

test.each([
  { width: 15000, height: 300 },
  { width: 300, height: 15000 },
  { width: 4800, height: 6400 },
])('touch backing stores respect area and side limits at $width × $height', (size) => {
  const scale = pdfResolution(size, 3, true, true)
  const width = Math.floor(size.width * scale)
  const height = Math.floor(size.height * scale)
  expect(width * height * 4).toBeLessThanOrEqual(12_000_000)
  expect(Math.max(width, height)).toBeLessThanOrEqual(4096)
  expect(scale).toBeLessThan(pdfResolution(size, 3, false, true))
})

test('fragment links round trip pages, fit modes and percentages alongside other parameters', () => {
  expect(readPdfFragment('#page=3&zoom=page')).toEqual({ page: 3, zoom: 'page' })
  expect(pdfFragment('#note=7&page=2', 17, 'width')).toBe('#note=7&page=17&zoom=width')
  expect(readPdfFragment(pdfFragment('', 17, 1.125))).toEqual({ page: 17, zoom: 1.125 })
  expect(readPdfFragment('#page=2.5&zoom=99999999')).toEqual({ page: undefined, zoom: undefined })
  expect(readPdfFragment('#page=-3&zoom=NaN')).toEqual({ page: undefined, zoom: undefined })
})

test('measuring a taller final sheet keeps the bottom of the document in view', () => {
  const strip = pdfStrip(10, viewport, 'width', landscape, new Map())
  const corrected = pdfStrip(10, viewport, 'width', landscape, new Map([[10, portrait]]))
  const previous = { strip, number: 10, top: strip.height - viewport.height, left: 0 }
  const position = pdfOffset(corrected, 10, previous)
  expect(position.top).toBe(corrected.height - viewport.height)
  expect(pdfWindow(corrected, position).current).toBe(10)
})

test('links preserve host anchors and bound numeric zoom to the supported fragment range', () => {
  expect(pdfFragment('#intro', 2, 'width')).toBe('#intro')
  expect(readPdfFragment(pdfFragment('', 17, 0.008))).toEqual({ page: 17, zoom: 0.01 })
  expect(readPdfFragment(pdfFragment('', 17, 80))).toEqual({ page: 17, zoom: 64 })
})

test('single-page touch rendering keeps four million pixels for ordinary page shapes', () => {
  const size = { width: 2000, height: 2000 }
  expect(pdfResolution(size, 3, true, false)).toBe(1)
})

test('jumping to a tall final page and scrolling to the end use different anchors', () => {
  const strip = pdfStrip(10, viewport, 'width', landscape, new Map())
  const tall = { width: 400, height: 1400 }
  const corrected = pdfStrip(10, viewport, 'width', landscape, new Map([[10, tall]]))
  const previous = { strip, number: 10, top: strip.height - viewport.height, left: 0 }
  expect(pdfOffset(corrected, 10, previous).top).toBe(corrected.sheets[9].top)
  expect(pdfOffset(corrected, 10, { ...previous, native: true }).top).toBe(
    corrected.height - viewport.height,
  )
})
