import { i as HooksConfig, m as resolveHooksConfig } from "./config-c3095d50.js";
import { n as isPathWithinWorkspace } from "./path-guard-05315fb1.js";
// src/hooks.ts
/** Cordis plugin name surfaced in fiber diagnostics. */
const name = "liwenscip-hooks";
/** Required services: the graph engine and the session working directory. */
const inject = ["repograph", "workingDirectory"];
/** Public configuration schema for the bundle row. */
const Config = HooksConfig;
/** Argument keys that directly name one edited file. */
const DIRECT_PATH_KEYS = [
	"file_path",
	"path",
	"relative_path"
];
/** Extra argument keys searched for `*** ... File:` patch headers. */
const PATCH_TEXT_KEYS = [
	"patch",
	"input",
	"text",
	"content",
	"patch_text"
];
/** `apply_patch` header naming a created, updated or deleted file. */
const PATCH_FILE_HEADER = /^\*\*\*\s+(?:Update|Add|Delete)\s+File:\s*(.+?)\s*$/gm;
/** File suffixes the MoonBit indexer can rebuild. */
const INDEXABLE_SUFFIXES = [".mbt", ".mbti"];
/**
* Extract every file path a tool call may have edited.
*
* Pure and total: malformed arguments simply yield an empty list. Direct
* `file_path` / `path` / `relative_path` arguments are read for every tool;
* `*** Update File:` style headers are only scanned for `apply_patch`-shaped
* tools (or an explicit `patch` argument) so ordinary file content can never
* be mistaken for a patch.
*
* @param toolName - model-facing tool name from the execution.
* @param args - losslessly snapshotted call arguments.
* @returns unique, trimmed paths in first-seen order.
*/
function extractEditedPaths(toolName, args) {
	const record = asRecord(args);
	if (!record) return [];
	const paths = [];
	const seen = /* @__PURE__ */ new Set();
	const add = (value) => {
		if (typeof value !== "string") return;
		const trimmed = value.trim();
		if (trimmed === "" || seen.has(trimmed)) return;
		seen.add(trimmed);
		paths.push(trimmed);
	};
	for (const key of DIRECT_PATH_KEYS) add(record[key]);
	const patchTexts = [];
	const explicitPatch = record["patch"];
	if (typeof explicitPatch === "string") patchTexts.push(explicitPatch);
	if (toolName === "apply_patch" || toolName.endsWith("_patch")) for (const key of PATCH_TEXT_KEYS) {
		const value = record[key];
		if (typeof value === "string") patchTexts.push(value);
	}
	for (const text of patchTexts) for (const match of text.matchAll(PATCH_FILE_HEADER)) add(match[1]);
	return paths;
}
/**
* Register the incremental-sync hook on the calling Cordis fiber.
*
* @param ctx - a context that provides `repograph` and `workingDirectory`.
* @param config - raw row config; defaults are materialized here.
*/
function apply(ctx, config) {
	const resolved = resolveHooksConfig(config);
	const logger = ctx.logger("liwenscip:hooks");
	const watched = new Set(resolved.watchedTools);
	const timers = /* @__PURE__ */ new Map();
	let disposed = false;
	ctx.effect(() => () => {
		disposed = true;
		for (const timer of timers.values()) clearTimeout(timer);
		timers.clear();
	});
	if (!resolved.enabled) return;
	const reindex = async (workspaceRoot, relativePath) => {
		try {
			if (disposed || !ctx.repograph.hasWorkspace(workspaceRoot)) return;
			await ctx.repograph.reindexFile(workspaceRoot, relativePath);
		} catch (err) {
			logger.warn("incremental reindex failed for %s: %s", relativePath, describe(err));
		}
	};
	const schedule = (workspaceRoot, paths) => {
		for (const candidate of paths) {
			if (!INDEXABLE_SUFFIXES.some((suffix) => candidate.endsWith(suffix))) continue;
			isPathWithinWorkspace(workspaceRoot, candidate).then((relativePath) => {
				if (disposed) return;
				if (relativePath === void 0 || relativePath === "") return;
				const key = `${workspaceRoot}\u0000${relativePath}`;
				const pending = timers.get(key);
				if (pending !== void 0) clearTimeout(pending);
				const timer = setTimeout(() => {
					timers.delete(key);
					if (disposed) return;
					reindex(workspaceRoot, relativePath);
				}, resolved.debounceMs);
				timer.unref?.();
				timers.set(key, timer);
			}, (err) => {
				logger.warn("unable to resolve edited path %s: %s", candidate, describe(err));
			});
		}
	};
	const onResult = (exec, result) => {
		if (disposed || result.isError) return void 0;
		if (!watched.has(exec.name)) return void 0;
		const agent = exec.agent;
		if (!agent) return void 0;
		let workspaceRoot;
		try {
			workspaceRoot = ctx.workingDirectory.get(agent.session);
		} catch {
			return;
		}
		if (!ctx.repograph.hasWorkspace(workspaceRoot)) return void 0;
		const paths = extractEditedPaths(exec.name, exec.arguments);
		if (paths.length > 0) schedule(workspaceRoot, paths);
	};
	ctx.on("tools/result", onResult);
}
/** Render an arbitrary failure for a one-line warning. */
function describe(err) {
	return err instanceof Error ? err.message : String(err);
}
/** Narrow any value to a plain record (pure, total). */
function asRecord(value) {
	if (typeof value !== "object" || value === null || Array.isArray(value)) return void 0;
	return value;
}
export { Config, apply, extractEditedPaths, inject, name };

//# sourceMappingURL=hooks.js.map