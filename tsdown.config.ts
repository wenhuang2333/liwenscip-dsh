import { defineConfig } from 'tsdown'

/**
 * Multi-entry ESM build for the `liwenscip-dsh` DSH bundle.
 *
 * Every Cordis subpath plugin is emitted as its own ESM entry plus a `.d.ts`
 * declaration so `cordis.patch.yml` can load `liwenscip-dsh/<subpath>`
 * independently and users can override a single row without touching the
 * others. All `@deepseek-ai/*` packages stay external so the DSH profile
 * shares a single Cordis runtime instance with the host.
 */
export default defineConfig({
  entry: {
    index: 'src/index.ts',
    service: 'src/service.ts',
    tools: 'src/tools/index.ts',
    hooks: 'src/hooks.ts',
    commands: 'src/commands.ts',
    prompt: 'src/prompt.ts',
    skill: 'src/skill.ts',
    lsp: 'src/lsp.ts',
  },
  format: 'esm',
  platform: 'node',
  target: 'node20',
  outDir: 'lib',
  // `type: "module"` already implies ESM, so emit plain `.js` / `.d.ts`
  // instead of fixed `.mjs` / `.d.mts` names. Every `exports` target in
  // package.json points at `lib/<entry>.js` and `lib/<entry>.d.ts`.
  fixedExtension: false,
  dts: true,
  clean: true,
  sourcemap: true,
  // The MoonBit kernel is a shipped runtime artifact loaded through a dynamic
  // `import.meta.url` URL. Keep it out of the bundle graph so both
  // `src/backends/` (tests) and `lib/service.js` resolve the real file.
  deps: {
    neverBundle: [/^@deepseek-ai\//, /runtime\/liwenscip-kernel\.mjs$/],
  },
})
