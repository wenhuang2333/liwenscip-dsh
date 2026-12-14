/**
 * `liwenscip-dsh/hooks` — keep the semantic graph fresh after model edits.
 *
 * The hook observes `tools/result`, extracts the file paths a successful
 * `write` / `edit` / `apply_patch` call touched, and schedules a debounced
 * per-file incremental rebuild. It deliberately does nothing else: no model
 * context is injected, no turn is opened, and no workspace is cold-indexed
 * just because a file inside it was edited.
 *
 * @module liwenscip-dsh/hooks
 */

import type { Context } from '@deepseek-ai/cordis'
import type { ToolExecution, ToolExecutionResult } from '@deepseek-ai/dsh-tools'
import type {} from '@deepseek-ai/dsh-working-directory'
import { HooksConfig as HooksConfigValue, resolveHooksConfig } from './config.js'
import type { HooksConfig } from './config.js'
import { isPathWithinWorkspace } from './path-guard.js'
import type {} from './types.js'

/** Cordis plugin name surfaced in fiber diagnostics. */
export const name = 'liwenscip-hooks'

/** Required services: the graph engine and the session working directory. */
export const inject = ['repograph', 'workingDirectory']

/** Public configuration schema for the bundle row. */
export const Config = HooksConfigValue

/** Argument keys that directly name one edited file. */
const DIRECT_PATH_KEYS = ['file_path', 'path', 'relative_path'] as const

/** Extra argument keys searched for `*** ... File:` patch headers. */
const PATCH_TEXT_KEYS = ['patch', 'input', 'text', 'content', 'patch_text'] as const

/** `apply_patch` header naming a created, updated or deleted file. */
const PATCH_FILE_HEADER = /^\*\*\*\s+(?:Update|Add|Delete)\s+File:\s*(.+?)\s*$/gm

/** File suffixes the MoonBit indexer can rebuild. */
const INDEXABLE_SUFFIXES = ['.mbt', '.mbti'] as const

/**
 * Extract every file path a tool call may have edited.
 *
 * Pure and total: malformed arguments simply yield an empty list. Direct
 * `file_path` / `path` / `relative_path` arguments are read for every tool;
 * `*** Update File:` style headers are only scanned for `apply_patch`-shaped
 * tools (or an explicit `patch` argument) so ordinary file content can never
 * be mistaken for a patch.
 *
 * @param toolName - model-facing tool name from the execution.
 * @param args - losslessly snapshotted call arguments.
 * @returns unique, trimmed paths in first-seen order.
 */
export function extractEditedPaths(toolName: string, args: unknown): string[] {
  const record = asRecord(args)
  if (!record) return []

  const paths: string[] = []
  const seen = new Set<string>()
  const add = (value: unknown): void => {
    if (typeof value !== 'string') return
    const trimmed = value.trim()
    if (trimmed === '' || seen.has(trimmed)) return
    seen.add(trimmed)
    paths.push(trimmed)
  }

  for (const key of DIRECT_PATH_KEYS) add(record[key])

  const patchTexts: string[] = []
  const explicitPatch = record['patch']
  if (typeof explicitPatch === 'string') patchTexts.push(explicitPatch)

  const patchShaped = toolName === 'apply_patch' || toolName.endsWith('_patch')
  if (patchShaped) {
    for (const key of PATCH_TEXT_KEYS) {
      const value = record[key]
      if (typeof value === 'string') patchTexts.push(value)
    }
  }

  for (const text of patchTexts) {
    for (const match of text.matchAll(PATCH_FILE_HEADER)) {
      add(match[1])
    }
  }

  return paths
}

/**
 * Register the incremental-sync hook on the calling Cordis fiber.
 *
 * @param ctx - a context that provides `repograph` and `workingDirectory`.
 * @param config - raw row config; defaults are materialized here.
 */
export function apply(ctx: Context, config?: Partial<HooksConfig>): void {
  const resolved = resolveHooksConfig(config)
  const logger = ctx.logger('liwenscip:hooks')
  const watched = new Set(resolved.watchedTools)
  const timers = new Map<string, ReturnType<typeof setTimeout>>()
  // Scheduling resolves paths asynchronously; this flag keeps a late resolution
  // from arming a timer after the fiber has already unloaded.
  let disposed = false

  // HMR-safe teardown: every pending debounce is cancelled before the fiber
  // finishes unloading, so no timer can touch a disposed service.
  ctx.effect(() => () => {
    disposed = true
    for (const timer of timers.values()) clearTimeout(timer)
    timers.clear()
  })

  if (!resolved.enabled) return

  const reindex = async (workspaceRoot: string, relativePath: string): Promise<void> => {
    try {
      if (disposed || !ctx.repograph.hasWorkspace(workspaceRoot)) return
      await ctx.repograph.reindexFile(workspaceRoot, relativePath)
    } catch (err) {
      logger.warn('incremental reindex failed for %s: %s', relativePath, describe(err))
    }
  }

  const schedule = (workspaceRoot: string, paths: readonly string[]): void => {
    for (const candidate of paths) {
      if (!INDEXABLE_SUFFIXES.some((suffix) => candidate.endsWith(suffix))) continue

      void isPathWithinWorkspace(workspaceRoot, candidate).then(
        (relativePath) => {
          if (disposed) return
          if (relativePath === undefined || relativePath === '') return
          const key = `${workspaceRoot}\u0000${relativePath}`
          const pending = timers.get(key)
          if (pending !== undefined) clearTimeout(pending)

          const timer = setTimeout(() => {
            timers.delete(key)
            if (disposed) return
            void reindex(workspaceRoot, relativePath)
          }, resolved.debounceMs)
          timer.unref?.()
          timers.set(key, timer)
        },
        (err: unknown) => {
          logger.warn('unable to resolve edited path %s: %s', candidate, describe(err))
        },
      )
    }
  }

  const onResult = (
    exec: Readonly<ToolExecution>,
    result: Readonly<ToolExecutionResult>,
  ): undefined => {
    if (disposed || result.isError) return undefined
    if (!watched.has(exec.name)) return undefined

    const agent = exec.agent
    if (!agent) return undefined

    let workspaceRoot: string
    try {
      workspaceRoot = ctx.workingDirectory.get(agent.session)
    } catch {
      return undefined
    }
    // Never cold-index a workspace that the engine has not loaded: this hook
    // only keeps an existing graph in sync with model edits.
    if (!ctx.repograph.hasWorkspace(workspaceRoot)) return undefined

    const paths = extractEditedPaths(exec.name, exec.arguments)
    if (paths.length > 0) schedule(workspaceRoot, paths)
    return undefined
  }

  ctx.on('tools/result', onResult)
}

/** Render an arbitrary failure for a one-line warning. */
function describe(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

/** Narrow any value to a plain record (pure, total). */
function asRecord(value: unknown): Record<string, unknown> | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
  return value as Record<string, unknown>
}
