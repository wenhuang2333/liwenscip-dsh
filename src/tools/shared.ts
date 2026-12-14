/**
 * Shared plumbing for the six model-facing `repograph_*` tools.
 *
 * Three responsibilities live here, each with a deliberately narrow contract:
 *
 * 1. {@link sessionResolveWorkspace} — the one place a tool turns the calling
 *    Agent's session into a canonical workspace root.
 * 2. Argument validators — typed parameters are already schema-checked by
 *    `defineTool`, but the enforced JSON Schema subset has no `minimum` /
 *    `maximum` / `minLength`, so numeric bounds and non-empty strings are
 *    enforced here by throwing {@link ToolArgsError} (a correctable failure).
 * 3. Presenter helpers — pure, side-effect-free readers used by `render` and
 *    the replay-safe `presentCall` / `presentResult` callbacks. They never
 *    touch I/O, the clock or randomness, and degrade malformed logged
 *    arguments to `undefined` instead of throwing.
 *
 * @module liwenscip-dsh/tools/shared
 */

import type { Context } from '@deepseek-ai/cordis'
import {
  ToolArgsError,
  type ToolResult,
  type ToolRunContext,
} from '@deepseek-ai/dsh-tools'
import type { ContentBlock } from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/dsh-working-directory'
import { RepoGraphError } from '../errors.js'
import { tryNormalizeRelativePath } from '../path-guard.js'
import type {} from '../types.js'

// Configuration resolvers live in `../config.ts` (their natural home) and are
// re-exported here so existing tool modules keep one import site.
export {
  resolveCommandsConfig,
  resolveHooksConfig,
  resolvePromptConfig,
  resolveToolsConfig,
} from '../config.js'

// ---------------------------------------------------------------------------
// Workspace resolution
// ---------------------------------------------------------------------------

/** The slice of a tool execution needed to resolve a workspace. */
type WorkspaceExecution = Pick<ToolRunContext, 'agent' | 'signal'>

/**
 * Resolve the workspace root of the Agent driving a tool call.
 *
 * A call outside an Agent session has no workspace to index, so it fails with
 * the stable `REPOGRAPH_WORKSPACE_REQUIRED` domain code instead of guessing at
 * a process cwd. Any caller cancellation is respected before the filesystem
 * validation inside `workingDirectory.ensure`.
 *
 * @param ctx - the tool plugin's Cordis context.
 * @param exec - the tool run context (caller Agent + cancellation).
 * @returns the canonical absolute workspace root.
 * @throws RepoGraphError `REPOGRAPH_WORKSPACE_REQUIRED` without a caller Agent.
 */
export async function sessionResolveWorkspace(
  ctx: Context,
  exec: WorkspaceExecution,
): Promise<string> {
  const agent = exec.agent
  if (!agent) {
    throw new RepoGraphError(
      'liwenSCIP tools require an Agent session workspace; retry the call from a session',
      'REPOGRAPH_WORKSPACE_REQUIRED',
    )
  }
  exec.signal.throwIfAborted()
  return ctx.workingDirectory.ensure(agent, exec.signal)
}

// ---------------------------------------------------------------------------
// Argument validation
// ---------------------------------------------------------------------------

/** Treat model arguments as an untyped record; arrays and null are rejected. */
export function argumentRecord(args: unknown): Record<string, unknown> {
  if (typeof args === 'object' && args !== null && !Array.isArray(args)) {
    return args as Record<string, unknown>
  }
  return {}
}

/** Read a required, non-blank string argument or raise a correctable failure. */
export function requireNonEmptyString(
  record: Record<string, unknown>,
  key: string,
): string {
  const value = record[key]
  if (typeof value !== 'string' || value.trim() === '') {
    throw new ToolArgsError([`${key} must be a non-empty string`])
  }
  return value.trim()
}

/**
 * Resolve one required workspace-relative path argument.
 *
 * Lexical normalization only — the service applies the full `realpath`
 * symlink check before touching disk.
 */
export function requireRelativePath(
  record: Record<string, unknown>,
  key: string,
): string {
  const normalized = tryNormalizeRelativePath(record[key])
  if (normalized === undefined) {
    throw new ToolArgsError([
      `${key} must be a non-empty workspace-relative path without "..", absolute prefixes or null bytes`,
    ])
  }
  return normalized
}

/**
 * Resolve an optional array of workspace-relative paths, preserving order and
 * dropping exact duplicates.
 */
export function optionalRelativePaths(
  record: Record<string, unknown>,
  key: string,
): string[] {
  const value = record[key]
  if (value === undefined || value === null) return []
  if (!Array.isArray(value)) {
    throw new ToolArgsError([`${key} must be an array of workspace-relative paths`])
  }

  const seen = new Set<string>()
  const paths: string[] = []
  const violations: string[] = []
  for (const [index, entry] of value.entries()) {
    const normalized = tryNormalizeRelativePath(entry)
    if (normalized === undefined) {
      violations.push(`${key}[${index}] must be a workspace-relative path`)
      continue
    }
    if (seen.has(normalized)) continue
    seen.add(normalized)
    paths.push(normalized)
  }
  if (violations.length > 0) throw new ToolArgsError(violations)
  return paths
}

/**
 * Resolve an optional integer argument and enforce an inclusive range.
 *
 * `defineTool` already rejects non-integers through the `integer` schema node;
 * this helper is the authoritative bounds check because the schema DSL carries
 * no `minimum` / `maximum` keywords.
 */
