/**
 * Root entry of the `liwenscip-dsh` bundle.
 *
 * This module is a stable import surface for tooling, tests and other plugins:
 * it re-exports the domain types, error taxonomy, configuration schemas and the
 * `RepoGraphService` class, plus package metadata. It deliberately does not
 * load any Cordis subpath plugin at runtime, so importing the root has no
 * registration side effects.
 *
 * @module liwenscip-dsh
 */
import { $ as SymbolReferenceFile, A as PositionLocation, B as RepoGraphWorkspaceEvictedEvent, C as CallHierarchyResult, D as MoonBitWorkspaceScan, E as MbtiFileContent, F as RemoveFileResult, G as SourceFileContent, H as RepoMapResult, I as RepoGraphBackend, J as SubgraphRequest, K as SubgraphEdge, L as RepoGraphBackendSession, M as PositionQueryRequest, N as PositionQueryResult, O as OutlineItem, P as ReindexFileResult, Q as SymbolOutlineResult, R as RepoGraphFileReindexedEvent, S as CallHierarchyRequest, T as FileRole, U as ScipLoadResult, V as RepoMapRequest, W as ScipSource, X as SymbolCandidate, Y as SubgraphResult, Z as SymbolDefinition, _ as resolveToolsConfig, a as HooksConfigSchema, b as BackendStatus, c as ServiceConfig, d as ToolsConfigSchema, et as SymbolRefsRequest, f as assertValidServiceConfig, g as resolveServiceConfig, h as resolvePromptConfig, i as HooksConfig, it as WorkspaceStatus, j as PositionQueryOperation, k as PkgManifestContent, l as ServiceConfigSchema, m as resolveHooksConfig, n as CommandsConfigSchema, nt as WorkspaceIndexResult, o as PromptConfig, ot as RepoGraphService, p as resolveCommandsConfig, q as SubgraphNode, r as DEFAULT_SCIP_INDEX_PATHS, rt as WorkspaceScan, s as PromptConfigSchema, t as CommandsConfig, tt as SymbolRefsResult, u as ToolsConfig, v as BackendMode, w as CallTreeNode, x as CallDirection, y as BackendName, z as RepoGraphIndexedEvent } from "./config-c2521d94.js";
import { HarnessError } from "@deepseek-ai/dsh-llm";
/** Every machine-routable failure class this bundle can raise. */
export type RepoGraphErrorCode = 'REPOGRAPH_WORKSPACE_REQUIRED' | 'REPOGRAPH_PATH_OUTSIDE_WORKSPACE' | 'REPOGRAPH_FILE_NOT_INDEXED' | 'REPOGRAPH_SYMBOL_NOT_FOUND' | 'REPOGRAPH_BACKEND_UNAVAILABLE' | 'REPOGRAPH_KERNEL_ERROR' | 'REPOGRAPH_FILE_TOO_LARGE' | 'REPOGRAPH_DISPOSED';
/**
 * Typed failure raised by the repository-graph service, its backends and its
 * consumers. `code` is narrowed to {@link RepoGraphErrorCode}; `cause` keeps the
 * original failure for diagnostics without exposing it in the message.
 */
export declare class RepoGraphError extends HarnessError {
  /** Stable machine-routable failure class. */
  readonly code: RepoGraphErrorCode;
  /**
   * @param message - non-empty human-readable failure summary.
   * @param code - stable domain code.
   * @param options - optional `cause` chain supplied by the boundary that failed.
   */
  constructor(message: string, code: RepoGraphErrorCode, options?: ErrorOptions);
}
/**
 * Recognize cancellation raised by any `AbortSignal` implementation, including
 * cross-realm `DOMException`s that fail `instanceof Error` in some runtimes.
 *
 * @param value - the caught value (`unknown` in catch clauses).
 * @returns true when the value represents cooperative cancellation.
 */
export declare function isAbortError(value: unknown): boolean;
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
export declare function rethrowAbortOrWrap(err: unknown, fallbackCode: RepoGraphErrorCode, contextMessage: string): never;
/**
 * Build an `AbortError` from a signal whose reason is not already an `Error`.
 *
 * @param signal - the aborted signal.
 * @returns an error whose `name` is `AbortError` so all helpers recognize it.
 */
