#!/bin/bash
#
# What the schedule (every 10 minutes) actually runs: bring the checkout up to
# date with main, then the watchdog wake below. The relay step that used to end
# this file is gone (SC-791, 2026-11-12): Spirality's `com.starcaster.relay`
# lane does that work against the tracker now. The job keeps its old name,
# `bus-relay`, because its schedule, its heartbeat role and its log all carry it.
#
# WHY THE UPDATE STEP EXISTS
# The relay reads WHO MAY RUN IT out of lib/nodeRoles.js in this checkout, at
# run time. A machine nobody sits at is a machine nobody runs `git pull` on, so
# without this the Mini would keep running whatever code it had the day it was
# set up — and the day that matters is the day ownership changes, when the new
# owner would go on believing the job belongs to the old one. Nothing would
# error. The relay would simply never start, which is the exact shape of the
# failure this schedule was moved to fix.
#
# The update is deliberately timid, and never blocks the wake:
#   - only on the main branch, only with a clean tree, only fast-forward
#   - any refusal is logged and the wake runs anyway on the code that is here
# A background job may keep a checkout current; it may not rewrite someone's
# work to do it.

set -uo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO" || exit 1

# ── THIS IS A BACKGROUND JOB, AND IT SAYS SO ─────────────────────────────────
# The ClickUp budget is one allowance per token for the whole company, and the
# operator's decision (2026-09-03) is that scheduled jobs yield: "You are never
# blocked by a background job." Every child process inherits this, so anything
# this script runs will stop at the reserve instead of spending the budget an
# interactive session is about to need. See scripts/lib/clickupCaller.cjs —
# there is no tty guess anywhere; a scheduled job is one that declares itself.
export STARCASTER_CALLER=scheduled

echo "=== bus-relay $(date '+%Y-%m-%d %H:%M:%S') — $REPO"

# THE UPDATE, AND THE ALARM WHEN IT CANNOT HAPPEN (task 86bbrf2vf).
#
# The five conditions above are unchanged and live in scripts/checkout_currency.mjs
# now: only main, only clean, only fast-forward. That timidity was never the
# bug. What was wrong is what happened AFTER a refusal — an `echo` into a log
# nobody reads, carrying a reason that was sometimes flatly wrong.
#
# On 2026-09-01 this machine could not fast-forward for hours because three
# untracked weekly-report files had become tracked paths in a later commit.
# The branch it fell through to printed "main has diverged from origin", which
# was false: main had not diverged. It was found by hand, and only because
# somebody happened to watch a pull.
#
# So a blocked update now posts to the bus (once per 6h, cleared by the next
# success) and NAMES the blocking files. `--fix` is deliberately NOT passed
# here: displacing a file is reversible, but it is still a decision, and the
# rule that a background job may not rewrite someone's work is the reason this
# step is trusted at all. It reports; a person or an agent session repairs.
#
# Never allowed to fail the wake, like its neighbours below.
npm run --silent checkout:current -- --check || true

# Does the machine still agree with the repo about how often to wake?
# Three answers, never two — and "could not tell" is one of them, said out
# loud. The reasoning and the exit codes live in the script itself.
REPO="$REPO" "$REPO/scripts/bus_relay_interval.sh" "interval: " || true

# THE WATCHDOG, ON EVERY MACHINE — deliberately (NODES Slice E). (These blocks
# used to say "before the ownership check": the relay step at the end asked who
# owned it. That step is gone, so every line here simply runs on every machine.)
#
# A watchdog that runs on the same machine as the job it watches cannot notice
# that machine being switched off, which is the case it exists for. This wake-up
# happens on every machine that has the schedule installed, and on a machine
# that does NOT own the relay it has until now done nothing at all: it wakes,
# reads lib/nodeRoles.js, says whose job it is and exits. That idle wake is the
# one vantage point in the system that survives the owning machine being dead,
# so it is where the check belongs.
#
# THE RELAY OF THE BEATS THEMSELVES, AND IT RUNS BEFORE THE WATCHDOG THAT READS
# THEM — the order is load-bearing, not tidiness (task 86bbw9nbj).
#
# Most jobs push their own shared row inside `--beat`. The two Pulse pipelines
# cannot: their runner lives in the pulse repo and writes only the LOCAL stamp,
# on purpose, so that a beat needs no credential and no network call inside an
# unattended pipeline runner. Something on this side has to carry the stamp the
# rest of the way, and this is it — stated generally (any owned role whose stamp
# is newer than its last push) rather than as a special case, because a role
# whose own push could not reach ClickUp is in exactly the same position.
#
# WHY BEFORE `--check` AND NOT AFTER. `--check` reads the SHARED row and posts to
# the bus when it finds nothing. Run the other way round, the very first wake
# after this ships would read a roll call with no Pulse rows in it, announce two
# perfectly healthy jobs as having gone quiet, and only then push the rows that
# would have prevented it. A false alarm is this feature's own failure mode, and
# that would have been one on day one.
#
# Never allowed to fail the wake, like its neighbours. It answers 0 or 2 and
# never 1: it moves a fact from one surface to another and judges nothing.
npm run --silent heartbeat -- --push-owned || true

