/**
 * `liwenscip-dsh/commands` — human-facing slash commands for the graph.
 *
 * These handlers run entirely in the UI stream: they never call the model and
 * consume no tokens. Every registration and in-flight handler is owned by one
 * `ctx.effect`, disposed LIFO, so HMR cannot leave a command pointing at a
 * disposed engine.
 *
 * @module liwenscip-dsh/commands
 */

import type { Context } from '@deepseek-ai/cordis'
import {
  CommandDefinitionId,
  type CommandDefinition,
  type CommandInvocation,
  type CommandResult,
} from '@deepseek-ai/dsh-commands'
import type {} from '@deepseek-ai/dsh-working-directory'
import { CommandsConfig as CommandsConfigValue, resolveCommandsConfig } from './config.js'
import type { CommandsConfig } from './config.js'
import { RepoGraphError } from './errors.js'
import { tryNormalizeRelativePath } from './path-guard.js'
import type {} from './types.js'

/** Cordis plugin name surfaced in fiber diagnostics. */
export const name = 'liwenscip-commands'

/** Required services: the command registry, the graph engine and session cwd. */
export const inject = ['commands', 'repograph', 'workingDirectory']

/** Public configuration schema for the bundle row. */
export const Config = CommandsConfigValue

/** Inclusive RepoMap budget bounds shared with the tools row. */
const MIN_BUDGET = 256
/** Inclusive upper RepoMap budget bound. */
const MAX_BUDGET = 32_768

/**
 * Register `/repomap`, `/scip-status` and `/scip-reindex`.
 *
 * @param ctx - a context that provides `commands`, `repograph` and `workingDirectory`.
 * @param config - raw row config; defaults are materialized here.
 */
export function apply(ctx: Context, config?: Partial<CommandsConfig>): void {
  const resolved = resolveCommandsConfig(config)
  const active = new Set<Promise<unknown>>()

  const track = <T>(promise: Promise<T>): Promise<T> => {
    active.add(promise)
    void promise.then(
      () => active.delete(promise),
      () => active.delete(promise),
    )
    return promise
  }

  const workspaceOf = (invocation: CommandInvocation): Promise<string> =>
    ctx.workingDirectory.ensure(invocation.agent, invocation.signal)

  const repomap: CommandDefinition = {
    definitionId: CommandDefinitionId('liwenscip-dsh/repomap'),
    name: 'repomap',
    description: 'Build the current workspace RepoMap without spending model tokens.',
    input: { hint: '[budget] [focus_file...]' },
    handler: (invocation) =>
      track(
        (async (): Promise<CommandResult> => {
          try {
            const tokens = splitArguments(invocation.rawInput)
            const parsed = parseBudget(tokens, resolved.defaultBudget)
            if (typeof parsed === 'string') return { kind: 'error', text: parsed }

            const focusFiles: string[] = []
            for (const token of parsed.focusTokens) {
              const normalized = tryNormalizeRelativePath(token)
              if (normalized === undefined) {
                return {
                  kind: 'error',
                  text: `Focus file must be workspace-relative: ${token}`,
                }
              }
              focusFiles.push(normalized)
            }

            const workspaceRoot = await workspaceOf(invocation)
            const result = await ctx.repograph.buildRepoMap(
              workspaceRoot,
              { maxTokens: parsed.budget, focusFiles },
              invocation.signal,
            )
            const header =
              `RepoMap · ${formatInteger(result.selectedFiles.length)} files · ` +
              `${formatInteger(result.usedTokens)}/${formatInteger(result.budgetTokens)} tokens ` +
              `(compression ${formatRatio(result.compressionRatio)}×)`
            const body = result.content.trim() === '' ? '(empty repository map)' : result.content
            return { kind: 'success', text: `${header}\n\n${body}` }
          } catch (err) {
            return errorResult(err)
          }
        })(),
      ),
  }

  const status: CommandDefinition = {
    definitionId: CommandDefinitionId('liwenscip-dsh/scip-status'),
    name: 'scip-status',
    description: 'Show the repository index backend, epoch, file and symbol counts.',
    handler: (invocation) =>
      track(
        (async (): Promise<CommandResult> => {
          try {
            if (invocation.rawInput.trim() !== '') {
              return { kind: 'error', text: '/scip-status takes no arguments.' }
            }
            const workspaceRoot = await workspaceOf(invocation)
            const current = await ctx.repograph.getStatus(workspaceRoot, invocation.signal)
            const lines = [
              `Workspace: ${current.workspaceRoot}`,
              `Backend: ${current.backend}`,
              `Epoch: ${formatInteger(current.epoch)}`,
              `Active files: ${formatInteger(current.activeFiles)}`,
              `Defined symbols: ${formatInteger(current.definedSymbols)}`,
              `Source tokens: ${formatInteger(current.totalSourceTokens)}`,
              `Tokenizer: ${current.tokenizer || 'unknown'}`,
              current.scipSources.length === 0
                ? 'SCIP sources: (none; indexed from MoonBit source)'
                : `SCIP sources: ${current.scipSources.join(', ')}`,
            ]
            if (current.truncated) lines.push('Note: the scan stopped at maxIndexedFiles.')
            if (current.warnings.length > 0) {
              lines.push('', 'Warnings:', ...current.warnings.map((warning) => `  - ${warning}`))
            }
            return { kind: 'success', text: lines.join('\n') }
          } catch (err) {
            return errorResult(err)
          }
        })(),
      ),
  }

  const reindex: CommandDefinition = {
    definitionId: CommandDefinitionId('liwenscip-dsh/scip-reindex'),
    name: 'scip-reindex',
    description: 'Rebuild the whole workspace index, or one file when a path is given.',
    input: { hint: '[relative_path]' },
    handler: (invocation) =>
      track(
        (async (): Promise<CommandResult> => {
          try {
            const tokens = splitArguments(invocation.rawInput)
            if (tokens.length > 1) {
              return { kind: 'error', text: 'Usage: /scip-reindex [relative_path]' }
            }

            const workspaceRoot = await workspaceOf(invocation)
            const token = tokens[0]
            if (token === undefined) {
              const current = await ctx.repograph.reindexWorkspace(
                workspaceRoot,
                invocation.signal,
              )
              return {
                kind: 'success',
                text:
                  `Workspace reindexed · ${formatInteger(current.activeFiles)} files · ` +
                  `${formatInteger(current.definedSymbols)} symbols · epoch ${formatInteger(current.epoch)}`,
              }
            }

            const relativePath = tryNormalizeRelativePath(token)
            if (relativePath === undefined) {
              return {
                kind: 'error',
                text: `Path must be workspace-relative: ${token}`,
              }
            }
            const result = await ctx.repograph.reindexFile(
              workspaceRoot,
              relativePath,
              invocation.signal,
            )
            return {
              kind: 'success',
              text:
                `Reindexed ${result.relativePath} (${result.status}) · ` +
                `${formatInteger(result.occurrences)} occurrences · epoch ${formatInteger(result.epoch)}`,
            }
          } catch (err) {
            return errorResult(err)
          }
        })(),
      ),
  }

  // LIFO drain: registration disposers run first, then in-flight handlers are
  // awaited, so a reloaded row never races a handler from the previous fiber.
  ctx.effect(function* () {
    yield async () => {
      await Promise.allSettled([...active])
    }
    yield ctx.commands.register(repomap)
    yield ctx.commands.register(status)
    yield ctx.commands.register(reindex)
  })
}

