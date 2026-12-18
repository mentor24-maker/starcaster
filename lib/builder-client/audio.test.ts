import { describe, expect, it } from "vitest";
import { hasPlayableAudio, readAudioSettings } from "./audio";

describe("readAudioSettings", () => {
  it("reads the file, title and transcript", () => {
    const a = readAudioSettings({ audioUrl: " /a/b.mp3 ", title: " Listen ", transcript: "<p>Hello</p>" });
    expect(a).toEqual({ url: "/a/b.mp3", title: "Listen", transcript: "<p>Hello</p>" });
  });

  it("treats an empty-looking transcript as none", () => {
    expect(readAudioSettings({ audioUrl: "/a.mp3", transcript: "<p>&nbsp;</p>" }).transcript).toBe("");
    expect(readAudioSettings({ audioUrl: "/a.mp3", transcript: "<p><br></p>" }).transcript).toBe("");
  });

  it("copes with settings that are missing", () => {
    expect(readAudioSettings({})).toEqual({ url: "", title: "", transcript: "" });
  });
});

describe("hasPlayableAudio", () => {
  it("is false with no file and true with one", () => {
    expect(hasPlayableAudio(readAudioSettings({ title: "x" }))).toBe(false);
    expect(hasPlayableAudio(readAudioSettings({ audioUrl: "/a.mp3" }))).toBe(true);
  });
});
