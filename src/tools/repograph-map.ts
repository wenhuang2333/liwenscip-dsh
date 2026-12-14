/**
 * `repograph_map` — compile a token-budgeted, IDF-denoised repository map.
 *
 * @module liwenscip-dsh/tools/repograph-map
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
  optionalBoolean,
  optionalIntInRange,
  optionalRelativePaths,
  optionalStringArray,
  readNumber,
  readString,
  readStringArray,
  resultMeta,
  sessionResolveWorkspace,
  textBlock,
} from './shared.js'

/** Model-facing tool name. */
export const REPO_MAP_TOOL_NAME = 'repograph_map'

/** Inclusive token-budget bounds mirrored by the MoonBit kernel. */
export const REPO_MAP_MIN_TOKENS = 256
/** Inclusive upper token-budget bound. */
export const REPO_MAP_MAX_TOKENS = 32_768

/**
 * Build the `repograph_map` definition for one tools configuration.
 *
 * @param ctx - tools plugin context (provides `repograph` and `workingDirectory`).
 * @param config - resolved tools configuration.
 * @returns a registry-ready tool definition.
 */
export function createRepoMapTool(ctx: Context, config: ToolsConfig): ToolDefinition {
  return defineTool({
    name: REPO_MAP_TOOL_NAME,
    description:
      'Build a token-budgeted semantic repository map (RepoMap) for the current workspace. ' +
      'It ranks files with IDF-denoised Personalized PageRank seeded by focus files or symbols, ' +
      'then prints compressed signatures instead of full source. Use it before exploring an ' +
      'unfamiliar module or planning a cross-file refactor; focus_files and focus_symbols are ' +
      'the files and names you are already reading or thinking about.',
    timeoutMs: config.toolTimeoutMs,
    isConcurrencySafe: () => true,
    parameters: {
      focus_files: {
        type: 'array',
        items: { type: 'string' },
        description: 'Workspace-relative file paths used as PageRank seed nodes.',
      },
      focus_symbols: {
        type: 'array',
        items: { type: 'string' },
        description: 'Symbol names or query strings used as PageRank seed nodes.',
      },
      max_tokens: {
        type: 'integer',
        description: `Token budget for the rendered map (${REPO_MAP_MIN_TOKENS}-${REPO_MAP_MAX_TOKENS}).`,
      },
      exclude_focus_files: {
        type: 'boolean',
        description: 'Omit focus files from the rendered map (default true).',
      },
      show_line_numbers: {
        type: 'boolean',
        description: 'Prefix signature lines with 1-based line numbers (default true).',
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
          workspace_root: { type: 'string', required: true },
          used_tokens: { type: 'integer', required: true },
          budget_tokens: { type: 'integer', required: true },
          compression_ratio: { type: 'number', required: true },
          selected_files: { type: 'array', items: { type: 'string' }, required: true },
          content: { type: 'string', required: true },
        },
        additionalProperties: false,
      },
      render(_args, value) {
        const record = asRecord(value)
        const selected = readStringArray(record, 'selected_files') ?? []
        const used = readNumber(record, 'used_tokens') ?? 0
        const budget = readNumber(record, 'budget_tokens') ?? 0
        const content = readString(record, 'content') ?? ''
        const header =
          `RepoMap · ${formatInteger(selected.length)} files · ` +
          `${formatInteger(used)}/${formatInteger(budget)} tokens`
        return textBlock(content === '' ? `${header}\n\n(empty repository map)` : `${header}\n\n${content}`)
      },
      presentationMeta(_args, value) {
        const record = asRecord(value)
        return {
          files: (readStringArray(record, 'selected_files') ?? []).length,
          usedTokens: readNumber(record, 'used_tokens') ?? 0,
          budgetTokens: readNumber(record, 'budget_tokens') ?? 0,
        }
      },
    },
    async execute(args, exec) {
      exec.signal.throwIfAborted()
      const record = argumentRecord(args)
      const workspaceRoot = await sessionResolveWorkspace(ctx, exec)

      const maxTokens = optionalIntInRange(
        record,
        'max_tokens',
        REPO_MAP_MIN_TOKENS,
        REPO_MAP_MAX_TOKENS,
        config.defaultMaxTokens,
      )
      const result = await ctx.repograph.buildRepoMap(
        workspaceRoot,
        {
          focusFiles: optionalRelativePaths(record, 'focus_files'),
          focusSymbols: optionalStringArray(record, 'focus_symbols'),
          maxTokens,
          enableIdf: optionalBoolean(record, 'enable_idf', true),
          excludeFocus: optionalBoolean(record, 'exclude_focus_files', true),
          showLineNumbers: optionalBoolean(record, 'show_line_numbers', true),
        },
        exec.signal,
      )

      return {
        workspace_root: workspaceRoot,
        used_tokens: finiteNumber(result.usedTokens, 0),
        budget_tokens: finiteNumber(result.budgetTokens, maxTokens),
        compression_ratio: finiteNumber(result.compressionRatio, 0),
        selected_files: [...result.selectedFiles],
        content: typeof result.content === 'string' ? result.content : '',
      }
    },
    presentCall(args) {
      const record = asRecord(args)
      if (!record) return undefined
      const budget = clampInteger(
        record['max_tokens'],
        REPO_MAP_MIN_TOKENS,
        REPO_MAP_MAX_TOKENS,
        config.defaultMaxTokens,
      )
      const focus = readStringArray(record, 'focus_files') ?? []
      const title = `RepoMap (budget ${formatInteger(budget)} tokens)`
      return focus.length === 0
        ? { card: 'generic', kind: 'search', title }
        : {
            card: 'generic',
            kind: 'search',
            title,
            locations: focus.map((path) => ({ path })),
          }
    },
    presentResult(args, result) {
      const meta = resultMeta(result)
      if (!meta) {
        const record = asRecord(args)
        return record ? { card: 'generic', title: 'RepoMap' } : undefined
      }
      const files = readNumber(meta, 'files') ?? 0
      const used = readNumber(meta, 'usedTokens') ?? 0
      const budget = readNumber(meta, 'budgetTokens') ?? 0
      return {
        card: 'generic',
        title:
          `RepoMap · ${formatInteger(files)} files · ` +
          `${formatInteger(used)}/${formatInteger(budget)} tokens`,
      }
    },
  })
}
