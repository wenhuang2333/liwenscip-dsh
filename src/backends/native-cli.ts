/**
 * Optional native-CLI backend.
 *
 * Invokes a configured `liwenscip` executable through `node:child_process
 * .execFile` (never a shell string) or a duck-typed `ctx.subprocess` service.
 * The CLI protocol is one JSON request on stdin and one JSON response on stdout:
 *
 *   `<binary> repograph <operation>` with `{ ... }` on stdin.
 *
 * Large payloads (workspace scans, source text) therefore never touch argv.
 * Cancellation is forwarded through the `AbortSignal`; missing binaries and
 * spawn failures map to `REPOGRAPH_BACKEND_UNAVAILABLE`.
 *
 * @module liwenscip-dsh/backends/native-cli
 */

import { execFile } from 'node:child_process'
import { accessSync, constants, existsSync } from 'node:fs'
import path from 'node:path'
import type { ServiceConfig } from '../config.js'
import { RepoGraphError, abortErrorFromSignal, rethrowAbortOrWrap } from '../errors.js'
import type {
  BackendStatus,
  CallHierarchyRequest,
  CallHierarchyResult,
  CallTreeNode,
  PositionQueryRequest,
  PositionQueryResult,
  RepoGraphBackend,
  RepoGraphBackendSession,
  RepoMapRequest,
  RepoMapResult,
  ReindexFileResult,
  RemoveFileResult,
  ScipLoadResult,
  SourceFileContent,
  SubgraphRequest,
  SubgraphResult,
  SymbolOutlineResult,
  SymbolRefsRequest,
  SymbolRefsResult,
  WorkspaceIndexResult,
  WorkspaceScan,
} from '../types.js'

const MAX_OUTPUT_BYTES = 32 * 1024 * 1024
const STDERR_TAIL = 2048

/** Minimal shape of a hypothetical `ctx.subprocess` service. */
interface SubprocessLike {
  execFile(
    command: string,
    args: readonly string[],
    options?: {
      cwd?: string
      input?: string
      signal?: AbortSignal
      timeout?: number
    },
  ): Promise<unknown> | unknown
}

function asSubprocess(value: unknown): SubprocessLike | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const candidate = value as Record<string, unknown>
  return typeof candidate['execFile'] === 'function'
    ? (candidate as unknown as SubprocessLike)
    : undefined
}

/** Native subprocess provider. */
export class NativeCliBackend implements RepoGraphBackend {
  readonly name = 'native-cli' as const

  constructor(
    private readonly config: ServiceConfig,
    private readonly subprocess?: unknown,
  ) {}

  /** True when the configured executable exists and is executable. */
  isAvailable(): boolean {
    const binary = this.binaryPath()
    if (!binary) return false
    try {
      accessSync(binary, constants.X_OK)
      return true
    } catch {
      return false
    }
  }

  async createSession(
    workspaceRoot: string,
    signal?: AbortSignal,
  ): Promise<RepoGraphBackendSession> {
    const binary = this.binaryPath()
    if (!binary || !this.isAvailable()) {
      throw new RepoGraphError(
        `Native liwenscip CLI is unavailable: ${this.config.nativeCliPath ?? '(nativeCliPath not configured)'}`,
        'REPOGRAPH_BACKEND_UNAVAILABLE',
      )
    }
    signal?.throwIfAborted()

    let response: Record<string, unknown>
    try {
      response = await this.invoke(binary, 'session-create', {
        workspace_root: workspaceRoot,
      }, workspaceRoot, signal)
    } catch (err) {
      rethrowAbortOrWrap(
        err,
        'REPOGRAPH_BACKEND_UNAVAILABLE',
        'Failed to start the native liwenscip CLI',
      )
    }

    return new NativeCliSession(
      this,
      binary,
      workspaceRoot,
      typeof response['session_id'] === 'string' ? response['session_id'] : '',
    )
  }

  destroySession(session: RepoGraphBackendSession): void {
    session.dispose()
  }

