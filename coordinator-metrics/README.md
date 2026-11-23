# coordinator-metrics

A cross-client dashboard showing the volume of coordination work behind each
client's hiring: how many interviews were scheduled, for which roles, over
what period, and how much of that work was re-done because something moved.

One tab per client, plus an all-clients overview. Internal-facing: a single
shared login sees every tab.

Unlike `candidate-dashboard/`, which is a live work queue deployed once per
client, this is one deployment holding every client's Ashby key and twelve
months of history in a local SQLite file.

## What it measures

Per client, over a rolling twelve months:

| Metric | Where it comes from |
|---|---|
| Interviews coordinated | One per interview event, candidate-facing and debriefs |
| Interview hours | Sum of each event's `endTime - startTime` |
| Candidates scheduled | Distinct candidates behind those events |
| Roles supported | Distinct jobs with interview activity |
| Interviewer seats filled | Every interviewer on every event — a five-person panel is five |
| Average panel size | Seats ÷ events |
| Reschedules | Derived, plus directly observed — see § Reschedules |
| Cancellations | Cancelled schedules that were never re-booked |
| Candidate drop-offs | Applications archived *after* reaching a scheduled interview |
| Short-notice bookings | Booked under `SHORT_NOTICE_HOURS` before the slot starts |
| Out-of-hours interviews | Starting outside local business hours |
| Median booking turnaround | Schedule created → its first event booked, see § Turnaround |
| Busiest day | The single heaviest day in the window |

Broken down by role, by interview stage, by day/week/month, and by
day-of-week × hour. Every comparison is period-over-period — this period
against the one before it. There are no targets, by design: nobody has to
own a number somebody invented.

## Counting rules

**Counted:** candidate-facing interview events, debriefs, and candidate meals.
**Excluded:** holds, logistics and internal blocks.

A candidate meal is coordinated candidate time, not a logistics block.
Checked against Forus's live data: all 469 meal events are attached to a
named candidate's application, 463 sit in an Onsite stage, and the median
has two interviewers blocked out — a coordinator finding a slot and booking
two to six people around it. Poetic's are the same (`FDE Work Trial Lunch`
/ `Dinner`). Excluding them was dropping 706 real events across three
clients. Meals are counted, and also reported as a named sub-count on each
tab so the composition of a total is on the page rather than in the source.

One rule applies to all five clients rather than per-client settings:
divergent definitions would make the combined row meaningless. Only Forus
has logistics blocks at all, so a per-client rule would hide one client's
ATS hygiene behind a setting rather than solve a real difference.

Debriefs are identified by Ashby's own structured `isDebrief` flag on the
interview definition, so they need no per-client configuration.

Holds are not structured anywhere in Ashby, so they are matched on interview
*title* keywords, which differ per org. **Matching is on whole words, not
substrings** — as a substring rule this silently excluded 297 real interviews,
because "hold" appears inside "Stakeholder Conversation" (241 events),
"lunch" inside "Lunchtime Chat" (44) and "break" inside "Breakfast with
Kesava" (12). This is not hypothetical: Forus's
live `interview.list` contains "External Hold", "[Forus] Arrival + Set Up",
"[Forus] Account Strategy Work Time" and "Dinner with Forus" sitting
alongside genuine interviews. Defaults are in `src/config.js`
(`DEFAULT_EXCLUDED_TITLE_KEYWORDS`); override per client with
`EXCLUDED_TITLE_KEYWORDS_<ID>`.

**Run `npm run check-client -- --client=<id>` against a new client before
trusting the defaults.** It prints every interview title, which ones the
current keywords would exclude, whether the org uses `isDebrief` at all, and
what twelve months of their data will cost to pull.

## Who this is for

Internal to Carrara leadership. The client tabs carry an "areas to work
on" panel naming roles and stages where cancellations were never
rebooked, with links to individual candidate records. Not for
distribution to clients or to coordinators. One shared password; the
page states this on itself.

## Results metrics

Five measures of how well the work ran, separate from how much of it
there was. All are lower-is-better, and the UI colours them by
improvement rather than by sign.

