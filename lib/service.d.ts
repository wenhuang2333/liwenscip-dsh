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
import { at as Config, ct as name, ot as RepoGraphService, st as inject } from "./config-c2521d94.js";
export { Config, RepoGraphService as default, inject, name };