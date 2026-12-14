/**
 * `repograph_subgraph` — extract the weighted PPR dependency subgraph around
 * focus files or symbols.
 *
 * @module liwenscip-dsh/tools/repograph-subgraph
 */

import type { Context } from '@deepseek-ai/cordis'
import { defineTool, type ToolDefinition } from '@deepseek-ai/dsh-tools'
import type { ToolsConfig } from '../config.js'
import {
  argumentRecord,
  asRecord,
  clampInteger,
  finiteNumber,
  formatInteger,
  joinBounded,
  optionalBoolean,
  optionalIntInRange,
  optionalRelativePaths,
  optionalStringArray,
  readBoolean,
  readNumber,
  readRecordArray,
  readString,
  readStringArray,
  resultMeta,
  sessionResolveWorkspace,
  textBlock,
  truncateLine,
} from './shared.js'

/** Model-facing tool name. */
export const SUBGRAPH_TOOL_NAME = 'repograph_subgraph'

/** Inclusive node-count bounds. */
export const SUBGRAPH_MIN_NODES = 1
/** Inclusive upper node-count bound. */
export const SUBGRAPH_MAX_NODES = 100
/** Default node cap. */
export const SUBGRAPH_DEFAULT_NODES = 30

/**
 * Build the `repograph_subgraph` definition.
 *
 * @param ctx - tools plugin context.
 * @param config - resolved tools configuration.
 * @returns a registry-ready tool definition.
 */
