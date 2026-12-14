/**
 * `liwenscip-dsh/lsp` — optional SCIP-backed `LspProvider` for MoonBit.
 *
 * The bridge is deliberately opt-in (disabled in the shipped patch) and
 * optional at the dependency level: it activates through `ctx.inject(['lsp'])`
 * so profiles without a language-server seam are unaffected. When a real
 * `moonbit-lsp` already owns `.mbt`, registration fails with `LSP_CONFLICT`
 * and this plugin logs a warning instead of crashing profile startup.
 *
 * @module liwenscip-dsh/lsp
 */

import path from 'node:path'
import { pathToFileURL } from 'node:url'
import type { Context } from '@deepseek-ai/cordis'
import type {
  LspHover,
  LspLocation,
  LspPosition,
  LspProvider,
  LspProviderId,
  LspQueryResult,
  LspRange,
} from '@deepseek-ai/dsh-lsp'
import type {} from './types.js'

/** Cordis plugin name surfaced in fiber diagnostics. */
export const name = 'liwenscip-lsp'

/** Required service: the graph engine that answers position queries. */
export const inject = ['repograph']

/** Stable provider identity reserved on `ctx.lsp`. */
export const LSP_PROVIDER_ID = 'liwenscip-scip' as LspProviderId

/** Extensions this provider answers for. */
export const EXTENSION_TO_LANGUAGE: Readonly<Record<string, string>> = {
  '.mbt': 'moonbit',
}

/**
 * Register the provider whenever `ctx.lsp` exists.
 *
 * @param ctx - a context that provides `repograph`.
 */
export function apply(ctx: Context): void {
  ctx.inject(['lsp'], (inner) => {
    const lsp = inner.get('lsp')
    if (!lsp) return

    const provider: LspProvider = {
      id: LSP_PROVIDER_ID,
      extensionToLanguage: EXTENSION_TO_LANGUAGE,
      async query(request, signal): Promise<LspQueryResult> {
        const result = await ctx.repograph.positionQuery(
          request.workspaceRoot,
          {
            operation: request.operation,
            relativePath: toWorkspaceRelative(request.filePath, request.workspaceRoot),
            line: toOffset(request.position.line),
            character: toOffset(request.position.character),
          },
          signal,
        )

        if (request.operation === 'hover') {
          const contents = result.hover.trim()
          const hover: LspHover | null = contents === '' ? null : { contents }
          return { kind: 'hover', hover }
        }

        return {
          kind: 'locations',
          locations: result.locations.map((location) =>
            toLspLocation(request.workspaceRoot, location),
          ),
          resolvedWorkspaceUri: pathToFileURL(request.workspaceRoot).href,
        }
      },
    }

    try {
      return lsp.registerProvider(provider)
    } catch (err) {
      if (errorCode(err) === 'LSP_CONFLICT') {
        ctx
          .logger('liwenscip:lsp')
          .warn(
            'another MoonBit language server already owns .mbt; liwenSCIP SCIP bridge stays inactive (%s)',
            describe(err),
          )
        return
      }
      throw err
    }
  })
}

/** Convert an absolute or relative provider path to a POSIX workspace path. */
function toWorkspaceRelative(filePath: string, workspaceRoot: string): string {
  const absolute = path.isAbsolute(filePath)
  const relative = absolute ? path.relative(workspaceRoot, filePath) : filePath
  return relative.split(path.sep).join('/')
}

/** Clamp a protocol position component to a non-negative integer. */
function toOffset(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.max(0, Math.trunc(value))
}

/** Build a zero-based LSP range from a SCIP position record. */
function toLspRange(location: {
  startLine: number
  startCol: number
  endLine: number
  endCol: number
}): LspRange {
  const start: LspPosition = {
    line: toOffset(location.startLine),
    character: toOffset(location.startCol),
  }
  const end: LspPosition = {
    line: toOffset(location.endLine),
    character: toOffset(location.endCol),
  }
  return { start, end }
}

/** Map one SCIP position result onto the normalized LSP location shape. */
function toLspLocation(
  workspaceRoot: string,
  location: { file: string; startLine: number; startCol: number; endLine: number; endCol: number },
): LspLocation {
  const absolute = path.isAbsolute(location.file)
    ? location.file
    : path.resolve(workspaceRoot, location.file)
  return {
    uri: pathToFileURL(absolute).href,
    range: toLspRange(location),
  }
}

/** Read a stable error code without depending on the optional package at runtime. */
function errorCode(err: unknown): string | undefined {
  if (typeof err !== 'object' || err === null) return undefined
  const code = (err as { code?: unknown }).code
  return typeof code === 'string' ? code : undefined
}

/** Render an arbitrary failure for a one-line warning. */
function describe(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}
