## 2026-12-13 — Write YouTube titles and descriptions from the recording's linked script (SC-999)

When a recording is tied to a saved teleprompter script, the AI that writes a rough cut's YouTube title, description and tags now also reads that script. The transcript misspells names ("Wave Centre"); the script spells them the way Dane wrote them, so the YouTube text does too. The prompt tells the AI to use the script only for spelling and intent, never to describe things the edit cut out.

Recordings with no script get exactly the same prompt as before. If the script was deleted, the text is written without it and the note says so. If the script could not be read (database trouble), the job waits and retries rather than quietly writing without it. A very long script is cut at 30,000 characters and the prompt says so. The length limits, the fixed description ending and the clickbait refusals did not change.

The preview (`npm run studio:youtube-copy-preview -- --edit <id>`) now prints which script it used, or that there was none.
