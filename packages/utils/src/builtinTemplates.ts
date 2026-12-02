import type { BuiltinSlug } from '../../node/src/alphalib/types/builtinTemplateCatalog.ts'

import { builtinTemplateCatalog } from '../../node/src/alphalib/types/builtinTemplateCatalog.ts'

export {
  type BuiltinSlug,
  builtinTemplateCatalog,
  builtinTemplateId,
  canonicalBuiltinName,
  isBuiltinAlias,
} from '../../node/src/alphalib/types/builtinTemplateCatalog.ts'

type Catalog = typeof builtinTemplateCatalog
type OriginalName<S extends BuiltinSlug> = {
  [K in BuiltinSlug]: Catalog[K]['aliases'] extends readonly [] ? K : Catalog[K]['aliases'][0]
}[S]
type Version<S extends BuiltinSlug> =
  | 'latest'
  | Catalog[S]['recommendedVersion']
  | (Catalog[S] extends { otherVersions: readonly (infer V extends string)[] } ? V : never)

/** Keep production selectors on their original spelling until API2's canonical names are deployed. */
export function originalBuiltinTemplateId<S extends BuiltinSlug>(
  slug: S,
): `builtin/${OriginalName<S>}@${Catalog[S]['recommendedVersion']}`
export function originalBuiltinTemplateId<S extends BuiltinSlug, V extends Version<S>>(
  slug: S,
  version: V,
): `builtin/${OriginalName<S>}@${V}`
export function originalBuiltinTemplateId(slug: BuiltinSlug, version?: string): string {
  const entry = builtinTemplateCatalog[slug]
  return `builtin/${entry.aliases[0] ?? slug}@${version ?? entry.recommendedVersion}`
}
