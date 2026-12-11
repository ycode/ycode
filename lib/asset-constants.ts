/**
 * Asset Constants
 * Shared constants for asset categorization and storage (no dependencies to avoid circular imports)
 */

import type { AssetCategory } from '@/types';

/**
 * Supabase Storage bucket and folder prefix constants.
 * All uploads go to a single 'assets' bucket, organized by folder.
 */
export const STORAGE_BUCKET = 'assets';
export const STORAGE_FOLDERS = {
  WEBSITE: 'website',
  AVATARS: 'avatars',
  COMPONENTS: 'components',
  FONTS: 'fonts',
} as const;

/**
 * Asset category constants
 */
export const ASSET_CATEGORIES = {
  IMAGES: 'images' as const,
  VIDEOS: 'videos' as const,
  AUDIO: 'audio' as const,
  DOCUMENTS: 'documents' as const,
  ICONS: 'icons' as const,
} as const satisfies Record<string, AssetCategory>;

/**
 * Allowed MIME types per asset category
 */
export const ALLOWED_MIME_TYPES: Record<AssetCategory, string[]> = {
  images: [
    'image/jpeg',
    'image/jpg',
    'image/png',
    'image/gif',
    'image/webp',
    'image/avif',
    'image/bmp',
    'image/tiff',
    'image/x-icon',
    'image/vnd.microsoft.icon',
  ],
  videos: [
    'video/mp4',
    'video/mpeg',
    'video/webm',
    'video/ogg',
    'video/quicktime',
    'video/x-msvideo',
  ],
  audio: [
    'audio/mpeg',
    'audio/mp3',
    'audio/wav',
    'audio/ogg',
    'audio/webm',
    'audio/aac',
  ],
  documents: [
    'application/pdf',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.ms-powerpoint',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'text/plain',
    'text/csv',
  ],
  icons: [
    'image/svg+xml',
  ],
};

/**
 * Upload types outside the asset categories (site code, data, fonts, archives).
 * Fonts are served inline; the others only as sandboxed downloads.
 */
export const ADDITIONAL_UPLOAD_MIME_TYPES: string[] = [
  'text/css',
  'text/javascript',
  'application/javascript',
  'application/json',
  'font/woff',
  'font/woff2',
  'font/ttf',
  'font/otf',
  'application/zip',
  'application/x-zip-compressed',
];

/**
 * File extensions of the allowed upload types, used when an upload only carries
 * a generic type (e.g. `application/octet-stream`).
 */
export const ASSET_EXTENSION_MIME_TYPES: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  bmp: 'image/bmp',
  tif: 'image/tiff',
  tiff: 'image/tiff',
  ico: 'image/x-icon',
  svg: 'image/svg+xml',
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  mpeg: 'video/mpeg',
  mpg: 'video/mpeg',
  webm: 'video/webm',
  ogv: 'video/ogg',
  mov: 'video/quicktime',
  avi: 'video/x-msvideo',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  oga: 'audio/ogg',
  weba: 'audio/webm',
  aac: 'audio/aac',
  pdf: 'application/pdf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  txt: 'text/plain',
  csv: 'text/csv',
  css: 'text/css',
  js: 'text/javascript',
  mjs: 'text/javascript',
  json: 'application/json',
  woff: 'font/woff',
  woff2: 'font/woff2',
  ttf: 'font/ttf',
  otf: 'font/otf',
  zip: 'application/zip',
};

/**
 * Default placeholder assets for when asset_id is null
 */
export const DEFAULT_ASSETS = {
  IMAGE: 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAxNjAwIDkwMCI+PHJlY3Qgd2lkdGg9IjE2MDAiIGhlaWdodD0iOTAwIiBmaWxsPSIjMmYzNDM3Ii8+PHBvbHlnb24gcG9pbnRzPSIwLDkwMCA2MDAsMzAwIDEyMDAsOTAwIiBmaWxsPSIjNGI1MDUyIiBvcGFjaXR5PSIuNiIvPjxwb2x5Z29uIHBvaW50cz0iNzAwLDkwMCAxMTUwLDQ1MCAxNjAwLDkwMCIgZmlsbD0iIzVhNWY2MSIgb3BhY2l0eT0iLjUiLz48L3N2Zz4=',
  ICON: '<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M11.049 2.927c.3-.921 1.603-.921 1.902 0l1.519 4.674a1 1 0 00.95.69h4.915c.969 0 1.371 1.24.588 1.81l-3.976 2.888a1 1 0 00-.363 1.118l1.518 4.674c.3.922-.755 1.688-1.538 1.118l-3.976-2.888a1 1 0 00-1.176 0l-3.976 2.888c-.783.57-1.838-.197-1.538-1.118l1.518-4.674a1 1 0 00-.363-1.118l-3.976-2.888c-.784-.57-.38-1.81.588-1.81h4.914a1 1 0 00.951-.69l1.519-4.674z" /></svg>',
  VIDEO: '',
  AUDIO: '',
} as const;

/** Maximum upload file size in bytes (50MB) */
export const MAX_UPLOAD_FILE_SIZE = 50 * 1024 * 1024;

/**
 * Get accept attribute string for file input based on category
 */
export function getAcceptString(category?: AssetCategory): string {
  if (!category) {
    return Object.values(ALLOWED_MIME_TYPES).flat().join(',');
  }
  return ALLOWED_MIME_TYPES[category].join(',');
}

/** Generate a unique storage path for a file upload */
export function generateStoragePath(filename: string, folder: string = STORAGE_FOLDERS.WEBSITE): string {
  const timestamp = Date.now();
  const random = Math.random().toString(36).substring(2, 15);
  const fileExtension = (filename.split('.').pop() || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  return `${folder}/${timestamp}-${random}.${fileExtension}`;
}

/** True when `path` has the shape produced by {@link generateStoragePath} for `folder`. */
export function isGeneratedStoragePath(path: string, folder: string = STORAGE_FOLDERS.WEBSITE): boolean {
  if (!path.startsWith(`${folder}/`)) return false;
  return /^\d+-[a-z0-9]*\.[a-z0-9]*$/.test(path.slice(folder.length + 1));
}

/** Extract the display name from a filename (strip extension) */
export function getDisplayName(filename: string, customName?: string | null): string {
  const baseName = filename.replace(/\.[^/.]+$/, '');
  return customName || baseName || filename;
}
