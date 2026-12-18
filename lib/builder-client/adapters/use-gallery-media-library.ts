/**
 * Gallery media library hook, backed by GET /api/assets (project-scoped via
 * App.api) with filtering/sorting applied client-side.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  DEFAULT_GALLERY_MEDIA_FILTERS,
  type GalleryMediaFilters
} from '../gallery-media-filters';
import type { AdminMediaItem, AdminMediaKind } from '../admin-media-shared';
import { ADMIN_MEDIA_MANAGER_SOURCE, getMediaKind } from '../admin-media-shared';
import { sortGalleryMediaList, type GalleryMediaListSort } from '../gallery-media-list-sort';
import { normalizeGalleryMediaAspect } from '../gallery-media-aspect';
import { starcasterApi, unwrapEnvelope } from './starcaster-app';
import { registerGalleryMediaThumbnail } from './gallery-media-thumbnail';
import { registerImageRenditions, type ImageRendition } from '../image-renditions';
import { rememberAssetByteSize } from '../background-video-size';

const PAGE_SIZE = 60;

export type GalleryMediaSource = 'project' | 'community';

type StarcasterAsset = {
  id?: number;
  assetName?: string;
  assetType?: string;
  category?: string;
  topic?: string;
  aspect?: string;
  location?: string;
  thumbnailUrl?: string;
  imageWidth?: number;
  imageHeight?: number;
  renditions?: ImageRendition[];
  createdAt?: string;
  /** Bytes. `/api/assets` returns this per row (see lib/assetsStore.js). */
  size?: number;
  source?: string;
};

function extensionFromLocation(location: string): string {
  const clean = location.split(/[?#]/)[0] ?? '';
  const match = clean.match(/(\.[a-z0-9]+)$/i);
  return match ? match[1].toLowerCase() : '';
}

function assetKind(asset: StarcasterAsset, extension: string): AdminMediaKind | null {
  const type = String(asset.assetType ?? '').toLowerCase();
  if (type.includes('video')) return 'video';
  if (type.includes('audio') || type.includes('music')) return 'audio';
  if (type.includes('image') || type.includes('photo')) return 'image';
  return getMediaKind(extension);
}

export function assetToAdminMediaItem(asset: StarcasterAsset): AdminMediaItem | null {
  const location = String(asset.location ?? '').trim();
  if (!location) return null;
  const extension = extensionFromLocation(location);
  const kind = assetKind(asset, extension);
  if (!kind) return null;
  if (asset.thumbnailUrl) registerGalleryMediaThumbnail(location, asset.thumbnailUrl);
  // The builder preview renders the same modules as the live site, so it should
  // pick from the same scaled-down copies rather than pulling every original.
  if (asset.renditions) registerImageRenditions(location, asset.renditions);
  /*
   * The size goes out BOTH ways on purpose, because two different callers ask
   * two different questions.
   *
   * On the item, for the picker's caller: "how big is the file just chosen?"
   * — answered at the click, and written onto the background setting so it
   *   survives the session.
   * In the registry, for a panel holding only a URL: "how big is the video
   *   already on this row?" — the case of every page built before this
   *   shipped, which has no stored size and never will until it is re-picked.
   */
  const size = Number(asset.size || 0) || 0;
  if (size > 0) rememberAssetByteSize(location, size);
  return {
    name: String(asset.assetName ?? '').trim() || location.split('/').pop() || location,
    path: location,
    directory: 'gallery',
    kind,
    extension,
    mediaCategory: String(asset.category ?? '').trim() || undefined,
    mediaType: String(asset.assetType ?? '').trim() || undefined,
    topic: String(asset.topic ?? '').trim() || undefined,
    aspect: asset.aspect ? normalizeGalleryMediaAspect(asset.aspect) : undefined,
    imageWidth: Number(asset.imageWidth || 0) || undefined,
    imageHeight: Number(asset.imageHeight || 0) || undefined,
    createdAt: asset.createdAt || undefined,
    size: size || undefined,
    source: String(asset.source ?? '').trim() || undefined
  };
}

export function matchesFilters(item: AdminMediaItem, filters: GalleryMediaFilters, filename: string): boolean {
  const checks: Array<{ negated: boolean; active: boolean; matches: boolean }> = [
    {
      negated: filters.not.filename,
      active: filename.trim().length > 0,
      matches: item.name.toLowerCase().includes(filename.trim().toLowerCase())
    },
    {
      negated: filters.not.extension,
      active: filters.extension.length > 0,
      matches: item.extension === filters.extension
    },
    {
      negated: filters.not.kind,
      active: filters.kind.length > 0,
      matches: item.kind === filters.kind
    },
    {
      negated: filters.not.mediaCategory,
      active: filters.mediaCategory.length > 0,
      matches: (item.mediaCategory ?? '').toLowerCase() === filters.mediaCategory.toLowerCase()
    },
    {
      negated: filters.not.mediaType,
      active: filters.mediaType.length > 0,
      matches: (item.mediaType ?? '').toLowerCase() === filters.mediaType.toLowerCase()
    },
    {
      negated: filters.not.topic,
      active: filters.topic.length > 0,
      matches: (item.topic ?? '').toLowerCase() === filters.topic.toLowerCase()
    },
    {
      negated: filters.not.aspect,
      active: filters.aspect.length > 0,
      matches: (item.aspect ?? '') === filters.aspect
    },
    {
      negated: false,
      active: filters.mediaManagerOnly,
      matches: item.source === ADMIN_MEDIA_MANAGER_SOURCE
    }
  ];

  return checks.every(({ negated, active, matches }) => {
    if (!active) return true;
    return negated ? !matches : matches;
  });
}

function sortItems(items: AdminMediaItem[], sort: GalleryMediaFilters['sort']): AdminMediaItem[] {
  const sorted = [...items];
  switch (sort) {
    case 'name_desc':
      sorted.sort((a, b) => b.name.localeCompare(a.name));
      break;
    case 'newest':
      sorted.sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? ''));
      break;
    case 'oldest':
      sorted.sort((a, b) => (a.createdAt ?? '').localeCompare(b.createdAt ?? ''));
      break;
    default:
      sorted.sort((a, b) => a.name.localeCompare(b.name));
  }
  return sorted;
}

