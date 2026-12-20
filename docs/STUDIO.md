# Reel Spinner has moved

Reel Spinner (the footage, cutting, finishing and publishing tool that used to be called
Studio, and lived in StarCaster) left StarCaster on **2026-12-19** (ticket SC-1029). It now
runs as its own app, with its own code repository, its own database and its own worker on the
Mac Mini.

- **Use it:** https://reelspinner.alphire.agency (the **Reel Spinner** item in the admin menu
  opens it in a new tab).
- **Its documentation, and its code,** are in the Reel Spinner repository. Nothing about how it
  works is kept here any more.
- **What stayed behind in StarCaster:** the old `video_*` and `teleprompter_scripts` database
  tables are untouched and still hold the old data. Dropping them is a separate decision for Dane.
- **How the split was planned:** `docs/REEL_SPINNER_SPLIT.md`.