| Metric | Derived from |
|---|---|
| Booking turnaround | `application_stages.entered_at` → first event's `createdAt`, in business hours |
| Time between stages | Last interview of one stage ending → first interview of the next starting |
| Short-notice bookings | Share confirmed under `SHORT_NOTICE_HOURS` before start |
| Cancelled, never rebooked | Cancelled schedules with no later schedule for the same application and stage |
| Reschedule rate | Rounds (application + stage) with more than one schedule, or a directly observed start-time change |

**These are not comparable between clients.** Each reflects that
client's own interview mix, stage design and volume, so they live on
client tabs measured against that client's own prior period. The
Overview shows a range with no client named, and nothing ranks clients
on them. They are also not individual performance measures: several
coordinators work a client, and Ashby records only who created a
booking, not who chased or re-planned it.

Deltas compare against the equivalent prior period and are **suppressed
below 30 prior events**. The full window is labelled a baseline and
carries no comparison: targets come from watching these, not from
unexamined history. Deltas are never shown on a raw count.


**Booking turnaround by stage.** Click the booking turnaround tile on a
client tab to split it by interview stage: bookings and share, median,
90th percentile, and what the overall median would be without that stage.
Stages slower than the overall median are marked, and each stage's change
since the previous period is shown beside its median. Stages with fewer
than 5 bookings in the window are pooled into "Other stages".

Where a client uses Ashby **stage groups**, rows are groups, in pipeline
order, with the stage names inside each listed underneath, so the same
round named differently across job plans counts together. Stages outside
a group keep their own row.

## Roles

**A role is one Ashby job record, keyed by job id — never by title.** The
title is display-only. So the role count is the number of job records with
interview activity, not the number of distinct titles, and two reqs that
share a title stay two rows.

Three consequences, all confirmed against Luminai's live job records:

- **Related titles are not merged.** "Forward Deployed Engineer",
  "Forward Deployed Engineer, Team Lead" and "Forward Deployed Engineer -
  New Grad" are three reqs at three levels and stay three rows (374, 4 and
  15 events respectively). Folding them into one number would overstate a
  single req. Same reasoning `candidate-dashboard` records for same-titled
  interview records: same-titled duplicates are not reliably equivalent, so
  they are surfaced, never absorbed.
- **Exactly-equal titles are numbered, not merged.** Luminai has two
  "Deployment Strategist" reqs, one closed in August 2025 and one opened in
  April 2026. They render as "(1)" and "(2)", oldest req first — the same
  convention `candidate-dashboard` uses for duplicate department names.
  Without it they are two identical lines that read as a rendering bug.
- **Trailing whitespace is trimmed for display only.** Ashby titles carry
  it often — 5 of Luminai's 22, 3 of Forus's 85. It never affects a count,
  because grouping does not touch the string.

Job records whose trimmed, lowercased title exactly matches
`EXCLUDED_JOB_TITLES_<ID>` are dropped from every total, and the count of
dropped events is shown on the page rather than vanishing silently. The
match is exact and not a substring specifically so a real "Test Engineer"
role is never deleted by a rule meant for a "TEST" req.

## Interview definitions

`interview.list` does not return every interview definition an org uses,
and there is no parameter that makes it: it returns 83 for Luminai whose
events reference 118 more, `includeArchived` changes nothing, and the
missing ones are not archived — the most-used one resolves through
`interview.info` reporting `isArchived: false`.

This matters because an event with no resolvable title cannot be tested
against the hold-exclusion keywords, and its `isDebrief` flag is unknown.
Before this was fixed it affected 88% of Forus's events, 79% of Poetic's
and 70% of Luminai's, and it failed in one direction only: holds were
counted as interviews, and debriefs were undercounted.

`syncInterviewDefinitions()` resolves the gap by id through
`interview.info` at concurrency 8 — 1,266 distinct ids across all five
clients on first run, then only genuinely new ones, since definitions are
stored once. The dashboard shows when definitions were last resolved and
how many events (if any) still have no title, because new unresolvable ids
appear over time and this can go stale again.

## Reschedules

**Ashby stores no reschedule history.** This was checked across schedule
fields, event fields, `application.listHistory` and `extraData` against a
live sample — only an event's *current* `startTime` exists, never a log of
what it used to be. There is also no cancellation reason: a `Cancelled`
schedule carries no field distinguishing a decline from a reschedule from a
candidate dropping out.

