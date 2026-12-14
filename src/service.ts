/**
 * `ctx.repograph` service: the Core Capability Seam of the bundle.
 *
 * Registers one LRU-bounded pool of workspace sessions, coalesces cold-start
 * indexing through a single-flight promise, serializes all write operations per
 * workspace, validates every path through the sandbox, and releases every
 * MoonBit kernel session when the owning Cordis fiber unloads.
 *
 * @module liwenscip-dsh/service
 */

import { realpathSync } from 'node:fs'
import path from 'node:path'
import { Context, Service } from '@deepseek-ai/cordis'
import { NativeCliBackend } from './backends/native-cli.js'
import { moonBitJsBackend, type MoonBitJsBackend } from './backends/moonbit-js.js'
import {
  ServiceConfig,
  resolveServiceConfig,
} from './config.js'
import {
  RepoGraphError,
  abortErrorFromSignal,
  assertNotDisposed,
  rethrowAbortOrWrap,
} from './errors.js'
import {
  canonicalizeWorkspaceRoot,
  validateWorkspaceRelativePath,
} from './path-guard.js'
import { readWorkspaceFile, scanWorkspace } from './scanner.js'
import type {
  BackendName,
  BackendStatus,
  CallHierarchyRequest,
  CallHierarchyResult,
  PositionQueryRequest,
  PositionQueryResult,
  ReindexFileResult,
  RepoGraphBackend,
  RepoGraphBackendSession,
  RepoGraphFileReindexedEvent,
  RepoGraphIndexedEvent,
  RepoMapRequest,
  RepoMapResult,
  SubgraphRequest,
  SubgraphResult,
  SymbolOutlineResult,
  SymbolRefsRequest,
  SymbolRefsResult,
  WorkspaceScan,
  WorkspaceStatus,
} from './types.js'

/** Cordis plugin name surfaced in fiber diagnostics. */
export const name = 'liwenscip-service'

/** Public configuration schema for the bundle row. */
export const Config = ServiceConfig

/** This service requires no other service; `fs` / `subprocess` stay optional. */
export const inject: string[] = []

interface WorkspaceEntry {
  workspaceRoot: string
  backend: RepoGraphBackend
  session: RepoGraphBackendSession
  status: BackendStatus
  scipSources: string[]
  warnings: string[]
  truncated: boolean
  /** Tail of the serialized write queue for this workspace. */
  writeQueue: Promise<void>
}

interface QuerySignal {
  signal: AbortSignal
  dispose(): void
}

/**
 * Repository-graph engine exposed as `ctx.repograph`.
 */
export default class RepoGraphService extends Service {
  static Config = ServiceConfig
  static inject: string[] = []

  private readonly config: ServiceConfig
  private readonly moonBitBackend: MoonBitJsBackend
  private readonly nativeBackend: NativeCliBackend

  private readonly entries = new Map<string, WorkspaceEntry>()
  private readonly loading = new Map<string, Promise<WorkspaceEntry>>()
  private readonly lifetime = new AbortController()

  private disposed = false
  private lastBackendName: BackendName

  constructor(ctx: Context, config: ServiceConfig) {
    super(ctx, 'repograph')
    this.config = resolveServiceConfig(config)

    const subprocess: unknown = ctx.get('subprocess')

    this.moonBitBackend = moonBitJsBackend
    this.nativeBackend = new NativeCliBackend(this.config, subprocess)
    this.lastBackendName = this.config.backend === 'native-cli' ? 'native-cli' : 'moonbit-js'

    // HMR-safe teardown: Cordis runs this disposer (LIFO) when the fiber
    // unloads, releasing every kernel session and aborting in-flight work.
    ctx.effect(() => () => {
      this.disposeInternal()
    })
  }

  /** Backend currently serving new workspaces. */
  get backendName(): BackendName {
    return this.lastBackendName
  }

  // -------------------------------------------------------------------------
  // Lifecycle helpers
  // -------------------------------------------------------------------------

  /** Public, idempotent disposal useful for tests and explicit teardown. */
  dispose(): void {
    this.disposeInternal()
  }

