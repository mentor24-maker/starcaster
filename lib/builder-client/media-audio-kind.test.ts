import { describe, expect, it } from "vitest";
import { getMediaKind } from "./admin-media-shared";
import { isAudioFile, isVideoFile } from "./media-blob-upload";
import { assetToAdminMediaItem } from "./adapters/use-gallery-media-library";

/** SC-1125: Media used to drop every sound file; it now carries them as kind "audio". */
describe("audio in Media", () => {
  it("knows sound file extensions, and leaves .ogg a video as before", () => {
    expect(getMediaKind(".mp3")).toBe("audio");
    expect(getMediaKind(".M4A")).toBe("audio");
    expect(getMediaKind(".ogg")).toBe("video");
    expect(getMediaKind(".png")).toBe("image");
    expect(getMediaKind(".pdf")).toBeNull();
  });

  it("lists an Audio asset instead of dropping it", () => {
    const item = assetToAdminMediaItem({ assetName: "a.mp3", assetType: "Audio", location: "https://blob.example/a.mp3" } as never);
    expect(item?.kind).toBe("audio");
    const byExtension = assetToAdminMediaItem({ assetName: "b.mp3", location: "https://blob.example/b.mp3" } as never);
    expect(byExtension?.kind).toBe("audio");
  });

  it("sends a sound file to the audio upload and never to the video one", () => {
    expect(isAudioFile({ name: "talk.mp3", type: "audio/mpeg" })).toBe(true);
    expect(isVideoFile({ name: "talk.mp3", type: "audio/mpeg" })).toBe(false);
    expect(isAudioFile({ name: "clip.mp4", type: "video/mp4" })).toBe(false);
    expect(isAudioFile({ name: "clip.ogg", type: "video/ogg" })).toBe(false);
  });
});

describe("audio stays out of other pickers (SC-1125 send-back)", () => {
  it("refuses sound types the server would refuse, and accepts the ones it allows", () => {
    expect(isAudioFile({ name: "a.opus", type: "audio/opus" })).toBe(false);
    expect(isAudioFile({ name: "a.weba", type: "audio/webm" })).toBe(false);
    expect(isAudioFile({ name: "cover.jpg", type: "image/jpeg" })).toBe(false);
    expect(isAudioFile({ name: "a.mp3", type: "audio/mpeg" })).toBe(true);
    expect(isAudioFile({ name: "a.m4a", type: "" })).toBe(true);
  });
});
