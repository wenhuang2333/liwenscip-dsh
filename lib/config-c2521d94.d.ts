import z from "@deepseek-ai/schemastery";
import { Context, Service } from "@deepseek-ai/cordis";
/** Cordis plugin name surfaced in fiber diagnostics. */
declare const name = "liwenscip-service";
/** Public configuration schema for the bundle row. */
declare const Config: import("@deepseek-ai/schemastery").default<ServiceConfig>;
/** This service requires no other service; `fs` / `subprocess` stay optional. */
declare const inject: string[];
/**
 * Repository-graph engine exposed as `ctx.repograph`.
 */
declare class RepoGraphService extends Service {
  static Config: import("@deepseek-ai/schemastery").default<ServiceConfig>;
  static inject: string[];
  private readonly config;
  private readonly moonBitBackend;
  private readonly nativeBackend;
  private readonly entries;
  private readonly loading;
  private readonly lifetime;
  private disposed;
  private lastBackendName;
  constructor(ctx: Context, config: ServiceConfig);
  /** Backend currently serving new workspaces. */
  get backendName(): BackendName;
  /** Public, idempotent disposal useful for tests and explicit teardown. */
  dispose(): void;
  private disposeInternal;
  private destroyEntry;
  private assertActive;
  private fsCandidate;
  /** Index a workspace on first use and return its current status. */
  ensureIndexed(workspaceRoot: string, signal?: AbortSignal): Promise<WorkspaceStatus>;
  /** Force a full rescan + rebuild of an already-loaded workspace. */
  reindexWorkspace(workspaceRoot: string, signal?: AbortSignal): Promise<WorkspaceStatus>;
  /** Incrementally rebuild one file from its current on-disk content. */
  reindexFile(workspaceRoot: string, relativePath: string, signal?: AbortSignal): Promise<ReindexFileResult>;
  /** Build a token-budgeted repository map. */
  buildRepoMap(workspaceRoot: string, input: RepoMapRequest, signal?: AbortSignal): Promise<RepoMapResult>;
  /** Look up definitions, references and related implementations of a symbol. */
  findSymbolRefs(workspaceRoot: string, input: SymbolRefsRequest, signal?: AbortSignal): Promise<SymbolRefsResult>;
  /** Traverse the incoming or outgoing call graph of a symbol. */
  callHierarchy(workspaceRoot: string, input: CallHierarchyRequest, signal?: AbortSignal): Promise<CallHierarchyResult>;
  /** List the symbols defined by one indexed file. */
  symbolOutline(workspaceRoot: string, relativePath: string, signal?: AbortSignal): Promise<SymbolOutlineResult>;
  /** Extract the PPR dependency subgraph around focus files / symbols. */
  querySubgraph(workspaceRoot: string, input: SubgraphRequest, signal?: AbortSignal): Promise<SubgraphResult>;
  /** SCIP-backed definition / reference / hover lookup (LSP bridge seam). */
  positionQuery(workspaceRoot: string, input: PositionQueryRequest, signal?: AbortSignal): Promise<PositionQueryResult>;
  /** Read live index counters from the backend. */
  getStatus(workspaceRoot: string, signal?: AbortSignal): Promise<WorkspaceStatus>;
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
  hasWorkspace(workspaceRoot: string): boolean;
  /** Evict one workspace immediately (best-effort, synchronous). */
  evictWorkspace(workspaceRoot: string): void;
  private ensureEntry;
  private touch;
  private loadWorkspace;
  private evictOverflow;
  private selectBackend;
  private runQuery;
  private enqueueWrite;
  private createQuerySignal;
  private combineWithLifetime;
  private toStatus;
  private emitIndexed;
  private emitFileReindexed;
  private emitEvicted;
  private warn;
  private disposedError;
}
/** Backend identifier surfaced in status payloads. */
type BackendName = 'moonbit-js' | 'native-cli';
/** Configured backend selector; `auto` chooses per workspace. */
type BackendMode = 'auto' | BackendName;
/** MoonBit test role understood by the AST indexer. */
type FileRole = 'normal' | 'wbtest' | 'test';
/** One `.mbt` source file read from the workspace. */
interface SourceFileContent {
  /** POSIX-style path relative to the workspace root. */
  relativePath: string;
  /** Directory that owns the nearest `moon.pkg` / `moon.pkg.json`. */
  pkgDir: string;
  /** MoonBit test classification derived from the file suffix. */
  role: FileRole;
  /** UTF-8 source text. */
  content: string;
}
/** One `moon.pkg` / `moon.pkg.json` manifest. */
interface PkgManifestContent {
  pkgDir: string;
  filename: 'moon.pkg' | 'moon.pkg.json';
  content: string;
}
/** One `.mbti` interface contract. */
interface MbtiFileContent {
  /** Package path used by the indexer to scope imported signatures. */
  pkgPath: string;
  version: string;
  content: string;
}
/** One discovered `.scip` binary already read into memory. */
interface ScipSource {
  /** POSIX-style path relative to the workspace root. */
  relativePath: string;
  /** Raw `.scip` bytes. */
  bytes: Uint8Array;
  /** Byte length of {@link bytes}. */
  size: number;
}
/** MoonBit portion of a workspace scan. */
interface MoonBitWorkspaceScan {
  projectRootUri: string;
  modManifestName: 'moon.mod' | 'moon.mod.json';
  modManifestContent: string;
  pkgManifests: PkgManifestContent[];
  externalMbtis: MbtiFileContent[];
  sourceFiles: SourceFileContent[];
}
/** Result of {@link scanWorkspace}. */
interface WorkspaceScan {
  /** Canonical absolute workspace root. */
  workspaceRoot: string;
  /** Existing `.scip` files discovered under `config.scipIndexPaths`. */
  scipSources: ScipSource[];
  /** MoonBit scan, or `null` when the workspace is not a MoonBit module. */
  moonbit: MoonBitWorkspaceScan | null;
  /** Non-fatal issues collected while scanning. */
  warnings: string[];
  /** True when `maxIndexedFiles` stopped the walk early. */
  truncated: boolean;
  /** Number of `.mbt` + `.mbti` files discovered before truncation. */
  discoveredFiles: number;
}
/** Input to the token-budgeted RepoMap compiler. */
interface RepoMapRequest {
  /** Workspace-relative files seeding the PPR walk. */
  focusFiles?: string[];
  /** Symbol names / query strings seeding the PPR walk. */
  focusSymbols?: string[];
  /** Token budget; the backends clamp it to `[256, 32768]`. */
  maxTokens?: number;
  /** Enable cross-file IDF edge denoising (default `true`). */
  enableIdf?: boolean;
  /** Exclude focus files from the rendered map (default `true`). */
  excludeFocus?: boolean;
  /** Render 1-based line numbers on signature lines (default `true`). */
  showLineNumbers?: boolean;
}
/** Token-budgeted repository map. */
interface RepoMapResult {
  usedTokens: number;
  budgetTokens: number;
  compressionRatio: number;
  selectedFiles: string[];
  content: string;
}
/** Input to `findSymbolRefs`. */
interface SymbolRefsRequest {
  symbolQuery: string;
  includeRelatedImpls?: boolean;
  limit?: number;
}
/** One ranked symbol candidate returned by fuzzy search. */
interface SymbolCandidate {
  symbol: string;
  name: string;
  /** Numeric SCIP symbol kind. */
  kind: number;
}
/** One definition site (1-based lines, matching the kernel contract). */
interface SymbolDefinition {
  file: string;
  line: number;
  endLine: number;
  name: string;
  /** Numeric SCIP symbol kind. */
  kind: number;
}
/** Per-file reference aggregate. */
interface SymbolReferenceFile {
  file: string;
  count: number;
}
/** Result of `findSymbolRefs`. */
interface SymbolRefsResult {
  found: boolean;
  query: string;
  symbol: string;
  candidates: SymbolCandidate[];
  definitions: SymbolDefinition[];
  references: SymbolReferenceFile[];
  /** True when `references` reached the requested `limit`. */
  truncated: boolean;
}
/** Traversal direction for the call hierarchy. */
type CallDirection = 'outgoing' | 'incoming';
/** Input to `callHierarchy`. */
interface CallHierarchyRequest {
  symbolQuery: string;
  direction?: CallDirection;
  /** Maximum traversal depth, clamped to `[1, 6]`. */
  depth?: number;
  /** Maximum node count, clamped to `[1, 200]`. */
  maxNodes?: number;
}
/** One node of the call tree. */
interface CallTreeNode {
  symbol: string;
  callCount: number;
  children: CallTreeNode[];
}
/** Result of `callHierarchy`. */
interface CallHierarchyResult {
  found: boolean;
  query: string;
  direction: CallDirection;
  depth: number;
  root: CallTreeNode | null;
}
/** One definition in a file outline (1-based lines). */
interface OutlineItem {
  name: string;
  /** Numeric SCIP symbol kind. */
  kind: number;
  startLine: number;
  endLine: number;
  symbol: string;
}
/** Result of `symbolOutline`. */
interface SymbolOutlineResult {
  relativePath: string;
  definitions: OutlineItem[];
}
/** Input to `querySubgraph`. */
interface SubgraphRequest {
  focusFiles?: string[];
  focusSymbols?: string[];
  /** Maximum file nodes, clamped to `[1, 100]`. */
  maxNodes?: number;
  enableIdf?: boolean;
}
/** One weighted file node of the PPR subgraph. */
interface SubgraphNode {
  id: number;
  path: string;
  score: number;
  isFocus: boolean;
}
/** One weighted file-to-file edge of the PPR subgraph. */
interface SubgraphEdge {
  src: number;
  dst: number;
  weight: number;
}
/** Result of `querySubgraph`. */
interface SubgraphResult {
  nodes: SubgraphNode[];
  edges: SubgraphEdge[];
  /** True when `nodes` reached the requested `maxNodes`. */
  truncated: boolean;
}
/** Operations supported by the SCIP-backed position lookup. */
type PositionQueryOperation = 'goToDefinition' | 'findReferences' | 'goToImplementation' | 'hover';
/** Input to `positionQuery`; line/character are 0-based like LSP. */
interface PositionQueryRequest {
  operation: PositionQueryOperation;
  relativePath: string;
  line: number;
  character: number;
}
/** One source location returned by a position query (0-based columns). */
interface PositionLocation {
  file: string;
  startLine: number;
  startCol: number;
  endLine: number;
  endCol: number;
}
/** Result of `positionQuery`. */
interface PositionQueryResult {
  symbol: string;
  locations: PositionLocation[];
  hover: string;
}
/** Backend-owned index counters. */
interface BackendStatus {
  epoch: number;
  activeFiles: number;
  definedSymbols: number;
  totalSourceTokens: number;
  tokenizer: string;
  /** Indexed workspace-relative file paths. */
  files: string[];
}
/** Full workspace status surfaced by `ctx.repograph`. */
interface WorkspaceStatus extends BackendStatus {
  workspaceRoot: string;
  backend: BackendName;
  /** Workspace-relative `.scip` files loaded into the session. */
  scipSources: string[];
  /** Non-fatal scan / index warnings. */
  warnings: string[];
  /** True when `maxIndexedFiles` truncated the scan. */
  truncated: boolean;
}
/** Result of a single-file incremental rebuild. */
interface ReindexFileResult {
  relativePath: string;
  /** `reindexed` for AST rebuilds, `source-registered` when only source text changed. */
  status: 'reindexed' | 'source-registered';
  epoch: number;
  occurrences: number;
  warnings: number;
}
/** Result of removing a file from the live index. */
interface RemoveFileResult {
  relativePath: string;
  removed: boolean;
  epoch: number;
}
/** Result of loading one `.scip` binary. */
interface ScipLoadResult {
  relativePath: string;
  documents: number;
  externalSymbols: number;
  activeFiles: number;
  definedSymbols: number;
  epoch: number;
}
/** Result of a full workspace (re)index. */
interface WorkspaceIndexResult {
  activeFiles: number;
  definedSymbols: number;
  epoch: number;
  warnings: number;
}
/** Payload of `repograph/indexed`. */
interface RepoGraphIndexedEvent {
  workspaceRoot: string;
  backend: BackendName;
  epoch: number;
  activeFiles: number;
  definedSymbols: number;
  scipSources: string[];
}
/** Payload of `repograph/file-reindexed`. */
interface RepoGraphFileReindexedEvent {
  workspaceRoot: string;
  relativePath: string;
  epoch: number;
  occurrences: number;
  warnings: number;
}
/** Payload of `repograph/workspace-evicted`. */
interface RepoGraphWorkspaceEvictedEvent {
  workspaceRoot: string;
}
/**
 * One live index session bound to a single canonical workspace root.
 *
 * Implementations are created through {@link RepoGraphBackend.createSession}
 * and destroyed with {@link RepoGraphBackend.destroySession}. Read methods are
 * side-effect free; write methods (`indexWorkspace`, `reindexFile`,
 * `removeFile`, `registerSource`) are serialized by the service.
 */
