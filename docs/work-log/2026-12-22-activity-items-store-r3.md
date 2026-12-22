## 2026-12-22 — Add the store and routes to list, filter and tag activity items (#1308)

Third review round. The database never hands back more than 1,000 rows in one
read, whatever the code asks for. The activity list read tag pairings and the
tag list in a single read, so a tag on 1,200 items quietly showed only 1,000 of
them, with a total that looked right. The store now reads those lists a page at
a time until a short page comes back, and still refuses a tag on more than
2,000 items rather than guessing. A tag-filtered page past the end now says
"There are no more items" like the plain list does, and one tag-change call may
name at most 50 tags to add and 50 to remove and is rate limited, so a huge
request cannot run out of time and leave tags half made. The test database now
caps reads at 1,000 rows like the real one, so the bug cannot hide again.
