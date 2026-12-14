import path from "node:path";
import { pathToFileURL } from "node:url";
// src/lsp.ts
/**
* `liwenscip-dsh/lsp` — optional SCIP-backed `LspProvider` for MoonBit.
*
* The bridge is deliberately opt-in (disabled in the shipped patch) and
* optional at the dependency level: it activates through `ctx.inject(['lsp'])`
* so profiles without a language-server seam are unaffected. When a real
* `moonbit-lsp` already owns `.mbt`, registration fails with `LSP_CONFLICT`
* and this plugin logs a warning instead of crashing profile startup.
*
* @module liwenscip-dsh/lsp
*/
/** Cordis plugin name surfaced in fiber diagnostics. */
const name = "liwenscip-lsp";
/** Required service: the graph engine that answers position queries. */
const inject = ["repograph"];
/** Stable provider identity reserved on `ctx.lsp`. */
const LSP_PROVIDER_ID = "liwenscip-scip";
/** Extensions this provider answers for. */
const EXTENSION_TO_LANGUAGE = { ".mbt": "moonbit" };
/**
* Register the provider whenever `ctx.lsp` exists.
*
* @param ctx - a context that provides `repograph`.
*/
function apply(ctx) {
	ctx.inject(["lsp"], (inner) => {
		const lsp = inner.get("lsp");
		if (!lsp) return;
		const provider = {
			id: LSP_PROVIDER_ID,
			extensionToLanguage: EXTENSION_TO_LANGUAGE,
			async query(request, signal) {
				const result = await ctx.repograph.positionQuery(request.workspaceRoot, {
					operation: request.operation,
					relativePath: toWorkspaceRelative(request.filePath, request.workspaceRoot),
					line: toOffset(request.position.line),
					character: toOffset(request.position.character)
				}, signal);
				if (request.operation === "hover") {
					const contents = result.hover.trim();
					return {
						kind: "hover",
						hover: contents === "" ? null : { contents }
					};
				}
				return {
					kind: "locations",
					locations: result.locations.map((location) => toLspLocation(request.workspaceRoot, location)),
					resolvedWorkspaceUri: pathToFileURL(request.workspaceRoot).href
				};
			}
		};
		try {
			return lsp.registerProvider(provider);
		} catch (err) {
			if (errorCode(err) === "LSP_CONFLICT") {
				ctx.logger("liwenscip:lsp").warn("another MoonBit language server already owns .mbt; liwenSCIP SCIP bridge stays inactive (%s)", describe(err));
				return;
			}
			throw err;
		}
	});
}
/** Convert an absolute or relative provider path to a POSIX workspace path. */
function toWorkspaceRelative(filePath, workspaceRoot) {
	return (path.isAbsolute(filePath) ? path.relative(workspaceRoot, filePath) : filePath).split(path.sep).join("/");
}
/** Clamp a protocol position component to a non-negative integer. */
function toOffset(value) {
	if (!Number.isFinite(value)) return 0;
	return Math.max(0, Math.trunc(value));
}
/** Build a zero-based LSP range from a SCIP position record. */
function toLspRange(location) {
	return {
		start: {
			line: toOffset(location.startLine),
			character: toOffset(location.startCol)
		},
		end: {
			line: toOffset(location.endLine),
			character: toOffset(location.endCol)
		}
	};
}
/** Map one SCIP position result onto the normalized LSP location shape. */
function toLspLocation(workspaceRoot, location) {
	const absolute = path.isAbsolute(location.file) ? location.file : path.resolve(workspaceRoot, location.file);
	return {
		uri: pathToFileURL(absolute).href,
		range: toLspRange(location)
	};
}
/** Read a stable error code without depending on the optional package at runtime. */
function errorCode(err) {
	if (typeof err !== "object" || err === null) return void 0;
	const code = err.code;
	return typeof code === "string" ? code : void 0;
}
/** Render an arbitrary failure for a one-line warning. */
function describe(err) {
	return err instanceof Error ? err.message : String(err);
}
export { EXTENSION_TO_LANGUAGE, LSP_PROVIDER_ID, apply, inject, name };

//# sourceMappingURL=lsp.js.map