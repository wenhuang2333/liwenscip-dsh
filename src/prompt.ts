/**
 * `liwenscip-dsh/prompt` — one KV-cache-stable guidance section.
 *
 * The section text is a module constant with `interpolate: false`: no epoch,
 * file count, timestamp, path or backend name is ever embedded, so the request
 * prefix stays byte-identical across turns and the provider can reuse its
 * prompt cache. Volatile state, when explicitly enabled, goes to a separate
 * runtime context snapshot instead.
 *
 * @module liwenscip-dsh/prompt
 */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-system-prompt'
import { PromptConfig as PromptConfigValue, resolvePromptConfig } from './config.js'
import type { PromptConfig } from './config.js'
import type {} from './types.js'

/** Cordis plugin name surfaced in fiber diagnostics. */
export const name = 'liwenscip-prompt'

/** Required service: the system-prompt registry. */
export const inject = ['systemPrompt']

/** Public configuration schema for the bundle row. */
export const Config = PromptConfigValue

/** Unique system-prompt section name (stable across releases). */
export const GUIDANCE_SECTION_NAME = 'liwenscip:repograph-guidance'

/** Runtime-context name used only when `injectRuntimeSummary` is enabled. */
export const RUNTIME_CONTEXT_NAME = 'liwenscip:repograph-runtime'

/** Context ordering: after the first-party runtime contexts (max 210). */
const RUNTIME_CONTEXT_ORDER = 5000

/**
 * Static model guidance. Treat this string as a wire constant: changing it
 * changes the prompt prefix for every session and is a deliberate release
 * decision, never a runtime interpolation.
 */
export const STATIC_REPOGRAPH_GUIDANCE = [
  '## Repository graph (liwenSCIP)',
  '',
  'This workspace exposes a SCIP-backed repository semantic graph.',
  '',
  '1. Before exploring an unfamiliar package or planning a cross-file refactor, call `repograph_map` for a token-budgeted structural overview instead of reading many files.',
  '2. To locate a definition, its references or an implementation, call `repograph_refs`; to understand call paths, call `repograph_call_hierarchy`; to list one file\'s declarations, call `repograph_outline`.',
  '3. Read files only after the graph has pointed at concrete files and lines. Edits refresh the graph incrementally; call `repograph_status` when you suspect it is stale.',
].join('\n')

/**
 * Register the static guidance section (and optionally a runtime summary).
 *
 * @param ctx - a context that provides `systemPrompt`.
 * @param config - raw row config; defaults are materialized here.
 */
export function apply(ctx: Context, config?: Partial<PromptConfig>): void {
  const resolved = resolvePromptConfig(config)

  ctx.effect(() =>
    ctx.systemPrompt.section({
      name: GUIDANCE_SECTION_NAME,
      order: resolved.order,
      interpolate: false,
      text: STATIC_REPOGRAPH_GUIDANCE,
    }),
  )

  if (resolved.injectRuntimeSummary) {
    ctx.effect(() =>
      ctx.systemPrompt.context({
        name: RUNTIME_CONTEXT_NAME,
        order: RUNTIME_CONTEXT_ORDER,
        interpolate: false,
        text: () => runtimeSummary(ctx),
      }),
    )
  }
}

/**
 * Build the optional runtime summary without throwing.
 *
 * Only stable, non-counting facts are surfaced; a missing or disposed engine
 * contributes nothing rather than failing prompt assembly.
 */
function runtimeSummary(ctx: Context): string {
  try {
    const repograph = ctx.get('repograph')
    if (!repograph) return ''
    return `liwenSCIP repository graph is available (backend: ${repograph.backendName}).`
  } catch {
    return ''
  }
}
