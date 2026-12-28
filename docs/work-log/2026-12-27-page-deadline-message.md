## 2026-12-27 — Make a page's time limit always report itself correctly

When StarCaster reads a web page for the AI door, one time limit covers the whole page. If the limit ran out while looking up the page's address, the code stopped on time but sometimes gave the wrong reason ("could not be looked up (ETIMEOUT)" instead of "no answer within"). It checked the clock a second time, and a timer that fires a hair early made that check false. One test caught this by chance and turned main red, which is what switched auto-merge off.

Now the code remembers that its own limit stopped the look-up and picks the message from that. A real DNS failure, even a DNS server's own timeout, still says "could not be looked up". The time limit itself is unchanged. A new test holds the clock still to force the early-timer case, so it no longer depends on real timing, and the old test lost its 400 ms real-time ceiling.