/** Split one raw command input into whitespace-separated tokens. */
function splitArguments(rawInput: string): string[] {
  return rawInput
    .trim()
    .split(/\s+/)
    .filter((token) => token !== '')
}

interface ParsedBudget {
  budget: number
  focusTokens: string[]
}

/**
 * Interpret an optional leading numeric token as the RepoMap budget.
 *
 * @returns the parsed budget/focus tokens, or an error message string.
 */
function parseBudget(tokens: readonly string[], fallback: number): ParsedBudget | string {
  const first = tokens[0]
  if (first === undefined || !/^\d+$/.test(first)) {
    return { budget: fallback, focusTokens: [...tokens] }
  }
  const budget = Number.parseInt(first, 10)
  if (!Number.isInteger(budget) || budget < MIN_BUDGET || budget > MAX_BUDGET) {
    return `Budget must be an integer between ${MIN_BUDGET} and ${MAX_BUDGET}.`
  }
  return { budget, focusTokens: tokens.slice(1) }
}

/** Format a compression ratio without locale-dependent grouping. */
function formatRatio(ratio: number): string {
  if (!Number.isFinite(ratio)) return '0'
  return ratio.toFixed(2)
}

/** Format an integer with no locale-dependent grouping (stable across hosts). */
function formatInteger(value: number | undefined): string {
  if (value === undefined || !Number.isFinite(value)) return '0'
  return String(Math.trunc(value))
}

/** Turn any failure into the readable error text a command surface shows. */
function errorResult(err: unknown): CommandResult {
  if (err instanceof RepoGraphError) {
    return { kind: 'error', text: `[${err.code}] ${err.message}` }
  }
  if (err instanceof Error) return { kind: 'error', text: err.message }
  return { kind: 'error', text: String(err) }
}
