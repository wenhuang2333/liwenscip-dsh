/**
 * `repograph_call_hierarchy` — traverse incoming callers or outgoing callees.
 *
 * @module liwenscip-dsh/tools/repograph-call-hierarchy
 */

import type { Context } from '@deepseek-ai/cordis'
import { defineTool, type ToolDefinition } from '@deepseek-ai/dsh-tools'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import type { ToolsConfig } from '../config.js'
import type { CallTreeNode } from '../types.js'
import {
  argumentRecord,
  asRecord,
  finiteNumber,
  formatInteger,
  optionalIntInRange,
  readBoolean,
  readNumber,
  readRecordArray,
  readString,
  requireNonEmptyString,
  resultMeta,
  sessionResolveWorkspace,
  textBlock,
  truncateLine,
} from './shared.js'

/** Model-facing tool name. */
export const CALL_HIERARCHY_TOOL_NAME = 'repograph_call_hierarchy'

/** Inclusive traversal-depth bounds. */
export const CALL_MIN_DEPTH = 1
/** Inclusive upper traversal-depth bound. */
export const CALL_MAX_DEPTH = 6
/** Default traversal depth. */
export const CALL_DEFAULT_DEPTH = 3

/** Inclusive node-count bounds. */
export const CALL_MIN_NODES = 1
/** Inclusive upper node-count bound. */
export const CALL_MAX_NODES = 200
/** Default node cap. */
export const CALL_DEFAULT_NODES = 60

const MAX_RENDER_LINES = 200

/**
 * Build the `repograph_call_hierarchy` definition.
 *
 * @param ctx - tools plugin context.
 * @param config - resolved tools configuration.
 * @returns a registry-ready tool definition.
 */
