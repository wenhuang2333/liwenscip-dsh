/**
 * Domain types shared by the repository-graph service, its swappable backends
 * and the Stage 3 consumers (tools, hooks, commands, prompt, skill and LSP).
 *
 * The shapes mirror the MoonBit kernel JSON contract one-to-one; the backends
 * own the snake_case ↔ camelCase translation so every consumer sees canonical
 * JavaScript values.
 *
 * @module liwenscip-dsh/types
 */

import type RepoGraphService from './service.js'

/** Backend identifier surfaced in status payloads. */
export type BackendName = 'moonbit-js' | 'native-cli'

/** Configured backend selector; `auto` chooses per workspace. */
export type BackendMode = 'auto' | BackendName

/** MoonBit test role understood by the AST indexer. */
export type FileRole = 'normal' | 'wbtest' | 'test'

// ---------------------------------------------------------------------------
// Scan inputs
// ---------------------------------------------------------------------------

/** One `.mbt` source file read from the workspace. */
export interface SourceFileContent {
  /** POSIX-style path relative to the workspace root. */
  relativePath: string
  /** Directory that owns the nearest `moon.pkg` / `moon.pkg.json`. */
  pkgDir: string
  /** MoonBit test classification derived from the file suffix. */
  role: FileRole
  /** UTF-8 source text. */
  content: string
}

/** One `moon.pkg` / `moon.pkg.json` manifest. */
export interface PkgManifestContent {
  pkgDir: string
  filename: 'moon.pkg' | 'moon.pkg.json'
  content: string
}

/** One `.mbti` interface contract. */
export interface MbtiFileContent {
  /** Package path used by the indexer to scope imported signatures. */
  pkgPath: string
  version: string
  content: string
}

/** One discovered `.scip` binary already read into memory. */
export interface ScipSource {
  /** POSIX-style path relative to the workspace root. */
  relativePath: string
  /** Raw `.scip` bytes. */
  bytes: Uint8Array
  /** Byte length of {@link bytes}. */
  size: number
}

/** MoonBit portion of a workspace scan. */
export interface MoonBitWorkspaceScan {
  projectRootUri: string
  modManifestName: 'moon.mod' | 'moon.mod.json'
  modManifestContent: string
  pkgManifests: PkgManifestContent[]
  externalMbtis: MbtiFileContent[]
  sourceFiles: SourceFileContent[]
}

/** Result of {@link scanWorkspace}. */
export interface WorkspaceScan {
  /** Canonical absolute workspace root. */
  workspaceRoot: string
  /** Existing `.scip` files discovered under `config.scipIndexPaths`. */
  scipSources: ScipSource[]
  /** MoonBit scan, or `null` when the workspace is not a MoonBit module. */
  moonbit: MoonBitWorkspaceScan | null
  /** Non-fatal issues collected while scanning. */
  warnings: string[]
  /** True when `maxIndexedFiles` stopped the walk early. */
  truncated: boolean
  /** Number of `.mbt` + `.mbti` files discovered before truncation. */
  discoveredFiles: number
}

// ---------------------------------------------------------------------------
// RepoMap
// ---------------------------------------------------------------------------

/** Input to the token-budgeted RepoMap compiler. */
export interface RepoMapRequest {
  /** Workspace-relative files seeding the PPR walk. */
  focusFiles?: string[]
  /** Symbol names / query strings seeding the PPR walk. */
  focusSymbols?: string[]
  /** Token budget; the backends clamp it to `[256, 32768]`. */
  maxTokens?: number
  /** Enable cross-file IDF edge denoising (default `true`). */
  enableIdf?: boolean
  /** Exclude focus files from the rendered map (default `true`). */
  excludeFocus?: boolean
  /** Render 1-based line numbers on signature lines (default `true`). */
  showLineNumbers?: boolean
}

/** Token-budgeted repository map. */
export interface RepoMapResult {
  usedTokens: number
  budgetTokens: number
  compressionRatio: number
  selectedFiles: string[]
  content: string
}

// ---------------------------------------------------------------------------
// Symbol references
// ---------------------------------------------------------------------------

/** Input to `findSymbolRefs`. */
export interface SymbolRefsRequest {
  symbolQuery: string
  includeRelatedImpls?: boolean
  limit?: number
}

/** One ranked symbol candidate returned by fuzzy search. */
export interface SymbolCandidate {
  symbol: string
  name: string
  /** Numeric SCIP symbol kind. */
  kind: number
}

