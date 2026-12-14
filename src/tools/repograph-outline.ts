/**
 * `repograph_outline` — list the symbols defined by one indexed file.
 *
 * @module liwenscip-dsh/tools/repograph-outline
 */

import type { Context } from '@deepseek-ai/cordis'
import { defineTool, type ToolDefinition } from '@deepseek-ai/dsh-tools'
import type { ToolsConfig } from '../config.js'
import {
  argumentRecord,
  asRecord,
  finiteNumber,
  formatInteger,
  joinBounded,
  readNumber,
  readRecordArray,
  readString,
  requireRelativePath,
  resultMeta,
  sessionResolveWorkspace,
  textBlock,
  truncateLine,
} from './shared.js'

/** Model-facing tool name. */
export const OUTLINE_TOOL_NAME = 'repograph_outline'

/**
 * Build the `repograph_outline` definition.
 *
 * @param ctx - tools plugin context.
 * @param config - resolved tools configuration.
 * @returns a registry-ready tool definition.
 */
export function createOutlineTool(ctx: Context, config: ToolsConfig): ToolDefinition {
  return defineTool({
    name: OUTLINE_TOOL_NAME,
    description:
      'List every symbol defined in one indexed file with its kind, 1-based line range and SCIP ' +
      'symbol id. Use it to choose precise read ranges or to confirm which declarations a file ' +
      'owns before editing; it returns declarations only, never source text.',
    timeoutMs: config.toolTimeoutMs,
    isConcurrencySafe: () => true,
    parameters: {
      relative_path: {
        type: 'string',
        required: true,
        description: 'Workspace-relative path of an indexed file, for example `src/parser.mbt`.',
      },
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          relative_path: { type: 'string', required: true },
          definitions: {
            type: 'array',
            required: true,
            items: {
              type: 'object',
              properties: {
                name: { type: 'string', required: true },
                kind: { type: 'integer', required: true },
                start_line: { type: 'integer', required: true },
                end_line: { type: 'integer', required: true },
                symbol: { type: 'string', required: true },
              },
              additionalProperties: false,
            },
          },
        },
        additionalProperties: false,
      },
      render(_args, value) {
        const record = asRecord(value)
        if (!record) return textBlock('File outline unavailable.')
        const relativePath = readString(record, 'relative_path') ?? '?'
        const definitions = readRecordArray(record, 'definitions')
        if (definitions.length === 0) {
          return textBlock(`Outline · ${relativePath}\n\n(no indexed declarations)`)
        }

        const lines: string[] = [
          `Outline · ${relativePath} · ${formatInteger(definitions.length)} symbols`,
          '',
        ]
        for (const definition of definitions) {
          const start = readNumber(definition, 'start_line') ?? 0
          const end = readNumber(definition, 'end_line') ?? start
          const range = end > start ? `${start}-${end}` : `${start}`
          const kind = symbolKindName(readNumber(definition, 'kind') ?? -1)
          const name = readString(definition, 'name') ?? '?'
          const symbol = readString(definition, 'symbol') ?? ''
          const suffix = symbol === '' ? '' : `  [${truncateLine(symbol, 80)}]`
          lines.push(`  ${range}  ${kind}  ${name}${suffix}`)
        }
        return textBlock(joinBounded(lines, 400))
      },
      presentationMeta(_args, value) {
        return {
          definitions: readRecordArray(asRecord(value), 'definitions').length,
        }
      },
    },
    async execute(args, exec) {
      exec.signal.throwIfAborted()
      const record = argumentRecord(args)
      const relativePath = requireRelativePath(record, 'relative_path')
      const workspaceRoot = await sessionResolveWorkspace(ctx, exec)
      const result = await ctx.repograph.symbolOutline(workspaceRoot, relativePath, exec.signal)

      return {
        relative_path: result.relativePath,
        definitions: result.definitions.map((definition) => ({
          name: definition.name,
          kind: finiteNumber(definition.kind, -1),
          start_line: finiteNumber(definition.startLine, 0),
          end_line: finiteNumber(definition.endLine, 0),
          symbol: definition.symbol,
        })),
      }
    },
    presentCall(args) {
      const record = asRecord(args)
      if (!record) return undefined
      const path = record['relative_path']
      if (typeof path !== 'string' || path.trim() === '') return undefined
      return {
        card: 'generic',
        kind: 'read',
        title: `Outline · ${truncateLine(path.trim(), 60)}`,
        locations: [{ path: path.trim() }],
      }
    },
    presentResult(args, result) {
      const meta = resultMeta(result)
      if (!meta) return undefined
      const record = asRecord(args)
      const path = readString(record, 'relative_path') ?? ''
      const definitions = readNumber(meta, 'definitions') ?? 0
      return {
        card: 'generic',
        title: `Outline · ${truncateLine(path, 40)} · ${formatInteger(definitions)} symbols`,
      }
    },
  })
}

/** Human label for a numeric SCIP symbol kind (unknown kinds render as `sym`). */
export function symbolKindName(kind: number): string {
  switch (kind) {
    case 1:
      return 'module'
    case 2:
      return 'namespace'
    case 3:
      return 'package'
    case 4:
      return 'class'
    case 5:
      return 'method'
    case 6:
      return 'property'
    case 7:
      return 'field'
    case 8:
      return 'constructor'
    case 9:
      return 'enum'
    case 10:
      return 'trait'
    case 11:
      return 'function'
    case 12:
      return 'variable'
    case 13:
      return 'constant'
    case 21:
      return 'enum-member'
    case 22:
      return 'struct'
    case 23:
      return 'event'
    case 24:
      return 'operator'
    case 25:
      return 'type-param'
    default:
      return 'sym'
  }
}
