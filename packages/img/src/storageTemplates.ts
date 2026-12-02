import {
  builtinTemplateCatalog,
  builtinTemplateId,
  canonicalBuiltinName,
} from '@transloadit/utils/builtinTemplates'

type Catalog = typeof builtinTemplateCatalog

function signedStorageTemplate<Slug extends 'file-preview' | 'file-serve'>(slug: Slug) {
  const entry = builtinTemplateCatalog[slug]
  // Keep the original spelling until API2's canonical names are fully deployed.
  const name: Catalog[Slug]['aliases'][0] = entry.aliases[0]
  const version: Catalog[Slug]['recommendedVersion'] = entry.recommendedVersion
  return `builtin/${name}@${version}` as const
}

/** Signed Built-in used by default for Transloadit Storage previews. */
export const transloaditStoragePreviewTemplate = signedStorageTemplate('file-preview')
/** Signed Built-in used for originals and downloads from Transloadit Storage. */
export const storageServeTemplate = signedStorageTemplate('file-serve')
/** Unsigned Built-in, served only under a server-declared public Storage prefix. */
export const transloaditPublicStoragePreviewTemplate = builtinTemplateId('public-preview')

const supportedPreviewIds = new Set<string>([
  builtinTemplateId('file-preview'),
  transloaditPublicStoragePreviewTemplate,
])
// Other explicit canonical pins historically pass through as custom Templates (e.g. path-based previews).
const guardedPreviewNames = new Set([
  ...builtinTemplateCatalog['file-preview'].aliases.map((alias) => `builtin/${alias}`),
  transloaditPublicStoragePreviewTemplate.split('@', 1)[0],
])

/** Storage Built-ins supported by this Viewer version use immutable asset/version inputs. */
export function isVersionedStorageTemplate(template: string): boolean {
  return typeof template === 'string' && supportedPreviewIds.has(canonicalBuiltinName(template))
}

/** Reject unsupported Storage pins instead of treating them as path-based customer Templates. */
export function assertSupportedStoragePreviewTemplate(template: string): void {
  if (typeof template !== 'string') return
  if (guardedPreviewNames.has(template.split('@', 1)[0]) && !isVersionedStorageTemplate(template)) {
    throw new TypeError(
      'Remove the Storage preview template override to use the current Viewer default',
    )
  }
}
