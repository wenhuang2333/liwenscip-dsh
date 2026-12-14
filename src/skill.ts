/**
 * `liwenscip-dsh/skill` — expose the bundled `liwenscip-repograph` skill.
 *
 * The skill body is the packaged `skills/liwenscip-repograph/SKILL.md` file,
 * loaded once at activation and stripped of its frontmatter. The plugin has no
 * required `skills` dependency: it activates through `ctx.inject(['skills'])`,
 * so it appears automatically whenever the skill registry is mounted and stays
 * completely inert when it is not.
 *
 * @module liwenscip-dsh/skill
 */

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-skill'

/** Cordis plugin name surfaced in fiber diagnostics. */
export const name = 'liwenscip-skill'

/** Optional dependency only; `skills` is activated through `ctx.inject`. */
export const inject: string[] = []

/** Kebab-case skill name registered with `ctx.skills`. */
export const SKILL_NAME = 'liwenscip-repograph'

/** Absolute URL of the packaged skill document. */
const SKILL_FILE_URL = new URL('../skills/liwenscip-repograph/SKILL.md', import.meta.url)

/** Description used when the packaged document cannot be read. */
const FALLBACK_DESCRIPTION =
  'Use the liwenSCIP repository graph to map a codebase, trace symbols and call paths, and read only the files that matter.'

/** Routing hint used when the packaged document cannot be read. */
const FALLBACK_WHEN_TO_USE =
  'Exploring an unfamiliar repository, tracing a definition, reference or call path, or preparing a cross-file refactor.'

/** Minimal body used only if the packaged document is unreadable. */
const FALLBACK_BODY = [
  '# liwenscip-repograph',
  '',
  '1. Call `repograph_map` for a structural overview before reading many files.',
  '2. Use `repograph_refs` and `repograph_call_hierarchy` to trace symbols and call paths.',
  '3. Call `repograph_outline` for one file, then `read` only the cited ranges.',
  '4. After edits, call `repograph_status` if the graph may be stale.',
].join('\n')

interface SkillDocument {
  description: string
  whenToUse: string
  content: string
  path?: string
}

/**
 * Register the bundled skill whenever `ctx.skills` is available.
 *
 * @param ctx - the plugin context (no required services).
 */
export function apply(ctx: Context): void {
  ctx.inject(['skills'], (inner) => {
    const skills = inner.get('skills')
    if (!skills) return

    const document = loadSkillDocument()
    return skills.register({
      name: SKILL_NAME,
      description: document.description,
      whenToUse: document.whenToUse,
      content: document.content,
      source: 'bundled',
      ...(document.path === undefined ? {} : { path: document.path }),
      invocation: { modelInvocable: true, userInvocable: true },
    })
  })
}

/** Load and normalize the packaged SKILL.md, falling back to inline copy. */
export function loadSkillDocument(): SkillDocument {
  try {
    const markdown = readFileSync(SKILL_FILE_URL, 'utf8')
    const parsed = parseSkillMarkdown(markdown)
    const content = parsed.body.trim()
    return {
      description: parsed.description ?? FALLBACK_DESCRIPTION,
      whenToUse: parsed.whenToUse ?? FALLBACK_WHEN_TO_USE,
      content: content === '' ? FALLBACK_BODY : content,
      path: fileURLToPath(SKILL_FILE_URL),
    }
  } catch {
    return {
      description: FALLBACK_DESCRIPTION,
      whenToUse: FALLBACK_WHEN_TO_USE,
      content: FALLBACK_BODY,
    }
  }
}

interface ParsedSkillMarkdown {
  description?: string
  whenToUse?: string
  body: string
}

/**
 * Split optional YAML frontmatter from the instruction body.
 *
 * Only the three scalar fields this bundle owns are interpreted; everything
 * else is left untouched so the provider registry receives a clean body.
 */
export function parseSkillMarkdown(markdown: string): ParsedSkillMarkdown {
  const normalized = markdown.replaceAll('\r\n', '\n')
  if (!normalized.startsWith('---\n')) return { body: normalized }

  const end = normalized.indexOf('\n---', 4)
  if (end === -1) return { body: normalized }

  const frontmatter = normalized.slice(4, end)
  const body = normalized.slice(end + 4).replace(/^\n/, '')
  const parsed: ParsedSkillMarkdown = { body }

  for (const line of frontmatter.split('\n')) {
    const separator = line.indexOf(':')
    if (separator === -1) continue
    const key = line.slice(0, separator).trim()
    const value = line.slice(separator + 1).trim().replace(/^["']|["']$/g, '')
    if (value === '') continue
    if (key === 'description') parsed.description = value
    if (key === 'whenToUse' || key === 'when_to_use') parsed.whenToUse = value
  }

  return parsed
}
