## 2026-12-16 — Moving Messaging items to a new topic no longer wipes their ratings and notes (#1264)

Saving an item on the Messaging screens (headlines, taglines, emails and the other formats) now changes only the fields that were sent. Before, moving a batch of items to a new topic also reset their star ratings, notes and linked prompt, because the save rewrote every field and filled the ones it was not given with blanks.

Also in the same screens: emails, pitches, descriptions, comments, transcripts and tweets now keep their line breaks and paragraphs when saved, and text that is over the length limit is refused with the limit named instead of being cut off without a word.

Not done in this change: the Subject box on the Emails create form is still not saved anywhere. It feeds the AI suggestions only. Saving it needs a new database column, which is its own decision.
