## 2026-12-23 — Add AI weight suggestions to the Word cloud module

The Word cloud panel now has a **Suggest Weights With AI** button. One click sends the cloud's words to the AI and fills every word's weight with a whole number from 1 to 10, which the builder keeps or changes. While the AI answers, the word and weight boxes are locked and the panel says it is working. If the call fails, or the AI's answer misses a word, nothing changes and the panel says so in plain words. Nothing is saved until the page is saved as usual.

The call goes through StarCaster's AI door under the new feature name `word_cloud_weights` (in the "Everything else" group), so each click is metered and shows on Observe like every other AI feature. The route accepts signed-in users only.