interface RepoGraphBackendSession {
  readonly workspaceRoot: string;
  /** Workspace-relative `.scip` files loaded into this session. */
  readonly scipSources: readonly string[];
  loadScip(relativePath: string, bytes: Uint8Array, signal?: AbortSignal): Promise<ScipLoadResult>;
  indexWorkspace(scan: WorkspaceScan, signal?: AbortSignal): Promise<WorkspaceIndexResult>;
  reindexFile(file: SourceFileContent, signal?: AbortSignal): Promise<ReindexFileResult>;
  removeFile(relativePath: string, signal?: AbortSignal): Promise<RemoveFileResult>;
  registerSource(relativePath: string, content: string, signal?: AbortSignal): Promise<boolean>;
  buildRepoMap(request: RepoMapRequest, signal?: AbortSignal): Promise<RepoMapResult>;
  findSymbolRefs(request: SymbolRefsRequest, signal?: AbortSignal): Promise<SymbolRefsResult>;
  callHierarchy(request: CallHierarchyRequest, signal?: AbortSignal): Promise<CallHierarchyResult>;
  symbolOutline(relativePath: string, signal?: AbortSignal): Promise<SymbolOutlineResult>;
  querySubgraph(request: SubgraphRequest, signal?: AbortSignal): Promise<SubgraphResult>;
  positionQuery(request: PositionQueryRequest, signal?: AbortSignal): Promise<PositionQueryResult>;
  getStatus(signal?: AbortSignal): Promise<BackendStatus>;
  /** Release every native resource owned by this session. Idempotent. */
  dispose(): void;
}
/**
 * Swappable capability provider (Service Provider role of the Cordis seam).
 *
 * A backend owns the session lifecycle but no workspace policy: LRU caching,
 * single-flight initialization, write serialization and path validation stay
 * in {@link RepoGraphService}.
 */
