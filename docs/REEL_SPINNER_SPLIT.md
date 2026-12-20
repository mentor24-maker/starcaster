# Reel Spinner split: what moves out of StarCaster

**Status:** a list, nothing more. This document changes no code. It is the one
list the move to Reel Spinner's own repository, Vercel app, Supabase database
and queue works from (ticket SC-1006).

**Read on:** StarCaster `main` at `ba6bc11d` (2026-12-13).

Dane, 2026-12-13: *"I think Reel Spinner needs to be a project in it's own right
with it's own Github repository, Vercel app and Supabase."* and *"We're going to
bit the bullet now. I know this is a standalone application. And it's too much to
cram into Starcaster."*

## The three words used in the Files section

- **`move`**: only Reel Spinner uses the file. It leaves StarCaster.
- **`copy`**: StarCaster keeps using it too, so Reel Spinner takes its own copy.
- **`stay`**: it remains in StarCaster. Most are history (the work log). The
  others are StarCaster files that mention Reel Spinner and need a small edit
  once it is gone; each says which edit.

## Counts

Counts: **204 move**, **7 copy**, **50 stay** (261 files in the Files section), plus **43** files that match the search words but are not Reel Spinner.

The search from the ticket (`git ls-files | grep -i -E "studio|reel|teleprompter|video"`)
prints **257** files. Every one of them is in the Files section or in the "Not
Reel Spinner" table at its end. The section also lists files the search cannot
find because their names do not say "studio" (Zoom intake, the disk keeper, the
Google Drive client, the YouTube sign-in check, the hand-edit list and cutaway
label helpers). **Unclassified: 0.**

**How "the list closes" was checked.** A small script read every `require(...)`,
`import ... from` and `import(...)` with a quoted relative path, starting from
Reel Spinner's own files, and kept following until no new file appeared. It
cannot see a `require` whose path is built at run time (a variable), so none of
that kind is listed here; the move ticket should run the same walk once more
after the files are moved, and fail if anything outside the new repository is
still loaded.

---

## 1. Files


### `move` — only Reel Spinner uses it

