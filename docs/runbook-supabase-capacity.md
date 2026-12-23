# Runbook: every tenant site is down at once

**Written 2026-08-17, the morning after it happened.**

The symptom this runbook is for: **all** the client sites answering 404 or
hanging, at the same time, when nothing has deployed. On 2026-08-16 that was
`delraytennis.starcaster.pro` and `brandonmarinoff.com` together, for about two
and a half hours.

It is almost never the code. Code breaks one thing in one way. When everything
breaks the same way at the same moment, the database is not answering, and the
reason is usually a limit rather than a fault.

---

## 1. Confirm the shape (30 seconds)

```
curl -s -o /dev/null -w "%{http_code} in %{time_total}s\n" https://delraytennis.starcaster.pro/
curl -s -o /dev/null -w "%{http_code} in %{time_total}s\n" -L https://brandonmarinoff.com/
```

**What you are looking for is the timing, not the status code.** Both failing
after *the same* ~10 seconds means they waited on the database until
`lib/supabase.js` gave up. That is the fingerprint. Varied errors at varied
speeds would mean something else entirely.

Then ask the database directly:

```
doppler run --project starcaster --config prd -- bash -c \
  'curl -s -o /dev/null -w "%{http_code} in %{time_total}s\n" --max-time 25 \
   "$SUPABASE_URL/rest/v1/app_projects?select=id&limit=1" \
   -H "apikey: $SUPABASE_SERVICE_KEY" -H "Authorization: Bearer $SUPABASE_SERVICE_KEY"'
```

| Result | Meaning |
|---|---|
| `200` fast | The database is fine. Stop; the problem is elsewhere. |
| `000` after the full timeout | Nothing answered at all. |
| `522` | Cloudflare reached Supabase's edge; the database behind it did not answer. |

`000 → 522` is **progress**, not the same state twice. It means something you
changed is taking effect.

## 2. Read the meters before reading any code

Two independent limits can each produce "unresponsive", and they have different
fixes. Check both.

**Organization quota + spend cap** — `supabase.com/dashboard/org/<org>/usage`.
A red banner reading *"Your organization's usage has exceeded its included
quota"* means a spend cap is on: rather than bill the overage, Supabase
withholds service. Look for which single meter is over 100% — on 2026-08-16 it
was Storage Image Transformations at 131/100 while every other meter had
enormous headroom.

Disabling the spend cap starts a restore. **That is a billing decision and it
belongs to the operator** — an agent must not click it.

> ### Standing decision: the spend cap stays OFF
>
> **Decided by Dane on 2026-08-17.** The cap is disabled, so overages are
> billed and the sites keep serving.
>
> The name is misleading and the setting runs backwards from what it sounds
> like. A spend cap is **not** a spending limit — it is a service kill switch.
> Cap ON means Supabase refuses to bill past the included quota and restricts
> the database instead, which is what took `delraytennis.starcaster.pro` and
> `brandonmarinoff.com` down for two and a half hours on 2026-08-16. Cap OFF
> means the overage lands on the invoice and the sites stay up.
>
> The trade was priced before it was made: base plan $25/month, projected
> $31.08, so the overage the cap was "protecting" against was about **six
> dollars**. Two client sites returning 404s is not worth six dollars.
>
> **It has now flipped back TWICE, both on 2026-08-17.** Disabled during the
> 2026-08-16 incident; found *enabled* again at 4:57pm and disabled a second
> time; found *enabled* again that evening and disabled a third time. Nobody
> re-enabled it on either occasion.
>
> Twice is not a slip, it is a pattern, and the cause is unknown — a Supabase
> default reasserting itself, a plan-level rule, or something in the dashboard
> that re-applies the cap when another billing setting is touched. Until
> somebody finds out which, **treat the cap as a setting that turns itself back
> on.** Check it whenever you are in the billing page anyway, and check it first
> whenever a tenant site is unreachable — the fastest way to spend an hour on
> this is to assume it is still off because someone turned it off yesterday.
>
> **Read the dashboard before stating its state; never quote this file as
> evidence of what is live.** Dashboard → organization → Billing →
> **Cost Control**.
>
> **What this decision does not buy you.** The cap is not a cost control, and
> turning it off removes the only automatic ceiling that existed. There is no
> configurable billing-alert threshold in Supabase to replace it — the usage
> page and Supabase's own automatic quota emails are the whole safety net, and
> that email arrived two hours late during the outage. The bill is watched by a
> person, on purpose. Anyone reversing this decision is choosing client
> downtime over an unplanned charge, which is a call only the operator makes.

