# liwenscip-dsh

SCIP-backed repository semantic graph, denoised IDF-PPR RepoMap and incremental
MoonBit code intelligence for DeepSeek Harness.

English | [中文](README.zh.md)

## Summary

`liwenscip-dsh` indexes a workspace into a semantic graph and gives the model a
small, precise set of tools to navigate it: a token-budgeted RepoMap, symbol
references, call hierarchies, file outlines, dependency subgraphs and index
status. A successful `write` / `edit` / `apply_patch` refreshes the graph
incrementally, so queries stay accurate without re-reading the repository.

The repository is indexed from a SCIP index when one exists (MoonBit, Rust,
TypeScript, Python, Go, …) or from MoonBit source directly. All indexing and
query work runs in-process through a bundled MoonBit kernel; there is no daemon,
network access or required external binary.

## Install

### Option 1: Install directly from GitHub (recommended)

```bash
# Latest main (zero build scripts required; prebuilt ESM + MoonBit kernel included)
dsh plugin --profile web add github:wenhuang2333/liwenscip-dsh

# Pin a specific release tag
dsh plugin --profile web add github:wenhuang2333/liwenscip-dsh#v0.1.0
```

### Option 2: Search & install from DSH Discover (Plugin Market)

1. In DeepSeek Harness, open **Plugins → Experimental plugins** and enable **Custom plugin indexes**.
2. Open **Plugins → Discover → Add index source** and add:
   ```text
   https://raw.githubusercontent.com/wenhuang2333/liwenscip-dsh/market/index.json
   ```
3. Search for **`liwenscip-dsh`** and click **Install**.

### Option 3: Local directory or tarball

```bash
dsh plugin --profile dev add /path/to/liwenscip-dsh
# or
pnpm pack && dsh plugin --profile dev add ./liwenscip-dsh-0.1.0.tgz
```

The bundle ships `cordis.patch.yml` with seven independently toggleable rows.
Requires DeepSeek Harness `>=0.2.0 <0.3.0` and Node.js `>=20`.

## Tools

| Tool | Purpose |
| --- | --- |
| `repograph_map` | Token-budgeted RepoMap ranked by IDF-denoised Personalized PageRank |
| `repograph_refs` | Definitions, per-file reference counts, related implementations |
| `repograph_call_hierarchy` | Incoming callers or outgoing callees of a symbol |
| `repograph_outline` | Declarations of one indexed file |
| `repograph_subgraph` | Ranked file nodes and weighted cross-file edges |
| `repograph_status` | Index counters; optional single-file or full reindex |

Focus paths are workspace-relative. Output is bounded by `max_tokens`,
`limit`, `max_nodes` and `depth`; every tool returns a canonical JSON value that
programmatic callers can consume directly.

## Slash commands

- `/repomap [budget] [focus_file...]` — print the RepoMap for humans, at zero
  model-token cost.
- `/scip-status` — show backend, epoch, file/symbol counts and loaded SCIP
  sources.
- `/scip-reindex [relative_path]` — rebuild one file or the whole workspace.

## Incremental sync

`liwenscip-dsh/hooks` listens to `tools/result`. After a successful `write`,
`edit` or `apply_patch`, it extracts the touched `.mbt` / `.mbti` paths and
schedules a per-file rebuild, debounced per `(workspace, path)`. It only acts on
workspaces the engine already has loaded, never injects model context and never
opens a turn.

## Configuration

```yaml
- id: liwenscip-engine
  name: 'liwenscip-dsh/service'
  config:
    backend: auto
    autoIndexMoonBit: true
    scipIndexPaths:
      - index.scip
      - .liwenscip/index.scip
    defaultMaxTokens: 4096
    maxWorkspaces: 8
    maxIndexedFiles: 2000
    maxFileBytes: 524288
    queryTimeoutMs: 15000
```

Other rows: `tools` (`defaultMaxTokens`, `toolTimeoutMs`), `hooks` (`enabled`,
`debounceMs`, `watchedTools`), `commands` (`defaultBudget`), `prompt` (`order`,
`injectRuntimeSummary`). The optional `lsp` row is disabled by default.

## Architecture

- `liwenscip-dsh/service` registers `ctx.repograph`: an LRU pool of workspace
  sessions, single-flight cold indexing, serialized writes, a path sandbox and
  HMR-safe disposal.
- `src/backends/moonbit-js.ts` adapts the bundled ESM kernel;
  `src/backends/native-cli.ts` is the optional native-CLI provider.
- `src/tools/`, `src/hooks.ts`, `src/commands.ts`, `src/prompt.ts`,
  `src/skill.ts` and `src/lsp.ts` are the Cordis consumers, each independently
  loadable through its own subpath export.

## Model Experience

### Tool schemas and results

#### What the model sees

The model sees six tool definitions with exact names, descriptions and JSON
Schema parameters. Successful calls return compact text: a RepoMap header plus
compressed signatures; definition/reference lines; an indented call tree; an
outline with line ranges; a node/edge list; or index counters. Failures are
surfaced as the harness-standard error envelope.

#### Token effect

Per-request schema cost is fixed but small (six bounded definitions). Result cost
is controlled at the source: RepoMap is capped by `max_tokens` (default 4096),
references by `limit`, hierarchies by `max_nodes`/`depth`, subgraphs by
`max_nodes`. The intended effect is fewer, smaller reads than grep-and-read.

#### KV Cache effect

Tool schemas and their order are stable across turns, so the request prefix is
reusable. Tool results are append-only data and do not invalidate earlier cache
entries.

### System prompt guidance

#### What the model sees

One static section (order `620`) explaining when to call `repograph_map`,
`repograph_refs` and `repograph_call_hierarchy`, and when to read files.

#### Token effect

Roughly 120–160 tokens, present once in the system prefix.

#### KV Cache effect

The section is registered with `interpolate: false` and contains no epoch, count,
path or timestamp. The prompt prefix is byte-identical across turns, so provider
prefix caching is never invalidated by graph state. The optional
`injectRuntimeSummary` context is a separate runtime snapshot and is off by
default.

## Known Limitations and Deferred Work

- **MoonBit-first source indexing.** Direct AST indexing covers MoonBit
  (`.mbt` / `.mbti`). Other languages require a pre-generated `.scip` index;
  there is no built-in per-language indexer.
- **No SCIP generation.** The plugin consumes `.scip` files; it does not run
  `scip-*` indexers for you.
- **Native CLI backend is optional and untested against every platform.** It is
  selected only when configured and available; otherwise the in-process kernel
  is used.
- **No file deletion propagation.** The hook only reindexes existing
  `.mbt` / `.mbti` edits; removing a file from the graph requires a workspace
  reindex.
- **LSP bridge covers four operations only.** Definition, references,
  implementation and hover are mapped; diagnostics, rename, completion and code
  actions are deliberately out of scope.
- **Index is per process.** A second DSH process maintains its own workspace
  sessions; there is no shared on-disk graph cache.
