/**
 * `liwenscip-dsh/prompt` — one KV-cache-stable guidance section.
 *
 * The section text is a module constant with `interpolate: false`: no epoch,
 * file count, timestamp, path or backend name is ever embedded, so the request
 * prefix stays byte-identical across turns and the provider can reuse its
 * prompt cache. Volatile state, when explicitly enabled, goes to a separate
 * runtime context snapshot instead.
 *
 * @module liwenscip-dsh/prompt
 */
import { Context } from "@deepseek-ai/cordis";
import { o as PromptConfig } from "./config-c2521d94.js";
/** Cordis plugin name surfaced in fiber diagnostics. */
export declare const name = "liwenscip-prompt";
/** Required service: the system-prompt registry. */
export declare const inject: string[];
/** Public configuration schema for the bundle row. */
export declare const Config: import("@deepseek-ai/schemastery").default<PromptConfig>;
/** Unique system-prompt section name (stable across releases). */
export declare const GUIDANCE_SECTION_NAME = "liwenscip:repograph-guidance";
/** Runtime-context name used only when `injectRuntimeSummary` is enabled. */
export declare const RUNTIME_CONTEXT_NAME = "liwenscip:repograph-runtime";
/**
 * Static model guidance. Treat this string as a wire constant: changing it
 * changes the prompt prefix for every session and is a deliberate release
 * decision, never a runtime interpolation.
 */
export declare const STATIC_REPOGRAPH_GUIDANCE: string;
/**
 * Register the static guidance section (and optionally a runtime summary).
 *
 * @param ctx - a context that provides `systemPrompt`.
 * @param config - raw row config; defaults are materialized here.
 */
export declare function apply(ctx: Context, config?: Partial<PromptConfig>): void;
//# sourceMappingURL=prompt.d.ts.map