  /**
   * Run one CLI operation and validate its JSON envelope.
   *
   * @internal — exposed to the session adapter.
   */
  async invoke(
    binary: string,
    operation: string,
    payload: Record<string, unknown>,
    cwd: string,
    signal?: AbortSignal,
  ): Promise<Record<string, unknown>> {
    signal?.throwIfAborted()
    const args = ['repograph', operation]
    const body = JSON.stringify(payload)

    let stdout: string
    let stderr = ''
    try {
      const subprocess = asSubprocess(this.subprocess)
      if (subprocess) {
        const result = await raceWithAbort(
          Promise.resolve(
            subprocess.execFile(binary, args, {
              cwd,
              input: body,
              signal,
              timeout: this.config.queryTimeoutMs,
            }),
          ),
          signal,
        )
        const normalized = normalizeSubprocessResult(result)
        stdout = normalized.stdout
        stderr = normalized.stderr
        if (normalized.code !== 0) {
          throw new Error(`native CLI exited with code ${normalized.code}: ${stderr.slice(-STDERR_TAIL)}`)
        }
      } else {
        const result = await execFileAsync(binary, args, body, cwd, this.config.queryTimeoutMs, signal)
        stdout = result.stdout
        stderr = result.stderr
      }
    } catch (err) {
      if (signal?.aborted) throw abortErrorFromSignal(signal)
      const code = (err as NodeJS.ErrnoException).code
      if (code === 'ENOENT' || code === 'EACCES') {
        throw new RepoGraphError(
          `Native liwenscip CLI is unavailable: ${binary}`,
          'REPOGRAPH_BACKEND_UNAVAILABLE',
          { cause: err },
        )
      }
      rethrowAbortOrWrap(err, 'REPOGRAPH_KERNEL_ERROR', `Native CLI ${operation} failed`)
    }

    const parsed = parseCliResponse(stdout, operation, stderr)
    if (parsed['ok'] !== true) throw cliFailure(parsed, operation)
    return parsed
  }

  private binaryPath(): string | undefined {
    const configured = this.config.nativeCliPath
    if (!configured) return undefined
    if (path.isAbsolute(configured)) return configured
    if (configured.includes('/') || configured.includes('\\')) {
      return path.resolve(process.cwd(), configured)
    }
    for (const directory of (process.env.PATH ?? '').split(path.delimiter)) {
      if (!directory) continue
      const candidate = path.join(directory, configured)
      if (existsSync(candidate)) return candidate
    }
    return undefined
  }
}

// ---------------------------------------------------------------------------
// Session
// ---------------------------------------------------------------------------

class NativeCliSession implements RepoGraphBackendSession {
  readonly workspaceRoot: string
  private readonly scip = new Set<string>()
  private closed = false

  constructor(
    private readonly backend: NativeCliBackend,
    private readonly binary: string,
    workspaceRoot: string,
    private readonly sessionId: string,
  ) {
    this.workspaceRoot = workspaceRoot
  }

  get scipSources(): readonly string[] {
    return [...this.scip]
  }

  dispose(): void {
    if (this.closed) return
    this.closed = true
    if (!this.sessionId) return
    // Best-effort teardown: the per-call CLI process has already exited, so a
    // session-destroy failure must never break HMR or LRU eviction.
    void this.backend
      .invoke(this.binary, 'session-destroy', {
        workspace_root: this.workspaceRoot,
        session_id: this.sessionId,
      }, this.workspaceRoot)
      .catch(() => undefined)
  }

  async loadScip(
    relativePath: string,
    bytes: Uint8Array,
    signal?: AbortSignal,
  ): Promise<ScipLoadResult> {
    const response = await this.call('scip-load', {
      relative_path: relativePath,
      total_bytes: bytes.byteLength,
    }, signal)
    this.scip.add(relativePath)
    return {
      relativePath,
      documents: numberField(response, 'documents'),
      externalSymbols: numberField(response, 'externalSymbols'),
      activeFiles: numberField(response, 'activeFiles'),
      definedSymbols: numberField(response, 'definedSymbols'),
      epoch: numberField(response, 'epoch'),
    }
  }