# Reads the shared roll call and posts to the bus only when a job has gone
# quiet; it is silent otherwise. Never allowed to fail the wake.
npm run --silent heartbeat -- --check || true

# THE SAME WATCHDOG'S OTHER HALF, AND IT RUNS FROM THE OPPOSITE VANTAGE POINT
# (task 86bbugeda).
#
# Everything above is written around the machine that does NOT own the job.
# That vantage point is the only one that survives the owning machine being
# dead — and it is blind to the failure that cost sixteen hours on 2026-09-03,
# where the Mini was awake, launchd was firing on time, and the work simply was
# not happening. The shared roll call cannot see that: its rows are pushed at
# most once a day, so a perfectly healthy job legitimately reads as 21 hours
# stale, and a reader cannot tell that from a dead one.
#
# The LOCAL stamps can, because they are written on every run. So this line
# asks the local question, and it only ever considers roles THIS machine owns
# (lib/nodeHeartbeat.js -> recencyReport) — on a machine that owns none it
# measures nothing and says so. Its thresholds are derived per role from each
# job's own cadence, measured against 14 days of this machine's real logs; the
# arithmetic and the numbers are in lib/nodeHeartbeat.js.
#
# Separate from the --check above rather than folded into it, because that one
# needs ClickUp to answer and this one does not: a ClickUp outage must not take
# an alarm offline that never needed ClickUp in the first place.
npm run --silent heartbeat -- --stale-check --check || true

# THE OTHER WATCHDOG, IN THE SAME PLACE AND FOR THE SAME REASON (task 86bbqrw3p).
#
# The heartbeat above asks "did a job stop firing?". This asks the question a
# heartbeat structurally cannot: the job fired, and did anything come out?
#
# On 2026-08-31 the build loop fired every hour, exited 0 every time, and the
# queue did not move — 52 queued, 1 in review, the oldest rework PR sitting
# since Aug 25. Every gate was green and every green was honest. A loop that
# runs and achieves nothing writes a full, cheerful log, which reads as health
# and so stops anybody looking; finding it took a morning of reading logs.
#
# On every machine for the same reason the heartbeat is: the machine
# that does NOT own the relay is already awake here doing nothing, and that
# idle wake is the vantage point that survives the owning machine being dead.
#
# Posts to the bus on a STALLED verdict AND on an UNKNOWN one — a reading that
# could not be taken is itself the alarm, and until 2026-09-01 it was the one
# state that reached nobody, because the `|| true` below discards the exit code
# it announced itself with. Each is once per 6h, cleared by the next pass that
# is not in that state. Silent otherwise, and never allowed to fail the wake:
# it exits 1 on a stall and 2 on an unknown, which are findings about the
# pipeline, not this script's failure.
npm run --silent throughput -- --check || true

# THE THIRD WATCHDOG — the one stage that has no owner at all (task 86bbqp68c).
#
# The heartbeat asks "did a job stop firing?". The throughput check asks "the
# job fired, and did anything come out?". Both are about the MACHINES. This one
# is about `Ready to launch`: operator-held, so the loops never touch it, and
# the merge step re-declines a red PR forever without ever escalating.
#
# 86bbkw1mn sat there for six days with Dane's merge approval already given,
# blocked on one failing test out of 1,846. Nothing in the system was watching,
# and the one line that would have fired said "Bottleneck: OPERATOR ... the
# machine side is keeping up" — false in both halves, and it would have told
# him he was the blocker when he was not.
#
# ON EVERY MACHINE, but NOT by inheriting its neighbours' reasoning.
# Theirs is "a watchdog that runs only where its job runs cannot notice that
# machine being switched off", and this check watches ClickUp and GitHub rather
# than a machine, so that argument is not available to it. The reason it
# belongs here anyway is row 2 of its own table: *approved, green, and still
# not merged* is exactly what a dead merge step looks like, so a check that ran
# only where the loops run could not see the case where the loops are not
# running at all.
#
# Posts to the bus only when something is stuck, once per ticket per REASON per
# 6h, cleared when the ticket stops being stuck — and it asks the pipeline
# switch first, so it stays quiet while Dane has the deck. Never allowed to
# fail the wake: it exits 1 on a finding and 2 on a cannot-tell, both of which
# are readings, not this script's failure.
npm run --silent stale-ready -- --check || true

