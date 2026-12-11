/**
 * Static export — filesystem path safety.
 *
 * Pure helpers that keep asset reads and output writes inside their
 * intended directories, whatever the rendered HTML or saved settings contain.
 */

import path from 'path'

import type { OutputFile } from './writers/types'

/** Folder (relative to `process.cwd()`) that local exports must stay inside. */
export const LOCAL_EXPORT_ROOT = 'out'

/** True when `targetPath` resolves to `baseDir` itself or a descendant of it. */
export function isPathInside(baseDir: string, targetPath: string): boolean {
  const relative = path.relative(path.resolve(baseDir), path.resolve(targetPath))
  if (relative === '') return true
  return relative !== '..'
    && !relative.startsWith(`..${path.sep}`)
    && !path.isAbsolute(relative)
}

function isAbsoluteAnyPlatform(value: string): boolean {
  return path.posix.isAbsolute(value) || path.win32.isAbsolute(value)
}

function hasParentSegment(value: string): boolean {
  return value.split(/[\\/]+/).includes('..')
}

/** True when an output key is a non-empty relative path without `..` segments. */
export function isSafeOutputKey(key: unknown): key is string {
  return typeof key === 'string'
    && key.length > 0
    && !key.includes('\0')
    && !isAbsoluteAnyPlatform(key)
    && !hasParentSegment(key)
}

/**
 * Decode a root-relative URL path (e.g. `/ycode/layouts/assets/a.webp`) into
 * a relative key, or null when it is malformed or could escape its base.
 */
export function urlPathToSafeKey(urlPath: string): string | null {
  let decoded: string
  try {
    decoded = decodeURIComponent(urlPath)
  } catch {
    return null
  }
  const key = decoded.replace(/^\/+/, '')
  return isSafeOutputKey(key) ? key : null
}

/** Keep only files whose key is safe to write under an export root. */
export function filterSafeOutputFiles(files: OutputFile[]): OutputFile[] {
  return files.filter((file) => {
    if (isSafeOutputKey(file.key)) return true
    console.warn(`[Static Export] Skipping file with unsafe path: ${JSON.stringify(file.key)}`)
    return false
  })
}

/**
 * Resolve the configured local output folder to an absolute path inside
 * `<cwd>/out`, or null when it is absolute, uses `..`, or points elsewhere.
 */
export function resolveLocalExportPath(localPath: unknown, cwd: string = process.cwd()): string | null {
  if (typeof localPath !== 'string') return null
  const trimmed = localPath.trim()
  if (!trimmed || trimmed.includes('\0') || isAbsoluteAnyPlatform(trimmed) || hasParentSegment(trimmed)) {
    return null
  }
  const resolved = path.resolve(cwd, trimmed)
  return isPathInside(path.resolve(cwd, LOCAL_EXPORT_ROOT), resolved) ? resolved : null
}