**components/studio/** (35)

| File | Note |
|---|---|
| `components/studio/ai-controls.test.tsx` |  |
| `components/studio/ai-controls.tsx` |  |
| `components/studio/ai-cost.test.tsx` |  |
| `components/studio/ai-cost.tsx` |  |
| `components/studio/ai-modes-bar.test.ts` |  |
| `components/studio/ai-modes-bar.tsx` |  |
| `components/studio/ai-pause-bar.switch.test.tsx` |  |
| `components/studio/ai-pause-bar.test.ts` |  |
| `components/studio/ai-pause-bar.tsx` |  |
| `components/studio/daily-limit-bar.test.ts` |  |
| `components/studio/daily-limit-bar.tsx` |  |
| `components/studio/footage-panel.test.tsx` |  |
| `components/studio/footage-panel.tsx` |  |
| `components/studio/hand-edit-view.test.tsx` |  |
| `components/studio/hand-edit-view.tsx` |  |
| `components/studio/moments-view.test.tsx` |  |
| `components/studio/moments-view.tsx` |  |
| `components/studio/pair-lines.test.tsx` |  |
| `components/studio/pair-lines.tsx` |  |
| `components/studio/rough-cuts-view.test.tsx` |  |
| `components/studio/rough-cuts-view.tsx` |  |
| `components/studio/session-script.test.tsx` |  |
| `components/studio/session-script.tsx` |  |
| `components/studio/teleprompter-doc.test.ts` |  |
| `components/studio/teleprompter-doc.ts` |  |
| `components/studio/teleprompter-library.ts` |  |
| `components/studio/teleprompter-panel.test.tsx` |  |
| `components/studio/teleprompter-panel.tsx` |  |
| `components/studio/teleprompter-saved-scripts.test.tsx` |  |
| `components/studio/teleprompter-settings.test.ts` |  |
| `components/studio/teleprompter-settings.ts` |  |
| `components/studio/teleprompter-stage.tsx` |  |
| `components/studio/trim-strength-bar.test.tsx` |  |
| `components/studio/trim-strength-bar.tsx` |  |
| `components/studio/use-reload-on-show.ts` |  |

**docs/** (1)

| File | Note |
|---|---|
| `docs/STUDIO.md` |  |

**docs/SQL/** (16)

| File | Note |
|---|---|
| `docs/SQL/teleprompter_scripts_setup.sql` |  |
| `docs/SQL/video_broll_labels_setup.sql` |  |
| `docs/SQL/video_cut_marks_setup.sql` |  |
| `docs/SQL/video_edit_sound_requests.sql` |  |
| `docs/SQL/video_edits_start_at.sql` |  |
| `docs/SQL/video_hand_edit_renders_setup.sql` |  |
| `docs/SQL/video_hand_edit_youtube_setup.sql` |  |
| `docs/SQL/video_hand_edits_setup.sql` |  |
| `docs/SQL/video_reel_spinner_setup.sql` |  |
| `docs/SQL/video_session_script_link.sql` |  |
| `docs/SQL/video_studio_ai_pause.sql` |  |
| `docs/SQL/video_studio_daily_limit.sql` |  |
| `docs/SQL/video_studio_setup.sql` |  |
| `docs/SQL/video_studio_step_modes.sql` |  |
| `docs/SQL/video_studio_trim_strength.sql` |  |
| `docs/SQL/video_transcripts_setup.sql` |  |

**lib/** (29)

| File | Note |
|---|---|
| `lib/brollLabels.js` |  |
| `lib/diskKeeper.js` | thins Time Machine snapshots to protect Reel Spinner's 50 GB floor |
| `lib/handEditList.js` |  |
| `lib/mediaIntake.js` | Zoom → Studio Inbox, runs on the MacBook |
| `lib/studioBackdropShelf.js` |  |
| `lib/studioBackdropShelf.json` |  |
| `lib/studioDailyLimit.js` |  |
| `lib/studioFootage.js` |  |
| `lib/studioMusicShelf.js` |  |
| `lib/studioMusicShelf.json` |  |
| `lib/studioRecordingCost.js` |  |
| `lib/studioRecordingCostStore.js` |  |
| `lib/studioRoughCuts.js` |  |
| `lib/teleprompterScriptsStore.js` |  |
| `lib/videoAudioPairsStore.js` |  |
| `lib/videoBrollLabelsStore.js` |  |
| `lib/videoCutMarksStore.js` |  |
| `lib/videoEditSoundRequestsStore.js` |  |
| `lib/videoEditStartRequestsStore.js` |  |
| `lib/videoEditsStore.js` |  |
| `lib/videoHandEditsStore.js` |  |
| `lib/videoMomentsStore.js` |  |
| `lib/videoSessionsStore.js` |  |
| `lib/videoSourcesStore.js` |  |
| `lib/videoStudioAiPauseStore.js` |  |
| `lib/videoStudioDailyLimitStore.js` |  |
| `lib/videoStudioStepModesStore.js` |  |
| `lib/videoTranscriptsStore.js` |  |
| `lib/youtubeUploadAccess.js` | only Reel Spinner uses it (plus its test) |

**routes/** (8)

| File | Note |
|---|---|
| `routes/studio.js` |  |
| `routes/studioAiPause.js` |  |
| `routes/studioHandEdits.js` |  |
| `routes/studioMoments.js` |  |
| `routes/studioPairs.js` |  |
| `routes/studioRoughCuts.js` |  |
| `routes/studioSessionScript.js` |  |
| `routes/studioTeleprompterScripts.js` |  |

**scripts/** (19)

| File | Note |
|---|---|
| `scripts/disk_keeper.mjs` | thins Time Machine snapshots to protect Reel Spinner's 50 GB floor |
| `scripts/install_disk_keeper.sh` |  |
| `scripts/install_media_intake.sh` |  |
| `scripts/install_studio_worker.sh` |  |
| `scripts/media_intake.mjs` | Zoom → Studio Inbox, runs on the MacBook |
| `scripts/run_media_intake.sh` |  |
| `scripts/studio_backfill_align.cjs` |  |
| `scripts/studio_backfill_broll_labels.cjs` |  |
| `scripts/studio_backfill_cuts.cjs` |  |
| `scripts/studio_backfill_moments.cjs` |  |
| `scripts/studio_backfill_roughcuts.cjs` |  |
| `scripts/studio_backfill_transcripts.cjs` |  |
| `scripts/studio_build_music_shelf.cjs` |  |
| `scripts/studio_cards.cjs` |  |
| `scripts/studio_retry_blocked.cjs` |  |
| `scripts/studio_youtube_check.cjs` |  |
| `scripts/studio_youtube_copy_preview.cjs` |  |
| `scripts/studio_youtube_login.cjs` |  |
| `scripts/studio_youtube_test_upload.cjs` |  |

**scripts/builder/** (57)

| File | Note |
|---|---|
| `scripts/builder/diskKeeper.test.js` |  |
| `scripts/builder/fakeYoutube.js` |  |
| `scripts/builder/fixtures/studio-alignment/iphone-talking-silencedetect.txt` |  |
| `scripts/builder/fixtures/studio-alignment/iphone-talking.json` |  |
| `scripts/builder/fixtures/studio-alignment/zoom-call-silencedetect.txt` |  |
| `scripts/builder/fixtures/studio-alignment/zoom-call.json` |  |
| `scripts/builder/fixtures/studio-cut-marks/clean.json` |  |
| `scripts/builder/fixtures/studio-cut-marks/silencedetect.txt` |  |
| `scripts/builder/fixtures/studio-cut-marks/verbatim.json` |  |
| `scripts/builder/fixtures/studio-moments/recording.json` |  |
| `scripts/builder/fixtures/studio-moments/reply.txt` |  |
| `scripts/builder/mediaIntake.test.js` |  |
| `scripts/builder/studioAiPause.test.js` |  |
| `scripts/builder/studioAlignPass.test.js` |  |
| `scripts/builder/studioAlignment.test.js` |  |
| `scripts/builder/studioBrollLabelPass.test.js` |  |
| `scripts/builder/studioCards.test.js` |  |
| `scripts/builder/studioCutMarks.test.js` |  |
| `scripts/builder/studioCutMarksPass.test.js` |  |
| `scripts/builder/studioDaemon.test.js` |  |
| `scripts/builder/studioDailyLimit.test.js` |  |
| `scripts/builder/studioDriveWatcher.test.js` |  |
| `scripts/builder/studioEditList.test.js` |  |
| `scripts/builder/studioEvict.test.js` |  |
| `scripts/builder/studioFinalRender.test.js` |  |
| `scripts/builder/studioFootage.test.js` |  |
| `scripts/builder/studioHandEditRender.test.js` |  |
| `scripts/builder/studioHandEditUpload.test.js` |  |
| `scripts/builder/studioIngest.test.js` |  |
| `scripts/builder/studioMoments.test.js` |  |
| `scripts/builder/studioMomentsPass.test.js` |  |
| `scripts/builder/studioMusic.test.js` |  |
| `scripts/builder/studioProbeLanes.test.js` |  |
| `scripts/builder/studioProbePass.test.js` |  |
| `scripts/builder/studioProxy.test.js` |  |
| `scripts/builder/studioProxyPass.test.js` |  |
| `scripts/builder/studioQueue.test.js` |  |
| `scripts/builder/studioQueueClaimer.fixture.js` |  |
| `scripts/builder/studioRecordingCost.test.js` |  |
| `scripts/builder/studioRecut.test.js` |  |
| `scripts/builder/studioRetryBlocked.test.js` |  |
| `scripts/builder/studioRoughCutPass.test.js` |  |
| `scripts/builder/studioRoughCuts.test.js` |  |
| `scripts/builder/studioSaveRetry.test.js` |  |
| `scripts/builder/studioSessionScript.test.js` |  |
| `scripts/builder/studioStepModes.test.js` |  |
| `scripts/builder/studioTranscribePass.test.js` |  |
| `scripts/builder/studioUpload.test.js` |  |
| `scripts/builder/studioWorkerInstaller.test.js` |  |
| `scripts/builder/studioYoutubeCopy.test.js` |  |
| `scripts/builder/teleprompterScriptsStore.test.js` |  |
| `scripts/builder/videoCutMarksStore.test.js` |  |
| `scripts/builder/videoHandEditsStore.test.js` |  |
| `scripts/builder/videoReelSpinnerStores.test.js` |  |
| `scripts/builder/videoStudioCatalog.test.js` |  |
| `scripts/builder/videoTranscriptsStore.test.js` |  |
| `scripts/builder/youtubeUploadAccess.test.js` |  |

**src/css/** (2)

| File | Note |
|---|---|
| `src/css/_studio-footage.css` |  |
| `src/css/_studio-teleprompter.css` |  |

**workers/studio/** (37)

| File | Note |
|---|---|
| `workers/studio/aiPause.js` |  |
| `workers/studio/alignPass.js` |  |
| `workers/studio/alignment.js` |  |
| `workers/studio/brollLabelPass.js` |  |
| `workers/studio/card-template.html` |  |
| `workers/studio/cards.js` |  |
| `workers/studio/cutMarks.js` |  |
| `workers/studio/cutMarksPass.js` |  |
| `workers/studio/daemon.js` |  |
| `workers/studio/dailyLimit.js` |  |
| `workers/studio/drive.js` |  |
| `workers/studio/editList.js` |  |
| `workers/studio/evict.js` |  |
| `workers/studio/finalRender.js` |  |
| `workers/studio/finalRenderPass.js` |  |
| `workers/studio/handEditRender.js` |  |
| `workers/studio/handEditRenderPass.js` |  |
| `workers/studio/handEditUploadPass.js` |  |
| `workers/studio/ingest.js` |  |
| `workers/studio/moments.js` |  |
| `workers/studio/momentsPass.js` |  |
| `workers/studio/music.js` |  |
| `workers/studio/probe.js` |  |
| `workers/studio/probePass.js` |  |
| `workers/studio/proxy.js` |  |
| `workers/studio/proxyPass.js` |  |
| `workers/studio/queue.js` |  |
| `workers/studio/recut.js` |  |
| `workers/studio/recutPass.js` |  |
| `workers/studio/roughCutPass.js` |  |
| `workers/studio/saveRetry.js` |  |
| `workers/studio/stepModes.js` |  |
| `workers/studio/transcribePass.js` |  |
| `workers/studio/uploadPass.js` |  |
| `workers/studio/youtubeCopy.js` |  |
| `workers/studio/youtubeCopyPass.js` |  |
| `workers/studio/youtubeUpload.js` |  |


### `copy` — StarCaster keeps using it too

**docs/SQL/** (1)

| File | Note |
|---|---|
| `docs/SQL/context_entries_used_by.sql` | adds the `used_by` column to `context_entries`, which StarCaster keeps; Reel Spinner needs the same column in its copy of that table |

**lib/** (4)

| File | Note |
|---|---|
| `lib/diskSpaceTicket.js` | `lib/loopNoticeboards.js` and `scripts/doctor_node.mjs` use it |
| `lib/driveSigninTicket.js` | `lib/loopNoticeboards.js` uses it |
| `lib/googleDrive.js` | twelve other StarCaster files use it (Assets, Engage, weekly report, credential check) |
| `lib/reelSpinnerInput.js` | `lib/bookingStore.js` and `lib/bookingRemindersStore.js` load it too (booking keeps it) |

**scripts/builder/** (2)

| File | Note |
|---|---|
| `scripts/builder/diskSpaceTicket.test.js` | tests the copied `diskSpaceTicket.js` |
| `scripts/builder/sqlSchemaFake.js` | used by many non-Reel-Spinner tests (booking, blog, acquire) |


### `stay` — remains in StarCaster

First, files that **stay but must be edited** when Reel Spinner leaves (the "EDIT" rows), then the work-log history.

**(repo root)** (3)

| File | Note |
|---|---|
| `react-entry.js` | EDIT: remove the two imports and the two mounts (`studioFootageReactRoot`, `studioTeleprompterReactRoot`) |
| `.vercelignore` | EDIT: the `workers/studio` exclusion lines (comment at line 4) |
| `package.json` | EDIT: scripts `studio:*`, `media:intake`, `disk-keeper` |

**.github/workflows/** (1)

| File | Note |
|---|---|
| `.github/workflows/ci.yml` | EDIT: the ffmpeg install and `STUDIO_ALLOW_NO_WHISPER` for the Studio media tests (lines 97, 187-207) |

**components/context/** (1)

| File | Note |
|---|---|
| `components/context/context-manager.tsx` | EDIT: shows the "Reel Spinner reads this" switch (from `lib/contextUses.js`) |

**components/observe/** (1)

| File | Note |
|---|---|
| `components/observe/ai-spend-summary.tsx` | EDIT: imports `dollars` from `components/studio/ai-cost` and shows "Reel Spinner by recording"; needs its own copy of `dollars` or the section removed |

**docs/work-log/** (24)

| File | Note |
|---|---|
| `docs/work-log/2026-11-17-reel-alignment.md` | history of what shipped; Reel Spinner starts its own log |
| `docs/work-log/2026-11-17-reel-moments-view.md` | history of what shipped; Reel Spinner starts its own log |
| `docs/work-log/2026-11-17-reel-moments.md` | history of what shipped; Reel Spinner starts its own log |
| `docs/work-log/2026-11-17-reel-spinner-tables.md` | history of what shipped; Reel Spinner starts its own log |
| `docs/work-log/2026-11-17-studio-align-pairs.md` | history of what shipped; Reel Spinner starts its own log |
| `docs/work-log/2026-11-18-reel-edit-list.md` | history of what shipped; Reel Spinner starts its own log |
| `docs/work-log/2026-11-18-reel-music-shelf.md` | history of what shipped; Reel Spinner starts its own log |
| `docs/work-log/2026-11-18-reel-spinner-moments-pass.md` | history of what shipped; Reel Spinner starts its own log |
| `docs/work-log/2026-11-19-reel-spinner-4d-recut.md` | history of what shipped; Reel Spinner starts its own log |
| `docs/work-log/2026-11-19-reel-spinner-cards.md` | history of what shipped; Reel Spinner starts its own log |
| `docs/work-log/2026-11-22-reel-spinner-6c-youtube-upload.md` | history of what shipped; Reel Spinner starts its own log |
| `docs/work-log/2026-11-25-studio-phone-upload-route.md` | history of what shipped; Reel Spinner starts its own log |
| `docs/work-log/2026-11-29-studio-retry-blocked.md` | history of what shipped; Reel Spinner starts its own log |
| `docs/work-log/2026-12-09-reel-cost-per-recording.md` | history of what shipped; Reel Spinner starts its own log |
| `docs/work-log/2026-12-09-reel-daily-cap.md` | history of what shipped; Reel Spinner starts its own log |
| `docs/work-log/2026-12-09-reel-spinner-pause-ai.md` | history of what shipped; Reel Spinner starts its own log |
| `docs/work-log/2026-12-09-studio-manual-steps.md` | history of what shipped; Reel Spinner starts its own log |
| `docs/work-log/2026-12-10-reel-text-model-tiers.md` | history of what shipped; Reel Spinner starts its own log |
| `docs/work-log/2026-12-10-video-editor-text.md` | history of what shipped; Reel Spinner starts its own log |
| `docs/work-log/2026-12-10-video-hand-edits.md` | history of what shipped; Reel Spinner starts its own log |
| `docs/work-log/2026-12-11-reel-trim-strength.md` | history of what shipped; Reel Spinner starts its own log |
| `docs/work-log/2026-12-11-teleprompter-scripts.md` | history of what shipped; Reel Spinner starts its own log |
| `docs/work-log/2026-12-11-teleprompter.md` | history of what shipped; Reel Spinner starts its own log |
| `docs/work-log/2026-12-13-reel-spinner-menu.md` | history of what shipped; Reel Spinner starts its own log |

**lib/** (8)

| File | Note |
|---|---|
| `lib/supabase.js` | EDIT: remove the 14 `video*` / `teleprompterScripts` table-name entries (lines 177-191) |
| `lib/nodeRoles.js` | EDIT: remove the roles `studio-worker`, `disk-keeper` and `media-intake` |
| `lib/aiFeatureGroups.js` | EDIT: the `studio` feature group (id `studio`, label "Studio / Reel Spinner", four job names) moves to Reel Spinner's own settings |
| `lib/aiJobs.js` | EDIT: the `studio-transcribe` job entry |
| `lib/aiUsage.js` | EDIT: comment only: `source_id` / `edit_id` columns kept for Reel Spinner calls |
| `lib/observeStore.js` | EDIT: the "by recording" cost read for Reel Spinner (SC-969) |
| `lib/contextUses.js` | EDIT: the one `reel-spinner` use entry |
| `lib/contextFor.js` | EDIT: no edit; Reel Spinner is its only caller outside tests (`routes/studioMoments.js`, `momentsPass.js`, `youtubeCopyPass.js`) — see Shared modules |

**routes/** (2)

| File | Note |
|---|---|
| `routes/index.js` | EDIT: remove the `studio` require (line 81) and its entry in the routes list (line 195) |
| `routes/observe.js` | EDIT: the `nameRecordings` call into `lib/studioRecordingCostStore` |

**scripts/** (2)

| File | Note |
|---|---|
| `scripts/doctor_node.mjs` | EDIT: the disk-floor check requires `workers/studio/ingest.js` (line 56) |
| `scripts/check_vercel_bundle.cjs` | EDIT: guards `workers/` out of the serverless bundle |

**scripts/builder/** (1)

| File | Note |
|---|---|
| `scripts/builder/vercelIgnore.js` | EDIT: same guard, as a tested function |

**scripts/ui/** (2)

| File | Note |
|---|---|
| `scripts/ui/seed_fixture.mjs` | EDIT: `seedStudioFootage` and the Reel Spinner seed blocks (lines 1766-2010) |
| `scripts/ui/check_screens.mjs` | EDIT: the nine `assetsFootagePage` screen entries (lines 103-128) |

**src/** (1)

| File | Note |
|---|---|
| `src/layout.html` | EDIT: remove the "Reel Spinner" menu entry and its six sub-links (lines 213-223) |

**src/css/** (3)

| File | Note |
|---|---|
| `src/css/main.css` | EDIT: remove the two `@import` lines for `_studio-footage.css` and `_studio-teleprompter.css` |
| `src/css/_variables.css` | EDIT: remove the teleprompter colour variables (comment at line 114) |
| `src/css/_context-manager.css` | EDIT: wording only: a comment about the "Reel Spinner reads this" switch |

**src/pages/** (1)

| File | Note |
|---|---|
| `src/pages/assets.html` | EDIT: remove the two pages `assetsFootagePage` and `assetsTeleprompterPage` (about lines 858-875); the Curation Studio / Creation Studio blocks above them are the video-curation feature, not Reel Spinner |


### Not Reel Spinner (search matched, but they belong to something else)

| Why it is not Reel Spinner | Files |
|---|---|
| Acquire › YouTube downloads (the YouTube media worker), not Reel Spinner | 2 file(s): `components/acquire/youtube-video-acquire-panel.test.ts`, `components/acquire/youtube-video-acquire-panel.tsx` |
| the Builder's video background / video upload blocks | 13 file(s): `components/builder/builder-background-controls-video.test.tsx`, `components/builder/builder-background-video-size-pick.test.tsx`, `components/builder/builder-background-video-size-staleness.test.tsx`, `components/builder/builder-cell-video-upload.test.tsx`, `components/builder/builder-page-details-video-background.test.tsx`, `components/builder/builder-section-video-tint.test.ts`, `components/builder/builder-viewport-shell-video-background.test.tsx`, `lib/builder-client/adapters/builder-admin-fetch-video-upload.test.ts`, `lib/builder-client/background-video-size.test.ts`, `lib/builder-client/background-video-size.ts`, `lib/builder-client/builder-video-background.test.ts`, `lib/builder-client/builder-video-loop-fade.test.ts`, `lib/builder-client/builder-video-overlay-seed.test.ts` |
| Assets › Video "Curation Studio" (a different feature that shares the word Studio) | 2 file(s): `docs/SQL/assets_video_curation_setup.sql`, `public/js/assetsVideo.js` |
| Builder video backgrounds | 1 file(s): `docs/VIDEO_BACKGROUNDS.md` |
| Acquire › YouTube video downloads | 3 file(s): `lib/acquire/YoutubeVideosStore.js`, `scripts/builder/youtubeVideosStoreMerge.test.js`, `supabase/migrations/20260730000001_acquire_youtube_video_media.sql` |
| this document itself (its name contains "reel") | 1 file(s): `docs/REEL_SPINNER_SPLIT.md` |
| stages video for Buffer posts (Engage) | 1 file(s): `lib/bufferVideoStaging.js` |
| Assets: generated-video storage | 1 file(s): `lib/generatedVideoStorage.js` |
| stock illustrations and icons with "video" or "reel" in the name | 19 file(s): `public/images/community_assets/illustrations/freelancer.svg`, `public/images/community_assets/illustrations/group-video.svg`, `public/images/community_assets/illustrations/online-video.svg`, `public/images/community_assets/illustrations/retro-video-game.svg`, `public/images/community_assets/illustrations/tutorial-video.svg`, `public/images/community_assets/illustrations/video-call.svg`, `public/images/community_assets/illustrations/video-files.svg`, `public/images/community_assets/illustrations/video-game-night.svg`, `public/images/community_assets/illustrations/video-games.svg`, `public/images/community_assets/illustrations/video-influencer.svg`, `public/images/community_assets/illustrations/video-streaming.svg`, `public/images/community_assets/illustrations/video-tutorial.svg`, `public/images/community_assets/illustrations/video-upload.svg`, `public/images/community_assets/illustrations/videographer.svg`, `public/images/community_assets/illustrations/watching-reels.svg`, `public/images/community_assets/ui_icons/outline/video-camera-slash.svg`, `public/images/community_assets/ui_icons/outline/video-camera.svg`, `public/images/community_assets/ui_icons/solid/video-camera-slash.svg`, `public/images/community_assets/ui_icons/solid/video-camera.svg` |
---

## 2. Shared modules

StarCaster modules that Reel Spinner's code loads and that are not Reel Spinner's
own. "Loaded by" names a few of Reel Spinner's files (more exist where it says
`+N`). "Others in StarCaster" says who else needs it, which is why none of these
can simply `move`: each one is `copy`, or is replaced by something the new
project writes for itself. That choice belongs to the move tickets.

The walk **closed**: after the last row below, no new module appears. It reads every
`require(` and `import` in each file, including ones inside a function body (a first
pass missed those, and Zoom intake's ticket and digest loads were found on review).

### 2a. The sixteen the ticket named

| Module | Loaded by (Reel Spinner) | Others in StarCaster |
|---|---|---|
| `lib/supabase.js` | 17 stores and routes (`lib/video*Store.js`, `lib/teleprompterScriptsStore.js`, `lib/studioRecordingCostStore.js`, …) | Nearly everything (acquire, blog, booking, builder, CRM, …) |
| `lib/projectScope.js` | the 12 `lib/video*Store.js` stores plus the teleprompter store | Nearly every tenant-scoped store |
| `routes/http.js` | all 8 `routes/studio*.js` files | Every route and many stores (response envelope, sign-in check) |
| `lib/storeInput.js` | `videoAudioPairsStore`, `videoCutMarksStore`, `videoEditsStore`, `videoMomentsStore`, +4 | Outreach, Substack, YouTube and Reddit stores |
| `lib/storeLimit.js` | `teleprompterScriptsStore`, `videoHandEditsStore`, `videoSessionsStore`, `videoSourcesStore`, +1 | Browser view, canon, fonts, project connections, Substack, YouTube, … |
| `lib/nodeRoles.js` | `workers/studio/daemon.js` and 8 more | `nodeHeartbeat`, `nodeBackup`, `nodeProvision`, every Mini job |
| `lib/nodeHeartbeat.js` | `daemon.js`, `momentsPass.js`, `handEditRenderPass.js`, +4 | Loops, throughput, roll call, bus |
| `lib/googleDrive.js` | `routes/studio.js`, `workers/studio/drive.js`, `ingest.js`, +6 | Assets, Engage, weekly report, credential check, Acquire comment post |
| `lib/aiClient.js` | `moments.js`, `recut.js`, `youtubeCopy.js`, `brollLabelPass.js`, +4 | Every AI feature in StarCaster |
| `lib/aiPricing.js` | `lib/studioDailyLimit.js`, `lib/studioRecordingCost.js`, `momentsPass.js` | Observe, Anthropic billing |
| `lib/miniAiLimit.js` | `workers/studio/dailyLimit.js` | `aiClient`, `openclawResponsesClient`, `routes/aiQuota.js` |
| `lib/rateLimiter.js` | `routes/studio.js` | Most routes |
| `lib/contextStore.js` | `workers/studio/cards.js`, `scripts/studio_cards.cjs` | Assets › Context screen (`routes/context.js`, `scripts/context.mjs`) |
| `lib/contextFor.js` | `routes/studioMoments.js`, `momentsPass.js`, `youtubeCopyPass.js` | Nobody else outside tests. Reel Spinner is its only caller. It is generic, though, so it moves with the Context notes decision (section 8) |
| `lib/contextReadout.js` | `workers/studio/cards.js` (and `contextFor.js`) | `scripts/context.mjs` |
| `lib/youtubeUploadAccess.js` | `uploadPass.js`, `handEditUploadPass.js`, `scripts/studio_youtube_check.cjs`, `…test_upload.cjs` | Only its own test. **This one is Reel Spinner's: `move`**, not shared |

### 2b. One level down, and the rest of the way

These are loaded by the modules above (or by each other). Reading `lib/aiClient.js`
and its neighbours added the AI door's whole family.

| Module | Pulled in by | Others in StarCaster |
|---|---|---|
| `lib/nodeProvision.js` | `workers/studio/transcribePass.js` | `doctor_node`, `verify_node_roles`, pulse tests |
| `scripts/builder/taskRepo.js` | `lib/nodeProvision.js` | `scripts/clickup_direct.mjs`, local work reading |
| `lib/config.js` | `lib/supabase.js` | `lib/mailer.js`, `server.js`, settings routes |
| `lib/apiSettings.js` | `lib/supabase.js`, `googleDrive.js`, `aiClient.js` | Dozens (every provider setting) |
| `lib/credentialShape.js` | `lib/apiSettings.js` | its own test |
| `lib/localDataFs.js` | `lib/apiSettings.js`, `lib/authStore.js` | Nearly every store (local JSON fallback) |
| `lib/authStore.js` | `routes/http.js` | Sign-in, projects, invitations, admin routes |
| `lib/aiUsage.js` | `lib/aiClient.js` | `aiKeys`, `openclawResponsesClient` |
| `lib/aiKeys.js` | `lib/aiClient.js` | `routes/settings.js`, `aiModelList` |
| `lib/aiFeatureGroups.js` | `lib/aiClient.js` | AI provider routes and screens |
| `lib/aiProviderSettingsStore.js` | `lib/aiClient.js` | `routes/aiProviders.js`, `routes/settings.js` |
| `lib/aiSpendAlarmStore.js` | `lib/miniAiLimit.js` | `routes/aiQuota.js` |
| `lib/observeStore.js` | `lib/aiUsage.js`, `lib/miniAiLimit.js` | Observe, assets, `routes/index.js` |
| `lib/openclawResponsesClient.js` | `lib/miniAiLimit.js` | Acquire, Engage, credential check |
| `lib/aiJobs.js` | `lib/openclawResponsesClient.js` | `routes/observe.js` |
| `lib/openclawModels.js` | `lib/aiJobs.js` | OpenClaw installer, keys, switch sync |
| `lib/trackerForward.js` | `lib/miniAiLimit.js` | Bug-report forward, inbound email, `routes/aiQuota.js` |
| `scripts/lib/clickup.cjs` | `lib/miniAiLimit.js`, `lib/trackerForward.js` | Every loop script |
| `scripts/lib/clickupCaller.cjs`, `scripts/lib/clickupLedger.cjs`, `scripts/builder/clickupRetry.js` | `scripts/lib/clickup.cjs` | the ticket door |
| `spirality.project.json` | `lib/trackerForward.js` | the whole loop |
| `lib/blobStorage.js` | `lib/contextStore.js` | Assets, fonts, generated video, Context files |
| `lib/contextUses.js`, `lib/contextFileTypes.js` | `lib/contextStore.js`, `lib/contextFor.js`, `lib/contextReadout.js` | Context manager screen |
| `components/observe/ai-spend-summary.tsx`, `components/settings/ai-quota-page.tsx`, `ai-billed-section.tsx`, `ai-spend-alarm-section.tsx`, `mini-ai-limit.tsx` | reached only from the test `components/studio/ai-cost.test.tsx` (it imports `ai-spend-summary`) | Observe and Settings screens |
| `scripts/lib/trackerDoor.cjs` | `scripts/media_intake.mjs` (line 155, inside a function: the Zoom sign-in ticket) | `lib/loopNoticeboards.js`, `lib/diskSpaceTicket.js` callers, `scripts/disk_keeper.mjs`, `scripts/pipeline.mjs`, the loop scripts |
| `lib/pulseDigest.js` | `scripts/media_intake.mjs` (line 156, inside a function) | `lib/loopNoticeboards.js`, `scripts/pulse_publish.mjs` |
| `scripts/builder/pulse.js` | `lib/pulseDigest.js` | the pipeline pulse |
| `scripts/builder/loopStatuses.js` | `scripts/builder/pulse.js` | the loop scripts and the ticket door |
| `lib/unappliedSql.js` | `lib/diskSpaceTicket.js`, `lib/driveSigninTicket.js` (both `copy`) | `scripts/unapplied_sql_watch.mjs`, `lib/busMove.js`, `lib/loopThroughput.js`, `scripts/stale_answer.mjs` |
| `scripts/builder/sqlSchemaFake.js` | 11 Reel Spinner tests | many tests (listed in section 1 as `copy`) |
| `scripts/builder/fakeYoutube.js` | `studioHandEditUpload.test.js` | nobody (listed as `move`) |

**Three things worth deciding early.**
1. `lib/miniAiLimit.js` reaches the ticket tracker (`trackerForward` →
   `scripts/lib/clickup.cjs` → `spirality.project.json`). It posts the daily AI
   limit to the bus. A standalone Reel Spinner either keeps a copy of all of that or
   gets its own notice path.
2. Zoom intake (`scripts/media_intake.mjs`) also reaches the ticket tracker and the
   pulse digest, to keep its sign-in ticket current (`trackerDoor`, `pulseDigest`,
   `pulse`, `loopStatuses`), and the disk and sign-in tickets take their time and
   assignee helpers from `lib/unappliedSql.js`. Same decision as point 1: a copy of
   the tracker door, or Reel Spinner's own notice path.
3. The AI door (`aiClient` and 14 neighbours) is the largest piece Reel Spinner
   shares. It also reads StarCaster's `ai_provider_settings` table (section 3).

---

## 3. Database

All rows are tenant-scoped by `project_id` (and `owner_user_id`), as
everywhere in StarCaster. **No database was read or written** to make this list;
it comes from the SQL files and the store code. Table sizes are a later ticket
in Reel Spinner's own queue.

### 3a. Tables Reel Spinner owns

| Table | Made by | Used by |
|---|---|---|
| `video_sessions` | `docs/SQL/video_studio_setup.sql` (+ column in `docs/SQL/video_session_script_link.sql`) | `lib/videoSessionsStore.js` |
| `video_sources` | `docs/SQL/video_studio_setup.sql` | `lib/videoSourcesStore.js` |
| `video_transcripts` | `docs/SQL/video_transcripts_setup.sql` | `lib/videoTranscriptsStore.js` |
| `video_cut_marks` | `docs/SQL/video_cut_marks_setup.sql` | `lib/videoCutMarksStore.js` |
| `video_moments` | `docs/SQL/video_reel_spinner_setup.sql` | `lib/videoMomentsStore.js` |
| `video_audio_pairs` | `docs/SQL/video_reel_spinner_setup.sql` | `lib/videoAudioPairsStore.js` |
| `video_edits` | `docs/SQL/video_reel_spinner_setup.sql` | `lib/videoEditsStore.js` |
| `video_edit_start_requests` | `docs/SQL/video_edits_start_at.sql` | `lib/videoEditStartRequestsStore.js` |
| `video_edit_sound_requests` | `docs/SQL/video_edit_sound_requests.sql` | `lib/videoEditSoundRequestsStore.js` |
| `video_broll_labels` | `docs/SQL/video_broll_labels_setup.sql` | `lib/videoBrollLabelsStore.js` |
| `video_hand_edits`, `video_hand_edit_versions` | `docs/SQL/video_hand_edits_setup.sql` | `lib/videoHandEditsStore.js` |
| `video_hand_edit_renders` | `docs/SQL/video_hand_edit_renders_setup.sql` (+ YouTube columns in `docs/SQL/video_hand_edit_youtube_setup.sql`) | `lib/videoHandEditsStore.js` |
| `video_studio_ai_pause` | `docs/SQL/video_studio_ai_pause.sql` (+ columns added by `video_studio_daily_limit.sql`, `video_studio_trim_strength.sql`, `video_studio_step_modes.sql`) | `lib/videoStudioAiPauseStore.js`, `videoStudioDailyLimitStore.js`, `videoStudioStepModesStore.js` |
| `video_studio_step_requests` | `docs/SQL/video_studio_step_modes.sql` | `lib/videoStudioStepModesStore.js` |
| `teleprompter_scripts` | `docs/SQL/teleprompter_scripts_setup.sql` | `lib/teleprompterScriptsStore.js` |

Table names are registered in `lib/supabase.js` (lines 177-191), each with an
overriding setting named `SUPABASE_<TABLE>_TABLE`. None of Reel Spinner's tables
is in `supabase/migrations/`; they all come from `docs/SQL/`. The order the files
must run in is in each file's `-- RUN AFTER` line.

**Not in Supabase at all:** the worker's job queue is a local SQLite file on the
Mini, `~/Studio/queue.sqlite` (`workers/studio/queue.js`, setting
`STUDIO_QUEUE_FILE`). It is the "queue" the move gives Reel Spinner its own copy of.

### 3b. StarCaster tables Reel Spinner reads but does not own

| Table | Why Reel Spinner touches it | Made by |
|---|---|---|
| `projects` | `STUDIO_PROJECT_ID` names the one project the worker serves; every row carries `project_id`. The probe in `lib/projectScope.js` (`select=project_id,owner_user_id`) decides whether rows are stamped with a tenant | StarCaster's project setup (not a Reel Spinner file) |
| `auth_users`, `auth_sessions` | sign-in check behind `routes/http.js` → `lib/authStore.js` (names come from `SUPABASE_AUTH_USERS_TABLE`, `SUPABASE_AUTH_SESSIONS_TABLE`) | StarCaster |
| `context_entries` | the Context notes (brand voice, end cards) that `contextFor` and `cards.js` read; the `used_by` column holds the "Reel Spinner reads this" switch | `docs/SQL/context_entries_setup.sql`, `docs/SQL/context_entries_used_by.sql` |
| `ai_provider_settings` | which provider and model each AI feature group uses (`lib/aiProviderSettingsStore.js`) | `docs/SQL/ai_provider_settings_setup.sql`, `docs/SQL/ai_provider_groups_setup.sql` |
| `observe_usage_logs` | every AI call is logged here; Reel Spinner's per-recording cost (`lib/studioRecordingCostStore.js`) and the daily limit read it back by `source_id` / `edit_id` | `docs/SQL/observe_usage_logs_setup.sql` |
| `ai_spend_alarm` | the daily-limit and spend alarm settings read by `lib/miniAiLimit.js` | `docs/SQL/ai_spend_alarm_setup.sql` |

Also read through the AI door when it falls through to another model:
`ai_fall_through_notices` (registered in `lib/supabase.js` line 239).

---

## 4. Settings

**Names only. No value is printed anywhere in this document.**

**Where they live.** The Studio worker is started *through* Doppler under project
`starcaster`, config **`prd`**, using the key stored at `~/Studio` on the Mini
(`scripts/install_studio_worker.sh`, `docs/STUDIO.md` "Settings the pipeline
reads"). The default config on the machine this list was built on is **`dev`**.

**What this pass could and could not check.** The build lane may only list the
default config's names (`doppler secrets --only-names`), and it did. It may not
list `prd`. So the "Doppler config" column below says where the *code and docs*
say each setting lives; whether `prd` really holds it was **not** read. The
move ticket should run `doppler secrets --only-names --project starcaster --config
prd` and tick each row. For reference, **`dev` holds** the Google Drive client id
and secret and refresh token, the Supabase URL and keys, the AI provider keys
(Anthropic, Gemini, OpenAI), OpenClaw, Blob, `TRACKER_TOKEN_APP`, `YOUTUBE_API_KEY`;
**`dev` does not hold** any `STUDIO_*` name, `YOUTUBE_UPLOAD_REFRESH_TOKEN` or
`MEDIA_INTAKE_*`.

### 4a. Secrets

| Name | Read by | Doppler config | Secret? |
|---|---|---|---|
| `SUPABASE_URL` | `lib/supabase.js`, the worker installer, every `studio_backfill_*` script | `prd` (also `dev`) | no (an address), kept with the keys |
| `SUPABASE_SERVICE_KEY` (alias `SUPABASE_SERVICE_ROLE_KEY`) | `lib/supabase.js`, worker installer | `prd` (also `dev`) | **yes** |
| `SUPABASE_ANON_KEY` | `lib/config.js` | `dev`; `prd` not read | **yes** |
| `GOOGLE_DRIVE_CLIENT_ID`, `GOOGLE_DRIVE_CLIENT_SECRET` | `lib/googleDrive.js`, `workers/studio/youtubeUpload.js`, `scripts/studio_youtube_*.cjs` | `prd` (also `dev`) | id: no; secret: **yes** |
| `GOOGLE_DRIVE_REFRESH_TOKEN` | `lib/googleDrive.js`, `workers/studio/drive.js`, `lib/youtubeUploadAccess.js` (fallback) | `prd` (also `dev`) | **yes** |
| `YOUTUBE_UPLOAD_REFRESH_TOKEN` | `lib/youtubeUploadAccess.js`, `workers/studio/youtubeUpload.js`, `scripts/studio_youtube_login.cjs`, `…test_upload.cjs` | `prd` (docs/STUDIO.md) | **yes** |
| `ANTHROPIC_API_KEY` | `lib/aiClient.js`, `lib/aiKeys.js` | `prd`, `dev` | **yes** |
| `GEMINI_API_KEY` (also `GOOGLE_GEMINI_API_KEY`) | `lib/aiClient.js`, `lib/apiSettings.js` | `dev`; `prd` not read | **yes** |
| `OPENAI_API_KEY`, `GROQ_API_KEY`, `MISTRAL_API_KEY`, `XAI_API_KEY` | `lib/aiClient.js` (alternative providers; the Studio steps ask for a tier, and Settings › APIs picks the model) | `OPENAI_API_KEY` in `dev`; the other three not in `dev` | **yes** |
| `YOUTUBE_API_KEY` | `lib/aiClient.js`, `lib/aiProviderSettingsStore.js` | `dev` | **yes** |
| `OPENCLAW_API_KEY` (+ `OPENCLAW_BASE_URL`, `OPENCLAW_TIMEOUT_MS`, `OPENCLAW_MODEL`) | `lib/apiSettings.js`, `lib/openclawResponsesClient.js` (the Mini AI route) | `dev`; `prd` not read | key: **yes**; the rest no |
| `BLOB_READ_WRITE_TOKEN`, `BLOB_ASSETS_ROOT` | `lib/blobStorage.js` (reached through `contextStore`) | `dev` | token: **yes** |
| `CHANNELS_ENCRYPTION_KEY` | `lib/config.js` | `dev` | **yes** |
| `TRACKER_TOKEN_APP`, `SPIRALITY_SITE_TOKEN`, `SPIRALITY_TRACKER_URL`, `TRACKER_PUBLIC_URL` | `lib/trackerForward.js`, `lib/miniAiLimit.js` (the daily-limit notice) | `TRACKER_TOKEN_APP` in `dev` | tokens: **yes**; URLs no |
| `VERCEL_API_TOKEN`, `VERCEL_PROJECT_ID`, `VERCEL_TEAM_ID` | `lib/config.js` | `dev` (token) | token: **yes** |
| `MINI_AI_LIMIT` | `lib/miniAiLimit.js` | not in `dev`; unknown for `prd` | no (a switch) |
| `APP_PUBLIC_ORIGIN` (`PUBLIC_APP_ORIGIN` is the name `dev` holds), `VERCEL_URL`, `VERCEL_ENV`, `NODE_ENV` | `routes/http.js`, `lib/apiSettings.js` | `dev` for `PUBLIC_APP_ORIGIN`, `VERCEL_ENV` | no |
| `DOPPLER_*` (`DOPPLER_BIN`, `DOPPLER_CONFIG`, `DOPPLER_SCOPE`, …) | `scripts/install_studio_worker.sh` only (the installer's own switches) | not settings | no |

### 4b. Studio worker settings (none is a secret)

All read by `workers/studio/*` and its scripts; all documented in `docs/STUDIO.md`.
Config: `prd`. Most have a working default, so their absence is not a fault.

| Name | Read by | Notes |
|---|---|---|
| `STUDIO_PROJECT_ID` | worker installer, every `scripts/studio_backfill_*.cjs` | **required**: the project the worker serves |
| `STUDIO_OWNER_USER_ID` | `workers/studio/ingest.js` | the user rows are filed under |
| `STUDIO_DRIVE_INBOX_FOLDER_ID`, `STUDIO_DRIVE_PLATES_FOLDER_ID` | `workers/studio/drive.js`, `scripts/media_intake.mjs`, installer | **required**: the two Drive folders |
| `STUDIO_DRIVE_ID`, `STUDIO_DRIVE_FOLDER_ID` | `workers/studio/drive.js`, `roughCutPass.js` | optional overrides |
| `STUDIO_DRIVE_STALL_MS`, `STUDIO_DRIVE_TIMEOUT_MS` | `workers/studio/ingest.js` | download timers |
| `STUDIO_CACHE_DIR`, `STUDIO_DERIVED_DIR`, `STUDIO_FINISHED_DIR`, `STUDIO_MUSIC_DIR`, `STUDIO_LOG_DIR`, `STUDIO_QUEUE_FILE` | worker, `scripts/disk_keeper.mjs`, installer | folders under `~/Studio` on the Mini |
| `STUDIO_DISK_FLOOR_BYTES` | `ingest.js`, `cutMarksPass.js` (and `scripts/doctor_node.mjs`) | the 50 GB floor |
| `STUDIO_FFMPEG`, `STUDIO_FFPROBE`, `STUDIO_DECODE_MODE`, `STUDIO_PROXY_FLOOR_KBPS` | `proxy.js`, `probe.js`, `alignPass.js`, `cutMarksPass.js`, `finalRenderPass.js`, `roughCutPass.js` | video tools and encode settings |
| `STUDIO_WHISPER_BIN`, `STUDIO_WHISPER_MODEL`, `STUDIO_WHISPER_LANGUAGE`, `STUDIO_WHISPER_DTW` | `transcribePass.js` | local transcription |
| `STUDIO_MOMENTS_TIER`, `STUDIO_MOMENTS_MAX_TOKENS`, `STUDIO_RECUT_TIER`, `STUDIO_RECUT_MAX_TOKENS`, `STUDIO_YOUTUBE_COPY_TIER` | `moments.js`, `recut.js`, `youtubeCopy.js` | which AI tier each paid step asks for |
| `STUDIO_SHORTS_PER_RECORDING`, `STUDIO_SHORT_MIN_SCORE` | `editList.js` | edit-list tuning |
| `STUDIO_ALLOW_NO_WHISPER` | CI config only (`.github/workflows/ci.yml`) | lets tests run without the whisper tool |
| `MEDIA_INTAKE_REMOTE`, `MEDIA_INTAKE_ZOOM_ROOT`, `MEDIA_INTAKE_STATE_DIR`, `MEDIA_INTAKE_PHOTOS_ALBUM`, `MEDIA_INTAKE_PHOTOS_LIBRARY` | `scripts/media_intake.mjs`, `lib/mediaIntake.js` | MacBook-side Zoom and Photos intake; **not Doppler**, set on the MacBook |

**One name is written into code instead of a setting:** the Drive folder id of
the whole Studio folder (`STUDIO_FOLDER_ID`, a constant in
`workers/studio/roughCutPass.js` line 67 and `scripts/studio_build_music_shelf.cjs`
line 43), with `STUDIO_DRIVE_FOLDER_ID` as an override. It is an id, not a secret.
But it ties the code to *mentorofaio's* Drive by id, so it must become a setting
before the code moves.

---

## 5. Jobs on the Mini (and the MacBook)

Each is a macOS launchd job. Ownership is decided at run time by
`lib/nodeRoles.js`, which is why those three roles must also leave StarCaster's
table.

| Job | Label | Machine | What it runs | Role in `lib/nodeRoles.js` | Is it Reel Spinner's? |
|---|---|---|---|---|---|
| Studio worker | `com.starcaster.studio-worker` | Mini | `workers/studio/daemon.js`, always on (KeepAlive), started through Doppler `prd` at `~/Studio`. Installed by `scripts/install_studio_worker.sh` | `studio-worker` | **Yes** |
| Media intake | `com.starcaster.media-intake` | **MacBook** (the only machine signed in to the iCloud Drive Zoom saves into) | `scripts/run_media_intake.sh` → `scripts/media_intake.mjs`, every 15 minutes, sends new Zoom recordings to the Studio Inbox. Installed by `scripts/install_media_intake.sh` | `media-intake` | **Yes** |
| Disk keeper | `com.starcaster.disk-keeper` | Mini | `scripts/disk_keeper.mjs`, every 15 minutes, thins Time Machine snapshots when free space nears Reel Spinner's 50 GB floor. Installed by `scripts/install_disk_keeper.sh` | `disk-keeper` | **Yes** (its own header says it protects Reel Spinner's floor). It uses `lib/diskSpaceTicket.js` and `lib/driveSigninTicket.js`, which StarCaster's loop noticeboard also uses (`copy`) |

Other jobs that only *mention* Reel Spinner and are not its own: the heartbeat,
bus relay and pulse (`scripts/report_job_failure.mjs` accepts the Studio alarm
names `reel-spinner-scoring` and `reel-spinner-youtube-copy`; those two names
move with the worker), and the YouTube media worker (`youtube-media`, Acquire's).
`scripts/doctor_node.mjs` reads the Studio disk floor from
`workers/studio/ingest.js` (a `stay` edit in section 1).

The worker's local queue and downloaded footage live in `~/Studio` on the Mini
(see section 3a and `docs/STUDIO.md`).

---

## 6. Outside sign-ins

| What | Account | Tied to StarCaster by name? |
|---|---|---|
| **Google Drive folders** (Studio folder with `Inbox` and `Plates`; the folder is still named `Studio-probe`) | Folders are owned by **mentorofaio@gmail.com**; the worker signs in as **mentor24@gmail.com**, which sees them because the `Starcaster` folder above them is shared with it | **Yes, in two ways.** The folder sits under `My Drive › Projects › Starcaster`, and the share that lets the worker see it is on that `Starcaster` folder. A new Reel Spinner folder has to be created inside a folder shared to the worker's account, not shared directly (`docs/STUDIO.md`: a directly shared folder never reached the changes feed). The Drive client id/secret/refresh token are StarCaster's Google Cloud project `starcaster-498505`, and the folder id is also hard-coded (section 4) |
| **Zoom intake** | Zoom saves into the iCloud Drive of one Apple ID on the MacBook; `rclone`'s `gdrive:` remote uploads as **mentorofaio**, into the Studio Inbox | Not by name. It is tied to the MacBook and to the Inbox folder id (`STUDIO_DRIVE_INBOX_FOLDER_ID`). Its alarm goes through StarCaster's ticket tracker (`lib/driveSigninTicket.js`) |
| **YouTube upload** | Its own sign-in (`YOUTUBE_UPLOAD_REFRESH_TOKEN`), signed in as the account that owns the channel **Dane of Earth**; `lib/youtubeUploadAccess.js` and `studio:youtube-login` refuse any other channel | By the OAuth client only: it reuses the `GOOGLE_DRIVE_CLIENT_ID` / `_SECRET` of Google Cloud project `starcaster-498505`. A new Reel Spinner project needs its own Google Cloud client (or a deliberate decision to keep sharing this one), and the browser login redone once |
| **Google Photos** (optional intake) | `MEDIA_INTAKE_PHOTOS_ALBUM` opt-in on the MacBook | Not by name |
| **Mini AI route (OpenClaw)** | the Mini's OpenClaw | Through `OPENCLAW_*` settings and `ai_provider_settings` only |

---

## 7. Screens

| Piece | Where it is today |
|---|---|
| **Admin menu entry** | `src/layout.html` lines 213-223: a "Reel Spinner" item under Assets with six links: 1 Script, 2 Record (both open `assetsTeleprompterPage`), 3 Footage, 4 Cut, 5 Finish, 6 Publish (the last four open `assetsFootagePage` with `data-reel-step`) |
| **Pages** | `src/pages/assets.html`: `assetsFootagePage` (the "Reel Spinner: Footage" screen, line 861) and `assetsTeleprompterPage` ("Script & Record", line 867). The "Curation Studio" and "Creation Studio" blocks above them belong to Assets › Video, not Reel Spinner |
| **React mounts** | `react-entry.js`: `FootagePanel` into `#studioFootageReactRoot`, `TeleprompterPanel` into `#studioTeleprompterReactRoot` (imports at lines 14-15) |
| **React components** | all of `components/studio/` (footage, moments, rough cuts, hand edit / editor, pairs, session script, AI controls and cost bars, teleprompter panel, stage, doc, settings, library) |
| **Server routes** | `routes/studio.js`, `studioAiPause.js`, `studioHandEdits.js`, `studioMoments.js`, `studioPairs.js`, `studioRoughCuts.js`, `studioSessionScript.js`, `studioTeleprompterScripts.js`, registered in `routes/index.js` (`studio`, lines 81 and 195). API prefix `/api/studio/*` |
| **CSS** | `src/css/_studio-footage.css`, `src/css/_studio-teleprompter.css` (both imported in `src/css/main.css` lines 29-30); a few teleprompter colour variables in `src/css/_variables.css` (line 114) |
| **Shared screens that mention Reel Spinner** | Observe's "Reel Spinner by recording" (`components/observe/ai-spend-summary.tsx`); the "Reel Spinner reads this" switch in the Context manager (`components/context/context-manager.tsx`, `lib/contextUses.js`); Settings › APIs feature group "Studio / Reel Spinner" (`lib/aiFeatureGroups.js`) |
| **No vanilla-JS part** | Nothing in `public/js/` is Reel Spinner's. `public/js/assetsVideo.js` is the Assets video curation screen (not Reel Spinner) |

---

## 8. Notes and AI settings

### 8a. Context notes

A Context note is read by Reel Spinner when its **"Reel Spinner reads this"**
switch (`usedBy` includes `reel-spinner`) is on; that is how the brand-voice and
background notes reach the moment scoring and the YouTube text (`lib/contextFor.js`
→ `workers/studio/momentsPass.js`, `youtubeCopyPass.js`, `routes/studioMoments.js`).
Those notes are **not named in code**: they are whatever Dane switched on, per
project, in the table `context_entries`. The move needs a list of which notes
are switched on, from the database; this pass did not read it.

One note **is** named in code, by exact title:

| Title | Read by | What it holds |
|---|---|---|
| `Reel Spinner — end cards` | `workers/studio/cards.js` (`END_CARDS_TITLE`), `scripts/studio_cards.cjs` | the end-card text and one card per project (`WaveCenter` is both the personal-story card and the default card, hard-coded in `cards.js`) |

It must be switched on for Reel Spinner, exist once per project, and be spelled
with the em dash. The file `docs/STUDIO.md` also mentions "Reel Spinner — the
operator's guide" as a title, which is documentation, not a note the code reads.

### 8b. AI settings

Reel Spinner asks for a **tier** (`strong` or `fast`), not a model; Settings › APIs
turns the tier into a model (`docs/STUDIO.md` "Which AI model each step uses").

| Step | Feature name (as logged) | Tier setting | Default tier |
|---|---|---|---|
| Scoring moments | `studio_reel_moments` | `STUDIO_MOMENTS_TIER` | `strong` |
| Re-cut from a note | `studio_recut` | `STUDIO_RECUT_TIER` | `strong` |
| YouTube title, description, tags | `studio_youtube_copy` | `STUDIO_YOUTUBE_COPY_TIER` | `strong` |
| Naming a cutaway from the picture | `studio_broll_label` | none (code asks for `fast`) | `fast` |

All four belong to the AI feature group `studio` (label "Studio / Reel Spinner")
in `lib/aiFeatureGroups.js`, so Settings › APIs can give them their own provider.
There is also an AI job named `studio-transcribe` in `lib/aiJobs.js` (the worker
transcribes locally; this entry is its row on the Observe screen).

Controls that live in the database, not Doppler (table `video_studio_ai_pause`):
**Pause AI**, the **daily AI limit**, the **Trimming** choice (Gentle / Normal /
Tight), and the **Auto / Manual** choice for each paid step
(`video_studio_step_requests`). Model prices come from `lib/aiPricing.js` (shared).

---

## Things this list found that the move should not lose

- `lib/reelSpinnerInput.js` is loaded by booking's stores, which have nothing to
  do with Reel Spinner (`copy`). Worth renaming on the StarCaster side when it
  is copied.
- `workers/studio/roughCutPass.js` and `scripts/studio_build_music_shelf.cjs`
  carry the Studio Drive folder id as a constant (section 4).
- `STUDIO_*` and `YOUTUBE_UPLOAD_REFRESH_TOKEN` exist in `prd` per the docs, but
  this pass could not read `prd`'s names.
- Reel Spinner's context notes and per-project switches live in StarCaster's
  database; they are data to export, not files to move.

---

**Done 2026-12-19 (SC-1029):** every `move` file was deleted from StarCaster and the `stay` edits above were made. Reel Spinner now lives in its own repository; the `video_*` tables here were left in place.