  private disposeInternal(): void {
    if (this.disposed) return
    this.disposed = true
    this.lifetime.abort(
      new RepoGraphError(
        'liwenSCIP RepoGraphService has been disposed',
        'REPOGRAPH_DISPOSED',
      ),
    )

    for (const entry of this.entries.values()) {
      this.destroyEntry(entry)
    }
    this.entries.clear()

    // Sessions still being created observe `disposed` after `createSession`
    // and release themselves; swallow their eventual rejection here.
    for (const pending of this.loading.values()) {
      pending.catch(() => undefined)
    }
    this.loading.clear()
  }

  private destroyEntry(entry: WorkspaceEntry): void {
    try {
      entry.backend.destroySession(entry.session)
    } catch {
      // Eviction and disposal must never throw.
    }
  }

  private assertActive(operation: string): void {
    assertNotDisposed(this.disposed, operation)
  }

  private fsCandidate(): unknown {
    return this.ctx.get('fs')
  }

  // -------------------------------------------------------------------------
  // Public service API
  // -------------------------------------------------------------------------

  /** Index a workspace on first use and return its current status. */
  async ensureIndexed(workspaceRoot: string, signal?: AbortSignal): Promise<WorkspaceStatus> {
    this.assertActive('index a workspace')
    const entry = await this.ensureEntry(workspaceRoot, signal)
    return this.toStatus(entry)
  }

  /** Force a full rescan + rebuild of an already-loaded workspace. */
  async reindexWorkspace(
    workspaceRoot: string,
    signal?: AbortSignal,
  ): Promise<WorkspaceStatus> {
    this.assertActive('reindex a workspace')
    const canonical = await canonicalizeWorkspaceRoot(workspaceRoot)
    const existing = this.entries.get(canonical)
    if (!existing) {
      // A cold workspace is already fully indexed by this call.
      const entry = await this.ensureEntry(canonical, signal)
      return this.toStatus(entry)
    }

    return this.enqueueWrite(existing, async (writeSignal) => {
      const scan = await scanWorkspace(canonical, {
        config: this.config,
        signal: writeSignal,
        fs: this.fsCandidate(),
      })
      this.assertActive('reindex a workspace')

      const loaded = new Set<string>()
      for (const source of scan.scipSources) {
        await existing.session.loadScip(source.relativePath, source.bytes, writeSignal)
        loaded.add(source.relativePath)
      }

      if (scan.moonbit) {
        await existing.session.indexWorkspace(scan, writeSignal)
        if (loaded.size > 0) {
          for (const file of scan.moonbit.sourceFiles) {
            await existing.session.registerSource(file.relativePath, file.content, writeSignal)
          }
        }
      }

      existing.status = await existing.session.getStatus(writeSignal)
      existing.scipSources = [...loaded]
      existing.warnings = [...scan.warnings]
      existing.truncated = scan.truncated
      this.emitIndexed(existing)
      return this.toStatus(existing)
    }, signal)
  }

  /** Incrementally rebuild one file from its current on-disk content. */
  async reindexFile(
    workspaceRoot: string,
    relativePath: string,
    signal?: AbortSignal,
  ): Promise<ReindexFileResult> {
    this.assertActive('reindex a file')
    const canonical = await canonicalizeWorkspaceRoot(workspaceRoot)
    const validated = await validateWorkspaceRelativePath(canonical, relativePath)
    const entry = await this.ensureEntry(canonical, signal)

    return this.enqueueWrite(entry, async (writeSignal) => {
      const file = await readWorkspaceFile(canonical, validated.normalizedRelativePath, {
        config: this.config,
        signal: writeSignal,
        fs: this.fsCandidate(),
      })
      const result = await entry.session.reindexFile(
        {
          relativePath: file.relativePath,
          pkgDir: file.pkgDir,
          role: file.role,
          content: file.content,
        },
        writeSignal,
      )
      entry.status = await entry.session.getStatus(writeSignal)
      this.assertActive('reindex a file')

      const payload: RepoGraphFileReindexedEvent = {
        workspaceRoot: entry.workspaceRoot,
        relativePath: result.relativePath,
        epoch: result.epoch,
        occurrences: result.occurrences,
        warnings: result.warnings,
      }
      this.emitFileReindexed(payload)
      return result
    }, signal)
  }

