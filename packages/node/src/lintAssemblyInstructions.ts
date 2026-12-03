import type { HydratedLintIssue } from './alphalib/assembly-linter.lang.en.ts'
import type { AssemblyInstructionsInput, StepsInput } from './alphalib/types/template.ts'
import type { ResponseTemplateContent, TemplateContent } from './apiTypes.ts'

import { hydrateLintIssue, hydrateLintIssues } from './alphalib/assembly-linter.lang.en.ts'
import { applyFix, parseAndLint } from './alphalib/assembly-linter.ts'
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
  /** Limit the UTF-8 bytes of the JSON diagnostics array. The lint verdict still uses all issues. */
  diagnosticBudget?: {
    maxBytes: number
    /** Measure one diagnostic's JSON bytes when projecting it to another format. */
    measure?: (issue: HydratedLintIssue) => number
  }
}

export interface LintAssemblyInstructionsResult {
  success: boolean
  issues: HydratedLintIssue[]
  /** True when the diagnostics byte budget omitted one or more issues. */
  diagnosticsTruncated?: boolean
  fixedInstructions?: string
}

export async function lintAssemblyInstructions(
  options: LintAssemblyInstructionsInput,
): Promise<LintAssemblyInstructionsResult> {
  const { assemblyInstructions, template, fix = false, fatal = 'error', diagnosticBudget } = options

  if (assemblyInstructions == null && template == null) {
    throw new Error('Provide assemblyInstructions or template content to lint.')
  }
  if (
    diagnosticBudget &&
    (!Number.isSafeInteger(diagnosticBudget.maxBytes) || diagnosticBudget.maxBytes < 2)
  ) {
    throw new Error('diagnosticBudget.maxBytes must be a safe integer of at least 2 bytes.')
  }

  const { lintContent, wasStepsOnly, indent } = buildLintInput(assemblyInstructions, template)

  let issues = await parseAndLint(lintContent)
  let fixedContent = lintContent

  if (fix) {
    for (const issue of issues) {
      if (!issue.fixId) continue
      // applyFix validates fixData against the fix schema for the fixId.
      fixedContent = applyFix(fixedContent, issue.fixId, issue.fixData as never)
    }
    issues = await parseAndLint(fixedContent)
  }

  const success = !issues.some((issue) => issue.type === 'error' || fatal === 'warning')
  const describedIssues = diagnosticBudget ? [] : hydrateLintIssues(issues)
  if (diagnosticBudget) {
    const measure =
      diagnosticBudget.measure ?? ((issue) => Buffer.byteLength(JSON.stringify(issue)))
    let remaining = diagnosticBudget.maxBytes - 2 // Enclosing brackets count toward the budget.
    for (const issue of issues) {
      if (remaining === 0) break
      const described = hydrateLintIssue(issue)
      remaining -= measure(described) + Number(describedIssues.length > 0)
      if (remaining < 0) break
      describedIssues.push(described)
    }
  }

  const result: LintAssemblyInstructionsResult = {
    success,
    issues: describedIssues,
  }
  if (describedIssues.length < issues.length) result.diagnosticsTruncated = true

  if (fix) {
    result.fixedInstructions = wasStepsOnly ? unwrapStepsOnly(fixedContent, indent) : fixedContent
  }

  return result
}
