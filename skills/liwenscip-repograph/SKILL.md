---
name: liwenscip-repograph
description: Use the liwenSCIP repository graph to map a codebase, trace symbols and call paths, and read only the files that matter.
whenToUse: Exploring an unfamiliar repository, tracing a definition, reference or call path, or preparing a cross-file refactor.
---

# liwenscip-repograph

The workspace exposes a SCIP-backed semantic graph through six tools. The graph
is cheaper and far more precise than text search: it knows definitions,
references, implementations and call edges across files, and it rebuilds
incrementally after every edit.

## Workflow

Follow the steps in order. Stop as soon as you have the information you need.

### 1. Orient: `repograph_map`

Call `repograph_map` before reading more than a couple of files in an
unfamiliar package.

- Pass the files you are already looking at as `focus_files`, and the names you
  are investigating as `focus_symbols`.
- Start with the default 4096-token budget. Raise it only when the map is too
  coarse to pick a next file; lower it for a quick topology check.
- The map lists compressed signatures, not bodies. Use it to decide *which*
  files deserve a precise read.

### 2. Locate: `repograph_refs`

Use `repograph_refs` for a symbol name, a fuzzy query such as `Parser::parse`,
or a short suffix. It returns:

- every definition site with a 1-based line range,
- the files that reference the symbol and how often,
- related trait/type implementations when `include_related_impls` is true.

This replaces a broad `grep` when you need definitions or reference counts.
When the symbol is not found, prefer a shorter query over guessing at casing.

### 3. Understand structure

- `repograph_call_hierarchy` with `direction: "outgoing"` shows what a function
  calls; `"incoming"` shows what calls it. Use `incoming` before changing a
  signature to enumerate affected call sites.
- `repograph_subgraph` returns ranked file nodes and weighted edges around your
  focus set. Use it for architecture questions ("what is coupled to this
  module?") or as a programmatic seed for further queries.

Keep `depth` and `max_nodes` small first; grow them only when the result is
truncated and you still need more.

### 4. Read precisely

Once the graph points at concrete files and lines:

1. Call `repograph_outline` on the file to see every declaration and its range.
2. Use `read` with that range. Do not read a whole file that the outline
   already summarized.

## Tool selection rules

| Need | Tool |
| --- | --- |
| Global structure, "where do I start?" | `repograph_map` |
| Definition sites, reference counts, impls | `repograph_refs` |
| Callers or callees of one symbol | `repograph_call_hierarchy` |
| Declarations inside one file | `repograph_outline` |
| Coupling, ranked neighbours, architecture | `repograph_subgraph` |
| Index health, manual rebuild | `repograph_status` |

Prefer these tools over `grep` whenever the question is about symbols or
structure. Keep `grep` for literal text, configuration keys and comments.

## Index freshness

Edits made through `write`, `edit` and `apply_patch` refresh the index
incrementally and silently; no action is required. Call
`repograph_status` when:

- the repository changed outside the session (another process, a branch switch),
- a query keeps returning stale results,
- you need the backend, epoch, file or symbol counts.

`repograph_status` with `action: "reindex_file"` rebuilds one file;
`action: "reindex_workspace"` forces a full rescan and is expensive. Both
actions mutate shared index state, so do not issue them speculatively.

## Budget and output discipline

- RepoMap content scales with `max_tokens`; the useful default is 4096.
- Reference and hierarchy results are capped (`limit`, `max_nodes`, `depth`).
  A `truncated: true` flag means raise the cap deliberately, not reflexively.
- Never paste a large map back into a message; summarize the files it selected.

## Failure handling

| Error code | Meaning | Recovery |
| --- | --- | --- |
| `REPOGRAPH_WORKSPACE_REQUIRED` | The call has no Agent session workspace. | Retry from a session, or ask the user to open the workspace. |
| `REPOGRAPH_PATH_OUTSIDE_WORKSPACE` | A path escaped the workspace. | Use a workspace-relative path; never `..` or absolute paths. |
| `REPOGRAPH_FILE_NOT_INDEXED` | The file is not in the graph. | Re-run `repograph_map`, or reindex the file explicitly. |
| `REPOGRAPH_SYMBOL_NOT_FOUND` | No definition matched the query. | Shorten the query or search a different spelling. |
| `REPOGRAPH_FILE_TOO_LARGE` | The file exceeds `maxFileBytes`. | Read a range with `read` instead of reindexing. |
| `REPOGRAPH_KERNEL_ERROR` | The kernel rejected the request. | Treat the index as unhealthy; run `/scip-reindex`. |

## Anti-patterns

- Reading every file in a package "to be safe" before calling `repograph_map`.
- Using `grep` to count references when `repograph_refs` already knows them.
- Asking for `depth: 6` and `max_nodes: 200` on the first call.
- Reindexing the whole workspace after every small edit; the hook already does
  the right incremental work.
