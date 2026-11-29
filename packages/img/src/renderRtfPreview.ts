const permittedTags = new Set([
  'DIV',
  'P',
  'SPAN',
  'BR',
  'B',
  'STRONG',
  'I',
  'EM',
  'U',
  'S',
  'SUB',
  'SUP',
])
const monospaceFamilies = new Set([
  'monospace',
  'ui-monospace',
  'courier',
  'courier new',
  'consolas',
  'menlo',
  'monaco',
  'lucida console',
  'dejavu sans mono',
  'liberation mono',
  'sf mono',
])
const permittedStyles = [
  'font-size',
  'font-weight',
  'font-style',
  'text-decoration',
  'text-align',
  'color',
  'background-color',
  'margin-left',
  'margin-right',
  'text-indent',
]

/** Convert rich text to inert, formatting-only HTML: no images, imports, navigation or active content. */
export async function renderRtfPreview(
  bytes: ArrayBuffer,
  surface: 'paper' | 'light' | 'dark' = 'paper',
  color?: string,
  background?: string,
): Promise<string> {
  const { RTFJS } = await import('rtf.js')
  RTFJS.loggingEnabled(false)
  // Omit onImport: rtf.js ignores imports, while rejecting its callback fails the whole document.
  const rtf = new RTFJS.Document(bytes, {
    onHyperlink() {
      const element = document.createElement('span')
      return { element, content: element }
    },
    onPicture() {
      return document.createElement('span')
    },
  })
  const inert = document.implementation.createHTMLDocument()
  const theme = surface !== 'paper'
  const scheme = surface === 'dark' ? 'dark' : 'light'
  const base = scheme === 'dark' ? '#171717' : '#ffffff'
  inert.body.style.backgroundColor = (theme && background) || base
  inert.body.style.color = (theme && color) || (scheme === 'dark' ? '#ffffff' : '#000000')
  // Read CSS colors in sRGB, compositing translucent values onto the same opaque surface.
  const canvas = theme ? document.createElement('canvas') : undefined
  if (canvas) canvas.width = canvas.height = 1
  const pixel = canvas?.getContext('2d', { willReadFrequently: true })
  function luminance(foreground?: string): number {
    if (!pixel) return 0
    pixel.fillStyle = base
    pixel.fillRect(0, 0, 1, 1)
    pixel.fillStyle = inert.body.style.backgroundColor
    pixel.fillRect(0, 0, 1, 1)
    if (foreground) {
      pixel.fillStyle = foreground
      pixel.fillRect(0, 0, 1, 1)
    }
    const [r, g, b] = pixel.getImageData(0, 0, 1, 1).data
    const linear = (byte: number): number => {
      const value = byte / 255
      return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
    }
    return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b)
  }
  const backgroundLight = luminance()
  const contrast = (value: string): number => {
    const textLight = luminance(value)
    return (
      (Math.max(textLight, backgroundLight) + 0.05) / (Math.min(textLight, backgroundLight) + 0.05)
    )
  }
  if (pixel && contrast(inert.body.style.color) < 4.5)
    inert.body.style.color = contrast('#000000') >= 4.5 ? '#000000' : '#ffffff'
  const colors = new Map<string, string>()
  function readable(value: string): string {
    const cached = colors.get(value)
    if (cached) return cached
    const result = contrast(value) >= 4.5 ? value : inert.body.style.color
    colors.set(value, result)
    return result
  }
  function copy(node: Node): Node {
    if (node.nodeType === Node.TEXT_NODE) return inert.createTextNode(node.textContent ?? '')
    if (!(node instanceof HTMLElement)) return inert.createTextNode('')
    const element = inert.createElement(
      permittedTags.has(node.tagName) ? node.tagName.toLowerCase() : 'span',
    )
    const families = node.style.fontFamily.toLowerCase().match(/"[^"]*"|'[^']*'|[^,'"]+/g) ?? []
    if (families.some((family) => monospaceFamilies.has(family.trim().replace(/^['"]|['"]$/g, ''))))
      element.style.fontFamily = 'ui-monospace, monospace'
    for (const property of permittedStyles) {
      const value = node.style.getPropertyValue(property)
      // The themed surface also replaces authored highlights so contrast uses the actual backdrop.
      if (!value || (theme && property === 'background-color')) continue
      element.style.setProperty(property, theme && property === 'color' ? readable(value) : value)
    }
    for (const child of node.childNodes) element.append(copy(child))
    return element
  }
  for (const node of await rtf.render()) inert.body.append(copy(node))
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"><style>:root{color-scheme:${scheme};background:${base}}body{font:16px/1.6 system-ui,sans-serif;box-sizing:border-box;min-height:100vh;margin:0;padding:24px;overflow-wrap:anywhere}</style></head>${inert.body.outerHTML}</html>`
}
