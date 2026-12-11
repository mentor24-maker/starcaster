## 2026-12-10 — Fix the booking test that fails every night from 11 to 11:30 (#1163)

One of the booking calendar's automatic tests failed every night between 11:00
and 11:30 PM Mountain, so any change checked in that half hour looked broken
when it was not. The test booked the first free time on the real clock, which
at that hour is 11:30 PM, then moved it 15 minutes later, past midnight. It now
books noon on a later day. Booking itself did not change.