  /** Build a token-budgeted repository map. */
  async buildRepoMap(
    workspaceRoot: string,
    input: RepoMapRequest,
    signal?: AbortSignal,
  ): Promise<RepoMapResult> {
    const entry = await this.ensureEntry(workspaceRoot, signal)
    const request: RepoMapRequest = {
      ...input,
      maxTokens: input.maxTokens ?? this.config.defaultMaxTokens,
    }
    return this.runQuery(entry, (querySignal) => entry.session.buildRepoMap(request, querySignal), signal)
  }

  /** Look up definitions, references and related implementations of a symbol. */
  async findSymbolRefs(
    workspaceRoot: string,
    input: SymbolRefsRequest,
    signal?: AbortSignal,
  ): Promise<SymbolRefsResult> {
    const entry = await this.ensureEntry(workspaceRoot, signal)
    return this.runQuery(
      entry,
      (querySignal) => entry.session.findSymbolRefs(input, querySignal),
      signal,
    )
  }

  /** Traverse the incoming or outgoing call graph of a symbol. */
  async callHierarchy(
    workspaceRoot: string,
    input: CallHierarchyRequest,
    signal?: AbortSignal,
  ): Promise<CallHierarchyResult> {
    const entry = await this.ensureEntry(workspaceRoot, signal)
    return this.runQuery(
      entry,
      (querySignal) => entry.session.callHierarchy(input, querySignal),
      signal,
    )
  }

  /** List the symbols defined by one indexed file. */
  async symbolOutline(
    workspaceRoot: string,
    relativePath: string,
    signal?: AbortSignal,
  ): Promise<SymbolOutlineResult> {
    this.assertActive('outline a file')
    const canonical = await canonicalizeWorkspaceRoot(workspaceRoot)
    const validated = await validateWorkspaceRelativePath(canonical, relativePath)
    const entry = await this.ensureEntry(canonical, signal)
    return this.runQuery(
      entry,
      (querySignal) => entry.session.symbolOutline(validated.normalizedRelativePath, querySignal),
      signal,
    )
  }

  /** Extract the PPR dependency subgraph around focus files / symbols. */
  async querySubgraph(
    workspaceRoot: string,
    input: SubgraphRequest,
    signal?: AbortSignal,
  ): Promise<SubgraphResult> {
    const entry = await this.ensureEntry(workspaceRoot, signal)
    return this.runQuery(
      entry,
      (querySignal) => entry.session.querySubgraph(input, querySignal),
      signal,
    )
  }

  /** SCIP-backed definition / reference / hover lookup (LSP bridge seam). */
  async positionQuery(
    workspaceRoot: string,
    input: PositionQueryRequest,
    signal?: AbortSignal,
  ): Promise<PositionQueryResult> {
    this.assertActive('resolve a position')
    const canonical = await canonicalizeWorkspaceRoot(workspaceRoot)
    const validated = await validateWorkspaceRelativePath(canonical, input.relativePath)
    const entry = await this.ensureEntry(canonical, signal)
    const request: PositionQueryRequest = {
      ...input,
      relativePath: validated.normalizedRelativePath,
    }
    return this.runQuery(
      entry,
      (querySignal) => entry.session.positionQuery(request, querySignal),
      signal,
    )
  }

  /** Read live index counters from the backend. */
  async getStatus(workspaceRoot: string, signal?: AbortSignal): Promise<WorkspaceStatus> {
    const entry = await this.ensureEntry(workspaceRoot, signal)
    const status = await this.runQuery(
      entry,
      (querySignal) => entry.session.getStatus(querySignal),
      signal,
    )
    entry.status = status
    return this.toStatus(entry)
  }