So this app reports two different numbers, and labels both on the page:

- **Derived** (covers the full twelve months). A cancelled schedule whose
  application and interview stage got a *new* schedule afterwards is counted
  as a reschedule; one that was never re-booked is counted as a
  cancellation. This is an inference, not something Ashby reports, but it is
  the only way to see the period before this app existed.
- **Observed** (exact, but only forward). Each sync compares every event's
  `startTime` against the last value stored and records a row when it
  changes. Necessarily starts at zero the first time a given event is seen.

The observed figure overtakes the derived one in usefulness as history
accumulates. Until then the derived number is what the headline shows.

**Interviewer RSVP declines are not available at all.** Ashby exposes no
attendance or RSVP field on an event's interviewers. A real decline signal
lives in Google Calendar attendee status — which `scheduling-worker/` does
for Poetic, at the cost of per-client OAuth. Out of scope here on purpose.

## Turnaround

`Median booking turnaround` measures a schedule being created to its first
event being booked, and deliberately excludes gaps under a minute.

When a coordinator books directly, Ashby creates the schedule and the event
in the same instant, so the gap is zero. Those dominate the sample:
including them put Forus's median at 0h against a 90th percentile of 23.4h,
a number that described nothing. The tile shows how many schedules genuinely
waited and how many were booked outright, so the split is visible rather
than averaged away.

## How the data gets here

Two sync passes, both read-only against Ashby:

- **Full**, nightly at `FULL_SYNC_HOUR`. Twelve months of
  `interviewSchedule.list`, the reference tables, and a refresh of every
  application that is still Active.
- **Incremental**, every `INCREMENTAL_MINUTES`. Only schedules created
  inside `INCREMENTAL_DAYS`.

`interviewSchedule.list` filters on `createdAfter` and has **no
`updatedAfter`**. A schedule created four months ago that gets cancelled
today still has an old `createdAt`, so the incremental pass cannot see it —
only the nightly full sync will. `INCREMENTAL_DAYS` is the dial for how much
of that lag you are willing to accept.

### Why applications are fetched one at a time

`application.list` returns every application an org has ever received:
242,611 on Forus and 236,896 on January at first backfill, of which roughly
8,000 each ever reached a scheduled interview. Sweeping it took 27 minutes
of the first full sync and stored 254MB nobody queries — and it gets worse
every year the client keeps hiring.

So applications are resolved *after* schedules and *from* them: the ids
referenced by stored schedules, fetched individually through
`application.info` at concurrency 8 (the limit `candidate-dashboard` already
runs that endpoint at without being rate-limited). On a first run that is
~8,000 calls; afterwards it is the handful of genuinely new candidates.
Pruning the unreferenced rows took the database from 254MB to 37MB and
changed no metric.

Measured on the production backfill of 15 October 2026: 21 minutes wall
clock for all five clients at `CLIENT_CONCURRENCY=2` — Forus 734s (21,366
schedules, 18,268 events, 7,483 applications), January 250s, Poetic 157s,
Runlayer 65s, Luminai 45s.

Anything referenced by a schedule but missing from the database renders as
"Unknown role", so this step is not optional: before it existed, 132 of
Runlayer's 730 events — 18% of the dashboard — sat under Unknown role.

## Alerts

Significant slowdowns and changes are flagged on a banner at the top of the
dashboard and sent as a once-a-day Slack DM. Every alert compares **the last
7 complete days against the average of the 4 weeks before** and fires at
**±15%** (`ALERT_THRESHOLD_PCT`). Today is never in the current window — it
is only partly elapsed.

Alerts watch the **Carrara-coordinated** scope only: work booked by someone
on that client's roster. The client's own team's volume is theirs to watch.
Ended engagements never alert.