export function createSubgraphTool(ctx: Context, config: ToolsConfig): ToolDefinition {
  return defineTool({
    name: SUBGRAPH_TOOL_NAME,
    description:
      'Return the file-level dependency subgraph around focus files or symbols: ranked nodes ' +
      'with PPR scores and weighted cross-file edges. Use it for architecture questions (what ' +
      'forms the core of this subsystem, what is coupled to this file) and as a programmatic ' +
      'seed for further repograph_refs or repograph_call_hierarchy calls.',
    timeoutMs: config.toolTimeoutMs,
    isConcurrencySafe: () => true,
    parameters: {
      focus_files: {
        type: 'array',
        items: { type: 'string' },
        description: 'Workspace-relative files used as PageRank seeds.',
      },
      focus_symbols: {
        type: 'array',
        items: { type: 'string' },
        description: 'Symbol names or queries used as PageRank seeds.',
      },
      max_nodes: {
        type: 'integer',
        description: `Maximum file nodes (${SUBGRAPH_MIN_NODES}-${SUBGRAPH_MAX_NODES}, default ${SUBGRAPH_DEFAULT_NODES}).`,
      },
      enable_idf: {
        type: 'boolean',
        description: 'Enable cross-file IDF edge denoising (default true).',
      },
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          nodes: {
            type: 'array',
            required: true,
            items: {
              type: 'object',
              properties: {
                id: { type: 'integer', required: true },
                path: { type: 'string', required: true },
                score: { type: 'number', required: true },
                is_focus: { type: 'boolean', required: true },
              },
              additionalProperties: false,
            },
          },
          edges: {
            type: 'array',
            required: true,
            items: {
              type: 'object',
              properties: {
                src: { type: 'integer', required: true },
                dst: { type: 'integer', required: true },
                weight: { type: 'number', required: true },
              },
              additionalProperties: false,
            },
          },
          truncated: { type: 'boolean', required: true },
        },
        additionalProperties: false,
      },
      render(_args, value) {
        const record = asRecord(value)
        if (!record) return textBlock('Dependency subgraph unavailable.')
        const nodes = readRecordArray(record, 'nodes')
        const edges = readRecordArray(record, 'edges')
        if (nodes.length === 0) {
          return textBlock('(no dependency subgraph; check focus paths and symbols)')
        }

        const pathById = new Map<number, string>()
        for (const node of nodes) {
          const id = readNumber(node, 'id')
          const path = readString(node, 'path')
          if (id !== undefined && path !== undefined) pathById.set(id, path)
        }

        const lines: string[] = [
          `Dependency subgraph · ${formatInteger(nodes.length)} nodes · ${formatInteger(edges.length)} edges`,
          '',
        ]
        for (const node of nodes) {
          const focus = readBoolean(node, 'is_focus') === true ? '[focus] ' : ''
          const path = readString(node, 'path') ?? '?'
          const score = readNumber(node, 'score') ?? 0
          lines.push(`  ${focus}${path}  score=${score.toFixed(3)}`)
        }
        if (edges.length > 0) {
          lines.push('', 'Edges:')
          for (const edge of edges) {
            const src = readNumber(edge, 'src')
            const dst = readNumber(edge, 'dst')
            const weight = readNumber(edge, 'weight') ?? 0
            const srcPath = src === undefined ? undefined : pathById.get(src)
            const dstPath = dst === undefined ? undefined : pathById.get(dst)
            if (srcPath === undefined || dstPath === undefined) continue
            lines.push(
              `  ${truncateLine(srcPath, 60)} -> ${truncateLine(dstPath, 60)}  w=${weight.toFixed(3)}`,
            )
          }
        }
        if (readBoolean(record, 'truncated') === true) {
          lines.push('', '(node list truncated by max_nodes)')
        }
        return textBlock(joinBounded(lines, 260))
      },
      presentationMeta(_args, value) {
        const record = asRecord(value)
        return {
          nodes: readRecordArray(record, 'nodes').length,
          edges: readRecordArray(record, 'edges').length,
          truncated: readBoolean(record, 'truncated') ?? false,
        }
      },
    },
    async execute(args, exec) {
      exec.signal.throwIfAborted()
      const record = argumentRecord(args)
      const workspaceRoot = await sessionResolveWorkspace(ctx, exec)
      const maxNodes = optionalIntInRange(
        record,
        'max_nodes',
        SUBGRAPH_MIN_NODES,
        SUBGRAPH_MAX_NODES,
        SUBGRAPH_DEFAULT_NODES,
      )

      const result = await ctx.repograph.querySubgraph(
        workspaceRoot,
        {
          focusFiles: optionalRelativePaths(record, 'focus_files'),
          focusSymbols: optionalStringArray(record, 'focus_symbols'),
          maxNodes,
          enableIdf: optionalBoolean(record, 'enable_idf', true),
        },
        exec.signal,
      )

      return {
        nodes: result.nodes.map((node) => ({
          id: finiteNumber(node.id, 0),
          path: node.path,
          score: finiteNumber(node.score, 0),
          is_focus: node.isFocus,
        })),
        edges: result.edges.map((edge) => ({
          src: finiteNumber(edge.src, 0),
          dst: finiteNumber(edge.dst, 0),
          weight: finiteNumber(edge.weight, 0),
        })),
        truncated: result.truncated,
      }
    },
    presentCall(args) {
      const record = asRecord(args)
      if (!record) return undefined
      const maxNodes = clampInteger(
        record['max_nodes'],
        SUBGRAPH_MIN_NODES,
        SUBGRAPH_MAX_NODES,
        SUBGRAPH_DEFAULT_NODES,
      )
      const focus = readStringArray(record, 'focus_files') ?? []
      const title = `Subgraph (up to ${formatInteger(maxNodes)} nodes)`
      return focus.length === 0
        ? { card: 'generic', kind: 'search', title }
        : {
            card: 'generic',
            kind: 'search',
            title,
            locations: focus.map((path) => ({ path })),
          }
    },
    presentResult(_args, result) {
      const meta = resultMeta(result)
      if (!meta) return undefined
      return {
        card: 'generic',
        title:
          `Subgraph · ${formatInteger(readNumber(meta, 'nodes') ?? 0)} nodes · ` +
          `${formatInteger(readNumber(meta, 'edges') ?? 0)} edges`,
      }
    },
  })
}
