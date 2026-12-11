/**
 * Static export — credential redaction.
 *
 * Saved credentials never leave the server: settings responses carry a
 * placeholder, and a placeholder (or empty value) sent back keeps the stored one.
 */

import type { ExportConfig } from './types'

/** Value returned in place of a saved credential. */
export const SECRET_PLACEHOLDER = '__saved__'

const SECRET_FIELDS = ['s3SecretKey', 'githubToken'] as const

type SecretField = typeof SECRET_FIELDS[number]

/** True when a settings value is the placeholder for a saved credential. */
export function isSecretPlaceholder(value: unknown): boolean {
  return value === SECRET_PLACEHOLDER
}

/** Replace every saved credential with the placeholder. */
export function redactExportConfig(config: ExportConfig): ExportConfig {
  const redacted = { ...config }
  for (const field of SECRET_FIELDS) {
    if (redacted[field]) redacted[field] = SECRET_PLACEHOLDER
  }
  return redacted
}

/** Restore stored credentials for fields sent back as the placeholder or empty. */
export function mergeExportSecrets<T extends Partial<Record<SecretField, unknown>>>(
  incoming: T,
  stored: ExportConfig,
): T {
  const merged = { ...incoming }
  for (const field of SECRET_FIELDS) {
    const value = merged[field]
    if (value === undefined || value === '' || isSecretPlaceholder(value)) {
      merged[field] = stored[field] as T[SecretField]
    }
  }
  return merged
}