| Alert | Fires when | Per |
|---|---|---|
| Interview volume | Interviews we coordinated move 15%+ either way | Client |
| Rework | Reschedules + cancellations on our work rise 15%+ | Client |
| Booking turnaround | Median stage-entered → booked (business hours, as on the Results tile) slows 15%+ and by at least an hour | Client, coordinator |
| Overdue scorecards | Interviews we booked, more than `FEEDBACK_OVERDUE_HOURS` past with no scorecard, rise 15%+ | Client |
| Waiting on next step | Active candidates last interviewed by us `NEXT_STEP_WAIT_DAYS`+ ago with nothing booked since rise 15%+ | Client |
| Bookings | Interviews a rostered coordinator booked move 15%+ either way | Coordinator |
| Stale data | A client's last good sync is older than `ALERT_STALE_SYNC_HOURS` | Client |

**Small-number guards.** 6 interviews against an average of 5 is +20% and
means nothing, so a count must also move by `ALERT_MIN_CHANGE` and one side
must reach `ALERT_MIN_BASELINE`. Turnaround needs `ALERT_MIN_SAMPLE`
bookings in each window. Anything at twice the threshold is marked major.

**Overdue scorecards and waiting candidates are snapshots.** Ashby keeps no
history of either, so each evaluation stores a daily snapshot
(`alert_snapshots`) and compares today against their average. These two
stay quiet until a week of snapshots exists.

**Per coordinator** uses the roster, matched exactly as everywhere else,
pooled across every active client. These are workload signals, not
performance measures — Ashby records who created a booking, not who chased
it — so they go to the Slack DM only unless
`ALERT_BANNER_SHOW_COORDINATORS=true`.
People listed in `ALERT_EXCLUDE_COORDINATORS` (default: Hayley Samuels)
never get per-coordinator alerts; their bookings still count toward their
clients' figures.

**Stale data pauses alerts.** A sync that has quietly stopped looks exactly
like a collapse in volume, so a client whose last good sync is too old gets
one "data is stale" alert instead of a misleading set.

**Holidays will trip the volume alert.** A Thanksgiving week is a real 15%+
drop; the alert clears once normal volume returns.

The DM goes out on the first sync after `ALERT_DIGEST_HOUR` in
`ALERT_TIMEZONE`, lists alerts that started since the last one plus any back
to normal, and never repeats an alert that is still open. It needs a Slack
app installed in **Carrara's** workspace with `chat:write`, `im:write` and
`users:read.email`: set `SLACK_BOT_TOKEN` and either `ALERT_SLACK_USER_ID`
or `ALERT_SLACK_EMAIL`. Without them the banner still works.

## Friday summary

Every Friday at `WEEKLY_SUMMARY_HOUR` (15:00) in `ALERT_TIMEZONE`, the same
Slack DM as the alerts gets a summary of the work week, written to be
forwarded as-is:

- **Overall**: interviews coordinated, interview hours, booking speed
  (median stage-entered → booked, business hours, pooled across clients),
  and next week's load.
- **By client**: interviews coordinated per active client.
- **Open alerts**: anything currently flagged at client level.

Everything is Carrara-coordinated work at active clients, Monday through
Friday, compared with the **same weekdays** in each of the previous 4
weeks. Interviews count by the day they run, so Friday's later interviews
are already in. Flags use the alert rule (15%, red at 30%, same
small-number guards); booking speed is flagged only when it slows.

**Next week's load** compares what is on the calendar for next Mon–Sun now
with what was on the calendar for the following week at the same moment in
each baseline week. Against whole finished weeks it would always read low.

A **thread reply** lists each rostered coordinator's bookings this week and
their median time to book — for Hayley, not for forwarding. Same rules as
the per-coordinator alerts: exact roster names, alphabetical, excluded
people left out, workload rather than performance.

Preview it any time at `GET /api/weekly-summary`. Turn it off with
`WEEKLY_SUMMARY_ENABLED=false`.

## Run locally

```bash
cp .env.example .env     # then fill in DASHBOARD_* and one ASHBY_API_KEY_<ID>
npm install
npm run sync -- --kind=full --client=<id>
npm start
```

Quote hex accent colours in `.env` (`CLIENT_ACCENT_COLOR_X="#1d3efc"`) —
dotenv reads an unquoted `#` as a comment and the tab silently loses its
colour. Railway variables are not parsed by dotenv, so no quotes there.

## Adding a client

1. `npm run check-client -- --client=<id>` (or with `ASHBY_API_KEY` set, for
   one not configured yet). Read the interview titles it prints.