  async indexWorkspace(
    scan: WorkspaceScan,
    signal?: AbortSignal,
  ): Promise<WorkspaceIndexResult> {
    const response = await this.call('index-workspace', {
      // SCIP bytes are omitted: the CLI owns its own file access.
      scan: {
        ...scan,
        scipSources: scan.scipSources.map((source) => ({
          relativePath: source.relativePath,
          size: source.size,
        })),
      },
    }, signal)
    return {
      activeFiles: numberField(response, 'activeFiles'),
      definedSymbols: numberField(response, 'definedSymbols'),
      epoch: numberField(response, 'epoch'),
      warnings: numberField(response, 'warnings'),
    }
  }

  async reindexFile(
    file: SourceFileContent,
    signal?: AbortSignal,
  ): Promise<ReindexFileResult> {
    const response = await this.call('reindex-file', {
      relative_path: file.relativePath,
      pkg_dir: file.pkgDir,
      role: file.role,
      content: file.content,
    }, signal)
    const status = response['status'] === 'source-registered'
      ? 'source-registered'
      : 'reindexed'
    return {
      relativePath: stringField(response, 'relativePath', file.relativePath),
      status,
      epoch: numberField(response, 'epoch'),
      occurrences: numberField(response, 'occurrences'),
      warnings: numberField(response, 'warnings'),
    }
  }

  async removeFile(relativePath: string, signal?: AbortSignal): Promise<RemoveFileResult> {
    const response = await this.call('remove-file', { relative_path: relativePath }, signal)
    this.scip.delete(relativePath)
    return {
      relativePath,
      removed: response['removed'] === true,
      epoch: numberField(response, 'epoch'),
    }
  }

  async registerSource(
    relativePath: string,
    content: string,
    signal?: AbortSignal,
  ): Promise<boolean> {
    const response = await this.call('register-source', {
      relative_path: relativePath,
      content,
    }, signal)
    return response['registered'] === true
  }

  async buildRepoMap(request: RepoMapRequest, signal?: AbortSignal): Promise<RepoMapResult> {
    const response = await this.call('repo-map', { request }, signal)
    return {
      usedTokens: numberField(response, 'usedTokens'),
      budgetTokens: numberField(response, 'budgetTokens'),
      compressionRatio: numberField(response, 'compressionRatio'),
      selectedFiles: stringArrayField(response, 'selectedFiles'),
      content: stringField(response, 'content'),
    }
  }

  async findSymbolRefs(
    request: SymbolRefsRequest,
    signal?: AbortSignal,
  ): Promise<SymbolRefsResult> {
    const response = await this.call('find-refs', { request }, signal)
    return {
      found: response['found'] === true,
      query: request.symbolQuery,
      symbol: stringField(response, 'symbol'),
      candidates: recordArrayField(response, 'candidates').map((candidate) => ({
        symbol: stringField(candidate, 'symbol'),
        name: stringField(candidate, 'name'),
        kind: numberField(candidate, 'kind', -1),
      })),
      definitions: recordArrayField(response, 'definitions').map((definition) => ({
        file: stringField(definition, 'file'),
        line: numberField(definition, 'line'),
        endLine: numberField(definition, 'endLine'),
        name: stringField(definition, 'name'),
        kind: numberField(definition, 'kind', -1),
      })),
      references: recordArrayField(response, 'references').map((reference) => ({
        file: stringField(reference, 'file'),
        count: numberField(reference, 'count'),
      })),
      truncated: response['truncated'] === true,
    }
  }

  async callHierarchy(
    request: CallHierarchyRequest,
    signal?: AbortSignal,
  ): Promise<CallHierarchyResult> {
    const response = await this.call('call-hierarchy', { request }, signal)
    const root = recordField(response, 'root')
    const direction = response['direction'] === 'incoming' ? 'incoming' : 'outgoing'
    return {
      found: response['found'] === true,
      query: stringField(response, 'query', request.symbolQuery),
      direction,
      depth: numberField(response, 'depth'),
      root: root ? callTreeFrom(root) : null,
    }
  }