# THE FIFTH WATCHDOG — he replied, and nothing moved (task 86bbvr4w3).
#
# The four above watch the machines and one operator-held stage. This watches
# the OTHER operator-held stage, `Needs your input`, and specifically the one
# shape there that means a machine dropped something: an answer of Dane's that
# is newer than the question and has still not released the ticket.
#
# On 2026-09-06 he answered `C` on 86bbv8nvy at 09:40. The 09:46 relay pass
# delivered the answer, ran out of ClickUp request budget before it could move
# the ticket, reported that honestly — into a bus post the SAME rate limit
# skipped — and every later pass read the answer as already relayed and did
# nothing at all. It sat 3.5 hours until he found it himself. The retry that
# stops that being permanent is in busRelayPlan.js; this is the alarm for every
# other reason the move might still not happen.
#
# Here the neighbours' own reasoning applies directly, unlike stale-ready's:
# the failure being watched for is the RELAY not finishing its move, so a check
# that ran only where the relay runs could not see the relay being dead. This
# wake happens on the machine that does not own it, which is the vantage point
# that survives the owning machine being off.
#
# Its threshold is 30 minutes (three relay passes), so it takes a fresh reading
# every 20 rather than hourly — an hourly read against a half-hour window is a
# check that looks like it works. Posts once per ticket per REASON per 6h,
# cleared when the ticket stops being stuck, and it asks the pipeline switch
# first. Never allowed to fail the wake: it exits 1 on a finding and 2 on a
# cannot-tell, both of which are readings, not this script's failure.
npm run --silent stale-answer -- --check || true
# THE SIXTH WATCHDOG — can production reach the YouTube download helper?
# (ticket 86bccrz1v)
#
# On 2026-10-04 Acquire Video said only "fetch failed". The helper on the Mini
# was healthy the whole time; the Tailscale tunnel that gives it a public
# address had been off for 24 days, and nothing asked, because `youtube-media`
# is a service with no beat. This probes the PUBLIC address — localhost answered
# throughout the outage — and posts once per 6h while it fails, one all-clear
# when it answers again.
#
# On every machine, for the reason its
# neighbours give: the wake on the machine that does not own the helper is the
# one vantage point that survives the Mini being off. Never allowed to fail the
# relay: 1 is UNREACHABLE and 2 is CANNOT TELL, both readings, not failures.
npm run --silent worker-watch -- --check || true
# THE WATCHDOG AFTER IT — can inbound email reach StarCaster? (SC-1048)
#
# From 2026-11-30 to 2026-12-15 no mail to an alphire.agency address was
# forwarded: Resend's webhook was still on www.starcaster.pro after SC-943
# fenced the API to app.starcaster.pro, so every call was refused 403 and Resend
# switched the webhook off. Nothing said so; it was found while Dane waited on
# a Stripe verification email. This reads Resend's webhook list, then probes
# the address it calls (an unsigned POST must answer 401 BAD_SIGNATURE).
# `--scheduled` keeps it to one real reading an hour; it posts once per 6h with
# one all-clear, like its neighbours. On every machine, for their reason.
# Never allowed to fail the wake: 1 is ALARM and 2 is CANNOT TELL.
npm run --silent inbound-mail-watch -- --scheduled || true
# THE SEVENTH — is a Site Import waiting with nothing to run it? (ticket 86bctakm0)
#
# alphire.agency sat queued 14 days and wavecenter.com 15, because nothing ran
# the import worker and nothing said so. The worker now runs on a schedule;
# this names any job queued over an hour without a claim, ONCE per job, and one
# all-clear when it is picked up. Unlike its neighbours it posts only from the
# machine that owns `site-import-worker` (it decides that itself), because
# "once per job" is only true with one poster; the owning machine being off is
# the heartbeat's to catch. Never allowed to fail the wake: 1 is WAITING and 2
# is CANNOT TELL, both readings, not failures.
npm run --silent site-import-watch -- --check || true
# THE EIGHTH — did a merged database change ever reach production? (ticket 86bcu8ftx)
#
# Code deploys itself on merge; its docs/SQL file waits for somebody to run it
# by hand, and nothing checked that anybody did. On 2026-10-28 the Outreach
# screen and the sign-in window failed on the live site over sixteen merged,
# never-run files, some two weeks old. `schema:check` could not see it: it
# compares production with a snapshot of production, and an unapplied file
# changes neither. This compares production with what docs/SQL declares.
# Posts only from the relay's owner, once a day per file until production has
# it, one all-clear when it does. It READS production at most once an hour, or
# at once when docs/SQL changed (SC-1042): every wake used to read the structure
# of every table, 2,593 times in three weeks, on a database short of memory. Never allowed to fail the wake: 1 is
# UNAPPLIED and 2 is CANNOT TELL, both readings, not failures.
npm run --silent sql:unapplied -- --check || true
# THE ELEVENTH — do GitHub's checks test against the Spirality release the
# lanes run? (SC-870, replacing SC-868's copy-drift check)
#
# StarCaster used to run a copy of Spirality's ticket door in loop/, copied by
# hand; on 2026-11-17 that copy was eight hours behind a fix and a build pass
# handed Dane SQL with no clickable link (SC-832). The copy is gone: the lanes
# run Spirality's own release, and StarCaster's scripts read the same folder
# (lib/spirality.cjs). The one thing left that can fall behind is
# .spirality-release, the release GitHub's checks download. This compares it
# with the release StarCaster's lanes ran last on this machine. Posts only from
# the relay's owner, once a day while OUT OF STEP or CANNOT TELL, one all-clear
# when they match again. Never allowed to fail the wake: 1 is OUT OF STEP and
# 2 is CANNOT TELL, both readings, not failures.
npm run --silent spirality:pin -- --check || true
# THE TENTH — does any client site link to a page that no longer exists?
# (ticket 86bcxn69z)
#
# Links store the page itself now, so renaming a page cannot break one —
# deleting it still can. The Pages screen warns at the moment of deleting; this
# is the backstop across every project. ONCE A WEEK (it stamps itself, so all
# but one wake a week exit 0 having done nothing; until SC-1042 its heartbeat
# overwrote that stamp and it ran on every wake), read-only, and it reports on
# ONE ClickUp ticket, "Broken links on client sites", rewritten in place, with
# Dane assigned only while it lists something — never on the bus, by his
# decision. Runs only on the machine owning `broken-links-check` (it decides
# that itself). Never allowed to fail the wake: 1 is BROKEN LINKS FOUND and 2
# is CANNOT TELL, both readings, not failures.
npm run --silent broken-links -- --check || true
# THE NINTH — has an AI key run out of credit or been refused? (ticket 86bcvhfht)
#
# On 2026-10-30 Write with AI and outreach posting stopped on "credit balance
# is too low", and credit bought in Dane's Individual Org did not help: the key
# bills a different Anthropic organization, and nothing said which. The
# outreach worker had logged CANNOT_TELL for two days with nobody told. This
# probes every AI key (the website's from Doppler prd, the Mini's OpenClaw copy)
# with a one-token request, names the ACCOUNT each bills, and posts once per 6h
# per dead key, one all-clear when it works — and once per 6h when a key has
# been UNREADABLE for over an hour, because a check that stays blind is the
# two-days-of-CANNOT_TELL failure again. Only the relay's owner posts, so
# nothing is said twice. Never allowed to fail the wake: 1 is a dead key and 2
# is CANNOT TELL, both readings, not failures.
npm run --silent ai-keys -- --check || true
# THE TWELFTH — does OpenClaw on the Mini follow the AI switch? (SC-874)
#
# Dane, 2026-11-18: "We need to set up Openclaw so we can point it at any
# active API in the system." Settings › APIs decides which AI provider every
# website feature uses; OpenClaw on the Mini used the order its installer
# wrote. This reads the switch (Outreach's own order once it has one) and, when
# it differs from OpenClaw's, rewrites OpenClaw's models and restarts it,
# never while something is talking to it. A switched-on provider OpenClaw has
# no key or model for is posted, and an unreadable switch leaves OpenClaw alone
# and says CANNOT TELL. Runs only where the `openclaw` role lives (it decides
# that itself). Never allowed to fail the wake: 1 is a provider left out and 2
# is CANNOT TELL, both readings, not failures.
npm run --silent openclaw:sync -- --check || true

