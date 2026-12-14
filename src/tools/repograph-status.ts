/**
 * `repograph_status` — read index counters or trigger an incremental rebuild.
 *
 * @module liwenscip-dsh/tools/repograph-status
 */

import type { Context } from '@deepseek-ai/cordis'
import { defineTool, type ToolDefinition } from '@deepseek-ai/dsh-tools'
import type { ToolsConfig } from '../config.js'
import type { WorkspaceStatus } from '../types.js'
import {
  argumentRecord,
  asRecord,
  finiteNumber,
  formatInteger,
  joinBounded,
  readNumber,
  readString,
  readStringArray,
  requireRelativePath,
  resultMeta,
  sessionResolveWorkspace,
  textBlock,
  truncateLine,
} from './shared.js'

/** Model-facing tool name. */
export const STATUS_TOOL_NAME = 'repograph_status'

/** Actions accepted by the tool. */
export type StatusAction = 'status' | 'reindex_file' | 'reindex_workspace'

/**
 * Build the `repograph_status` definition.
 *
 * @param ctx - tools plugin context.
 * @param config - resolved tools configuration.
 * @returns a registry-ready tool definition.
 */
export function createStatusTool(ctx: Context, config: ToolsConfig): ToolDefinition {
  return defineTool({
    name: STATUS_TOOL_NAME,
    description:
      'Inspect the repository index: backend, epoch, indexed file and symbol counts, tokenizer ' +
      'and loaded SCIP sources. The default `status` action is a pure read. `reindex_file` rebuilds ' +
      'one file after an external change and `reindex_workspace` forces a full rescan; both mutate ' +
      'the index and are not concurrency-safe.',
    timeoutMs: config.toolTimeoutMs,
    isConcurrencySafe: (args) => (args.action ?? 'status') === 'status',
    parameters: {
      action: {
        type: 'string',
        enum: ['status', 'reindex_file', 'reindex_workspace'],
        description: 'Read status (default) or trigger an incremental rebuild.',
      },
      relative_path: {
        type: 'string',
        description: 'Required when action is `reindex_file`; workspace-relative path.',
      },
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            enum: ['status', 'reindex_file', 'reindex_workspace'],
            required: true,
          },
          workspace_root: { type: 'string', required: true },
          backend: { type: 'string', enum: ['moonbit-js', 'native-cli'], required: true },
          epoch: { type: 'integer', required: true },
          active_files: { type: 'integer', required: true },
          defined_symbols: { type: 'integer', required: true },
          total_source_tokens: { type: 'integer', required: true },
          tokenizer: { type: 'string', required: true },
          scip_sources: { type: 'array', items: { type: 'string' }, required: true },
          reindexed_path: { type: 'string' },
        },
        additionalProperties: false,
      },
      render(_args, value) {
        const record = asRecord(value)
        if (!record) return textBlock('Repository index status unavailable.')
        const action = readString(record, 'action') ?? 'status'
        const lines: string[] = []

        if (action === 'reindex_file') {
          lines.push(`Reindexed ${readString(record, 'reindexed_path') ?? '(unknown file)'}`)
          lines.push('')
        } else if (action === 'reindex_workspace') {
          lines.push('Workspace reindexed.')
          lines.push('')
        }

        lines.push('Repository index')
        lines.push(`  backend:          ${readString(record, 'backend') ?? 'unknown'}`)
        lines.push(`  epoch:            ${formatInteger(readNumber(record, 'epoch'))}`)
        lines.push(`  active files:     ${formatInteger(readNumber(record, 'active_files'))}`)
        lines.push(`  defined symbols:  ${formatInteger(readNumber(record, 'defined_symbols'))}`)
        lines.push(`  source tokens:    ${formatInteger(readNumber(record, 'total_source_tokens'))}`)
        lines.push(`  tokenizer:        ${readString(record, 'tokenizer') || 'unknown'}`)

        const sources = readStringArray(record, 'scip_sources') ?? []
        lines.push(
          sources.length === 0
            ? '  scip sources:     (none; indexed from MoonBit source)'
            : `  scip sources:     ${sources.join(', ')}`,
        )
        return textBlock(joinBounded(lines, 60))
      },
      presentationMeta(_args, value) {
        const record = asRecord(value)
        return {
          action: readString(record, 'action') ?? 'status',
          epoch: readNumber(record, 'epoch') ?? 0,
          activeFiles: readNumber(record, 'active_files') ?? 0,
          definedSymbols: readNumber(record, 'defined_symbols') ?? 0,
        }
      },
    },
    async execute(args, exec) {
      exec.signal.throwIfAborted()
      const record = argumentRecord(args)
      const action: StatusAction =
        record['action'] === 'reindex_file' || record['action'] === 'reindex_workspace'
          ? record['action']
          : 'status'
      const workspaceRoot = await sessionResolveWorkspace(ctx, exec)

      let status: WorkspaceStatus
      let reindexedPath: string | undefined

      if (action === 'reindex_file') {
        const relativePath = requireRelativePath(record, 'relative_path')
        const reindexed = await ctx.repograph.reindexFile(workspaceRoot, relativePath, exec.signal)
        reindexedPath = reindexed.relativePath
        status = await ctx.repograph.getStatus(workspaceRoot, exec.signal)
      } else if (action === 'reindex_workspace') {
        status = await ctx.repograph.reindexWorkspace(workspaceRoot, exec.signal)
      } else {
        status = await ctx.repograph.getStatus(workspaceRoot, exec.signal)
      }

      const canonical = {
        action,
        workspace_root: workspaceRoot,
        backend: status.backend,
        epoch: finiteNumber(status.epoch, 0),
        active_files: finiteNumber(status.activeFiles, 0),
        defined_symbols: finiteNumber(status.definedSymbols, 0),
        total_source_tokens: finiteNumber(status.totalSourceTokens, 0),
        tokenizer: status.tokenizer,
        scip_sources: [...status.scipSources],
      }
      return reindexedPath === undefined
        ? canonical
        : { ...canonical, reindexed_path: reindexedPath }
    },
    presentCall(args) {
      const record = asRecord(args)
      if (!record) return undefined
      const action = record['action']
      if (action === 'reindex_file' || action === 'reindex_workspace') {
        const title =
          action === 'reindex_file'
            ? `Reindex file · ${truncateLine(String(record['relative_path'] ?? '?'), 50)}`
            : 'Reindex workspace'
        const path = record['relative_path']
        return typeof path === 'string' && path !== ''
          ? { card: 'generic', kind: 'other', title, locations: [{ path }] }
          : { card: 'generic', kind: 'other', title }
      }
      return { card: 'generic', kind: 'read', title: 'Repository index status' }
    },
    presentResult(_args, result) {
      const meta = resultMeta(result)
      if (!meta) return undefined
      const action = readString(meta, 'action') ?? 'status'
      if (action === 'reindex_file') {
        return {
          card: 'generic',
          title: `Reindexed · epoch ${formatInteger(readNumber(meta, 'epoch'))}`,
        }
      }
      if (action === 'reindex_workspace') {
        return {
          card: 'generic',
          title:
            `Workspace reindexed · ${formatInteger(readNumber(meta, 'activeFiles'))} files · ` +
            `epoch ${formatInteger(readNumber(meta, 'epoch'))}`,
        }
      }
      return {
        card: 'generic',
        title:
          `Index status · ${formatInteger(readNumber(meta, 'activeFiles'))} files · ` +
          `${formatInteger(readNumber(meta, 'definedSymbols'))} symbols · ` +
          `epoch ${formatInteger(readNumber(meta, 'epoch'))}`,
      }
    },
  })
}
