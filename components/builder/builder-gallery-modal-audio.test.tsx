// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { AdminMediaItem } from "@/lib/admin-media-shared";
import { DEFAULT_GALLERY_MEDIA_FILTERS } from "@/lib/gallery-media-filters";

/**
 * SC-1125 send-back: sound files belong ONLY in a picker that asks for them,
 * and previewing one must not choose it.
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SONG: AdminMediaItem = { name: "Talk", path: "gallery/talk.mp3", directory: "gallery", kind: "audio", extension: ".mp3" };
const asked: Array<{ includeAudio?: boolean }> = [];

vi.mock("@/lib/use-gallery-media-library", () => ({
  useGalleryMediaLibrary: (options: { includeAudio?: boolean }) => {
    asked.push({ includeAudio: options.includeAudio });
    return {
      media: [SONG], allMedia: [SONG], total: 1, isLoading: false,
      filters: DEFAULT_GALLERY_MEDIA_FILTERS, setFilters: () => {}, loadMedia: () => {},
      clearFilters: () => {}, rangeEnd: 1, canLoadMore: false
    };
  }
}));

const { BuilderGalleryModal } = await import("./builder-gallery-modal");

function open(initialKind: "audio" | "image" | undefined, onSelect: (p: string) => void) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => {
    root.render(<BuilderGalleryModal isUploading={false} initialKind={initialKind} onSelectImage={onSelect} onClose={() => {}} />);
  });
  return root;
}

describe("gallery picker and sound files", () => {
  it("asks for sound files only when opened as an audio picker", () => {
    asked.length = 0;
    open(undefined, () => {});
    open("image", () => {});
    expect(asked.every((a) => a.includeAudio === false)).toBe(true);
    asked.length = 0;
    open("audio", () => {});
    expect(asked.every((a) => a.includeAudio === true)).toBe(true);
  });

  it("pressing play on a recording does not choose it", () => {
    document.body.innerHTML = "";
    const chosen: string[] = [];
    open("audio", (p) => chosen.push(p));
    const player = document.querySelector<HTMLAudioElement>("button.builder-gallery-card audio");
    if (!player) throw new Error("no audio player in the card");
    act(() => { player.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    expect(chosen).toEqual([]);
    const card = document.querySelector<HTMLButtonElement>("button.builder-gallery-card")!;
    act(() => { card.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    expect(chosen).toEqual(["gallery/talk.mp3"]);
  });
});
