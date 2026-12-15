## 2026-12-14 — Make 'You Might Also Like' and Blog Post List cards link to the site's real post page, not a guessed /blog-post-view

On a site whose blog post page is not called `blog-post-view` (Delray's is `blog-post`), clicking a card in "You Might Also Like" or in a Blog Post List led to a page that does not exist. Both modules now ask the site which post page it really has, the same way Latest Posts already did. A Post Page someone already saved still wins, so no existing page changes. "You Might Also Like" also gets a Post Page picker in its settings, and both panels now say "Default (this site's post page)" instead of promising an address they no longer use. A new test fails if either module goes back to guessing.

Review send-back fix: the new "Post Page" choice on You Might Also Like is now
registered as a page link, so deleting or renaming that page warns on Builder >
Pages and shows in the weekly broken-links scan. A new test covers it and fails
if the entry is removed.
