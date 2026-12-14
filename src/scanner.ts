/**
 * Workspace scanner: discovers `.scip` indexes, MoonBit module/package
 * manifests and `.mbt` / `.mbti` sources without unbounded traversal.
 *
 * The scanner prefers a mounted `ctx.fs` provider and falls back to
 * `node:fs/promises`. All limits (`maxIndexedFiles`, `maxFileBytes`) come from
 * `ServiceConfig`; the `.scip` binary has its own fixed 64 MiB safety cap.
 *
 * @module liwenscip-dsh/scanner
 */

import { lstat, readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import type { ServiceConfig } from './config.js'
import { RepoGraphError } from './errors.js'
import { canonicalizeWorkspaceRoot, validateWorkspaceRelativePath } from './path-guard.js'
import type {
  FileRole,
  MbtiFileContent,
  MoonBitWorkspaceScan,
  PkgManifestContent,
  ScipSource,
  SourceFileContent,
  WorkspaceScan,
} from './types.js'

/** Directories that never belong to a repository index. */
export const IGNORED_DIRECTORIES: ReadonlySet<string> = new Set([
  '.git',
  '_build',
  'target',
  'node_modules',
  '.mooncakes',
  '.liwenscip',
  'dist',
  '.next',
  'vendor',
  'web',
])

/** Hard safety cap for one `.scip` binary (independent of source limits). */
export const MAX_SCIP_BYTES = 64 * 1024 * 1024

const PKG_MANIFESTS = ['moon.pkg', 'moon.pkg.json'] as const
const MOD_MANIFESTS = ['moon.mod', 'moon.mod.json'] as const

/** One filesystem node seen by the scanner. */
export interface WorkspaceNode {
  /** Basename of the node (`''` for the workspace root). */
  name: string
  /** POSIX-style workspace-relative path. */
  relativePath: string
  kind: 'file' | 'directory' | 'other'
  /** Byte size when known. */
  size?: number
  /** Backend-specific handle used by {@link WorkspaceIo.readText}. */
  handle?: unknown
}

/**
 * Filesystem surface used by the scanner. Implementations may be backed by
 * `node:fs/promises` or by the DSH `ctx.fs` service.
 */
export interface WorkspaceIo {
  stat(relativePath: string, signal?: AbortSignal): Promise<WorkspaceNode | undefined>
  list(node: WorkspaceNode, signal?: AbortSignal): Promise<WorkspaceNode[]>
  readText(node: WorkspaceNode, signal?: AbortSignal): Promise<string>
  readBytes(node: WorkspaceNode, signal: AbortSignal | undefined, maxBytes: number): Promise<Uint8Array>
}

/** Options accepted by {@link scanWorkspace}. */
export interface ScanWorkspaceOptions {
  config: ServiceConfig
  signal?: AbortSignal
  /** Optional mounted `ctx.fs` service (duck-typed; never required). */
  fs?: unknown
}

/** One source file read for an incremental rebuild. */
export interface ReadWorkspaceFileResult {
  relativePath: string
  absolutePath: string
  content: string
  size: number
  pkgDir: string
  role: FileRole
}

// ---------------------------------------------------------------------------
// node:fs/promises implementation
// ---------------------------------------------------------------------------

class NodeWorkspaceIo implements WorkspaceIo {
  constructor(private readonly root: string) {}

  async stat(relativePath: string, signal?: AbortSignal): Promise<WorkspaceNode | undefined> {
    signal?.throwIfAborted()
    const absolute = this.absolute(relativePath)
    let info
    try {
      info = await lstat(absolute)
    } catch {
      return undefined
    }
    if (info.isSymbolicLink()) {
      // Symlinks are never followed while scanning: path-guard validates any
      // explicit read, and ignoring links keeps the walk inside the tree.
      return { name: path.posix.basename(relativePath), relativePath, kind: 'other' }
    }
    const kind = info.isFile() ? 'file' : info.isDirectory() ? 'directory' : 'other'
    return { name: path.posix.basename(relativePath), relativePath, kind, size: info.size }
  }

  async list(node: WorkspaceNode, signal?: AbortSignal): Promise<WorkspaceNode[]> {
    signal?.throwIfAborted()
    const entries = await readdir(this.absolute(node.relativePath), { withFileTypes: true })
    entries.sort((left, right) => left.name.localeCompare(right.name))
    return entries.map((entry) => {
      const relativePath = node.relativePath
        ? `${node.relativePath}/${entry.name}`
        : entry.name
      const kind = entry.isFile()
        ? 'file'
        : entry.isDirectory()
          ? 'directory'
          : 'other'
      return { name: entry.name, relativePath, kind }
    })
  }

  async readText(node: WorkspaceNode, signal?: AbortSignal): Promise<string> {
    signal?.throwIfAborted()
    return readFile(this.absolute(node.relativePath), 'utf8')
  }

  async readBytes(
    node: WorkspaceNode,
    signal: AbortSignal | undefined,
    maxBytes: number,
  ): Promise<Uint8Array> {
    signal?.throwIfAborted()
    const buffer = await readFile(this.absolute(node.relativePath))
    if (buffer.byteLength > maxBytes) {
      throw new RepoGraphError(
        `File ${node.relativePath} exceeds the ${maxBytes}-byte limit`,
        'REPOGRAPH_FILE_TOO_LARGE',
      )
    }
    return new Uint8Array(buffer)
  }

  private absolute(relativePath: string): string {
    return path.join(this.root, ...relativePath.split('/'))
  }
}

// ---------------------------------------------------------------------------
// ctx.fs implementation (duck-typed against @deepseek-ai/dsh-fs)
// ---------------------------------------------------------------------------

interface FsDirEntryLike {
  name: string
  type: 'file' | 'directory' | 'other'
  target: unknown
  size?: number
}

interface FsInfoLike {
  type: 'file' | 'directory' | 'other'
  size?: number
}

interface FsProviderLike {
  resolve(
    candidate: string,
    options?: { cwd?: string; signal?: AbortSignal },
  ): Promise<unknown>
  listDir(target: unknown, signal?: AbortSignal): Promise<readonly FsDirEntryLike[]>
  stat(target: unknown, signal?: AbortSignal): Promise<FsInfoLike | undefined>
  readText(target: unknown, signal?: AbortSignal): Promise<string>
  readBytes(
    target: unknown,
    signal: AbortSignal | undefined,
    maxBytes: number,
  ): Promise<Uint8Array>
  contains?(parent: unknown, child: unknown): boolean
}

function isFsProvider(value: unknown): value is FsProviderLike {
  if (typeof value !== 'object' || value === null) return false
  const candidate = value as Record<string, unknown>
  return (
    typeof candidate['resolve'] === 'function' &&
    typeof candidate['listDir'] === 'function' &&
    typeof candidate['stat'] === 'function' &&
    typeof candidate['readText'] === 'function' &&
    typeof candidate['readBytes'] === 'function'
  )
}

class FsServiceWorkspaceIo implements WorkspaceIo {
  constructor(
    private readonly fs: FsProviderLike,
    private readonly root: string,
    private readonly rootTarget: unknown,
  ) {}

  async stat(relativePath: string, signal?: AbortSignal): Promise<WorkspaceNode | undefined> {
    signal?.throwIfAborted()
    try {
      const target = await this.resolve(relativePath, signal)
      const info = await this.fs.stat(target, signal)
      if (!info) return undefined
      return {
        name: path.posix.basename(relativePath),
        relativePath,
        kind: info.type,
        size: info.size,
        handle: target,
      }
    } catch {
      return undefined
    }
  }

  async list(node: WorkspaceNode, signal?: AbortSignal): Promise<WorkspaceNode[]> {
    signal?.throwIfAborted()
    const target = node.handle ?? (await this.resolve(node.relativePath, signal))
    const entries = await this.fs.listDir(target, signal)
    return entries
      .filter((entry) => this.contains(entry.target))
      .map((entry) => ({
        name: entry.name,
        relativePath: node.relativePath ? `${node.relativePath}/${entry.name}` : entry.name,
        kind: entry.type,
        size: entry.size,
        handle: entry.target,
      }))
      .sort((left, right) => left.relativePath.localeCompare(right.relativePath))
  }

  async readText(node: WorkspaceNode, signal?: AbortSignal): Promise<string> {
    signal?.throwIfAborted()
    const target = node.handle ?? (await this.resolve(node.relativePath, signal))
    return this.fs.readText(target, signal)
  }

  async readBytes(
    node: WorkspaceNode,
    signal: AbortSignal | undefined,
    maxBytes: number,
  ): Promise<Uint8Array> {
    signal?.throwIfAborted()
    const target = node.handle ?? (await this.resolve(node.relativePath, signal))
    return this.fs.readBytes(target, signal, maxBytes)
  }

  private async resolve(relativePath: string, signal?: AbortSignal): Promise<unknown> {
    const absolute = path.join(this.root, ...relativePath.split('/'))
    return this.fs.resolve(absolute, { signal })
  }

  private contains(target: unknown): boolean {
    if (!this.fs.contains) return true
    return this.fs.contains(this.rootTarget, target)
  }
}

/**
 * Create the most capable IO adapter available for one workspace.
 *
 * A mounted `ctx.fs` provider is preferred so sandboxed execution worlds are
 * respected; an unusable provider degrades to `node:fs/promises`.
 *
 * @param root - canonical workspace root.
 * @param fsCandidate - value returned by `ctx.get('fs')`.
 * @param signal - cancellation for the probe.
 * @returns an IO adapter rooted at `root`.
 */
export async function createWorkspaceIo(
  root: string,
  fsCandidate?: unknown,
  signal?: AbortSignal,
): Promise<WorkspaceIo> {
  if (isFsProvider(fsCandidate)) {
    try {
      const rootTarget = await fsCandidate.resolve(root, { signal })
      return new FsServiceWorkspaceIo(fsCandidate, root, rootTarget)
    } catch {
      // The mounted provider cannot see this host path (remote sandbox or
      // not-yet-ready service); fall through to the local filesystem.
    }
  }
  return new NodeWorkspaceIo(root)
}

// ---------------------------------------------------------------------------
// Scanner
// ---------------------------------------------------------------------------

interface WalkState {
  pkgManifests: PkgManifestContent[]
  sourceFiles: SourceFileContent[]
  mbtiFiles: MbtiFileContent[]
  warnings: string[]
  truncated: boolean
  count: number
}

/**
 * Scan one workspace for `.scip` indexes and MoonBit project files.
 *
 * @param workspaceRoot - absolute workspace root.
 * @param options - config, cancellation and the optional `ctx.fs` service.
 * @returns a fully-materialized scan ready for a backend session.
 */
export async function scanWorkspace(
  workspaceRoot: string,
  options: ScanWorkspaceOptions,
): Promise<WorkspaceScan> {
  const { config, signal } = options
  signal?.throwIfAborted()

  const canonicalRoot = await canonicalizeWorkspaceRoot(workspaceRoot)
  const io = await createWorkspaceIo(canonicalRoot, options.fs, signal)
  const warnings: string[] = []

  const scipSources = await discoverScipFiles(io, config, signal, warnings)
  const moonbit = config.autoIndexMoonBit
    ? await scanMoonBit(io, canonicalRoot, config, signal, warnings)
    : null

  signal?.throwIfAborted()

  return {
    workspaceRoot: canonicalRoot,
    scipSources,
    moonbit,
    warnings,
    truncated: moonbit?.truncated ?? false,
    discoveredFiles: moonbit
      ? moonbit.sourceFiles.length + moonbit.externalMbtis.length
      : 0,
  }
}

/** Read one source file for `reindexFile`, enforcing all limits. */
export async function readWorkspaceFile(
  workspaceRoot: string,
  relativePath: string,
  options: Omit<ScanWorkspaceOptions, 'fs'> & { fs?: unknown },
): Promise<ReadWorkspaceFileResult> {
  const { config, signal } = options
  const validated = await validateWorkspaceRelativePath(workspaceRoot, relativePath)
  const io = await createWorkspaceIo(workspaceRoot, options.fs, signal)

  const normalized = await io.stat(validated.normalizedRelativePath, signal)
  if (!normalized || normalized.kind !== 'file') {
    throw new RepoGraphError(
      `File is not indexed: ${validated.normalizedRelativePath}`,
      'REPOGRAPH_FILE_NOT_INDEXED',
    )
  }
  if (normalized.size !== undefined && normalized.size > config.maxFileBytes) {
    throw new RepoGraphError(
      `File ${validated.normalizedRelativePath} exceeds the ${config.maxFileBytes}-byte limit`,
      'REPOGRAPH_FILE_TOO_LARGE',
    )
  }

  const content = await io.readText(normalized, signal)
  const size = Buffer.byteLength(content, 'utf8')
  if (size > config.maxFileBytes) {
    throw new RepoGraphError(
      `File ${validated.normalizedRelativePath} exceeds the ${config.maxFileBytes}-byte limit`,
      'REPOGRAPH_FILE_TOO_LARGE',
    )
  }

  return {
    relativePath: validated.normalizedRelativePath,
    absolutePath: validated.absolutePath,
    content,
    size,
    pkgDir: await findOwningPkgDir(io, validated.normalizedRelativePath, signal),
    role: classifyRole(validated.normalizedRelativePath),
  }
}

/** Derive the MoonBit test role from the file suffix. */
export function classifyRole(relativePath: string): FileRole {
  if (relativePath.endsWith('_wbtest.mbt')) return 'wbtest'
  if (relativePath.endsWith('_test.mbt')) return 'test'
  return 'normal'
}

// ---------------------------------------------------------------------------
// Internals
// ---------------------------------------------------------------------------

async function discoverScipFiles(
  io: WorkspaceIo,
  config: ServiceConfig,
  signal: AbortSignal | undefined,
  warnings: string[],
): Promise<ScipSource[]> {
  const seen = new Set<string>()
  const sources: ScipSource[] = []

  for (const candidate of config.scipIndexPaths) {
    signal?.throwIfAborted()
    const normalized = tryNormalizeScipPath(candidate)
    if (!normalized) {
      warnings.push(`Ignoring unsafe scipIndexPaths entry: ${candidate}`)
      continue
    }
    if (seen.has(normalized)) continue
    seen.add(normalized)

    let node: WorkspaceNode | undefined
    try {
      node = await io.stat(normalized, signal)
    } catch (err) {
      warnings.push(`Unable to stat SCIP index ${normalized}: ${describeError(err)}`)
      continue
    }
    if (!node || node.kind !== 'file') continue

    if (node.size !== undefined && node.size > MAX_SCIP_BYTES) {
      warnings.push(
        `SCIP index ${normalized} exceeds the ${MAX_SCIP_BYTES}-byte safety limit`,
      )
      continue
    }

    try {
      const bytes = await io.readBytes(node, signal, MAX_SCIP_BYTES)
      if (bytes.byteLength === 0) {
        warnings.push(`SCIP index ${normalized} is empty`)
        continue
      }
      sources.push({ relativePath: normalized, bytes, size: bytes.byteLength })
    } catch (err) {
      warnings.push(`Unable to read SCIP index ${normalized}: ${describeError(err)}`)
    }
  }

  return sources
}

async function scanMoonBit(
  io: WorkspaceIo,
  root: string,
  config: ServiceConfig,
  signal: AbortSignal | undefined,
  warnings: string[],
): Promise<(MoonBitWorkspaceScan & { truncated: boolean }) | null> {
  const mod = await readModManifest(io, config, signal, warnings)
  if (!mod) {
    // Not a MoonBit module: a `.scip`-only workspace stays SCIP-only.
    return null
  }

  const state: WalkState = {
    pkgManifests: [],
    sourceFiles: [],
    mbtiFiles: [],
    warnings: [],
    truncated: false,
    count: 0,
  }

  await walkDirectory(io, '', '', config, signal, state)

  warnings.push(...state.warnings)

  return {
    projectRootUri: pathToFileURL(root).href,
    modManifestName: mod.name,
    modManifestContent: mod.content,
    pkgManifests: state.pkgManifests,
    externalMbtis: state.mbtiFiles,
    sourceFiles: state.sourceFiles,
    truncated: state.truncated,
  }
}

async function readModManifest(
  io: WorkspaceIo,
  config: ServiceConfig,
  signal: AbortSignal | undefined,
  warnings: string[],
): Promise<{ name: 'moon.mod' | 'moon.mod.json'; content: string } | undefined> {
  for (const name of MOD_MANIFESTS) {
    const node = await io.stat(name, signal)
    if (!node || node.kind !== 'file') continue
    if (node.size !== undefined && node.size > config.maxFileBytes) {
      warnings.push(`Ignoring ${name}: exceeds maxFileBytes`)
      return undefined
    }
    try {
      return { name, content: await io.readText(node, signal) }
    } catch (err) {
      warnings.push(`Unable to read ${name}: ${describeError(err)}`)
      return undefined
    }
  }
  return undefined
}

async function walkDirectory(
  io: WorkspaceIo,
  relativeDir: string,
  inheritedPkgDir: string,
  config: ServiceConfig,
  signal: AbortSignal | undefined,
  state: WalkState,
): Promise<void> {
  if (state.truncated) return
  signal?.throwIfAborted()

  const directory = relativeDir === ''
    ? { name: '', relativePath: '', kind: 'directory' as const }
    : await io.stat(relativeDir, signal)
  if (!directory || directory.kind !== 'directory') return

  let entries: WorkspaceNode[]
  try {
    entries = await io.list(directory, signal)
  } catch (err) {
    state.warnings.push(`Unable to list ${relativeDir || '.'}: ${describeError(err)}`)
    return
  }

  // A directory's own manifest establishes the package scope for its files and
  // for every descendant that does not declare a manifest of its own.
  let pkgDir = inheritedPkgDir
  const manifestName = PKG_MANIFESTS.find((name) =>
    entries.some((entry) => entry.name === name && entry.kind === 'file'),
  )
  if (manifestName) {
    const manifest = entries.find((entry) => entry.name === manifestName)
    if (manifest) {
      const loaded = await readBoundedText(io, manifest, config, signal, state)
      if (loaded !== undefined) {
        pkgDir = relativeDir
        state.pkgManifests.push({
          pkgDir,
          filename: manifestName,
          content: loaded,
        })
      }
    }
  }

  for (const entry of entries) {
    signal?.throwIfAborted()
    if (state.truncated) return

    if (entry.kind === 'directory') {
      if (IGNORED_DIRECTORIES.has(entry.name)) continue
      await walkDirectory(io, entry.relativePath, pkgDir, config, signal, state)
      continue
    }
    if (entry.kind !== 'file') continue

    const isSource = entry.name.endsWith('.mbt')
    const isInterface = entry.name.endsWith('.mbti')
    if (!isSource && !isInterface) continue

    if (state.count >= config.maxIndexedFiles) {
      state.truncated = true
      state.warnings.push(
        `Reached maxIndexedFiles (${config.maxIndexedFiles}); remaining files were skipped`,
      )
      return
    }
    state.count += 1

    const text = await readBoundedText(io, entry, config, signal, state)
    if (text === undefined) continue

    if (isSource) {
      state.sourceFiles.push({
        relativePath: entry.relativePath,
        pkgDir,
        role: classifyRole(entry.relativePath),
        content: text,
      })
    } else {
      state.mbtiFiles.push({
        pkgPath: pkgDir,
        version: '0.1.0',
        content: text,
      })
    }
  }
}

async function readBoundedText(
  io: WorkspaceIo,
  entry: WorkspaceNode,
  config: ServiceConfig,
  signal: AbortSignal | undefined,
  state: WalkState,
): Promise<string | undefined> {
  let size = entry.size
  if (size === undefined) {
    const info = await io.stat(entry.relativePath, signal)
    size = info?.size
  }
  if (size !== undefined && size > config.maxFileBytes) {
    state.warnings.push(
      `Skipping ${entry.relativePath}: exceeds maxFileBytes (${config.maxFileBytes})`,
    )
    return undefined
  }
  try {
    const content = await io.readText(entry, signal)
    if (Buffer.byteLength(content, 'utf8') > config.maxFileBytes) {
      state.warnings.push(
        `Skipping ${entry.relativePath}: exceeds maxFileBytes (${config.maxFileBytes})`,
      )
      return undefined
    }
    return content
  } catch (err) {
    state.warnings.push(`Unable to read ${entry.relativePath}: ${describeError(err)}`)
    return undefined
  }
}

async function findOwningPkgDir(
  io: WorkspaceIo,
  relativePath: string,
  signal?: AbortSignal,
): Promise<string> {
  let directory = path.posix.dirname(relativePath)
  if (directory === '.') directory = ''
  for (;;) {
    for (const manifest of PKG_MANIFESTS) {
      const candidate = directory ? `${directory}/${manifest}` : manifest
      const node = await io.stat(candidate, signal)
      if (node && node.kind === 'file') return directory
    }
    if (directory === '') return ''
    const parent = path.posix.dirname(directory)
    directory = parent === '.' ? '' : parent
  }
}

function tryNormalizeScipPath(candidate: unknown): string | undefined {
  if (typeof candidate !== 'string' || candidate.length === 0 || candidate.includes('\0')) {
    return undefined
  }
  const normalized = candidate.replaceAll('\\', '/')
  if (normalized.startsWith('/') || /^[A-Za-z]:/.test(normalized)) return undefined
  const segments = normalized.split('/').filter((segment) => segment !== '' && segment !== '.')
  if (segments.length === 0 || segments.some((segment) => segment === '..')) return undefined
  return segments.join('/')
}

function describeError(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}
