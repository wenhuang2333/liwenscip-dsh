/**
 * In-process MoonBit ESM backend.
 *
 * Loads the pre-compiled, zero-dependency kernel at `runtime/liwenscip-kernel.mjs`
 * (resolved relative to this module so it works identically from `src/backends/`
 * in tests and from the bundled `lib/service.js`), and adapts its synchronous
 * JSON FFI to the asynchronous RepoGraphBackend seam.
 *
 * @module liwenscip-dsh/backends/moonbit-js
 */

import { RepoGraphError, rethrowAbortOrWrap } from '../errors.js'
import type {
  BackendStatus,
  CallHierarchyRequest,
  CallHierarchyResult,
  CallTreeNode,
  FileRole,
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
  SubgraphEdge,
  SubgraphNode,
  SubgraphRequest,
  SubgraphResult,
  SymbolCandidate,
  SymbolDefinition,
  SymbolOutlineResult,
  SymbolRefsRequest,
  SymbolRefsResult,
  SymbolReferenceFile,
  WorkspaceIndexResult,
  WorkspaceScan,
} from '../types.js'

/** Latin-1 transfer window for `.scip` binaries (64 KiB). */
export const SCIP_CHUNK_BYTES = 64 * 1024

/** Raw surface exported by `runtime/liwenscip-kernel.mjs`. */
interface KernelModule {
  liwenscip_create(): number
  liwenscip_destroy(handle: number): void
  liwenscip_scip_begin(handle: number, totalBytes: number): void
  liwenscip_scip_push_chunk(handle: number, latin1Chunk: string): number
  liwenscip_scip_finish(handle: number): string
  liwenscip_index_workspace(handle: number, workspaceJson: string): string
  liwenscip_reindex_file(handle: number, fileJson: string): string
  liwenscip_remove_file(handle: number, relativePath: string): string
  liwenscip_register_source(handle: number, relativePath: string, content: string): boolean
  liwenscip_repo_map(handle: number, requestJson: string): string
  liwenscip_find_refs(handle: number, requestJson: string): string
  liwenscip_call_hierarchy(handle: number, requestJson: string): string
  liwenscip_outline(handle: number, relativePath: string): string
  liwenscip_subgraph(handle: number, requestJson: string): string
  liwenscip_status(handle: number): string
  liwenscip_position_query(handle: number, requestJson: string): string
}

const KERNEL_EXPORTS: readonly (keyof KernelModule)[] = [
  'liwenscip_create',
  'liwenscip_destroy',
  'liwenscip_scip_begin',
  'liwenscip_scip_push_chunk',
  'liwenscip_scip_finish',
  'liwenscip_index_workspace',
  'liwenscip_reindex_file',
  'liwenscip_remove_file',
  'liwenscip_register_source',
  'liwenscip_repo_map',
  'liwenscip_find_refs',
  'liwenscip_call_hierarchy',
  'liwenscip_outline',
  'liwenscip_subgraph',
  'liwenscip_status',
  'liwenscip_position_query',
]

let kernelModulePromise: Promise<KernelModule> | undefined

/**
 * Resolve and cache the compiled kernel module.
 *
 * Two candidate URLs are tried so the same source works from `src/backends/`
 * (Vitest, tsx) and from the bundled `lib/service.js`:
 * `../runtime/...` and `../../runtime/...`.
 *
 * @returns the validated kernel namespace.
 */
export async function loadKernelModule(): Promise<KernelModule> {
  kernelModulePromise ??= loadKernelModuleOnce().catch((err: unknown) => {
    kernelModulePromise = undefined
    throw err
  })
  return kernelModulePromise
}

async function loadKernelModuleOnce(): Promise<KernelModule> {
  const candidates = ['../runtime/liwenscip-kernel.mjs', '../../runtime/liwenscip-kernel.mjs']
  let lastError: unknown

  for (const relative of candidates) {
    const url = new URL(relative, import.meta.url)
    try {
      const loaded: unknown = await import(url.href)
      if (isKernelModule(loaded)) return loaded
      lastError = new Error(`kernel module at ${url.href} is missing exports`)
    } catch (err) {
      lastError = err
    }
  }

  throw new RepoGraphError(
    'Unable to load runtime/liwenscip-kernel.mjs; rebuild it with scripts/build-kernel.sh',
    'REPOGRAPH_BACKEND_UNAVAILABLE',
    { cause: lastError },
  )
}

