import type { z } from 'zod'

import { getRobotSchemaOptions, robotsMeta } from './alphalib/types/robots/_index.ts'
import {
  getRobotDocumentationSchema,
  interpolationSchemaFull,
  interpolationSchemaPartial,
} from './alphalib/types/robots/_instructions-primitives.ts'

export type RobotListOptions = {
  category?: string
  search?: string
  limit?: number
  cursor?: string
}

export type RobotListItem = {
  name: string
  title?: string
  summary: string
  category?: string
}

export type RobotListResult = {
  robots: RobotListItem[]
  nextCursor?: string
}

export type RobotParamHelp = {
  name: string
  type: string
  description?: string
}

export type RobotHelp = {
  name: string
  summary: string
  requiredParams: RobotParamHelp[]
  optionalParams: RobotParamHelp[]
  examples?: Array<{ description: string; snippet: Record<string, unknown> }>
}

export type RobotHelpOptions = {
  robotName: string
  detailLevel?: 'summary' | 'params' | 'examples' | 'full'
}

type RobotsMetaMap = typeof robotsMeta
type RobotMeta = RobotsMetaMap[keyof RobotsMetaMap]

interface RobotSchemaIndex {
  byPath: Map<string, z.ZodTypeAny>
  pathByNormalizedKey: Map<string, string>
}

interface RobotsMetaIndex {
  byName: Map<string, { path: string; meta: RobotMeta }>
  byPath: Map<string, RobotMeta>
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isZodSchema = (value: unknown): value is z.ZodTypeAny =>
  isRecord(value) && (isRecord(value._def) || isRecord(value.def))

const getDef = (schema: unknown): Record<string, unknown> => {
  if (!isRecord(schema)) return {}
  if (isRecord(schema._def)) return schema._def
  if (isRecord(schema.def)) return schema.def
  return {}
}

const getDefType = (def: Record<string, unknown>): string | undefined => {
  // Check typeName first because Zod 3 stores the element schema object in ZodArray._def.type.
  if (typeof def.typeName === 'string') return def.typeName
  if (typeof def.type === 'string') return def.type
  return undefined
}

const isInterpolationSchema = (schema: z.ZodTypeAny): boolean =>
  schema === interpolationSchemaFull || schema === interpolationSchemaPartial

const robotNameToPath = (name: string): string => {
  const base = name.replace(/Robot$/, '')
  const spaced = base
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z0-9])/g, '$1 $2')
  const parts = spaced.split(/\s+/).filter(Boolean)
  return `/${parts.map((part) => part.toLowerCase()).join('/')}`
}

const normalizeRobotLookupKey = (value: string): string =>
  value
    .replaceAll('/', '')
    .replace(/Robot$/i, '')
    .toLowerCase()

const selectSummary = (meta: RobotMeta): string =>
  meta.purpose_sentence ?? meta.purpose_words ?? meta.purpose_word ?? meta.title ?? meta.name

const unwrapSchema = (
  schema: z.ZodTypeAny,
): { base: z.ZodTypeAny; optional: boolean; nullable: boolean } => {
  let base = schema
  let optional = typeof base.isOptional === 'function' ? base.isOptional() : false
  let nullable = false
  const seen = new WeakSet<object>()

  while (!seen.has(base)) {
    seen.add(base)
    if (isInterpolationSchema(base)) {
      break
    }

    const def = getDef(base)
    const defType = getDefType(def)

    if (
      defType === 'optional' ||
      defType === 'default' ||
      defType === 'prefault' ||
      defType === 'nullable' ||
      defType === 'catch' ||
      defType === 'readonly' ||
      defType === 'branded' ||
      defType === 'ZodOptional' ||
      defType === 'ZodDefault' ||
      defType === 'ZodNullable' ||
      defType === 'ZodCatch' ||
      defType === 'ZodReadonly' ||
      defType === 'ZodBranded'
    ) {
      const inner = isZodSchema(def.innerType)
        ? def.innerType
        : isZodSchema(def.type)
          ? def.type
          : undefined
      if (inner) {
        base = inner
        if (defType === 'nullable' || defType === 'ZodNullable') {
          nullable = true
        } else if (
          defType !== 'readonly' &&
          defType !== 'ZodReadonly' &&
          defType !== 'branded' &&
          defType !== 'ZodBranded'
        ) {
          optional = true
        }
        continue
      }
    }

    // Preprocessing/refinements/transforms wrap the underlying accepted schema in Zod 3.
    if (defType === 'effects' || defType === 'ZodEffects') {
      if (isZodSchema(def.schema)) {
        base = def.schema
        continue
      }
    }

    // In Zod 4, preprocess is a pipe from transform -> target, while transform is source -> transform.
    if (defType === 'pipe' || defType === 'ZodPipeline') {
      const inSchema = isZodSchema(def.in) ? def.in : undefined
      const outSchema = isZodSchema(def.out) ? def.out : undefined
      if (inSchema && getDefType(getDef(inSchema)) === 'transform' && outSchema) {
        base = outSchema
        continue
      }
      if (inSchema) {
        base = inSchema
        continue
      }
    }

    break
  }

  return { base, optional, nullable }
}