  async symbolOutline(
    relativePath: string,
    signal?: AbortSignal,
  ): Promise<SymbolOutlineResult> {
    const response = await this.call('outline', { relative_path: relativePath }, signal)
    return {
      relativePath: stringField(response, 'relativePath', relativePath),
      definitions: recordArrayField(response, 'definitions').map((definition) => ({
        name: stringField(definition, 'name'),
        kind: numberField(definition, 'kind', -1),
        startLine: numberField(definition, 'startLine'),
        endLine: numberField(definition, 'endLine'),
        symbol: stringField(definition, 'symbol'),
      })),
    }
  }

  async querySubgraph(
    request: SubgraphRequest,
    signal?: AbortSignal,
  ): Promise<SubgraphResult> {
    const response = await this.call('subgraph', { request }, signal)
    return {
      nodes: recordArrayField(response, 'nodes').map((node) => ({
        id: numberField(node, 'id'),
        path: stringField(node, 'path'),
        score: numberField(node, 'score'),
        isFocus: node['isFocus'] === true,
      })),
      edges: recordArrayField(response, 'edges').map((edge) => ({
        src: numberField(edge, 'src'),
        dst: numberField(edge, 'dst'),
        weight: numberField(edge, 'weight'),
      })),
      truncated: response['truncated'] === true,
    }
  }

  async positionQuery(
    request: PositionQueryRequest,
    signal?: AbortSignal,
  ): Promise<PositionQueryResult> {
    const response = await this.call('position-query', { request }, signal)
    return {
      symbol: stringField(response, 'symbol'),
      locations: recordArrayField(response, 'locations').map((location) => ({
        file: stringField(location, 'file'),
        startLine: numberField(location, 'startLine'),
        startCol: numberField(location, 'startCol'),
        endLine: numberField(location, 'endLine'),
        endCol: numberField(location, 'endCol'),
      })),
      hover: stringField(response, 'hover'),
    }
  }

  async getStatus(signal?: AbortSignal): Promise<BackendStatus> {
    const response = await this.call('status', {}, signal)
    return {
      epoch: numberField(response, 'epoch'),
      activeFiles: numberField(response, 'activeFiles'),
      definedSymbols: numberField(response, 'definedSymbols'),
      totalSourceTokens: numberField(response, 'totalSourceTokens'),
      tokenizer: stringField(response, 'tokenizer'),
      files: stringArrayField(response, 'files'),
    }
  }

  private async call(
    operation: string,
    payload: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<Record<string, unknown>> {
    if (this.closed) {
      throw new RepoGraphError(
        'Native CLI session has already been destroyed',
        'REPOGRAPH_BACKEND_UNAVAILABLE',
      )
    }
    signal?.throwIfAborted()
    return this.backend.invoke(
      this.binary,
      operation,
      {
        ...payload,
        workspace_root: this.workspaceRoot,
        session_id: this.sessionId,
      },
      this.workspaceRoot,
      signal,
    )
  }
}

// ---------------------------------------------------------------------------
// Process helpers
// ---------------------------------------------------------------------------

interface ExecResult {
  stdout: string
  stderr: string
}

function execFileAsync(
  binary: string,
  args: string[],
  stdin: string,
  cwd: string,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<ExecResult> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      binary,
      args,
      {
        cwd,
        encoding: 'utf8',
        maxBuffer: MAX_OUTPUT_BYTES,
        timeout: timeoutMs,
        windowsHide: true,
        signal,
      },
      (error, stdout, stderr) => {
        if (error) {
          const wrapped = error as NodeJS.ErrnoException & { stderr?: string }
          if (typeof stderr === 'string' && stderr.length > 0) {
            wrapped.stderr = stderr
          }
          reject(wrapped)
          return
        }
        resolve({ stdout, stderr })
      },
    )
    child.stdin?.on('error', () => undefined)
    child.stdin?.end(stdin)
  })
}

