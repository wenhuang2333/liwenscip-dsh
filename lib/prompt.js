import { h as resolvePromptConfig, o as PromptConfig } from "./config-c3095d50.js";
// src/prompt.ts
/** Cordis plugin name surfaced in fiber diagnostics. */
const name = "liwenscip-prompt";
/** Required service: the system-prompt registry. */
const inject = ["systemPrompt"];
/** Public configuration schema for the bundle row. */
const Config = PromptConfig;
/** Unique system-prompt section name (stable across releases). */
const GUIDANCE_SECTION_NAME = "liwenscip:repograph-guidance";
/** Runtime-context name used only when `injectRuntimeSummary` is enabled. */
const RUNTIME_CONTEXT_NAME = "liwenscip:repograph-runtime";
/** Context ordering: after the first-party runtime contexts (max 210). */
const RUNTIME_CONTEXT_ORDER = 5e3;
/**
* Static model guidance. Treat this string as a wire constant: changing it
* changes the prompt prefix for every session and is a deliberate release
* decision, never a runtime interpolation.
*/
const STATIC_REPOGRAPH_GUIDANCE = [
	"## Repository graph (liwenSCIP)",
	"",
	"This workspace exposes a SCIP-backed repository semantic graph.",
	"",
	"1. Before exploring an unfamiliar package or planning a cross-file refactor, call `repograph_map` for a token-budgeted structural overview instead of reading many files.",
	"2. To locate a definition, its references or an implementation, call `repograph_refs`; to understand call paths, call `repograph_call_hierarchy`; to list one file's declarations, call `repograph_outline`.",
	"3. Read files only after the graph has pointed at concrete files and lines. Edits refresh the graph incrementally; call `repograph_status` when you suspect it is stale."
].join("\n");
/**
* Register the static guidance section (and optionally a runtime summary).
*
* @param ctx - a context that provides `systemPrompt`.
* @param config - raw row config; defaults are materialized here.
*/
function apply(ctx, config) {
	const resolved = resolvePromptConfig(config);
	ctx.effect(() => ctx.systemPrompt.section({
		name: GUIDANCE_SECTION_NAME,
		order: resolved.order,
		interpolate: false,
		text: STATIC_REPOGRAPH_GUIDANCE
	}));
	if (resolved.injectRuntimeSummary) ctx.effect(() => ctx.systemPrompt.context({
		name: RUNTIME_CONTEXT_NAME,
		order: RUNTIME_CONTEXT_ORDER,
		interpolate: false,
		text: () => runtimeSummary(ctx)
	}));
}
/**
* Build the optional runtime summary without throwing.
*
* Only stable, non-counting facts are surfaced; a missing or disposed engine
* contributes nothing rather than failing prompt assembly.
*/
function runtimeSummary(ctx) {
	try {
		const repograph = ctx.get("repograph");
		if (!repograph) return "";
		return `liwenSCIP repository graph is available (backend: ${repograph.backendName}).`;
	} catch {
		return "";
	}
}
export { Config, GUIDANCE_SECTION_NAME, RUNTIME_CONTEXT_NAME, STATIC_REPOGRAPH_GUIDANCE, apply, inject, name };

//# sourceMappingURL=prompt.js.map