export declare function abortErrorFromSignal(signal: AbortSignal): Error;
/**
 * Throw a `RepoGraphError('REPOGRAPH_DISPOSED')` when a disposed service is used.
 *
 * @param disposed - whether the owning service has been disposed.
 * @param operation - operation name included in the message.
 */
export declare function assertNotDisposed(disposed: boolean, operation: string): void;
/**
 * Workspace path sandbox.
 *
 * Every model- or hook-supplied path is normalized to a POSIX-style workspace-
 * relative path, checked lexically, and then re-checked against `realpath` so a
 * symlink inside the workspace can never escape its canonical root. Violations
 * always raise `RepoGraphError('REPOGRAPH_PATH_OUTSIDE_WORKSPACE')`.
 *
 * @module liwenscip-dsh/path-guard
 */
/** Canonicalized workspace root plus the normalized input path. */
interface ValidatedWorkspacePath {
  /**
   * Absolute host path formed from the canonical root and the normalized
   * relative path. Symlink targets are validated separately and are never
   * silently substituted into this value.
   */
  absolutePath: string;
  /** POSIX-style path relative to the workspace root, without `..` segments. */
  normalizedRelativePath: string;
}
/**
 * Reject a workspace root that is absent, empty, or not a directory.
 *
 * @param root - candidate absolute (or resolvable) workspace root.
 * @returns the canonical absolute root (`realpath`).
 * @throws RepoGraphError `REPOGRAPH_WORKSPACE_REQUIRED` when unusable.
 */
export declare function canonicalizeWorkspaceRoot(root: string): Promise<string>;
/**
 * Validate one workspace-relative path against lexical and symlink escape.
 *
 * @param workspaceRoot - absolute workspace root (canonicalized internally).
 * @param relativePath - model-supplied path; absolute paths are rejected.
 * @returns the absolute path and its normalized POSIX relative form.
 * @throws RepoGraphError `REPOGRAPH_PATH_OUTSIDE_WORKSPACE` on any violation.
 */
export declare function validateWorkspaceRelativePath(workspaceRoot: string, relativePath: string): Promise<ValidatedWorkspacePath>;
/**
 * Map any candidate path to a normalized workspace-relative path.
 *
 * Useful for hooks that inspect tool arguments: an undefined result means the
 * path is outside the workspace (or unreadable) and must be ignored rather than
 * raising.
 *
 * @param workspaceRoot - absolute workspace root.
 * @param candidatePath - absolute path or workspace-relative path.
 * @returns the POSIX relative path (empty for the root itself), or undefined.
 */
export declare function isPathWithinWorkspace(workspaceRoot: string, candidatePath: string): Promise<string | undefined>;
/**
 * Normalize an untrusted relative path without touching disk.
 *
 * Exposed for config probing (`.scip` index paths) where an invalid entry is a
 * skippable warning rather than a hard failure.
 *
 * @param relativePath - candidate relative path.
 * @returns normalized POSIX relative path, or undefined when unsafe.
 */