function isKernelModule(value: unknown): value is KernelModule {
  if (typeof value !== 'object' || value === null) return false
  const record = value as Record<string, unknown>
  return KERNEL_EXPORTS.every((name) => typeof record[name] === 'function')
}

// ---------------------------------------------------------------------------
// Public backend
// ---------------------------------------------------------------------------

/** Default in-process provider. */
export class MoonBitJsBackend implements RepoGraphBackend {
  readonly name = 'moonbit-js' as const

  /**
   * Create one isolated MoonBit engine session.
   *
   * @param workspaceRoot - canonical workspace root.
   * @param signal - cancellation before session creation.
   * @returns a live session adapter.
   */
  async createSession(
    workspaceRoot: string,
    signal?: AbortSignal,
  ): Promise<RepoGraphBackendSession> {
    signal?.throwIfAborted()
    let kernel: KernelModule
    try {
      kernel = await loadKernelModule()
    } catch (err) {
      rethrowAbortOrWrap(err, 'REPOGRAPH_BACKEND_UNAVAILABLE', 'Failed to load the MoonBit kernel')
    }
    signal?.throwIfAborted()

    let handle: number
    try {
      handle = kernel.liwenscip_create()
    } catch (err) {
      rethrowAbortOrWrap(err, 'REPOGRAPH_KERNEL_ERROR', 'Failed to create a MoonBit session')
    }
    if (!Number.isInteger(handle) || handle < 0) {
      throw new RepoGraphError(
        `MoonBit kernel returned an invalid session handle (${String(handle)})`,
        'REPOGRAPH_KERNEL_ERROR',
      )
    }
    return new MoonBitSession(kernel, workspaceRoot, handle)
  }

  /** Release one session; safe to call more than once. */
  destroySession(session: RepoGraphBackendSession): void {
    session.dispose()
  }
}

/** Shared singleton used by {@link RepoGraphService}. */
export const moonBitJsBackend = new MoonBitJsBackend()

// ---------------------------------------------------------------------------
// Session
// ---------------------------------------------------------------------------

class MoonBitSession implements RepoGraphBackendSession {
  readonly workspaceRoot: string
  private readonly loadedScip = new Set<string>()
  private handle: number | undefined

  constructor(
    private readonly kernel: KernelModule,
    workspaceRoot: string,
    handle: number,
  ) {
    this.workspaceRoot = workspaceRoot
    this.handle = handle
  }

  get scipSources(): readonly string[] {
    return [...this.loadedScip]
  }

  /** Destroy the kernel session and release its engine + index context. */
  dispose(): void {
    const handle = this.handle
    if (handle === undefined) return
    this.handle = undefined
    try {
      this.kernel.liwenscip_destroy(handle)
    } catch {
      // Disposal must never throw during HMR or LRU eviction.
    }
  }

  async loadScip(
    relativePath: string,
    bytes: Uint8Array,
    signal?: AbortSignal,
  ): Promise<ScipLoadResult> {
    const handle = this.liveHandle()
    signal?.throwIfAborted()

    if (bytes.byteLength === 0) {
      throw new RepoGraphError(
        `SCIP index ${relativePath} is empty`,
        'REPOGRAPH_KERNEL_ERROR',
      )
    }

    try {
      this.kernel.liwenscip_scip_begin(handle, bytes.byteLength)
      for (let offset = 0; offset < bytes.byteLength; offset += SCIP_CHUNK_BYTES) {
        signal?.throwIfAborted()
        const end = Math.min(offset + SCIP_CHUNK_BYTES, bytes.byteLength)
        this.kernel.liwenscip_scip_push_chunk(handle, toLatin1(bytes, offset, end))
      }
      const result = this.expectOk(this.kernel.liwenscip_scip_finish(handle), 'load SCIP')
      signal?.throwIfAborted()
      this.loadedScip.add(relativePath)
      return {
        relativePath,
        documents: numberField(result, 'documents'),
        externalSymbols: numberField(result, 'external_symbols'),
        activeFiles: numberField(result, 'active_files'),
        definedSymbols: numberField(result, 'defined_symbols'),
        epoch: numberField(result, 'epoch'),
      }
    } catch (err) {
      rethrowAbortOrWrap(err, 'REPOGRAPH_KERNEL_ERROR', `Failed to load SCIP index ${relativePath}`)
    }
  }

