## 2026-12-16 — A scheduled social post can go out twice or stay stuck on "publishing" forever (#1240)

The sender that posts scheduled social posts every five minutes now reserves a post before it sends it. If two sends overlap on the same post, only the first one goes out; the other steps aside.

If a send is cut off partway, the post used to sit on "publishing" with no Publish button. Now, after 15 minutes, it is marked failed with a plain note saying it may or may not have gone out, so the button comes back and the owner can check the account first. It is never sent again automatically.

One post failing no longer stops the rest of the list, and the sender now asks for due posts only, oldest first, so an old scheduled post can't be hidden behind newer ones.

Review round 1 (#1240): the scheduled sender now only marks a post failed when this run had actually claimed it, so one run can no longer flip another run's in-flight post. Refusals written before a post is claimed now apply only if the post is still in the state this run read. Dates in the sender's database queries are now encoded, and a new test drives the stuck-post sweep through the real route.
