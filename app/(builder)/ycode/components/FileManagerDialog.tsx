'use client';

/**
 * File Manager Dialog
 *
 * Dialog for managing files and assets
 */

import React, { useState, useMemo, useCallback, useEffect, useRef } from 'react';
import {
  DndContext,
  DragOverlay,
  closestCenter,
  useDraggable,
  useDroppable,
} from '@dnd-kit/core';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';
import { Textarea } from '@/components/ui/textarea';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group';
import { Separator } from '@/components/ui/separator';
import Icon from '@/components/ui/icon';
import { cn } from '@/lib/utils';
import { assetFoldersApi, assetsApi, uploadFileApi } from '@/lib/api';
import type { AssetFolder, Asset } from '@/types';
import type { AssetUsageResult, CmsItemUsageEntry, FieldDefaultUsageEntry } from '@/lib/asset-usage-utils';
import { getAcceptString, getAssetIcon, getAssetProxyUrl, getOptimizedImageUrl, isAssetOfType, matchesCategoryFilter, normalizeCategoryFilter } from '@/lib/asset-utils';
import { ASSET_CATEGORIES } from '@/lib/asset-constants';
import type { AssetCategory, AssetCategoryFilter } from '@/types';

const FILE_MANAGER_CATEGORY_OPTIONS: ReadonlyArray<{ id: AssetCategory; label: string; icon: 'icon' | 'image' | 'video' | 'audio' | 'file-text' }> = [
  { id: ASSET_CATEGORIES.ICONS, label: 'Icons', icon: 'icon' },
  { id: ASSET_CATEGORIES.IMAGES, label: 'Images', icon: 'image' },
  { id: ASSET_CATEGORIES.VIDEOS, label: 'Videos', icon: 'video' },
  { id: ASSET_CATEGORIES.AUDIO, label: 'Audio', icon: 'audio' },
  { id: ASSET_CATEGORIES.DOCUMENTS, label: 'Documents', icon: 'file-text' },
];
import {
  flattenAssetFolderTree,
  hasChildFolders,
  rebuildAssetFolderTree,
  isDescendantAssetFolder,
  type FlattenedAssetFolderNode,
} from '@/lib/asset-folder-utils';
import { Spinner } from '@/components/ui/spinner';
import { useAssetsStore } from '@/stores/useAssetsStore';
import { usePagesStore } from '@/stores/usePagesStore';
import { useComponentsStore } from '@/stores/useComponentsStore';
import AssetFolderDialog from './AssetFolderDialog';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { useTreeDragDrop } from '@/hooks/use-tree-drag-drop';
import { toast } from 'sonner';
import type { AffectedPageEntity, AffectedComponentEntity } from '@/lib/asset-usage-utils';
import { fetchRemixIcons, type RemixIcon, type RemixIconCategory } from '@/lib/remix-icons-api';

/** Virtual folder IDs for the icon library tree */
const VIRTUAL_LIBRARIES_ID = '__libraries__';
const VIRTUAL_ICONS_ID = '__libraries-icons__';
const VIRTUAL_REMIX_ID = '__libraries-icons-remix__';
const REMIX_ICONS_PER_PAGE = 100;

/** All virtual folder IDs */
const VIRTUAL_FOLDER_IDS = new Set([VIRTUAL_LIBRARIES_ID, VIRTUAL_ICONS_ID, VIRTUAL_REMIX_ID]);
const isVirtualFolder = (id: string | null): boolean => id !== null && VIRTUAL_FOLDER_IDS.has(id);

interface FileManagerDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onAssetSelect?: (asset: Asset) => void | false;
  assetId?: string | null;
  category?: AssetCategoryFilter;
}

interface FolderRowProps {
  node: FlattenedAssetFolderNode;
  isSelected: boolean;
  hasChildren: boolean;
  isCollapsed: boolean;
  isOver: boolean;
  isDragging: boolean;
  isDragActive: boolean;
  dropPosition: 'above' | 'below' | 'inside' | null;
  assetCount: number;
  onSelect: (id: string) => void;
  onToggle: (id: string) => void;
  onDelete: (id: string) => void;
  onEdit: (id: string) => void;
}

function FolderRow({
  node,
  isSelected,
  hasChildren,
  isCollapsed,
  isOver,
  isDragging,
  isDragActive,
  dropPosition,
  assetCount,
  onSelect,
  onToggle,
  onDelete,
  onEdit,
}: FolderRowProps) {
  // Setup drag and drop
  const { setNodeRef: setDropRef } = useDroppable({
    id: node.id,
  });

  const { attributes, listeners, setNodeRef: setDragRef } = useDraggable({
    id: node.id,
  });

  // Combine refs for drag and drop
  const setRefs = (element: HTMLDivElement | null) => {
    setDragRef(element);
    setDropRef(element);
  };

  return (
    <div className="relative">
      {/* Vertical connector lines */}
      {node.depth > 0 && (
        <>
          {Array.from({ length: node.depth }).map((_, i) => (
            <div
              key={i}
              className={cn(
                'absolute z-10 top-0 bottom-0 w-px',
                isSelected ? 'bg-white/30' : 'bg-white/10'
              )}
              style={{
                left: `${i * 14 + 16}px`,
              }}
            />
          ))}
        </>
      )}

      {/* Drop Indicators */}
      {isOver && dropPosition === 'above' && (
        <div
          className="absolute top-0 left-0 right-0 h-[1.5px] bg-primary z-50"
          style={{
            marginLeft: `${node.depth * 14 + 8}px`,
          }}
        >
          <div className="absolute -bottom-0.75 -left-[5.5px] size-2 rounded-full border-[1.5px] bg-neutral-950 border-primary" />
        </div>
      )}
      {isOver && dropPosition === 'below' && (
        <div
          className="absolute bottom-0 left-0 right-0 h-[1.5px] bg-primary z-50"
          style={{
            marginLeft: `${node.depth * 14 + 8}px`,
          }}
        >
          <div className="absolute -bottom-0.75 -left-[5.5px] size-2 rounded-full border-[1.5px] bg-neutral-950 border-primary" />
        </div>
      )}
      {isOver && dropPosition === 'inside' && (
        <div className="absolute inset-0 border-[1.5px] border-primary rounded-lg z-40 pointer-events-none" />
      )}

      {/* Main Row */}
      <div
        ref={setRefs}
        {...attributes}
        {...listeners}
        data-drag-active={isDragActive}
        data-node-id={node.id}
        className={cn(
          'group relative flex items-center h-8 outline-none focus:outline-none rounded-lg cursor-pointer select-none',
          !isDragActive && !isDragging && 'hover:bg-secondary/50',
          isSelected && 'bg-primary text-primary-foreground hover:bg-primary',
          !isSelected && 'text-secondary-foreground/80 dark:text-muted-foreground'
        )}
        style={{ paddingLeft: `${node.depth * 14 + 8}px` }}
        onClick={() => onSelect(node.id)}
      >
        {/* Expand/Collapse Button */}
        {hasChildren ? (
          <div
            onClick={(e) => {
              e.stopPropagation();
              onToggle(node.id);
            }}
            className={cn(
              'w-4 h-4 flex items-center justify-center shrink-0 cursor-pointer',
              isCollapsed ? '' : 'rotate-90'
            )}
          >
            <Icon name="chevronRight" className={cn('size-2.5 opacity-50', isSelected && 'opacity-80')} />
          </div>
        ) : (
          <div className="w-4 h-4 shrink-0 flex items-center justify-center">
            <div className={cn('ml-px w-1.5 h-px bg-white opacity-0', isSelected && 'opacity-0')} />
          </div>
        )}

        {/* Folder Icon */}
        <Icon
          name="folder"
          className={`size-3 ml-1 mr-2 ${isSelected ? 'opacity-90' : 'opacity-50'}`}
        />

        {/* Label */}
        <span className="grow text-xs font-medium overflow-hidden text-ellipsis whitespace-nowrap pointer-events-none">
          {node.data.name}
        </span>

        {/* Asset Count - shown when not hovering */}
        {assetCount > 0 && (
          <span
            className={cn(
              'text-xs mr-3 pointer-events-none shrink-0 group-hover:opacity-0',
              isSelected ? 'opacity-80' : 'opacity-60'
            )}
          >
            {assetCount}
          </span>
        )}

        {/* Options Menu - shown when hovering */}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <div
              className={cn(
                'size-5.75 opacity-0 group-hover:opacity-100 mr-1 p-0.5 rounded-sm backdrop-blur-sm hover:bg-secondary/80 cursor-pointer flex items-center justify-center',
                isSelected && 'hover:bg-primary-foreground/20',
                assetCount > 0 ? 'absolute right-0' : ''
              )}
            >
              <Icon name="dotsHorizontal" className="size-3" />
            </div>
          </DropdownMenuTrigger>

          <DropdownMenuContent
            align="start"
            side="right"
            className="min-w-24"
          >
            <DropdownMenuItem
              onClick={(e) => {
                e.stopPropagation();
                onEdit(node.id);
              }}
            >
              Edit
            </DropdownMenuItem>
            <DropdownMenuItem
              onClick={(e) => {
                e.stopPropagation();
                onDelete(node.id);
              }}
            >
              Delete
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  );
}

interface FileGridItemProps {
  id: string;
  name: string;
  type: 'folder' | 'asset' | 'uploading';
  onClick?: () => void;
  onDelete?: () => void;
  onEdit?: () => void;
  onPreview?: () => void;
  // For bulk selection
  isSelected?: boolean;
  onSelectChange?: (selected: boolean) => void;
  // For assets
  mimeType?: string | null;
  imageUrl?: string | null;
  content?: string | null; // For inline SVG content
  // For uploading assets
  file?: File;
}