  /**
   * Synchronously report whether a workspace is already loaded and indexed.
   *
   * Used by the incremental-sync hook to avoid cold-indexing an unrelated
   * workspace merely because a tool edited a file inside it. Performs no I/O
   * beyond a best-effort `realpathSync` of the caller-supplied root.
   *
   * @param workspaceRoot - absolute (or resolvable) workspace root.
   * @returns true when an LRU entry exists for the canonical root.
   */
  hasWorkspace(workspaceRoot: string): boolean {
    if (typeof workspaceRoot !== 'string' || workspaceRoot.trim() === '') return false
    if (this.entries.has(workspaceRoot)) return true

    let target = path.resolve(workspaceRoot)
    try {
      target = realpathSync(target)
    } catch {
      // Keep the lexical path when the directory no longer exists.
    }
    if (this.entries.has(target)) return true

    for (const key of this.entries.keys()) {
      if (path.resolve(key) === target) return true
    }
    return false
  }

  /** Evict one workspace immediately (best-effort, synchronous). */
  evictWorkspace(workspaceRoot: string): void {
    let target = path.resolve(workspaceRoot)
    try {
      target = realpathSync(target)
    } catch {
      // Keep the lexical path when the directory no longer exists.
    }
    for (const [key, entry] of this.entries) {
      if (key === workspaceRoot || key === target || path.resolve(key) === target) {
        this.entries.delete(key)
        this.destroyEntry(entry)
        this.emitEvicted(key)
        return
      }
    }
  }

  // -------------------------------------------------------------------------
  // Entry lifecycle
  // -------------------------------------------------------------------------

  private async ensureEntry(
    workspaceRoot: string,
    signal?: AbortSignal,
  ): Promise<WorkspaceEntry> {
    this.assertActive('load a workspace')
    const canonical = await canonicalizeWorkspaceRoot(workspaceRoot)
    signal?.throwIfAborted()

    const cached = this.entries.get(canonical)
    if (cached) {
      this.touch(canonical, cached)
      return cached
    }

    let pending = this.loading.get(canonical)
    if (!pending) {
      pending = this.loadWorkspace(canonical).finally(() => {
        this.loading.delete(canonical)
      })
      this.loading.set(canonical, pending)
    }

    // A caller's cancellation must not cancel the shared cold-start work.
    return awaitWithAbort(pending, signal)
  }

  private touch(key: string, entry: WorkspaceEntry): void {
    this.entries.delete(key)
    this.entries.set(key, entry)
  }

  private async loadWorkspace(canonical: string): Promise<WorkspaceEntry> {
    const lifetime = this.lifetime.signal
    this.assertActive('load a workspace')

    let scan: WorkspaceScan
    try {
      scan = await scanWorkspace(canonical, {
        config: this.config,
        signal: lifetime,
        fs: this.fsCandidate(),
      })
    } catch (err) {
      rethrowAbortOrWrap(err, 'REPOGRAPH_KERNEL_ERROR', `Failed to scan ${canonical}`)
    }

    this.assertActive('load a workspace')
    const backend = this.selectBackend(scan)

    let session: RepoGraphBackendSession | undefined
    try {
      session = await backend.createSession(canonical, lifetime)
      if (this.disposed) {
        backend.destroySession(session)
        throw new RepoGraphError(
          'liwenSCIP RepoGraphService has been disposed',
          'REPOGRAPH_DISPOSED',
        )
      }

      for (const source of scan.scipSources) {
        await session.loadScip(source.relativePath, source.bytes, lifetime)
      }

      if (scan.moonbit) {
        await session.indexWorkspace(scan, lifetime)
        // With a SCIP index present, exact source text upgrades RepoMap
        // signature slices from inferred shapes to real lines.
        if (scan.scipSources.length > 0) {
          for (const file of scan.moonbit.sourceFiles) {
            await session.registerSource(file.relativePath, file.content, lifetime)
          }
        }
      }

      const status = await session.getStatus(lifetime)
      this.assertActive('load a workspace')

      const entry: WorkspaceEntry = {
        workspaceRoot: canonical,
        backend,
        session,
        status,
        scipSources: scan.scipSources.map((source) => source.relativePath),
        warnings: [...scan.warnings],
        truncated: scan.truncated,
        writeQueue: Promise.resolve(),
      }

      this.entries.set(canonical, entry)
      this.lastBackendName = backend.name
      this.evictOverflow()
      this.emitIndexed(entry)
      return entry
    } catch (err) {
      if (session) backend.destroySession(session)
      if (this.disposed) {
        throw new RepoGraphError(
          'liwenSCIP RepoGraphService has been disposed',
          'REPOGRAPH_DISPOSED',
        )
      }
      rethrowAbortOrWrap(err, 'REPOGRAPH_KERNEL_ERROR', `Failed to index ${canonical}`)
    }
  }

