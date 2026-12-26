import type { z } from 'zod'

import { ZodEffects } from 'zod'

import { getRobotSchemaOptions, robotsMeta } from './alphalib/types/robots/_index.ts'
import { getRobotDocumentationSchema } from './alphalib/types/robots/_instructions-primitives.ts'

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
type RobotSchema = ReturnType<typeof getRobotSchemaOptions>[number]

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

const getDef = (schema: z.ZodTypeAny): Record<string, unknown> =>
  (schema as unknown as { _def?: Record<string, unknown>; def?: Record<string, unknown> })._def ??
  (schema as unknown as { def?: Record<string, unknown> }).def ??
  {}

const getDefType = (def: Record<string, unknown>): string | undefined => {
  // Zod 3 arrays keep their element schema in `type`, so only a string there names the kind.
  const defType = def.typeName ?? def.type
  return typeof defType === 'string' ? defType : undefined
}

const robotNameToPath = (name: string): string => {
  const base = name.replace(/Robot$/, '')
  const spaced = base
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z0-9])/g, '$1 $2')
  const parts = spaced.split(/\s+/).filter(Boolean)
  return `/${parts.map((part) => part.toLowerCase()).join('/')}`
}

const selectSummary = (meta: RobotMeta): string =>
  meta.purpose_sentence ?? meta.purpose_words ?? meta.purpose_word ?? meta.title ?? meta.name

const resolveRobotPath = (robotName: string): string => {
  const path = robotName.startsWith('/') ? robotName : robotNameToPath(robotName)
  return getMetaIndex().publishedPaths.get(path) ?? path
}

const unwrapSchema = (
  schema: z.ZodTypeAny,
): { base: z.ZodTypeAny; optional: boolean; nullable: boolean } => {
  let base = schema
  let nullable = false
  let optional = typeof base.isOptional === 'function' ? base.isOptional() : false

  while (true) {
    // Preprocessing changes accepted inputs, while help still needs the underlying choices.
    if (base instanceof ZodEffects) {
      base = base.innerType()
      continue
    }
    const def = getDef(base)
    const defType = getDefType(def)
    if (
      defType === 'optional' ||
      defType === 'default' ||
      defType === 'nullable' ||
      defType === 'catch' ||
      defType === 'ZodOptional' ||
      defType === 'ZodDefault' ||
      defType === 'ZodNullable' ||
      defType === 'ZodCatch'
    ) {
      const inner = def.innerType as z.ZodTypeAny | undefined
      if (inner) {
        base = inner
        if (defType === 'nullable' || defType === 'ZodNullable') {
          nullable = true
        } else {
          optional = true
        }
        continue
      }
    }
    break
  }

  return { base, optional, nullable }
}

const describeSchemaType = (schema: z.ZodTypeAny): string =>
  describeSchemaAlternatives(schema).join(' | ')

/** List the distinct types a schema accepts, flattening nested unions. */
const describeSchemaAlternatives = (schema: z.ZodTypeAny): string[] => {
  const { base, nullable } = unwrapSchema(schema)
  const def = getDef(base)
  const alternatives = Array.isArray(def.options)
    ? def.options.flatMap((option: z.ZodTypeAny) => describeSchemaAlternatives(option))
    : [describeBaseType(def)]
  if (nullable) alternatives.push('null')
  return [...new Set(alternatives)]
}

const describeParamType = (
  documentationSchema: z.ZodTypeAny,
  acceptedSchema: z.ZodTypeAny,
): string => {
  const alternatives = describeSchemaAlternatives(documentationSchema)
  // A plain string already covers expressions.
  if (!alternatives.includes('string') && acceptedSchema.safeParse('${fields.value}').success) {
    alternatives.push('string (expression)')
  }
  return alternatives.join(' | ')
}