const getEnumValues = (def: Record<string, unknown>, isNativeEnum: boolean): string[] => {
  if (Array.isArray(def.values)) {
    return def.values.map((value) => String(value))
  }
  const source = isRecord(def.entries) ? def.entries : isRecord(def.values) ? def.values : null
  if (!source) return []
  const values: string[] = []
  for (const [, value] of Object.entries(source)) {
    if (isNativeEnum && typeof value === 'string' && typeof source[value] === 'number') {
      // Skip TypeScript numeric enum reverse mappings (key is the numeric string).
      continue
    }
    if (typeof value === 'string' || typeof value === 'number') {
      values.push(String(value))
    }
  }
  return values
}

const collectUnionParts = (schema: z.ZodTypeAny, seen: WeakSet<object>): string[] => {
  if (isInterpolationSchema(schema)) {
    return ['string (expression)']
  }

  const { base, nullable } = unwrapSchema(schema)
  if (isInterpolationSchema(base)) {
    return nullable ? ['string (expression)', 'null'] : ['string (expression)']
  }

  const def = getDef(base)
  const defType = getDefType(def)

  let parts: string[]
  if (defType === 'union' || defType === 'ZodUnion') {
    if (seen.has(base)) {
      parts = ['unknown']
    } else {
      seen.add(base)
      const options = Array.isArray(def.options) ? def.options : []
      parts = options.flatMap((option) =>
        isZodSchema(option) ? collectUnionParts(option, seen) : [],
      )
      seen.delete(base)
    }
  } else {
    parts = [describeBaseType(base, seen)]
  }

  if (nullable) {
    parts.push('null')
  }

  return parts
}

const describeBaseType = (base: z.ZodTypeAny, seen: WeakSet<object>): string => {
  if (isInterpolationSchema(base)) {
    return 'string (expression)'
  }

  const def = getDef(base)
  const defType = getDefType(def)

  switch (defType) {
    case 'string':
    case 'ZodString':
      return 'string'
    case 'number':
    case 'ZodNumber':
      return 'number'
    case 'boolean':
    case 'ZodBoolean':
      return 'boolean'
    case 'bigint':
    case 'ZodBigInt':
      return 'bigint'
    case 'null':
    case 'ZodNull':
      return 'null'
    case 'undefined':
    case 'ZodUndefined':
      return 'undefined'
    case 'void':
    case 'ZodVoid':
      return 'void'
    case 'never':
    case 'ZodNever':
      return 'never'
    case 'unknown':
    case 'ZodUnknown':
      return 'unknown'
    case 'any':
    case 'ZodAny':
      return 'any'
    case 'date':
    case 'ZodDate':
      return 'date'
    case 'literal':
    case 'ZodLiteral': {
      const value = Array.isArray(def.values) ? def.values[0] : def.value
      return value === undefined ? 'literal' : JSON.stringify(value)
    }
    case 'enum':
    case 'ZodEnum':
    case 'nativeEnum':
    case 'ZodNativeEnum': {
      const values = getEnumValues(def, defType === 'nativeEnum' || defType === 'ZodNativeEnum')
      return values.length > 0 ? `enum(${values.join(' | ')})` : 'enum'
    }
    case 'array':
    case 'ZodArray': {
      // Zod 4 stores the element schema in def.element; Zod 3 stores it in def.type.
      const element = isZodSchema(def.element)
        ? def.element
        : isZodSchema(def.type)
          ? def.type
          : undefined
      const inner = element ? describeSchemaType(element, seen) : 'unknown'
      return `array<${inner}>`
    }
    case 'set':
    case 'ZodSet': {
      const element = isZodSchema(def.valueType) ? def.valueType : undefined
      const inner = element ? describeSchemaType(element, seen) : 'unknown'
      return `set<${inner}>`
    }
    case 'tuple':
    case 'ZodTuple': {
      const items = Array.isArray(def.items) ? def.items : []
      const rendered = items.map((item) =>
        isZodSchema(item) ? describeSchemaType(item, seen) : 'unknown',
      )
      if (isZodSchema(def.rest)) {
        rendered.push(`...${describeSchemaType(def.rest, seen)}[]`)
      }
      return `[${rendered.join(', ')}]`
    }
    case 'object':
    case 'ZodObject':
    case 'discriminatedUnion':
    case 'ZodDiscriminatedUnion':
      return 'object'
    case 'record':
    case 'ZodRecord': {
      const keySchema = isZodSchema(def.keyType) ? def.keyType : undefined
      const valueSchema = isZodSchema(def.valueType) ? def.valueType : undefined
      if (keySchema && valueSchema) {
        return `record<${describeSchemaType(keySchema, seen)}, ${describeSchemaType(valueSchema, seen)}>`
      }
      return 'record'
    }
    case 'intersection':
    case 'ZodIntersection': {
      const left = isZodSchema(def.left) ? describeSchemaType(def.left, seen) : 'unknown'
      const right = isZodSchema(def.right) ? describeSchemaType(def.right, seen) : 'unknown'
      return `${left} & ${right}`
    }
    case 'lazy':
    case 'ZodLazy': {
      if (typeof def.getter !== 'function' || seen.has(base)) {
        return 'unknown'
      }
      seen.add(base)
      const target = def.getter()
      const rendered = isZodSchema(target) ? describeSchemaType(target, seen) : 'unknown'
      seen.delete(base)
      return rendered
    }
    default:
      return 'unknown'
  }
}

