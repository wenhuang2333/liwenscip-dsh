/**
 * `liwenscip-dsh/hooks` — keep the semantic graph fresh after model edits.
 *
 * The hook observes `tools/result`, extracts the file paths a successful
 * `write` / `edit` / `apply_patch` call touched, and schedules a debounced
 * per-file incremental rebuild. It deliberately does nothing else: no model
 * context is injected, no turn is opened, and no workspace is cold-indexed
 * just because a file inside it was edited.
 *
 * @module liwenscip-dsh/hooks
 */
import { Context } from "@deepseek-ai/cordis";
import { i as HooksConfig } from "./config-c2521d94.js";
/** Cordis plugin name surfaced in fiber diagnostics. */
export declare const name = "liwenscip-hooks";
/** Required services: the graph engine and the session working directory. */
export declare const inject: string[];
/** Public configuration schema for the bundle row. */
export declare const Config: import("@deepseek-ai/schemastery").default<HooksConfig>;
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
export declare function extractEditedPaths(toolName: string, args: unknown): string[];
/**
 * Register the incremental-sync hook on the calling Cordis fiber.
 *
 * @param ctx - a context that provides `repograph` and `workingDirectory`.
 * @param config - raw row config; defaults are materialized here.
 */
export declare function apply(ctx: Context, config?: Partial<HooksConfig>): void;
//# sourceMappingURL=hooks.d.ts.map