interface NormalizedSubprocess {
  stdout: string
  stderr: string
  code: number
}

function normalizeSubprocessResult(result: unknown): NormalizedSubprocess {
  if (typeof result === 'string') {
    return { stdout: result, stderr: '', code: 0 }
  }
  if (typeof result === 'object' && result !== null) {
    const record = result as Record<string, unknown>
    const stdout = typeof record['stdout'] === 'string' ? record['stdout'] : ''
    const stderr = typeof record['stderr'] === 'string' ? record['stderr'] : ''
    const code = typeof record['code'] === 'number'
      ? record['code']
      : record['ok'] === false
        ? 1
        : 0
    return { stdout, stderr, code }
  }
  throw new RepoGraphError(
    'ctx.subprocess returned an unsupported result shape',
    'REPOGRAPH_BACKEND_UNAVAILABLE',
  )
}

function raceWithAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise
  if (signal.aborted) return Promise.reject(abortErrorFromSignal(signal))
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(abortErrorFromSignal(signal))
    signal.addEventListener('abort', onAbort, { once: true })
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort)
        resolve(value)
      },
      (error: unknown) => {
        signal.removeEventListener('abort', onAbort)
        reject(error)
      },
    )
  })
}

function parseCliResponse(
  stdout: string,
  operation: string,
  stderr: string,
): Record<string, unknown> {
  const text = stdout.trim()
  if (text === '') {
    throw new RepoGraphError(
      `Native CLI ${operation} produced no output${stderr ? `: ${stderr.slice(-STDERR_TAIL)}` : ''}`,
      'REPOGRAPH_KERNEL_ERROR',
    )
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch (err) {
    throw new RepoGraphError(
      `Native CLI ${operation} produced malformed JSON: ${text.slice(0, STDERR_TAIL)}`,
      'REPOGRAPH_KERNEL_ERROR',
      { cause: err },
    )
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new RepoGraphError(
      `Native CLI ${operation} produced a non-object response`,
      'REPOGRAPH_KERNEL_ERROR',
    )
  }
  return parsed as Record<string, unknown>
}

function cliFailure(response: Record<string, unknown>, operation: string): RepoGraphError {
  const error = stringField(response, 'error', 'unknown_error')
  if (error === 'file_not_indexed') {
    return new RepoGraphError(`File is not indexed (${operation})`, 'REPOGRAPH_FILE_NOT_INDEXED')
  }
  if (error === 'symbol_not_found') {
    return new RepoGraphError(`Symbol was not found (${operation})`, 'REPOGRAPH_SYMBOL_NOT_FOUND')
  }
  return new RepoGraphError(
    `Native liwenscip CLI rejected ${operation}: ${error}`,
    'REPOGRAPH_KERNEL_ERROR',
  )
}

function callTreeFrom(record: Record<string, unknown>): CallTreeNode {
  return {
    symbol: stringField(record, 'symbol'),
    callCount: numberField(record, 'callCount'),
    children: recordArrayField(record, 'children').map(callTreeFrom),
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function recordField(
  record: Record<string, unknown>,
  key: string,
): Record<string, unknown> | undefined {
  const value = record[key]
  return isRecord(value) ? value : undefined
}

function recordArrayField(
  record: Record<string, unknown>,
  key: string,
): Record<string, unknown>[] {
  const value = record[key]
  return Array.isArray(value) ? value.filter(isRecord) : []
}

function stringField(
  record: Record<string, unknown>,
  key: string,
  fallback = '',
): string {
  const value = record[key]
  return typeof value === 'string' ? value : fallback
}

function numberField(
  record: Record<string, unknown>,
  key: string,
  fallback = 0,
): number {
  const value = record[key]
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function stringArrayField(record: Record<string, unknown>, key: string): string[] {
  const value = record[key]
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : []
}