/** One definition site (1-based lines, matching the kernel contract). */
export interface SymbolDefinition {
  file: string
  line: number
  endLine: number
  name: string
  /** Numeric SCIP symbol kind. */
  kind: number
}

/** Per-file reference aggregate. */
export interface SymbolReferenceFile {
  file: string
  count: number
}

/** Result of `findSymbolRefs`. */
export interface SymbolRefsResult {
  found: boolean
  query: string
  symbol: string
  candidates: SymbolCandidate[]
  definitions: SymbolDefinition[]
  references: SymbolReferenceFile[]
  /** True when `references` reached the requested `limit`. */
  truncated: boolean
}

// ---------------------------------------------------------------------------
// Call hierarchy
// ---------------------------------------------------------------------------

/** Traversal direction for the call hierarchy. */
export type CallDirection = 'outgoing' | 'incoming'

/** Input to `callHierarchy`. */
export interface CallHierarchyRequest {
  symbolQuery: string
  direction?: CallDirection
  /** Maximum traversal depth, clamped to `[1, 6]`. */
  depth?: number
  /** Maximum node count, clamped to `[1, 200]`. */
  maxNodes?: number
}

/** One node of the call tree. */
export interface CallTreeNode {
  symbol: string
  callCount: number
  children: CallTreeNode[]
}

/** Result of `callHierarchy`. */
export interface CallHierarchyResult {
  found: boolean
  query: string
  direction: CallDirection
  depth: number
  root: CallTreeNode | null
}

// ---------------------------------------------------------------------------
// Outline
// ---------------------------------------------------------------------------

/** One definition in a file outline (1-based lines). */
export interface OutlineItem {
  name: string
  /** Numeric SCIP symbol kind. */
  kind: number
  startLine: number
  endLine: number
  symbol: string
}

/** Result of `symbolOutline`. */
export interface SymbolOutlineResult {
  relativePath: string
  definitions: OutlineItem[]
}

// ---------------------------------------------------------------------------
// Subgraph
// ---------------------------------------------------------------------------

/** Input to `querySubgraph`. */
export interface SubgraphRequest {
  focusFiles?: string[]
  focusSymbols?: string[]
  /** Maximum file nodes, clamped to `[1, 100]`. */
  maxNodes?: number
  enableIdf?: boolean
}

/** One weighted file node of the PPR subgraph. */
export interface SubgraphNode {
  id: number
  path: string
  score: number
  isFocus: boolean
}

/** One weighted file-to-file edge of the PPR subgraph. */
export interface SubgraphEdge {
  src: number
  dst: number
  weight: number
}

/** Result of `querySubgraph`. */
export interface SubgraphResult {
  nodes: SubgraphNode[]
  edges: SubgraphEdge[]
  /** True when `nodes` reached the requested `maxNodes`. */
  truncated: boolean
}

// ---------------------------------------------------------------------------
// Position query (optional LSP bridge)
// ---------------------------------------------------------------------------

/** Operations supported by the SCIP-backed position lookup. */
export type PositionQueryOperation =
  | 'goToDefinition'
  | 'findReferences'
  | 'goToImplementation'
  | 'hover'

/** Input to `positionQuery`; line/character are 0-based like LSP. */
export interface PositionQueryRequest {
  operation: PositionQueryOperation
  relativePath: string
  line: number
  character: number
}

/** One source location returned by a position query (0-based columns). */
export interface PositionLocation {
  file: string
  startLine: number
  startCol: number
  endLine: number
  endCol: number
}

/** Result of `positionQuery`. */
export interface PositionQueryResult {
  symbol: string
  locations: PositionLocation[]
  hover: string
}

// ---------------------------------------------------------------------------
// Status and maintenance results
// ---------------------------------------------------------------------------

/** Backend-owned index counters. */
export interface BackendStatus {
  epoch: number
  activeFiles: number
  definedSymbols: number
  totalSourceTokens: number
  tokenizer: string
  /** Indexed workspace-relative file paths. */
  files: string[]
}

/** Full workspace status surfaced by `ctx.repograph`. */
export interface WorkspaceStatus extends BackendStatus {
  workspaceRoot: string
  backend: BackendName
  /** Workspace-relative `.scip` files loaded into the session. */
  scipSources: string[]
  /** Non-fatal scan / index warnings. */
  warnings: string[]
  /** True when `maxIndexedFiles` truncated the scan. */
  truncated: boolean
}

