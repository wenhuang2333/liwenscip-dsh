/**
 * Stable error taxonomy for the `ctx.repograph` capability seam.
 *
 * Every expected domain failure is a {@link RepoGraphError} extending the
 * harness-wide {@link HarnessError}, so tool results, logs and replay can route
 * on `error.code` instead of parsing prose. Cancellation is never rewritten:
 * {@link rethrowAbortOrWrap} always lets an `AbortError` pass through untouched.
 *
 * @module liwenscip-dsh/errors
 */

import { HarnessError } from '@deepseek-ai/dsh-llm'

/** Every machine-routable failure class this bundle can raise. */
export type RepoGraphErrorCode =
  | 'REPOGRAPH_WORKSPACE_REQUIRED'
  | 'REPOGRAPH_PATH_OUTSIDE_WORKSPACE'
  | 'REPOGRAPH_FILE_NOT_INDEXED'
  | 'REPOGRAPH_SYMBOL_NOT_FOUND'
  | 'REPOGRAPH_BACKEND_UNAVAILABLE'
  | 'REPOGRAPH_KERNEL_ERROR'
  | 'REPOGRAPH_FILE_TOO_LARGE'
  | 'REPOGRAPH_DISPOSED'

/**
 * Typed failure raised by the repository-graph service, its backends and its
 * consumers. `code` is narrowed to {@link RepoGraphErrorCode}; `cause` keeps the
 * original failure for diagnostics without exposing it in the message.
 */
export class RepoGraphError extends HarnessError {
  /** Stable machine-routable failure class. */
  declare readonly code: RepoGraphErrorCode

  /**
   * @param message - non-empty human-readable failure summary.
   * @param code - stable domain code.
   * @param options - optional `cause` chain supplied by the boundary that failed.
   */
  constructor(
    message: string,
    code: RepoGraphErrorCode,
    options?: ErrorOptions,
  ) {
    super(message, code, options)
    this.name = 'RepoGraphError'
  }
}

/**
 * Recognize cancellation raised by any `AbortSignal` implementation, including
 * cross-realm `DOMException`s that fail `instanceof Error` in some runtimes.
 *
 * @param value - the caught value (`unknown` in catch clauses).
 * @returns true when the value represents cooperative cancellation.
 */
export function isAbortError(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) return false
  const name = (value as { name?: unknown }).name
  if (name === 'AbortError') return true
  const code = (value as { code?: unknown }).code
  return code === 'ABORT_ERR' || code === 20
}

/**
 * Re-raise a caught value without corrupting cancellation semantics.
 *
 * `AbortError` and existing {@link RepoGraphError} instances are thrown
 * unchanged. Anything else is wrapped with `fallbackCode` and `contextMessage`,
 * retaining the original failure as `cause`.
 *
 * @param err - the caught value.
 * @param fallbackCode - domain code assigned to an unclassified failure.
 * @param contextMessage - operation context prefixed to the wrapped message.
 * @returns never — this helper always throws.
 */
export function rethrowAbortOrWrap(
  err: unknown,
  fallbackCode: RepoGraphErrorCode,
  contextMessage: string,
): never {
  if (isAbortError(err)) throw err
  if (err instanceof RepoGraphError) throw err
  const detail = err instanceof Error ? err.message : String(err)
  throw new RepoGraphError(
    `${contextMessage}: ${detail}`,
    fallbackCode,
    { cause: err },
  )
}

/**
 * Build an `AbortError` from a signal whose reason is not already an `Error`.
 *
 * @param signal - the aborted signal.
 * @returns an error whose `name` is `AbortError` so all helpers recognize it.
 */
export function abortErrorFromSignal(signal: AbortSignal): Error {
  const reason = signal.reason
  if (reason instanceof Error) return reason
  const error = new Error('This operation was aborted', { cause: reason })
  error.name = 'AbortError'
  return error
}

/**
 * Throw a `RepoGraphError('REPOGRAPH_DISPOSED')` when a disposed service is used.
 *
 * @param disposed - whether the owning service has been disposed.
 * @param operation - operation name included in the message.
 */
export function assertNotDisposed(disposed: boolean, operation: string): void {
  if (disposed) {
    throw new RepoGraphError(
      `liwenSCIP RepoGraphService has been disposed; cannot ${operation}`,
      'REPOGRAPH_DISPOSED',
    )
  }
}
