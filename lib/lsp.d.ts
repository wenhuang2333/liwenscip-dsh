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
import { Context } from "@deepseek-ai/cordis";
import { LspProviderId } from "@deepseek-ai/dsh-lsp";
/** Cordis plugin name surfaced in fiber diagnostics. */
export declare const name = "liwenscip-lsp";
/** Required service: the graph engine that answers position queries. */
export declare const inject: string[];
/** Stable provider identity reserved on `ctx.lsp`. */
export declare const LSP_PROVIDER_ID: LspProviderId;
/** Extensions this provider answers for. */
export declare const EXTENSION_TO_LANGUAGE: Readonly<Record<string, string>>;
/**
 * Register the provider whenever `ctx.lsp` exists.
 *
 * @param ctx - a context that provides `repograph`.
 */
export declare function apply(ctx: Context): void;
//# sourceMappingURL=lsp.d.ts.map