2. Add `<id>` to `CLIENTS` and set `ASHBY_API_KEY_<ID>`, `CLIENT_NAME_<ID>`,
   `CLIENT_TIMEZONE_<ID>` and optionally `CLIENT_ACCENT_COLOR_<ID>` and
   `EXCLUDED_TITLE_KEYWORDS_<ID>`.
3. Redeploy, then `POST /api/sync?kind=full` to backfill the new tab.

Configured today: January, Forus, Luminai, Poetic, Runlayer, Profound
(ended), Pace and LiteLLM. Polymarket, OpenAI Foundation, Source Foundry
and Modal have no key provisioned yet.

Profound's engagement has finished, so it carries `status=ended`: its
figures cover its own fixed date range, it is excluded from
current-period numbers and the weekly trend, and it is included in
12-month volume totals, which is the point of keeping it. Ended clients
are collapsed behind a dropdown in the tab bar rather than sitting
alongside live ones. When pre/post-Carrara is built, Profound must be
excluded from it — we built their Ashby instance, so there is no
pre-Carrara history to compare against and a baseline of nearly zero
would read as a transformation.

**Pace and LiteLLM are `client-scheduled` TODAY, and both will need
flipping to `carrara-scheduled` as the handover completes.** Added 3
November 2026. Neither had a single Carrara-created booking in the
12-month window when they were onboarded:

| | Pace | LiteLLM |
|---|---|---|
| Their own scheduler | Kitty Qu, 667 of 687 | Joanna Samuels, 506 of 532 |
| Carrara bookings | 0, ever | 2, both November 2026 |

Pace's handover had not begun; LiteLLM's started in November, with
Joanna's volume falling from 113/month in June to 2. Classifying them
`carrara-scheduled` before the work is actually ours puts ~1,170
interviews we never touched into the headline denominator and cost six
points off the Overview share, which is the same distortion the flag
exists to prevent at Forus. Flip each one when its Carrara share is
material, not when the contract says so.

`Prep` is excluded at Pace: 7 events, each attached to a candidate but
averaging 0.1 interviewers, against Coffee Intro's 2. A block, not an
interview. Coffee and Coffee Intro stay counted, as Forus's meals do.

Sadiqeh Agah is back on the roster as of 12 November 2026. She had been
removed because she matched no scheduled work at any configured client —
she owns OAIF and Source Foundry, neither of which had a tab. OAIF now
does, and she books the majority of it (247 of its 413 attributed
schedules), so she is rostered there explicitly and restored to the
shared fallback list. Source Foundry is still not onboarded.

## Where the roster comes from

Each client's `CARRARA_COORDINATORS_<ID>` is set from the **Coordinator
Client Allocations** tracker in Notion (Coordinator Corner → Hayley
Only), using its **Owners** column — not the Support column, and not
the shared default list.

It is Owners **plus anyone with real historical work at that client**,
and the second half is load-bearing. The tracker records who owns an
engagement *now*; the dashboard covers twelve months. Taking Owners
alone would have moved 4,180 events of genuine Carrara work into the
"client's own" scope and reported it as never having been ours:

| Client | Dropped by Owners-only | Events |
|---|---|---|
| Profound | Meredith Faria | 2,557 |
| January | Maggie Stout | 1,091 |
| Forus | Anna Jones | 307 |
| Luminai | Hayley Samuels | 225 |

Profound is the clearest case — Meredith booked more of it than either
listed Owner — and it is not an exception to carve out, it is what a
current-allocation list does to a historical window at every client.

Support coordinators (Aizel, Cath, Ria, Shayne) are deliberately not
included. None of them appears as a scheduler in any client's data, so
adding them would only produce standing "no matching work" warnings.
Add one the first time their name shows up on a schedule.

**Keep these in step with the tracker as allocations change**, and when
removing someone, check they have no historical work at that client
first — the rule is Owners ∪ past workers, never Owners alone.

## OAIF

Onboarded 12 November 2026, PT, `carrara-scheduled`, roster Sadiqeh Agah.

The engagement flag was **checked against the data rather than assumed**,
which is the rule that Pace and LiteLLM exist to enforce. Here the
default turned out to be right:

