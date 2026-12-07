import type { HydratedLintIssue } from './alphalib/assembly-linter.lang.en.ts'
import type { AssemblyInstructionsInput, StepsInput } from './alphalib/types/template.ts'
import type { ResponseTemplateContent, TemplateContent } from './apiTypes.ts'

import { hydrateLintIssue } from './alphalib/assembly-linter.lang.en.ts'
import { applyAssemblyFixes, parseAndLint } from './alphalib/assembly-linter.ts'
import { buildLintInput, unwrapStepsOnly } from './lintAssemblyInput.ts'

export type LintFatalLevel = 'error' | 'warning'

export interface LintAssemblyInstructionsInput {
  /**
   * Assembly Instructions as a JSON string, a full instructions object, or a steps-only object.
   */
  assemblyInstructions?: AssemblyInstructionsInput | StepsInput | string
  /**
   * Optional template content to merge with the provided instructions.
   */
  template?: TemplateContent | ResponseTemplateContent
  /**
   * Treat issues at this level or above as fatal. Defaults to "error".
   */
  fatal?: LintFatalLevel
  /**
   * Apply auto-fixes where possible and return the fixed JSON.
   */
  fix?: boolean
  /** Maximum UTF-8 bytes for each positioned lint pass, including after applying fixes. */
  maxLintBytes?: number
  /** Limits the returned diagnostics while keeping the verdict based on all issues. */
  diagnosticBudget?: {
    maxIssues: number
    maxBytes: number
    /** Measures the UTF-8 bytes of one JSON diagnostic when projecting it to another format. */
    measure?: (issue: HydratedLintIssue) => number
  }
}

export interface LintAssemblyInstructionsResult {
  success: boolean
  issues: HydratedLintIssue[]
  fixedInstructions?: string
  /** One or more issues were omitted from the response. */
  diagnosticsTruncated?: true
  /** A positioned lint pass exceeded the byte limit, so no complete verdict is available. */
  workLimitExceeded?: true
}

/** Lints Assembly Instructions and optionally applies the fixes from the first lint pass. */
export async function lintAssemblyInstructions(
  options: LintAssemblyInstructionsInput,
): Promise<LintAssemblyInstructionsResult> {
  const { assemblyInstructions, template, fix = false, fatal = 'error' } = options
  const { diagnosticBudget, maxLintBytes } = options

  if (assemblyInstructions == null && template == null) {
    throw new Error('Provide assemblyInstructions or template content to lint.')
  }
  if (maxLintBytes !== undefined && (!Number.isSafeInteger(maxLintBytes) || maxLintBytes < 1)) {
    throw new Error('maxLintBytes must be a positive safe integer.')
  }
  if (
    diagnosticBudget &&
    (!Number.isSafeInteger(diagnosticBudget.maxIssues) ||
      diagnosticBudget.maxIssues < 1 ||
      !Number.isSafeInteger(diagnosticBudget.maxBytes) ||
      diagnosticBudget.maxBytes < 2)
  ) {
    throw new Error('The diagnostic budget requires a positive issue count and at least 2 bytes.')
  }

  const { lintContent, wasStepsOnly, indent, parseFailed } = buildLintInput(
    assemblyInstructions,
    template,
  )
  const exceedsLimit = (content: string) =>
    maxLintBytes !== undefined && Buffer.byteLength(content) > maxLintBytes
  if (exceedsLimit(lintContent)) return { success: false, issues: [], workLimitExceeded: true }

  let issues = await parseAndLint(lintContent, parseFailed)
  const fixedContent = fix ? applyAssemblyFixes(lintContent, issues, maxLintBytes) : lintContent
  if (fixedContent === undefined) return { success: false, issues: [], workLimitExceeded: true }
  if (fixedContent !== lintContent) {
    issues = await parseAndLint(fixedContent)
  }

  const describedIssues: HydratedLintIssue[] = []
  const measure = diagnosticBudget?.measure ?? ((issue) => Buffer.byteLength(JSON.stringify(issue)))
  let bytesRemaining = (diagnosticBudget?.maxBytes ?? Number.POSITIVE_INFINITY) - 2 // Include brackets.
  for (const issue of issues) {
    if (diagnosticBudget && describedIssues.length === diagnosticBudget.maxIssues) break
    const described = hydrateLintIssue(issue)
    if (diagnosticBudget) {
      bytesRemaining -= measure(described) + Number(describedIssues.length > 0)
      if (bytesRemaining < 0) break
    }
    describedIssues.push(described)
  }

  const result: LintAssemblyInstructionsResult = {
    success: !issues.some(
      (issue) => issue.type === 'error' || (fatal === 'warning' && issue.type === 'warning'),
    ),
    issues: describedIssues,
  }
  if (describedIssues.length < issues.length) result.diagnosticsTruncated = true

  if (fix) {
    result.fixedInstructions = wasStepsOnly ? unwrapStepsOnly(fixedContent, indent) : fixedContent
  }

  return result
}