interface RepoGraphBackend {
  readonly name: BackendName;
  createSession(workspaceRoot: string, signal?: AbortSignal): Promise<RepoGraphBackendSession>;
  destroySession(session: RepoGraphBackendSession, signal?: AbortSignal): void;
}
declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Repository semantic-graph service registered by `liwenscip-dsh/service`. */
    repograph: RepoGraphService;
  }
  interface Events {
    /** A workspace finished (re)indexing. */
    'repograph/indexed'(event: RepoGraphIndexedEvent): void;
    /** A single file finished an incremental rebuild. */
    'repograph/file-reindexed'(event: RepoGraphFileReindexedEvent): void;
    /** A workspace was evicted from the bounded LRU pool. */
    'repograph/workspace-evicted'(event: RepoGraphWorkspaceEvictedEvent): void;
  }
}
/** Runtime configuration of `liwenscip-dsh/service`. */
interface ServiceConfig {
  /** Backend selector; `auto` prefers the in-process kernel. */
  backend: BackendMode;
  /** Absolute path (or PATH-resolved name) of the optional native CLI. */
  nativeCliPath?: string;
  /** In `auto` mode, switch to the native CLI above this source-file count. */
  nativeThresholdFiles: number;
  /** Index MoonBit sources when no `.scip` file exists. */
  autoIndexMoonBit: boolean;
  /** Workspace-relative `.scip` files probed, in priority order. */
  scipIndexPaths: string[];
  /** Default RepoMap token budget. */
  defaultMaxTokens: number;
  /** Maximum concurrently cached workspaces. */
  maxWorkspaces: number;
  /** Maximum `.mbt` / `.mbti` files indexed per workspace. */
  maxIndexedFiles: number;
  /** Maximum bytes read from one source file. */
  maxFileBytes: number;
  /** Hard upper bound for one backend query, in milliseconds. */
  queryTimeoutMs: number;
}
/** Runtime configuration of `liwenscip-dsh/tools`. */
interface ToolsConfig {
  defaultMaxTokens: number;
  toolTimeoutMs: number;
}
/** Runtime configuration of `liwenscip-dsh/hooks`. */
interface HooksConfig {
  enabled: boolean;
  debounceMs: number;
  watchedTools: string[];
}
/** Runtime configuration of `liwenscip-dsh/commands`. */
interface CommandsConfig {
  defaultBudget: number;
}
/** Runtime configuration of `liwenscip-dsh/prompt`. */
interface PromptConfig {
  order: number;
  injectRuntimeSummary: boolean;
}
/** Default `.scip` discovery list shared by the schema and documentation. */
declare const DEFAULT_SCIP_INDEX_PATHS: readonly string[];
/** Schemastery schema for {@link ServiceConfig}. */
declare const ServiceConfigSchema: z<ServiceConfig>;
/** Schemastery schema for {@link ToolsConfig}. */
declare const ToolsConfigSchema: z<ToolsConfig>;
/** Schemastery schema for {@link HooksConfig}. */
declare const HooksConfigSchema: z<HooksConfig>;
/** Schemastery schema for {@link CommandsConfig}. */
declare const CommandsConfigSchema: z<CommandsConfig>;
/** Schemastery schema for {@link PromptConfig}. */
declare const PromptConfigSchema: z<PromptConfig>;
/**
 * Value-namespace aliases so each Cordis row can write the canonical
 * `static Config = ServiceConfig` / `export const Config = ToolsConfig`
 * pattern while TypeScript code keeps the matching structural interface.
 */
