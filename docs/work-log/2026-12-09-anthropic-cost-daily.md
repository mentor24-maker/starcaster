## 2026-12-09 — Add daily Anthropic cost report pull using the admin key (#1153)

Once a day the server now asks Anthropic how much the Claude API spent (by day, by model, and by API key) and saves it in a new table. Phoebe can then read those numbers at a private web address using her own password-like token, so she can see what is spending the credit without logging into Anthropic's console. The admin key stays on the server and only ever does read-only lookups; Phoebe's token opens that one address and nothing else. Two things must be set up by Dane before it works: one SQL file for the new table, and the new token value.

### Rework after review (#1153)

Review found two ways Phoebe's numbers could be quietly wrong, and both are fixed:

- **Older days vanished once there were many rows.** The database hands back at most 1,000 rows per request, and the read asked once. It now asks page by page until a short page comes back, and a failed page is an error rather than a shorter answer.
- **One bad night could erase key names.** If Anthropic's list of key names failed to load, the nightly save wrote blank names over the good ones. Now an unknown name is left out of the save, so the old name stays, and the failure is reported next to the rows and logged as a partial run.

Also: tenant admins are refused on this address like on Observe, the answer says its window runs from `since` through today, and a test now drives the real route with a valid token.
