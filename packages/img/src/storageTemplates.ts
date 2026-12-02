import {
  builtinTemplateCatalog,
  builtinTemplateId,
  canonicalBuiltinName,
} from '@transloadit/utils/builtinTemplates'

/** Sign the first (original) catalog spelling until API2's canonical names are fully deployed. */
function signedStorageTemplate<Alias extends string, Version extends string>(entry: {
  aliases: readonly [Alias, ...string[]]
  recommendedVersion: Version
}): `builtin/${Alias}@${Version}` {
  return `builtin/${entry.aliases[0]}@${entry.recommendedVersion}`
}

/** Signed Built-in used by default for Transloadit Storage previews. */
export const transloaditStoragePreviewTemplate = signedStorageTemplate(
  builtinTemplateCatalog['file-preview'],
)
export const storageServeTemplate = signedStorageTemplate(builtinTemplateCatalog['file-serve'])
/** Unsigned Built-in, served only under a server-declared public Storage prefix. */
export const transloaditPublicStoragePreviewTemplate = builtinTemplateId('public-preview')

const canonicalPreview = builtinTemplateId('file-preview')
const supportedPreviewIds = new Set<string>([
  canonicalPreview,
  transloaditPublicStoragePreviewTemplate,
])
const previewNames = new Set([...supportedPreviewIds].map((id) => id.split('@', 1)[0]))

/** Storage Built-ins supported by this Viewer version use immutable asset/version inputs. */
export function isVersionedStorageTemplate(template: string): boolean {
  return typeof template === 'string' && supportedPreviewIds.has(canonicalBuiltinName(template))
}

/** Reject unsupported Storage pins instead of treating them as path-based customer Templates. */
export function assertSupportedStoragePreviewTemplate(template: string): void {
  const canonical = canonicalBuiltinName(template)
  if (previewNames.has(canonical.split('@', 1)[0]) && !supportedPreviewIds.has(canonical)) {
    throw new TypeError(
      'Remove the Storage preview template override to use the current Viewer default',
    )
  }
}