**Project Disk IO budget** — the project's own page, plus your email. Small
compute sizes (`t4g.nano`, Micro) run at a low baseline with a daily burst
budget on top. Spend the budget and the instance throttles to baseline, which
also reads as unresponsive. Supabase sends an email titled around *"depleting
its Disk IO Budget"*. On 2026-08-16 that email arrived two hours into the
outage and was the first thing that named the real cause — so check the inbox
early, not late.

## 3. If the restore stalls

The project page shows per-service health. Database, PostgREST, Auth and Storage
stuck on **Unhealthy** while Realtime and Edge Functions are fine means the
compute instance is up but Postgres has not come back. The dashboard says a
restored project can take "up to 5 minutes"; on 2026-08-16 it was still down at
20 and needed a manual restart.

**Settings → General → Restart project.** Then `Logs → Postgres` if it still
will not start.

## 4. Find what actually spent the IO

Once you are back up, in the SQL Editor. Read-only, instant:

```sql
select
  calls,
  round(mean_exec_time::numeric, 1) as avg_ms,
  shared_blks_read as disk_blocks,
  pg_size_pretty(shared_blks_read * 8192::bigint) as read_from_disk,
  round(100.0 * shared_blks_hit
        / nullif(shared_blks_hit + shared_blks_read, 0), 1) as cache_hit_pct,
  left(query, 140) as query
from pg_stat_statements
order by shared_blks_read desc
limit 20;
```

**Read the cache-hit column beside every row.** A query at 99.9% is served from
memory and is not your disk problem however bad it looks in the code. This is
the step that overturned a confident wrong diagnosis on 2026-08-16
(`docs/DOCTRINE.md` §1.6).

And check for bloat, which causes IO and is then made worse by it — an exhausted
budget starves autovacuum:

```sql
select
  relname as table_name,
  pg_size_pretty(pg_total_relation_size(relid)) as total_size,
  n_live_tup as live_rows,
  n_dead_tup as dead_rows,
  case when n_live_tup > 0
       then round(100.0 * n_dead_tup / n_live_tup, 1) end as dead_pct,
  last_autovacuum
from pg_stat_user_tables
order by pg_total_relation_size(relid) desc
limit 20;
```

A high `dead_pct` with an old or empty `last_autovacuum` is answered by
`vacuum (analyze) public.<table>;`.

---

## What it turned out to be, in the one case we have

`COPY "public"."<table>" TO stdout` — which is what `pg_dump` does — at the top
of the list, six calls per table. That is `npm run db:refresh` copying
production down to local, run six times in a day while the command was being
debugged. Around 85% of the window's disk reads, with the `assets` copy holding
IO for 50 seconds a call.

**The most IO-expensive thing anyone does to this database is dump it.** Not
visitor traffic — the sites are small. Keep the `STRUCTURE_ONLY` exclusion list
short, and do not iterate on dump tooling against production.

`npm run db:refresh` and `scripts/db_refresh.mjs` arrive with the `db-refresh`
branch, which was still unmerged when this runbook was written — so on `main`
that path does not exist yet. Its exclusion list and the reasoning behind it are
in `docs/LOCAL_DEVELOPMENT.md` on that branch.

## The second warning, 2026-12-13: it was not the queries

Supabase emailed on 2026-12-13 that the project was depleting its Disk IO
budget again. Nothing went down. Ticket SC-1041 investigated on 2026-12-15
through the read-only login, without writing anything, and the answer was the
opposite of August's.

**Everything Postgres itself did to the disk was too small to be the cause.**
The counters cover 2026-11-24 11:50am MT (the last restart, which reset them)
to 2026-12-15, 21 days:

| What | Amount in 21 days |
|---|---|
| Read from disk by background clean-up (autovacuum) | 576 MB |
| Read from disk by queries reading a whole table | 217 MB |
| Read from disk by all other queries | 96 MB |
| Written to disk at checkpoints | 860 MB |
| Spill files (a sort too big for memory) | 989 MB in 62 files |
| Served from memory instead of disk | 99.97% of reads |

