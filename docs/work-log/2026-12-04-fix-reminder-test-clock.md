## 2026-12-04 — Every pull request fails CI because a booking-reminder test depends on today's date (#1141)

Every pull request was blocked because one booking-reminder test started failing on its own once the calendar rolled past a certain day. The test pretends it is December 1st, but one step ("move this meeting to a new day") quietly stamped the move with the machine's real clock. Once the real date caught up, the app decided the move had happened too late to deserve a fresh reminder.

The fix changes only the tests: they now hold the clock still for the steps that read it. A second test had the same weakness and would have broken about a week later, so it got the same treatment. No customer-facing code changed.
