## 2026-12-15 — The Blog Manager lists every post, drafts first (SC-1084)

A client's Blog Manager loaded only the 50 newest posts, and posts with no date sort last. Once a blog had 50 dated posts, every undated draft was past the end of the list: saved, and impossible to find, edit or publish from the only screen that lists posts. Delray Beach Tennis Center had 54 dated posts and 6 undated drafts, so all six drafts and the four oldest posts were missing.

What changed:

- The list now reads every post, however many there are.
- Drafts come first (most recently worked on at the top), then published posts newest first, then archived ones.
- A line above the list says how many posts there are and how many of each kind, for example "60 posts: 6 drafts, 54 published".
- If the posts cannot be loaded, the screen says so and offers "Try again". It used to say "No posts yet", which told a client with sixty posts that the blog was empty.
- The heading reads "Blog Posts". It said "Published Blog Posts" over a list that has always included drafts.

The paging and ordering rules are in `components/builder/blog-manager-list.ts` with their tests beside them.