That is about 3 GB in three weeks. The smallest server size is allowed 5 MB a
second, every second, before it touches its burst budget at all — about 430 GB
a day. A three-minute sample on 2026-12-15 with every scheduled job running
showed **zero** blocks read from disk and zero written.

So the budget is being spent by something those counters cannot see, and the
candidate is the one this runbook already met on 2026-11-06: **memory.** The
server's settings (`shared_buffers` 224 MB, `effective_cache_size` 384 MB,
60 connections) match Supabase's smallest size, Nano, with 0.5 GB of memory.
When memory is full the machine moves pieces of it out to a swap file on the
same disk and back, and that traffic is disk IO. Supabase lists "High Memory
Usage" first among the causes of this exact warning. **This was not confirmed
from SQL and cannot be** — swap is only visible in the dashboard.

### Read the dashboard before reading a single query

Supabase → the StarCaster project → **Observability → Database**. Three charts
settle it in two minutes:

| Chart | What it tells you |
|---|---|
| Swap usage | Above about 70% of its 1 GB, and climbing between restarts: the server is too small. This is the memory cause. |
| Disk IO Balance | Dips that do not line up with a dump or a background clean-up pass are swap, not queries. |
| IOPS | Short tall spikes are bursts (a clean-up pass, a dump). A raised floor all day is swap. |

### What the read-only login can and cannot see

Until 2026-12-15 it could not read `pg_stat_statements` (the query in section
4): *permission denied for schema extensions*.
`docs/SQL/starcaster_readonly_query_stats.sql` grants it and has been run on
production; a new database needs it run again. The view lives in the
`extensions` schema, so ask for `extensions.pg_stat_statements`. These need no
special permission and say who did the disk IO and to which table:

```sql
-- who did the disk IO: queries, background clean-up, or checkpoints
select backend_type, context, reads, writes, pg_size_pretty(reads * op_bytes) as read_size
from pg_stat_io where coalesce(reads, 0) + coalesce(writes, 0) > 0
order by coalesce(reads, 0) + coalesce(writes, 0) desc;

-- which table was read from disk
select relname,
       pg_size_pretty((heap_blks_read + coalesce(idx_blks_read, 0)
                       + coalesce(toast_blks_read, 0)) * 8192) as read_from_disk
from pg_statio_user_tables
order by heap_blks_read + coalesce(idx_blks_read, 0) + coalesce(toast_blks_read, 0) desc
limit 10;

-- since when the counters have been counting
select pg_postmaster_start_time();
```

**Never count or sum a big table on production to find out what is in it.**
`select ... from <table> tablesample system (2)` reads 2% of its pages and
answers the same question.

### `db:refresh` keeps no history, so counting its runs takes three readings

It records only its latest run, in `.local-db-refreshed` in the folder it ran
in, and that file goes when the worktree is tidied. On 2026-12-15 the count
since Dec 1 was zero (the last run was 2026-11-05), established by:

1. the only stamp on the MacBook's disk being dated Nov 5;
2. no agent session transcript since Dec 1 having run it
   (`grep -l 'npm run db:refresh' ~/.claude/projects/*/*.jsonl`);
3. production itself: a dump reads every table once, and 65 tables it would
   have read showed no whole-table read at all since Nov 24.

The third is the one that cannot be fooled by a deleted file.

### What was measured and deliberately left alone

- **About 6 GB a day of write-ahead log.** Supabase closes a log file every two
  minutes for its backups (`archive_timeout` 120) and Postgres fills the rest
  of each 16 MB file with blanks. It shows up as `wal_buffers_full` in
  `pg_stat_wal` climbing by about 1,500 every two or three minutes while almost
  nothing is being written. It is Supabase's setting, it is the same on every
  project, and it is about 3% of the steady allowance. Do not chase it.
- **325 indexes nothing has used since Nov 24.** Together they are 7 MB.
  Dropping them would save nothing worth the risk.
- **The 30-second polls from the Mini** (the
  outreach worker checking three settings rows for a "Check now" press, about
  360 reads an hour). Every one is answered from memory. They are not a disk
  cost.
- **Reel Spinner's sixteen tables** were 9.5% of table reads, 0.6% of writes and
  0.8% of disk reads when this was measured (2026-12-15). Reel Spinner has its
  own database now (SC-1006), so that share no longer comes from this one; the
  old tables are dropped from StarCaster's by SC-1154.