const describeSchemaType = (schema: z.ZodTypeAny, seen = new WeakSet<object>()): string => {
  const parts = collectUnionParts(schema, seen)
  const deduped = [...new Set(parts)]
  return deduped.length > 0 ? deduped.join(' | ') : 'unknown'
}

const getParamDescription = (schema: z.ZodTypeAny): string | undefined => {
  if (schema.description?.trim()) {
    return schema.description.trim()
  }
  const inner = unwrapSchema(schema).base
  return inner.description?.trim()
}

const getShape = (schema: z.ZodTypeAny): Record<string, z.ZodTypeAny> => {
  const { base } = unwrapSchema(schema)
  const def = getDef(base)
  const rawShape = typeof def.shape === 'function' ? def.shape() : def.shape
  if (!isRecord(rawShape)) return {}

  const shape: Record<string, z.ZodTypeAny> = {}
  for (const [key, value] of Object.entries(rawShape)) {
    if (isZodSchema(value)) {
      shape[key] = value
    }
  }
  return shape
}

const getRobotParams = (
  schema: z.ZodTypeAny,
): { required: RobotParamHelp[]; optional: RobotParamHelp[] } => {
  const shape = getShape(schema)
  const required: RobotParamHelp[] = []
  const optional: RobotParamHelp[] = []

  for (const [key, value] of Object.entries(shape)) {
    if (key === 'robot') continue
    const { optional: isOptional } = unwrapSchema(value)
    const param: RobotParamHelp = {
      name: key,
      type: describeSchemaType(value),
      description: getParamDescription(value),
    }

    if (isOptional) {
      optional.push(param)
    } else {
      required.push(param)
    }
  }

  return { required, optional }
}

const getRobotSchemaIndex = (): RobotSchemaIndex => {
  const byPath = new Map<string, z.ZodTypeAny>()
  const pathByNormalizedKey = new Map<string, string>()

  for (const option of getRobotSchemaOptions()) {
    const docOption = getRobotDocumentationSchema(option)
    const shape = getShape(docOption)
    const robotSchema = shape.robot
    if (!robotSchema) continue
    const robotDef = getDef(robotSchema)
    const robotLiteral = Array.isArray(robotDef.values) ? robotDef.values[0] : robotDef.value
    if (typeof robotLiteral === 'string') {
      byPath.set(robotLiteral, docOption)
      pathByNormalizedKey.set(normalizeRobotLookupKey(robotLiteral), robotLiteral)
    }
  }

  return { byPath, pathByNormalizedKey }
}

const resolveCanonicalPathForMeta = (
  metaKey: string,
  meta: RobotMeta,
  schemaIndex: RobotSchemaIndex,
): string => {
  const fromName = robotNameToPath(meta.name)
  if (schemaIndex.byPath.has(fromName)) return fromName

  const fromKey = robotNameToPath(metaKey.replace(/Meta$/, ''))
  if (schemaIndex.byPath.has(fromKey)) return fromKey

  const fromNormalized = schemaIndex.pathByNormalizedKey.get(normalizeRobotLookupKey(meta.name))
  if (fromNormalized) return fromNormalized

  return fromName
}

