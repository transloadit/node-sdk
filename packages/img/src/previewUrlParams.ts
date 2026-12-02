import type { SmartCdnUrlParams } from '@transloadit/utils'

/** Signed Built-in used by default for Transloadit Storage previews. */
export const transloaditStoragePreviewTemplate = 'builtin/file-preview@0.0.4'
/** Unsigned Built-in, served only under a server-declared public Storage prefix. */
export const transloaditPublicStoragePreviewTemplate = 'builtin/public-preview@0.0.3'

/** Storage Built-ins supported by this Viewer version use immutable asset/version inputs. */
export function isVersionedStorageTemplate(template: string): boolean {
  return (
    template === transloaditStoragePreviewTemplate ||
    template === 'builtin/storage-preview@0.0.4' ||
    template === transloaditPublicStoragePreviewTemplate
  )
}

/** Unrecognized preview pins cannot use the path-based customer Template contract. */
export function isUnsupportedStoragePreviewTemplate(template: string): boolean {
  return (
    /^builtin\/(?:file|storage|public)-preview(?:@|$)/.test(template) &&
    !isVersionedStorageTemplate(template)
  )
}

/** Preserve the pinned Built-ins’ canonical query spelling and existing CDN cache keys. */
export function previewUrlParams(
  template: string,
  parameters: SmartCdnUrlParams,
): SmartCdnUrlParams {
  // These exact versions share API2's defaults. Customer templates (and future Built-ins) may not.
  if (!isVersionedStorageTemplate(template)) return parameters
  const allowed = new Set(['bg', 'f', 'q', 'r', 'w', 'h', 'v', 'cdn'])
  for (const name of Object.keys(parameters)) {
    if (!allowed.has(name))
      throw new TypeError(
        `urlParams parameter ${name} is not supported by the selected Storage Built-in`,
      )
  }
  const defaults: Readonly<Record<string, string | number>> = {
    bg: '#ffffff',
    f: 'jpg',
    q: 75,
    r: 'pad',
  }
  return Object.fromEntries(
    Object.entries(parameters).filter(
      ([name, value]) => !Object.hasOwn(defaults, name) || defaults[name] !== value,
    ),
  )
}
