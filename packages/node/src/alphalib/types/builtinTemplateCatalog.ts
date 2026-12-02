interface BuiltinCatalogEntry {
  /** The original persisted spelling comes first, followed by any intermediate selectors. */
  aliases: readonly string[]
  recommendedVersion: string
  /** Other registered versions can be newer than the recommended consumer pin. */
  otherVersions?: readonly string[]
}

/** Canonical slugs, deprecated slugs and exact versions for Builtin Template consumers. */
export const builtinTemplateCatalog = {
  'caption-video': { aliases: [], recommendedVersion: '0.0.3', otherVersions: ['0.0.1', '0.0.2'] },
  'capture-webpage': { aliases: [], recommendedVersion: '0.0.1' },
  'convert-to-pdf': { aliases: [], recommendedVersion: '0.0.1' },
  'encode-hls-video': { aliases: [], recommendedVersion: '0.0.1' },
  'encode-video': { aliases: [], recommendedVersion: '0.0.1' },
  'extract-covers': {
    aliases: ['video-covers', 'extract-video-covers'],
    recommendedVersion: '0.0.1',
  },
  'extract-text': { aliases: [], recommendedVersion: '0.0.2', otherVersions: ['0.0.1'] },
  'file-prepare-mp4': {
    aliases: ['prepare-video', 'storage-prepare-mp4'],
    recommendedVersion: '0.0.1',
  },
  // Preserve Viewer's signed preview URLs while newer pipelines are available by explicit version.
  'file-preview': {
    aliases: ['storage-preview'],
    recommendedVersion: '0.0.4',
    otherVersions: ['0.0.1', '0.0.2', '0.0.3', '0.0.5', '0.0.6'],
  },
  'file-serve': {
    aliases: ['storage-serve'],
    recommendedVersion: '0.0.3',
    otherVersions: ['0.0.1', '0.0.2'],
  },
  'file-serve-mp4': {
    aliases: ['storage-video', 'storage-serve-mp4'],
    recommendedVersion: '0.0.2',
    otherVersions: ['0.0.1'],
  },
  'file-stream-hls': {
    aliases: ['storage-vod', 'storage-stream-hls'],
    recommendedVersion: '0.0.2',
    otherVersions: ['0.0.1'],
  },
  'generate-image': { aliases: [], recommendedVersion: '0.0.1' },
  'generate-video': { aliases: [], recommendedVersion: '0.0.1' },
  'optimize-image': { aliases: ['prepare-image'], recommendedVersion: '0.0.1' },
  'public-preview': {
    aliases: [],
    recommendedVersion: '0.0.3',
    otherVersions: ['0.0.1', '0.0.2', '0.0.4'],
  },
  'public-serve': { aliases: [], recommendedVersion: '0.0.3', otherVersions: ['0.0.1', '0.0.2'] },
  'remove-background': { aliases: [], recommendedVersion: '0.0.1' },
  'transcribe-media': {
    aliases: ['transcribe'],
    recommendedVersion: '0.0.2',
    otherVersions: ['0.0.1'],
  },
} as const satisfies Record<string, BuiltinCatalogEntry>

export type BuiltinSlug = keyof typeof builtinTemplateCatalog

type PinnedIdBySlug = {
  [Slug in BuiltinSlug]: `builtin/${Slug}@${(typeof builtinTemplateCatalog)[Slug]['recommendedVersion']}`
}

/** Build the canonical, version-pinned selector used in signed URLs. */
export function builtinTemplateId<Slug extends BuiltinSlug>(slug: Slug): PinnedIdBySlug[Slug]
export function builtinTemplateId(slug: BuiltinSlug): `builtin/${BuiltinSlug}@${string}` {
  return `builtin/${slug}@${builtinTemplateCatalog[slug].recommendedVersion}`
}

const canonicalByAlias = new Map<string, string>()
for (const [slug, { aliases }] of Object.entries(builtinTemplateCatalog)) {
  for (const alias of aliases) {
    canonicalByAlias.set(alias, slug)
    canonicalByAlias.set(`builtin/${alias}`, `builtin/${slug}`)
  }
}

/** Resolve a bare slug or qualified Builtin selector, preserving any version suffix. */
export function canonicalBuiltinName(nameOrAlias: string): string {
  const [base] = nameOrAlias.split('@', 1)
  const canonical = canonicalByAlias.get(base)
  return canonical === undefined ? nameOrAlias : canonical + nameOrAlias.slice(base.length)
}

/** Whether a slug or qualified selector uses a deprecated spelling, regardless of version. */
export function isBuiltinAlias(nameOrAlias: string): boolean {
  const [base] = nameOrAlias.split('@', 1)
  return canonicalByAlias.has(base)
}
