import { CommandDefinitionId } from "@deepseek-ai/dsh-commands";
import { p as resolveCommandsConfig, t as CommandsConfig } from "./config-c3095d50.js";
import { a as RepoGraphError, r as tryNormalizeRelativePath } from "./path-guard-05315fb1.js";
// src/commands.ts
/** Cordis plugin name surfaced in fiber diagnostics. */
const name = "liwenscip-commands";
/** Required services: the command registry, the graph engine and session cwd. */
const inject = [
	"commands",
	"repograph",
	"workingDirectory"
];
/** Public configuration schema for the bundle row. */
const Config = CommandsConfig;
/** Inclusive RepoMap budget bounds shared with the tools row. */
const MIN_BUDGET = 256;
/** Inclusive upper RepoMap budget bound. */
const MAX_BUDGET = 32768;
/**
* Register `/repomap`, `/scip-status` and `/scip-reindex`.
*
* @param ctx - a context that provides `commands`, `repograph` and `workingDirectory`.
* @param config - raw row config; defaults are materialized here.
*/
function apply(ctx, config) {
	const resolved = resolveCommandsConfig(config);
	const active = /* @__PURE__ */ new Set();
	const track = (promise) => {
		active.add(promise);
		promise.then(() => active.delete(promise), () => active.delete(promise));
		return promise;
	};
	const workspaceOf = (invocation) => ctx.workingDirectory.ensure(invocation.agent, invocation.signal);
	const repomap = {
		definitionId: CommandDefinitionId("liwenscip-dsh/repomap"),
		name: "repomap",
		description: "Build the current workspace RepoMap without spending model tokens.",
		input: { hint: "[budget] [focus_file...]" },
		handler: (invocation) => track((async () => {
			try {
				const parsed = parseBudget(splitArguments(invocation.rawInput), resolved.defaultBudget);
				if (typeof parsed === "string") return {
					kind: "error",
					text: parsed
				};
				const focusFiles = [];
				for (const token of parsed.focusTokens) {
					const normalized = tryNormalizeRelativePath(token);
					if (normalized === void 0) return {
						kind: "error",
						text: `Focus file must be workspace-relative: ${token}`
					};
					focusFiles.push(normalized);
				}
				const workspaceRoot = await workspaceOf(invocation);
				const result = await ctx.repograph.buildRepoMap(workspaceRoot, {
					maxTokens: parsed.budget,
					focusFiles
				}, invocation.signal);
				return {
					kind: "success",
					text: `${`RepoMap · ${formatInteger(result.selectedFiles.length)} files · ${formatInteger(result.usedTokens)}/${formatInteger(result.budgetTokens)} tokens (compression ${formatRatio(result.compressionRatio)}×)`}\n\n${result.content.trim() === "" ? "(empty repository map)" : result.content}`
				};
			} catch (err) {
				return errorResult(err);
			}
		})())
	};
	const status = {
		definitionId: CommandDefinitionId("liwenscip-dsh/scip-status"),
		name: "scip-status",
		description: "Show the repository index backend, epoch, file and symbol counts.",
		handler: (invocation) => track((async () => {
			try {
				if (invocation.rawInput.trim() !== "") return {
					kind: "error",
					text: "/scip-status takes no arguments."
				};
				const workspaceRoot = await workspaceOf(invocation);
				const current = await ctx.repograph.getStatus(workspaceRoot, invocation.signal);
				const lines = [
					`Workspace: ${current.workspaceRoot}`,
					`Backend: ${current.backend}`,
					`Epoch: ${formatInteger(current.epoch)}`,
					`Active files: ${formatInteger(current.activeFiles)}`,
					`Defined symbols: ${formatInteger(current.definedSymbols)}`,
					`Source tokens: ${formatInteger(current.totalSourceTokens)}`,
					`Tokenizer: ${current.tokenizer || "unknown"}`,
					current.scipSources.length === 0 ? "SCIP sources: (none; indexed from MoonBit source)" : `SCIP sources: ${current.scipSources.join(", ")}`
				];
				if (current.truncated) lines.push("Note: the scan stopped at maxIndexedFiles.");
				if (current.warnings.length > 0) lines.push("", "Warnings:", ...current.warnings.map((warning) => `  - ${warning}`));
				return {
					kind: "success",
					text: lines.join("\n")
				};
			} catch (err) {
				return errorResult(err);
			}
		})())
	};
	const reindex = {
		definitionId: CommandDefinitionId("liwenscip-dsh/scip-reindex"),
		name: "scip-reindex",
		description: "Rebuild the whole workspace index, or one file when a path is given.",
		input: { hint: "[relative_path]" },
		handler: (invocation) => track((async () => {
			try {
				const tokens = splitArguments(invocation.rawInput);
				if (tokens.length > 1) return {
					kind: "error",
					text: "Usage: /scip-reindex [relative_path]"
				};
				const workspaceRoot = await workspaceOf(invocation);
				const token = tokens[0];
				if (token === void 0) {
					const current = await ctx.repograph.reindexWorkspace(workspaceRoot, invocation.signal);
					return {
						kind: "success",
						text: `Workspace reindexed · ${formatInteger(current.activeFiles)} files · ${formatInteger(current.definedSymbols)} symbols · epoch ${formatInteger(current.epoch)}`
					};
				}
				const relativePath = tryNormalizeRelativePath(token);
				if (relativePath === void 0) return {
					kind: "error",
					text: `Path must be workspace-relative: ${token}`
				};
				const result = await ctx.repograph.reindexFile(workspaceRoot, relativePath, invocation.signal);
				return {
					kind: "success",
					text: `Reindexed ${result.relativePath} (${result.status}) · ${formatInteger(result.occurrences)} occurrences · epoch ${formatInteger(result.epoch)}`
				};
			} catch (err) {
				return errorResult(err);
			}
		})())
	};
	ctx.effect(function* () {
		yield async () => {
			await Promise.allSettled([...active]);
		};
		yield ctx.commands.register(repomap);
		yield ctx.commands.register(status);
		yield ctx.commands.register(reindex);
	});
}
/** Split one raw command input into whitespace-separated tokens. */
function splitArguments(rawInput) {
	return rawInput.trim().split(/\s+/).filter((token) => token !== "");
}
/**
* Interpret an optional leading numeric token as the RepoMap budget.
*
* @returns the parsed budget/focus tokens, or an error message string.
*/
function parseBudget(tokens, fallback) {
	const first = tokens[0];
	if (first === void 0 || !/^\d+$/.test(first)) return {
		budget: fallback,
		focusTokens: [...tokens]
	};
	const budget = Number.parseInt(first, 10);
	if (!Number.isInteger(budget) || budget < MIN_BUDGET || budget > MAX_BUDGET) return `Budget must be an integer between ${MIN_BUDGET} and ${MAX_BUDGET}.`;
	return {
		budget,
		focusTokens: tokens.slice(1)
	};
}
/** Format a compression ratio without locale-dependent grouping. */
function formatRatio(ratio) {
	if (!Number.isFinite(ratio)) return "0";
	return ratio.toFixed(2);
}
/** Format an integer with no locale-dependent grouping (stable across hosts). */
function formatInteger(value) {
	if (value === void 0 || !Number.isFinite(value)) return "0";
	return String(Math.trunc(value));
}
/** Turn any failure into the readable error text a command surface shows. */
function errorResult(err) {
	if (err instanceof RepoGraphError) return {
		kind: "error",
		text: `[${err.code}] ${err.message}`
	};
	if (err instanceof Error) return {
		kind: "error",
		text: err.message
	};
	return {
		kind: "error",
		text: String(err)
	};
}
export { Config, apply, inject, name };

//# sourceMappingURL=commands.js.map