declare const ServiceConfig: z<ServiceConfig>;
declare const ToolsConfig: z<ToolsConfig>;
declare const HooksConfig: z<HooksConfig>;
declare const CommandsConfig: z<CommandsConfig>;
declare const PromptConfig: z<PromptConfig>;
/**
 * Materialize defaults and validate a raw tools-row configuration.
 *
 * @param raw - partial row config (already-shaped objects are accepted).
 * @returns the resolved {@link ToolsConfig}.
 */
declare function resolveToolsConfig(raw?: Partial<ToolsConfig>): ToolsConfig;
/**
 * Materialize defaults and validate a raw hooks-row configuration.
 *
 * @param raw - partial row config.
 * @returns the resolved {@link HooksConfig}.
 */
declare function resolveHooksConfig(raw?: Partial<HooksConfig>): HooksConfig;
/**
 * Materialize defaults and validate a raw commands-row configuration.
 *
 * @param raw - partial row config.
 * @returns the resolved {@link CommandsConfig}.
 */
declare function resolveCommandsConfig(raw?: Partial<CommandsConfig>): CommandsConfig;
/**
 * Materialize defaults and validate a raw prompt-row configuration.
 *
 * @param raw - partial row config.
 * @returns the resolved {@link PromptConfig}.
 */
declare function resolvePromptConfig(raw?: Partial<PromptConfig>): PromptConfig;
/**
 * Reject nonsensical thresholds loudly instead of silently degrading later.
 *
 * Schemastery already validates types and minimums; this guard additionally
 * rejects floats, zero, `NaN` and empty SCIP path entries that could arrive
 * through programmatic (non-YAML) configuration.
 *
 * @param config - the fully materialized service configuration.
 * @throws TypeError with the offending field name.
 */
