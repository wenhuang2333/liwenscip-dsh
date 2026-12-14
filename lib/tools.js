import { _ as resolveToolsConfig, u as ToolsConfig } from "./config-c3095d50.js";
import { ToolArgsError, defineTool } from "@deepseek-ai/dsh-tools";
import { a as RepoGraphError, r as tryNormalizeRelativePath } from "./path-guard-05315fb1.js";
// src/tools/shared.ts
/**
* Resolve the workspace root of the Agent driving a tool call.
*
* A call outside an Agent session has no workspace to index, so it fails with
* the stable `REPOGRAPH_WORKSPACE_REQUIRED` domain code instead of guessing at
* a process cwd. Any caller cancellation is respected before the filesystem
* validation inside `workingDirectory.ensure`.
*
* @param ctx - the tool plugin's Cordis context.
* @param exec - the tool run context (caller Agent + cancellation).
* @returns the canonical absolute workspace root.
* @throws RepoGraphError `REPOGRAPH_WORKSPACE_REQUIRED` without a caller Agent.
*/
async function sessionResolveWorkspace(ctx, exec) {
	const agent = exec.agent;
	if (!agent) throw new RepoGraphError("liwenSCIP tools require an Agent session workspace; retry the call from a session", "REPOGRAPH_WORKSPACE_REQUIRED");
	exec.signal.throwIfAborted();
	return ctx.workingDirectory.ensure(agent, exec.signal);
}
/** Treat model arguments as an untyped record; arrays and null are rejected. */
function argumentRecord(args) {
	if (typeof args === "object" && args !== null && !Array.isArray(args)) return args;
	return {};
}
/** Read a required, non-blank string argument or raise a correctable failure. */
function requireNonEmptyString(record, key) {
	const value = record[key];
	if (typeof value !== "string" || value.trim() === "") throw new ToolArgsError([`${key} must be a non-empty string`]);
	return value.trim();
}
/**
* Resolve one required workspace-relative path argument.
*
* Lexical normalization only — the service applies the full `realpath`
* symlink check before touching disk.
*/
function requireRelativePath(record, key) {
	const normalized = tryNormalizeRelativePath(record[key]);
	if (normalized === void 0) throw new ToolArgsError([`${key} must be a non-empty workspace-relative path without "..", absolute prefixes or null bytes`]);
	return normalized;
}
/**
* Resolve an optional array of workspace-relative paths, preserving order and
* dropping exact duplicates.
*/
function optionalRelativePaths(record, key) {
	const value = record[key];
	if (value === void 0 || value === null) return [];
	if (!Array.isArray(value)) throw new ToolArgsError([`${key} must be an array of workspace-relative paths`]);
	const seen = /* @__PURE__ */ new Set();
	const paths = [];
	const violations = [];
	for (const [index, entry] of value.entries()) {
		const normalized = tryNormalizeRelativePath(entry);
		if (normalized === void 0) {
			violations.push(`${key}[${index}] must be a workspace-relative path`);
			continue;
		}
		if (seen.has(normalized)) continue;
		seen.add(normalized);
		paths.push(normalized);
	}
	if (violations.length > 0) throw new ToolArgsError(violations);
	return paths;
}
/**
* Resolve an optional integer argument and enforce an inclusive range.
*
* `defineTool` already rejects non-integers through the `integer` schema node;
* this helper is the authoritative bounds check because the schema DSL carries
* no `minimum` / `maximum` keywords.
*/
function optionalIntInRange(record, key, min, max, fallback) {
	const value = record[key];
	if (value === void 0 || value === null) return fallback;
	if (typeof value !== "number" || !Number.isFinite(value) || !Number.isInteger(value)) throw new ToolArgsError([`${key} must be an integer between ${min} and ${max}`]);
	if (value < min || value > max) throw new ToolArgsError([`${key} must be between ${min} and ${max} (received ${value})`]);
	return value;
}
/** Resolve an optional array of non-empty strings (order preserved). */
function optionalStringArray(record, key) {
	const value = record[key];
	if (value === void 0 || value === null) return [];
	if (!Array.isArray(value)) throw new ToolArgsError([`${key} must be an array of strings`]);
	const strings = [];
	const violations = [];
	for (const [index, entry] of value.entries()) {
		if (typeof entry !== "string" || entry.trim() === "") {
			violations.push(`${key}[${index}] must be a non-empty string`);
			continue;
		}
		strings.push(entry.trim());
	}
	if (violations.length > 0) throw new ToolArgsError(violations);
	return strings;
}
/** Coerce a possibly non-finite number to a stable fallback. */
function finiteNumber(value, fallback) {
	return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}