  async indexWorkspace(
    scan: WorkspaceScan,
    signal?: AbortSignal,
  ): Promise<WorkspaceIndexResult> {
    const handle = this.liveHandle()
    signal?.throwIfAborted()

    const moonbit = scan.moonbit
    const payload = {
      project_root_uri: moonbit?.projectRootUri ?? `file://${this.workspaceRoot}`,
      mod_manifest_name: moonbit?.modManifestName ?? 'moon.mod',
      mod_manifest_content: moonbit?.modManifestContent ?? '',
      pkg_manifests: (moonbit?.pkgManifests ?? []).map((manifest) => ({
        pkg_dir: manifest.pkgDir,
        filename: manifest.filename,
        content: manifest.content,
      })),
      external_mbtis: (moonbit?.externalMbtis ?? []).map((mbti) => ({
        pkg_path: mbti.pkgPath,
        version: mbti.version,
        content: mbti.content,
      })),
      source_files: (moonbit?.sourceFiles ?? []).map((file) => ({
        relative_path: file.relativePath,
        pkg_dir: file.pkgDir,
        role: kernelRole(file.role),
        content: file.content,
      })),
    }

    try {
      const result = this.expectOk(
        this.kernel.liwenscip_index_workspace(handle, JSON.stringify(payload)),
        'index workspace',
      )
      signal?.throwIfAborted()
      return {
        activeFiles: numberField(result, 'active_files'),
        definedSymbols: numberField(result, 'defined_symbols'),
        epoch: numberField(result, 'epoch'),
        warnings: numberField(result, 'warnings'),
      }
    } catch (err) {
      rethrowAbortOrWrap(err, 'REPOGRAPH_KERNEL_ERROR', 'Failed to index workspace')
    }
  }

  async reindexFile(
    file: SourceFileContent,
    signal?: AbortSignal,
  ): Promise<ReindexFileResult> {
    const handle = this.liveHandle()
    signal?.throwIfAborted()

    const payload = {
      relative_path: file.relativePath,
      pkg_dir: file.pkgDir,
      role: kernelRole(file.role),
      content: file.content,
    }

    let parsed: Record<string, unknown>
    try {
      parsed = this.parseJson(
        this.kernel.liwenscip_reindex_file(handle, JSON.stringify(payload)),
        'reindex file',
      )
    } catch (err) {
      rethrowAbortOrWrap(err, 'REPOGRAPH_KERNEL_ERROR', `Failed to reindex ${file.relativePath}`)
    }

    if (parsed['ok'] !== true) {
      // A SCIP-only session has no cached WorkspaceIndexContext. Source text is
      // still valuable: it upgrades RepoMap signature slices to exact lines.
      if (stringField(parsed, 'error') === 'workspace_not_indexed') {
        const registered = await this.registerSource(file.relativePath, file.content, signal)
        return {
          relativePath: file.relativePath,
          status: 'source-registered',
          epoch: await this.currentEpoch(signal),
          occurrences: 0,
          warnings: registered ? 0 : 1,
        }
      }
      throw kernelFailure(parsed, `reindex ${file.relativePath}`)
    }

    signal?.throwIfAborted()
    return {
      relativePath: stringField(parsed, 'relative_path', file.relativePath),
      status: 'reindexed',
      epoch: numberField(parsed, 'epoch'),
      occurrences: numberField(parsed, 'occurrences'),
      warnings: numberField(parsed, 'warnings'),
    }
  }

  async removeFile(relativePath: string, signal?: AbortSignal): Promise<RemoveFileResult> {
    const handle = this.liveHandle()
    signal?.throwIfAborted()
    try {
      const result = this.expectOk(
        this.kernel.liwenscip_remove_file(handle, relativePath),
        'remove file',
      )
      signal?.throwIfAborted()
      this.loadedScip.delete(relativePath)
      return {
        relativePath,
        removed: booleanField(result, 'removed'),
        epoch: numberField(result, 'epoch'),
      }
    } catch (err) {
      rethrowAbortOrWrap(err, 'REPOGRAPH_KERNEL_ERROR', `Failed to remove ${relativePath}`)
    }
  }