export function createCallHierarchyTool(
  ctx: Context,
  config: ToolsConfig,
): ToolDefinition {
  return defineTool({
    name: CALL_HIERARCHY_TOOL_NAME,
    description:
      'Walk the call graph around one symbol: `outgoing` lists what it calls, `incoming` lists ' +
      'what calls it. Use it to find affected call sites before changing a function signature or ' +
      'to understand a control-flow path without reading every file. Pair it with repograph_refs ' +
      'for plain references.',
    timeoutMs: config.toolTimeoutMs,
    isConcurrencySafe: () => true,
    parameters: {
      symbol_query: {
        type: 'string',
        required: true,
        description: 'Symbol name or fuzzy query to root the traversal at.',
      },
      direction: {
        type: 'string',
        enum: ['outgoing', 'incoming'],
        description: 'Traverse callees (outgoing, default) or callers (incoming).',
      },
      depth: {
        type: 'integer',
        description: `Traversal depth (${CALL_MIN_DEPTH}-${CALL_MAX_DEPTH}, default ${CALL_DEFAULT_DEPTH}).`,
      },
      max_nodes: {
        type: 'integer',
        description: `Maximum nodes returned (${CALL_MIN_NODES}-${CALL_MAX_NODES}, default ${CALL_DEFAULT_NODES}).`,
      },
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          found: { type: 'boolean', required: true },
          query: { type: 'string', required: true },
          direction: { type: 'string', enum: ['outgoing', 'incoming'], required: true },
          depth: { type: 'integer', required: true },
          root: {
            required: true,
            oneOf: [
              { type: 'null' },
              {
                type: 'object',
                properties: {
                  symbol: { type: 'string', required: true },
                  call_count: { type: 'integer', required: true },
                  children: { type: 'array', required: true },
                },
                additionalProperties: false,
              },
            ],
          },
        },
        additionalProperties: false,
      },
      render(_args, value) {
        const record = asRecord(value)
        if (!record) return textBlock('Call hierarchy unavailable.')
        const query = readString(record, 'query') ?? ''
        const direction = readString(record, 'direction') === 'incoming' ? 'incoming' : 'outgoing'
        if (readBoolean(record, 'found') !== true) {
          return textBlock(`No indexed symbol matched \`${query}\` (${direction}).`)
        }

        const root = asRecord(record['root'])
        if (!root) return textBlock(`Symbol \`${query}\` has no ${direction} calls.`)

        const lines: string[] = [
          `Call hierarchy (${direction}) · depth ${formatInteger(readNumber(record, 'depth') ?? 0)}`,
        ]
        appendTree(root, 0, lines)
        return textBlock(lines.join('\n'))
      },
      presentationMeta(_args, value) {
        const record = asRecord(value)
        const root = asRecord(record?.['root'])
        return {
          found: readBoolean(record, 'found') ?? false,
          nodes: root ? countNodes(root) : 0,
          direction: readString(record, 'direction') ?? 'outgoing',
          depth: readNumber(record, 'depth') ?? 0,
        }
      },
    },
    async execute(args, exec) {
      exec.signal.throwIfAborted()
      const record = argumentRecord(args)
      const symbolQuery = requireNonEmptyString(record, 'symbol_query')
      const direction = record['direction'] === 'incoming' ? 'incoming' : 'outgoing'
      const workspaceRoot = await sessionResolveWorkspace(ctx, exec)

      const depth = optionalIntInRange(
        record,
        'depth',
        CALL_MIN_DEPTH,
        CALL_MAX_DEPTH,
        CALL_DEFAULT_DEPTH,
      )
      const maxNodes = optionalIntInRange(
        record,
        'max_nodes',
        CALL_MIN_NODES,
        CALL_MAX_NODES,
        CALL_DEFAULT_NODES,
      )

      const result = await ctx.repograph.callHierarchy(
        workspaceRoot,
        { symbolQuery, direction, depth, maxNodes },
        exec.signal,
      )

      return {
        found: result.found,
        query: result.query,
        direction: result.direction,
        depth: finiteNumber(result.depth, depth),
        root: result.root ? toCanonicalTree(result.root) : null,
      }
    },
    presentCall(args) {
      const record = asRecord(args)
      if (!record) return undefined
      const query = record['symbol_query']
      if (typeof query !== 'string' || query.trim() === '') return undefined
      const direction = record['direction'] === 'incoming' ? 'incoming' : 'outgoing'
      return {
        card: 'generic',
        kind: 'search',
        title: `Call hierarchy (${direction}) · ${truncateLine(query.trim(), 50)}`,
      }
    },
    presentResult(args, result) {
      const meta = resultMeta(result)
      if (!meta) return undefined
      const direction = readString(meta, 'direction') ?? 'outgoing'
      if (readBoolean(meta, 'found') !== true) {
        const record = asRecord(args)
        const query = readString(record, 'symbol_query') ?? ''
        return {
          card: 'generic',
          title: `Call hierarchy · not found${query ? `: ${truncateLine(query, 40)}` : ''}`,
        }
      }
      return {
        card: 'generic',
        title: `Call hierarchy (${direction}) · ${formatInteger(readNumber(meta, 'nodes') ?? 0)} nodes`,
      }
    },
  })
}

/** Convert one backend call-tree node into the canonical snake_case shape. */
function toCanonicalTree(node: CallTreeNode): {
  symbol: string
  call_count: number
  children: JsonValue[]
} {
  return {
    symbol: node.symbol,
    call_count: finiteNumber(node.callCount, 0),
    children: node.children.map(toCanonicalTree),
  }
}

/** Append one tree node and its descendants with two-space indentation. */
function appendTree(
  node: Record<string, unknown>,
  depth: number,
  lines: string[],
): void {
  if (lines.length >= MAX_RENDER_LINES) return
  const symbol = readString(node, 'symbol') ?? '?'
  const calls = readNumber(node, 'call_count') ?? 0
  const label = calls > 0 ? `${symbol} (${formatInteger(calls)} calls)` : symbol
  lines.push(`${'  '.repeat(depth)}${truncateLine(label, 160)}`)
  for (const child of readRecordArray(node, 'children')) {
    if (lines.length >= MAX_RENDER_LINES) {
      lines.push(`${'  '.repeat(depth)}…`)
      return
    }
    appendTree(child, depth + 1, lines)
  }
}

/** Count every node in a canonical call tree. */
function countNodes(node: Record<string, unknown>): number {
  let total = 1
  for (const child of readRecordArray(node, 'children')) {
    total += countNodes(child)
  }
  return total
}
