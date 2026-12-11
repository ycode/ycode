import { NextRequest, NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@/lib/supabase-server';
import { createAsset } from '@/lib/repositories/assetRepository';
import { uploadFile } from '@/lib/file-upload';
import { resolveUploadMimeType } from '@/lib/asset-utils';
import { STORAGE_BUCKET, getDisplayName, isGeneratedStoragePath } from '@/lib/asset-constants';

export const runtime = 'nodejs';

/**
 * POST /ycode/api/files/register
 * Create an Asset database record after a direct browser-to-storage upload completes.
 * Pairs with the presign route for large file uploads.
 */
export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { storagePath, filename, mimeType, fileSize, source, customName, assetFolderId } = body as {
      storagePath: string;
      filename: string;
      mimeType: string;
      fileSize: number;
      source: string;
      customName?: string;
      assetFolderId?: string | null;
    };

    if (!storagePath || !filename || !mimeType || !fileSize || !source) {
      return NextResponse.json(
        { error: 'storagePath, filename, mimeType, fileSize, and source are required' },
        { status: 400 }
      );
    }

    if (typeof storagePath !== 'string' || !isGeneratedStoragePath(storagePath)) {
      return NextResponse.json({ error: 'Invalid storage path' }, { status: 400 });
    }

    const resolvedMimeType = resolveUploadMimeType(mimeType, filename);
    if (!resolvedMimeType) {
      return NextResponse.json({ error: 'This file type is not supported' }, { status: 400 });
    }

    const supabase = await getSupabaseAdmin();

    if (!supabase) {
      return NextResponse.json({ error: 'Supabase not configured' }, { status: 500 });
    }

    // SVGs are stored as sanitized inline markup, never as raw storage files.
    if (resolvedMimeType === 'image/svg+xml') {
      const { data: blob, error: downloadError } = await supabase.storage
        .from(STORAGE_BUCKET)
        .download(storagePath);
      if (downloadError || !blob) {
        return NextResponse.json({ error: 'Uploaded file not found' }, { status: 400 });
      }

      const asset = await uploadFile(
        new File([blob], filename, { type: resolvedMimeType }),
        source,
        customName,
        assetFolderId
      );
      await supabase.storage.from(STORAGE_BUCKET).remove([storagePath]);

      if (!asset) {
        return NextResponse.json({ error: 'Failed to register asset' }, { status: 500 });
      }
      return NextResponse.json({ data: asset }, { status: 200 });
    }

    const { data: urlData } = supabase.storage
      .from(STORAGE_BUCKET)
      .getPublicUrl(storagePath);

    const asset = await createAsset({
      filename: getDisplayName(filename, customName),
      storage_path: storagePath,
      public_url: urlData.publicUrl,
      file_size: fileSize,
      mime_type: resolvedMimeType,
      source,
      asset_folder_id: assetFolderId,
    });

    return NextResponse.json({ data: asset }, { status: 200 });
  } catch (error) {
    console.error('Error registering asset:', error);
    return NextResponse.json({ error: 'Failed to register asset' }, { status: 500 });
  }
}