  async registerSource(
    relativePath: string,
    content: string,
    signal?: AbortSignal,
  ): Promise<boolean> {
    const handle = this.liveHandle()
    signal?.throwIfAborted()
    try {
      return this.kernel.liwenscip_register_source(handle, relativePath, content)
    } catch (err) {
      rethrowAbortOrWrap(err, 'REPOGRAPH_KERNEL_ERROR', `Failed to register source ${relativePath}`)
    }
  }

  async buildRepoMap(request: RepoMapRequest, signal?: AbortSignal): Promise<RepoMapResult> {
    const handle = this.liveHandle()
    signal?.throwIfAborted()
    const maxTokens = clampInteger(request.maxTokens, 256, 32_768, 4096)
    const payload = {
      focus_files: [...(request.focusFiles ?? [])],
      focus_symbols: [...(request.focusSymbols ?? [])],
      max_tokens: maxTokens,
      enable_idf: request.enableIdf ?? true,
      exclude_focus: request.excludeFocus ?? true,
      show_line_numbers: request.showLineNumbers ?? true,
    }
    try {
      const result = this.expectOk(
        this.kernel.liwenscip_repo_map(handle, JSON.stringify(payload)),
        'build repo map',
      )
      signal?.throwIfAborted()
      return {
        usedTokens: numberField(result, 'used_tokens'),
        budgetTokens: numberField(result, 'budget_tokens', maxTokens),
        compressionRatio: numberField(result, 'compression_ratio'),
        selectedFiles: stringArrayField(result, 'selected_files'),
        content: stringField(result, 'content'),
      }
    } catch (err) {
      rethrowAbortOrWrap(err, 'REPOGRAPH_KERNEL_ERROR', 'Failed to build repository map')
    }
  }

  async findSymbolRefs(
    request: SymbolRefsRequest,
    signal?: AbortSignal,
  ): Promise<SymbolRefsResult> {
    const handle = this.liveHandle()
    signal?.throwIfAborted()
    const limit = clampInteger(request.limit, 1, 200, 40)
    const payload = {
      symbol_query: request.symbolQuery,
      include_related_impls: request.includeRelatedImpls ?? true,
      limit,
    }
    try {
      const result = this.expectOk(
        this.kernel.liwenscip_find_refs(handle, JSON.stringify(payload)),
        'find symbol references',
      )
      signal?.throwIfAborted()

      const candidates: SymbolCandidate[] = recordArrayField(result, 'candidates').map(
        (candidate) => ({
          symbol: stringField(candidate, 'symbol'),
          name: stringField(candidate, 'name'),
          kind: numberField(candidate, 'kind', -1),
        }),
      )
      const definitions: SymbolDefinition[] = recordArrayField(result, 'definitions').map(
        (definition) => ({
          file: stringField(definition, 'file'),
          line: numberField(definition, 'line'),
          endLine: numberField(definition, 'end_line'),
          name: stringField(definition, 'name'),
          kind: numberField(definition, 'kind', -1),
        }),
      )
      const references: SymbolReferenceFile[] = recordArrayField(result, 'references').map(
        (reference) => ({
          file: stringField(reference, 'file'),
          count: numberField(reference, 'count'),
        }),
      )

      return {
        found: booleanField(result, 'found'),
        query: request.symbolQuery,
        symbol: stringField(result, 'symbol'),
        candidates,
        definitions,
        references,
        truncated: references.length >= limit,
      }
    } catch (err) {
      rethrowAbortOrWrap(err, 'REPOGRAPH_KERNEL_ERROR', 'Failed to find symbol references')
    }
  }

