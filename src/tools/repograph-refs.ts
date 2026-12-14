/**
 * `repograph_refs` — definitions, cross-file reference counts and related
 * implementations for one symbol.
 *
 * @module liwenscip-dsh/tools/repograph-refs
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
  optionalBoolean,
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
export const REFS_TOOL_NAME = 'repograph_refs'

/** Inclusive reference-aggregate limit bounds. */
export const REFS_MIN_LIMIT = 1
/** Inclusive upper reference-aggregate limit. */
export const REFS_MAX_LIMIT = 200

/** Default reference aggregate limit. */
export const REFS_DEFAULT_LIMIT = 40

/**
 * Build the `repograph_refs` definition.
 *
 * @param ctx - tools plugin context.
 * @param config - resolved tools configuration.
 * @returns a registry-ready tool definition.
 */
export function createRefsTool(ctx: Context, config: ToolsConfig): ToolDefinition {
  return defineTool({
    name: REFS_TOOL_NAME,
    description:
      'Find an exact symbol and report where it is defined, which files reference it, and how ' +
      'often. Resolves fuzzy name queries against the SCIP index. Prefer this over a broad ' +
      'regular-expression grep when you need definitions, reference counts or related trait/type ' +
      'implementations; use repograph_outline once you know the file.',
    timeoutMs: config.toolTimeoutMs,
    isConcurrencySafe: () => true,
    parameters: {
      symbol_query: {
        type: 'string',
        required: true,
        description: 'Symbol name or fuzzy query, for example `Parser::parse` or `parse_expr`.',
      },
      include_related_impls: {
        type: 'boolean',
        description: 'Include related trait/type implementations (default true).',
      },
      limit: {
        type: 'integer',
        description: `Maximum reference files reported (${REFS_MIN_LIMIT}-${REFS_MAX_LIMIT}, default ${REFS_DEFAULT_LIMIT}).`,
      },
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          found: { type: 'boolean', required: true },
          query: { type: 'string', required: true },
          symbol: { type: 'string', required: true },
          definitions: {
            type: 'array',
            required: true,
            items: {
              type: 'object',
              properties: {
                file: { type: 'string', required: true },
                line: { type: 'integer', required: true },
                end_line: { type: 'integer', required: true },
                name: { type: 'string', required: true },
                kind: { type: 'integer', required: true },
              },
              additionalProperties: false,
            },
          },
          references: {
            type: 'array',
            required: true,
            items: {
              type: 'object',
              properties: {
                file: { type: 'string', required: true },
                count: { type: 'integer', required: true },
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
        if (!record) return textBlock('Symbol references unavailable.')
        const query = readString(record, 'query') ?? ''
        if (readBoolean(record, 'found') !== true) {
          return textBlock(`No indexed symbol matched \`${query}\`.`)
        }

        const lines: string[] = []
        const definitions = readRecordArray(record, 'definitions')
        const references = readRecordArray(record, 'references')
        const symbol = readString(record, 'symbol')

        lines.push(
          `Symbol: ${symbol || query} · ${formatInteger(definitions.length)} definitions · ` +
            `${formatInteger(references.length)} referencing files`,
        )
        if (definitions.length > 0) {
          lines.push('', 'Definitions:')
          for (const definition of definitions) {
            const file = readString(definition, 'file') ?? '?'
            const line = readNumber(definition, 'line') ?? 0
            const end = readNumber(definition, 'end_line') ?? line
            const name = readString(definition, 'name') ?? '?'
            const range = end > line ? `${line}-${end}` : `${line}`
            lines.push(`  ${file}:${range}  ${name}`)
          }
        }
        if (references.length > 0) {
          lines.push('', 'Referenced by:')
          for (const reference of references) {
            const file = readString(reference, 'file') ?? '?'
            const count = readNumber(reference, 'count') ?? 0
            lines.push(`  ${file}  ×${formatInteger(count)}`)
          }
        }
        if (readBoolean(record, 'truncated') === true) {
          lines.push('', '(reference list truncated by limit)')
        }
        return textBlock(joinBounded(lines, 220))
      },
      presentationMeta(_args, value) {
        const record = asRecord(value)
        return {
          found: readBoolean(record, 'found') ?? false,
          definitions: readRecordArray(record, 'definitions').length,
          references: readRecordArray(record, 'references').length,
          truncated: readBoolean(record, 'truncated') ?? false,
        }
      },
    },
    async execute(args, exec) {
      exec.signal.throwIfAborted()
      const record = argumentRecord(args)
      const symbolQuery = requireNonEmptyString(record, 'symbol_query')
      const workspaceRoot = await sessionResolveWorkspace(ctx, exec)
      const limit = optionalIntInRange(
        record,
        'limit',
        REFS_MIN_LIMIT,
        REFS_MAX_LIMIT,
        REFS_DEFAULT_LIMIT,
      )

      const result = await ctx.repograph.findSymbolRefs(
        workspaceRoot,
        {
          symbolQuery,
          includeRelatedImpls: optionalBoolean(record, 'include_related_impls', true),
          limit,
        },
        exec.signal,
      )

      return {
        found: result.found,
        query: result.query,
        symbol: result.symbol,
        definitions: result.definitions.map((definition) => ({
          file: definition.file,
          line: finiteNumber(definition.line, 0),
          end_line: finiteNumber(definition.endLine, 0),
          name: definition.name,
          kind: finiteNumber(definition.kind, -1),
        })),
        references: result.references.map((reference) => ({
          file: reference.file,
          count: finiteNumber(reference.count, 0),
        })),
        truncated: result.truncated,
      }
    },
    presentCall(args) {
      const record = asRecord(args)
      if (!record) return undefined
      const query = record['symbol_query']
      if (typeof query !== 'string' || query.trim() === '') return undefined
      return {
        card: 'generic',
        kind: 'search',
        title: `References · ${truncateLine(query.trim(), 60)}`,
      }
    },
    presentResult(args, result) {
      const meta = resultMeta(result)
      if (!meta) return undefined
      if (readBoolean(meta, 'found') !== true) {
        const record = asRecord(args)
        const query = readString(record, 'symbol_query') ?? ''
        return { card: 'generic', title: `References · not found${query ? `: ${truncateLine(query, 40)}` : ''}` }
      }
      const definitions = readNumber(meta, 'definitions') ?? 0
      const references = readNumber(meta, 'references') ?? 0
      return {
        card: 'generic',
        title: `References · ${formatInteger(definitions)} definitions · ${formatInteger(references)} files`,
      }
    },
  })
}
