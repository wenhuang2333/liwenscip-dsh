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
import { Context } from "@deepseek-ai/cordis";
/** Cordis plugin name surfaced in fiber diagnostics. */
export declare const name = "liwenscip-skill";
/** Optional dependency only; `skills` is activated through `ctx.inject`. */
export declare const inject: string[];
/** Kebab-case skill name registered with `ctx.skills`. */
export declare const SKILL_NAME = "liwenscip-repograph";
interface SkillDocument {
  description: string;
  whenToUse: string;
  content: string;
  path?: string;
}
/**
 * Register the bundled skill whenever `ctx.skills` is available.
 *
 * @param ctx - the plugin context (no required services).
 */
export declare function apply(ctx: Context): void;
/** Load and normalize the packaged SKILL.md, falling back to inline copy. */
export declare function loadSkillDocument(): SkillDocument;
interface ParsedSkillMarkdown {
  description?: string;
  whenToUse?: string;
  body: string;
}
/**
 * Split optional YAML frontmatter from the instruction body.
 *
 * Only the three scalar fields this bundle owns are interpreted; everything
 * else is left untouched so the provider registry receives a clean body.
 */
export declare function parseSkillMarkdown(markdown: string): ParsedSkillMarkdown;
export {};
//# sourceMappingURL=skill.d.ts.map