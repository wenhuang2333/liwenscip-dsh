/**
 * `liwenscip-dsh/commands` — human-facing slash commands for the graph.
 *
 * These handlers run entirely in the UI stream: they never call the model and
 * consume no tokens. Every registration and in-flight handler is owned by one
 * `ctx.effect`, disposed LIFO, so HMR cannot leave a command pointing at a
 * disposed engine.
 *
 * @module liwenscip-dsh/commands
 */
import { Context } from "@deepseek-ai/cordis";
import { t as CommandsConfig } from "./config-c2521d94.js";
/** Cordis plugin name surfaced in fiber diagnostics. */
export declare const name = "liwenscip-commands";
/** Required services: the command registry, the graph engine and session cwd. */
export declare const inject: string[];
/** Public configuration schema for the bundle row. */
export declare const Config: import("@deepseek-ai/schemastery").default<CommandsConfig>;
/**
 * Register `/repomap`, `/scip-status` and `/scip-reindex`.
 *
 * @param ctx - a context that provides `commands`, `repograph` and `workingDirectory`.
 * @param config - raw row config; defaults are materialized here.
 */
export declare function apply(ctx: Context, config?: Partial<CommandsConfig>): void;
//# sourceMappingURL=commands.d.ts.map