export function useGalleryMediaLibrary(options?: {
  enabled?: boolean;
  syncOnFirstLoad?: boolean;
  listQueryFilters?: GalleryMediaFilters | null;
  source?: GalleryMediaSource;
  /**
   * List-view column sort. Applied to every matching item before paging, so the
   * first page really is the top of the sort — not just the loaded page reshuffled.
   */
  listSort?: GalleryMediaListSort | null;
  /**
   * Sound files are listed only for a picker that asks for them (SC-1125).
   * Every other picker would otherwise offer an .mp3 as a picture or a
   * background, which saves it as an image address and shows a broken image.
   */
  includeAudio?: boolean;
}) {
  const enabled = options?.enabled ?? true;
  const includeAudio = options?.includeAudio ?? false;
  const source = options?.source ?? 'project';
  // Depend on the primitives, not the object, so a caller passing a fresh
  // object literal each render doesn't re-run the load loop forever.
  const listSortKey = options?.listSort?.key ?? null;
  const listSortDir = options?.listSort?.dir ?? null;
  const [media, setMedia] = useState<AdminMediaItem[]>([]);
  const [allMedia, setAllMedia] = useState<AdminMediaItem[]>([]);
  const [total, setTotal] = useState(0);
  const [isLoading, setIsLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [filters, setFilters] = useState<GalleryMediaFilters>(DEFAULT_GALLERY_MEDIA_FILTERS);
  const [debouncedFilename, setDebouncedFilename] = useState('');
  const mediaRef = useRef<AdminMediaItem[]>([]);
  const allItemsRef = useRef<AdminMediaItem[] | null>(null);

  mediaRef.current = media;

  const loadMedia = useCallback(
    async (loadOptions?: { sync?: boolean; append?: boolean }) => {
      if (!enabled) return;

      setIsLoading(true);
      setLoadError(null);

      try {
        if (!allItemsRef.current || loadOptions?.sync) {
          const body = await starcasterApi(source === 'community' ? '/api/community-assets' : '/api/assets');
          const assets = unwrapEnvelope<StarcasterAsset[]>(body, 'assets') ?? [];
          allItemsRef.current = assets
            .map(assetToAdminMediaItem)
            .filter((item): item is AdminMediaItem => Boolean(item) && (includeAudio || item?.kind !== 'audio'));
          setAllMedia(allItemsRef.current);
        }

        const querySource = options?.listQueryFilters ?? filters;
        const activeFilename = options?.listQueryFilters ? querySource.filename : debouncedFilename;
        const filtered = allItemsRef.current.filter((item) =>
          matchesFilters(item, { ...querySource, not: querySource.not }, activeFilename)
        );
        // A clicked column head wins over the filter bar's Sort dropdown.
        const matching =
          listSortKey && listSortDir
            ? sortGalleryMediaList(filtered, { key: listSortKey, dir: listSortDir })
            : sortItems(filtered, querySource.sort);

        const offset = loadOptions?.append ? mediaRef.current.length : 0;
        const page = source === 'community' ? matching : matching.slice(0, offset + PAGE_SIZE);
        setMedia(page);
        setTotal(matching.length);
      } catch (error) {
        setLoadError(error instanceof Error ? error.message : 'Failed to load media library.');
        if (!loadOptions?.append) {
          setMedia([]);
          setTotal(0);
        }
      } finally {
        setIsLoading(false);
      }
    },
    [debouncedFilename, enabled, filters, includeAudio, listSortDir, listSortKey, options?.listQueryFilters, source]
  );

  useEffect(() => {
    allItemsRef.current = null;
    setMedia([]);
    setAllMedia([]);
    setTotal(0);
  }, [source, includeAudio]);

  useEffect(() => {
    const timeout = window.setTimeout(() => {
      setDebouncedFilename(filters.filename);
    }, 300);

    return () => window.clearTimeout(timeout);
  }, [filters.filename]);

  useEffect(() => {
    if (!enabled) return;
    void loadMedia();
  }, [enabled, loadMedia]);

  function clearFilters() {
    setFilters(DEFAULT_GALLERY_MEDIA_FILTERS);
    setDebouncedFilename('');
  }

  const rangeStart = total === 0 ? 0 : 1;
  const rangeEnd = media.length;
  const canLoadMore = media.length < total;

  return {
    media,
    allMedia,
    total,
    isLoading,
    filters,
    debouncedFilename,
    setFilters,
    loadMedia,
    clearFilters,
    rangeStart,
    rangeEnd,
    canLoadMore,
    loadError
  };
}