# THE ONE REPAIR, on the idle wake (task 86bbtnk3k — audit Phase 4). The sweep
# became reachable on 2026-09-02 and was then called by nothing, which is the
# defect that opened that morning's stall report wearing a new coat. It rides
# here for the same reason every sentinel above does: this wake happens on the
# machine that does NOT own the loops too, and that vantage survives the
# owning machine being dead — which is precisely when the marker step's usual
# runner (the next loop pass) no longer exists. Writes are evidence-based
# only; unmarked strandings are POSTED, never auto-applied
# (scripts/builder/repair.js carries the whole safety argument). Throttled to
# one fresh reading per half hour; findings post once per 6h, cleared by the
# next clean run. Never allowed to fail the wake, like its neighbours.
npm run --silent repair -- --check || true

# THE BACKUP, ON THE SAME IDLE WAKE (ticket 86bc1c1zb).
#
# Every watchdog above asks whether this machine is WORKING. This one asks the
# question none of them can: if it stopped existing tonight, what would come
# back? On 2026-09-15 the answer for the Mini — the machine running the relay,
# both loop lanes, the pulse, the weekly report and two Pulse pipelines — was
# "nothing". `tmutil destinationinfo` said "No destinations configured", and no
# drive had ever been attached.
#
# NOT ITS OWN SCHEDULE, DELIBERATELY. A ninth plist is a ninth thing to install
# on a replacement machine, in the step of the rebuild that is already the
# weakest — and a job with its own schedule can stop firing quietly, which is
# the whole failure the heartbeat above exists to catch. Riding a wake that is
# already watched means the backup cannot silently die without the alarms that
# are already here noticing.
#
# NOT OWNED BY ONE MACHINE, also deliberately, and for a different reason
# from its neighbours: this is not an exclusive job. Each machine backs up
# ITSELF, into its own folder in the repo, so two machines running it in the
# same minute touch disjoint paths and there is no race to lose.
#
# `--scheduled` makes the stamp decide, not the clock: the relay wakes every ten
# minutes and a backup is a daily thing, so all but one wake a day exits 0
# having done nothing and said why. Never allowed to fail the wake — it exits
# 1 when something could not be captured and 2 when it could not take a reading
# at all, and both are findings about the backup, not about this script.
npm run --silent backup:node -- --scheduled || true

