import z from "@deepseek-ai/schemastery";
// src/config.ts
/**
* Schemastery configuration for every Cordis row in `cordis.patch.yml`.
*
* Stage 2 owns the engine (`ServiceConfig`); the remaining schemas are declared
* here so Stage 3 can import them verbatim instead of re-deriving defaults.
* No deployment-tunable threshold is hard-coded in implementation code.
*
* @module liwenscip-dsh/config
*/
/** Default `.scip` discovery list shared by the schema and documentation. */
const DEFAULT_SCIP_INDEX_PATHS = ["index.scip", ".liwenscip/index.scip"];
/** Schemastery schema for {@link ServiceConfig}. */
const ServiceConfigSchema = z.object({
	backend: z.union([
		"auto",
		"moonbit-js",
		"native-cli"
	]).default("auto").description("Repository-graph backend selection."),
	nativeCliPath: z.string().description("Path to an optional native liwenscip CLI executable."),
	nativeThresholdFiles: z.natural().min(1).default(1500).description("In auto mode, prefer the native CLI above this source-file count."),
	autoIndexMoonBit: z.boolean().default(true).description("Index MoonBit sources in memory when no SCIP index is present."),
	scipIndexPaths: z.array(z.string()).default([...DEFAULT_SCIP_INDEX_PATHS]).description("Workspace-relative SCIP files probed during scanning."),
	defaultMaxTokens: z.natural().min(1).default(4096).description("Default RepoMap token budget."),
	maxWorkspaces: z.natural().min(1).default(8).description("Maximum number of workspaces kept in the LRU pool."),
	maxIndexedFiles: z.natural().min(1).default(2e3).description("Maximum MoonBit source files indexed per workspace."),
	maxFileBytes: z.natural().min(1).default(524288).description("Maximum bytes read from a single source file."),
	queryTimeoutMs: z.natural().min(1).default(15e3).description("Upper bound for one backend query, in milliseconds.")
});
/** Schemastery schema for {@link ToolsConfig}. */
const ToolsConfigSchema = z.object({
	defaultMaxTokens: z.natural().min(1).default(4096),
	toolTimeoutMs: z.natural().min(1).default(15e3)
});
/** Schemastery schema for {@link HooksConfig}. */
const HooksConfigSchema = z.object({
	enabled: z.boolean().default(true),
	debounceMs: z.natural().min(0).default(120),
	watchedTools: z.array(z.string()).default([
		"write",
		"edit",
		"apply_patch"
	])
});
/** Schemastery schema for {@link CommandsConfig}. */
const CommandsConfigSchema = z.object({ defaultBudget: z.natural().min(1).default(4096) });
/** Schemastery schema for {@link PromptConfig}. */
const PromptConfigSchema = z.object({
	order: z.natural().default(620),
	injectRuntimeSummary: z.boolean().default(false)
});
/**
* Value-namespace aliases so each Cordis row can write the canonical
* `static Config = ServiceConfig` / `export const Config = ToolsConfig`
* pattern while TypeScript code keeps the matching structural interface.
*/
const ServiceConfig = ServiceConfigSchema;
const ToolsConfig = ToolsConfigSchema;
const HooksConfig = HooksConfigSchema;
const CommandsConfig = CommandsConfigSchema;
const PromptConfig = PromptConfigSchema;
/**
* Materialize defaults and validate a raw tools-row configuration.
*
* @param raw - partial row config (already-shaped objects are accepted).
* @returns the resolved {@link ToolsConfig}.
*/
function resolveToolsConfig(raw) {
	return ToolsConfigSchema(raw ?? {});
}
/**
* Materialize defaults and validate a raw hooks-row configuration.
*
* @param raw - partial row config.
* @returns the resolved {@link HooksConfig}.
*/
function resolveHooksConfig(raw) {
	return HooksConfigSchema(raw ?? {});
}
/**
* Materialize defaults and validate a raw commands-row configuration.
*
* @param raw - partial row config.
* @returns the resolved {@link CommandsConfig}.
*/
function resolveCommandsConfig(raw) {
	return CommandsConfigSchema(raw ?? {});
}
/**
* Materialize defaults and validate a raw prompt-row configuration.
*
* @param raw - partial row config.
* @returns the resolved {@link PromptConfig}.
*/
function resolvePromptConfig(raw) {
	return PromptConfigSchema(raw ?? {});
}
/** Positive-integer fields whose invariants are re-checked after schema parsing. */
const POSITIVE_INTEGER_FIELDS = [
	"nativeThresholdFiles",
	"defaultMaxTokens",
	"maxWorkspaces",
	"maxIndexedFiles",
	"maxFileBytes",
	"queryTimeoutMs"
];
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
function assertValidServiceConfig(config) {
	for (const field of POSITIVE_INTEGER_FIELDS) {
		const value = config[field];
		if (typeof value !== "number" || !Number.isInteger(value) || value <= 0) throw new TypeError(`liwenscip: ServiceConfig.${field} must be a positive integer (received ${String(value)})`);
	}
	if (!Array.isArray(config.scipIndexPaths)) throw new TypeError("liwenscip: ServiceConfig.scipIndexPaths must be an array");
	for (const entry of config.scipIndexPaths) if (typeof entry !== "string" || entry.trim() === "") throw new TypeError("liwenscip: ServiceConfig.scipIndexPaths entries must be non-empty strings");
	if (config.nativeCliPath !== void 0 && (typeof config.nativeCliPath !== "string" || config.nativeCliPath.trim() === "")) throw new TypeError("liwenscip: ServiceConfig.nativeCliPath must be a non-empty string when provided");
}
/**
* Materialize defaults and validate a raw service configuration.
*
* @param raw - partial configuration (already-shaped objects are accepted).
* @returns a frozen, fully-populated {@link ServiceConfig}.
* @throws TypeError / Schemastery `ValidationError` on invalid input.
*/
function resolveServiceConfig(raw) {
	const resolved = ServiceConfigSchema(raw ?? {});
	assertValidServiceConfig(resolved);
	return Object.freeze(resolved);
}
export { resolveToolsConfig as _, HooksConfigSchema as a, ServiceConfig as c, ToolsConfigSchema as d, assertValidServiceConfig as f, resolveServiceConfig as g, resolvePromptConfig as h, HooksConfig as i, ServiceConfigSchema as l, resolveHooksConfig as m, CommandsConfigSchema as n, PromptConfig as o, resolveCommandsConfig as p, DEFAULT_SCIP_INDEX_PATHS as r, PromptConfigSchema as s, CommandsConfig as t, ToolsConfig as u };

//# sourceMappingURL=config-c3095d50.js.map