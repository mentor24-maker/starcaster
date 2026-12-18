import type { GalleryMediaAspect } from "@/lib/gallery-media-aspect";

export type AdminMediaKind = "image" | "video" | "audio";

export type AdminMediaItem = {
  name: string;
  path: string;
  directory: "images" | "gallery";
  kind: AdminMediaKind;
  extension: string;
  storageName?: string;
  badge?: boolean;
  mediaCategory?: string;
  mediaType?: string;
  topic?: string;
  aspect?: GalleryMediaAspect;
  imageWidth?: number;
  imageHeight?: number;
  createdAt?: string;
  /**
   * File size in bytes, when the source knows it. Optional because it
   * genuinely is: `/api/assets` carries a size per row, the community library
   * does not, and a row written before sizes were recorded has 0.
   */
  size?: number;
  /** Which surface this file was uploaded through. See lib/assetSource.js. */
  source?: string;
};

/** The one source the gallery can filter on today. */
export const ADMIN_MEDIA_MANAGER_SOURCE = "admin-media-manager";

export const GALLERY_IMAGE_EXTENSIONS = [".png", ".jpg", ".jpeg", ".webp", ".gif", ".svg"] as const;
export const GALLERY_VIDEO_EXTENSIONS = [".mp4", ".mov", ".m4v", ".webm", ".ogg"] as const;
/** Sound files (SC-1125). `.ogg` stays a video extension, as it always was. */
export const GALLERY_AUDIO_EXTENSIONS = [".mp3", ".m4a", ".wav", ".aac", ".flac"] as const;
export const GALLERY_FILTER_EXTENSIONS = [
  ...GALLERY_IMAGE_EXTENSIONS,
  ...GALLERY_VIDEO_EXTENSIONS,
  ...GALLERY_AUDIO_EXTENSIONS
] as const;

const imageExtensions = new Set<string>(GALLERY_IMAGE_EXTENSIONS);
const videoExtensions = new Set<string>(GALLERY_VIDEO_EXTENSIONS);
const audioExtensions = new Set<string>(GALLERY_AUDIO_EXTENSIONS);

export function getMediaKind(extension: string): AdminMediaKind | null {
  const normalized = extension.toLowerCase();
  if (imageExtensions.has(normalized)) return "image";
  if (videoExtensions.has(normalized)) return "video";
  if (audioExtensions.has(normalized)) return "audio";
  return null;
}