  async callHierarchy(
    request: CallHierarchyRequest,
    signal?: AbortSignal,
  ): Promise<CallHierarchyResult> {
    const handle = this.liveHandle()
    signal?.throwIfAborted()
    const direction = request.direction === 'incoming' ? 'incoming' : 'outgoing'
    const depth = clampInteger(request.depth, 1, 6, 3)
    const maxNodes = clampInteger(request.maxNodes, 1, 200, 60)
    const payload = {
      symbol_query: request.symbolQuery,
      direction,
      depth,
      max_nodes: maxNodes,
    }
    try {
      const result = this.expectOk(
        this.kernel.liwenscip_call_hierarchy(handle, JSON.stringify(payload)),
        'call hierarchy',
      )
      signal?.throwIfAborted()
      const root = recordField(result, 'root')
      return {
        found: booleanField(result, 'found'),
        query: stringField(result, 'query', request.symbolQuery),
        direction: stringField(result, 'direction', direction) === 'incoming'
          ? 'incoming'
          : 'outgoing',
        depth: numberField(result, 'depth', depth),
        root: root ? callTreeFrom(root) : null,
      }
    } catch (err) {
      rethrowAbortOrWrap(err, 'REPOGRAPH_KERNEL_ERROR', 'Failed to build call hierarchy')
    }
  }

  async symbolOutline(
    relativePath: string,
    signal?: AbortSignal,
  ): Promise<SymbolOutlineResult> {
    const handle = this.liveHandle()
    signal?.throwIfAborted()
    try {
      const result = this.expectOk(
        this.kernel.liwenscip_outline(handle, relativePath),
        'symbol outline',
      )
      signal?.throwIfAborted()
      return {
        relativePath: stringField(result, 'relative_path', relativePath),
        definitions: recordArrayField(result, 'definitions').map((definition) => ({
          name: stringField(definition, 'name'),
          kind: numberField(definition, 'kind', -1),
          startLine: numberField(definition, 'start_line'),
          endLine: numberField(definition, 'end_line'),
          symbol: stringField(definition, 'symbol'),
        })),
      }
    } catch (err) {
      rethrowAbortOrWrap(err, 'REPOGRAPH_KERNEL_ERROR', `Failed to outline ${relativePath}`)
    }
  }

  async querySubgraph(
    request: SubgraphRequest,
    signal?: AbortSignal,
  ): Promise<SubgraphResult> {
    const handle = this.liveHandle()
    signal?.throwIfAborted()
    const maxNodes = clampInteger(request.maxNodes, 1, 100, 30)
    const payload = {
      focus_files: [...(request.focusFiles ?? [])],
      focus_symbols: [...(request.focusSymbols ?? [])],
      max_nodes: maxNodes,
      enable_idf: request.enableIdf ?? true,
    }
    try {
      const result = this.expectOk(
        this.kernel.liwenscip_subgraph(handle, JSON.stringify(payload)),
        'query subgraph',
      )
      signal?.throwIfAborted()

      const nodes: SubgraphNode[] = recordArrayField(result, 'nodes').map((node) => ({
        id: numberField(node, 'id'),
        path: stringField(node, 'path'),
        score: numberField(node, 'score'),
        isFocus: booleanField(node, 'is_focus'),
      }))
      const edges: SubgraphEdge[] = recordArrayField(result, 'edges').map((edge) => ({
        src: numberField(edge, 'src'),
        dst: numberField(edge, 'dst'),
        weight: numberField(edge, 'weight'),
      }))

      return { nodes, edges, truncated: nodes.length >= maxNodes }
    } catch (err) {
      rethrowAbortOrWrap(err, 'REPOGRAPH_KERNEL_ERROR', 'Failed to query repository subgraph')
    }
  }

  async positionQuery(
    request: PositionQueryRequest,
    signal?: AbortSignal,
  ): Promise<PositionQueryResult> {
    const handle = this.liveHandle()
    signal?.throwIfAborted()
    const payload = {
      operation: request.operation,
      relative_path: request.relativePath,
      line: Math.max(0, Math.trunc(request.line)),
      character: Math.max(0, Math.trunc(request.character)),
    }
    try {
      const result = this.expectOk(
        this.kernel.liwenscip_position_query(handle, JSON.stringify(payload)),
        'position query',
      )
      signal?.throwIfAborted()
      return {
        symbol: stringField(result, 'symbol'),
        locations: recordArrayField(result, 'locations').map((location) => ({
          file: stringField(location, 'file'),
          startLine: numberField(location, 'start_line'),
          startCol: numberField(location, 'start_col'),
          endLine: numberField(location, 'end_line'),
          endCol: numberField(location, 'end_col'),
        })),
        hover: stringField(result, 'hover'),
      }
    } catch (err) {
      rethrowAbortOrWrap(err, 'REPOGRAPH_KERNEL_ERROR', 'Failed to resolve source position')
    }
  }