export declare function tryNormalizeRelativePath(relativePath: unknown): string | undefined;
/** Default in-process provider. */
export declare class MoonBitJsBackend implements RepoGraphBackend {
  readonly name: "moonbit-js";
  /**
   * Create one isolated MoonBit engine session.
   *
   * @param workspaceRoot - canonical workspace root.
   * @param signal - cancellation before session creation.
   * @returns a live session adapter.
   */
  createSession(workspaceRoot: string, signal?: AbortSignal): Promise<RepoGraphBackendSession>;
  /** Release one session; safe to call more than once. */
  destroySession(session: RepoGraphBackendSession): void;
}
/** Shared singleton used by {@link RepoGraphService}. */
export declare const moonBitJsBackend: MoonBitJsBackend;
/** Native subprocess provider. */
export declare class NativeCliBackend implements RepoGraphBackend {
  private readonly config;
  private readonly subprocess?;
  readonly name: "native-cli";
  constructor(config: ServiceConfig, subprocess?: unknown | undefined);
  /** True when the configured executable exists and is executable. */
  isAvailable(): boolean;
  createSession(workspaceRoot: string, signal?: AbortSignal): Promise<RepoGraphBackendSession>;
  destroySession(session: RepoGraphBackendSession): void;
  /**
   * Run one CLI operation and validate its JSON envelope.
   *
   * @internal — exposed to the session adapter.
   */
  invoke(binary: string, operation: string, payload: Record<string, unknown>, cwd: string, signal?: AbortSignal): Promise<Record<string, unknown>>;
  private binaryPath;
}
/** npm package name. */
export declare const PACKAGE_NAME = "liwenscip-dsh";
/** Package version mirrored from `package.json`. */
export declare const PACKAGE_VERSION = "0.1.0";
/** Cordis plugin names exported by the bundle subpaths. */
export declare const PLUGIN_NAMES: {
  readonly service: "liwenscip-service";
  readonly tools: "liwenscip-tools";
  readonly hooks: "liwenscip-hooks";
  readonly commands: "liwenscip-commands";
  readonly prompt: "liwenscip-prompt";
  readonly skill: "liwenscip-skill";
  readonly lsp: "liwenscip-lsp";
};
/** One bundle plugin name. */
export type PluginName = (typeof PLUGIN_NAMES)[keyof typeof PLUGIN_NAMES];
/** Row ids used by `cordis.patch.yml`. */
export declare const BUNDLE_ROW_IDS: {
  readonly service: "liwenscip-engine";
  readonly tools: "liwenscip-tools";
  readonly hooks: "liwenscip-hooks";
  readonly commands: "liwenscip-commands";
  readonly prompt: "liwenscip-prompt";
  readonly skill: "liwenscip-skill";
  readonly lsp: "liwenscip-lsp";
};
/** Service key registered on Cordis (`ctx.repograph`). */
export declare const REPOGRAPH_SERVICE_KEY = "repograph";
/** Import specifiers of every Cordis subpath entry. */
export declare const BUNDLE_ENTRY_SPECIFIERS: {
  readonly service: "liwenscip-dsh/service";
  readonly tools: "liwenscip-dsh/tools";
  readonly hooks: "liwenscip-dsh/hooks";
  readonly commands: "liwenscip-dsh/commands";
  readonly prompt: "liwenscip-dsh/prompt";
  readonly skill: "liwenscip-dsh/skill";
  readonly lsp: "liwenscip-dsh/lsp";
};
export { BackendMode, BackendName, BackendStatus, CallDirection, CallHierarchyRequest, CallHierarchyResult, CallTreeNode, CommandsConfig, CommandsConfigSchema, DEFAULT_SCIP_INDEX_PATHS, FileRole, HooksConfig, HooksConfigSchema, MbtiFileContent, MoonBitWorkspaceScan, OutlineItem, PkgManifestContent, PositionLocation, PositionQueryOperation, PositionQueryRequest, PositionQueryResult, PromptConfig, PromptConfigSchema, ReindexFileResult, RemoveFileResult, RepoGraphBackend, RepoGraphBackendSession, RepoGraphFileReindexedEvent, RepoGraphIndexedEvent, RepoGraphService, RepoGraphWorkspaceEvictedEvent, RepoMapRequest, RepoMapResult, ScipLoadResult, ScipSource, ServiceConfig, ServiceConfigSchema, SourceFileContent, SubgraphEdge, SubgraphNode, SubgraphRequest, SubgraphResult, SymbolCandidate, SymbolDefinition, SymbolOutlineResult, SymbolReferenceFile, SymbolRefsRequest, SymbolRefsResult, ToolsConfig, ToolsConfigSchema, type ValidatedWorkspacePath, WorkspaceIndexResult, WorkspaceScan, WorkspaceStatus, assertValidServiceConfig, resolveCommandsConfig, resolveHooksConfig, resolvePromptConfig, resolveServiceConfig, resolveToolsConfig };
//# sourceMappingURL=index.d.ts.map