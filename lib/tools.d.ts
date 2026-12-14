/**
 * `liwenscip-dsh/tools` — register the six model-facing repository-graph tools.
 *
 * Each definition is a first-party `defineTool` declaration (typed parameters,
 * canonical lossless-JSON output, pure Native/presentation projections and a
 * cooperative timeout). Registration is effect-owned so unloading or HMR
 * removes every tool and nothing else.
 *
 * @module liwenscip-dsh/tools
 */
import { Context } from "@deepseek-ai/cordis";
import { _ as resolveToolsConfig, u as ToolsConfig } from "./config-c2521d94.js";
import { ToolDefinition } from "@deepseek-ai/dsh-tools";
/** Model-facing tool name. */
export declare const REPO_MAP_TOOL_NAME = "repograph_map";
/**
 * Build the `repograph_map` definition for one tools configuration.
 *
 * @param ctx - tools plugin context (provides `repograph` and `workingDirectory`).
 * @param config - resolved tools configuration.
 * @returns a registry-ready tool definition.
 */
export declare function createRepoMapTool(ctx: Context, config: ToolsConfig): ToolDefinition;
/** Model-facing tool name. */
export declare const REFS_TOOL_NAME = "repograph_refs";
/**
 * Build the `repograph_refs` definition.
 *
 * @param ctx - tools plugin context.
 * @param config - resolved tools configuration.
 * @returns a registry-ready tool definition.
 */
export declare function createRefsTool(ctx: Context, config: ToolsConfig): ToolDefinition;
/** Model-facing tool name. */
export declare const CALL_HIERARCHY_TOOL_NAME = "repograph_call_hierarchy";
/**
 * Build the `repograph_call_hierarchy` definition.
 *
 * @param ctx - tools plugin context.
 * @param config - resolved tools configuration.
 * @returns a registry-ready tool definition.
 */
export declare function createCallHierarchyTool(ctx: Context, config: ToolsConfig): ToolDefinition;
/** Model-facing tool name. */
export declare const OUTLINE_TOOL_NAME = "repograph_outline";
/**
 * Build the `repograph_outline` definition.
 *
 * @param ctx - tools plugin context.
 * @param config - resolved tools configuration.
 * @returns a registry-ready tool definition.
 */
export declare function createOutlineTool(ctx: Context, config: ToolsConfig): ToolDefinition;
/** Model-facing tool name. */
export declare const SUBGRAPH_TOOL_NAME = "repograph_subgraph";
/**
 * Build the `repograph_subgraph` definition.
 *
 * @param ctx - tools plugin context.
 * @param config - resolved tools configuration.
 * @returns a registry-ready tool definition.
 */
export declare function createSubgraphTool(ctx: Context, config: ToolsConfig): ToolDefinition;
/** Model-facing tool name. */
export declare const STATUS_TOOL_NAME = "repograph_status";
/**
 * Build the `repograph_status` definition.
 *
 * @param ctx - tools plugin context.
 * @param config - resolved tools configuration.
 * @returns a registry-ready tool definition.
 */
export declare function createStatusTool(ctx: Context, config: ToolsConfig): ToolDefinition;
/** Cordis plugin name surfaced in fiber diagnostics. */
export declare const name = "liwenscip-tools";
/** Required services: the tool registry, the graph engine and session cwd. */
export declare const inject: string[];
/** Public configuration schema for the bundle row. */
export declare const Config: import("@deepseek-ai/schemastery").default<ToolsConfig>;
/** Every model-facing tool name registered by this row, in registration order. */
export declare const REPOGRAPH_TOOL_NAMES: readonly ["repograph_map", "repograph_refs", "repograph_call_hierarchy", "repograph_outline", "repograph_subgraph", "repograph_status"];
/** One registered model-facing tool name. */
export type RepoGraphToolName = (typeof REPOGRAPH_TOOL_NAMES)[number];
/**
 * Register all six tools on the calling Cordis fiber.
 *
 * @param ctx - a context that provides `tools`, `repograph` and `workingDirectory`.
 * @param config - raw row config; defaults are materialized here so direct
 *   programmatic activation behaves exactly like profile activation.
 */
export declare function apply(ctx: Context, config?: Partial<ToolsConfig>): void;
export { resolveToolsConfig };
//# sourceMappingURL=tools.d.ts.map