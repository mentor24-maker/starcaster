## 2026-12-14 — Stop one client's Observe screens from showing other clients' usage, AI spend and page views (#1210)

Any client opening Observe (usage reports, page views) or Settings › AI Quota was seeing every client's numbers added together. The code that normally limits a screen to one project quietly did nothing on these two tables, because they have a project column but no owner column.

The three reads now ask for "this project only" directly, and show nothing at all if no project is selected. No database change was needed. The company-wide billing comparison (platform owner only) is unchanged. A new test fails if the filter is removed from any one of the three reads.

Review caught one side effect: the Mac Mini's AI jobs write usage rows that belong to no project, so the "this project only" filter hid them and Settings › AI Quota would have shown every Mini job as "0 calls". Those rows are now read separately across the whole platform and shown only to the platform owner. Everyone else sees the jobs listed with "usage shown to the platform owner only", never a false zero.