| | |
|---|---|
| Sadiqeh Agah | 247 schedules |
| Emily Kasper (OAIF) | 98 |
| unattributed | 65 |
| Catherine Ardila (OAIF) | 3 |

That is 323 of 411 events coordinated, 79%. Genuinely our work, unlike
Pace at zero and LiteLLM at two, so it stays `carrara-scheduled`.

No per-client title exclusions were needed. The shared defaults already
remove `Break` (3 events) and nothing else on the tab is a block —
every other title averages at least one interviewer, including the ones
that read like blocks at a glance (`Work Session`, `Greeting`,
`Meet & Greet`), which are candidate time and counted as Forus's meals
and Pace's `Coffee Intro` are.

**Its history starts 17 September 2026, not twelve months back**, because
that is when the engagement started. Period-over-period comparisons on
this tab rest on about two months, so read the prior-period deltas with
that in mind until the window fills.

## Time zones

Each client tab buckets days, weeks and the heatmap in that client's own
`CLIENT_TIMEZONE_<ID>`, so "interviews on Tuesday" matches the Tuesday their
coordinator actually worked. The overview tab re-buckets in
`OVERVIEW_TIMEZONE`.

Use an IANA name, never a fixed abbreviation. Node silently resolves "EST"
to `America/Panama`, which never observes daylight saving, so it reads an
hour out for roughly eight months a year instead of failing.

## Charts

The current day and the in-progress week are drawn faded, as is anything
already booked ahead. Those columns are incomplete, not low — at full
strength every chart ends in a cliff that looks like a collapse in volume.

## Storage

Everything lives in one SQLite file (`metrics.sqlite`) via Node's built-in
`node:sqlite`, so there is no native build step and nothing for a deploy to
compile.

**It must sit on a Railway volume.** Without one, a redeploy throws away the
twelve-month backfill — recoverable, at the cost of a long re-sync — *and*
the observed-reschedule history, which is not recoverable from Ashby at all.

## Backups and restore

The database is snapshotted after each nightly full sync and uploaded
to a private Cloudflare R2 bucket. Most of the file is re-derivable
from Ashby at the cost of a ~21-minute backfill; the `reschedules`
table is not — it only ever accrues forward from the first sync.

### Why R2 and not Railway's own volume backups

Railway offers scheduled volume backups, and they do not solve this.
They require a Pro plan, and more importantly they are **deleted along
with the volume they protect** — so they cover an accidental `DELETE`
or a bad migration, but not the volume going away, which is the case
worth insuring against. An off-site copy on a different provider is
the only thing that covers it.

The cost of this route, accepted knowingly: the dumps contain
`candidate_name` and `scheduled_by_email` for every client, so whoever
holds the R2 keys can read six clients' candidate data. The bucket is
private. GitHub Actions artifacts were rejected for the same reason —
repo read access is the whole engineering team, against a dashboard
password held by very few.

### Is it actually working?

`/api/config` reports `backup.volumeLossCovered`. It is true only when
a real upload succeeded, off-site, within the last 48 hours — never
from configuration being present, which reported "covered" once while
nothing had ever been uploaded. The smoke test fails on it.

```bash
npm run backup      # snapshot, verify, upload now
npm run backups     # list what is in the bucket
```

### Pulling a backup down

Needs the four `BACKUP_S3_*` variables in the environment; works from
any machine, which is the point — recovery must not depend on the
platform that lost the volume.

```bash
npm run backups -- --latest --out ~/coordbots-backups
```

Or a specific one, using a key from `npm run backups`:

```bash
npm run backups -- --get coordinator-metrics/metrics-2026-10-27T16-22-46Z.sqlite.gz --out ~/coordbots-backups
```

### Verifying one

Never trust a dump you have not opened.

```bash
gunzip -c ~/coordbots-backups/<filename> > /tmp/restore.sqlite
node -e 'const {DatabaseSync}=require("node:sqlite");const db=new DatabaseSync("/tmp/restore.sqlite",{readOnly:true});console.log("integrity:",db.prepare("PRAGMA integrity_check").get().integrity_check);console.log("observed reschedules:",db.prepare("SELECT COUNT(*) n FROM reschedules").get().n)'
```