export function optionalIntInRange(
  record: Record<string, unknown>,
  key: string,
  min: number,
  max: number,
  fallback: number,
): number {
  const value = record[key]
  if (value === undefined || value === null) return fallback
  if (typeof value !== 'number' || !Number.isFinite(value) || !Number.isInteger(value)) {
    throw new ToolArgsError([`${key} must be an integer between ${min} and ${max}`])
  }
  if (value < min || value > max) {
    throw new ToolArgsError([`${key} must be between ${min} and ${max} (received ${value})`])
  }
  return value
}

/** Resolve an optional array of non-empty strings (order preserved). */
export function optionalStringArray(
  record: Record<string, unknown>,
  key: string,
): string[] {
  const value = record[key]
  if (value === undefined || value === null) return []
  if (!Array.isArray(value)) {
    throw new ToolArgsError([`${key} must be an array of strings`])
  }

  const strings: string[] = []
  const violations: string[] = []
  for (const [index, entry] of value.entries()) {
    if (typeof entry !== 'string' || entry.trim() === '') {
      violations.push(`${key}[${index}] must be a non-empty string`)
      continue
    }
    strings.push(entry.trim())
  }
  if (violations.length > 0) throw new ToolArgsError(violations)
  return strings
}

/** Coerce a possibly non-finite number to a stable fallback. */
export function finiteNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

/** Resolve an optional boolean argument with a default. */
export function optionalBoolean(
  record: Record<string, unknown>,
  key: string,
  fallback: boolean,
): boolean {
  const value = record[key]
  return typeof value === 'boolean' ? value : fallback
}

/** Clamp an arbitrary number into an inclusive integer range. Pure. */
export function clampInteger(
  value: unknown,
  min: number,
  max: number,
  fallback: number,
): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  const integer = Math.trunc(value)
  if (integer < min) return min
  if (integer > max) return max
  return integer
}

// ---------------------------------------------------------------------------
// Pure presenter helpers
// ---------------------------------------------------------------------------

/** Narrow any value to a plain record. Pure and total. */
export function asRecord(value: unknown): Record<string, unknown> | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
  return value as Record<string, unknown>
}

/** Read a string field from an unknown record. Pure and total. */
export function readString(
  record: Record<string, unknown> | undefined,
  key: string,
): string | undefined {
  if (!record) return undefined
  const value = record[key]
  return typeof value === 'string' ? value : undefined
}

/** Read a finite number field from an unknown record. Pure and total. */
export function readNumber(
  record: Record<string, unknown> | undefined,
  key: string,
): number | undefined {
  if (!record) return undefined
  const value = record[key]
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

/** Read a boolean field from an unknown record. Pure and total. */
export function readBoolean(
  record: Record<string, unknown> | undefined,
  key: string,
): boolean | undefined {
  if (!record) return undefined
  const value = record[key]
  return typeof value === 'boolean' ? value : undefined
}

/** Read a string array field from an unknown record. Pure and total. */
export function readStringArray(
  record: Record<string, unknown> | undefined,
  key: string,
): string[] | undefined {
  if (!record) return undefined
  const value = record[key]
  if (!Array.isArray(value)) return undefined
  return value.filter((entry): entry is string => typeof entry === 'string')
}

/** Read an array of records from an unknown record. Pure and total. */
export function readRecordArray(
  record: Record<string, unknown> | undefined,
  key: string,
): Record<string, unknown>[] {
  if (!record) return []
  const value = record[key]
  if (!Array.isArray(value)) return []
  return value
    .map((entry) => asRecord(entry))
    .filter((entry): entry is Record<string, unknown> => entry !== undefined)
}

/** Read the replay-safe `meta` payload of a completed tool result. Pure. */
export function resultMeta(
  result: ToolResult | undefined,
): Record<string, unknown> | undefined {
  return asRecord(result?.meta)
}

/** Build one plain-text content block. Pure. */
export function textBlock(text: string): ContentBlock[] {
  return [{ type: 'text', text }]
}

/** Format an integer with no locale-dependent grouping (replay stable). */
export function formatInteger(value: number | undefined): string {
  if (value === undefined || !Number.isFinite(value)) return '0'
  return String(Math.trunc(value))
}

/** Truncate one line to `max` code units, marking the cut with an ellipsis. */
export function truncateLine(text: string, max: number): string {
  if (text.length <= max) return text
  return `${text.slice(0, Math.max(0, max - 1))}…`
}

/** Join bounded lines, appending an overflow marker when the cap was hit. */
export function joinBounded(lines: readonly string[], maxLines: number): string {
  if (lines.length <= maxLines) return lines.join('\n')
  const kept = lines.slice(0, Math.max(0, maxLines))
  kept.push(`… ${lines.length - maxLines} more`)
  return kept.join('\n')
}

/** Render a `path:start-end` range label (1-based lines). */
export function rangeLabel(record: Record<string, unknown>): string {
  const file = readString(record, 'file') ?? readString(record, 'relative_path') ?? '?'
  const line = readNumber(record, 'line') ?? readNumber(record, 'start_line') ?? 0
  const end = readNumber(record, 'end_line') ?? line
  return end > line ? `${file}:${formatInteger(line)}-${formatInteger(end)}` : `${file}:${formatInteger(line)}`
}