  async getStatus(signal?: AbortSignal): Promise<BackendStatus> {
    const handle = this.liveHandle()
    signal?.throwIfAborted()
    try {
      const result = this.expectOk(this.kernel.liwenscip_status(handle), 'read status')
      signal?.throwIfAborted()
      return {
        epoch: numberField(result, 'epoch'),
        activeFiles: numberField(result, 'active_files'),
        definedSymbols: numberField(result, 'defined_symbols'),
        totalSourceTokens: numberField(result, 'total_source_tokens'),
        tokenizer: stringField(result, 'tokenizer'),
        files: stringArrayField(result, 'files'),
      }
    } catch (err) {
      rethrowAbortOrWrap(err, 'REPOGRAPH_KERNEL_ERROR', 'Failed to read index status')
    }
  }

  // -------------------------------------------------------------------------
  // Internals
  // -------------------------------------------------------------------------

  private liveHandle(): number {
    if (this.handle === undefined) {
      throw new RepoGraphError(
        'MoonBit session has already been destroyed',
        'REPOGRAPH_KERNEL_ERROR',
      )
    }
    return this.handle
  }

  private parseJson(raw: string, operation: string): Record<string, unknown> {
    let parsed: unknown
    try {
      parsed = JSON.parse(raw)
    } catch (err) {
      throw new RepoGraphError(
        `MoonBit kernel returned malformed JSON while trying to ${operation}`,
        'REPOGRAPH_KERNEL_ERROR',
        { cause: err },
      )
    }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      throw new RepoGraphError(
        `MoonBit kernel returned a non-object response while trying to ${operation}`,
        'REPOGRAPH_KERNEL_ERROR',
      )
    }
    return parsed as Record<string, unknown>
  }

  private expectOk(raw: string, operation: string): Record<string, unknown> {
    const parsed = this.parseJson(raw, operation)
    if (parsed['ok'] !== true) throw kernelFailure(parsed, operation)
    return parsed
  }

  private async currentEpoch(signal?: AbortSignal): Promise<number> {
    const status = await this.getStatus(signal)
    return status.epoch
  }
}

// ---------------------------------------------------------------------------
// Mapping helpers
// ---------------------------------------------------------------------------

function kernelRole(role: FileRole): string {
  switch (role) {
    case 'wbtest':
      return 'whitebox_test'
    case 'test':
      return 'blackbox_test'
    default:
      return 'normal'
  }
}

function kernelFailure(response: Record<string, unknown>, operation: string): RepoGraphError {
  const error = stringField(response, 'error', 'unknown_error')
  if (error === 'file_not_indexed') {
    return new RepoGraphError(
      `File is not indexed (${operation})`,
      'REPOGRAPH_FILE_NOT_INDEXED',
    )
  }
  if (error === 'symbol_not_found') {
    return new RepoGraphError(
      `Symbol was not found in the index (${operation})`,
      'REPOGRAPH_SYMBOL_NOT_FOUND',
    )
  }
  return new RepoGraphError(
    `MoonBit kernel rejected ${operation}: ${error}`,
    'REPOGRAPH_KERNEL_ERROR',
  )
}

function callTreeFrom(record: Record<string, unknown>): CallTreeNode {
  return {
    symbol: stringField(record, 'symbol'),
    callCount: numberField(record, 'call_count'),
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

function booleanField(record: Record<string, unknown>, key: string): boolean {
  return record[key] === true
}

function stringArrayField(record: Record<string, unknown>, key: string): string[] {
  const value = record[key]
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : []
}

function clampInteger(
  value: number | undefined,
  low: number,
  high: number,
  fallback: number,
): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  const integer = Math.trunc(value)
  if (integer < low) return low
  if (integer > high) return high
  return integer
}

/**
 * Encode `[start, end)` bytes as a Latin-1 string without `TextDecoder`
 * (which aliases `latin1` to Windows-1252 and would corrupt 0x80-0x9F bytes).
 */
function toLatin1(bytes: Uint8Array, start: number, end: number): string {
  let chunk = ''
  for (let index = start; index < end; index += 1) {
    chunk += String.fromCharCode(bytes[index] ?? 0)
  }
  return chunk
}