# THE RELAY STEP ITSELF IS GONE (SC-791, slice 1, 2026-11-12).
#
# This line used to be `npm run --silent clickup -- bus-relay`: the ClickUp
# relay that moved Dane's answers, merged on his word and posted the merge
# notices. StarCaster moved to the tracker on 2026-11-12 (SC-790), the new
# ticket door has no `bus-relay` command, and from then on this job failed on
# every wake with exit 2. Spirality's own relay lane, `com.starcaster.relay`,
# does that work against the tracker now, so there is nothing left here to
# replace it with: what remains of this job is the watchdog wake above.
#
# So this job now succeeds when it reaches its last line. Every step above is
# `|| true` and reports its own findings to the bus, which is the tracker's
# bus now too (scripts/lib/clickup.cjs -> postBusMessage). The beat still
# says "this wake ran", which is what the roll call needs to see: a schedule
# that stopped firing is still the thing worth an alarm.
#
# WHAT WENT WITH THE RELAY STEP, ON PURPOSE: the `report:failure` call that ran
# when the relay exited non-zero. There is no step left whose failure is this
# script's own, so there is nothing for it to report: each watchdog above posts
# its own finding, and a step that crashes outright leaves its reason in this
# log. So the wake exits 0 and beats even when every check above failed. What
# still raises an alarm is the wake NOT RUNNING (the roll call and the stale
# check), which is the failure only this job can show.
echo "=== exit 0"

# A beat on every completed wake. Recorded locally every time (free, offline);
# pushed to the shared roll call at most once a day. A pass on a machine that
# does not own `bus-relay` beats too, and that is correct: the report only
# counts the OWNER's row, so a non-owner's beat cannot make a dead wake on the
# owner look alive. The beat also clears this job's failure and silence alarms
# (left over from the weeks it failed), so a new fault is announced at once.
npm run --silent heartbeat -- --beat --role bus-relay || true

exit 0