  private evictOverflow(): void {
    while (this.entries.size > this.config.maxWorkspaces) {
      const oldest = this.entries.keys().next()
      if (oldest.done) return
      const entry = this.entries.get(oldest.value)
      this.entries.delete(oldest.value)
      if (entry) this.destroyEntry(entry)
      this.emitEvicted(oldest.value)
    }
  }

  private selectBackend(scan: WorkspaceScan): RepoGraphBackend {
    if (this.config.backend === 'moonbit-js') return this.moonBitBackend

    if (this.config.backend === 'native-cli') {
      if (!this.nativeBackend.isAvailable()) {
        throw new RepoGraphError(
          `Native liwenscip CLI is unavailable: ${this.config.nativeCliPath ?? '(nativeCliPath not configured)'}`,
          'REPOGRAPH_BACKEND_UNAVAILABLE',
        )
      }
      return this.nativeBackend
    }

    if (this.config.nativeCliPath && this.nativeBackend.isAvailable()) {
      const files = scan.moonbit?.sourceFiles.length ?? 0
      if (files > this.config.nativeThresholdFiles) return this.nativeBackend
    }
    return this.moonBitBackend
  }

  // -------------------------------------------------------------------------
  // Query / write execution
  // -------------------------------------------------------------------------

  private async runQuery<T>(
    entry: WorkspaceEntry,
    task: (signal: AbortSignal) => Promise<T>,
    signal?: AbortSignal,
  ): Promise<T> {
    this.assertActive('query a workspace')
    const scoped = this.createQuerySignal(signal)
    try {
      const result = await task(scoped.signal)
      this.assertActive('query a workspace')
      return result
    } catch (err) {
      if (this.disposed) throw this.disposedError()
      rethrowAbortOrWrap(
        err,
        'REPOGRAPH_KERNEL_ERROR',
        `RepoGraph query on ${entry.workspaceRoot} failed`,
      )
    } finally {
      scoped.dispose()
    }
  }

  private enqueueWrite<T>(
    entry: WorkspaceEntry,
    task: (signal: AbortSignal) => Promise<T>,
    signal?: AbortSignal,
  ): Promise<T> {
    const run = async (): Promise<T> => {
      this.assertActive('write to a workspace')
      signal?.throwIfAborted()
      const scoped = this.combineWithLifetime(signal)
      try {
        const result = await task(scoped.signal)
        this.assertActive('write to a workspace')
        return result
      } catch (err) {
        if (this.disposed) throw this.disposedError()
        rethrowAbortOrWrap(
          err,
          'REPOGRAPH_KERNEL_ERROR',
          `RepoGraph write on ${entry.workspaceRoot} failed`,
        )
      } finally {
        scoped.dispose()
      }
    }

    const next = entry.writeQueue.then(run, run)
    entry.writeQueue = next.then(() => undefined, () => undefined)
    return awaitWithAbort(next, signal)
  }

  private createQuerySignal(signal?: AbortSignal): QuerySignal {
    const controller = new AbortController()
    const removers: (() => void)[] = []

    const link = (source: AbortSignal | undefined): void => {
      if (!source) return
      if (source.aborted) {
        controller.abort(source.reason)
        return
      }
      const onAbort = () => controller.abort(source.reason)
      source.addEventListener('abort', onAbort, { once: true })
      removers.push(() => source.removeEventListener('abort', onAbort))
    }

    link(this.lifetime.signal)
    link(signal)

    const timer = setTimeout(() => {
      controller.abort(
        new Error(`RepoGraph query exceeded ${this.config.queryTimeoutMs} ms`),
      )
    }, this.config.queryTimeoutMs)
    timer.unref?.()

    const removeTimer = (): void => clearTimeout(timer)
    if (controller.signal.aborted) {
      removeTimer()
    } else {
      controller.signal.addEventListener('abort', removeTimer, { once: true })
    }

    return {
      signal: controller.signal,
      dispose: () => {
        removeTimer()
        for (const remove of removers) remove()
      },
    }
  }

