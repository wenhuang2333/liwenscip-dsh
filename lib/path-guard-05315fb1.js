import { realpath, stat } from "node:fs/promises";
import path from "node:path";
import { HarnessError } from "@deepseek-ai/dsh-llm";
// src/errors.ts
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
/**
* Typed failure raised by the repository-graph service, its backends and its
* consumers. `code` is narrowed to {@link RepoGraphErrorCode}; `cause` keeps the
* original failure for diagnostics without exposing it in the message.
*/
var RepoGraphError = class extends HarnessError {
	/**
	* @param message - non-empty human-readable failure summary.
	* @param code - stable domain code.
	* @param options - optional `cause` chain supplied by the boundary that failed.
	*/
	constructor(message, code, options) {
		super(message, code, options);
		this.name = "RepoGraphError";
	}
};
/**
* Recognize cancellation raised by any `AbortSignal` implementation, including
* cross-realm `DOMException`s that fail `instanceof Error` in some runtimes.
*
* @param value - the caught value (`unknown` in catch clauses).
* @returns true when the value represents cooperative cancellation.
*/
function isAbortError(value) {
	if (typeof value !== "object" || value === null) return false;
	if (value.name === "AbortError") return true;
	const code = value.code;
	return code === "ABORT_ERR" || code === 20;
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
function rethrowAbortOrWrap(err, fallbackCode, contextMessage) {
	if (isAbortError(err)) throw err;
	if (err instanceof RepoGraphError) throw err;
	throw new RepoGraphError(`${contextMessage}: ${err instanceof Error ? err.message : String(err)}`, fallbackCode, { cause: err });
}
/**
* Build an `AbortError` from a signal whose reason is not already an `Error`.
*
* @param signal - the aborted signal.
* @returns an error whose `name` is `AbortError` so all helpers recognize it.
*/
function abortErrorFromSignal(signal) {
	const reason = signal.reason;
	if (reason instanceof Error) return reason;
	const error = new Error("This operation was aborted", { cause: reason });
	error.name = "AbortError";
	return error;
}
/**
* Throw a `RepoGraphError('REPOGRAPH_DISPOSED')` when a disposed service is used.
*
* @param disposed - whether the owning service has been disposed.
* @param operation - operation name included in the message.
*/
function assertNotDisposed(disposed, operation) {
	if (disposed) throw new RepoGraphError(`liwenSCIP RepoGraphService has been disposed; cannot ${operation}`, "REPOGRAPH_DISPOSED");
}
// src/path-guard.ts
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
const WINDOWS_DRIVE = /^[A-Za-z]:/;
/**
* Reject a workspace root that is absent, empty, or not a directory.
*
* @param root - candidate absolute (or resolvable) workspace root.
* @returns the canonical absolute root (`realpath`).
* @throws RepoGraphError `REPOGRAPH_WORKSPACE_REQUIRED` when unusable.
*/
async function canonicalizeWorkspaceRoot(root) {
	if (typeof root !== "string" || root.trim() === "" || root.includes("\0")) throw new RepoGraphError("A non-empty workspace root is required", "REPOGRAPH_WORKSPACE_REQUIRED");
	let canonical;
	try {
		canonical = await realpath(path.resolve(root));
	} catch (err) {
		throw new RepoGraphError(`Workspace root is not accessible: ${root}`, "REPOGRAPH_WORKSPACE_REQUIRED", { cause: err });
	}
	let info;
	try {
		info = await stat(canonical);
	} catch (err) {
		throw new RepoGraphError(`Workspace root is not accessible: ${root}`, "REPOGRAPH_WORKSPACE_REQUIRED", { cause: err });
	}
	if (!info.isDirectory()) throw new RepoGraphError(`Workspace root is not a directory: ${root}`, "REPOGRAPH_WORKSPACE_REQUIRED");
	return canonical;
}
/**
* Validate one workspace-relative path against lexical and symlink escape.
*
* @param workspaceRoot - absolute workspace root (canonicalized internally).
* @param relativePath - model-supplied path; absolute paths are rejected.
* @returns the absolute path and its normalized POSIX relative form.
* @throws RepoGraphError `REPOGRAPH_PATH_OUTSIDE_WORKSPACE` on any violation.
*/
async function validateWorkspaceRelativePath(workspaceRoot, relativePath) {
	const canonicalRoot = await canonicalizeWorkspaceRoot(workspaceRoot);
	const normalizedRelativePath = normalizeRelativePath(relativePath, canonicalRoot);
	const absolutePath = path.resolve(canonicalRoot, normalizedRelativePath);
	if (!isPathWithin(canonicalRoot, absolutePath)) throwOutside(relativePath, canonicalRoot, "lexical escape");
	let realTarget;
	try {
		realTarget = await realpathOrNearest(absolutePath);
	} catch (err) {
		throw new RepoGraphError(`Unable to resolve path inside workspace: ${relativePath}`, "REPOGRAPH_PATH_OUTSIDE_WORKSPACE", { cause: err });
	}
	if (!isPathWithin(canonicalRoot, realTarget)) throwOutside(relativePath, canonicalRoot, "symlink escape");
	return {
		absolutePath,
		normalizedRelativePath
	};
}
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
async function isPathWithinWorkspace(workspaceRoot, candidatePath) {
	if (typeof candidatePath !== "string" || candidatePath.length === 0 || candidatePath.includes("\0")) return;
	let canonicalRoot;
	try {
		canonicalRoot = await canonicalizeWorkspaceRoot(workspaceRoot);
	} catch {
		return;
	}
	const lexicalRoot = path.resolve(workspaceRoot);
	const absoluteCandidate = isAbsoluteLike(candidatePath) ? path.resolve(candidatePath) : path.resolve(lexicalRoot, candidatePath);
	if (!isPathWithin(lexicalRoot, absoluteCandidate)) return void 0;
	try {
		const realTarget = await realpathOrNearest(absoluteCandidate);
		if (!isPathWithin(canonicalRoot, realTarget)) return void 0;
		return toPosixRelative(canonicalRoot, realTarget);
	} catch {
		return;
	}
}
/**
* Normalize an untrusted relative path without touching disk.
*
* Exposed for config probing (`.scip` index paths) where an invalid entry is a
* skippable warning rather than a hard failure.
*
* @param relativePath - candidate relative path.
* @returns normalized POSIX relative path, or undefined when unsafe.
*/
function tryNormalizeRelativePath(relativePath) {
	if (typeof relativePath !== "string" || relativePath.length === 0 || relativePath.includes("\0")) return;
	if (isAbsoluteLike(relativePath)) return void 0;
	const segments = relativePath.replaceAll("\\", "/").split("/");
	const safe = [];
	for (const segment of segments) {
		if (segment === "" || segment === ".") continue;
		if (segment === "..") return void 0;
		safe.push(segment);
	}
	if (safe.length === 0) return void 0;
	return safe.join("/");
}
/** Lexical validation with domain-specific error reporting. */
function normalizeRelativePath(relativePath, canonicalRoot) {
	if (typeof relativePath !== "string" || relativePath.length === 0 || relativePath.includes("\0")) throwOutside(relativePath, canonicalRoot, "empty or null-byte path");
	if (isAbsoluteLike(relativePath)) throwOutside(relativePath, canonicalRoot, "absolute path");
	const normalized = tryNormalizeRelativePath(relativePath);
	if (normalized === void 0) throwOutside(relativePath, canonicalRoot, "traversal or empty path");
	return normalized;
}
/** True for POSIX, Windows drive-qualified and UNC paths. */
function isAbsoluteLike(candidate) {
	return path.isAbsolute(candidate) || WINDOWS_DRIVE.test(candidate) || candidate.startsWith("\\\\");
}
/** True when `child` is `parent` or a descendant, using path semantics. */
function isPathWithin(parent, child) {
	const relative = path.relative(parent, child);
	if (relative === "") return true;
	return relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}
/** Resolve `target` through `realpath`, walking up when tails do not exist yet. */
async function realpathOrNearest(target) {
	let current = target;
	const missing = [];
	for (;;) try {
		const resolved = await realpath(current);
		return missing.length === 0 ? resolved : path.join(resolved, ...missing.slice().reverse());
	} catch (err) {
		const code = err.code;
		if (code !== "ENOENT" && code !== "ENOTDIR") throw err;
		const parent = path.dirname(current);
		if (parent === current) throw err;
		missing.push(path.basename(current));
		current = parent;
	}
}
/** Convert an absolute path under `root` to a POSIX relative path. */
function toPosixRelative(root, absolute) {
	return path.relative(root, absolute).split(path.sep).join("/");
}
/** Raise the one canonical path-sandbox failure. */
function throwOutside(relativePath, canonicalRoot, reason) {
	throw new RepoGraphError(`Path ${typeof relativePath === "string" ? JSON.stringify(relativePath) : String(relativePath)} is outside workspace ${canonicalRoot} (${reason})`, "REPOGRAPH_PATH_OUTSIDE_WORKSPACE");
}
export { RepoGraphError as a, isAbortError as c, validateWorkspaceRelativePath as i, rethrowAbortOrWrap as l, isPathWithinWorkspace as n, abortErrorFromSignal as o, tryNormalizeRelativePath as r, assertNotDisposed as s, canonicalizeWorkspaceRoot as t };

//# sourceMappingURL=path-guard-05315fb1.js.map