/** Resolve an optional boolean argument with a default. */
function optionalBoolean(record, key, fallback) {
	const value = record[key];
	return typeof value === "boolean" ? value : fallback;
}
/** Clamp an arbitrary number into an inclusive integer range. Pure. */
function clampInteger(value, min, max, fallback) {
	if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
	const integer = Math.trunc(value);
	if (integer < min) return min;
	if (integer > max) return max;
	return integer;
}
/** Narrow any value to a plain record. Pure and total. */
function asRecord(value) {
	if (typeof value !== "object" || value === null || Array.isArray(value)) return void 0;
	return value;
}
/** Read a string field from an unknown record. Pure and total. */
function readString(record, key) {
	if (!record) return void 0;
	const value = record[key];
	return typeof value === "string" ? value : void 0;
}
/** Read a finite number field from an unknown record. Pure and total. */
function readNumber(record, key) {
	if (!record) return void 0;
	const value = record[key];
	return typeof value === "number" && Number.isFinite(value) ? value : void 0;
}
/** Read a boolean field from an unknown record. Pure and total. */
function readBoolean(record, key) {
	if (!record) return void 0;
	const value = record[key];
	return typeof value === "boolean" ? value : void 0;
}
/** Read a string array field from an unknown record. Pure and total. */
function readStringArray(record, key) {
	if (!record) return void 0;
	const value = record[key];
	if (!Array.isArray(value)) return void 0;
	return value.filter((entry) => typeof entry === "string");
}
/** Read an array of records from an unknown record. Pure and total. */
function readRecordArray(record, key) {
	if (!record) return [];
	const value = record[key];
	if (!Array.isArray(value)) return [];
	return value.map((entry) => asRecord(entry)).filter((entry) => entry !== void 0);
}
/** Read the replay-safe `meta` payload of a completed tool result. Pure. */
function resultMeta(result) {
	return asRecord(result?.meta);
}
/** Build one plain-text content block. Pure. */
function textBlock(text) {
	return [{
		type: "text",
		text
	}];
}
/** Format an integer with no locale-dependent grouping (replay stable). */
function formatInteger(value) {
	if (value === void 0 || !Number.isFinite(value)) return "0";
	return String(Math.trunc(value));
}
/** Truncate one line to `max` code units, marking the cut with an ellipsis. */
function truncateLine(text, max) {
	if (text.length <= max) return text;
	return `${text.slice(0, Math.max(0, max - 1))}…`;
}
/** Join bounded lines, appending an overflow marker when the cap was hit. */
function joinBounded(lines, maxLines) {
	if (lines.length <= maxLines) return lines.join("\n");
	const kept = lines.slice(0, Math.max(0, maxLines));
	kept.push(`… ${lines.length - maxLines} more`);
	return kept.join("\n");
}
// src/tools/repograph-call-hierarchy.ts
/** Model-facing tool name. */
const CALL_HIERARCHY_TOOL_NAME = "repograph_call_hierarchy";
const MAX_RENDER_LINES = 200;
/**
* Build the `repograph_call_hierarchy` definition.
*
* @param ctx - tools plugin context.
* @param config - resolved tools configuration.
* @returns a registry-ready tool definition.
*/
function createCallHierarchyTool(ctx, config) {
	return defineTool({
		name: CALL_HIERARCHY_TOOL_NAME,
		description: "Walk the call graph around one symbol: `outgoing` lists what it calls, `incoming` lists what calls it. Use it to find affected call sites before changing a function signature or to understand a control-flow path without reading every file. Pair it with repograph_refs for plain references.",
		timeoutMs: config.toolTimeoutMs,
		isConcurrencySafe: () => true,
		parameters: {
			symbol_query: {
				type: "string",
				required: true,
				description: "Symbol name or fuzzy query to root the traversal at."
			},
			direction: {
				type: "string",
				enum: ["outgoing", "incoming"],
				description: "Traverse callees (outgoing, default) or callers (incoming)."
			},
			depth: {
				type: "integer",
				description: `Traversal depth (1-6, default 3).`
			},
			max_nodes: {
				type: "integer",
				description: `Maximum nodes returned (1-200, default 60).`
			}
		},
		output: {
			schema: {
				type: "object",
				properties: {
					found: {
						type: "boolean",
						required: true
					},
					query: {
						type: "string",
						required: true
					},
					direction: {
						type: "string",
						enum: ["outgoing", "incoming"],
						required: true
					},
					depth: {
						type: "integer",
						required: true
					},
					root: {
						required: true,
						oneOf: [{ type: "null" }, {
							type: "object",
							properties: {
								symbol: {
									type: "string",
									required: true
								},
								call_count: {
									type: "integer",
									required: true
								},
								children: {
									type: "array",
									required: true
								}
							},
							additionalProperties: false
						}]
					}
				},
				additionalProperties: false
			},
			render(_args, value) {
				const record = asRecord(value);
				if (!record) return textBlock("Call hierarchy unavailable.");
				const query = readString(record, "query") ?? "";
				const direction = readString(record, "direction") === "incoming" ? "incoming" : "outgoing";
				if (readBoolean(record, "found") !== true) return textBlock(`No indexed symbol matched \`${query}\` (${direction}).`);
				const root = asRecord(record["root"]);
				if (!root) return textBlock(`Symbol \`${query}\` has no ${direction} calls.`);
				const lines = [`Call hierarchy (${direction}) · depth ${formatInteger(readNumber(record, "depth") ?? 0)}`];
				appendTree(root, 0, lines);
				return textBlock(lines.join("\n"));
			},
			presentationMeta(_args, value) {
				const record = asRecord(value);
				const root = asRecord(record?.["root"]);
				return {
					found: readBoolean(record, "found") ?? false,
					nodes: root ? countNodes(root) : 0,
					direction: readString(record, "direction") ?? "outgoing",
					depth: readNumber(record, "depth") ?? 0
				};
			}
		},
		async execute(args, exec) {
			exec.signal.throwIfAborted();
			const record = argumentRecord(args);
			const symbolQuery = requireNonEmptyString(record, "symbol_query");
			const direction = record["direction"] === "incoming" ? "incoming" : "outgoing";
			const workspaceRoot = await sessionResolveWorkspace(ctx, exec);
			const depth = optionalIntInRange(record, "depth", 1, 6, 3);
			const maxNodes = optionalIntInRange(record, "max_nodes", 1, 200, 60);
			const result = await ctx.repograph.callHierarchy(workspaceRoot, {
				symbolQuery,
				direction,
				depth,
				maxNodes
			}, exec.signal);
			return {
				found: result.found,
				query: result.query,
				direction: result.direction,
				depth: finiteNumber(result.depth, depth),
				root: result.root ? toCanonicalTree(result.root) : null
			};
		},
		presentCall(args) {
			const record = asRecord(args);
			if (!record) return void 0;
			const query = record["symbol_query"];
			if (typeof query !== "string" || query.trim() === "") return void 0;
			return {
				card: "generic",
				kind: "search",
				title: `Call hierarchy (${record["direction"] === "incoming" ? "incoming" : "outgoing"}) · ${truncateLine(query.trim(), 50)}`
			};
		},
		presentResult(args, result) {
			const meta = resultMeta(result);
			if (!meta) return void 0;
			const direction = readString(meta, "direction") ?? "outgoing";
			if (readBoolean(meta, "found") !== true) {
				const query = readString(asRecord(args), "symbol_query") ?? "";
				return {
					card: "generic",
					title: `Call hierarchy · not found${query ? `: ${truncateLine(query, 40)}` : ""}`
				};
			}
			return {
				card: "generic",
				title: `Call hierarchy (${direction}) · ${formatInteger(readNumber(meta, "nodes") ?? 0)} nodes`
			};
		}
	});
}
/** Convert one backend call-tree node into the canonical snake_case shape. */
function toCanonicalTree(node) {
	return {
		symbol: node.symbol,
		call_count: finiteNumber(node.callCount, 0),
		children: node.children.map(toCanonicalTree)
	};
}
/** Append one tree node and its descendants with two-space indentation. */
function appendTree(node, depth, lines) {
	if (lines.length >= MAX_RENDER_LINES) return;
	const symbol = readString(node, "symbol") ?? "?";
	const calls = readNumber(node, "call_count") ?? 0;
	const label = calls > 0 ? `${symbol} (${formatInteger(calls)} calls)` : symbol;
	lines.push(`${"  ".repeat(depth)}${truncateLine(label, 160)}`);
	for (const child of readRecordArray(node, "children")) {
		if (lines.length >= MAX_RENDER_LINES) {
			lines.push(`${"  ".repeat(depth)}…`);
			return;
		}
		appendTree(child, depth + 1, lines);
	}
}
/** Count every node in a canonical call tree. */
function countNodes(node) {
	let total = 1;
	for (const child of readRecordArray(node, "children")) total += countNodes(child);
	return total;
}
// src/tools/repograph-map.ts
/** Model-facing tool name. */
const REPO_MAP_TOOL_NAME = "repograph_map";
/** Inclusive upper token-budget bound. */
const REPO_MAP_MAX_TOKENS = 32768;
/**
* Build the `repograph_map` definition for one tools configuration.
*
* @param ctx - tools plugin context (provides `repograph` and `workingDirectory`).
* @param config - resolved tools configuration.
* @returns a registry-ready tool definition.
*/
function createRepoMapTool(ctx, config) {
	return defineTool({
		name: REPO_MAP_TOOL_NAME,
		description: "Build a token-budgeted semantic repository map (RepoMap) for the current workspace. It ranks files with IDF-denoised Personalized PageRank seeded by focus files or symbols, then prints compressed signatures instead of full source. Use it before exploring an unfamiliar module or planning a cross-file refactor; focus_files and focus_symbols are the files and names you are already reading or thinking about.",
		timeoutMs: config.toolTimeoutMs,
		isConcurrencySafe: () => true,
		parameters: {
			focus_files: {
				type: "array",
				items: { type: "string" },
				description: "Workspace-relative file paths used as PageRank seed nodes."
			},
			focus_symbols: {
				type: "array",
				items: { type: "string" },
				description: "Symbol names or query strings used as PageRank seed nodes."
			},
			max_tokens: {
				type: "integer",
				description: `Token budget for the rendered map (256-${REPO_MAP_MAX_TOKENS}).`
			},
			exclude_focus_files: {
				type: "boolean",
				description: "Omit focus files from the rendered map (default true)."
			},
			show_line_numbers: {
				type: "boolean",
				description: "Prefix signature lines with 1-based line numbers (default true)."
			},
			enable_idf: {
				type: "boolean",
				description: "Enable cross-file IDF edge denoising (default true)."
			}
		},
		output: {
			schema: {
				type: "object",
				properties: {
					workspace_root: {
						type: "string",
						required: true
					},
					used_tokens: {
						type: "integer",
						required: true
					},
					budget_tokens: {
						type: "integer",
						required: true
					},
					compression_ratio: {
						type: "number",
						required: true
					},
					selected_files: {
						type: "array",
						items: { type: "string" },
						required: true
					},
					content: {
						type: "string",
						required: true
					}
				},
				additionalProperties: false
			},
			render(_args, value) {
				const record = asRecord(value);
				const selected = readStringArray(record, "selected_files") ?? [];
				const used = readNumber(record, "used_tokens") ?? 0;
				const budget = readNumber(record, "budget_tokens") ?? 0;
				const content = readString(record, "content") ?? "";
				const header = `RepoMap · ${formatInteger(selected.length)} files · ${formatInteger(used)}/${formatInteger(budget)} tokens`;
				return textBlock(content === "" ? `${header}\n\n(empty repository map)` : `${header}\n\n${content}`);
			},
			presentationMeta(_args, value) {
				const record = asRecord(value);
				return {
					files: (readStringArray(record, "selected_files") ?? []).length,
					usedTokens: readNumber(record, "used_tokens") ?? 0,
					budgetTokens: readNumber(record, "budget_tokens") ?? 0
				};
			}
		},
		async execute(args, exec) {
			exec.signal.throwIfAborted();
			const record = argumentRecord(args);
			const workspaceRoot = await sessionResolveWorkspace(ctx, exec);
			const maxTokens = optionalIntInRange(record, "max_tokens", 256, REPO_MAP_MAX_TOKENS, config.defaultMaxTokens);
			const result = await ctx.repograph.buildRepoMap(workspaceRoot, {
				focusFiles: optionalRelativePaths(record, "focus_files"),
				focusSymbols: optionalStringArray(record, "focus_symbols"),
				maxTokens,
				enableIdf: optionalBoolean(record, "enable_idf", true),
				excludeFocus: optionalBoolean(record, "exclude_focus_files", true),
				showLineNumbers: optionalBoolean(record, "show_line_numbers", true)
			}, exec.signal);
			return {
				workspace_root: workspaceRoot,
				used_tokens: finiteNumber(result.usedTokens, 0),
				budget_tokens: finiteNumber(result.budgetTokens, maxTokens),
				compression_ratio: finiteNumber(result.compressionRatio, 0),
				selected_files: [...result.selectedFiles],
				content: typeof result.content === "string" ? result.content : ""
			};
		},
		presentCall(args) {
			const record = asRecord(args);
			if (!record) return void 0;
			const budget = clampInteger(record["max_tokens"], 256, REPO_MAP_MAX_TOKENS, config.defaultMaxTokens);
			const focus = readStringArray(record, "focus_files") ?? [];
			const title = `RepoMap (budget ${formatInteger(budget)} tokens)`;
			return focus.length === 0 ? {
				card: "generic",
				kind: "search",
				title
			} : {
				card: "generic",
				kind: "search",
				title,
				locations: focus.map((path) => ({ path }))
			};
		},
		presentResult(args, result) {
			const meta = resultMeta(result);
			if (!meta) return asRecord(args) ? {
				card: "generic",
				title: "RepoMap"
			} : void 0;
			const files = readNumber(meta, "files") ?? 0;
			const used = readNumber(meta, "usedTokens") ?? 0;
			const budget = readNumber(meta, "budgetTokens") ?? 0;
			return {
				card: "generic",
				title: `RepoMap · ${formatInteger(files)} files · ${formatInteger(used)}/${formatInteger(budget)} tokens`
			};
		}
	});
}
// src/tools/repograph-outline.ts
/** Model-facing tool name. */
const OUTLINE_TOOL_NAME = "repograph_outline";
/**
* Build the `repograph_outline` definition.
*
* @param ctx - tools plugin context.
* @param config - resolved tools configuration.
* @returns a registry-ready tool definition.
*/
function createOutlineTool(ctx, config) {
	return defineTool({
		name: OUTLINE_TOOL_NAME,
		description: "List every symbol defined in one indexed file with its kind, 1-based line range and SCIP symbol id. Use it to choose precise read ranges or to confirm which declarations a file owns before editing; it returns declarations only, never source text.",
		timeoutMs: config.toolTimeoutMs,
		isConcurrencySafe: () => true,
		parameters: { relative_path: {
			type: "string",
			required: true,
			description: "Workspace-relative path of an indexed file, for example `src/parser.mbt`."
		} },
		output: {
			schema: {
				type: "object",
				properties: {
					relative_path: {
						type: "string",
						required: true
					},
					definitions: {
						type: "array",
						required: true,
						items: {
							type: "object",
							properties: {
								name: {
									type: "string",
									required: true
								},
								kind: {
									type: "integer",
									required: true
								},
								start_line: {
									type: "integer",
									required: true
								},
								end_line: {
									type: "integer",
									required: true
								},
								symbol: {
									type: "string",
									required: true
								}
							},
							additionalProperties: false
						}
					}
				},
				additionalProperties: false
			},
			render(_args, value) {
				const record = asRecord(value);
				if (!record) return textBlock("File outline unavailable.");
				const relativePath = readString(record, "relative_path") ?? "?";
				const definitions = readRecordArray(record, "definitions");
				if (definitions.length === 0) return textBlock(`Outline · ${relativePath}\n\n(no indexed declarations)`);
				const lines = [`Outline · ${relativePath} · ${formatInteger(definitions.length)} symbols`, ""];
				for (const definition of definitions) {
					const start = readNumber(definition, "start_line") ?? 0;
					const end = readNumber(definition, "end_line") ?? start;
					const range = end > start ? `${start}-${end}` : `${start}`;
					const kind = symbolKindName(readNumber(definition, "kind") ?? -1);
					const name = readString(definition, "name") ?? "?";
					const symbol = readString(definition, "symbol") ?? "";
					const suffix = symbol === "" ? "" : `  [${truncateLine(symbol, 80)}]`;
					lines.push(`  ${range}  ${kind}  ${name}${suffix}`);
				}
				return textBlock(joinBounded(lines, 400));
			},
			presentationMeta(_args, value) {
				return { definitions: readRecordArray(asRecord(value), "definitions").length };
			}
		},
		async execute(args, exec) {
			exec.signal.throwIfAborted();
			const relativePath = requireRelativePath(argumentRecord(args), "relative_path");
			const workspaceRoot = await sessionResolveWorkspace(ctx, exec);
			const result = await ctx.repograph.symbolOutline(workspaceRoot, relativePath, exec.signal);
			return {
				relative_path: result.relativePath,
				definitions: result.definitions.map((definition) => ({
					name: definition.name,
					kind: finiteNumber(definition.kind, -1),
					start_line: finiteNumber(definition.startLine, 0),
					end_line: finiteNumber(definition.endLine, 0),
					symbol: definition.symbol
				}))
			};
		},
		presentCall(args) {
			const record = asRecord(args);
			if (!record) return void 0;
			const path = record["relative_path"];
			if (typeof path !== "string" || path.trim() === "") return void 0;
			return {
				card: "generic",
				kind: "read",
				title: `Outline · ${truncateLine(path.trim(), 60)}`,
				locations: [{ path: path.trim() }]
			};
		},
		presentResult(args, result) {
			const meta = resultMeta(result);
			if (!meta) return void 0;
			const path = readString(asRecord(args), "relative_path") ?? "";
			const definitions = readNumber(meta, "definitions") ?? 0;
			return {
				card: "generic",
				title: `Outline · ${truncateLine(path, 40)} · ${formatInteger(definitions)} symbols`
			};
		}
	});
}
/** Human label for a numeric SCIP symbol kind (unknown kinds render as `sym`). */
function symbolKindName(kind) {
	switch (kind) {
		case 1: return "module";
		case 2: return "namespace";
		case 3: return "package";
		case 4: return "class";
		case 5: return "method";
		case 6: return "property";
		case 7: return "field";
		case 8: return "constructor";
		case 9: return "enum";
		case 10: return "trait";
		case 11: return "function";
		case 12: return "variable";
		case 13: return "constant";
		case 21: return "enum-member";
		case 22: return "struct";
		case 23: return "event";
		case 24: return "operator";
		case 25: return "type-param";
		default: return "sym";
	}
}
// src/tools/repograph-refs.ts
/** Model-facing tool name. */
const REFS_TOOL_NAME = "repograph_refs";
/**
* Build the `repograph_refs` definition.
*
* @param ctx - tools plugin context.
* @param config - resolved tools configuration.
* @returns a registry-ready tool definition.
*/
function createRefsTool(ctx, config) {
	return defineTool({
		name: REFS_TOOL_NAME,
		description: "Find an exact symbol and report where it is defined, which files reference it, and how often. Resolves fuzzy name queries against the SCIP index. Prefer this over a broad regular-expression grep when you need definitions, reference counts or related trait/type implementations; use repograph_outline once you know the file.",
		timeoutMs: config.toolTimeoutMs,
		isConcurrencySafe: () => true,
		parameters: {
			symbol_query: {
				type: "string",
				required: true,
				description: "Symbol name or fuzzy query, for example `Parser::parse` or `parse_expr`."
			},
			include_related_impls: {
				type: "boolean",
				description: "Include related trait/type implementations (default true)."
			},
			limit: {
				type: "integer",
				description: `Maximum reference files reported (1-200, default 40).`
			}
		},
		output: {
			schema: {
				type: "object",
				properties: {
					found: {
						type: "boolean",
						required: true
					},
					query: {
						type: "string",
						required: true
					},
					symbol: {
						type: "string",
						required: true
					},
					definitions: {
						type: "array",
						required: true,
						items: {
							type: "object",
							properties: {
								file: {
									type: "string",
									required: true
								},
								line: {
									type: "integer",
									required: true
								},
								end_line: {
									type: "integer",
									required: true
								},
								name: {
									type: "string",
									required: true
								},
								kind: {
									type: "integer",
									required: true
								}
							},
							additionalProperties: false
						}
					},
					references: {
						type: "array",
						required: true,
						items: {
							type: "object",
							properties: {
								file: {
									type: "string",
									required: true
								},
								count: {
									type: "integer",
									required: true
								}
							},
							additionalProperties: false
						}
					},
					truncated: {
						type: "boolean",
						required: true
					}
				},
				additionalProperties: false
			},
			render(_args, value) {
				const record = asRecord(value);
				if (!record) return textBlock("Symbol references unavailable.");
				const query = readString(record, "query") ?? "";
				if (readBoolean(record, "found") !== true) return textBlock(`No indexed symbol matched \`${query}\`.`);
				const lines = [];
				const definitions = readRecordArray(record, "definitions");
				const references = readRecordArray(record, "references");
				const symbol = readString(record, "symbol");
				lines.push(`Symbol: ${symbol || query} · ${formatInteger(definitions.length)} definitions · ${formatInteger(references.length)} referencing files`);
				if (definitions.length > 0) {
					lines.push("", "Definitions:");
					for (const definition of definitions) {
						const file = readString(definition, "file") ?? "?";
						const line = readNumber(definition, "line") ?? 0;
						const end = readNumber(definition, "end_line") ?? line;
						const name = readString(definition, "name") ?? "?";
						const range = end > line ? `${line}-${end}` : `${line}`;
						lines.push(`  ${file}:${range}  ${name}`);
					}
				}
				if (references.length > 0) {
					lines.push("", "Referenced by:");
					for (const reference of references) {
						const file = readString(reference, "file") ?? "?";
						const count = readNumber(reference, "count") ?? 0;
						lines.push(`  ${file}  ×${formatInteger(count)}`);
					}
				}
				if (readBoolean(record, "truncated") === true) lines.push("", "(reference list truncated by limit)");
				return textBlock(joinBounded(lines, 220));
			},
			presentationMeta(_args, value) {
				const record = asRecord(value);
				return {
					found: readBoolean(record, "found") ?? false,
					definitions: readRecordArray(record, "definitions").length,
					references: readRecordArray(record, "references").length,
					truncated: readBoolean(record, "truncated") ?? false
				};
			}
		},
		async execute(args, exec) {
			exec.signal.throwIfAborted();
			const record = argumentRecord(args);
			const symbolQuery = requireNonEmptyString(record, "symbol_query");
			const workspaceRoot = await sessionResolveWorkspace(ctx, exec);
			const limit = optionalIntInRange(record, "limit", 1, 200, 40);
			const result = await ctx.repograph.findSymbolRefs(workspaceRoot, {
				symbolQuery,
				includeRelatedImpls: optionalBoolean(record, "include_related_impls", true),
				limit
			}, exec.signal);
			return {
				found: result.found,
				query: result.query,
				symbol: result.symbol,
				definitions: result.definitions.map((definition) => ({
					file: definition.file,
					line: finiteNumber(definition.line, 0),
					end_line: finiteNumber(definition.endLine, 0),
					name: definition.name,
					kind: finiteNumber(definition.kind, -1)
				})),
				references: result.references.map((reference) => ({
					file: reference.file,
					count: finiteNumber(reference.count, 0)
				})),
				truncated: result.truncated
			};
		},
		presentCall(args) {
			const record = asRecord(args);
			if (!record) return void 0;
			const query = record["symbol_query"];
			if (typeof query !== "string" || query.trim() === "") return void 0;
			return {
				card: "generic",
				kind: "search",
				title: `References · ${truncateLine(query.trim(), 60)}`
			};
		},
		presentResult(args, result) {
			const meta = resultMeta(result);
			if (!meta) return void 0;
			if (readBoolean(meta, "found") !== true) {
				const query = readString(asRecord(args), "symbol_query") ?? "";
				return {
					card: "generic",
					title: `References · not found${query ? `: ${truncateLine(query, 40)}` : ""}`
				};
			}
			const definitions = readNumber(meta, "definitions") ?? 0;
			const references = readNumber(meta, "references") ?? 0;
			return {
				card: "generic",
				title: `References · ${formatInteger(definitions)} definitions · ${formatInteger(references)} files`
			};
		}
	});
}
// src/tools/repograph-status.ts
/** Model-facing tool name. */
const STATUS_TOOL_NAME = "repograph_status";
/**
* Build the `repograph_status` definition.
*
* @param ctx - tools plugin context.
* @param config - resolved tools configuration.
* @returns a registry-ready tool definition.
*/
function createStatusTool(ctx, config) {
	return defineTool({
		name: STATUS_TOOL_NAME,
		description: "Inspect the repository index: backend, epoch, indexed file and symbol counts, tokenizer and loaded SCIP sources. The default `status` action is a pure read. `reindex_file` rebuilds one file after an external change and `reindex_workspace` forces a full rescan; both mutate the index and are not concurrency-safe.",
		timeoutMs: config.toolTimeoutMs,
		isConcurrencySafe: (args) => (args.action ?? "status") === "status",
		parameters: {
			action: {
				type: "string",
				enum: [
					"status",
					"reindex_file",
					"reindex_workspace"
				],
				description: "Read status (default) or trigger an incremental rebuild."
			},
			relative_path: {
				type: "string",
				description: "Required when action is `reindex_file`; workspace-relative path."
			}
		},
		output: {
			schema: {
				type: "object",
				properties: {
					action: {
						type: "string",
						enum: [
							"status",
							"reindex_file",
							"reindex_workspace"
						],
						required: true
					},
					workspace_root: {
						type: "string",
						required: true
					},
					backend: {
						type: "string",
						enum: ["moonbit-js", "native-cli"],
						required: true
					},
					epoch: {
						type: "integer",
						required: true
					},
					active_files: {
						type: "integer",
						required: true
					},
					defined_symbols: {
						type: "integer",
						required: true
					},
					total_source_tokens: {
						type: "integer",
						required: true
					},
					tokenizer: {
						type: "string",
						required: true
					},
					scip_sources: {
						type: "array",
						items: { type: "string" },
						required: true
					},
					reindexed_path: { type: "string" }
				},
				additionalProperties: false
			},
			render(_args, value) {
				const record = asRecord(value);
				if (!record) return textBlock("Repository index status unavailable.");
				const action = readString(record, "action") ?? "status";
				const lines = [];
				if (action === "reindex_file") {
					lines.push(`Reindexed ${readString(record, "reindexed_path") ?? "(unknown file)"}`);
					lines.push("");
				} else if (action === "reindex_workspace") {
					lines.push("Workspace reindexed.");
					lines.push("");
				}
				lines.push("Repository index");
				lines.push(`  backend:          ${readString(record, "backend") ?? "unknown"}`);
				lines.push(`  epoch:            ${formatInteger(readNumber(record, "epoch"))}`);
				lines.push(`  active files:     ${formatInteger(readNumber(record, "active_files"))}`);
				lines.push(`  defined symbols:  ${formatInteger(readNumber(record, "defined_symbols"))}`);
				lines.push(`  source tokens:    ${formatInteger(readNumber(record, "total_source_tokens"))}`);
				lines.push(`  tokenizer:        ${readString(record, "tokenizer") || "unknown"}`);
				const sources = readStringArray(record, "scip_sources") ?? [];
				lines.push(sources.length === 0 ? "  scip sources:     (none; indexed from MoonBit source)" : `  scip sources:     ${sources.join(", ")}`);
				return textBlock(joinBounded(lines, 60));
			},
			presentationMeta(_args, value) {
				const record = asRecord(value);
				return {
					action: readString(record, "action") ?? "status",
					epoch: readNumber(record, "epoch") ?? 0,
					activeFiles: readNumber(record, "active_files") ?? 0,
					definedSymbols: readNumber(record, "defined_symbols") ?? 0
				};
			}
		},
		async execute(args, exec) {
			exec.signal.throwIfAborted();
			const record = argumentRecord(args);
			const action = record["action"] === "reindex_file" || record["action"] === "reindex_workspace" ? record["action"] : "status";
			const workspaceRoot = await sessionResolveWorkspace(ctx, exec);
			let status;
			let reindexedPath;
			if (action === "reindex_file") {
				const relativePath = requireRelativePath(record, "relative_path");
				reindexedPath = (await ctx.repograph.reindexFile(workspaceRoot, relativePath, exec.signal)).relativePath;
				status = await ctx.repograph.getStatus(workspaceRoot, exec.signal);
			} else if (action === "reindex_workspace") status = await ctx.repograph.reindexWorkspace(workspaceRoot, exec.signal);
			else status = await ctx.repograph.getStatus(workspaceRoot, exec.signal);
			const canonical = {
				action,
				workspace_root: workspaceRoot,
				backend: status.backend,
				epoch: finiteNumber(status.epoch, 0),
				active_files: finiteNumber(status.activeFiles, 0),
				defined_symbols: finiteNumber(status.definedSymbols, 0),
				total_source_tokens: finiteNumber(status.totalSourceTokens, 0),
				tokenizer: status.tokenizer,
				scip_sources: [...status.scipSources]
			};
			return reindexedPath === void 0 ? canonical : {
				...canonical,
				reindexed_path: reindexedPath
			};
		},
		presentCall(args) {
			const record = asRecord(args);
			if (!record) return void 0;
			const action = record["action"];
			if (action === "reindex_file" || action === "reindex_workspace") {
				const title = action === "reindex_file" ? `Reindex file · ${truncateLine(String(record["relative_path"] ?? "?"), 50)}` : "Reindex workspace";
				const path = record["relative_path"];
				return typeof path === "string" && path !== "" ? {
					card: "generic",
					kind: "other",
					title,
					locations: [{ path }]
				} : {
					card: "generic",
					kind: "other",
					title
				};
			}
			return {
				card: "generic",
				kind: "read",
				title: "Repository index status"
			};
		},
		presentResult(_args, result) {
			const meta = resultMeta(result);
			if (!meta) return void 0;
			const action = readString(meta, "action") ?? "status";
			if (action === "reindex_file") return {
				card: "generic",
				title: `Reindexed · epoch ${formatInteger(readNumber(meta, "epoch"))}`
			};
			if (action === "reindex_workspace") return {
				card: "generic",
				title: `Workspace reindexed · ${formatInteger(readNumber(meta, "activeFiles"))} files · epoch ${formatInteger(readNumber(meta, "epoch"))}`
			};
			return {
				card: "generic",
				title: `Index status · ${formatInteger(readNumber(meta, "activeFiles"))} files · ${formatInteger(readNumber(meta, "definedSymbols"))} symbols · epoch ${formatInteger(readNumber(meta, "epoch"))}`
			};
		}
	});
}
// src/tools/repograph-subgraph.ts
/** Model-facing tool name. */
const SUBGRAPH_TOOL_NAME = "repograph_subgraph";
/**
* Build the `repograph_subgraph` definition.
*
* @param ctx - tools plugin context.
* @param config - resolved tools configuration.
* @returns a registry-ready tool definition.
*/
function createSubgraphTool(ctx, config) {
	return defineTool({
		name: SUBGRAPH_TOOL_NAME,
		description: "Return the file-level dependency subgraph around focus files or symbols: ranked nodes with PPR scores and weighted cross-file edges. Use it for architecture questions (what forms the core of this subsystem, what is coupled to this file) and as a programmatic seed for further repograph_refs or repograph_call_hierarchy calls.",
		timeoutMs: config.toolTimeoutMs,
		isConcurrencySafe: () => true,
		parameters: {
			focus_files: {
				type: "array",
				items: { type: "string" },
				description: "Workspace-relative files used as PageRank seeds."
			},
			focus_symbols: {
				type: "array",
				items: { type: "string" },
				description: "Symbol names or queries used as PageRank seeds."
			},
			max_nodes: {
				type: "integer",
				description: `Maximum file nodes (1-100, default 30).`
			},
			enable_idf: {
				type: "boolean",
				description: "Enable cross-file IDF edge denoising (default true)."
			}
		},
		output: {
			schema: {
				type: "object",
				properties: {
					nodes: {
						type: "array",
						required: true,
						items: {
							type: "object",
							properties: {
								id: {
									type: "integer",
									required: true
								},
								path: {
									type: "string",
									required: true
								},
								score: {
									type: "number",
									required: true
								},
								is_focus: {
									type: "boolean",
									required: true
								}
							},
							additionalProperties: false
						}
					},
					edges: {
						type: "array",
						required: true,
						items: {
							type: "object",
							properties: {
								src: {
									type: "integer",
									required: true
								},
								dst: {
									type: "integer",
									required: true
								},
								weight: {
									type: "number",
									required: true
								}
							},
							additionalProperties: false
						}
					},
					truncated: {
						type: "boolean",
						required: true
					}
				},
				additionalProperties: false
			},
			render(_args, value) {
				const record = asRecord(value);
				if (!record) return textBlock("Dependency subgraph unavailable.");
				const nodes = readRecordArray(record, "nodes");
				const edges = readRecordArray(record, "edges");
				if (nodes.length === 0) return textBlock("(no dependency subgraph; check focus paths and symbols)");
				const pathById = /* @__PURE__ */ new Map();
				for (const node of nodes) {
					const id = readNumber(node, "id");
					const path = readString(node, "path");
					if (id !== void 0 && path !== void 0) pathById.set(id, path);
				}
				const lines = [`Dependency subgraph · ${formatInteger(nodes.length)} nodes · ${formatInteger(edges.length)} edges`, ""];
				for (const node of nodes) {
					const focus = readBoolean(node, "is_focus") === true ? "[focus] " : "";
					const path = readString(node, "path") ?? "?";
					const score = readNumber(node, "score") ?? 0;
					lines.push(`  ${focus}${path}  score=${score.toFixed(3)}`);
				}
				if (edges.length > 0) {
					lines.push("", "Edges:");
					for (const edge of edges) {
						const src = readNumber(edge, "src");
						const dst = readNumber(edge, "dst");
						const weight = readNumber(edge, "weight") ?? 0;
						const srcPath = src === void 0 ? void 0 : pathById.get(src);
						const dstPath = dst === void 0 ? void 0 : pathById.get(dst);
						if (srcPath === void 0 || dstPath === void 0) continue;
						lines.push(`  ${truncateLine(srcPath, 60)} -> ${truncateLine(dstPath, 60)}  w=${weight.toFixed(3)}`);
					}
				}
				if (readBoolean(record, "truncated") === true) lines.push("", "(node list truncated by max_nodes)");
				return textBlock(joinBounded(lines, 260));
			},
			presentationMeta(_args, value) {
				const record = asRecord(value);
				return {
					nodes: readRecordArray(record, "nodes").length,
					edges: readRecordArray(record, "edges").length,
					truncated: readBoolean(record, "truncated") ?? false
				};
			}
		},
		async execute(args, exec) {
			exec.signal.throwIfAborted();
			const record = argumentRecord(args);
			const workspaceRoot = await sessionResolveWorkspace(ctx, exec);
			const maxNodes = optionalIntInRange(record, "max_nodes", 1, 100, 30);
			const result = await ctx.repograph.querySubgraph(workspaceRoot, {
				focusFiles: optionalRelativePaths(record, "focus_files"),
				focusSymbols: optionalStringArray(record, "focus_symbols"),
				maxNodes,
				enableIdf: optionalBoolean(record, "enable_idf", true)
			}, exec.signal);
			return {
				nodes: result.nodes.map((node) => ({
					id: finiteNumber(node.id, 0),
					path: node.path,
					score: finiteNumber(node.score, 0),
					is_focus: node.isFocus
				})),
				edges: result.edges.map((edge) => ({
					src: finiteNumber(edge.src, 0),
					dst: finiteNumber(edge.dst, 0),
					weight: finiteNumber(edge.weight, 0)
				})),
				truncated: result.truncated
			};
		},
		presentCall(args) {
			const record = asRecord(args);
			if (!record) return void 0;
			const maxNodes = clampInteger(record["max_nodes"], 1, 100, 30);
			const focus = readStringArray(record, "focus_files") ?? [];
			const title = `Subgraph (up to ${formatInteger(maxNodes)} nodes)`;
			return focus.length === 0 ? {
				card: "generic",
				kind: "search",
				title
			} : {
				card: "generic",
				kind: "search",
				title,
				locations: focus.map((path) => ({ path }))
			};
		},
		presentResult(_args, result) {
			const meta = resultMeta(result);
			if (!meta) return void 0;
			return {
				card: "generic",
				title: `Subgraph · ${formatInteger(readNumber(meta, "nodes") ?? 0)} nodes · ${formatInteger(readNumber(meta, "edges") ?? 0)} edges`
			};
		}
	});
}
// src/tools/index.ts
/** Cordis plugin name surfaced in fiber diagnostics. */
const name = "liwenscip-tools";
/** Required services: the tool registry, the graph engine and session cwd. */
const inject = [
	"tools",
	"repograph",
	"workingDirectory"
];
/** Public configuration schema for the bundle row. */
const Config = ToolsConfig;
/** Every model-facing tool name registered by this row, in registration order. */
const REPOGRAPH_TOOL_NAMES = [
	REPO_MAP_TOOL_NAME,
	REFS_TOOL_NAME,
	CALL_HIERARCHY_TOOL_NAME,
	OUTLINE_TOOL_NAME,
	SUBGRAPH_TOOL_NAME,
	STATUS_TOOL_NAME
];
/**
* Register all six tools on the calling Cordis fiber.
*
* @param ctx - a context that provides `tools`, `repograph` and `workingDirectory`.
* @param config - raw row config; defaults are materialized here so direct
*   programmatic activation behaves exactly like profile activation.
*/
function apply(ctx, config) {
	const resolved = resolveToolsConfig(config);
	ctx.effect(function* () {
		yield ctx.tools.register(createRepoMapTool(ctx, resolved));
		yield ctx.tools.register(createRefsTool(ctx, resolved));
		yield ctx.tools.register(createCallHierarchyTool(ctx, resolved));
		yield ctx.tools.register(createOutlineTool(ctx, resolved));
		yield ctx.tools.register(createSubgraphTool(ctx, resolved));
		yield ctx.tools.register(createStatusTool(ctx, resolved));
	});
}
export { CALL_HIERARCHY_TOOL_NAME, Config, OUTLINE_TOOL_NAME, REFS_TOOL_NAME, REPOGRAPH_TOOL_NAMES, REPO_MAP_TOOL_NAME, STATUS_TOOL_NAME, SUBGRAPH_TOOL_NAME, apply, createCallHierarchyTool, createOutlineTool, createRefsTool, createRepoMapTool, createStatusTool, createSubgraphTool, inject, name, resolveToolsConfig };

//# sourceMappingURL=tools.js.map