  private combineWithLifetime(signal?: AbortSignal): QuerySignal {
    if (!signal || this.lifetime.signal.aborted) {
      return { signal: this.lifetime.signal, dispose: () => undefined }
    }

    const controller = new AbortController()
    const removers: (() => void)[] = []

    const link = (source: AbortSignal): void => {
      if (source.aborted) {
        controller.abort(source.reason)
        return
      }
      const onAbort = () => controller.abort(source.reason)
      source.addEventListener('abort', onAbort, { once: true })
      removers.push(() => source.removeEventListener('abort', onAbort))
    }

    link(this.lifetime.signal)
    link(signal)

    return {
      signal: controller.signal,
      dispose: () => {
        for (const remove of removers) remove()
      },
    }
  }

  private toStatus(entry: WorkspaceEntry): WorkspaceStatus {
    return {
      workspaceRoot: entry.workspaceRoot,
      backend: entry.backend.name,
      epoch: entry.status.epoch,
      activeFiles: entry.status.activeFiles,
      definedSymbols: entry.status.definedSymbols,
      totalSourceTokens: entry.status.totalSourceTokens,
      tokenizer: entry.status.tokenizer,
      files: [...entry.status.files],
      scipSources: [...entry.scipSources],
      warnings: [...entry.warnings],
      truncated: entry.truncated,
    }
  }

  private emitIndexed(entry: WorkspaceEntry): void {
    const payload: RepoGraphIndexedEvent = {
      workspaceRoot: entry.workspaceRoot,
      backend: entry.backend.name,
      epoch: entry.status.epoch,
      activeFiles: entry.status.activeFiles,
      definedSymbols: entry.status.definedSymbols,
      scipSources: [...entry.scipSources],
    }
    try {
      this.ctx.emit('repograph/indexed', payload)
    } catch (err) {
      this.warn('repograph/indexed listener failed', err)
    }
  }

  private emitFileReindexed(payload: RepoGraphFileReindexedEvent): void {
    try {
      this.ctx.emit('repograph/file-reindexed', payload)
    } catch (err) {
      this.warn('repograph/file-reindexed listener failed', err)
    }
  }

  private emitEvicted(workspaceRoot: string): void {
    try {
      this.ctx.emit('repograph/workspace-evicted', { workspaceRoot })
    } catch (err) {
      this.warn('repograph/workspace-evicted listener failed', err)
    }
  }

  private warn(message: string, err: unknown): void {
    try {
      this.ctx.logger('liwenscip-dsh').warn(message, err)
    } catch {
      // Logging must never break index maintenance.
    }
  }

  private disposedError(): RepoGraphError {
    return new RepoGraphError(
      'liwenSCIP RepoGraphService has been disposed',
      'REPOGRAPH_DISPOSED',
    )
  }
}

/**
 * Await `promise` while letting a caller abort its own wait.
 *
 * The shared promise keeps running so single-flight watermarking is preserved.
 *
 * @param promise - shared work whose result is awaited.
 * @param signal - optional caller cancellation.
 * @returns the promise result.
 */
function awaitWithAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise
  if (signal.aborted) return Promise.reject(abortErrorFromSignal(signal))

  return new Promise<T>((resolve, reject) => {
    const onAbort = (): void => {
      cleanup()
      reject(abortErrorFromSignal(signal))
    }
    const cleanup = (): void => {
      signal.removeEventListener('abort', onAbort)
    }
    signal.addEventListener('abort', onAbort, { once: true })
    promise.then(
      (value) => {
        cleanup()
        resolve(value)
      },
      (error: unknown) => {
        cleanup()
        reject(error)
      },
    )
  })
}
