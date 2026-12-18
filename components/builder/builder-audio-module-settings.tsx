"use client";

import { useCallback, useState } from "react";
import type { BuilderTemplateModule } from "@/lib/builder-template";
import { normalizeBuilderAssetUrl } from "@/lib/builder-template";
import { readAdminJson } from "@/lib/admin-fetch";
import { builderAdminFetch } from "@/lib/builder-admin-fetch";
import { BuilderRichTextEditor } from "../builder-rich-text-editor";
import { AUDIO_FORMATS_TEXT, isAudioFile } from "@/lib/media-blob-upload";
import { BuilderGalleryModal } from "./builder-gallery-modal";
import { BuilderSchemaModuleSettings, type BuilderSettingsSchema } from "./builder-settings-schema";

type Props = {
  module: BuilderTemplateModule;
  onUpdateModule: (updater: (current: BuilderTemplateModule) => BuilderTemplateModule) => void;
};

/**
 * Settings for the Audio player (SC-1125): the file (chosen from Media, which
 * opens already showing only sound files), an optional title and an optional
 * rich-text transcript.
 */
const RENDERS_VIA = "AudioModule (builder-audio-module.tsx)";

export function BuilderAudioModuleSettings({ module, onUpdateModule }: Props) {
  const [galleryOpen, setGalleryOpen] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const audioUrl = String(module.settings.audioUrl ?? "");

  const setSetting = useCallback(
    (key: string, value: string) =>
      onUpdateModule((current) => ({ ...current, settings: { ...current.settings, [key]: value } })),
    [onUpdateModule]
  );

  const upload = useCallback(
    async (file: File | null) => {
      if (!file) return;
      if (!isAudioFile(file)) {
        window.alert(`${file.name} is not a sound file we can play. Use ${AUDIO_FORMATS_TEXT}.`);
        return;
      }
      setIsUploading(true);
      try {
        const formData = new FormData();
        formData.append("file", file);
        const response = await builderAdminFetch("/api/admin/media", { method: "POST", body: formData });
        const data = await readAdminJson<{ media?: { path?: string }; error?: string }>(
          response,
          "Failed to upload the audio file."
        );
        if (!data.media?.path) throw new Error(data.error ?? "Failed to upload the audio file.");
        setSetting("audioUrl", normalizeBuilderAssetUrl(data.media.path));
      } catch (error) {
        window.alert(error instanceof Error ? error.message : "Failed to upload the audio file.");
      } finally {
        setIsUploading(false);
      }
    },
    [setSetting]
  );

  const schema: BuilderSettingsSchema = {
    axes: [
      {
        title: "Content",
        strips: [
          [
            {
              key: "audioUrl",
              label: "Audio File",
              width: "full",
              control: "custom",
              bare: true,
              render: () => (
                <>
                  <div className="builder-schema-group-title">Audio file</div>
                  {audioUrl ? (
                    <p className="builder-audio-settings__hint" data-audio-chosen>
                      {audioUrl.split("/").pop()}
                    </p>
                  ) : (
                    <p className="builder-audio-settings__hint">No file chosen yet.</p>
                  )}
                  <div className="builder-audio-settings__actions">
                    <button type="button" className="secondary-button" onClick={() => setGalleryOpen(true)}>
                      {audioUrl ? "Change Audio File" : "Choose Audio File"}
                    </button>
                    {audioUrl ? (
                      <button type="button" className="secondary-button" onClick={() => setSetting("audioUrl", "")}>
                        Remove
                      </button>
                    ) : null}
                  </div>
                  {galleryOpen ? (
                    <BuilderGalleryModal
                      initialKind="audio"
                      isUploading={isUploading}
                      onSelectImage={(path) => {
                        setSetting("audioUrl", normalizeBuilderAssetUrl(path));
                        setGalleryOpen(false);
                      }}
                      onClose={() => setGalleryOpen(false)}
                      onUploadImage={upload}
                    />
                  ) : null}
                </>
              )
            }
          ],
          [
            {
              key: "title",
              label: "Title",
              width: "text-md",
              control: "text",
              fallback: "",
              rendersVia: RENDERS_VIA
            }
          ],
          [
            {
              key: "transcript",
              label: "Transcript",
              width: "full",
              control: "custom",
              bare: true,
              render: () => (
                <div className="builder-audio-settings__transcript">
                  {/* A div, never a label: a label would press the editor's first toolbar button. */}
                  <div className="builder-audio-settings__label">Transcript (optional, shown folded under the player)</div>
                  <BuilderRichTextEditor
                    value={String(module.settings.transcript ?? "")}
                    placeholder="The words spoken in the recording"
                    onChange={(html: string) => setSetting("transcript", html)}
                  />
                </div>
              )
            }
          ]
        ]
      }
    ]
  };

  return (
    <div className="builder-audio-settings">
      <BuilderSchemaModuleSettings schema={schema} module={module} onUpdateModule={onUpdateModule} />
    </div>
  );
}