### What the per-query statistics said, once they could be read

Dane ran `docs/SQL/starcaster_readonly_query_stats.sql` on 2026-12-15 and the
read-only login could read `extensions.pg_stat_statements`. Same 21 days. The
database spent 20,070 seconds working in total, about 40 seconds an hour, so
none of this is a CPU problem. Ranked by time:

| Share of all database time | What | Where it comes from |
|---|---|---|
| 34% | Every published page a client has, in full (about 6 MB), 62 times an hour | `listPublishedPagesForProject`, `lib/builderPagesStore.js`. Serving ONE page calls it. Ticket SC-1043. |
| 11% | Every page of every client, read by the broken-links check | A weekly check that ran every ten minutes: its heartbeat overwrote its own "last checked" file. Fixed in SC-1042. |
| 8% | Published-page snapshots by project | `builder_published_pages`, the normal fast path for a page view |
| 5% | AI-spend rows since a date, hourly, 2 seconds a time | The hourly spending alarm. The reclaim and the index above are the fix. |
| 3% | The structure of every table, every ten minutes | `npm run sql:unapplied`. Hourly since SC-1042. |

Two lessons the table carries. **The read-only login was itself 14% of the
load**: scheduled checks reading production through it, far more often than
anybody intended, each logging a clean success. And **the per-table counters
could not have found either one** — they showed `builder_landing_page` being
read from memory, which was true and was not the question.

When ranking, use `total_exec_time` for "what keeps the server busy" and
`shared_blks_read` for "what touches the disk". They are different lists.

## Known, still open

- **The server size is Dane's decision, and it may cost nothing.** Supabase's
  pricing page says: *"In paid organizations, Nano Compute is billed at the
  same price as Micro Compute."* Micro has twice the memory (1 GB) and twice
  the steady disk allowance (500 operations a second, 11 MB a second) of Nano.
  If the project is still on Nano, moving to Micro should not change the bill.
  Check the price on the screen before pressing anything; it restarts the
  database, so expect a couple of minutes of client sites not answering. Small
  (2 GB, about $15 a month) is the next step if swap is still high on Micro.
- **`observe_usage_logs` is 130 MB on disk for about 12 MB of rows**
  (2026-12-15). The November clean-up removed 590,000 rows and Postgres never
  hands that space back, so the rows that remain sit about five to a page that
  holds sixty. It was 95% of the disk reads in the table above, because every
  background clean-up pass walks all of it. `docs/SQL/observe_usage_logs_reclaim_space.sql`
  rewrites it at its real size, once.
  `docs/SQL/observe_usage_logs_ai_spend_index.sql` lets the AI-spend readers go
  straight to their rows, which are 1% of the table.
- **The spill files are Supabase's own dashboard.** 65 runs of the query the
  dashboard uses to list database functions wrote all 1.1 GB of them
  (`temp_blks_written`, login `postgres`). Nothing of ours sorts to disk.
- **`observe_usage_logs` retention — fixed 2026-11-04 (task 86bcy80hd).**
  `routes/index.js` writes one `vercel` / `api_request` row per API request,
  and nothing removed them: 652,161 rows and 128 MB by 2026-11-04, the
  table with the most disk reads in the database. An hourly Vercel cron,
  `/api/observe/usage-logs/prune` (`lib/usageLogRetention.js`), now deletes
  request rows older than **30 days**, at most 10,000 per run in batches of
  1,000, so the first few days work through the backlog without spending the
  disk budget doing it. **The AI-spend rows (`llm_tokens`) in the same table
  are never touched.** Each run logs one `[observe.usage-logs] prune` line in
  the Vercel logs; `complete=false stopped=batch-limit` is normal while the
  backlog lasts. The backlog was gone by 2026-12-15: about 60,000 rows, with
  roughly 1,900 arriving and leaving each day. **The file on disk did not
  shrink with it and never will on its own** — see the entry above.
- **Compute is the whole variable bill.** Derived from the 2026-08-16 meters:
  about $0.0134 per instance-hour, roughly three instances running around the
  clock, so about $7 a week. Egress was at 27% of 250 GB and everything else was
  free. If the bill matters, the lever is how many projects are running, not
  traffic.