const describeBaseType = (def: Record<string, unknown>): string => {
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
    case 'literal':
    case 'ZodLiteral': {
      const value = (def.values as unknown[] | undefined)?.[0] ?? def.value
      return value === undefined ? 'literal' : JSON.stringify(value)
    }
    case 'enum':
    case 'ZodEnum': {
      const values = Array.isArray(def.values) ? def.values : []
      return values.length ? `enum(${values.join(' | ')})` : 'enum'
    }
    case 'array':
    case 'ZodArray': {
      const element = (def.element ?? def.type) as z.ZodTypeAny | undefined
      const inner = element ? describeSchemaType(element) : 'unknown'
      return `array<${inner}>`
    }
    case 'object':
    case 'ZodObject':
      return 'object'
    case 'record':
    case 'ZodRecord': {
      const value = def.valueType as z.ZodTypeAny | undefined
      return value ? `record<string, ${describeSchemaType(value)}>` : 'record'
    }
    case 'tuple':
    case 'ZodTuple': {
      const items = Array.isArray(def.items) ? def.items : []
      return `[${items.map((item: z.ZodTypeAny) => describeSchemaType(item)).join(', ')}]`
    }
    default:
      return defType?.replace(/^Zod/, '').toLowerCase() ?? 'unknown'
  }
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
  const shape = def.shape as
    | Record<string, z.ZodTypeAny>
    | (() => Record<string, z.ZodTypeAny>)
    | undefined
  if (typeof shape === 'function') {
    return shape()
  }
  return shape ?? {}
}

const getRobotParams = (
  schema: RobotSchema,
): { required: RobotParamHelp[]; optional: RobotParamHelp[] } => {
  const shape = getShape(schema)
  const documentationShape = getShape(getRobotDocumentationSchema(schema))
  const required: RobotParamHelp[] = []
  const optional: RobotParamHelp[] = []

  for (const [key, value] of Object.entries(shape)) {
    if (key === 'robot') continue
    const { optional: isOptional } = unwrapSchema(value)
    const param: RobotParamHelp = {
      name: key,
      type: describeParamType(documentationShape[key] ?? value, value),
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

const getRobotsMetaIndex = (): {
  byName: Map<string, RobotMeta>
  byPath: Map<string, RobotMeta>
  publishedPaths: Map<string, string>
} => {
  const byName = new Map<string, RobotMeta>()
  const byPath = new Map<string, RobotMeta>()
  const publishedPaths = new Map<string, string>()
  const schemaPaths = new Map(
    Array.from(getSchemaIndex().keys(), (path) => [path.replaceAll('/', ''), path]),
  )

  for (const meta of Object.values(robotsMeta)) {
    byName.set(meta.name, meta)
    // Class names cannot tell word breaks from path breaks: DigitalOceanStoreRobot is published as
    // /digitalocean/store. Keep the derived path as an alias, since earlier releases listed it.
    const derivedPath = robotNameToPath(meta.name)
    const path = schemaPaths.get(derivedPath.replaceAll('/', '')) ?? derivedPath
    publishedPaths.set(derivedPath, path)
    byPath.set(path, meta)
  }

  return { byName, byPath, publishedPaths }
}

const getRobotSchemaIndex = (): Map<string, RobotSchema> => {
  const index = new Map<string, RobotSchema>()
  for (const option of getRobotSchemaOptions()) {
    const shape = getShape(option)
    const robotSchema = shape.robot
    if (!robotSchema) continue
    const robotDef = getDef(robotSchema)
    const robotLiteral = (robotDef.values as unknown[] | undefined)?.[0] ?? robotDef.value
    if (typeof robotLiteral === 'string') {
      index.set(robotLiteral, option)
    }
  }
  return index
}

let cachedMetaIndex: ReturnType<typeof getRobotsMetaIndex> | null = null
let cachedSchemaIndex: ReturnType<typeof getRobotSchemaIndex> | null = null

const getMetaIndex = (): ReturnType<typeof getRobotsMetaIndex> => {
  if (!cachedMetaIndex) {
    cachedMetaIndex = getRobotsMetaIndex()
  }
  return cachedMetaIndex
}

const getSchemaIndex = (): ReturnType<typeof getRobotSchemaIndex> => {
  if (!cachedSchemaIndex) {
    cachedSchemaIndex = getRobotSchemaIndex()
  }
  return cachedSchemaIndex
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
      const earlierName = robotNameToPath(byPath.get(robot.name)?.name ?? '')
      const haystack =
        `${robot.name} ${earlierName} ${robot.title ?? ''} ${robot.summary}`.toLowerCase()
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
  const meta = byPath.get(path) ?? byName.get(options.robotName) ?? null
  const summary = meta ? selectSummary(meta) : `Robot ${path}`
  const schema = schemaIndex.get(path)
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
  return byPath.has(path) || byName.has(robotName) || schemaIndex.has(path)
}
