/**
 * Workspace path sandbox.
 *
 * Every model- or hook-supplied path is normalized to a POSIX-style workspace-
 * relative path, checked lexically, and then re-checked against `realpath` so a
 * symlink inside the workspace can never escape its canonical root. Violations
 * always raise `RepoGraphError('REPOGRAPH_PATH_OUTSIDE_WORKSPACE')`.
 *
 * @module liwenscip-dsh/path-guard
 */

import { realpath, stat } from 'node:fs/promises'
import path from 'node:path'
import { RepoGraphError } from './errors.js'

/** Canonicalized workspace root plus the normalized input path. */
export interface ValidatedWorkspacePath {
  /**
   * Absolute host path formed from the canonical root and the normalized
   * relative path. Symlink targets are validated separately and are never
   * silently substituted into this value.
   */
  absolutePath: string
  /** POSIX-style path relative to the workspace root, without `..` segments. */
  normalizedRelativePath: string
}

const WINDOWS_DRIVE = /^[A-Za-z]:/

/**
 * Reject a workspace root that is absent, empty, or not a directory.
 *
 * @param root - candidate absolute (or resolvable) workspace root.
 * @returns the canonical absolute root (`realpath`).
 * @throws RepoGraphError `REPOGRAPH_WORKSPACE_REQUIRED` when unusable.
 */
export async function canonicalizeWorkspaceRoot(root: string): Promise<string> {
  if (typeof root !== 'string' || root.trim() === '' || root.includes('\0')) {
    throw new RepoGraphError(
      'A non-empty workspace root is required',
      'REPOGRAPH_WORKSPACE_REQUIRED',
    )
  }

  let canonical: string
  try {
    canonical = await realpath(path.resolve(root))
  } catch (err) {
    throw new RepoGraphError(
      `Workspace root is not accessible: ${root}`,
      'REPOGRAPH_WORKSPACE_REQUIRED',
      { cause: err },
    )
  }

  let info
  try {
    info = await stat(canonical)
  } catch (err) {
    throw new RepoGraphError(
      `Workspace root is not accessible: ${root}`,
      'REPOGRAPH_WORKSPACE_REQUIRED',
      { cause: err },
    )
  }
  if (!info.isDirectory()) {
    throw new RepoGraphError(
      `Workspace root is not a directory: ${root}`,
      'REPOGRAPH_WORKSPACE_REQUIRED',
    )
  }
  return canonical
}

/**
 * Validate one workspace-relative path against lexical and symlink escape.
 *
 * @param workspaceRoot - absolute workspace root (canonicalized internally).
 * @param relativePath - model-supplied path; absolute paths are rejected.
 * @returns the absolute path and its normalized POSIX relative form.
 * @throws RepoGraphError `REPOGRAPH_PATH_OUTSIDE_WORKSPACE` on any violation.
 */
export async function validateWorkspaceRelativePath(
  workspaceRoot: string,
  relativePath: string,
): Promise<ValidatedWorkspacePath> {
  const canonicalRoot = await canonicalizeWorkspaceRoot(workspaceRoot)
  const normalizedRelativePath = normalizeRelativePath(relativePath, canonicalRoot)
  const absolutePath = path.resolve(canonicalRoot, normalizedRelativePath)

  if (!isPathWithin(canonicalRoot, absolutePath)) {
    throwOutside(relativePath, canonicalRoot, 'lexical escape')
  }

  // Resolve the deepest existing ancestor, then confirm the real target stays
  // inside the canonical root. This blocks both symlinked files and symlinked
  // parent directories that point outside the workspace.
  let realTarget: string
  try {
    realTarget = await realpathOrNearest(absolutePath)
  } catch (err) {
    throw new RepoGraphError(
      `Unable to resolve path inside workspace: ${relativePath}`,
      'REPOGRAPH_PATH_OUTSIDE_WORKSPACE',
      { cause: err },
    )
  }
  if (!isPathWithin(canonicalRoot, realTarget)) {
    throwOutside(relativePath, canonicalRoot, 'symlink escape')
  }

  return { absolutePath, normalizedRelativePath }
}

/**
 * Map any candidate path to a normalized workspace-relative path.
 *
 * Useful for hooks that inspect tool arguments: an undefined result means the
 * path is outside the workspace (or unreadable) and must be ignored rather than
 * raising.
 *
 * @param workspaceRoot - absolute workspace root.
 * @param candidatePath - absolute path or workspace-relative path.
 * @returns the POSIX relative path (empty for the root itself), or undefined.
 */
