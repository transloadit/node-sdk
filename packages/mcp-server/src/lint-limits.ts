import { isRecord } from './json.ts'

const maxSourceBytes = 128 * 1024
const maxDepth = 32
const maxStructure = 6_000
const maxSteps = 160
const maxStepNameLength = 1_024
// Charge Steps for schema validation in addition to the JSON traversal budget.
const maxWork = 10_000
const workPerStep = 32

// Normalizing and applying fixes can add whitespace, or add explicit Step references.
export const maxHostedLintBytes = 384 * 1024

/**
 * Counts JSON structure before parsing text. In particular, keep charging for duplicate keys
 * that JSON.parse would collapse but the positioned linter still needs to read.
 */
function countStructure(source: string): number | undefined {
  let depth = 0
  let inString = false
  let structure = 0
  for (let index = 0; index < source.length; index += 1) {
    const character = source[index]
    if (inString) {
      if (character === '\\') index += 1
      else if (character === '"') inString = false
      continue
    }
    if (character === '"') {
      inString = true
    } else if (character === '}' || character === ']') {
      depth = Math.max(depth - 1, 0)
    } else if (character === '{' || character === '[') {
      depth += 1
      structure += 1
    } else if (character === ':' || character === ',') {
      structure += 1
    }
    if (depth > maxDepth || structure > maxStructure) return undefined
  }
  return structure
}

/** Bounds the walk and the temporary string before serializing already-parsed Instructions. */
function stringifyWithinBudget(instructions: object): string | undefined {
  let remainingValues = maxStructure
  let remainingCharacters = maxSourceBytes

  function visit(value: unknown, depth: number): boolean {
    remainingValues -= 1
    if (remainingValues < 0) return false
    if (typeof value === 'string') {
      remainingCharacters -= value.length
      return remainingCharacters >= 0
    }
    if (Array.isArray(value)) {
      if (depth > maxDepth) return false
      return value.every((item) => visit(item, depth + 1))
    }
    if (!isRecord(value)) return true
    if (depth > maxDepth) return false
    for (const key in value) {
      if (!Object.hasOwn(value, key)) continue
      remainingCharacters -= key.length
      if (remainingCharacters < 0 || !visit(value[key], depth + 1)) return false
    }
    return true
  }

  return visit(instructions, 1) ? JSON.stringify(instructions) : undefined
}

/**
 * Reserves lint work for structure (including dependency references) and per-Step schema
 * validation. The SDK runs at most two lint passes and a bounded number of document rewrites.
 */
export function hostedLintInputError(instructions: string | object): string | undefined {
  const limitMessage = 'The Instructions exceed the hosted lint size or complexity limit.'
  const source =
    typeof instructions === 'string' ? instructions : stringifyWithinBudget(instructions)
  if (source === undefined || Buffer.byteLength(source) > maxSourceBytes) return limitMessage
  const structure = countStructure(source)
  if (structure === undefined) return limitMessage

  let parsed: unknown = instructions
  if (typeof instructions === 'string') {
    try {
      parsed = JSON.parse(instructions)
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error
      // Surface the location without returning an error message that may include input text.
      // Some native syntax errors have no location; use a neutral message in that case.
      const position = /\(line (\d+) column (\d+)\)$/.exec(error.message)
      return position
        ? `The Instructions are not valid JSON (line ${position[1]}, column ${position[2]}).`
        : 'The Instructions are not valid JSON.'
    }
  }
  if (!isRecord(parsed)) return undefined
  const steps = Object.hasOwn(parsed, 'steps') ? parsed.steps : parsed
  if (!isRecord(steps)) return undefined

  const stepNames = Object.keys(steps)
  if (
    stepNames.length > maxSteps ||
    structure + stepNames.length * workPerStep > maxWork ||
    stepNames.some((name) => name.length > maxStepNameLength)
  ) {
    return limitMessage
  }
}
