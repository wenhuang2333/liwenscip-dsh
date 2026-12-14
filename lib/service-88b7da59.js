import { accessSync, constants, existsSync, realpathSync } from "node:fs";
import path from "node:path";
import { Service } from "@deepseek-ai/cordis";
import { execFile } from "node:child_process";
import { a as RepoGraphError, i as validateWorkspaceRelativePath, l as rethrowAbortOrWrap, o as abortErrorFromSignal, s as assertNotDisposed, t as canonicalizeWorkspaceRoot } from "./path-guard-05315fb1.js";
import { c as ServiceConfig, g as resolveServiceConfig } from "./config-c3095d50.js";
import { lstat, readFile, readdir } from "node:fs/promises";
import { pathToFileURL } from "node:url";
// src/backends/native-cli.ts
/**
* Optional native-CLI backend.
*
* Invokes a configured `liwenscip` executable through `node:child_process
* .execFile` (never a shell string) or a duck-typed `ctx.subprocess` service.
* The CLI protocol is one JSON request on stdin and one JSON response on stdout:
*
*   `<binary> repograph <operation>` with `{ ... }` on stdin.
*
* Large payloads (workspace scans, source text) therefore never touch argv.
* Cancellation is forwarded through the `AbortSignal`; missing binaries and
* spawn failures map to `REPOGRAPH_BACKEND_UNAVAILABLE`.
*
* @module liwenscip-dsh/backends/native-cli
*/
const MAX_OUTPUT_BYTES = 33554432;
const STDERR_TAIL = 2048;
function asSubprocess(value) {
	if (typeof value !== "object" || value === null) return void 0;
	const candidate = value;
	return typeof candidate["execFile"] === "function" ? candidate : void 0;
}
/** Native subprocess provider. */
var NativeCliBackend = class {
	config;
	subprocess;
	name = "native-cli";
	constructor(config, subprocess) {
		this.config = config;
		this.subprocess = subprocess;
	}
	/** True when the configured executable exists and is executable. */
	isAvailable() {
		const binary = this.binaryPath();
		if (!binary) return false;
		try {
			accessSync(binary, constants.X_OK);
			return true;
		} catch {
			return false;
		}
	}
	async createSession(workspaceRoot, signal) {
		const binary = this.binaryPath();
		if (!binary || !this.isAvailable()) throw new RepoGraphError(`Native liwenscip CLI is unavailable: ${this.config.nativeCliPath ?? "(nativeCliPath not configured)"}`, "REPOGRAPH_BACKEND_UNAVAILABLE");
		signal?.throwIfAborted();
		let response;
		try {
			response = await this.invoke(binary, "session-create", { workspace_root: workspaceRoot }, workspaceRoot, signal);
		} catch (err) {
			rethrowAbortOrWrap(err, "REPOGRAPH_BACKEND_UNAVAILABLE", "Failed to start the native liwenscip CLI");
		}
		return new NativeCliSession(this, binary, workspaceRoot, typeof response["session_id"] === "string" ? response["session_id"] : "");
	}
	destroySession(session) {
		session.dispose();
	}
	/**
	* Run one CLI operation and validate its JSON envelope.
	*
	* @internal — exposed to the session adapter.
	*/
	async invoke(binary, operation, payload, cwd, signal) {
		signal?.throwIfAborted();
		const args = ["repograph", operation];
		const body = JSON.stringify(payload);
		let stdout;
		let stderr = "";
		try {
			const subprocess = asSubprocess(this.subprocess);
			if (subprocess) {
				const normalized = normalizeSubprocessResult(await raceWithAbort(Promise.resolve(subprocess.execFile(binary, args, {
					cwd,
					input: body,
					signal,
					timeout: this.config.queryTimeoutMs
				})), signal));
				stdout = normalized.stdout;
				stderr = normalized.stderr;
				if (normalized.code !== 0) throw new Error(`native CLI exited with code ${normalized.code}: ${stderr.slice(-2048)}`);
			} else {
				const result = await execFileAsync(binary, args, body, cwd, this.config.queryTimeoutMs, signal);
				stdout = result.stdout;
				stderr = result.stderr;
			}
		} catch (err) {
			if (signal?.aborted) throw abortErrorFromSignal(signal);
			const code = err.code;
			if (code === "ENOENT" || code === "EACCES") throw new RepoGraphError(`Native liwenscip CLI is unavailable: ${binary}`, "REPOGRAPH_BACKEND_UNAVAILABLE", { cause: err });
			rethrowAbortOrWrap(err, "REPOGRAPH_KERNEL_ERROR", `Native CLI ${operation} failed`);
		}
		const parsed = parseCliResponse(stdout, operation, stderr);
		if (parsed["ok"] !== true) throw cliFailure(parsed, operation);
		return parsed;
	}
	binaryPath() {
		const configured = this.config.nativeCliPath;
		if (!configured) return void 0;
		if (path.isAbsolute(configured)) return configured;
		if (configured.includes("/") || configured.includes("\\")) return path.resolve(process.cwd(), configured);
		for (const directory of (process.env.PATH ?? "").split(path.delimiter)) {
			if (!directory) continue;
			const candidate = path.join(directory, configured);
			if (existsSync(candidate)) return candidate;
		}
	}
};
var NativeCliSession = class {
	backend;
	binary;
	sessionId;
	workspaceRoot;
	scip = /* @__PURE__ */ new Set();
	closed = false;
	constructor(backend, binary, workspaceRoot, sessionId) {
		this.backend = backend;
		this.binary = binary;
		this.sessionId = sessionId;
		this.workspaceRoot = workspaceRoot;
	}
	get scipSources() {
		return [...this.scip];
	}
	dispose() {
		if (this.closed) return;
		this.closed = true;
		if (!this.sessionId) return;
		this.backend.invoke(this.binary, "session-destroy", {
			workspace_root: this.workspaceRoot,
			session_id: this.sessionId
		}, this.workspaceRoot).catch(() => void 0);
	}
	async loadScip(relativePath, bytes, signal) {
		const response = await this.call("scip-load", {
			relative_path: relativePath,
			total_bytes: bytes.byteLength
		}, signal);
		this.scip.add(relativePath);
		return {
			relativePath,
			documents: numberField$1(response, "documents"),
			externalSymbols: numberField$1(response, "externalSymbols"),
			activeFiles: numberField$1(response, "activeFiles"),
			definedSymbols: numberField$1(response, "definedSymbols"),
			epoch: numberField$1(response, "epoch")
		};
	}
	async indexWorkspace(scan, signal) {
		const response = await this.call("index-workspace", { scan: {
			...scan,
			scipSources: scan.scipSources.map((source) => ({
				relativePath: source.relativePath,
				size: source.size
			}))
		} }, signal);
		return {
			activeFiles: numberField$1(response, "activeFiles"),
			definedSymbols: numberField$1(response, "definedSymbols"),
			epoch: numberField$1(response, "epoch"),
			warnings: numberField$1(response, "warnings")
		};
	}
	async reindexFile(file, signal) {
		const response = await this.call("reindex-file", {
			relative_path: file.relativePath,
			pkg_dir: file.pkgDir,
			role: file.role,
			content: file.content
		}, signal);
		const status = response["status"] === "source-registered" ? "source-registered" : "reindexed";
		return {
			relativePath: stringField$1(response, "relativePath", file.relativePath),
			status,
			epoch: numberField$1(response, "epoch"),
			occurrences: numberField$1(response, "occurrences"),
			warnings: numberField$1(response, "warnings")
		};
	}
	async removeFile(relativePath, signal) {
		const response = await this.call("remove-file", { relative_path: relativePath }, signal);
		this.scip.delete(relativePath);
		return {
			relativePath,
			removed: response["removed"] === true,
			epoch: numberField$1(response, "epoch")
		};
	}
	async registerSource(relativePath, content, signal) {
		return (await this.call("register-source", {
			relative_path: relativePath,
			content
		}, signal))["registered"] === true;
	}
	async buildRepoMap(request, signal) {
		const response = await this.call("repo-map", { request }, signal);
		return {
			usedTokens: numberField$1(response, "usedTokens"),
			budgetTokens: numberField$1(response, "budgetTokens"),
			compressionRatio: numberField$1(response, "compressionRatio"),
			selectedFiles: stringArrayField$1(response, "selectedFiles"),
			content: stringField$1(response, "content")
		};
	}
	async findSymbolRefs(request, signal) {
		const response = await this.call("find-refs", { request }, signal);
		return {
			found: response["found"] === true,
			query: request.symbolQuery,
			symbol: stringField$1(response, "symbol"),
			candidates: recordArrayField$1(response, "candidates").map((candidate) => ({
				symbol: stringField$1(candidate, "symbol"),
				name: stringField$1(candidate, "name"),
				kind: numberField$1(candidate, "kind", -1)
			})),
			definitions: recordArrayField$1(response, "definitions").map((definition) => ({
				file: stringField$1(definition, "file"),
				line: numberField$1(definition, "line"),
				endLine: numberField$1(definition, "endLine"),
				name: stringField$1(definition, "name"),
				kind: numberField$1(definition, "kind", -1)
			})),
			references: recordArrayField$1(response, "references").map((reference) => ({
				file: stringField$1(reference, "file"),
				count: numberField$1(reference, "count")
			})),
			truncated: response["truncated"] === true
		};
	}
	async callHierarchy(request, signal) {
		const response = await this.call("call-hierarchy", { request }, signal);
		const root = recordField$1(response, "root");
		const direction = response["direction"] === "incoming" ? "incoming" : "outgoing";
		return {
			found: response["found"] === true,
			query: stringField$1(response, "query", request.symbolQuery),
			direction,
			depth: numberField$1(response, "depth"),
			root: root ? callTreeFrom$1(root) : null
		};
	}
	async symbolOutline(relativePath, signal) {
		const response = await this.call("outline", { relative_path: relativePath }, signal);
		return {
			relativePath: stringField$1(response, "relativePath", relativePath),
			definitions: recordArrayField$1(response, "definitions").map((definition) => ({
				name: stringField$1(definition, "name"),
				kind: numberField$1(definition, "kind", -1),
				startLine: numberField$1(definition, "startLine"),
				endLine: numberField$1(definition, "endLine"),
				symbol: stringField$1(definition, "symbol")
			}))
		};
	}
	async querySubgraph(request, signal) {
		const response = await this.call("subgraph", { request }, signal);
		return {
			nodes: recordArrayField$1(response, "nodes").map((node) => ({
				id: numberField$1(node, "id"),
				path: stringField$1(node, "path"),
				score: numberField$1(node, "score"),
				isFocus: node["isFocus"] === true
			})),
			edges: recordArrayField$1(response, "edges").map((edge) => ({
				src: numberField$1(edge, "src"),
				dst: numberField$1(edge, "dst"),
				weight: numberField$1(edge, "weight")
			})),
			truncated: response["truncated"] === true
		};
	}
	async positionQuery(request, signal) {
		const response = await this.call("position-query", { request }, signal);
		return {
			symbol: stringField$1(response, "symbol"),
			locations: recordArrayField$1(response, "locations").map((location) => ({
				file: stringField$1(location, "file"),
				startLine: numberField$1(location, "startLine"),
				startCol: numberField$1(location, "startCol"),
				endLine: numberField$1(location, "endLine"),
				endCol: numberField$1(location, "endCol")
			})),
			hover: stringField$1(response, "hover")
		};
	}
	async getStatus(signal) {
		const response = await this.call("status", {}, signal);
		return {
			epoch: numberField$1(response, "epoch"),
			activeFiles: numberField$1(response, "activeFiles"),
			definedSymbols: numberField$1(response, "definedSymbols"),
			totalSourceTokens: numberField$1(response, "totalSourceTokens"),
			tokenizer: stringField$1(response, "tokenizer"),
			files: stringArrayField$1(response, "files")
		};
	}
	async call(operation, payload, signal) {
		if (this.closed) throw new RepoGraphError("Native CLI session has already been destroyed", "REPOGRAPH_BACKEND_UNAVAILABLE");
		signal?.throwIfAborted();
		return this.backend.invoke(this.binary, operation, {
			...payload,
			workspace_root: this.workspaceRoot,
			session_id: this.sessionId
		}, this.workspaceRoot, signal);
	}
};
function execFileAsync(binary, args, stdin, cwd, timeoutMs, signal) {
	return new Promise((resolve, reject) => {
		const child = execFile(binary, args, {
			cwd,
			encoding: "utf8",
			maxBuffer: MAX_OUTPUT_BYTES,
			timeout: timeoutMs,
			windowsHide: true,
			signal
		}, (error, stdout, stderr) => {
			if (error) {
				const wrapped = error;
				if (typeof stderr === "string" && stderr.length > 0) wrapped.stderr = stderr;
				reject(wrapped);
				return;
			}
			resolve({
				stdout,
				stderr
			});
		});
		child.stdin?.on("error", () => void 0);
		child.stdin?.end(stdin);
	});
}
function normalizeSubprocessResult(result) {
	if (typeof result === "string") return {
		stdout: result,
		stderr: "",
		code: 0
	};
	if (typeof result === "object" && result !== null) {
		const record = result;
		return {
			stdout: typeof record["stdout"] === "string" ? record["stdout"] : "",
			stderr: typeof record["stderr"] === "string" ? record["stderr"] : "",
			code: typeof record["code"] === "number" ? record["code"] : record["ok"] === false ? 1 : 0
		};
	}
	throw new RepoGraphError("ctx.subprocess returned an unsupported result shape", "REPOGRAPH_BACKEND_UNAVAILABLE");
}
function raceWithAbort(promise, signal) {
	if (!signal) return promise;
	if (signal.aborted) return Promise.reject(abortErrorFromSignal(signal));
	return new Promise((resolve, reject) => {
		const onAbort = () => reject(abortErrorFromSignal(signal));
		signal.addEventListener("abort", onAbort, { once: true });
		promise.then((value) => {
			signal.removeEventListener("abort", onAbort);
			resolve(value);
		}, (error) => {
			signal.removeEventListener("abort", onAbort);
			reject(error);
		});
	});
}
function parseCliResponse(stdout, operation, stderr) {
	const text = stdout.trim();
	if (text === "") throw new RepoGraphError(`Native CLI ${operation} produced no output${stderr ? `: ${stderr.slice(-2048)}` : ""}`, "REPOGRAPH_KERNEL_ERROR");
	let parsed;
	try {
		parsed = JSON.parse(text);
	} catch (err) {
		throw new RepoGraphError(`Native CLI ${operation} produced malformed JSON: ${text.slice(0, STDERR_TAIL)}`, "REPOGRAPH_KERNEL_ERROR", { cause: err });
	}
	if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new RepoGraphError(`Native CLI ${operation} produced a non-object response`, "REPOGRAPH_KERNEL_ERROR");
	return parsed;
}
function cliFailure(response, operation) {
	const error = stringField$1(response, "error", "unknown_error");
	if (error === "file_not_indexed") return new RepoGraphError(`File is not indexed (${operation})`, "REPOGRAPH_FILE_NOT_INDEXED");
	if (error === "symbol_not_found") return new RepoGraphError(`Symbol was not found (${operation})`, "REPOGRAPH_SYMBOL_NOT_FOUND");
	return new RepoGraphError(`Native liwenscip CLI rejected ${operation}: ${error}`, "REPOGRAPH_KERNEL_ERROR");
}
function callTreeFrom$1(record) {
	return {
		symbol: stringField$1(record, "symbol"),
		callCount: numberField$1(record, "callCount"),
		children: recordArrayField$1(record, "children").map(callTreeFrom$1)
	};
}
function isRecord$1(value) {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
function recordField$1(record, key) {
	const value = record[key];
	return isRecord$1(value) ? value : void 0;
}
function recordArrayField$1(record, key) {
	const value = record[key];
	return Array.isArray(value) ? value.filter(isRecord$1) : [];
}
function stringField$1(record, key, fallback = "") {
	const value = record[key];
	return typeof value === "string" ? value : fallback;
}
function numberField$1(record, key, fallback = 0) {
	const value = record[key];
	return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}
function stringArrayField$1(record, key) {
	const value = record[key];
	return Array.isArray(value) ? value.filter((item) => typeof item === "string") : [];
}
// src/backends/moonbit-js.ts
/**
* In-process MoonBit ESM backend.
*
* Loads the pre-compiled, zero-dependency kernel at `runtime/liwenscip-kernel.mjs`
* (resolved relative to this module so it works identically from `src/backends/`
* in tests and from the bundled `lib/service.js`), and adapts its synchronous
* JSON FFI to the asynchronous RepoGraphBackend seam.
*
* @module liwenscip-dsh/backends/moonbit-js
*/
/** Latin-1 transfer window for `.scip` binaries (64 KiB). */
const SCIP_CHUNK_BYTES = 65536;
const KERNEL_EXPORTS = [
	"liwenscip_create",
	"liwenscip_destroy",
	"liwenscip_scip_begin",
	"liwenscip_scip_push_chunk",
	"liwenscip_scip_finish",
	"liwenscip_index_workspace",
	"liwenscip_reindex_file",
	"liwenscip_remove_file",
	"liwenscip_register_source",
	"liwenscip_repo_map",
	"liwenscip_find_refs",
	"liwenscip_call_hierarchy",
	"liwenscip_outline",
	"liwenscip_subgraph",
	"liwenscip_status",
	"liwenscip_position_query"
];
let kernelModulePromise;
/**
* Resolve and cache the compiled kernel module.
*
* Two candidate URLs are tried so the same source works from `src/backends/`
* (Vitest, tsx) and from the bundled `lib/service.js`:
* `../runtime/...` and `../../runtime/...`.
*
* @returns the validated kernel namespace.
*/
async function loadKernelModule() {
	kernelModulePromise ??= loadKernelModuleOnce().catch((err) => {
		kernelModulePromise = void 0;
		throw err;
	});
	return kernelModulePromise;
}
async function loadKernelModuleOnce() {
	const candidates = ["../runtime/liwenscip-kernel.mjs", "../../runtime/liwenscip-kernel.mjs"];
	let lastError;
	for (const relative of candidates) {
		const url = new URL(relative, import.meta.url);
		try {
			const loaded = await import(url.href);
			if (isKernelModule(loaded)) return loaded;
			lastError = /* @__PURE__ */ new Error(`kernel module at ${url.href} is missing exports`);
		} catch (err) {
			lastError = err;
		}
	}
	throw new RepoGraphError("Unable to load runtime/liwenscip-kernel.mjs; rebuild it with scripts/build-kernel.sh", "REPOGRAPH_BACKEND_UNAVAILABLE", { cause: lastError });
}
function isKernelModule(value) {
	if (typeof value !== "object" || value === null) return false;
	const record = value;
	return KERNEL_EXPORTS.every((name) => typeof record[name] === "function");
}
/** Default in-process provider. */
var MoonBitJsBackend = class {
	name = "moonbit-js";
	/**
	* Create one isolated MoonBit engine session.
	*
	* @param workspaceRoot - canonical workspace root.
	* @param signal - cancellation before session creation.
	* @returns a live session adapter.
	*/
	async createSession(workspaceRoot, signal) {
		signal?.throwIfAborted();
		let kernel;
		try {
			kernel = await loadKernelModule();
		} catch (err) {
			rethrowAbortOrWrap(err, "REPOGRAPH_BACKEND_UNAVAILABLE", "Failed to load the MoonBit kernel");
		}
		signal?.throwIfAborted();
		let handle;
		try {
			handle = kernel.liwenscip_create();
		} catch (err) {
			rethrowAbortOrWrap(err, "REPOGRAPH_KERNEL_ERROR", "Failed to create a MoonBit session");
		}
		if (!Number.isInteger(handle) || handle < 0) throw new RepoGraphError(`MoonBit kernel returned an invalid session handle (${String(handle)})`, "REPOGRAPH_KERNEL_ERROR");
		return new MoonBitSession(kernel, workspaceRoot, handle);
	}
	/** Release one session; safe to call more than once. */
	destroySession(session) {
		session.dispose();
	}
};
/** Shared singleton used by {@link RepoGraphService}. */
const moonBitJsBackend = new MoonBitJsBackend();
var MoonBitSession = class {
	kernel;
	workspaceRoot;
	loadedScip = /* @__PURE__ */ new Set();
	handle;
	constructor(kernel, workspaceRoot, handle) {
		this.kernel = kernel;
		this.workspaceRoot = workspaceRoot;
		this.handle = handle;
	}
	get scipSources() {
		return [...this.loadedScip];
	}
	/** Destroy the kernel session and release its engine + index context. */
	dispose() {
		const handle = this.handle;
		if (handle === void 0) return;
		this.handle = void 0;
		try {
			this.kernel.liwenscip_destroy(handle);
		} catch {}
	}
	async loadScip(relativePath, bytes, signal) {
		const handle = this.liveHandle();
		signal?.throwIfAborted();
		if (bytes.byteLength === 0) throw new RepoGraphError(`SCIP index ${relativePath} is empty`, "REPOGRAPH_KERNEL_ERROR");
		try {
			this.kernel.liwenscip_scip_begin(handle, bytes.byteLength);
			for (let offset = 0; offset < bytes.byteLength; offset += SCIP_CHUNK_BYTES) {
				signal?.throwIfAborted();
				const end = Math.min(offset + SCIP_CHUNK_BYTES, bytes.byteLength);
				this.kernel.liwenscip_scip_push_chunk(handle, toLatin1(bytes, offset, end));
			}
			const result = this.expectOk(this.kernel.liwenscip_scip_finish(handle), "load SCIP");
			signal?.throwIfAborted();
			this.loadedScip.add(relativePath);
			return {
				relativePath,
				documents: numberField(result, "documents"),
				externalSymbols: numberField(result, "external_symbols"),
				activeFiles: numberField(result, "active_files"),
				definedSymbols: numberField(result, "defined_symbols"),
				epoch: numberField(result, "epoch")
			};
		} catch (err) {
			rethrowAbortOrWrap(err, "REPOGRAPH_KERNEL_ERROR", `Failed to load SCIP index ${relativePath}`);
		}
	}
	async indexWorkspace(scan, signal) {
		const handle = this.liveHandle();
		signal?.throwIfAborted();
		const moonbit = scan.moonbit;
		const payload = {
			project_root_uri: moonbit?.projectRootUri ?? `file://${this.workspaceRoot}`,
			mod_manifest_name: moonbit?.modManifestName ?? "moon.mod",
			mod_manifest_content: moonbit?.modManifestContent ?? "",
			pkg_manifests: (moonbit?.pkgManifests ?? []).map((manifest) => ({
				pkg_dir: manifest.pkgDir,
				filename: manifest.filename,
				content: manifest.content
			})),
			external_mbtis: (moonbit?.externalMbtis ?? []).map((mbti) => ({
				pkg_path: mbti.pkgPath,
				version: mbti.version,
				content: mbti.content
			})),
			source_files: (moonbit?.sourceFiles ?? []).map((file) => ({
				relative_path: file.relativePath,
				pkg_dir: file.pkgDir,
				role: kernelRole(file.role),
				content: file.content
			}))
		};
		try {
			const result = this.expectOk(this.kernel.liwenscip_index_workspace(handle, JSON.stringify(payload)), "index workspace");
			signal?.throwIfAborted();
			return {
				activeFiles: numberField(result, "active_files"),
				definedSymbols: numberField(result, "defined_symbols"),
				epoch: numberField(result, "epoch"),
				warnings: numberField(result, "warnings")
			};
		} catch (err) {
			rethrowAbortOrWrap(err, "REPOGRAPH_KERNEL_ERROR", "Failed to index workspace");
		}
	}
	async reindexFile(file, signal) {
		const handle = this.liveHandle();
		signal?.throwIfAborted();
		const payload = {
			relative_path: file.relativePath,
			pkg_dir: file.pkgDir,
			role: kernelRole(file.role),
			content: file.content
		};
		let parsed;
		try {
			parsed = this.parseJson(this.kernel.liwenscip_reindex_file(handle, JSON.stringify(payload)), "reindex file");
		} catch (err) {
			rethrowAbortOrWrap(err, "REPOGRAPH_KERNEL_ERROR", `Failed to reindex ${file.relativePath}`);
		}
		if (parsed["ok"] !== true) {
			if (stringField(parsed, "error") === "workspace_not_indexed") {
				const registered = await this.registerSource(file.relativePath, file.content, signal);
				return {
					relativePath: file.relativePath,
					status: "source-registered",
					epoch: await this.currentEpoch(signal),
					occurrences: 0,
					warnings: registered ? 0 : 1
				};
			}
			throw kernelFailure(parsed, `reindex ${file.relativePath}`);
		}
		signal?.throwIfAborted();
		return {
			relativePath: stringField(parsed, "relative_path", file.relativePath),
			status: "reindexed",
			epoch: numberField(parsed, "epoch"),
			occurrences: numberField(parsed, "occurrences"),
			warnings: numberField(parsed, "warnings")
		};
	}
	async removeFile(relativePath, signal) {
		const handle = this.liveHandle();
		signal?.throwIfAborted();
		try {
			const result = this.expectOk(this.kernel.liwenscip_remove_file(handle, relativePath), "remove file");
			signal?.throwIfAborted();
			this.loadedScip.delete(relativePath);
			return {
				relativePath,
				removed: booleanField(result, "removed"),
				epoch: numberField(result, "epoch")
			};
		} catch (err) {
			rethrowAbortOrWrap(err, "REPOGRAPH_KERNEL_ERROR", `Failed to remove ${relativePath}`);
		}
	}
	async registerSource(relativePath, content, signal) {
		const handle = this.liveHandle();
		signal?.throwIfAborted();
		try {
			return this.kernel.liwenscip_register_source(handle, relativePath, content);
		} catch (err) {
			rethrowAbortOrWrap(err, "REPOGRAPH_KERNEL_ERROR", `Failed to register source ${relativePath}`);
		}
	}
	async buildRepoMap(request, signal) {
		const handle = this.liveHandle();
		signal?.throwIfAborted();
		const maxTokens = clampInteger(request.maxTokens, 256, 32768, 4096);
		const payload = {
			focus_files: [...request.focusFiles ?? []],
			focus_symbols: [...request.focusSymbols ?? []],
			max_tokens: maxTokens,
			enable_idf: request.enableIdf ?? true,
			exclude_focus: request.excludeFocus ?? true,
			show_line_numbers: request.showLineNumbers ?? true
		};
		try {
			const result = this.expectOk(this.kernel.liwenscip_repo_map(handle, JSON.stringify(payload)), "build repo map");
			signal?.throwIfAborted();
			return {
				usedTokens: numberField(result, "used_tokens"),
				budgetTokens: numberField(result, "budget_tokens", maxTokens),
				compressionRatio: numberField(result, "compression_ratio"),
				selectedFiles: stringArrayField(result, "selected_files"),
				content: stringField(result, "content")
			};
		} catch (err) {
			rethrowAbortOrWrap(err, "REPOGRAPH_KERNEL_ERROR", "Failed to build repository map");
		}
	}
	async findSymbolRefs(request, signal) {
		const handle = this.liveHandle();
		signal?.throwIfAborted();
		const limit = clampInteger(request.limit, 1, 200, 40);
		const payload = {
			symbol_query: request.symbolQuery,
			include_related_impls: request.includeRelatedImpls ?? true,
			limit
		};
		try {
			const result = this.expectOk(this.kernel.liwenscip_find_refs(handle, JSON.stringify(payload)), "find symbol references");
			signal?.throwIfAborted();
			const candidates = recordArrayField(result, "candidates").map((candidate) => ({
				symbol: stringField(candidate, "symbol"),
				name: stringField(candidate, "name"),
				kind: numberField(candidate, "kind", -1)
			}));
			const definitions = recordArrayField(result, "definitions").map((definition) => ({
				file: stringField(definition, "file"),
				line: numberField(definition, "line"),
				endLine: numberField(definition, "end_line"),
				name: stringField(definition, "name"),
				kind: numberField(definition, "kind", -1)
			}));
			const references = recordArrayField(result, "references").map((reference) => ({
				file: stringField(reference, "file"),
				count: numberField(reference, "count")
			}));
			return {
				found: booleanField(result, "found"),
				query: request.symbolQuery,
				symbol: stringField(result, "symbol"),
				candidates,
				definitions,
				references,
				truncated: references.length >= limit
			};
		} catch (err) {
			rethrowAbortOrWrap(err, "REPOGRAPH_KERNEL_ERROR", "Failed to find symbol references");
		}
	}
	async callHierarchy(request, signal) {
		const handle = this.liveHandle();
		signal?.throwIfAborted();
		const direction = request.direction === "incoming" ? "incoming" : "outgoing";
		const depth = clampInteger(request.depth, 1, 6, 3);
		const maxNodes = clampInteger(request.maxNodes, 1, 200, 60);
		const payload = {
			symbol_query: request.symbolQuery,
			direction,
			depth,
			max_nodes: maxNodes
		};
		try {
			const result = this.expectOk(this.kernel.liwenscip_call_hierarchy(handle, JSON.stringify(payload)), "call hierarchy");
			signal?.throwIfAborted();
			const root = recordField(result, "root");
			return {
				found: booleanField(result, "found"),
				query: stringField(result, "query", request.symbolQuery),
				direction: stringField(result, "direction", direction) === "incoming" ? "incoming" : "outgoing",
				depth: numberField(result, "depth", depth),
				root: root ? callTreeFrom(root) : null
			};
		} catch (err) {
			rethrowAbortOrWrap(err, "REPOGRAPH_KERNEL_ERROR", "Failed to build call hierarchy");
		}
	}
	async symbolOutline(relativePath, signal) {
		const handle = this.liveHandle();
		signal?.throwIfAborted();
		try {
			const result = this.expectOk(this.kernel.liwenscip_outline(handle, relativePath), "symbol outline");
			signal?.throwIfAborted();
			return {
				relativePath: stringField(result, "relative_path", relativePath),
				definitions: recordArrayField(result, "definitions").map((definition) => ({
					name: stringField(definition, "name"),
					kind: numberField(definition, "kind", -1),
					startLine: numberField(definition, "start_line"),
					endLine: numberField(definition, "end_line"),
					symbol: stringField(definition, "symbol")
				}))
			};
		} catch (err) {
			rethrowAbortOrWrap(err, "REPOGRAPH_KERNEL_ERROR", `Failed to outline ${relativePath}`);
		}
	}
	async querySubgraph(request, signal) {
		const handle = this.liveHandle();
		signal?.throwIfAborted();
		const maxNodes = clampInteger(request.maxNodes, 1, 100, 30);
		const payload = {
			focus_files: [...request.focusFiles ?? []],
			focus_symbols: [...request.focusSymbols ?? []],
			max_nodes: maxNodes,
			enable_idf: request.enableIdf ?? true
		};
		try {
			const result = this.expectOk(this.kernel.liwenscip_subgraph(handle, JSON.stringify(payload)), "query subgraph");
			signal?.throwIfAborted();
			const nodes = recordArrayField(result, "nodes").map((node) => ({
				id: numberField(node, "id"),
				path: stringField(node, "path"),
				score: numberField(node, "score"),
				isFocus: booleanField(node, "is_focus")
			}));
			return {
				nodes,
				edges: recordArrayField(result, "edges").map((edge) => ({
					src: numberField(edge, "src"),
					dst: numberField(edge, "dst"),
					weight: numberField(edge, "weight")
				})),
				truncated: nodes.length >= maxNodes
			};
		} catch (err) {
			rethrowAbortOrWrap(err, "REPOGRAPH_KERNEL_ERROR", "Failed to query repository subgraph");
		}
	}
	async positionQuery(request, signal) {
		const handle = this.liveHandle();
		signal?.throwIfAborted();
		const payload = {
			operation: request.operation,
			relative_path: request.relativePath,
			line: Math.max(0, Math.trunc(request.line)),
			character: Math.max(0, Math.trunc(request.character))
		};
		try {
			const result = this.expectOk(this.kernel.liwenscip_position_query(handle, JSON.stringify(payload)), "position query");
			signal?.throwIfAborted();
			return {
				symbol: stringField(result, "symbol"),
				locations: recordArrayField(result, "locations").map((location) => ({
					file: stringField(location, "file"),
					startLine: numberField(location, "start_line"),
					startCol: numberField(location, "start_col"),
					endLine: numberField(location, "end_line"),
					endCol: numberField(location, "end_col")
				})),
				hover: stringField(result, "hover")
			};
		} catch (err) {
			rethrowAbortOrWrap(err, "REPOGRAPH_KERNEL_ERROR", "Failed to resolve source position");
		}
	}
	async getStatus(signal) {
		const handle = this.liveHandle();
		signal?.throwIfAborted();
		try {
			const result = this.expectOk(this.kernel.liwenscip_status(handle), "read status");
			signal?.throwIfAborted();
			return {
				epoch: numberField(result, "epoch"),
				activeFiles: numberField(result, "active_files"),
				definedSymbols: numberField(result, "defined_symbols"),
				totalSourceTokens: numberField(result, "total_source_tokens"),
				tokenizer: stringField(result, "tokenizer"),
				files: stringArrayField(result, "files")
			};
		} catch (err) {
			rethrowAbortOrWrap(err, "REPOGRAPH_KERNEL_ERROR", "Failed to read index status");
		}
	}
	liveHandle() {
		if (this.handle === void 0) throw new RepoGraphError("MoonBit session has already been destroyed", "REPOGRAPH_KERNEL_ERROR");
		return this.handle;
	}
	parseJson(raw, operation) {
		let parsed;
		try {
			parsed = JSON.parse(raw);
		} catch (err) {
			throw new RepoGraphError(`MoonBit kernel returned malformed JSON while trying to ${operation}`, "REPOGRAPH_KERNEL_ERROR", { cause: err });
		}
		if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new RepoGraphError(`MoonBit kernel returned a non-object response while trying to ${operation}`, "REPOGRAPH_KERNEL_ERROR");
		return parsed;
	}
	expectOk(raw, operation) {
		const parsed = this.parseJson(raw, operation);
		if (parsed["ok"] !== true) throw kernelFailure(parsed, operation);
		return parsed;
	}
	async currentEpoch(signal) {
		return (await this.getStatus(signal)).epoch;
	}
};
function kernelRole(role) {
	switch (role) {
		case "wbtest": return "whitebox_test";
		case "test": return "blackbox_test";
		default: return "normal";
	}
}
function kernelFailure(response, operation) {
	const error = stringField(response, "error", "unknown_error");
	if (error === "file_not_indexed") return new RepoGraphError(`File is not indexed (${operation})`, "REPOGRAPH_FILE_NOT_INDEXED");
	if (error === "symbol_not_found") return new RepoGraphError(`Symbol was not found in the index (${operation})`, "REPOGRAPH_SYMBOL_NOT_FOUND");
	return new RepoGraphError(`MoonBit kernel rejected ${operation}: ${error}`, "REPOGRAPH_KERNEL_ERROR");
}
function callTreeFrom(record) {
	return {
		symbol: stringField(record, "symbol"),
		callCount: numberField(record, "call_count"),
		children: recordArrayField(record, "children").map(callTreeFrom)
	};
}
function isRecord(value) {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
function recordField(record, key) {
	const value = record[key];
	return isRecord(value) ? value : void 0;
}
function recordArrayField(record, key) {
	const value = record[key];
	return Array.isArray(value) ? value.filter(isRecord) : [];
}
function stringField(record, key, fallback = "") {
	const value = record[key];
	return typeof value === "string" ? value : fallback;
}
function numberField(record, key, fallback = 0) {
	const value = record[key];
	return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}
function booleanField(record, key) {
	return record[key] === true;
}
function stringArrayField(record, key) {
	const value = record[key];
	return Array.isArray(value) ? value.filter((item) => typeof item === "string") : [];
}
function clampInteger(value, low, high, fallback) {
	if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
	const integer = Math.trunc(value);
	if (integer < low) return low;
	if (integer > high) return high;
	return integer;
}
/**
* Encode `[start, end)` bytes as a Latin-1 string without `TextDecoder`
* (which aliases `latin1` to Windows-1252 and would corrupt 0x80-0x9F bytes).
*/
function toLatin1(bytes, start, end) {
	let chunk = "";
	for (let index = start; index < end; index += 1) chunk += String.fromCharCode(bytes[index] ?? 0);
	return chunk;
}
// src/scanner.ts
/**
* Workspace scanner: discovers `.scip` indexes, MoonBit module/package
* manifests and `.mbt` / `.mbti` sources without unbounded traversal.
*
* The scanner prefers a mounted `ctx.fs` provider and falls back to
* `node:fs/promises`. All limits (`maxIndexedFiles`, `maxFileBytes`) come from
* `ServiceConfig`; the `.scip` binary has its own fixed 64 MiB safety cap.
*
* @module liwenscip-dsh/scanner
*/
/** Directories that never belong to a repository index. */
const IGNORED_DIRECTORIES = /* @__PURE__ */ new Set([
	".git",
	"_build",
	"target",
	"node_modules",
	".mooncakes",
	".liwenscip",
	"dist",
	".next",
	"vendor",
	"web"
]);
/** Hard safety cap for one `.scip` binary (independent of source limits). */
const MAX_SCIP_BYTES = 67108864;
const PKG_MANIFESTS = ["moon.pkg", "moon.pkg.json"];
const MOD_MANIFESTS = ["moon.mod", "moon.mod.json"];
var NodeWorkspaceIo = class {
	root;
	constructor(root) {
		this.root = root;
	}
	async stat(relativePath, signal) {
		signal?.throwIfAborted();
		const absolute = this.absolute(relativePath);
		let info;
		try {
			info = await lstat(absolute);
		} catch {
			return;
		}
		if (info.isSymbolicLink()) return {
			name: path.posix.basename(relativePath),
			relativePath,
			kind: "other"
		};
		const kind = info.isFile() ? "file" : info.isDirectory() ? "directory" : "other";
		return {
			name: path.posix.basename(relativePath),
			relativePath,
			kind,
			size: info.size
		};
	}
	async list(node, signal) {
		signal?.throwIfAborted();
		const entries = await readdir(this.absolute(node.relativePath), { withFileTypes: true });
		entries.sort((left, right) => left.name.localeCompare(right.name));
		return entries.map((entry) => {
			const relativePath = node.relativePath ? `${node.relativePath}/${entry.name}` : entry.name;
			const kind = entry.isFile() ? "file" : entry.isDirectory() ? "directory" : "other";
			return {
				name: entry.name,
				relativePath,
				kind
			};
		});
	}
	async readText(node, signal) {
		signal?.throwIfAborted();
		return readFile(this.absolute(node.relativePath), "utf8");
	}
	async readBytes(node, signal, maxBytes) {
		signal?.throwIfAborted();
		const buffer = await readFile(this.absolute(node.relativePath));
		if (buffer.byteLength > maxBytes) throw new RepoGraphError(`File ${node.relativePath} exceeds the ${maxBytes}-byte limit`, "REPOGRAPH_FILE_TOO_LARGE");
		return new Uint8Array(buffer);
	}
	absolute(relativePath) {
		return path.join(this.root, ...relativePath.split("/"));
	}
};
function isFsProvider(value) {
	if (typeof value !== "object" || value === null) return false;
	const candidate = value;
	return typeof candidate["resolve"] === "function" && typeof candidate["listDir"] === "function" && typeof candidate["stat"] === "function" && typeof candidate["readText"] === "function" && typeof candidate["readBytes"] === "function";
}
var FsServiceWorkspaceIo = class {
	fs;
	root;
	rootTarget;
	constructor(fs, root, rootTarget) {
		this.fs = fs;
		this.root = root;
		this.rootTarget = rootTarget;
	}
	async stat(relativePath, signal) {
		signal?.throwIfAborted();
		try {
			const target = await this.resolve(relativePath, signal);
			const info = await this.fs.stat(target, signal);
			if (!info) return void 0;
			return {
				name: path.posix.basename(relativePath),
				relativePath,
				kind: info.type,
				size: info.size,
				handle: target
			};
		} catch {
			return;
		}
	}
	async list(node, signal) {
		signal?.throwIfAborted();
		const target = node.handle ?? await this.resolve(node.relativePath, signal);
		return (await this.fs.listDir(target, signal)).filter((entry) => this.contains(entry.target)).map((entry) => ({
			name: entry.name,
			relativePath: node.relativePath ? `${node.relativePath}/${entry.name}` : entry.name,
			kind: entry.type,
			size: entry.size,
			handle: entry.target
		})).sort((left, right) => left.relativePath.localeCompare(right.relativePath));
	}
	async readText(node, signal) {
		signal?.throwIfAborted();
		const target = node.handle ?? await this.resolve(node.relativePath, signal);
		return this.fs.readText(target, signal);
	}
	async readBytes(node, signal, maxBytes) {
		signal?.throwIfAborted();
		const target = node.handle ?? await this.resolve(node.relativePath, signal);
		return this.fs.readBytes(target, signal, maxBytes);
	}
	async resolve(relativePath, signal) {
		const absolute = path.join(this.root, ...relativePath.split("/"));
		return this.fs.resolve(absolute, { signal });
	}
	contains(target) {
		if (!this.fs.contains) return true;
		return this.fs.contains(this.rootTarget, target);
	}
};
/**
* Create the most capable IO adapter available for one workspace.
*
* A mounted `ctx.fs` provider is preferred so sandboxed execution worlds are
* respected; an unusable provider degrades to `node:fs/promises`.
*
* @param root - canonical workspace root.
* @param fsCandidate - value returned by `ctx.get('fs')`.
* @param signal - cancellation for the probe.
* @returns an IO adapter rooted at `root`.
*/
async function createWorkspaceIo(root, fsCandidate, signal) {
	if (isFsProvider(fsCandidate)) try {
		return new FsServiceWorkspaceIo(fsCandidate, root, await fsCandidate.resolve(root, { signal }));
	} catch {}
	return new NodeWorkspaceIo(root);
}
/**
* Scan one workspace for `.scip` indexes and MoonBit project files.
*
* @param workspaceRoot - absolute workspace root.
* @param options - config, cancellation and the optional `ctx.fs` service.
* @returns a fully-materialized scan ready for a backend session.
*/
async function scanWorkspace(workspaceRoot, options) {
	const { config, signal } = options;
	signal?.throwIfAborted();
	const canonicalRoot = await canonicalizeWorkspaceRoot(workspaceRoot);
	const io = await createWorkspaceIo(canonicalRoot, options.fs, signal);
	const warnings = [];
	const scipSources = await discoverScipFiles(io, config, signal, warnings);
	const moonbit = config.autoIndexMoonBit ? await scanMoonBit(io, canonicalRoot, config, signal, warnings) : null;
	signal?.throwIfAborted();
	return {
		workspaceRoot: canonicalRoot,
		scipSources,
		moonbit,
		warnings,
		truncated: moonbit?.truncated ?? false,
		discoveredFiles: moonbit ? moonbit.sourceFiles.length + moonbit.externalMbtis.length : 0
	};
}
/** Read one source file for `reindexFile`, enforcing all limits. */
async function readWorkspaceFile(workspaceRoot, relativePath, options) {
	const { config, signal } = options;
	const validated = await validateWorkspaceRelativePath(workspaceRoot, relativePath);
	const io = await createWorkspaceIo(workspaceRoot, options.fs, signal);
	const normalized = await io.stat(validated.normalizedRelativePath, signal);
	if (!normalized || normalized.kind !== "file") throw new RepoGraphError(`File is not indexed: ${validated.normalizedRelativePath}`, "REPOGRAPH_FILE_NOT_INDEXED");
	if (normalized.size !== void 0 && normalized.size > config.maxFileBytes) throw new RepoGraphError(`File ${validated.normalizedRelativePath} exceeds the ${config.maxFileBytes}-byte limit`, "REPOGRAPH_FILE_TOO_LARGE");
	const content = await io.readText(normalized, signal);
	const size = Buffer.byteLength(content, "utf8");
	if (size > config.maxFileBytes) throw new RepoGraphError(`File ${validated.normalizedRelativePath} exceeds the ${config.maxFileBytes}-byte limit`, "REPOGRAPH_FILE_TOO_LARGE");
	return {
		relativePath: validated.normalizedRelativePath,
		absolutePath: validated.absolutePath,
		content,
		size,
		pkgDir: await findOwningPkgDir(io, validated.normalizedRelativePath, signal),
		role: classifyRole(validated.normalizedRelativePath)
	};
}
/** Derive the MoonBit test role from the file suffix. */
function classifyRole(relativePath) {
	if (relativePath.endsWith("_wbtest.mbt")) return "wbtest";
	if (relativePath.endsWith("_test.mbt")) return "test";
	return "normal";
}
async function discoverScipFiles(io, config, signal, warnings) {
	const seen = /* @__PURE__ */ new Set();
	const sources = [];
	for (const candidate of config.scipIndexPaths) {
		signal?.throwIfAborted();
		const normalized = tryNormalizeScipPath(candidate);
		if (!normalized) {
			warnings.push(`Ignoring unsafe scipIndexPaths entry: ${candidate}`);
			continue;
		}
		if (seen.has(normalized)) continue;
		seen.add(normalized);
		let node;
		try {
			node = await io.stat(normalized, signal);
		} catch (err) {
			warnings.push(`Unable to stat SCIP index ${normalized}: ${describeError(err)}`);
			continue;
		}
		if (!node || node.kind !== "file") continue;
		if (node.size !== void 0 && node.size > 67108864) {
			warnings.push(`SCIP index ${normalized} exceeds the ${MAX_SCIP_BYTES}-byte safety limit`);
			continue;
		}
		try {
			const bytes = await io.readBytes(node, signal, MAX_SCIP_BYTES);
			if (bytes.byteLength === 0) {
				warnings.push(`SCIP index ${normalized} is empty`);
				continue;
			}
			sources.push({
				relativePath: normalized,
				bytes,
				size: bytes.byteLength
			});
		} catch (err) {
			warnings.push(`Unable to read SCIP index ${normalized}: ${describeError(err)}`);
		}
	}
	return sources;
}
async function scanMoonBit(io, root, config, signal, warnings) {
	const mod = await readModManifest(io, config, signal, warnings);
	if (!mod) return null;
	const state = {
		pkgManifests: [],
		sourceFiles: [],
		mbtiFiles: [],
		warnings: [],
		truncated: false,
		count: 0
	};
	await walkDirectory(io, "", "", config, signal, state);
	warnings.push(...state.warnings);
	return {
		projectRootUri: pathToFileURL(root).href,
		modManifestName: mod.name,
		modManifestContent: mod.content,
		pkgManifests: state.pkgManifests,
		externalMbtis: state.mbtiFiles,
		sourceFiles: state.sourceFiles,
		truncated: state.truncated
	};
}
async function readModManifest(io, config, signal, warnings) {
	for (const name of MOD_MANIFESTS) {
		const node = await io.stat(name, signal);
		if (!node || node.kind !== "file") continue;
		if (node.size !== void 0 && node.size > config.maxFileBytes) {
			warnings.push(`Ignoring ${name}: exceeds maxFileBytes`);
			return;
		}
		try {
			return {
				name,
				content: await io.readText(node, signal)
			};
		} catch (err) {
			warnings.push(`Unable to read ${name}: ${describeError(err)}`);
			return;
		}
	}
}
async function walkDirectory(io, relativeDir, inheritedPkgDir, config, signal, state) {
	if (state.truncated) return;
	signal?.throwIfAborted();
	const directory = relativeDir === "" ? {
		name: "",
		relativePath: "",
		kind: "directory"
	} : await io.stat(relativeDir, signal);
	if (!directory || directory.kind !== "directory") return;
	let entries;
	try {
		entries = await io.list(directory, signal);
	} catch (err) {
		state.warnings.push(`Unable to list ${relativeDir || "."}: ${describeError(err)}`);
		return;
	}
	let pkgDir = inheritedPkgDir;
	const manifestName = PKG_MANIFESTS.find((name) => entries.some((entry) => entry.name === name && entry.kind === "file"));
	if (manifestName) {
		const manifest = entries.find((entry) => entry.name === manifestName);
		if (manifest) {
			const loaded = await readBoundedText(io, manifest, config, signal, state);
			if (loaded !== void 0) {
				pkgDir = relativeDir;
				state.pkgManifests.push({
					pkgDir,
					filename: manifestName,
					content: loaded
				});
			}
		}
	}
	for (const entry of entries) {
		signal?.throwIfAborted();
		if (state.truncated) return;
		if (entry.kind === "directory") {
			if (IGNORED_DIRECTORIES.has(entry.name)) continue;
			await walkDirectory(io, entry.relativePath, pkgDir, config, signal, state);
			continue;
		}
		if (entry.kind !== "file") continue;
		const isSource = entry.name.endsWith(".mbt");
		const isInterface = entry.name.endsWith(".mbti");
		if (!isSource && !isInterface) continue;
		if (state.count >= config.maxIndexedFiles) {
			state.truncated = true;
			state.warnings.push(`Reached maxIndexedFiles (${config.maxIndexedFiles}); remaining files were skipped`);
			return;
		}
		state.count += 1;
		const text = await readBoundedText(io, entry, config, signal, state);
		if (text === void 0) continue;
		if (isSource) state.sourceFiles.push({
			relativePath: entry.relativePath,
			pkgDir,
			role: classifyRole(entry.relativePath),
			content: text
		});
		else state.mbtiFiles.push({
			pkgPath: pkgDir,
			version: "0.1.0",
			content: text
		});
	}
}
async function readBoundedText(io, entry, config, signal, state) {
	let size = entry.size;
	if (size === void 0) size = (await io.stat(entry.relativePath, signal))?.size;
	if (size !== void 0 && size > config.maxFileBytes) {
		state.warnings.push(`Skipping ${entry.relativePath}: exceeds maxFileBytes (${config.maxFileBytes})`);
		return;
	}
	try {
		const content = await io.readText(entry, signal);
		if (Buffer.byteLength(content, "utf8") > config.maxFileBytes) {
			state.warnings.push(`Skipping ${entry.relativePath}: exceeds maxFileBytes (${config.maxFileBytes})`);
			return;
		}
		return content;
	} catch (err) {
		state.warnings.push(`Unable to read ${entry.relativePath}: ${describeError(err)}`);
		return;
	}
}
async function findOwningPkgDir(io, relativePath, signal) {
	let directory = path.posix.dirname(relativePath);
	if (directory === ".") directory = "";
	for (;;) {
		for (const manifest of PKG_MANIFESTS) {
			const candidate = directory ? `${directory}/${manifest}` : manifest;
			const node = await io.stat(candidate, signal);
			if (node && node.kind === "file") return directory;
		}
		if (directory === "") return "";
		const parent = path.posix.dirname(directory);
		directory = parent === "." ? "" : parent;
	}
}
function tryNormalizeScipPath(candidate) {
	if (typeof candidate !== "string" || candidate.length === 0 || candidate.includes("\0")) return;
	const normalized = candidate.replaceAll("\\", "/");
	if (normalized.startsWith("/") || /^[A-Za-z]:/.test(normalized)) return void 0;
	const segments = normalized.split("/").filter((segment) => segment !== "" && segment !== ".");
	if (segments.length === 0 || segments.some((segment) => segment === "..")) return void 0;
	return segments.join("/");
}
function describeError(err) {
	return err instanceof Error ? err.message : String(err);
}
// src/service.ts
/**
* `ctx.repograph` service: the Core Capability Seam of the bundle.
*
* Registers one LRU-bounded pool of workspace sessions, coalesces cold-start
* indexing through a single-flight promise, serializes all write operations per
* workspace, validates every path through the sandbox, and releases every
* MoonBit kernel session when the owning Cordis fiber unloads.
*
* @module liwenscip-dsh/service
*/
/** Cordis plugin name surfaced in fiber diagnostics. */
const name = "liwenscip-service";
/** Public configuration schema for the bundle row. */
const Config = ServiceConfig;
/** This service requires no other service; `fs` / `subprocess` stay optional. */
const inject = [];
/**
* Repository-graph engine exposed as `ctx.repograph`.
*/
var RepoGraphService = class extends Service {
	static Config = ServiceConfig;
	static inject = [];
	config;
	moonBitBackend;
	nativeBackend;
	entries = /* @__PURE__ */ new Map();
	loading = /* @__PURE__ */ new Map();
	lifetime = new AbortController();
	disposed = false;
	lastBackendName;
	constructor(ctx, config) {
		super(ctx, "repograph");
		this.config = resolveServiceConfig(config);
		const subprocess = ctx.get("subprocess");
		this.moonBitBackend = moonBitJsBackend;
		this.nativeBackend = new NativeCliBackend(this.config, subprocess);
		this.lastBackendName = this.config.backend === "native-cli" ? "native-cli" : "moonbit-js";
		ctx.effect(() => () => {
			this.disposeInternal();
		});
	}
	/** Backend currently serving new workspaces. */
	get backendName() {
		return this.lastBackendName;
	}
	/** Public, idempotent disposal useful for tests and explicit teardown. */
	dispose() {
		this.disposeInternal();
	}
	disposeInternal() {
		if (this.disposed) return;
		this.disposed = true;
		this.lifetime.abort(new RepoGraphError("liwenSCIP RepoGraphService has been disposed", "REPOGRAPH_DISPOSED"));
		for (const entry of this.entries.values()) this.destroyEntry(entry);
		this.entries.clear();
		for (const pending of this.loading.values()) pending.catch(() => void 0);
		this.loading.clear();
	}
	destroyEntry(entry) {
		try {
			entry.backend.destroySession(entry.session);
		} catch {}
	}
	assertActive(operation) {
		assertNotDisposed(this.disposed, operation);
	}
	fsCandidate() {
		return this.ctx.get("fs");
	}
	/** Index a workspace on first use and return its current status. */
	async ensureIndexed(workspaceRoot, signal) {
		this.assertActive("index a workspace");
		const entry = await this.ensureEntry(workspaceRoot, signal);
		return this.toStatus(entry);
	}
	/** Force a full rescan + rebuild of an already-loaded workspace. */
	async reindexWorkspace(workspaceRoot, signal) {
		this.assertActive("reindex a workspace");
		const canonical = await canonicalizeWorkspaceRoot(workspaceRoot);
		const existing = this.entries.get(canonical);
		if (!existing) {
			const entry = await this.ensureEntry(canonical, signal);
			return this.toStatus(entry);
		}
		return this.enqueueWrite(existing, async (writeSignal) => {
			const scan = await scanWorkspace(canonical, {
				config: this.config,
				signal: writeSignal,
				fs: this.fsCandidate()
			});
			this.assertActive("reindex a workspace");
			const loaded = /* @__PURE__ */ new Set();
			for (const source of scan.scipSources) {
				await existing.session.loadScip(source.relativePath, source.bytes, writeSignal);
				loaded.add(source.relativePath);
			}
			if (scan.moonbit) {
				await existing.session.indexWorkspace(scan, writeSignal);
				if (loaded.size > 0) for (const file of scan.moonbit.sourceFiles) await existing.session.registerSource(file.relativePath, file.content, writeSignal);
			}
			existing.status = await existing.session.getStatus(writeSignal);
			existing.scipSources = [...loaded];
			existing.warnings = [...scan.warnings];
			existing.truncated = scan.truncated;
			this.emitIndexed(existing);
			return this.toStatus(existing);
		}, signal);
	}
	/** Incrementally rebuild one file from its current on-disk content. */
	async reindexFile(workspaceRoot, relativePath, signal) {
		this.assertActive("reindex a file");
		const canonical = await canonicalizeWorkspaceRoot(workspaceRoot);
		const validated = await validateWorkspaceRelativePath(canonical, relativePath);
		const entry = await this.ensureEntry(canonical, signal);
		return this.enqueueWrite(entry, async (writeSignal) => {
			const file = await readWorkspaceFile(canonical, validated.normalizedRelativePath, {
				config: this.config,
				signal: writeSignal,
				fs: this.fsCandidate()
			});
			const result = await entry.session.reindexFile({
				relativePath: file.relativePath,
				pkgDir: file.pkgDir,
				role: file.role,
				content: file.content
			}, writeSignal);
			entry.status = await entry.session.getStatus(writeSignal);
			this.assertActive("reindex a file");
			const payload = {
				workspaceRoot: entry.workspaceRoot,
				relativePath: result.relativePath,
				epoch: result.epoch,
				occurrences: result.occurrences,
				warnings: result.warnings
			};
			this.emitFileReindexed(payload);
			return result;
		}, signal);
	}
	/** Build a token-budgeted repository map. */
	async buildRepoMap(workspaceRoot, input, signal) {
		const entry = await this.ensureEntry(workspaceRoot, signal);
		const request = {
			...input,
			maxTokens: input.maxTokens ?? this.config.defaultMaxTokens
		};
		return this.runQuery(entry, (querySignal) => entry.session.buildRepoMap(request, querySignal), signal);
	}
	/** Look up definitions, references and related implementations of a symbol. */
	async findSymbolRefs(workspaceRoot, input, signal) {
		const entry = await this.ensureEntry(workspaceRoot, signal);
		return this.runQuery(entry, (querySignal) => entry.session.findSymbolRefs(input, querySignal), signal);
	}
	/** Traverse the incoming or outgoing call graph of a symbol. */
	async callHierarchy(workspaceRoot, input, signal) {
		const entry = await this.ensureEntry(workspaceRoot, signal);
		return this.runQuery(entry, (querySignal) => entry.session.callHierarchy(input, querySignal), signal);
	}
	/** List the symbols defined by one indexed file. */
	async symbolOutline(workspaceRoot, relativePath, signal) {
		this.assertActive("outline a file");
		const canonical = await canonicalizeWorkspaceRoot(workspaceRoot);
		const validated = await validateWorkspaceRelativePath(canonical, relativePath);
		const entry = await this.ensureEntry(canonical, signal);
		return this.runQuery(entry, (querySignal) => entry.session.symbolOutline(validated.normalizedRelativePath, querySignal), signal);
	}
	/** Extract the PPR dependency subgraph around focus files / symbols. */
	async querySubgraph(workspaceRoot, input, signal) {
		const entry = await this.ensureEntry(workspaceRoot, signal);
		return this.runQuery(entry, (querySignal) => entry.session.querySubgraph(input, querySignal), signal);
	}
	/** SCIP-backed definition / reference / hover lookup (LSP bridge seam). */
	async positionQuery(workspaceRoot, input, signal) {
		this.assertActive("resolve a position");
		const canonical = await canonicalizeWorkspaceRoot(workspaceRoot);
		const validated = await validateWorkspaceRelativePath(canonical, input.relativePath);
		const entry = await this.ensureEntry(canonical, signal);
		const request = {
			...input,
			relativePath: validated.normalizedRelativePath
		};
		return this.runQuery(entry, (querySignal) => entry.session.positionQuery(request, querySignal), signal);
	}
	/** Read live index counters from the backend. */
	async getStatus(workspaceRoot, signal) {
		const entry = await this.ensureEntry(workspaceRoot, signal);
		entry.status = await this.runQuery(entry, (querySignal) => entry.session.getStatus(querySignal), signal);
		return this.toStatus(entry);
	}
	/**
	* Synchronously report whether a workspace is already loaded and indexed.
	*
	* Used by the incremental-sync hook to avoid cold-indexing an unrelated
	* workspace merely because a tool edited a file inside it. Performs no I/O
	* beyond a best-effort `realpathSync` of the caller-supplied root.
	*
	* @param workspaceRoot - absolute (or resolvable) workspace root.
	* @returns true when an LRU entry exists for the canonical root.
	*/
	hasWorkspace(workspaceRoot) {
		if (typeof workspaceRoot !== "string" || workspaceRoot.trim() === "") return false;
		if (this.entries.has(workspaceRoot)) return true;
		let target = path.resolve(workspaceRoot);
		try {
			target = realpathSync(target);
		} catch {}
		if (this.entries.has(target)) return true;
		for (const key of this.entries.keys()) if (path.resolve(key) === target) return true;
		return false;
	}
	/** Evict one workspace immediately (best-effort, synchronous). */
	evictWorkspace(workspaceRoot) {
		let target = path.resolve(workspaceRoot);
		try {
			target = realpathSync(target);
		} catch {}
		for (const [key, entry] of this.entries) if (key === workspaceRoot || key === target || path.resolve(key) === target) {
			this.entries.delete(key);
			this.destroyEntry(entry);
			this.emitEvicted(key);
			return;
		}
	}
	async ensureEntry(workspaceRoot, signal) {
		this.assertActive("load a workspace");
		const canonical = await canonicalizeWorkspaceRoot(workspaceRoot);
		signal?.throwIfAborted();
		const cached = this.entries.get(canonical);
		if (cached) {
			this.touch(canonical, cached);
			return cached;
		}
		let pending = this.loading.get(canonical);
		if (!pending) {
			pending = this.loadWorkspace(canonical).finally(() => {
				this.loading.delete(canonical);
			});
			this.loading.set(canonical, pending);
		}
		return awaitWithAbort(pending, signal);
	}
	touch(key, entry) {
		this.entries.delete(key);
		this.entries.set(key, entry);
	}
	async loadWorkspace(canonical) {
		const lifetime = this.lifetime.signal;
		this.assertActive("load a workspace");
		let scan;
		try {
			scan = await scanWorkspace(canonical, {
				config: this.config,
				signal: lifetime,
				fs: this.fsCandidate()
			});
		} catch (err) {
			rethrowAbortOrWrap(err, "REPOGRAPH_KERNEL_ERROR", `Failed to scan ${canonical}`);
		}
		this.assertActive("load a workspace");
		const backend = this.selectBackend(scan);
		let session;
		try {
			session = await backend.createSession(canonical, lifetime);
			if (this.disposed) {
				backend.destroySession(session);
				throw new RepoGraphError("liwenSCIP RepoGraphService has been disposed", "REPOGRAPH_DISPOSED");
			}
			for (const source of scan.scipSources) await session.loadScip(source.relativePath, source.bytes, lifetime);
			if (scan.moonbit) {
				await session.indexWorkspace(scan, lifetime);
				if (scan.scipSources.length > 0) for (const file of scan.moonbit.sourceFiles) await session.registerSource(file.relativePath, file.content, lifetime);
			}
			const status = await session.getStatus(lifetime);
			this.assertActive("load a workspace");
			const entry = {
				workspaceRoot: canonical,
				backend,
				session,
				status,
				scipSources: scan.scipSources.map((source) => source.relativePath),
				warnings: [...scan.warnings],
				truncated: scan.truncated,
				writeQueue: Promise.resolve()
			};
			this.entries.set(canonical, entry);
			this.lastBackendName = backend.name;
			this.evictOverflow();
			this.emitIndexed(entry);
			return entry;
		} catch (err) {
			if (session) backend.destroySession(session);
			if (this.disposed) throw new RepoGraphError("liwenSCIP RepoGraphService has been disposed", "REPOGRAPH_DISPOSED");
			rethrowAbortOrWrap(err, "REPOGRAPH_KERNEL_ERROR", `Failed to index ${canonical}`);
		}
	}
	evictOverflow() {
		while (this.entries.size > this.config.maxWorkspaces) {
			const oldest = this.entries.keys().next();
			if (oldest.done) return;
			const entry = this.entries.get(oldest.value);
			this.entries.delete(oldest.value);
			if (entry) this.destroyEntry(entry);
			this.emitEvicted(oldest.value);
		}
	}
	selectBackend(scan) {
		if (this.config.backend === "moonbit-js") return this.moonBitBackend;
		if (this.config.backend === "native-cli") {
			if (!this.nativeBackend.isAvailable()) throw new RepoGraphError(`Native liwenscip CLI is unavailable: ${this.config.nativeCliPath ?? "(nativeCliPath not configured)"}`, "REPOGRAPH_BACKEND_UNAVAILABLE");
			return this.nativeBackend;
		}
		if (this.config.nativeCliPath && this.nativeBackend.isAvailable()) {
			if ((scan.moonbit?.sourceFiles.length ?? 0) > this.config.nativeThresholdFiles) return this.nativeBackend;
		}
		return this.moonBitBackend;
	}
	async runQuery(entry, task, signal) {
		this.assertActive("query a workspace");
		const scoped = this.createQuerySignal(signal);
		try {
			const result = await task(scoped.signal);
			this.assertActive("query a workspace");
			return result;
		} catch (err) {
			if (this.disposed) throw this.disposedError();
			rethrowAbortOrWrap(err, "REPOGRAPH_KERNEL_ERROR", `RepoGraph query on ${entry.workspaceRoot} failed`);
		} finally {
			scoped.dispose();
		}
	}
	enqueueWrite(entry, task, signal) {
		const run = async () => {
			this.assertActive("write to a workspace");
			signal?.throwIfAborted();
			const scoped = this.combineWithLifetime(signal);
			try {
				const result = await task(scoped.signal);
				this.assertActive("write to a workspace");
				return result;
			} catch (err) {
				if (this.disposed) throw this.disposedError();
				rethrowAbortOrWrap(err, "REPOGRAPH_KERNEL_ERROR", `RepoGraph write on ${entry.workspaceRoot} failed`);
			} finally {
				scoped.dispose();
			}
		};
		const next = entry.writeQueue.then(run, run);
		entry.writeQueue = next.then(() => void 0, () => void 0);
		return awaitWithAbort(next, signal);
	}
	createQuerySignal(signal) {
		const controller = new AbortController();
		const removers = [];
		const link = (source) => {
			if (!source) return;
			if (source.aborted) {
				controller.abort(source.reason);
				return;
			}
			const onAbort = () => controller.abort(source.reason);
			source.addEventListener("abort", onAbort, { once: true });
			removers.push(() => source.removeEventListener("abort", onAbort));
		};
		link(this.lifetime.signal);
		link(signal);
		const timer = setTimeout(() => {
			controller.abort(/* @__PURE__ */ new Error(`RepoGraph query exceeded ${this.config.queryTimeoutMs} ms`));
		}, this.config.queryTimeoutMs);
		timer.unref?.();
		const removeTimer = () => clearTimeout(timer);
		if (controller.signal.aborted) removeTimer();
		else controller.signal.addEventListener("abort", removeTimer, { once: true });
		return {
			signal: controller.signal,
			dispose: () => {
				removeTimer();
				for (const remove of removers) remove();
			}
		};
	}
	combineWithLifetime(signal) {
		if (!signal || this.lifetime.signal.aborted) return {
			signal: this.lifetime.signal,
			dispose: () => void 0
		};
		const controller = new AbortController();
		const removers = [];
		const link = (source) => {
			if (source.aborted) {
				controller.abort(source.reason);
				return;
			}
			const onAbort = () => controller.abort(source.reason);
			source.addEventListener("abort", onAbort, { once: true });
			removers.push(() => source.removeEventListener("abort", onAbort));
		};
		link(this.lifetime.signal);
		link(signal);
		return {
			signal: controller.signal,
			dispose: () => {
				for (const remove of removers) remove();
			}
		};
	}
	toStatus(entry) {
		return {
			workspaceRoot: entry.workspaceRoot,
			backend: entry.backend.name,
			epoch: entry.status.epoch,
			activeFiles: entry.status.activeFiles,
			definedSymbols: entry.status.definedSymbols,
			totalSourceTokens: entry.status.totalSourceTokens,
			tokenizer: entry.status.tokenizer,
			files: [...entry.status.files],
			scipSources: [...entry.scipSources],
			warnings: [...entry.warnings],
			truncated: entry.truncated
		};
	}
	emitIndexed(entry) {
		const payload = {
			workspaceRoot: entry.workspaceRoot,
			backend: entry.backend.name,
			epoch: entry.status.epoch,
			activeFiles: entry.status.activeFiles,
			definedSymbols: entry.status.definedSymbols,
			scipSources: [...entry.scipSources]
		};
		try {
			this.ctx.emit("repograph/indexed", payload);
		} catch (err) {
			this.warn("repograph/indexed listener failed", err);
		}
	}
	emitFileReindexed(payload) {
		try {
			this.ctx.emit("repograph/file-reindexed", payload);
		} catch (err) {
			this.warn("repograph/file-reindexed listener failed", err);
		}
	}
	emitEvicted(workspaceRoot) {
		try {
			this.ctx.emit("repograph/workspace-evicted", { workspaceRoot });
		} catch (err) {
			this.warn("repograph/workspace-evicted listener failed", err);
		}
	}
	warn(message, err) {
		try {
			this.ctx.logger("liwenscip-dsh").warn(message, err);
		} catch {}
	}
	disposedError() {
		return new RepoGraphError("liwenSCIP RepoGraphService has been disposed", "REPOGRAPH_DISPOSED");
	}
};
/**
* Await `promise` while letting a caller abort its own wait.
*
* The shared promise keeps running so single-flight watermarking is preserved.
*
* @param promise - shared work whose result is awaited.
* @param signal - optional caller cancellation.
* @returns the promise result.
*/
function awaitWithAbort(promise, signal) {
	if (!signal) return promise;
	if (signal.aborted) return Promise.reject(abortErrorFromSignal(signal));
	return new Promise((resolve, reject) => {
		const onAbort = () => {
			cleanup();
			reject(abortErrorFromSignal(signal));
		};
		const cleanup = () => {
			signal.removeEventListener("abort", onAbort);
		};
		signal.addEventListener("abort", onAbort, { once: true });
		promise.then((value) => {
			cleanup();
			resolve(value);
		}, (error) => {
			cleanup();
			reject(error);
		});
	});
}
export { MoonBitJsBackend as a, name as i, RepoGraphService as n, moonBitJsBackend as o, inject as r, NativeCliBackend as s, Config as t };

//# sourceMappingURL=service-88b7da59.js.map