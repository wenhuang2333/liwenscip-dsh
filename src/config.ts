/**
 * Schemastery configuration for every Cordis row in `cordis.patch.yml`.
 *
 * Stage 2 owns the engine (`ServiceConfig`); the remaining schemas are declared
 * here so Stage 3 can import them verbatim instead of re-deriving defaults.
 * No deployment-tunable threshold is hard-coded in implementation code.
 *
 * @module liwenscip-dsh/config
 */

import z from '@deepseek-ai/schemastery'
import type { BackendMode } from './types.js'

/** Runtime configuration of `liwenscip-dsh/service`. */
export interface ServiceConfig {
  /** Backend selector; `auto` prefers the in-process kernel. */
  backend: BackendMode
  /** Absolute path (or PATH-resolved name) of the optional native CLI. */
  nativeCliPath?: string
  /** In `auto` mode, switch to the native CLI above this source-file count. */
  nativeThresholdFiles: number
  /** Index MoonBit sources when no `.scip` file exists. */
  autoIndexMoonBit: boolean
  /** Workspace-relative `.scip` files probed, in priority order. */
  scipIndexPaths: string[]
  /** Default RepoMap token budget. */
  defaultMaxTokens: number
  /** Maximum concurrently cached workspaces. */
  maxWorkspaces: number
  /** Maximum `.mbt` / `.mbti` files indexed per workspace. */
  maxIndexedFiles: number
  /** Maximum bytes read from one source file. */
  maxFileBytes: number
  /** Hard upper bound for one backend query, in milliseconds. */
  queryTimeoutMs: number
}

/** Runtime configuration of `liwenscip-dsh/tools`. */
export interface ToolsConfig {
  defaultMaxTokens: number
  toolTimeoutMs: number
}

/** Runtime configuration of `liwenscip-dsh/hooks`. */
export interface HooksConfig {
  enabled: boolean
  debounceMs: number
  watchedTools: string[]
}

/** Runtime configuration of `liwenscip-dsh/commands`. */
export interface CommandsConfig {
  defaultBudget: number
}

/** Runtime configuration of `liwenscip-dsh/prompt`. */
export interface PromptConfig {
  order: number
  injectRuntimeSummary: boolean
}

/** Default `.scip` discovery list shared by the schema and documentation. */
export const DEFAULT_SCIP_INDEX_PATHS: readonly string[] = [
  'index.scip',
  '.liwenscip/index.scip',
]

/** Schemastery schema for {@link ServiceConfig}. */
export const ServiceConfigSchema: z<ServiceConfig> = z.object({
  backend: z
    .union(['auto', 'moonbit-js', 'native-cli'])
    .default('auto')
    .description('Repository-graph backend selection.'),
  nativeCliPath: z
    .string()
    .description('Path to an optional native liwenscip CLI executable.'),
  nativeThresholdFiles: z
    .natural()
    .min(1)
    .default(1500)
    .description('In auto mode, prefer the native CLI above this source-file count.'),
  autoIndexMoonBit: z
    .boolean()
    .default(true)
    .description('Index MoonBit sources in memory when no SCIP index is present.'),
  scipIndexPaths: z
    .array(z.string())
    .default([...DEFAULT_SCIP_INDEX_PATHS])
    .description('Workspace-relative SCIP files probed during scanning.'),
  defaultMaxTokens: z
    .natural()
    .min(1)
    .default(4096)
    .description('Default RepoMap token budget.'),
  maxWorkspaces: z
    .natural()
    .min(1)
    .default(8)
    .description('Maximum number of workspaces kept in the LRU pool.'),
  maxIndexedFiles: z
    .natural()
    .min(1)
    .default(2000)
    .description('Maximum MoonBit source files indexed per workspace.'),
  maxFileBytes: z
    .natural()
    .min(1)
    .default(524_288)
    .description('Maximum bytes read from a single source file.'),
  queryTimeoutMs: z
    .natural()
    .min(1)
    .default(15_000)
    .description('Upper bound for one backend query, in milliseconds.'),
})

/** Schemastery schema for {@link ToolsConfig}. */
export const ToolsConfigSchema: z<ToolsConfig> = z.object({
  defaultMaxTokens: z.natural().min(1).default(4096),
  toolTimeoutMs: z.natural().min(1).default(15_000),
})

/** Schemastery schema for {@link HooksConfig}. */
export const HooksConfigSchema: z<HooksConfig> = z.object({
  enabled: z.boolean().default(true),
  debounceMs: z.natural().min(0).default(120),
  watchedTools: z
    .array(z.string())
    .default(['write', 'edit', 'apply_patch']),
})