/** Result of a single-file incremental rebuild. */
export interface ReindexFileResult {
  relativePath: string
  /** `reindexed` for AST rebuilds, `source-registered` when only source text changed. */
  status: 'reindexed' | 'source-registered'
  epoch: number
  occurrences: number
  warnings: number
}

/** Result of removing a file from the live index. */
export interface RemoveFileResult {
  relativePath: string
  removed: boolean
  epoch: number
}

/** Result of loading one `.scip` binary. */
export interface ScipLoadResult {
  relativePath: string
  documents: number
  externalSymbols: number
  activeFiles: number
  definedSymbols: number
  epoch: number
}

/** Result of a full workspace (re)index. */
export interface WorkspaceIndexResult {
  activeFiles: number
  definedSymbols: number
  epoch: number
  warnings: number
}

// ---------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------

/** Payload of `repograph/indexed`. */
export interface RepoGraphIndexedEvent {
  workspaceRoot: string
  backend: BackendName
  epoch: number
  activeFiles: number
  definedSymbols: number
  scipSources: string[]
}

/** Payload of `repograph/file-reindexed`. */
export interface RepoGraphFileReindexedEvent {
  workspaceRoot: string
  relativePath: string
  epoch: number
  occurrences: number
  warnings: number
}

/** Payload of `repograph/workspace-evicted`. */
export interface RepoGraphWorkspaceEvictedEvent {
  workspaceRoot: string
}

// ---------------------------------------------------------------------------
// Backend seam
// ---------------------------------------------------------------------------

/**
 * One live index session bound to a single canonical workspace root.
 *
 * Implementations are created through {@link RepoGraphBackend.createSession}
 * and destroyed with {@link RepoGraphBackend.destroySession}. Read methods are
 * side-effect free; write methods (`indexWorkspace`, `reindexFile`,
 * `removeFile`, `registerSource`) are serialized by the service.
 */
export interface RepoGraphBackendSession {
  readonly workspaceRoot: string
  /** Workspace-relative `.scip` files loaded into this session. */
  readonly scipSources: readonly string[]
  loadScip(relativePath: string, bytes: Uint8Array, signal?: AbortSignal): Promise<ScipLoadResult>
  indexWorkspace(scan: WorkspaceScan, signal?: AbortSignal): Promise<WorkspaceIndexResult>
  reindexFile(file: SourceFileContent, signal?: AbortSignal): Promise<ReindexFileResult>
  removeFile(relativePath: string, signal?: AbortSignal): Promise<RemoveFileResult>
  registerSource(relativePath: string, content: string, signal?: AbortSignal): Promise<boolean>
  buildRepoMap(request: RepoMapRequest, signal?: AbortSignal): Promise<RepoMapResult>
  findSymbolRefs(request: SymbolRefsRequest, signal?: AbortSignal): Promise<SymbolRefsResult>
  callHierarchy(request: CallHierarchyRequest, signal?: AbortSignal): Promise<CallHierarchyResult>
  symbolOutline(relativePath: string, signal?: AbortSignal): Promise<SymbolOutlineResult>
  querySubgraph(request: SubgraphRequest, signal?: AbortSignal): Promise<SubgraphResult>
  positionQuery(request: PositionQueryRequest, signal?: AbortSignal): Promise<PositionQueryResult>
  getStatus(signal?: AbortSignal): Promise<BackendStatus>
  /** Release every native resource owned by this session. Idempotent. */
  dispose(): void
}

/**
 * Swappable capability provider (Service Provider role of the Cordis seam).
 *
 * A backend owns the session lifecycle but no workspace policy: LRU caching,
 * single-flight initialization, write serialization and path validation stay
 * in {@link RepoGraphService}.
 */
export interface RepoGraphBackend {
  readonly name: BackendName
  createSession(workspaceRoot: string, signal?: AbortSignal): Promise<RepoGraphBackendSession>
  destroySession(session: RepoGraphBackendSession, signal?: AbortSignal): void
}

// ---------------------------------------------------------------------------
// Cordis augmentation
// ---------------------------------------------------------------------------

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Repository semantic-graph service registered by `liwenscip-dsh/service`. */
    repograph: RepoGraphService
  }

  interface Events {
    /** A workspace finished (re)indexing. */
    'repograph/indexed'(event: RepoGraphIndexedEvent): void
    /** A single file finished an incremental rebuild. */
    'repograph/file-reindexed'(event: RepoGraphFileReindexedEvent): void
    /** A workspace was evicted from the bounded LRU pool. */
    'repograph/workspace-evicted'(event: RepoGraphWorkspaceEvictedEvent): void
  }
}
