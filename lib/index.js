import { a as RepoGraphError, c as isAbortError, i as validateWorkspaceRelativePath, l as rethrowAbortOrWrap, n as isPathWithinWorkspace, o as abortErrorFromSignal, r as tryNormalizeRelativePath, s as assertNotDisposed, t as canonicalizeWorkspaceRoot } from "./path-guard-05315fb1.js";
import { _ as resolveToolsConfig, a as HooksConfigSchema, c as ServiceConfig, d as ToolsConfigSchema, f as assertValidServiceConfig, g as resolveServiceConfig, h as resolvePromptConfig, i as HooksConfig, l as ServiceConfigSchema, m as resolveHooksConfig, n as CommandsConfigSchema, o as PromptConfig, p as resolveCommandsConfig, r as DEFAULT_SCIP_INDEX_PATHS, s as PromptConfigSchema, t as CommandsConfig, u as ToolsConfig } from "./config-c3095d50.js";
import { a as MoonBitJsBackend, n as RepoGraphService, o as moonBitJsBackend, s as NativeCliBackend } from "./service-88b7da59.js";
// src/index.ts
/** npm package name. */
const PACKAGE_NAME = "liwenscip-dsh";
/** Package version mirrored from `package.json`. */
const PACKAGE_VERSION = "0.1.0";
/** Cordis plugin names exported by the bundle subpaths. */
const PLUGIN_NAMES = {
	service: "liwenscip-service",
	tools: "liwenscip-tools",
	hooks: "liwenscip-hooks",
	commands: "liwenscip-commands",
	prompt: "liwenscip-prompt",
	skill: "liwenscip-skill",
	lsp: "liwenscip-lsp"
};
/** Row ids used by `cordis.patch.yml`. */
const BUNDLE_ROW_IDS = {
	service: "liwenscip-engine",
	tools: "liwenscip-tools",
	hooks: "liwenscip-hooks",
	commands: "liwenscip-commands",
	prompt: "liwenscip-prompt",
	skill: "liwenscip-skill",
	lsp: "liwenscip-lsp"
};
/** Service key registered on Cordis (`ctx.repograph`). */
const REPOGRAPH_SERVICE_KEY = "repograph";
/** Import specifiers of every Cordis subpath entry. */
const BUNDLE_ENTRY_SPECIFIERS = {
	service: "liwenscip-dsh/service",
	tools: "liwenscip-dsh/tools",
	hooks: "liwenscip-dsh/hooks",
	commands: "liwenscip-dsh/commands",
	prompt: "liwenscip-dsh/prompt",
	skill: "liwenscip-dsh/skill",
	lsp: "liwenscip-dsh/lsp"
};
export { BUNDLE_ENTRY_SPECIFIERS, BUNDLE_ROW_IDS, CommandsConfig, CommandsConfigSchema, DEFAULT_SCIP_INDEX_PATHS, HooksConfig, HooksConfigSchema, MoonBitJsBackend, NativeCliBackend, PACKAGE_NAME, PACKAGE_VERSION, PLUGIN_NAMES, PromptConfig, PromptConfigSchema, REPOGRAPH_SERVICE_KEY, RepoGraphError, RepoGraphService, ServiceConfig, ServiceConfigSchema, ToolsConfig, ToolsConfigSchema, abortErrorFromSignal, assertNotDisposed, assertValidServiceConfig, canonicalizeWorkspaceRoot, isAbortError, isPathWithinWorkspace, moonBitJsBackend, resolveCommandsConfig, resolveHooksConfig, resolvePromptConfig, resolveServiceConfig, resolveToolsConfig, rethrowAbortOrWrap, tryNormalizeRelativePath, validateWorkspaceRelativePath };

//# sourceMappingURL=index.js.map