/** Schemastery schema for {@link CommandsConfig}. */
export const CommandsConfigSchema: z<CommandsConfig> = z.object({
  defaultBudget: z.natural().min(1).default(4096),
})

/** Schemastery schema for {@link PromptConfig}. */
export const PromptConfigSchema: z<PromptConfig> = z.object({
  order: z.natural().default(620),
  injectRuntimeSummary: z.boolean().default(false),
})

/**
 * Value-namespace aliases so each Cordis row can write the canonical
 * `static Config = ServiceConfig` / `export const Config = ToolsConfig`
 * pattern while TypeScript code keeps the matching structural interface.
 */
export const ServiceConfig: z<ServiceConfig> = ServiceConfigSchema
export const ToolsConfig: z<ToolsConfig> = ToolsConfigSchema
export const HooksConfig: z<HooksConfig> = HooksConfigSchema
export const CommandsConfig: z<CommandsConfig> = CommandsConfigSchema
export const PromptConfig: z<PromptConfig> = PromptConfigSchema

/**
 * Materialize defaults and validate a raw tools-row configuration.
 *
 * @param raw - partial row config (already-shaped objects are accepted).
 * @returns the resolved {@link ToolsConfig}.
 */
export function resolveToolsConfig(raw?: Partial<ToolsConfig>): ToolsConfig {
  return ToolsConfigSchema((raw ?? {}) as ToolsConfig)
}

/**
 * Materialize defaults and validate a raw hooks-row configuration.
 *
 * @param raw - partial row config.
 * @returns the resolved {@link HooksConfig}.
 */
export function resolveHooksConfig(raw?: Partial<HooksConfig>): HooksConfig {
  return HooksConfigSchema((raw ?? {}) as HooksConfig)
}

/**
 * Materialize defaults and validate a raw commands-row configuration.
 *
 * @param raw - partial row config.
 * @returns the resolved {@link CommandsConfig}.
 */
export function resolveCommandsConfig(raw?: Partial<CommandsConfig>): CommandsConfig {
  return CommandsConfigSchema((raw ?? {}) as CommandsConfig)
}

/**
 * Materialize defaults and validate a raw prompt-row configuration.
 *
 * @param raw - partial row config.
 * @returns the resolved {@link PromptConfig}.
 */
export function resolvePromptConfig(raw?: Partial<PromptConfig>): PromptConfig {
  return PromptConfigSchema((raw ?? {}) as PromptConfig)
}

/** Positive-integer fields whose invariants are re-checked after schema parsing. */
const POSITIVE_INTEGER_FIELDS = [
  'nativeThresholdFiles',
  'defaultMaxTokens',
  'maxWorkspaces',
  'maxIndexedFiles',
  'maxFileBytes',
  'queryTimeoutMs',
] as const satisfies readonly (keyof ServiceConfig)[]

/**
 * Reject nonsensical thresholds loudly instead of silently degrading later.
 *
 * Schemastery already validates types and minimums; this guard additionally
 * rejects floats, zero, `NaN` and empty SCIP path entries that could arrive
 * through programmatic (non-YAML) configuration.
 *
 * @param config - the fully materialized service configuration.
 * @throws TypeError with the offending field name.
 */
export function assertValidServiceConfig(config: ServiceConfig): void {
  for (const field of POSITIVE_INTEGER_FIELDS) {
    const value = config[field]
    if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0) {
      throw new TypeError(
        `liwenscip: ServiceConfig.${field} must be a positive integer (received ${String(value)})`,
      )
    }
  }

  if (!Array.isArray(config.scipIndexPaths)) {
    throw new TypeError('liwenscip: ServiceConfig.scipIndexPaths must be an array')
  }
  for (const entry of config.scipIndexPaths) {
    if (typeof entry !== 'string' || entry.trim() === '') {
      throw new TypeError(
        'liwenscip: ServiceConfig.scipIndexPaths entries must be non-empty strings',
      )
    }
  }

  if (
    config.nativeCliPath !== undefined &&
    (typeof config.nativeCliPath !== 'string' || config.nativeCliPath.trim() === '')
  ) {
    throw new TypeError(
      'liwenscip: ServiceConfig.nativeCliPath must be a non-empty string when provided',
    )
  }
}

/**
 * Materialize defaults and validate a raw service configuration.
 *
 * @param raw - partial configuration (already-shaped objects are accepted).
 * @returns a frozen, fully-populated {@link ServiceConfig}.
 * @throws TypeError / Schemastery `ValidationError` on invalid input.
 */
export function resolveServiceConfig(raw?: Partial<ServiceConfig>): ServiceConfig {
  const resolved = ServiceConfigSchema((raw ?? {}) as ServiceConfig)
  assertValidServiceConfig(resolved)
  return Object.freeze(resolved)
}
