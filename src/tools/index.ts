/**
 * `liwenscip-dsh/tools` — register the six model-facing repository-graph tools.
 *
 * Each definition is a first-party `defineTool` declaration (typed parameters,
 * canonical lossless-JSON output, pure Native/presentation projections and a
 * cooperative timeout). Registration is effect-owned so unloading or HMR
 * removes every tool and nothing else.
 *
 * @module liwenscip-dsh/tools
 */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-tools'
import { ToolsConfig as ToolsConfigValue, resolveToolsConfig } from '../config.js'
import type { ToolsConfig } from '../config.js'
import { createCallHierarchyTool, CALL_HIERARCHY_TOOL_NAME } from './repograph-call-hierarchy.js'
import { createRepoMapTool, REPO_MAP_TOOL_NAME } from './repograph-map.js'
import { createOutlineTool, OUTLINE_TOOL_NAME } from './repograph-outline.js'
import { createRefsTool, REFS_TOOL_NAME } from './repograph-refs.js'
import { createStatusTool, STATUS_TOOL_NAME } from './repograph-status.js'
import { createSubgraphTool, SUBGRAPH_TOOL_NAME } from './repograph-subgraph.js'

/** Cordis plugin name surfaced in fiber diagnostics. */
export const name = 'liwenscip-tools'

/** Required services: the tool registry, the graph engine and session cwd. */
export const inject = ['tools', 'repograph', 'workingDirectory']

/** Public configuration schema for the bundle row. */
export const Config = ToolsConfigValue

/** Every model-facing tool name registered by this row, in registration order. */
export const REPOGRAPH_TOOL_NAMES = [
  REPO_MAP_TOOL_NAME,
  REFS_TOOL_NAME,
  CALL_HIERARCHY_TOOL_NAME,
  OUTLINE_TOOL_NAME,
  SUBGRAPH_TOOL_NAME,
  STATUS_TOOL_NAME,
] as const

/** One registered model-facing tool name. */
export type RepoGraphToolName = (typeof REPOGRAPH_TOOL_NAMES)[number]

/**
 * Register all six tools on the calling Cordis fiber.
 *
 * @param ctx - a context that provides `tools`, `repograph` and `workingDirectory`.
 * @param config - raw row config; defaults are materialized here so direct
 *   programmatic activation behaves exactly like profile activation.
 */
export function apply(ctx: Context, config?: Partial<ToolsConfig>): void {
  const resolved = resolveToolsConfig(config)

  ctx.effect(function* () {
    yield ctx.tools.register(createRepoMapTool(ctx, resolved))
    yield ctx.tools.register(createRefsTool(ctx, resolved))
    yield ctx.tools.register(createCallHierarchyTool(ctx, resolved))
    yield ctx.tools.register(createOutlineTool(ctx, resolved))
    yield ctx.tools.register(createSubgraphTool(ctx, resolved))
    yield ctx.tools.register(createStatusTool(ctx, resolved))
  })
}

export { resolveToolsConfig }
export { REPO_MAP_TOOL_NAME, createRepoMapTool } from './repograph-map.js'
export { REFS_TOOL_NAME, createRefsTool } from './repograph-refs.js'
export {
  CALL_HIERARCHY_TOOL_NAME,
  createCallHierarchyTool,
} from './repograph-call-hierarchy.js'
export { OUTLINE_TOOL_NAME, createOutlineTool } from './repograph-outline.js'
export { SUBGRAPH_TOOL_NAME, createSubgraphTool } from './repograph-subgraph.js'
export { STATUS_TOOL_NAME, createStatusTool } from './repograph-status.js'