`reschedules` is the table to check. Everything else can be rebuilt
from Ashby with a full sync; that one cannot.

### Putting one back

```bash
railway volume files --volume coordinator-metrics-volume upload /tmp/restore.sqlite /metrics.sqlite.incoming
railway ssh "cd /data && mv metrics.sqlite metrics.sqlite.displaced && mv metrics.sqlite.incoming metrics.sqlite && rm -f metrics.sqlite-wal metrics.sqlite-shm"
```

Then restart the service. The stale `-wal` and `-shm` sidecars must
go: left beside a different database file they are replayed over it.
Keep `metrics.sqlite.displaced` until the dashboard has been checked.

### Taking a dump straight off the volume

Independent of R2, for when you want a copy before something risky:

```bash
railway ssh "cd /app && BACKUP_DIR=/data/manual npm run backup --silent"
railway volume files --volume coordinator-metrics-volume download "/manual/<filename>" ~/coordbots-backups/<filename>
railway ssh "rm -rf /data/manual"
```

`--volume` goes on `volume files`, not on `download`.

### Drill status

Run end to end on 27 October 2026 against production, from a laptop:

| Step | Verified |
|---|---|
| Snapshot on the server, integrity-checked | yes — 90MB → 24.3MB |
| Upload to R2 with live credentials | yes — `s3:coordinator-metrics-backups`, 15.0s |
| Object present in the bucket, listed from a laptop | yes — 1 object under `coordinator-metrics/` |
| Download from R2 to a laptop | yes — 24.3MB |
| Restore into a scratch database | yes — `integrity_check` ok |
| Observed-reschedule history intact | yes — 508 rows spanning 15–27 Oct, newest rows readable |
| All six clients present | yes |
| Overwriting the live database with a restored dump | **no** — the upload-and-swap above has not been executed against production |

The last row is the one still untested. It is written from the volume
semantics rather than from having done it, and the obvious place to
prove it is the next time the service is rebuilt for another reason.

## Checks

| Command | What it covers |
|---|---|
| `npm test` | Units, plus the payload contract against a locally computed payload |
| `npm run smoke` | The deployed page: assets, auth, payload contract, headline numbers |

`npm run smoke` runs against production by default; set `SMOKE_URL` for
anywhere else, and `SMOKE_USER`/`SMOKE_PASSWORD` for credentials.

Both exist because three failures reached the user in one day with a
green unit suite every time: a stylesheet whose unterminated media query
made the browser discard 485 of 488 lines, a crash in the cross-client
roll-up that no test called, and a default period the backend never
produced. Unit tests assert what a function returns; these assert what a
browser receives.

The deployment reports the commit it was built from on `/api/config`
(behind auth — a version string on an open endpoint tells anyone which
build is running). CI waits for that to equal the commit it is testing
before smoke-testing, because waiting for `/healthz` alone cannot tell a
new deployment from the old one still serving: a dropped Railway webhook
once left a committed fix undeployed overnight while every check stayed
green.

`.github/workflows/coordinator-metrics-smoke.yml` runs both on every push
to `main` that touches this directory, after waiting for Railway to serve
the new build — and on a weekday schedule, to catch drift no push caused
(a sync that empties a client, an expired Ashby key, an unmounted
volume). It needs three repo secrets: `COORDINATOR_METRICS_URL`,
`COORDINATOR_METRICS_USER`, `COORDINATOR_METRICS_PASSWORD`.

## Routes

| Route | What |
|---|---|
| `GET /healthz` | Liveness, unauthenticated, reveals nothing |
| `GET /api/config` | Client list and display settings; never the API keys |
| `GET /api/overview` | Cross-client roll-up |
| `GET /api/client/:id` | One client's full payload |
| `GET /api/alerts` | Active alerts for the banner |
| `GET /api/weekly-summary` | Preview of the Friday summary, as plain text |
| `GET /api/status` | Last sync per client, and whether one is running |
| `POST /api/sync` | Manual top-up; `?kind=full` re-reads twelve months |

Everything except `/healthz` sits behind one shared Basic Auth credential.
A per-client, client-facing view would need real per-user auth; `src/auth.js`
is deliberately the only place that decides access so that change lands in
one file.

