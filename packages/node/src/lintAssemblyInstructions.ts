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
  maxDiagnosticBytes?: number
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
  const {
    assemblyInstructions,
    template,
    fix = false,
    fatal = 'error',
    maxDiagnosticBytes,
  } = options

  if (assemblyInstructions == null && template == null) {
    throw new Error('Provide assemblyInstructions or template content to lint.')
  }
  if (
    maxDiagnosticBytes !== undefined &&
    (!Number.isSafeInteger(maxDiagnosticBytes) || maxDiagnosticBytes < 2)
  ) {
    throw new Error('maxDiagnosticBytes must be a safe integer of at least 2 bytes.')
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
  const describedIssues = maxDiagnosticBytes === undefined ? hydrateLintIssues(issues) : []
  if (maxDiagnosticBytes !== undefined) {
    let remaining = maxDiagnosticBytes - 2 // The enclosing brackets also count toward the budget.
    for (const issue of issues) {
      const described = hydrateLintIssue(issue)
      remaining -= Buffer.byteLength(JSON.stringify(described)) + Number(describedIssues.length > 0)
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