export async function isPathWithinWorkspace(
  workspaceRoot: string,
  candidatePath: string,
): Promise<string | undefined> {
  if (
    typeof candidatePath !== 'string' ||
    candidatePath.length === 0 ||
    candidatePath.includes('\0')
  ) {
    return undefined
  }

  let canonicalRoot: string
  try {
    canonicalRoot = await canonicalizeWorkspaceRoot(workspaceRoot)
  } catch {
    return undefined
  }

  // Validate lexically against the caller-supplied root first (this rejects
  // `..` traversal even when the target does not exist yet), then against the
  // canonical root after symlink resolution. Comparing a lexical absolute path
  // straight against the canonical root would reject every file under a
  // symlinked root (for example macOS `/var` → `/private/var`).
  const lexicalRoot = path.resolve(workspaceRoot)
  const absoluteCandidate = isAbsoluteLike(candidatePath)
    ? path.resolve(candidatePath)
    : path.resolve(lexicalRoot, candidatePath)

  if (!isPathWithin(lexicalRoot, absoluteCandidate)) return undefined

  try {
    const realTarget = await realpathOrNearest(absoluteCandidate)
    if (!isPathWithin(canonicalRoot, realTarget)) return undefined
    return toPosixRelative(canonicalRoot, realTarget)
  } catch {
    return undefined
  }
}

/**
 * Normalize an untrusted relative path without touching disk.
 *
 * Exposed for config probing (`.scip` index paths) where an invalid entry is a
 * skippable warning rather than a hard failure.
 *
 * @param relativePath - candidate relative path.
 * @returns normalized POSIX relative path, or undefined when unsafe.
 */
export function tryNormalizeRelativePath(relativePath: unknown): string | undefined {
  if (typeof relativePath !== 'string' || relativePath.length === 0 || relativePath.includes('\0')) {
    return undefined
  }
  if (isAbsoluteLike(relativePath)) return undefined
  const segments = relativePath.replaceAll('\\', '/').split('/')
  const safe: string[] = []
  for (const segment of segments) {
    if (segment === '' || segment === '.') continue
    if (segment === '..') return undefined
    safe.push(segment)
  }
  if (safe.length === 0) return undefined
  return safe.join('/')
}

/** Lexical validation with domain-specific error reporting. */
function normalizeRelativePath(relativePath: string, canonicalRoot: string): string {
  if (
    typeof relativePath !== 'string' ||
    relativePath.length === 0 ||
    relativePath.includes('\0')
  ) {
    throwOutside(relativePath, canonicalRoot, 'empty or null-byte path')
  }
  if (isAbsoluteLike(relativePath)) {
    throwOutside(relativePath, canonicalRoot, 'absolute path')
  }

  const normalized = tryNormalizeRelativePath(relativePath)
  if (normalized === undefined) {
    throwOutside(relativePath, canonicalRoot, 'traversal or empty path')
  }
  return normalized
}

/** True for POSIX, Windows drive-qualified and UNC paths. */
function isAbsoluteLike(candidate: string): boolean {
  return (
    path.isAbsolute(candidate) ||
    WINDOWS_DRIVE.test(candidate) ||
    candidate.startsWith('\\\\')
  )
}

/** True when `child` is `parent` or a descendant, using path semantics. */
function isPathWithin(parent: string, child: string): boolean {
  const relative = path.relative(parent, child)
  if (relative === '') return true
  return (
    relative !== '..' &&
    !relative.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(relative)
  )
}

/** Resolve `target` through `realpath`, walking up when tails do not exist yet. */
async function realpathOrNearest(target: string): Promise<string> {
  let current = target
  const missing: string[] = []

  for (;;) {
    try {
      const resolved = await realpath(current)
      return missing.length === 0
        ? resolved
        : path.join(resolved, ...missing.slice().reverse())
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code
      if (code !== 'ENOENT' && code !== 'ENOTDIR') throw err
      const parent = path.dirname(current)
      if (parent === current) throw err
      missing.push(path.basename(current))
      current = parent
    }
  }
}

/** Convert an absolute path under `root` to a POSIX relative path. */
function toPosixRelative(root: string, absolute: string): string {
  return path.relative(root, absolute).split(path.sep).join('/')
}

/** Raise the one canonical path-sandbox failure. */
function throwOutside(
  relativePath: unknown,
  canonicalRoot: string,
  reason: string,
): never {
  const shown = typeof relativePath === 'string' ? JSON.stringify(relativePath) : String(relativePath)
  throw new RepoGraphError(
    `Path ${shown} is outside workspace ${canonicalRoot} (${reason})`,
    'REPOGRAPH_PATH_OUTSIDE_WORKSPACE',
  )
}