const getRobotsMetaIndex = (schemaIndex: RobotSchemaIndex): RobotsMetaIndex => {
  const byName = new Map<string, { path: string; meta: RobotMeta }>()
  const byPath = new Map<string, RobotMeta>()

  for (const [metaKey, meta] of Object.entries(robotsMeta)) {
    const path = resolveCanonicalPathForMeta(metaKey, meta, schemaIndex)
    byName.set(meta.name, { path, meta })
    byPath.set(path, meta)
  }

  return { byName, byPath }
}

let cachedMetaIndex: RobotsMetaIndex | null = null
let cachedSchemaIndex: RobotSchemaIndex | null = null

const getSchemaIndex = (): RobotSchemaIndex => {
  if (!cachedSchemaIndex) {
    cachedSchemaIndex = getRobotSchemaIndex()
  }
  return cachedSchemaIndex
}

const getMetaIndex = (): RobotsMetaIndex => {
  if (!cachedMetaIndex) {
    cachedMetaIndex = getRobotsMetaIndex(getSchemaIndex())
  }
  return cachedMetaIndex
}

const resolveRobotPath = (robotName: string): string => {
  const named = getMetaIndex().byName.get(robotName)
  if (named) return named.path
  if (robotName.startsWith('/')) return robotName

  if (!robotName.includes('/')) {
    const normalized = getSchemaIndex().pathByNormalizedKey.get(normalizeRobotLookupKey(robotName))
    if (normalized) return normalized
  }

  return robotNameToPath(robotName)
}

export const listRobots = (options: RobotListOptions = {}): RobotListResult => {
  const normalizedSearch = options.search?.toLowerCase()
  const normalizedCategory = options.category?.toLowerCase()
  const { byPath } = getMetaIndex()

  const allRobots: RobotListItem[] = Array.from(byPath.entries()).map(([path, meta]) => ({
    name: path,
    title: meta.title,
    summary: selectSummary(meta),
    category: meta.service_slug,
  }))

  const filtered = allRobots
    .filter((robot) => {
      if (normalizedCategory && robot.category?.toLowerCase() !== normalizedCategory) {
        return false
      }
      if (!normalizedSearch) return true
      const haystack = `${robot.name} ${robot.title ?? ''} ${robot.summary}`.toLowerCase()
      return haystack.includes(normalizedSearch)
    })
    .sort((a, b) => a.name.localeCompare(b.name))

  const start = options.cursor ? Number.parseInt(options.cursor, 10) : 0
  const safeStart = Number.isFinite(start) && start > 0 ? start : 0
  const safeLimit = options.limit && options.limit > 0 ? options.limit : 200
  const page = filtered.slice(safeStart, safeStart + safeLimit)
  const nextCursor =
    safeStart + safeLimit < filtered.length ? String(safeStart + safeLimit) : undefined

  return {
    robots: page,
    nextCursor,
  }
}

export const getRobotHelp = (options: RobotHelpOptions): RobotHelp => {
  const detailLevel = options.detailLevel ?? 'summary'
  const { byPath, byName } = getMetaIndex()
  const schemaIndex = getSchemaIndex()

  const path = resolveRobotPath(options.robotName)
  const meta = byPath.get(path) ?? byName.get(options.robotName)?.meta ?? null
  const summary = meta ? selectSummary(meta) : `Robot ${path}`
  const schema = schemaIndex.byPath.get(path)
  const params = schema ? getRobotParams(schema) : { required: [], optional: [] }

  const help: RobotHelp = {
    name: path,
    summary,
    requiredParams: detailLevel === 'params' || detailLevel === 'full' ? params.required : [],
    optionalParams: detailLevel === 'params' || detailLevel === 'full' ? params.optional : [],
  }

  if ((detailLevel === 'examples' || detailLevel === 'full') && meta?.example_code) {
    const snippet = isRecord(meta.example_code) ? meta.example_code : {}
    help.examples = [
      {
        description: meta.example_code_description ?? 'Example',
        snippet,
      },
    ]
  }

  return help
}

export const isKnownRobot = (robotName: string): boolean => {
  const { byPath, byName } = getMetaIndex()
  const schemaIndex = getSchemaIndex()

  const path = resolveRobotPath(robotName)
  return byPath.has(path) || byName.has(robotName) || schemaIndex.byPath.has(path)
}
