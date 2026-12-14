/**
 * Root entry of the `liwenscip-dsh` bundle.
 *
 * This module is a stable import surface for tooling, tests and other plugins:
 * it re-exports the domain types, error taxonomy, configuration schemas and the
 * `RepoGraphService` class, plus package metadata. It deliberately does not
 * load any Cordis subpath plugin at runtime, so importing the root has no
 * registration side effects.
 *
 * @module liwenscip-dsh
 */

export * from './types.js'
export * from './errors.js'
export * from './config.js'
export {
  canonicalizeWorkspaceRoot,
  isPathWithinWorkspace,
  tryNormalizeRelativePath,
  validateWorkspaceRelativePath,
} from './path-guard.js'
export type { ValidatedWorkspacePath } from './path-guard.js'
export { default as RepoGraphService } from './service.js'
export { MoonBitJsBackend, moonBitJsBackend } from './backends/moonbit-js.js'
export { NativeCliBackend } from './backends/native-cli.js'

/** npm package name. */
export const PACKAGE_NAME = 'liwenscip-dsh'

/** Package version mirrored from `package.json`. */
export const PACKAGE_VERSION = '0.1.0'

/** Cordis plugin names exported by the bundle subpaths. */
export const PLUGIN_NAMES = {
  service: 'liwenscip-service',
  tools: 'liwenscip-tools',
  hooks: 'liwenscip-hooks',
  commands: 'liwenscip-commands',
  prompt: 'liwenscip-prompt',
  skill: 'liwenscip-skill',
  lsp: 'liwenscip-lsp',
} as const

/** One bundle plugin name. */
export type PluginName = (typeof PLUGIN_NAMES)[keyof typeof PLUGIN_NAMES]

/** Row ids used by `cordis.patch.yml`. */
export const BUNDLE_ROW_IDS = {
  service: 'liwenscip-engine',
  tools: 'liwenscip-tools',
  hooks: 'liwenscip-hooks',
  commands: 'liwenscip-commands',
  prompt: 'liwenscip-prompt',
  skill: 'liwenscip-skill',
  lsp: 'liwenscip-lsp',
} as const

/** Service key registered on Cordis (`ctx.repograph`). */
export const REPOGRAPH_SERVICE_KEY = 'repograph'

/** Import specifiers of every Cordis subpath entry. */
export const BUNDLE_ENTRY_SPECIFIERS = {
  service: 'liwenscip-dsh/service',
  tools: 'liwenscip-dsh/tools',
  hooks: 'liwenscip-dsh/hooks',
  commands: 'liwenscip-dsh/commands',
  prompt: 'liwenscip-dsh/prompt',
  skill: 'liwenscip-dsh/skill',
  lsp: 'liwenscip-dsh/lsp',
} as const
