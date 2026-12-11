/**
 * Local-filesystem writer.
 *
 * Writes the output set to a directory on disk. The path is relative to
 * `process.cwd()` and must stay inside `./out`.
 */

import fs from 'fs/promises'
import path from 'path'

import {
  filterSafeOutputFiles,
  isPathInside,
  LOCAL_EXPORT_ROOT,
  resolveLocalExportPath,
} from '../path-safety'
import type { ExportConfig } from '../types'
import type { Writer } from './types'

export function createLocalWriter(config: ExportConfig): Writer {
  const basePath = resolveLocalExportPath(config.localPath)
  if (!basePath) {
    throw new Error(`Local export path must be a relative folder inside "./${LOCAL_EXPORT_ROOT}"`)
  }

  return {
    name: 'local',
    async flush(files) {
      let written = 0
      for (const f of filterSafeOutputFiles(files)) {
        const filePath = path.resolve(basePath, f.key)
        if (filePath === basePath || !isPathInside(basePath, filePath)) {
          console.warn(`[Static Export] Skipping file outside the export folder: ${JSON.stringify(f.key)}`)
          continue
        }
        await fs.mkdir(path.dirname(filePath), { recursive: true })
        const body = typeof f.body === 'string' ? Buffer.from(f.body, 'utf-8') : f.body
        await fs.writeFile(filePath, body)
        written++
      }
      return written
    },
  }
}
