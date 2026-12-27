import type { ScenarioSpec, ScenarioSplit } from '../types.ts'

import { CORE_SCENARIOS } from './core.ts'
import { HOLDOUT_SCENARIOS } from './holdouts.ts'

export type ScenarioSplitFilter = 'core' | 'holdout' | 'all'

/**
 * Extensible scenario registry designed to grow cleanly toward 30+ onboarding scenarios
 * while keeping core, unseen holdout, and regression scenarios strictly partitioned.
 */
export class ScenarioRegistry {
  readonly #scenarios = new Map<string, ScenarioSpec>()

  constructor(initial: readonly ScenarioSpec[] = []) {
    for (const scenario of initial) {
      this.register(scenario)
    }
  }

  register(scenario: ScenarioSpec): void {
    if (this.#scenarios.has(scenario.id)) {
      throw new Error(`Duplicate scenario id: ${scenario.id}`)
    }
    this.#scenarios.set(scenario.id, scenario)
  }

  /** Converts a reproducible onboarding failure into a tracked regression scenario. */
  registerRegression(
    scenario: Omit<ScenarioSpec, 'split'> & { regressionOf: string },
  ): ScenarioSpec {
    const regressionSpec: ScenarioSpec = {
      ...scenario,
      split: 'regression',
      tags: [...new Set(['regression', ...scenario.tags])],
    }
    this.register(regressionSpec)
    return regressionSpec
  }

  get(id: string): ScenarioSpec | undefined {
    return this.#scenarios.get(id)
  }

  list(
    filter: { split?: ScenarioSplitFilter; ids?: readonly string[]; tag?: string } = {},
  ): ScenarioSpec[] {
    const { split = 'core', ids, tag } = filter
    const idSet = ids && ids.length > 0 ? new Set(ids) : undefined

    if (idSet) {
      const unknownIds: string[] = []
      const disallowedHoldouts: string[] = []
      const disallowedNonHoldouts: string[] = []
      for (const id of idSet) {
        const scenario = this.#scenarios.get(id)
        if (!scenario) {
          unknownIds.push(id)
          continue
        }
        if (split === 'core' && scenario.split === 'holdout') {
          disallowedHoldouts.push(id)
        } else if (split === 'holdout' && scenario.split !== 'holdout') {
          disallowedNonHoldouts.push(id)
        }
      }
      if (unknownIds.length > 0) {
        throw new Error(`Unknown scenario id(s): ${unknownIds.join(', ')}`)
      }
      if (disallowedHoldouts.length > 0) {
        throw new Error(
          `Holdout scenario(s) cannot be selected with --split core: ${disallowedHoldouts.join(', ')}`,
        )
      }
      if (disallowedNonHoldouts.length > 0) {
        throw new Error(
          `Non-holdout scenario(s) cannot be selected with --split holdout: ${disallowedNonHoldouts.join(', ')}`,
        )
      }
    }

    const selected: ScenarioSpec[] = []
    for (const scenario of this.#scenarios.values()) {
      if (idSet && !idSet.has(scenario.id)) continue
      if (split === 'core' && scenario.split === 'holdout') continue
      if (split === 'holdout' && scenario.split !== 'holdout') continue
      if (tag && !scenario.tags.includes(tag)) continue
      selected.push(scenario)
    }
    return selected
  }

  countsBySplit(): Record<ScenarioSplit, number> {
    const counts: Record<ScenarioSplit, number> = { core: 0, holdout: 0, regression: 0 }
    for (const scenario of this.#scenarios.values()) {
      counts[scenario.split] += 1
    }
    return counts
  }
}

/** Creates the default registry pre-populated with the 5 core + 2 unseen holdout scenarios. */
export function createDefaultScenarioRegistry(): ScenarioRegistry {
  return new ScenarioRegistry([...CORE_SCENARIOS, ...HOLDOUT_SCENARIOS])
}