declare function assertValidServiceConfig(config: ServiceConfig): void;
/**
 * Materialize defaults and validate a raw service configuration.
 *
 * @param raw - partial configuration (already-shaped objects are accepted).
 * @returns a frozen, fully-populated {@link ServiceConfig}.
 * @throws TypeError / Schemastery `ValidationError` on invalid input.
 */
declare function resolveServiceConfig(raw?: Partial<ServiceConfig>): ServiceConfig;
export { SymbolReferenceFile as $, PositionLocation as A, RepoGraphWorkspaceEvictedEvent as B, CallHierarchyResult as C, MoonBitWorkspaceScan as D, MbtiFileContent as E, RemoveFileResult as F, SourceFileContent as G, RepoMapResult as H, RepoGraphBackend as I, SubgraphRequest as J, SubgraphEdge as K, RepoGraphBackendSession as L, PositionQueryRequest as M, PositionQueryResult as N, OutlineItem as O, ReindexFileResult as P, SymbolOutlineResult as Q, RepoGraphFileReindexedEvent as R, CallHierarchyRequest as S, FileRole as T, ScipLoadResult as U, RepoMapRequest as V, ScipSource as W, SymbolCandidate as X, SubgraphResult as Y, SymbolDefinition as Z, resolveToolsConfig as _, HooksConfigSchema as a, Config as at, BackendStatus as b, ServiceConfig as c, name as ct, ToolsConfigSchema as d, SymbolRefsRequest as et, assertValidServiceConfig as f, resolveServiceConfig as g, resolvePromptConfig as h, HooksConfig as i, WorkspaceStatus as it, PositionQueryOperation as j, PkgManifestContent as k, ServiceConfigSchema as l, resolveHooksConfig as m, CommandsConfigSchema as n, WorkspaceIndexResult as nt, PromptConfig as o, RepoGraphService as ot, resolveCommandsConfig as p, SubgraphNode as q, DEFAULT_SCIP_INDEX_PATHS as r, WorkspaceScan as rt, PromptConfigSchema as s, inject as st, CommandsConfig as t, SymbolRefsResult as tt, ToolsConfig as u, BackendMode as v, CallTreeNode as w, CallDirection as x, BackendName as y, RepoGraphIndexedEvent as z };
//# sourceMappingURL=config-c2521d94.d.ts.map