function FileGridItem({
  id,
  name,
  type,
  onClick,
  onDelete,
  onEdit,
  onPreview,
  isSelected = false,
  onSelectChange,
  mimeType,
  imageUrl,
  content,
  file,
}: FileGridItemProps) {
  const showMenu = (type === 'folder' || type === 'asset') && (onDelete || onEdit || onPreview);
  const isUploading = type === 'uploading';
  const isImage = type === 'asset' && mimeType?.startsWith('image/') && (imageUrl || content);
  const showCheckbox = type === 'asset' && onSelectChange !== undefined;

  return (
    <div className={cn('flex flex-col gap-1.5', !isUploading && 'group')}>
      <div
        className={cn(
          'relative aspect-square bg-secondary/30 rounded-md flex items-center justify-center overflow-hidden',
          !isUploading && 'hover:bg-secondary/60 cursor-pointer',
          isSelected && 'ring-2 ring-primary/75',
        )}
        onClick={!isUploading ? onClick : undefined}
      >
        {/* Checkbox - top left corner (only for assets) */}
        {showCheckbox && (
          <div
            className="absolute top-1.5 left-1.5 z-20"
            onClick={(e) => e.stopPropagation()}
          >
            <Checkbox
              checked={isSelected}
              onCheckedChange={(checked) => onSelectChange?.(checked === true)}
              className={cn(
                'bg-background/90 backdrop-blur border',
                isSelected ? 'border-primary' : 'border-foreground/10'
              )}
            />
          </div>
        )}

        {/* Folder Icon */}
        {type === 'folder' && <Icon name="folder" className="size-10 opacity-50" />}

        {/* Asset Content */}
        {type === 'asset' && (
          <>
            {(() => {
              const isIcon = content || (mimeType && isAssetOfType(mimeType, ASSET_CATEGORIES.ICONS));
              const isImage = mimeType?.startsWith('image/') && !isIcon && imageUrl;
              const showCheckerboard = isIcon || isImage;

              if (isIcon || (mimeType?.startsWith('image/') && imageUrl)) {
                return (
                  <>
                    {/* Checkerboard pattern for transparency - only for images and icons */}
                    {showCheckerboard && (
                      <div className="absolute inset-0 opacity-10 bg-checkerboard" />
                    )}
                    {content ? (
                      // Inline SVG content (icon)
                      <div
                        data-icon
                        className="relative w-full h-full flex items-center justify-center p-5 pointer-events-none text-foreground z-10"
                        dangerouslySetInnerHTML={{ __html: content }}
                      />
                    ) : imageUrl ? (
                      // Image URL — small images stay at natural size and are centered;
                      // larger ones are constrained to fit the container.
                      <>
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          className="relative max-w-full max-h-full object-contain pointer-events-none rounded-md z-10"
                          src={getOptimizedImageUrl(imageUrl)}
                          alt={name}
                          loading="lazy"
                        />
                      </>
                    ) : null}
                  </>
                );
              }
              return <Icon name={getAssetIcon(mimeType) as any} className="size-10 opacity-50" />;
            })()}
          </>
        )}

        {/* Uploading Asset Content */}
        {isUploading && file && (
          <>
            {(() => {
              const isIcon = isAssetOfType(file.type, ASSET_CATEGORIES.ICONS);
              const isImage = file.type.startsWith('image/') && !isIcon;
              const showCheckerboard = isIcon || isImage;

              return (
                <>
                  {/* Checkerboard pattern for transparency - only for images and icons */}
                  {showCheckerboard && (
                    <div className="absolute inset-0 opacity-10 bg-checkerboard" />
                  )}
                  {isIcon ? (
                    <>
                      <div
                        className="relative w-full h-full flex items-center justify-center p-5 pointer-events-none text-foreground opacity-30 z-10"
                      >
                        <div className="w-full h-full flex items-center justify-center">
                          <Icon name="icon" className="size-15" />
                        </div>
                      </div>
                      <div className="absolute inset-0 flex items-center justify-center bg-background/20 z-20">
                        <Spinner className="size-10 opacity-60" />
                      </div>
                    </>
                  ) : isImage ? (
                    <>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        className="relative max-w-full max-h-full object-contain pointer-events-none opacity-40 z-10"
                        src={URL.createObjectURL(file)}
                        alt={name}
                      />
                      <div className="absolute inset-0 flex items-center justify-center bg-background/20 z-20">
                        <Spinner className="size-10 opacity-60" />
                      </div>
                    </>
                  ) : (
                    <>
                      <Icon name={getAssetIcon(file.type) as any} className="size-10 opacity-30" />
                      <div className="absolute inset-0 flex items-center justify-center bg-background/20">
                        <Spinner className="size-10 opacity-60" />
                      </div>
                    </>
                  )}
                </>
              );
            })()}
          </>
        )}

        {/* Options Menu */}
        {showMenu && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <div
                onClick={(e) => e.stopPropagation()}
                className={cn(
                  'absolute top-1.5 right-1.5 size-5.75 opacity-0 group-hover:opacity-80 p-0.5 rounded-sm bg-secondary/80 backdrop-blur-sm hover:bg-secondary cursor-pointer flex items-center justify-center z-20'
                )}
              >
                <Icon name="dotsHorizontal" className="size-3" />
              </div>
            </DropdownMenuTrigger>

            <DropdownMenuContent
              align="start"
              side="bottom"
              className="min-w-24"
            >
              {onPreview && (
                <DropdownMenuItem
                  onClick={(e) => {
                    e.stopPropagation();
                    onPreview();
                  }}
                >
                  Preview
                </DropdownMenuItem>
              )}
              {onEdit && (
                <DropdownMenuItem
                  onClick={(e) => {
                    e.stopPropagation();
                    onEdit();
                  }}
                >
                  Edit
                </DropdownMenuItem>
              )}
              {onDelete && (
                <DropdownMenuItem
                  onClick={(e) => {
                    e.stopPropagation();
                    onDelete();
                  }}
                >
                  Delete
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
      <span className="truncate max-w-full text-xs opacity-60 text-center" title={name}>
        {name}
      </span>
    </div>
  );
}

function FileGridHeader({ children, isSticky = false }: { children: React.ReactNode; isSticky?: boolean }) {
  return (
    <div
      className={cn(
        'flex items-center justify-between gap-2 min-h-14 shrink-0',
        isSticky && 'sticky top-0 z-30 bg-background before:absolute before:-top-px before:left-0 before:right-0 before:h-px before:bg-background'
      )}
    >
      {children}
    </div>
  );
}

const LoadMoreSentinel = React.forwardRef<HTMLDivElement>((_, ref) => (
  <div
    ref={ref}
    className="col-span-full flex items-center justify-center gap-1.5 py-8"
  >
    <Spinner className="size-3" />
    <span className="text-xs text-muted-foreground">Loading more results...</span>
  </div>
));
LoadMoreSentinel.displayName = 'LoadMoreSentinel';

export default function FileManagerDialog({
  open,
  onOpenChange,
  onAssetSelect,
  assetId,
  category,
}: FileManagerDialogProps) {
  const [selectedFolderId, setSelectedFolderId] = useState<string | null>(null);
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(new Set());
  const [showCreateFolderDialog, setShowCreateFolderDialog] = useState(false);
  const [showEditFolderDialog, setShowEditFolderDialog] = useState(false);
  const [editingFolderId, setEditingFolderId] = useState<string | null>(null);
  const [editFolderName, setEditFolderName] = useState('');
  const [editFolderParentId, setEditFolderParentId] = useState<string | null>(null);
  const [showDeleteConfirmDialog, setShowDeleteConfirmDialog] = useState(false);
  const [deletingFolderId, setDeletingFolderId] = useState<string | null>(null);
  const [showDeleteAssetConfirmDialog, setShowDeleteAssetConfirmDialog] = useState(false);
  const [deletingAssetId, setDeletingAssetId] = useState<string | null>(null);
  const [assetUsage, setAssetUsage] = useState<AssetUsageResult | null>(null);
  const [loadingUsage, setLoadingUsage] = useState(false);
  const [showEditAssetDialog, setShowEditAssetDialog] = useState(false);
  const [editingAssetId, setEditingAssetId] = useState<string | null>(null);
  const [editAssetName, setEditAssetName] = useState('');
  const [editAssetFolderId, setEditAssetFolderId] = useState<string | null>(null);
  const [editAssetContent, setEditAssetContent] = useState<string | null>(null);
  const [isCreateSvgMode, setIsCreateSvgMode] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<{ current: number; total: number } | null>(null);
  const [uploadingAssets, setUploadingAssets] = useState<Array<{ id: string; filename: string; file: File }>>([]);
  const [searchQuery, setSearchQuery] = useState('');
  // Selected categories as array (null means 'all')
  const [selectedCategories, setSelectedCategories] = useState<AssetCategory[] | null>(
    () => normalizeCategoryFilter(category ?? null)
  );

  // Update selectedCategories when category prop changes
  useEffect(() => {
    if (category !== undefined) {
      setSelectedCategories(normalizeCategoryFilter(category ?? null));
    }
  }, [category]);
  const [selectedAssetIds, setSelectedAssetIds] = useState<Set<string>>(new Set());
  const [showBulkMoveDialog, setShowBulkMoveDialog] = useState(false);
  const [bulkMoveTargetFolderId, setBulkMoveTargetFolderId] = useState<string | null>(null);
  const [showBulkDeleteConfirmDialog, setShowBulkDeleteConfirmDialog] = useState(false);
  const fileInputRef = React.useRef<HTMLInputElement>(null);

  // Remix Icons state
  const [remixIcons, setRemixIcons] = useState<RemixIcon[]>([]);
  const [remixCategories, setRemixCategories] = useState<RemixIconCategory[]>([]);
  const [remixTotalIcons, setRemixTotalIcons] = useState(0);
  const [remixTotal, setRemixTotal] = useState(0);
  const [isLoadingRemixIcons, setIsLoadingRemixIcons] = useState(false);
  const [hasMoreRemixIcons, setHasMoreRemixIcons] = useState(true);
  const [remixCategory, setRemixCategory] = useState<string | undefined>(undefined);
  const [remixStyle, setRemixStyle] = useState<'fill' | 'line' | undefined>(undefined);
  const remixLoadMoreRef = useRef<HTMLDivElement>(null);

  const isRemixIconsView = selectedFolderId === VIRTUAL_REMIX_ID;

  // Get folders and store actions
  const folders = useAssetsStore((state) => state.folders);
  const setFolders = useAssetsStore((state) => state.setFolders);
  const fetchAssets = useAssetsStore((state) => state.fetchAssets);
  const getAsset = useAssetsStore((state) => state.getAsset);
  const assetsById = useAssetsStore((state) => state.assetsById);
  const addFolder = useAssetsStore((state) => state.addFolder);
  const updateFolder = useAssetsStore((state) => state.updateFolder);
  const deleteFolder = useAssetsStore((state) => state.deleteFolder);
  const batchReorderFolders = useAssetsStore((state) => state.batchReorderFolders);
  const addAsset = useAssetsStore((state) => state.addAsset);
  const updateAsset = useAssetsStore((state) => state.updateAsset);
  const removeAsset = useAssetsStore((state) => state.removeAsset);

  // Pagination state
  const [assets, setAssets] = useState<Asset[]>([]);
  const [isLoadingAssets, setIsLoadingAssets] = useState(false);
  const [hasMoreAssets, setHasMoreAssets] = useState(true);
  const [currentPage, setCurrentPage] = useState(1);
  const [totalAssets, setTotalAssets] = useState(0);
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const loadMoreRef = useRef<HTMLDivElement>(null);
  const ASSETS_PER_PAGE = 50;

  // Refs for stable IntersectionObserver callback (avoids recreating observer on every state change)
  const isLoadingAssetsRef = useRef(false);
  const hasMoreAssetsRef = useRef(true);
  const currentPageRef = useRef(1);

  // Get all descendant folder IDs for a folder (including the folder itself)
  const getAllDescendantFolderIds = useCallback((folderId: string | null): string[] => {
    if (folderId === null) {
      // Root: return all folder IDs plus null for root assets
      return ['root', ...folders.map(f => f.id)];
    }

    const descendants: string[] = [folderId];
    const children = folders.filter(f => f.asset_folder_id === folderId);

    for (const child of children) {
      descendants.push(...getAllDescendantFolderIds(child.id));
    }

    return descendants;
  }, [folders]);

  // Debounce search query
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchQuery);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  // --- Remix Icons fetching ---
  const isLoadingRemixRef = useRef(false);
  const hasMoreRemixRef = useRef(true);
  const remixIconsLengthRef = useRef(0);

  const loadRemixIcons = useCallback(async (offset: number, reset: boolean = false) => {
    if (isLoadingRemixRef.current && !reset) return;
    setIsLoadingRemixIcons(true);
    isLoadingRemixRef.current = true;

    try {
      const result = await fetchRemixIcons({
        search: debouncedSearch.trim() || undefined,
        category: remixCategory,
        style: remixStyle,
        limit: REMIX_ICONS_PER_PAGE,
        offset,
      });

      if (reset || offset === 0) {
        setRemixIcons(result.icons);
        remixIconsLengthRef.current = result.icons.length;
      } else {
        setRemixIcons(prev => {
          const updated = [...prev, ...result.icons];
          remixIconsLengthRef.current = updated.length;
          return updated;
        });
      }

      setRemixTotal(result.total);
      setRemixCategories(result.categories);
      setRemixTotalIcons(result.totalIcons);
      const more = offset + result.icons.length < result.total;
      setHasMoreRemixIcons(more);
      hasMoreRemixRef.current = more;
    } catch (error) {
      console.error('Failed to fetch Remix Icons:', error);
    } finally {
      setIsLoadingRemixIcons(false);
      isLoadingRemixRef.current = false;
    }
  }, [debouncedSearch, remixCategory, remixStyle]);

  // Reset and reload remix icons when search/filters change
  useEffect(() => {
    if (!isRemixIconsView) return;
    setRemixIcons([]);
    remixIconsLengthRef.current = 0;
    setHasMoreRemixIcons(true);
    hasMoreRemixRef.current = true;
    loadRemixIcons(0, true);
  }, [isRemixIconsView, debouncedSearch, remixCategory, remixStyle]); // eslint-disable-line react-hooks/exhaustive-deps

  // Stable ref to loadRemixIcons
  const loadRemixIconsRef = useRef(loadRemixIcons);
  loadRemixIconsRef.current = loadRemixIcons;

  // Infinite scroll for remix icons — recreated when icon count changes
  const remixObserverRef = useRef<IntersectionObserver | null>(null);

  useEffect(() => {
    if (!isRemixIconsView) return;

    remixObserverRef.current = new IntersectionObserver(
      (entries) => {
        if (
          entries[0].isIntersecting &&
          hasMoreRemixRef.current &&
          !isLoadingRemixRef.current
        ) {
          loadRemixIconsRef.current(remixIconsLengthRef.current);
        }
      },
      { rootMargin: '0px 0px 500px 0px' }
    );

    if (remixLoadMoreRef.current) {
      remixObserverRef.current.observe(remixLoadMoreRef.current);
    }

    return () => {
      remixObserverRef.current?.disconnect();
      remixObserverRef.current = null;
    };
  }, [isRemixIconsView, remixIcons.length]);

  // Callback ref for remix sentinel
  const setRemixLoadMoreRef = useCallback((node: HTMLDivElement | null) => {
    if (remixLoadMoreRef.current && remixObserverRef.current) {
      remixObserverRef.current.unobserve(remixLoadMoreRef.current);
    }
    remixLoadMoreRef.current = node;
    if (node && remixObserverRef.current) {
      remixObserverRef.current.observe(node);
    }
  }, []);

  /** Open the Create SVG dialog pre-filled with a Remix Icon */
  const handleRemixIconClick = useCallback((icon: RemixIcon) => {
    setIsCreateSvgMode(true);
    setEditingAssetId(null);
    setEditAssetName(icon.name);
    setEditAssetFolderId(null);
    setEditAssetContent(icon.svg);
    setShowEditAssetDialog(true);
  }, []);

  // Load assets when folder, search, or category changes
  const loadAssets = useCallback(async (page: number, reset: boolean = false) => {
    if (isLoadingAssetsRef.current && !reset) return;

    setIsLoadingAssets(true);
    isLoadingAssetsRef.current = true;

    try {
      // Build folder IDs for search (include descendants)
      let folderIds: string[] | undefined;
      let folderId: string | null | undefined;

      if (debouncedSearch.trim()) {
        // Search mode: include current folder and all descendants
        folderIds = getAllDescendantFolderIds(selectedFolderId);
      } else {
        // Normal mode: only current folder
        folderId = selectedFolderId;
      }

      let currentFetchPage = page;
      let hasMore = true;

      // When category filtering is active, pages may yield zero matching results.
      // Keep fetching subsequent pages until we find matches or the server is exhausted.
      let isFirstPage = reset || page === 1;

      while (hasMore) {
        const result = await fetchAssets({
          folderId,
          folderIds,
          search: debouncedSearch.trim() || undefined,
          page: currentFetchPage,
          limit: ASSETS_PER_PAGE,
        });

        hasMore = result.hasMore;

        // Filter by category client-side (since category is UI-specific)
        let filteredAssets = result.assets;
        if (selectedCategories !== null) {
          filteredAssets = result.assets.filter((asset) =>
            matchesCategoryFilter(asset.mime_type, selectedCategories)
          );
        }

        if (isFirstPage) {
          setAssets(filteredAssets);
          isFirstPage = false;
        } else if (filteredAssets.length > 0) {
          setAssets(prev => {
            const existingIds = new Set(prev.map(a => a.id));
            const newAssets = filteredAssets.filter(a => !existingIds.has(a.id));
            return [...prev, ...newAssets];
          });
        }

        setTotalAssets(result.total);
        setHasMoreAssets(hasMore);
        hasMoreAssetsRef.current = hasMore;
        setCurrentPage(currentFetchPage);
        currentPageRef.current = currentFetchPage;

        // Stop if we found matching results or the server has no more
        if (filteredAssets.length > 0 || !hasMore) break;

        currentFetchPage++;
      }
    } catch (error) {
      console.error('Failed to load assets:', error);
    } finally {
      setIsLoadingAssets(false);
      isLoadingAssetsRef.current = false;
    }
  }, [fetchAssets, selectedFolderId, debouncedSearch, selectedCategories, getAllDescendantFolderIds]);

  // Reset and reload when folder, search, or category changes (skip for virtual folders)
  useEffect(() => {
    if (isVirtualFolder(selectedFolderId)) return;
    setAssets([]);
    setCurrentPage(1);
    currentPageRef.current = 1;
    setHasMoreAssets(true);
    hasMoreAssetsRef.current = true;
    loadAssets(1, true);
  }, [selectedFolderId, debouncedSearch, selectedCategories]); // eslint-disable-line react-hooks/exhaustive-deps

  // Stable ref to loadAssets so the observer callback never goes stale
  const loadAssetsRef = useRef(loadAssets);
  loadAssetsRef.current = loadAssets;

  // Infinite scroll observer — recreated when currentPage changes so it re-evaluates
  // sentinel visibility after each load. Ref-based guards prevent double-firing.
  const assetsObserverRef = useRef<IntersectionObserver | null>(null);

  useEffect(() => {
    if (isVirtualFolder(selectedFolderId)) return;

    assetsObserverRef.current = new IntersectionObserver(
      (entries) => {
        if (
          entries[0].isIntersecting &&
          hasMoreAssetsRef.current &&
          !isLoadingAssetsRef.current
        ) {
          loadAssetsRef.current(currentPageRef.current + 1);
        }
      },
      { rootMargin: '0px 0px 300px 0px' }
    );

    if (loadMoreRef.current) {
      assetsObserverRef.current.observe(loadMoreRef.current);
    }

    return () => {
      assetsObserverRef.current?.disconnect();
      assetsObserverRef.current = null;
    };
  }, [selectedFolderId, currentPage]);

  // Callback ref for the sentinel: observe/unobserve as it mounts/unmounts
  const setLoadMoreRef = useCallback((node: HTMLDivElement | null) => {
    // Unobserve the previous node
    if (loadMoreRef.current && assetsObserverRef.current) {
      assetsObserverRef.current.unobserve(loadMoreRef.current);
    }
    loadMoreRef.current = node;
    // Observe the new node
    if (node && assetsObserverRef.current) {
      assetsObserverRef.current.observe(node);
    }
  }, []);

  // Get uploading assets for the current folder
  const currentUploadingAssets = useMemo(() => {
    return uploadingAssets;
  }, [uploadingAssets]);

  // Get child folders for the selected folder
  const childFolders = useMemo(() => {
    return folders.filter((folder) => folder.asset_folder_id === selectedFolderId);
  }, [folders, selectedFolderId]);

  // Calculate asset counts for each folder from currently loaded assets
  // Note: This only shows counts from loaded assets, not total counts
  const folderAssetCounts = useMemo(() => {
    const counts: Record<string, number> = {};

    // Count assets per folder from cache
    Object.values(assetsById).forEach((asset) => {
      const folderId = asset.asset_folder_id || 'root';
      counts[folderId] = (counts[folderId] || 0) + 1;
    });

    return counts;
  }, [assetsById]);

  // Build flattened folder tree with virtual "All Files" root
  const flattenedFolders = useMemo(() => {
    const virtualRoot: FlattenedAssetFolderNode = {
      id: 'root',
      data: {
        id: 'root',
        asset_folder_id: null,
        name: 'All files',
        depth: 0,
        order: 0,
        is_published: false,
        created_at: '',
        updated_at: '',
        deleted_at: null,
      },
      depth: 0,
      parentId: null,
      index: 0,
    };

    // If root is collapsed, only show the root
    if (collapsedIds.has('root')) {
      return [virtualRoot];
    }

    // Flatten actual folders starting at depth 1
    const actualFolders = flattenAssetFolderTree(folders, null, collapsedIds, 1);

    return [virtualRoot, ...actualFolders];
  }, [folders, collapsedIds]);

  const handleToggle = (id: string) => {
    setCollapsedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  // Auto-expand node callback for drag and drop
  const handleAutoExpandNode = useCallback((nodeId: string) => {
    setCollapsedIds((prev) => {
      const next = new Set(prev);
      next.delete(nodeId);
      return next;
    });
  }, []);

  // Drag and drop using the reusable hook
  const {
    activeId,
    overId,
    dropPosition,
    isDropNotAllowed,
    sensors,
    handleDragStart,
    handleDragOver,
    handleDragEnd,
    handleDragCancel,
  } = useTreeDragDrop({
    flattenedNodes: flattenedFolders.filter(n => n.id !== 'root'), // Exclude virtual root
    canDrag: (node) => node.id !== 'root',
    canDrop: (activeNode, overNode, position, targetParentId) => {
      // Can't drop on virtual root
      if (overNode && overNode.id === 'root') return false;

      // Can't drop folder into its own descendant
      if (overNode) {
        return !isDescendantAssetFolder(overNode.id, activeNode.id, folders);
      }

      return true;
    },
    onRebuild: (activeNode, newParentId, newOrder) => {
      return rebuildAssetFolderTree(
        flattenedFolders.filter(n => n.id !== 'root'),
        activeNode.id,
        newParentId,
        newOrder
      );
    },
    onReorder: async (updatedFolders) => {
      try {
        await batchReorderFolders(updatedFolders);
      } catch (error) {
        console.error('Failed to reorder folders:', error);
      }
    },
    onAutoExpandNode: handleAutoExpandNode,
  });

  // Calculate depth of a folder by traversing up the tree (database depth, 0 for root)
  const calculateFolderDepth = (folderId: string | null): number => {
    if (!folderId) return 0;
    const folder = folders.find(f => f.id === folderId);
    if (!folder || !folder.asset_folder_id) return 0;
    return 1 + calculateFolderDepth(folder.asset_folder_id);
  };

  // Clear selection when folder changes or dialog closes
  useEffect(() => {
    if (!open) {
      setSelectedAssetIds(new Set());
    }
  }, [open]);

  useEffect(() => {
    setSelectedAssetIds(new Set());
  }, [selectedFolderId]);

  // Navigate to the asset's folder only once per open session, so manual
  // folder navigation isn't reset when the asset cache (assetsById) updates
  const hasNavigatedToAssetRef = useRef(false);

  useEffect(() => {
    if (!open) {
      hasNavigatedToAssetRef.current = false;
    }
  }, [open]);

  // When dialog opens with an assetId, navigate to that asset's folder
  useEffect(() => {
    if (open && assetId && !hasNavigatedToAssetRef.current) {
      const asset = assetsById[assetId] || getAsset(assetId);
      if (asset) {
        hasNavigatedToAssetRef.current = true;
        const assetFolderId = asset.asset_folder_id || null;

        // Set the folder as selected
        setSelectedFolderId(assetFolderId);

        // Expand all parent folders to show the asset's folder
        if (assetFolderId) {
          const expandParentFolders = (folderId: string | null) => {
            if (!folderId) return;

            const folder = folders.find(f => f.id === folderId);
            if (folder) {
              // Expand this folder
              setCollapsedIds((prev) => {
                const next = new Set(prev);
                next.delete(folderId);
                return next;
              });

              // Recursively expand parent folders
              if (folder.asset_folder_id) {
                expandParentFolders(folder.asset_folder_id);
              }
            }
          };

          expandParentFolders(assetFolderId);
        }
      }
    }
  }, [open, assetId, assetsById, getAsset, folders]);

  // Build breadcrumb path from root to selected folder
  const breadcrumbPath = useMemo(() => {
    const path: Array<{ id: string | null; name: string }> = [
      { id: null, name: 'All files' }
    ];

    if (selectedFolderId) {
      const buildPath = (folderId: string): void => {
        const folder = folders.find(f => f.id === folderId);
        if (folder) {
          if (folder.asset_folder_id) {
            buildPath(folder.asset_folder_id);
          }
          path.push({ id: folder.id, name: folder.name });
        }
      };

      buildPath(selectedFolderId);
    }

    return path;
  }, [selectedFolderId, folders]);

  // Build full path for a folder (for select dropdown)
  const buildFolderPath = useCallback((folderId: string | null): string => {
    if (!folderId) return 'All files';

    const pathParts: string[] = [];
    let currentId: string | null = folderId;

    while (currentId) {
      const folder = folders.find(f => f.id === currentId);
      if (!folder) break;
      pathParts.unshift(folder.name);
      currentId = folder.asset_folder_id;
    }

    return `All files / ${pathParts.join(' / ')}`;
  }, [folders]);

  // Create new folder
  const handleCreateFolder = async (folderName: string, parentFolderId: string | null) => {
    try {
      const depth = parentFolderId ? calculateFolderDepth(parentFolderId) + 1 : 0;
      const order = folders.filter(f => f.asset_folder_id === parentFolderId).length;

      const response = await assetFoldersApi.create({
        name: folderName,
        asset_folder_id: parentFolderId,
        depth,
        order,
        is_published: false,
      });

      if (response.error) {
        console.error('Failed to create folder:', response.error);
        return;
      }

      if (response.data) {
        addFolder(response.data);

        // Auto-expand parent folder so the new child is visible
        if (parentFolderId) {
          setCollapsedIds((prev) => {
            const next = new Set(prev);
            next.delete(parentFolderId);
            return next;
          });
        } else {
          // If creating at root, auto-expand root
          setCollapsedIds((prev) => {
            const next = new Set(prev);
            next.delete('root');
            return next;
          });
        }
      }
    } catch (error) {
      console.error('Failed to create folder:', error);
    }
  };

  // Show delete confirmation
  const handleDeleteFolder = (id: string) => {
    setDeletingFolderId(id);
    setShowDeleteConfirmDialog(true);
  };

  // Get all descendant folder IDs recursively (for UI calculations only)
  const getDescendantFolderIds = (folderId: string): string[] => {
    const children = folders.filter(f => f.asset_folder_id === folderId);
    const descendants: string[] = children.map(c => c.id);

    for (const child of children) {
      descendants.push(...getDescendantFolderIds(child.id));
    }

    return descendants;
  };

  // Confirm delete folder
  const handleConfirmDeleteFolder = async () => {
    if (!deletingFolderId) return;

    try {
      // Get the parent folder of the folder being deleted before deletion
      const folderBeingDeleted = folders.find(f => f.id === deletingFolderId);
      const parentFolderId = folderBeingDeleted?.asset_folder_id || null;

      // Delete folder via store (handles all cascading logic)
      const deletedFolderIds = await deleteFolder(deletingFolderId);

      // If deleted folder or its descendants were selected, select the parent folder
      if (selectedFolderId && deletedFolderIds.includes(selectedFolderId)) {
        setSelectedFolderId(parentFolderId);
      }

      setDeletingFolderId(null);
    } catch (error) {
      console.error('Failed to delete folder:', error);
    }
  };

  // Start editing folder
  const handleEditFolder = (id: string) => {
    const folder = folders.find(f => f.id === id);
    if (folder) {
      setEditingFolderId(id);
      setEditFolderName(folder.name);
      setEditFolderParentId(folder.asset_folder_id);
      setShowEditFolderDialog(true);
    }
  };

  // Confirm folder edit
  const handleConfirmEdit = async (newName: string, newParentFolderId: string | null) => {
    if (!editingFolderId) return;

    try {
      const folder = folders.find(f => f.id === editingFolderId);
      const updateData: { name: string; asset_folder_id?: string | null; depth?: number } = {
        name: newName,
      };

      // If parent folder changed, update it and recalculate depth
      if (newParentFolderId !== folder?.asset_folder_id) {
        updateData.asset_folder_id = newParentFolderId;
        updateData.depth = newParentFolderId ? calculateFolderDepth(newParentFolderId) + 1 : 0;
      }

      const response = await assetFoldersApi.update(editingFolderId, updateData);

      if (response.error) {
        console.error('Failed to update folder:', response.error);
        return;
      }

      if (response.data) {
        updateFolder(editingFolderId, response.data);
        setEditingFolderId(null);
        setEditFolderName('');
        setEditFolderParentId(null);

        // Auto-expand new parent folder if parent changed
        if (newParentFolderId && newParentFolderId !== folder?.asset_folder_id) {
          setCollapsedIds((prev) => {
            const next = new Set(prev);
            next.delete(newParentFolderId);
            return next;
          });
        }
      }
    } catch (error) {
      console.error('Failed to update folder:', error);
    }
  };

  // Show delete asset confirmation
  const handleDeleteAsset = async (id: string) => {
    setDeletingAssetId(id);
    setAssetUsage(null);
    setLoadingUsage(true);
    setShowDeleteAssetConfirmDialog(true);

    // Fetch usage in background
    try {
      const response = await assetsApi.getUsage(id);
      if (response.data && !response.error) {
        setAssetUsage(response.data as AssetUsageResult);
      }
    } catch (error) {
      console.error('Failed to fetch asset usage:', error);
    } finally {
      setLoadingUsage(false);
    }
  };

  // Confirm delete asset
  const handleConfirmDeleteAsset = async () => {
    if (!deletingAssetId) return;

    // Save asset for rollback if needed
    const assetToDelete = assetsById[deletingAssetId] || assets.find((a) => a.id === deletingAssetId);
    if (!assetToDelete) return;

    try {
      // Optimistically remove from store and local state
      removeAsset(deletingAssetId);
      setAssets(prev => prev.filter(a => a.id !== deletingAssetId));
      setDeletingAssetId(null);

      // Make API call
      const response = await assetsApi.delete(deletingAssetId);

      if (response.error) {
        console.error('Failed to delete asset:', response.error);
        // Rollback: add asset back to store and local state
        addAsset(assetToDelete);
        setAssets(prev => [assetToDelete, ...prev]);
        return;
      }

      // Sync affected entities and create versions
      const responseData = response.data as {
        success: boolean;
        cleanup?: {
          affectedPages?: AffectedPageEntity[];
          affectedComponents?: AffectedComponentEntity[];
        };
      } | undefined;

      if (responseData?.cleanup) {
        await syncAffectedEntitiesAfterAssetDelete(responseData.cleanup);
      }
    } catch (error) {
      console.error('Failed to delete asset:', error);
      // Rollback: add asset back to store and local state
      addAsset(assetToDelete);
      setAssets(prev => [assetToDelete, ...prev]);
    }
  };

  /**
   * Sync affected pages/components and create undo versions after asset deletion
   */
  const syncAffectedEntitiesAfterAssetDelete = async (cleanup: {
    affectedPages?: AffectedPageEntity[];
    affectedComponents?: AffectedComponentEntity[];
  }) => {
    const { affectedPages = [], affectedComponents = [] } = cleanup;

    if (affectedPages.length === 0 && affectedComponents.length === 0) {
      return;
    }

    // Import version tracking utilities
    const { recordVersionViaApi, initializeVersionTracking } = await import('@/lib/version-tracking');

    // Get stores
    const pagesStore = usePagesStore.getState();
    const componentsStore = useComponentsStore.getState();

    // Sync affected pages
    for (const entity of affectedPages) {
      // Sync local draft if it exists
      const draft = pagesStore.draftsByPageId[entity.pageId];
      if (draft) {
        pagesStore.setDraftLayers(entity.pageId, entity.newLayers);
      }

      // Initialize version tracking with previous state, then record new version
      initializeVersionTracking('page_layers', entity.pageId, entity.previousLayers);
      await recordVersionViaApi('page_layers', entity.pageId, entity.newLayers);
    }

    // Sync affected components
    for (const entity of affectedComponents) {
      // Update component in store
      const component = componentsStore.components.find(c => c.id === entity.componentId);
      if (component) {
        // Update the components array directly
        componentsStore.setComponents(
          componentsStore.components.map(c =>
            c.id === entity.componentId ? { ...c, layers: entity.newLayers } : c
          )
        );

        // Update the primary variant draft if a draft exists. Cleanup
        // currently runs against the legacy `layers` field, which mirrors
        // variants[0] — so we replace that variant's working copy.
        const variantDrafts = componentsStore.componentDrafts[entity.componentId];
        if (variantDrafts) {
          const primaryVariantId = component.variants && component.variants.length > 0
            ? component.variants[0].id
            : Object.keys(variantDrafts)[0];
          if (primaryVariantId) {
            componentsStore.updateComponentDraft(entity.componentId, primaryVariantId, entity.newLayers);
          }
        }
      }

      // Initialize version tracking with previous state, then record new version
      initializeVersionTracking('component', entity.componentId, entity.previousLayers);
      await recordVersionViaApi('component', entity.componentId, entity.newLayers);
    }
  };

  // Bulk delete assets
  const handleBulkDelete = async () => {
    if (selectedAssetIds.size === 0) return;

    const idsToDelete = Array.from(selectedAssetIds);

    // Save assets for rollback
    const assetsToDelete = idsToDelete.map((id) => {
      const asset = assetsById[id] || assets.find((a) => a.id === id);
      return { id, asset };
    }).filter((item) => item.asset) as Array<{ id: string; asset: Asset }>;

    if (assetsToDelete.length === 0) return;

    try {
      // Optimistically remove from store and local state
      assetsToDelete.forEach(({ id }) => {
        removeAsset(id);
      });
      setAssets(prev => prev.filter(a => !idsToDelete.includes(a.id)));

      // Clear selection
      setSelectedAssetIds(new Set());

      // Make bulk API call
      const response = await assetsApi.bulkDelete(idsToDelete);

      if (response.error) {
        console.error('Failed to delete assets:', response.error);
        // Rollback: add all assets back to store and local state
        assetsToDelete.forEach(({ asset }) => {
          addAsset(asset);
        });
        setAssets(prev => [...assetsToDelete.map(({ asset }) => asset), ...prev]);
        toast.error('Failed to delete assets', {
          description: response.error,
        });
        return;
      }

      if (response.data) {
        const { success, failed, cleanup } = response.data as {
          success: string[];
          failed: string[];
          cleanup?: {
            affectedPages?: AffectedPageEntity[];
            affectedComponents?: AffectedComponentEntity[];
          };
        };

        // Rollback failed deletions
        if (failed.length > 0) {
          const failedAssets: Asset[] = [];
          failed.forEach((id) => {
            const item = assetsToDelete.find((a) => a.id === id);
            if (item) {
              addAsset(item.asset);
              failedAssets.push(item.asset);
            }
          });
          // Re-add failed assets to local state
          if (failedAssets.length > 0) {
            setAssets(prev => [...failedAssets, ...prev]);
          }
        }

        if (failed.length > 0) {
          toast.error('Some assets could not be deleted', {
            description: `${success.length} deleted, ${failed.length} failed`,
          });
        }

        // Sync affected entities and create versions
        if (cleanup) {
          await syncAffectedEntitiesAfterAssetDelete(cleanup);
        }
      }
    } catch (error) {
      console.error('Failed to delete assets:', error);
      // Rollback: add all assets back to store and local state
      assetsToDelete.forEach(({ asset }) => {
        addAsset(asset);
      });
      setAssets(prev => [...assetsToDelete.map(({ asset }) => asset), ...prev]);
      toast.error('Failed to delete assets');
    }
  };

  // Bulk move assets
  const handleBulkMove = async (targetFolderId: string | null) => {
    if (selectedAssetIds.size === 0) return;

    const idsToMove = Array.from(selectedAssetIds);

    // Save original folder IDs for rollback
    const assetsToMove = idsToMove.map((id) => {
      const asset = assetsById[id] || assets.find((a) => a.id === id);
      return { id, asset, originalFolderId: asset?.asset_folder_id };
    }).filter((item) => item.asset) as Array<{ id: string; asset: Asset; originalFolderId: string | null | undefined }>;

    if (assetsToMove.length === 0) return;

    try {
      // Optimistically update in store
      assetsToMove.forEach(({ id }) => {
        updateAsset(id, { asset_folder_id: targetFolderId });
      });

      // Remove moved assets from local list if they no longer belong in current folder
      const movedIds = new Set(idsToMove);
      setAssets(prev => prev.filter(a => !movedIds.has(a.id)));

      // Clear selection
      setSelectedAssetIds(new Set());
      setShowBulkMoveDialog(false);

      // Make bulk API call
      const response = await assetsApi.bulkMove(idsToMove, targetFolderId);

      if (response.error) {
        console.error('Failed to move assets:', response.error);
        // Rollback: restore original folders and re-add to local list
        assetsToMove.forEach(({ id, originalFolderId }) => {
          updateAsset(id, { asset_folder_id: originalFolderId });
        });
        setAssets(prev => [...assetsToMove.map(({ asset }) => asset), ...prev]);
        toast.error('Failed to move assets', {
          description: response.error,
        });
        return;
      }

      if (response.data) {
        const { success, failed } = response.data;

        // Rollback failed moves and re-add to local list
        if (failed.length > 0) {
          const failedAssets: Asset[] = [];
          failed.forEach((id) => {
            const item = assetsToMove.find((a) => a.id === id);
            if (item) {
              updateAsset(id, { asset_folder_id: item.originalFolderId });
              failedAssets.push(item.asset);
            }
          });
          if (failedAssets.length > 0) {
            setAssets(prev => [...failedAssets, ...prev]);
          }
        }

        if (failed.length > 0) {
          toast.error('Some assets could not be moved', {
            description: `${success.length} moved, ${failed.length} failed`,
          });
        }
      }
    } catch (error) {
      console.error('Failed to move assets:', error);
      // Rollback: restore original folders and re-add to local list
      assetsToMove.forEach(({ id, originalFolderId }) => {
        updateAsset(id, { asset_folder_id: originalFolderId });
      });
      setAssets(prev => [...assetsToMove.map(({ asset }) => asset), ...prev]);
      toast.error('Failed to move assets');
    }
  };

  const handlePreviewAsset = (url: string) => {
    window.open(url, '_blank', 'noopener,noreferrer');
  };

  // Start creating SVG
  const handleCreateSvg = () => {
    setIsCreateSvgMode(true);
    setEditingAssetId(null);
    setEditAssetName('');
    setEditAssetFolderId(isVirtualFolder(selectedFolderId) ? null : selectedFolderId);
    setEditAssetContent('');
    setShowEditAssetDialog(true);
  };

  // Start editing asset
  const handleEditAsset = (id: string) => {
    setIsCreateSvgMode(false);
    const asset = assetsById[id] || assets.find(a => a.id === id);
    if (asset) {
      setEditingAssetId(id);
      setEditAssetName(asset.filename);
      setEditAssetFolderId(asset.asset_folder_id || null);
      setEditAssetContent(asset.content || null);
      setShowEditAssetDialog(true);
    }
  };

  // Create SVG asset
  const handleCreateSvgAsset = async (name: string, folderId: string | null, content: string) => {
    if (!name.trim() || !content.trim()) return;

    try {
      const response = await assetsApi.create({
        filename: name,
        content,
        asset_folder_id: folderId,
        source: 'file-manager',
      });

      if (response.error) {
        toast.error('Unable to create SVG icon', {
          description: response.error,
        });
        return;
      }

      if (response.data) {
        const newAsset = response.data;
        addAsset(newAsset);
        // Add to local assets if in the same folder (avoid duplicates)
        if (newAsset.asset_folder_id === selectedFolderId ||
            (newAsset.asset_folder_id === null && selectedFolderId === null)) {
          setAssets(prev => {
            if (prev.some(a => a.id === newAsset.id)) return prev;
            return [newAsset, ...prev];
          });
          setTotalAssets(prev => prev + 1);
        }
      }

      setShowEditAssetDialog(false);
      setEditAssetName('');
      setEditAssetFolderId(null);
      setEditAssetContent(null);
      setIsCreateSvgMode(false);
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : 'Failed to create SVG asset';
      toast.error('Unable to create SVG icon', {
        description: errorMessage,
      });
    }
  };

  // Confirm asset edit
  const handleConfirmEditAsset = async (newName: string, newFolderId: string | null, newContent?: string | null) => {
    if (isCreateSvgMode) {
      await handleCreateSvgAsset(newName, newFolderId, newContent || '');
      return;
    }

    if (!editingAssetId || !newName.trim()) return;

    // Save original asset for rollback
    const originalAsset = assetsById[editingAssetId] || assets.find(a => a.id === editingAssetId);
    if (!originalAsset) return;

    // Check if folder is changing before try block (needed for rollback in catch)
    const folderChanged = newFolderId !== originalAsset.asset_folder_id;

    try {
      // Build update data
      const updateData: { filename?: string; asset_folder_id?: string | null; content?: string | null } = {};
      if (newName !== originalAsset.filename) {
        updateData.filename = newName;
      }
      if (folderChanged) {
        updateData.asset_folder_id = newFolderId;
      }
      if (newContent !== undefined && newContent !== originalAsset.content) {
        updateData.content = newContent;
      }

      // Only update if there are changes
      if (Object.keys(updateData).length === 0) {
        setEditingAssetId(null);
        setEditAssetName('');
        setEditAssetFolderId(null);
        setEditAssetContent(null);
        return;
      }

      // Optimistically update in store
      updateAsset(editingAssetId, updateData);

      // Remove from local list if folder changed (asset no longer belongs here)
      if (folderChanged) {
        setAssets(prev => prev.filter(a => a.id !== editingAssetId));
      }

      setEditingAssetId(null);
      setEditAssetName('');
      setEditAssetFolderId(null);
      setEditAssetContent(null);

      // Make API call (server will clean SVG content and save it)
      const response = await assetsApi.update(editingAssetId, updateData);

      if (response.error) {
        // Rollback: restore original values
        updateAsset(editingAssetId, originalAsset);
        if (folderChanged) {
          setAssets(prev => [originalAsset, ...prev]);
        }
        toast.error('Unable to update asset', {
          description: response.error,
        });
        return;
      }

      if (response.data) {
        // Update with server response to ensure consistency
        updateAsset(editingAssetId, response.data);
      }
    } catch (error) {
      // Rollback on error
      updateAsset(editingAssetId, originalAsset);
      if (folderChanged) {
        setAssets(prev => [originalAsset, ...prev]);
      }
      const errorMessage = error instanceof Error ? error.message : 'Failed to update asset';
      toast.error('Unable to update asset', {
        description: errorMessage,
      });
    }
  };

  // Handle file upload button click
  const handleUploadClick = () => {
    fileInputRef.current?.click();
  };

  // Selection handlers
  const handleAssetSelect = (assetId: string, selected: boolean) => {
    setSelectedAssetIds((prev) => {
      const next = new Set(prev);
      if (selected) {
        next.add(assetId);
      } else {
        next.delete(assetId);
      }
      return next;
    });
  };

  const handleSelectAll = () => {
    if (selectedAssetIds.size === assets.length) {
      setSelectedAssetIds(new Set());
    } else {
      setSelectedAssetIds(new Set(assets.map((asset) => asset.id)));
    }
  };

  const handleClearSelection = () => {
    setSelectedAssetIds(new Set());
  };

  // Handle file selection
  const handleFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = event.target.files;
    if (!files || files.length === 0) return;

    setIsUploading(true);
    setUploadProgress({ current: 0, total: files.length });

    // Create temporary uploading assets
    const tempAssets = Array.from(files).map((file) => ({
      id: `temp-${Math.random().toString(36).substr(2, 9)}`,
      filename: file.name,
      file,
    }));
    setUploadingAssets(tempAssets);

    try {
      const uploadPromises = tempAssets.map(async (tempAsset) => {
        try {
          const asset = await uploadFileApi(
            tempAsset.file,
            'file-manager',
            null,
            undefined,
            selectedFolderId
          );

          if (asset) {
            addAsset(asset);
            // Add to local assets list (avoid duplicates)
            setAssets(prev => {
              if (prev.some(a => a.id === asset.id)) return prev;
              return [asset, ...prev];
            });
            setTotalAssets(prev => prev + 1);
            setUploadProgress((prev) => prev ? { ...prev, current: prev.current + 1 } : null);

            // Remove the temp asset once real asset is added
            setUploadingAssets((prev) => prev.filter((temp) => temp.id !== tempAsset.id));
          }
        } catch (error) {
          console.error(`Failed to upload ${tempAsset.filename}:`, error);
          toast.error(`Unable to upload ${tempAsset.filename}`, {
            description: error instanceof Error ? error.message : 'Failed to upload file',
          });
          // Remove the temp asset on error too
          setUploadingAssets((prev) => prev.filter((temp) => temp.id !== tempAsset.id));
        }
      });

      await Promise.all(uploadPromises);
    } catch (error) {
      console.error('Failed to upload files:', error);
    } finally {
      setIsUploading(false);
      setUploadProgress(null);
      setUploadingAssets([]);
      // Reset file input
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      onDragStart={handleDragStart}
      onDragOver={handleDragOver}
      onDragEnd={handleDragEnd}
      onDragCancel={handleDragCancel}
    >
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent
          width="1200px"
          className="h-[80vh]"
          aria-describedby={undefined}
        >
          <DialogHeader className="-mt-8.75">
            <DialogTitle className="sr-only">File Manager</DialogTitle>

            <div className="flex items-center justify-between gap-2 pr-7 -ml-2.5">
              <div className="flex items-center gap-2 flex-1">
                <div className="flex-1">
                  <InputGroup>
                    <InputGroupAddon>
                      <Icon name="search" className="size-3" />
                    </InputGroupAddon>

                    <InputGroupInput
                      placeholder="Search..."
                      autoFocus={false}
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      autoComplete="off"
                    />

                    {searchQuery.trim() && (
                      <InputGroupAddon align="inline-end">
                        <button
                          onClick={() => setSearchQuery('')}
                          className="size-6 transition-opacity flex items-center justify-center cursor-pointer rounded-sm hover:bg-secondary/80"
                          aria-label="Clear search"
                        >
                          <Icon name="x" className="size-3" />
                        </button>
                      </InputGroupAddon>
                    )}
                  </InputGroup>
                </div>

                {/* Category filter multi-select */}
                <Popover modal>
                  <PopoverTrigger asChild>
                    <Button
                      variant="secondary"
                      size="sm"
                      className="w-35 justify-between gap-1 font-normal"
                    >
                      <span className="flex items-center gap-1.5 truncate">
                        {selectedCategories === null || selectedCategories.length === 0 ? (
                          <>
                            <Icon name="layers" className="size-3 shrink-0 text-muted-foreground" />
                            <span className="truncate">All types</span>
                          </>
                        ) : (
                          <>
                            {selectedCategories.map((c) => {
                              const opt = FILE_MANAGER_CATEGORY_OPTIONS.find((o) => o.id === c);
                              return opt ? (
                                <Icon
                                  key={c}
                                  name={opt.icon}
                                  className="size-3 shrink-0 text-muted-foreground"
                                />
                              ) : null;
                            })}
                            <span className="truncate">
                              {selectedCategories
                                .map((c) => FILE_MANAGER_CATEGORY_OPTIONS.find((o) => o.id === c)?.label)
                                .filter(Boolean)
                                .join(', ')}
                            </span>
                          </>
                        )}
                      </span>
                      <Icon name="chevronDown" className="size-2.5 opacity-50 shrink-0" />
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent className="min-w-35 w-auto p-1" align="start">
                    <div className="flex flex-col">
                      <label
                        className={cn(
                          'flex items-center gap-2 rounded-md px-2 py-1.5 text-xs cursor-pointer hover:bg-accent',
                          selectedCategories === null && 'bg-accent'
                        )}
                      >
                        <Checkbox
                          checked={selectedCategories === null}
                          onCheckedChange={(checked) => {
                            if (checked) setSelectedCategories(null);
                          }}
                        />
                        <Icon name="layers" className="size-3 text-muted-foreground" />
                        All types
                      </label>
                      {FILE_MANAGER_CATEGORY_OPTIONS.map(({ id, label, icon }) => {
                        // Only show checked if explicitly selected (not when "All" is selected)
                        const checked = selectedCategories !== null && selectedCategories.includes(id);
                        return (
                          <label
                            key={id}
                            className="flex items-center gap-2 rounded-md px-2 py-1.5 text-xs cursor-pointer hover:bg-accent"
                          >
                            <Checkbox
                              checked={checked}
                              onCheckedChange={(c) => {
                                setSelectedCategories((prev) => {
                                  if (prev === null) {
                                    // Was "All", now select only this category
                                    return [id];
                                  }
                                  if (c) {
                                    return prev.includes(id) ? prev : [...prev, id];
                                  }
                                  const next = prev.filter((x) => x !== id);
                                  return next.length === 0 ? null : next;
                                });
                              }}
                            />
                            <Icon name={icon} className="size-3 text-muted-foreground" />
                            {label}
                          </label>
                        );
                      })}
                    </div>
                  </PopoverContent>
                </Popover>

                <Separator orientation="vertical" className="h-7! shrink-0 mx-0.5" />
              </div>

              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={handleCreateSvg}
                >
                  <Icon name="icon" />
                  SVG
                </Button>
                <Button
                  size="sm"
                  onClick={handleUploadClick}
                  disabled={isUploading}
                >
                  <Icon name="upload" />
                  Upload
                </Button>
              </div>

              {/* Hidden file input */}
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept={getAcceptString()}
                onChange={handleFileChange}
                className="hidden"
              />
            </div>
          </DialogHeader>

          <div className="flex-1 flex -my-6 -mx-6 overflow-hidden">
            {/* Folder Sidebar */}
            <div className="w-64 border-r h-full overflow-y-auto px-4">
              <header className="py-5 flex justify-between">
                <span className="font-medium">File manager</span>
                <div className="-my-1">
                  <Button
                    size="xs"
                    variant="secondary"
                    onClick={() => {
                      // Expand selected folder when creating a child
                      if (selectedFolderId) {
                        setCollapsedIds((prev) => {
                          const next = new Set(prev);
                          next.delete(selectedFolderId);
                          return next;
                        });
                      } else {
                        // Expand root if creating at root level
                        setCollapsedIds((prev) => {
                          const next = new Set(prev);
                          next.delete('root');
                          return next;
                        });
                      }
                      setShowCreateFolderDialog(true);
                    }}
                  >
                    <Icon name="plus" />
                  </Button>
                </div>
              </header>
              <div className="space-y-0">
                {flattenedFolders.map((folder) => {
                  // Virtual root gets special treatment
                  if (folder.id === 'root') {
                    const hasRootChildren = folders.some(f => f.asset_folder_id === null);
                    const isRootCollapsed = collapsedIds.has('root');

                    return (
                      <div
                        key="root"
                        className={cn(
                          'group relative flex items-center h-8 outline-none focus:outline-none rounded-lg cursor-pointer select-none',
                          'hover:bg-secondary/50',
                          selectedFolderId === null && 'bg-primary text-primary-foreground hover:bg-primary',
                          selectedFolderId !== null && 'text-secondary-foreground/80 dark:text-muted-foreground'
                        )}
                        style={{ paddingLeft: '8px' }}
                        onClick={() => setSelectedFolderId(null)}
                      >
                        {/* Expand/Collapse Button */}
                        {hasRootChildren ? (
                          <div
                            onClick={(e) => {
                              e.stopPropagation();
                              handleToggle('root');
                            }}
                            className={cn(
                              'w-4 h-4 flex items-center justify-center shrink-0 cursor-pointer',
                              isRootCollapsed ? '' : 'rotate-90'
                            )}
                          >
                            <Icon name="chevronRight" className={cn('size-2.5 opacity-50', selectedFolderId === null && 'opacity-80')} />
                          </div>
                        ) : (
                          <div className="w-4 h-4 shrink-0 flex items-center justify-center">
                            <div className={cn('ml-px w-1.5 h-px bg-white opacity-0', selectedFolderId === null && 'opacity-0')} />
                          </div>
                        )}

                        {/* Folder Icon */}
                        <Icon
                          name="folder"
                          className={`size-3 ml-1 mr-2 ${selectedFolderId === null ? 'opacity-90' : 'opacity-50'}`}
                        />

                        {/* Label */}
                        <span className="grow text-xs font-medium overflow-hidden text-ellipsis whitespace-nowrap pointer-events-none">
                          All files
                        </span>

                        {/* Asset Count - shown when not hovering */}
                        {(folderAssetCounts['root'] || 0) > 0 && (
                          <span
                            className={cn(
                              'text-xs mr-3 pointer-events-none shrink-0 group-hover:opacity-0',
                              selectedFolderId === null ? 'opacity-70' : 'opacity-40'
                            )}
                          >
                            {folderAssetCounts['root'] || 0}
                          </span>
                        )}
                      </div>
                    );
                  }

                  return (
                    <FolderRow
                      key={folder.id}
                      node={folder}
                      isSelected={folder.id === selectedFolderId}
                      hasChildren={hasChildFolders(folder.id, folders)}
                      isCollapsed={collapsedIds.has(folder.id)}
                      isOver={folder.id === overId}
                      isDragging={folder.id === activeId}
                      isDragActive={activeId !== null}
                      dropPosition={folder.id === overId ? dropPosition : null}
                      assetCount={folderAssetCounts[folder.id] || 0}
                      onSelect={setSelectedFolderId}
                      onToggle={handleToggle}
                      onDelete={handleDeleteFolder}
                      onEdit={handleEditFolder}
                    />
                  );
                })}

                {/* Virtual Libraries tree: Libraries > Icons > Remix */}
                <div className="mt-4">
                  {/* Libraries */}
                  {(() => {
                    const isLibrariesCollapsed = collapsedIds.has(VIRTUAL_LIBRARIES_ID);
                    const isLibrariesSelected = selectedFolderId === VIRTUAL_LIBRARIES_ID;

                    return (
                      <>
                        <div
                          className={cn(
                            'group relative flex items-center h-8 outline-none focus:outline-none rounded-lg cursor-pointer select-none',
                            'hover:bg-secondary/50',
                            isLibrariesSelected && 'bg-primary text-primary-foreground hover:bg-primary',
                            !isLibrariesSelected && 'text-secondary-foreground/80 dark:text-muted-foreground'
                          )}
                          style={{ paddingLeft: '8px' }}
                          onClick={() => {
                            setSelectedFolderId(VIRTUAL_LIBRARIES_ID);
                            setCollapsedIds(prev => {
                              const next = new Set(prev);
                              next.delete(VIRTUAL_LIBRARIES_ID);
                              return next;
                            });
                          }}
                        >
                          <div
                            onClick={(e) => {
                              e.stopPropagation();
                              handleToggle(VIRTUAL_LIBRARIES_ID);
                            }}
                            className={cn(
                              'w-4 h-4 flex items-center justify-center shrink-0 cursor-pointer',
                              isLibrariesCollapsed ? '' : 'rotate-90'
                            )}
                          >
                            <Icon name="chevronRight" className={cn('size-2.5 opacity-50', isLibrariesSelected && 'opacity-80')} />
                          </div>
                          <Icon
                            name="layers"
                            className={`size-3 ml-1 mr-2 ${isLibrariesSelected ? 'opacity-90' : 'opacity-50'}`}
                          />
                          <span className="grow text-xs font-medium overflow-hidden text-ellipsis whitespace-nowrap pointer-events-none">
                            Libraries
                          </span>
                        </div>

                        {/* Icons (child of Libraries) */}
                        {!isLibrariesCollapsed && (() => {
                          const isIconsCollapsed = collapsedIds.has(VIRTUAL_ICONS_ID);
                          const isIconsSelected = selectedFolderId === VIRTUAL_ICONS_ID;

                          return (
                            <>
                              <div
                                className={cn(
                                  'group relative flex items-center h-8 outline-none focus:outline-none rounded-lg cursor-pointer select-none',
                                  'hover:bg-secondary/50',
                                  isIconsSelected && 'bg-primary text-primary-foreground hover:bg-primary',
                                  !isIconsSelected && 'text-secondary-foreground/80 dark:text-muted-foreground'
                                )}
                                style={{ paddingLeft: '22px' }}
                                onClick={() => {
                                  setSelectedFolderId(VIRTUAL_ICONS_ID);
                                  setCollapsedIds(prev => {
                                    const next = new Set(prev);
                                    next.delete(VIRTUAL_ICONS_ID);
                                    return next;
                                  });
                                }}
                              >
                                {/* Vertical connector */}
                                <div className={cn('absolute z-10 top-0 bottom-0 w-px', isIconsSelected ? 'bg-white/30' : 'bg-white/10')} style={{ left: '16px' }} />

                                <div
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleToggle(VIRTUAL_ICONS_ID);
                                  }}
                                  className={cn(
                                    'w-4 h-4 flex items-center justify-center shrink-0 cursor-pointer',
                                    isIconsCollapsed ? '' : 'rotate-90'
                                  )}
                                >
                                  <Icon name="chevronRight" className={cn('size-2.5 opacity-50', isIconsSelected && 'opacity-80')} />
                                </div>
                                <Icon
                                  name="folder"
                                  className={`size-3 ml-1 mr-2 ${isIconsSelected ? 'opacity-90' : 'opacity-50'}`}
                                />
                                <span className="grow text-xs font-medium overflow-hidden text-ellipsis whitespace-nowrap pointer-events-none">
                                  Icons
                                </span>
                              </div>

                              {/* Remix (child of Icons) */}
                              {!isIconsCollapsed && (() => {
                                return (
                                  <div
                                    className={cn(
                                      'group relative flex items-center h-8 outline-none focus:outline-none rounded-lg cursor-pointer select-none',
                                      'hover:bg-secondary/50',
                                      isRemixIconsView && 'bg-primary text-primary-foreground hover:bg-primary',
                                      !isRemixIconsView && 'text-secondary-foreground/80 dark:text-muted-foreground'
                                    )}
                                    style={{ paddingLeft: '36px' }}
                                    onClick={() => setSelectedFolderId(VIRTUAL_REMIX_ID)}
                                  >
                                    {/* Vertical connectors */}
                                    <div className={cn('absolute z-10 top-0 bottom-0 w-px', isRemixIconsView ? 'bg-white/30' : 'bg-white/10')} style={{ left: '16px' }} />
                                    <div className={cn('absolute z-10 top-0 bottom-0 w-px', isRemixIconsView ? 'bg-white/30' : 'bg-white/10')} style={{ left: '30px' }} />

                                    <div className="w-4 h-4 shrink-0 flex items-center justify-center">
                                      <div className={cn('ml-px w-1.5 h-px bg-white opacity-0')} />
                                    </div>
                                    <Icon
                                      name="folder"
                                      className={`size-3 ml-1 mr-2 ${isRemixIconsView ? 'opacity-90' : 'opacity-50'}`}
                                    />
                                    <span className="grow text-xs font-medium overflow-hidden text-ellipsis whitespace-nowrap pointer-events-none">
                                      Remix
                                    </span>
                                    {remixTotalIcons > 0 && (
                                      <span
                                        className={cn(
                                          'text-xs mr-3 pointer-events-none shrink-0',
                                          isRemixIconsView ? 'opacity-70' : 'opacity-40'
                                        )}
                                      >
                                        {remixTotalIcons.toLocaleString()}
                                      </span>
                                    )}
                                  </div>
                                );
                              })()}
                            </>
                          );
                        })()}
                      </>
                    );
                  })()}
                </div>
              </div>
            </div>

            {/* File Grid */}
            <div className="flex-1 px-6 pb-5 overflow-y-auto flex flex-col">
              {selectedFolderId === VIRTUAL_LIBRARIES_ID ? (
                <>
                  <FileGridHeader>
                    <span className="text-xs text-foreground font-medium">Libraries</span>
                  </FileGridHeader>
                  <div className="grid grid-cols-[repeat(auto-fill,minmax(110px,1fr))] gap-4">
                    <FileGridItem
                      id={VIRTUAL_ICONS_ID}
                      name="Icons"
                      type="folder"
                      onClick={() => {
                        setSelectedFolderId(VIRTUAL_ICONS_ID);
                        setCollapsedIds(prev => {
                          const next = new Set(prev);
                          next.delete(VIRTUAL_LIBRARIES_ID);
                          next.delete(VIRTUAL_ICONS_ID);
                          return next;
                        });
                      }}
                    />
                  </div>
                </>
              ) : selectedFolderId === VIRTUAL_ICONS_ID ? (
                <>
                  <FileGridHeader>
                    <div className="flex items-center gap-1 text-xs text-muted-foreground">
                      <button
                        onClick={() => setSelectedFolderId(VIRTUAL_LIBRARIES_ID)}
                        className="hover:text-foreground transition-colors cursor-pointer"
                      >
                        Libraries
                      </button>
                      <Icon name="chevronRight" className="size-2.5 opacity-50" />
                      <span className="text-foreground font-medium">Icons</span>
                    </div>
                  </FileGridHeader>
                  <div className="grid grid-cols-[repeat(auto-fill,minmax(110px,1fr))] gap-4">
                    <FileGridItem
                      id={VIRTUAL_REMIX_ID}
                      name="Remix"
                      type="folder"
                      onClick={() => {
                        setSelectedFolderId(VIRTUAL_REMIX_ID);
                        setCollapsedIds(prev => {
                          const next = new Set(prev);
                          next.delete(VIRTUAL_LIBRARIES_ID);
                          next.delete(VIRTUAL_ICONS_ID);
                          return next;
                        });
                      }}
                    />
                  </div>
                </>
              ) : isRemixIconsView ? (
                <>
                  {/* Remix Icons header */}
                  <FileGridHeader isSticky>
                    <div className="flex items-center gap-1 text-xs text-muted-foreground">
                      <button
                        onClick={() => setSelectedFolderId(VIRTUAL_LIBRARIES_ID)}
                        className="hover:text-foreground transition-colors cursor-pointer"
                      >
                        Libraries
                      </button>
                      <Icon name="chevronRight" className="size-2.5 opacity-50" />
                      <button
                        onClick={() => setSelectedFolderId(VIRTUAL_ICONS_ID)}
                        className="hover:text-foreground transition-colors cursor-pointer"
                      >
                        Icons
                      </button>
                      <Icon name="chevronRight" className="size-2.5 opacity-50" />
                      <span className="text-foreground font-medium">Remix</span>
                      {debouncedSearch.trim() && (
                        <>
                          <Icon name="chevronRight" className="size-2.5 opacity-50" />
                          <span className="text-muted-foreground font-medium">
                            &quot;{debouncedSearch}&quot;
                          </span>
                        </>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      {remixTotal > 0 && (
                        <span className="text-xs text-muted-foreground">
                          {remixIcons.length === remixTotal
                            ? `${remixTotal.toLocaleString()} icons`
                            : `${remixIcons.length.toLocaleString()} of ${remixTotal.toLocaleString()} icons`}
                        </span>
                      )}

                      {/* Category filter (hidden for now) */}
                      {/*}
                      <Select
                        value={remixCategory || '__all__'}
                        onValueChange={(value) => setRemixCategory(value === '__all__' ? undefined : value)}
                      >
                        <SelectTrigger className="h-7 text-xs w-32">
                          <SelectValue placeholder="All categories" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="__all__">All categories</SelectItem>
                          {remixCategories.map((cat) => (
                            <SelectItem key={cat.name} value={cat.name}>{cat.name}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      */}

                      {/* Style filter */}
                      <Select
                        value={remixStyle || '__all__'}
                        onValueChange={(value) => setRemixStyle(value === '__all__' ? undefined : value as 'fill' | 'line')}
                      >
                        <SelectTrigger className="h-7 text-xs w-24">
                          <SelectValue placeholder="All styles" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="__all__">All styles</SelectItem>
                          <SelectItem value="fill">Fill</SelectItem>
                          <SelectItem value="line">Line</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  </FileGridHeader>

                  {/* Remix Icons grid */}
                  {isLoadingRemixIcons && remixIcons.length === 0 ? (
                    <div className="flex-1 flex items-center justify-center">
                      <Spinner />
                    </div>
                  ) : remixIcons.length === 0 ? (
                    <div className="flex-1 flex flex-col">
                      <div className="flex-1 w-full flex-col flex gap-1 items-center justify-center">
                        <div>No icons found</div>
                        <div className="text-muted-foreground">
                          Try a different search or filter
                        </div>
                      </div>
                      <div className="flex-1" />
                    </div>
                  ) : (
                    <div className="grid grid-cols-[repeat(auto-fill,minmax(110px,1fr))] gap-4">
                      {remixIcons.map((icon) => (
                        <div
                          key={`${icon.source}-${icon.name}`}
                          className="flex flex-col gap-1.5 group"
                        >
                          <div
                            className="relative aspect-square bg-secondary/30 rounded-md flex items-center justify-center overflow-hidden hover:bg-secondary/60 cursor-pointer"
                            onClick={() => handleRemixIconClick(icon)}
                          >
                            <div className="absolute inset-0 opacity-10 bg-checkerboard" />
                            <div
                              data-icon
                              className="relative w-full h-full flex items-center justify-center p-5 pointer-events-none text-foreground z-10"
                              dangerouslySetInnerHTML={{ __html: icon.svg }}
                            />
                          </div>
                          <span className="truncate max-w-full text-xs opacity-60 text-center" title={icon.name}>
                            {icon.name}
                          </span>
                        </div>
                      ))}

                      {hasMoreRemixIcons && (
                        <LoadMoreSentinel ref={setRemixLoadMoreRef} />
                      )}
                    </div>
                  )}
                </>
              ) : (
                <>
                  {/* Breadcrumb */}
                  <FileGridHeader isSticky>
                    <div className="flex items-center gap-1 text-xs text-muted-foreground">
                      {searchQuery.trim() ? (
                        <>
                          <span className="text-foreground font-medium">
                            Results for &quot;{searchQuery}&quot;
                          </span>
                          <Icon name="chevronRight" className="size-2.5 opacity-50" />
                          <span className="text-muted-foreground font-medium">
                            {assets.length} {assets.length === 1 ? 'file' : 'files'}
                          </span>
                        </>
                      ) : (
                        <>
                          {breadcrumbPath.map((item, index) => (
                            <React.Fragment key={item.id || 'root'}>
                              <button
                                onClick={() => setSelectedFolderId(item.id)}
                                className={cn(
                                  'hover:text-foreground transition-colors',
                                  index === breadcrumbPath.length - 1 ? 'text-foreground font-medium' : 'cursor-pointer'
                                )}
                              >
                                {item.name}
                              </button>
                              {index < breadcrumbPath.length - 1 && (
                                <Icon name="chevronRight" className="size-2.5 opacity-50" />
                              )}
                            </React.Fragment>
                          ))}
                        </>
                      )}
                    </div>

                    <div className="flex items-center gap-2">
                      {/* Show asset count */}
                      {assets.length > 0 && selectedAssetIds.size === 0 && (
                        <span className="text-xs text-muted-foreground">
                          {assets.length >= totalAssets
                            ? `${assets.length} ${assets.length === 1 ? 'file' : 'files'}`
                            : `${assets.length} of ${totalAssets} files`}
                        </span>
                      )}

                      {selectedAssetIds.size > 0 ? (
                        <>
                          <span className="text-xs text-muted-foreground">
                            {selectedAssetIds.size} selected
                          </span>

                          <Button
                            size="xs"
                            variant="secondary"
                            className="px-2!"
                            onClick={() => {
                              setBulkMoveTargetFolderId(selectedFolderId);
                              setShowBulkMoveDialog(true);
                            }}
                          >
                            <Icon name="folder" />
                            Move
                          </Button>

                          <Button
                            size="xs"
                            variant="destructive"
                            className="px-2!"
                            onClick={() => setShowBulkDeleteConfirmDialog(true)}
                          >
                            <Icon name="trash" />
                            Delete
                          </Button>

                          <Button
                            size="xs"
                            variant="secondary"
                            onClick={handleClearSelection}
                          >
                            Deselect all
                          </Button>
                        </>
                      ) : (
                        <Button
                          size="xs"
                          variant="secondary"
                          onClick={handleSelectAll}
                          disabled={assets.length === 0}
                          className="text-xs"
                        >
                          Select all
                        </Button>
                      )}
                    </div>
                  </FileGridHeader>

                  {/* Loading indicator for initial load - show ONLY this, nothing else */}
                  {isLoadingAssets && assets.length === 0 && currentUploadingAssets.length === 0 ? (
                    <div className="flex-1 flex items-center justify-center">
                      <Spinner />
                    </div>
                  ) : (searchQuery.trim() ? true : childFolders.length === 0) && assets.length === 0 && currentUploadingAssets.length === 0 ? (
                    <div className="flex-1 flex flex-col">
                      <div className="flex-1 w-full flex-col flex gap-1 items-center justify-center">
                        <div>
                          No files found
                        </div>
                        <div className="text-muted-foreground">
                          {searchQuery.trim() || selectedCategories !== null
                            ? 'No files were found using the current filters'
                            : selectedFolderId === null
                              ? 'No files'
                              : 'No folders or assets in this folder'}
                        </div>
                      </div>
                      <div className="flex-1"></div>
                    </div>
                  ) : (
                    <div className="grid grid-cols-[repeat(auto-fill,minmax(110px,1fr))] gap-4">
                      {/* Display child folders (hide when searching) */}
                      {!searchQuery.trim() && childFolders.map((folder) => (
                        <FileGridItem
                          key={folder.id}
                          id={folder.id}
                          name={folder.name}
                          type="folder"
                          onClick={() => {
                            setSelectedFolderId(folder.id);
                            // Auto-expand the folder in the tree
                            setCollapsedIds((prev) => {
                              const next = new Set(prev);
                              next.delete(folder.id);
                              return next;
                            });
                          }}
                          onEdit={() => handleEditFolder(folder.id)}
                          onDelete={() => handleDeleteFolder(folder.id)}
                        />
                      ))}

                      {/* Display uploading assets */}
                      {currentUploadingAssets.map((uploadingAsset) => {
                        // Remove file extension from name
                        const nameWithoutExtension = uploadingAsset.filename.replace(/\.[^/.]+$/, '');

                        return (
                          <FileGridItem
                            key={uploadingAsset.id}
                            id={uploadingAsset.id}
                            name={nameWithoutExtension}
                            type="uploading"
                            file={uploadingAsset.file}
                          />
                        );
                      })}

                      {/* Display existing assets */}
                      {assets.map((asset) => (
                        <FileGridItem
                          key={asset.id}
                          id={asset.id}
                          name={asset.filename}
                          type="asset"
                          mimeType={asset.mime_type}
                          imageUrl={asset.public_url}
                          content={asset.content}
                          onClick={() => onAssetSelect?.(asset)}
                          isSelected={selectedAssetIds.has(asset.id)}
                          onSelectChange={(selected) => handleAssetSelect(asset.id, selected)}
                          onPreview={
                            asset.public_url || asset.storage_path
                              ? () => handlePreviewAsset(getAssetProxyUrl(asset) || asset.public_url!)
                              : undefined
                          }
                          onEdit={() => handleEditAsset(asset.id)}
                          onDelete={() => handleDeleteAsset(asset.id)}
                        />
                      ))}

                      {hasMoreAssets && (
                        <LoadMoreSentinel ref={setLoadMoreRef} />
                      )}
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Create Folder Dialog */}
      <AssetFolderDialog
        open={showCreateFolderDialog}
        onOpenChange={setShowCreateFolderDialog}
        onConfirm={handleCreateFolder}
        mode="create"
        initialParentFolderId={isVirtualFolder(selectedFolderId) ? null : selectedFolderId}
        folders={folders}
      />

      {/* Edit Folder Dialog */}
      <AssetFolderDialog
        open={showEditFolderDialog}
        onOpenChange={setShowEditFolderDialog}
        onConfirm={handleConfirmEdit}
        mode="rename"
        initialName={editFolderName}
        initialParentFolderId={editFolderParentId}
        folders={folders}
        currentFolderId={editingFolderId}
      />

      {/* Delete Folder Confirmation Dialog */}
      <ConfirmDialog
        open={showDeleteConfirmDialog}
        onOpenChange={setShowDeleteConfirmDialog}
        title="Delete folder"
        description={(() => {
          if (!deletingFolderId) return 'Are you sure you want to delete this folder?';

          const descendantIds = getDescendantFolderIds(deletingFolderId);
          // Count assets from cache (may not include all assets)
          const assetsCount = Object.values(assetsById).filter(asset =>
            asset.asset_folder_id === deletingFolderId ||
            descendantIds.includes(asset.asset_folder_id || '')
          ).length;

          if (descendantIds.length > 0 || assetsCount > 0) {
            const parts = [];
            if (descendantIds.length > 0) {
              parts.push(`${descendantIds.length} subfolder${descendantIds.length > 1 ? 's' : ''}`);
            }
            if (assetsCount > 0) {
              parts.push(`${assetsCount} asset${assetsCount > 1 ? 's' : ''}`);
            }
            return `Are you sure you want to delete this folder and all its contents (${parts.join(' and ')})? This action cannot be undone.`;
          }

          return 'Are you sure you want to delete this folder? This action cannot be undone.';
        })()}
        confirmLabel="Delete"
        cancelLabel="Cancel"
        confirmVariant="destructive"
        onConfirm={handleConfirmDeleteFolder}
      />

      {/* Delete Asset Confirmation Dialog */}
      <ConfirmDialog
        open={showDeleteAssetConfirmDialog}
        onOpenChange={(open) => {
          setShowDeleteAssetConfirmDialog(open);
          if (!open) {
            setAssetUsage(null);
            setLoadingUsage(false);
          }
        }}
        title="Delete asset"
        confirmLabel="Delete"
        cancelLabel="Cancel"
        confirmVariant="destructive"
        onConfirm={handleConfirmDeleteAsset}
      >
        {loadingUsage ? (
          <span className="flex items-center gap-2">
            <Spinner />
            Checking asset usage...
          </span>
        ) : assetUsage && assetUsage.total > 0 ? (
          <div className="space-y-3">
            <p>
              Deleting{' '}
              <span className="text-foreground">
                {(assetsById[deletingAssetId ?? ''] || assets.find((a) => a.id === deletingAssetId))?.filename ?? 'this asset'}
              </span>{' '}
              will break the asset where it is being used. Are you sure you want to delete it? This action cannot be undone.
              This asset is used in:
            </p>
            <div className="space-y-2 text-muted-foreground">
              {assetUsage.pages.length > 0 && (
                <div>
                  <div className="flex gap-1.5 font-medium text-muted-foreground mb-1">
                    <span className="text-foreground">Pages</span>
                    <span>&mdash;</span>
                    <span>{assetUsage.pages.length} item{assetUsage.pages.length > 1 ? 's' : ''}</span>
                  </div>
                  <ul className="list-disc list-inside space-y-0.5 ml-1">
                    {assetUsage.pages.map((p) => (
                      <li key={p.id}>{p.name}</li>
                    ))}
                  </ul>
                </div>
              )}
              {assetUsage.components.length > 0 && (
                <div>
                  <div className="flex gap-1.5 font-medium text-muted-foreground mb-1">
                    <span className="text-foreground">Components</span>
                    <span>&mdash;</span>
                    <span>{assetUsage.components.length} item{assetUsage.components.length > 1 ? 's' : ''}</span>
                  </div>
                  <ul className="list-disc list-inside space-y-0.5 ml-1">
                    {assetUsage.components.map((c) => (
                      <li key={c.id}>{c.name}</li>
                    ))}
                  </ul>
                </div>
              )}
              {assetUsage.cmsItems.length > 0 && (
                <div>
                  <div className="flex gap-1.5 font-medium text-muted-foreground mb-1">
                    <span className="text-foreground">CMS items</span>
                    <span>&mdash;</span>
                    <span>{assetUsage.cmsItems.length} item{assetUsage.cmsItems.length > 1 ? 's' : ''}</span>
                  </div>
                  <ul className="list-disc list-inside space-y-0.5 ml-1">
                    {assetUsage.cmsItems.map((i) => {
                      const item = i as CmsItemUsageEntry;
                      return (
                        <li key={item.id}>
                          {item.collectionName}: {item.name}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}
              {assetUsage.fieldDefaults.length > 0 && (
                <div>
                  <div className="flex gap-1.5 font-medium text-muted-foreground mb-1">
                    <span className="text-foreground">Field default values</span>
                    <span>&mdash;</span>
                    <span>{assetUsage.fieldDefaults.length} field{assetUsage.fieldDefaults.length > 1 ? 's' : ''}</span>
                  </div>
                  <ul className="list-disc list-inside space-y-0.5 ml-1">
                    {assetUsage.fieldDefaults.map((f) => {
                      const field = f as FieldDefaultUsageEntry;
                      return (
                        <li key={field.id}>
                          Field &quot;{field.name}&quot; in the &quot;{field.collectionName}&quot; collection
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}
            </div>
          </div>
        ) : (
          'Are you sure you want to delete this asset? This action cannot be undone.'
        )}
      </ConfirmDialog>

      {/* Bulk Delete Assets Confirmation Dialog */}
      <ConfirmDialog
        open={showBulkDeleteConfirmDialog}
        onOpenChange={setShowBulkDeleteConfirmDialog}
        title={`Delete ${selectedAssetIds.size} file${selectedAssetIds.size > 1 ? 's' : ''}`}
        description={`Are you sure you want to delete ${selectedAssetIds.size} file${selectedAssetIds.size > 1 ? 's' : ''}? This action cannot be undone.`}
        confirmLabel="Delete"
        cancelLabel="Cancel"
        confirmVariant="destructive"
        onConfirm={() => {
          handleBulkDelete();
          setShowBulkDeleteConfirmDialog(false);
        }}
      />

      {/* Bulk Move Assets Dialog */}
      <Dialog
        open={showBulkMoveDialog}
        onOpenChange={setShowBulkMoveDialog}
      >
        <DialogContent
          width="320px"
          aria-describedby={undefined}
          className="gap-0"
        >
          <DialogHeader>
            <DialogTitle>Move {selectedAssetIds.size} asset{selectedAssetIds.size > 1 ? 's' : ''}</DialogTitle>
          </DialogHeader>

          <div className="flex flex-col gap-4.5 pt-4">
            <div className="flex flex-col gap-2">
              <Label htmlFor="bulk-move-folder">Folder</Label>
              <Select
                value={bulkMoveTargetFolderId || 'root'}
                onValueChange={(value) => setBulkMoveTargetFolderId(value === 'root' ? null : value)}
              >
                <SelectTrigger id="bulk-move-folder">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="root">All files</SelectItem>
                  {folders.map((folder) => (
                    <SelectItem key={folder.id} value={folder.id}>
                      {buildFolderPath(folder.id)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <DialogFooter className="grid grid-cols-2 mt-1">
              <Button
                variant="secondary"
                onClick={() => {
                  setShowBulkMoveDialog(false);
                  setBulkMoveTargetFolderId(null);
                }}
              >
                Cancel
              </Button>
              <Button
                onClick={() => {
                  handleBulkMove(bulkMoveTargetFolderId);
                  setBulkMoveTargetFolderId(null);
                }}
              >
                Move
              </Button>
            </DialogFooter>
          </div>
        </DialogContent>
      </Dialog>

      {/* Edit Asset / Create SVG Dialog */}
      <Dialog
        open={showEditAssetDialog}
        onOpenChange={(open) => {
          setShowEditAssetDialog(open);
          if (!open) {
            // Delay cleanup until after close animation
            setTimeout(() => {
              setEditAssetContent(null);
              setIsCreateSvgMode(false);
            }, 200);
          }
        }}
      >
        <DialogContent
          width="400px" aria-describedby={undefined}
          className="gap-0"
        >
          <DialogHeader>
            <DialogTitle>{isCreateSvgMode ? 'New SVG icon' : 'Edit asset'}</DialogTitle>
          </DialogHeader>

          <div className="flex flex-col gap-4.5 pt-4">
            <div className="flex flex-col gap-2">
              <Label htmlFor="asset-name">File name</Label>
              <Input
                id="asset-name"
                value={editAssetName}
                onChange={(e) => setEditAssetName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !isCreateSvgMode && !editAssetContent) {
                    e.preventDefault();
                    handleConfirmEditAsset(editAssetName, editAssetFolderId, editAssetContent);
                    setShowEditAssetDialog(false);
                  }
                }}
                autoFocus
                autoComplete="off"
              />
            </div>

            <div className="flex flex-col gap-2">
              <Label htmlFor="asset-folder">Folder</Label>
              <Select
                value={editAssetFolderId || 'root'}
                onValueChange={(value) => setEditAssetFolderId(value === 'root' ? null : value)}
              >
                <SelectTrigger id="asset-folder">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="root">All files</SelectItem>
                  {folders.map((folder) => (
                    <SelectItem key={folder.id} value={folder.id}>
                      {buildFolderPath(folder.id)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {(isCreateSvgMode || editAssetContent !== null) && (
              <div className="flex flex-col gap-2">
                <Label htmlFor="svg-code">SVG code</Label>
                <Textarea
                  id="svg-code"
                  value={editAssetContent || ''}
                  onChange={(e) => setEditAssetContent(e.target.value)}
                  className="font-mono text-xs min-h-50 max-h-100"
                  placeholder="<svg>...</svg>"
                  autoComplete="off"
                />
              </div>
            )}

            <DialogFooter className="grid grid-cols-2 mt-1">
              <Button
                variant="secondary"
                onClick={() => setShowEditAssetDialog(false)}
              >
                Cancel
              </Button>
              <Button
                onClick={() => {
                  handleConfirmEditAsset(editAssetName, editAssetFolderId, editAssetContent);
                  setShowEditAssetDialog(false);
                }}
                disabled={!editAssetName.trim() || (isCreateSvgMode && !editAssetContent?.trim())}
              >
                {isCreateSvgMode ? 'Create' : 'Save'}
              </Button>
            </DialogFooter>
          </div>
        </DialogContent>
      </Dialog>

      {/* Drag Overlay - rendered outside Dialog for correct positioning */}
      <DragOverlay dropAnimation={null}>
        {activeId ? (
          <div
            className={cn(
              'flex items-center h-8 rounded-lg px-2 select-none pointer-events-none',
              'bg-primary text-primary-foreground',
              isDropNotAllowed && 'opacity-50'
            )}
          >
            <Icon name="folder" className="size-3 mr-2 opacity-90" />
            <span className="text-xs font-medium">
              {flattenedFolders.find(n => n.id === activeId)?.data.name || 'Folder'}
            </span>
          </div>
        ) : null}
      </DragOverlay>
    </DndContext>
  );
}
