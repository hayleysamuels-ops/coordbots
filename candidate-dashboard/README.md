# Candidate issues dashboard

> **Luminai scheduling pilot:** on `main`, and on only where `SCHEDULING_CLIENT_ID` is set
> (Luminai alone). Read the [Luminai handoff](docs/scheduling-handoff.md) for deployed state, San Francisco
> onsite context, remaining verification and known gaps.

A small dashboard for a recruiting coordinator: at a glance, which candidates
(and interviewers) need attention right now. Twelve sections:

| Section | What it flags | Source |
| --- | --- | --- |
| **Feedback Overdue** | An interview ended and at least one interviewer who owes a scorecard still hasn't submitted it, past `FEEDBACK_OVERDUE_HOURS` (default 24h). The row names exactly who is still missing. Debrief events are excluded — a debrief is an internal wrap-up meeting with no scorecard due back, so it can never be "overdue." A scorecard counts for the person it is **credited to**, not whoever clicked submit: someone sometimes submits on an interviewer's behalf, and that interviewer's feedback is in (see § Per-person feedback). | Ashby `interviewSchedule.list` — `interviewEvents[].endTime` + `hasSubmittedFeedback`, cross-referenced against `interview.list`'s `isDebrief` (a real structural field, not org-configured naming — safe for any client); plus `applicationFeedback.list` per application when the event-level flag says "in". |
| **Stale rows** (not a section) | A Feedback Overdue row past `STALE_FEEDBACK_HOURS` (default 350h) or a Needs Scheduling row past `STALE_SCHEDULING_HOURS` (default 168h / 7 days) is marked **stale** next to its waiting time in the Action queue. Until 2026-11-17 these were pulled out into a separate Stale Candidates section; they're folded back in so they can't be overlooked. A **Stale** chip above the table shows or hides them, shown by default and on every page load. | Same rows as Feedback Overdue / Needs Scheduling (`isStale`). |
| **Needs Scheduling** | Nothing has been sent to the candidate yet — no availability request, no self-schedule link — past `NEEDS_SCHEDULING_ALERT_HOURS` (default 48h). | Ashby `interviewSchedule.list` — `status: "NeedsScheduling"`. |
| **Availability Submitted** | The candidate replied with their availability; waiting on someone to book it. Shown regardless of age (not threshold-gated); `AVAILABILITY_SUBMITTED_ALERT_HOURS` (default 24h) only drives the amber/red color-coding. | Ashby `interviewSchedule.list` — `status: "CandidateAvailabilitySubmitted"`. |
| **Interviewer Weekly Limits** | An interviewer whose remaining weekly interview capacity has dropped to `INTERVIEWER_LIMIT_BUFFER` slots or fewer (default 1) — i.e. their Ashby-configured `weeklyLimit` minus interviews already on their calendar this week (Mon–Sun in `DISPLAY_TIMEZONE`, from every schedule, not just the lookback window). Interviewers with no `weeklyLimit` set never appear. | Ashby `user.interviewerSettings` (the limit) + `interviewSchedule.list` event data (the count). |
| **Recently Sourced** | Candidates whose application was **created** in the last `SOURCED_LOOKBACK_DAYS` (default 3) with a referral or agency source. All statuses shown (Active/Archived/Hired/Lead), labeled per card. | Ashby `application.list` (`createdAfter` + `source.sourceType`). |
| **Onsite Interviews Today** | Today's final-round and executive interview events, shown in a persistent right-margin column with a deliberately heavier border than the rest of the page. "Onsite" is **approximated**: Ashby has no per-interview location/format field anywhere in this org (checked interview events, interview definitions, interview stages, and all 38 org custom fields), so this matches on the interview stage title containing "final" or "exec" instead, per explicit product decision. "Today" is a calendar day in `DISPLAY_TIMEZONE` (default `America/New_York`) — the same zone every displayed time uses — not the server container's UTC day. | Ashby `interviewSchedule.list` (the same fetch `listIssues()` already does — no extra pagination call) + `interviewStage.info` per unique stage id involved. |
| **Interviews Today** | Every interview that has started today (a calendar day in `DISPLAY_TIMEZONE`, the same boundary as Onsite Interviews Today), one row per interview, under Onsite Interviews Today in the right margin. Each person who owes a scorecard gets a quiet marker once the interview has ended: ✓ when theirs is in, a faint ring until then. While it's running, it shows "in progress" and no markers. Hosts and anyone else who owes nothing are shown muted with no marker, so they can never read as missing (see § Who owes feedback). Any candidate status (a rejected candidate's scorecard is still owed); cancelled schedules left out. Not part of the one-row-per-candidate rule below. | Ashby `interviewSchedule.list` (same fetch) + `applicationFeedback.list` for applications whose event flag says "in" (shared with Feedback Overdue) + `interview.info` titles when `NO_FEEDBACK_INTERVIEWS` is set. |
| **Interviewer Training** (without `TRAINING_TRACKER_CLIENT_ID`) | Every interviewer currently enrolled in a pool's training path — real Ashby `Shadow`/`ReverseShadow` roles (not a naming-convention guess), with progress toward each stage's required interview count. Paused trainees are hidden by default behind a "Show N paused interview trainees" toggle, since a paused trainee isn't actionable the way an active one's progress is; toggling reveals them, sorted before active trainees. Not tied to any candidate/application. | Ashby `interviewerPool.list` + `interviewerPool.info` per pool with an enabled `trainingPath` (small, bounded — 22 pools on this org). |
| **Rescheduled Interviews** | Interview events whose reschedule count exceeds `RESCHEDULE_COUNT_THRESHOLD` (default 2, i.e. the 3rd reschedule onward). **Ashby has no reschedule history anywhere in its API** — checked schedule fields, event fields, `application.listHistory`, and `extraData` across a live sample of 131 events; only the event's *current* `startTime` exists. This app tracks it itself: each refresh, compares every event's `startTime` against what it last saw for that event id and increments a persisted counter when it changes. Counting starts at zero the first time a given event is ever seen — it can only catch reschedules from then on, not any that happened before. | Ashby `interviewSchedule.list` (the same fetch `listIssues()` already does) + this app's own persisted `<DATA_DIR>/reschedule-tracking.json`. |
| **Offers Awaiting Acceptance** | Offers actually extended to the candidate, waiting on their decision. Excludes candidates whose application is already `Hired` or `Archived` — Ashby's `offerStatus` can lag the application's real outcome (confirmed live: both statuses showed up here before this exclusion), and neither is actually still "awaiting" anything. | Ashby `offer.list` — `offerStatus: "WaitingOnCandidateResponse"`, application `status` not `Hired`/`Archived`. |
| **Offers Not Yet Sent** | The offer has been created but never reached the candidate — usually still working through this org's internal approval chain, if it uses one. **No field on the Offer object marks a "sent" event** (checked the full `offer.info` schema: Offer, OfferVersion, `versions[]`, `formDefinition` — no `sentAt`/`extendedAt`/`deliveredAt` anywhere), so this is inferred entirely from `offerStatus`. Confirmed no other `offerStatus` value can leak in here: `WaitingOnCandidateResponse`/`CandidateAccepted`/`CandidateRejected` all mean the candidate has been sent something; `OfferCancelled` is ambiguous but isn't included in this bucket at all. Kept separate from Offers Awaiting Acceptance per product decision: an offer a candidate has never seen isn't something they could be "awaiting acceptance" on. | Ashby `offer.list` — `offerStatus` one of `WaitingOnApprovalStart`/`WaitingOnOfferApproval`/`WaitingOnApprovalDefinition`. |
| **Offers Signed** | Offers the candidate has accepted (Ashby's `CandidateAccepted` — the closest real signal to "signed"; there's no separate e-signature timestamp exposed) within `OFFERS_SIGNED_LOOKBACK_DAYS` (default 7) of `decidedAt`. | Ashby `offer.list` — `offerStatus: "CandidateAccepted"` + `decidedAt`. |
| **Feedback Leaderboard** (Feedback Leaderboard tab) | The ten interviewers with the highest share of their completed interviews in the last `FEEDBACK_LEADERBOARD_DAYS` (default 90) where their scorecard is in, among people with at least `FEEDBACK_LEADERBOARD_MIN_INTERVIEWS` (default 8) completed. Top ten only; see § Feedback leaderboard. | `interviewSchedule.list` (the existing every-schedule sync, now kept for the window) + `applicationFeedback.list` org-wide by date, then by sync token + `user.list` (who has left). |
| **Pipeline / Outbound** (Sourcing tab; only where `SOURCING_JOBS` is set: Pace) | Pipeline first: the roles' Active and Lead applications by current stage, with initial screens this week and last. Then Outbound, a separate population: a health strip (in flight, sent in the last 7 days, Ashby's reply figure, reached a screen, sequences per week; every sequence and sender, ignores the filters), "Sent by", and one collapsible section per role with enrollments by sender and template (Ashby's status split) and our enrollment → first interview stage → later stages conversion (labelled "Calculated by us"). See § Sourcing tab. | `sequence.list` + `sequenceTemplate.list` + `application.list` per job + `interviewStage.list` per plan (all at most every 30 minutes), `application.info` per enrolled application for stage history (cached), the existing schedule sync, `user.list`. |

Every candidate appears in **at most one** of Feedback Overdue, Needs
Scheduling, Availability Submitted and Onsite Interviews Today — never
several at once. If a candidate has activity across more than one (say, an
old interview whose feedback is still outstanding, and a newer round
scheduled for today), only their single most recent event is kept; the rest
are dropped rather than shown twice. Rescheduled Interviews and Interviews
Today are facts about an event, not a candidate's state, so they sit
outside this rule.

## Who owes feedback

One rule, shared by Feedback Overdue and Interviews Today (`owersFor()` in
`ashby.js`). Nobody owes a scorecard on:

- a debrief (`isDebrief` on the interview), or
- an interview whose **name** is in `NO_FEEDBACK_INTERVIEWS` (matched whole,
  ignoring case and extra spaces; titles come from `interview.info` and are
  cached in `<DATA_DIR>/interview-titles-cache.json`). This is by interview
  name, never by person: a host who also runs real interviews still owes
  feedback on those.

Otherwise everyone on the event owes one unless Ashby marks them
`isFeedbackRequired: false`. The list is for clear cases only. Excluding a real
interview hides its missing feedback for good, while leaving an exempt one in
only shows a row someone can dismiss. Lists as set on 2026-11-17:

| Client | `NO_FEEDBACK_INTERVIEWS` |
| --- | --- |
| Luminai | `Welcome,Lunch` (Grace and Gabrielle host Welcome and are marked feedback-required in Ashby) |
| Forus | `[Forus] Onsite Day,Onsite Day with Forus,Onsite Day,[Forus] Account Executive (Provider Growth) Onsite,Lunch with Team,Lunch,[Forus] Check-In (Sell call)` |
| January | `Verbal Offer` |
| LiteLLM | `Lunch with the Team,Coffee` (set 18 November 2026) |
| Pace, Poetic, Runlayer | none |

Deliberately left in (possibly just slow, which is what the dashboard should
show): Forus's "[Forus] Check In", "Project Orientation", "[Forus] CEO
Interview" and "Founder Conversation", Pace's "Yonah 1:1", and LiteLLM's
"General Chat", "Intro Chat" and "Chat with Krrish".

## Pages

The page is split into four tabs (`.tab-btn`/`.tab-panel` in `index.html`
and `app.js` — plain DOM show/hide via the `hidden` attribute, no router):

- **Dashboard** (default) — a left sidebar (Triage queues: Feedback
  Overdue/Needs Scheduling/Availability Submitted/Rescheduled Interviews,
  each with a count; Watchlist: Recently Sourced, likewise),
  one merged, sortable **Action queue** table for the four Triage queues
  (see § Action queue below; stale rows are in it, marked), Recently Sourced
  as its own section below it, Onsite Interviews Today and Interviews Today
  in the persistent right margin, and the department/job/recruiter/coordinator
  filter bar above all of it.
- **Interviewer Info** — Interviewer Weekly Limits and Interviewer
  Training, which aren't tied to a candidate and aren't affected by the
  filter, so they live on their own tab out of the way of the
  candidate-facing sections.
- **Offers** — Offers Awaiting Acceptance, Offers Not Yet Sent,
  and Offers Signed. Candidate-linked like the Dashboard tab's sections, but
  deliberately has **no** department/job/recruiter/coordinator filter bar —
  that filter is a single instance keyed by page-wide DOM ids, and adding a
  second one was out of scope for this addition; per-card dismiss still
  works the same as everywhere else.

- **Feedback** — the Feedback Leaderboard. Interviewer-centric like
  Interviewer Info: no entity filter, no dismiss. Disabling the
  `feedbackLeaderboard` section removes the tab button too.

- **Scheduling** — coordinator-reviewed discussion drafts and links to full-plan
  booking review, Ashby sign-in, and read-only Google Calendar connection.

The first three tabs and Feedback render from the issue polling cycle. Scheduling has its own
coordinator-authenticated workflow and links to booking and connection pages.

## Action queue

**Archived candidates never appear on it** (agreed 1 December 2026). The
queue is for things someone can act on, and its Feedback Overdue rows carry
the Remind button. Every row about to be shown in Feedback Overdue, Needs
Scheduling, Availability Submitted, Rescheduled Interviews or Ready to
schedule (stale rows included) has its application's status re-read from
Ashby at most every 15 minutes (`src/statusRecheck.js`), and anything no
longer Active is dropped. Without it, status came from the 24h application
cache, which archiving doesn't invalidate: on 1 December 4 of Pace's 17
overdue rows and 1 of Forus's 25 were archived candidates. Cost: about 75
`application.info` calls per refresh across the seven clients (one per
chase-list application, each at most every 15 minutes); the first refresh
after a restart checks every row once. A check that fails keeps the row with
its cached status. Interviews Today isn't re-checked: it's a record, not a
queue. The scorecard bot refuses archived applications on its own as well
(`ashby-scorecard-bot` README § Skip if already submitted).

Feedback Overdue, Needs Scheduling, Availability Submitted, and Rescheduled
Interviews used to each be their own stacked section. They're now one
table — no new data, purely a client-side reshaping of the same four
`/api/issues` arrays (`TRIAGE_QUEUES`/`buildActionQueueRows()` in `app.js`):

- **One row per candidate across all four**, sorted longest-waiting-first.
  Each row carries a colored **Signal** tag naming which of the four it
  came from, a **Stage & role** cell, and a **Waiting** duration.
- **Sidebar (Triage queues group) and the chip row above the table are two
  surfaces for the same filter** — clicking either narrows the table to
  just that one signal; clicking "All"/the sidebar's "All action items"
  clears it. Counts on both reflect the department/job/recruiter/
  coordinator filter and any disabled queues, but not the current signal
  selection, so every option's true size is always visible.
- **Signal tag colors are NOT the good/warning/serious/critical severity
  ramp used elsewhere** (warning/serious/critical are the same ember hue at
  different darkness — a ramp for one thing's escalating severity, not for
  telling four unrelated categories apart at a glance). They span critical/
  warning/good instead, plus a neutral gray for Rescheduled. The Waiting
  cell's color is separate: the same ratio-to-threshold severity this app
  always used, just shown as text color instead of a card's left border —
  how urgent this specific row is within its own category.
- **Rescheduled Interviews has no native "waiting since X" field** — only a
  reschedule count and the interview's current (already-rescheduled) time.
  Its Waiting value is derived from that existing time instead: hours since
  it was supposed to happen. Still in the future reads "Upcoming," not a
  negative duration.
- **"Stage" reuses the Signal tag's own label**, not a real interview-stage
  title — none of these four record shapes carry one without an additional
  Ashby lookup per schedule, which would be new data-fetching. It reads as
  redundant with the Signal tag next to it; that's a known, deliberate
  simplification, not a bug.
- **Dismiss (Snooze/Hide) works exactly as it does everywhere else** — same
  `candidateKey()`/`dismissHtml()` as every other section, just inside a
  table cell instead of a card.

## Scorecard reminders

Where `REMINDER_BOT_URL` and `REMINDER_BOT_SECRET` are set (Pace, from 18 November
2026), each Feedback Overdue row in the Action queue has a **Remind** button. It sends
everyone still missing a scorecard for that interview a one-line Slack DM: "Please
submit your feedback for Cara Moss! It's been 3 days since the interview!", the name
linking to the candidate's Ashby page, the count in whole days since the interview
ended (rounded down; whole hours under a day, which the 24-hour overdue threshold means
the button never sends). The DM doesn't say who asked; the dashboard records that.

- **One sender.** The dashboard never messages anyone itself. `POST /api/remind`
  (`src/reminder-route.js`) asks the scorecard reminder bot (`ashby-scorecard-bot/`,
  `POST /remind`), a second service in the same Railway project with no public address.
  The bot runs manual-only: no Ashby webhooks and no automatic reminders.
- **Google sign-in only.** Every reminder is recorded under a verified name (the row's
  "Reminded … by", the usage log, the bot's log), so the shared
  password gets no button and a 403 from the route.
- **Who gets it** is the row's `interviewers` from the dashboard's own snapshot, never
  the browser's: exactly who still owes a scorecard (§ Who owes feedback). The bot
  re-checks Ashby just before sending and can only drop people who have submitted since.
- **Limit:** one reminder per person per interview every 4 hours
  (`MANUAL_REMINDER_COOLDOWN_HOURS` on the bot), kept on the bot's volume. Five clicks
  in a row send one message each; the rest come back as "reminded too recently".
- **What the page shows:** a toast saying who was reminded and who wasn't and why
  (already submitted, reminded too recently, or no Slack account with their Ashby email),
  then "Reminded 10:42 AM by Kitty Qu" on the row for everyone, from
  `<DATA_DIR>/reminders-sent.json` (`src/reminder-history.js`, kept 14 days, never the
  sender's email).
- **Usage log:** "Sent a scorecard reminder" with the candidate and the names reminded.

## Interviewer Info: the section switcher

Since 19 November 2026 the Interviewer Info tab shows one section at a time. A left
column lists them as large type with a zero-padded count: **Load** (people listed,
following the filter), **Weekly limits** (people at or near their limit), **Training**
(people still in training on the tracker at Pace and Forus; Ashby's trainees
elsewhere; Training History goes with it). Serif names and mono counts at page-title
size; the selected one in ink, the others in muted grey; no boxes or fills. Clicking a
name swaps the card on the right; the column stays put (sticky beside a long card) and
the browser remembers the choice. Built as tabs for keyboard and screen readers (arrow
keys move between them). Under 900px wide the column becomes one scrolling row above
the card. With fewer than two sections on (LiteLLM: Load only) there's no column and
the section shows as before, with its heading. The filter bar shows only while Load is
selected; with another section selected it keeps its space (invisible, unusable) so
switching never moves the column. Under 900px wide it goes entirely instead: there it
wraps to about three rows, and a blank band over every section but Load was worse than
the switcher row moving when you change section. Every section carries `data-switch` in index.html;
`renderInfoSwitcher()` in app.js builds the column from whichever are present. The
Dashboard's sidebar deliberately looks different (many destinations, small type).

## Interviewer load

The first section on the Interviewer Info tab (19 November 2026): for everyone who has
interviewed recently, how many interviews they have **today**, **this week** (Monday to
Sunday) or **this month**, calendar periods in `DISPLAY_TIMEZONE`, chosen with a
toggle (this week by default). Each total is split into done (ended) and booked (still
to come in that period).

- **What counts:** everything on someone's calendar where Ashby lists them as an
  interviewer: interviews, Welcomes, lunches, debriefs. Not the who-owes-feedback rule:
  a Welcome costs the time whether or not a scorecard is due. Cancelled schedules don't
  count. No-shows do, because Ashby records no attendance. The same rule Interviewer
  Weekly Limits uses (`countInterviewsThisWeek`), so the two agree on the week.
- **Who appears:** anyone on a non-cancelled interview that started in the last 90 days
  or is booked ahead, who is still an enabled Ashby user. People at zero are kept,
  folded into one "N with no interviews this week" line that opens to their names.
- **Hours** (19 November 2026) beside the count, and they lead: the order and the bar
  follow hours. Time on the calendar with an overlap counted once per person (one host on
  two candidates' lunches at once is one lunch). Under 10 hours one decimal ("4.8 h"),
  whole hours from 10.
- **Interviews that count but aren't timed:** `INTERVIEWER_LOAD_UNTIMED_INTERVIEWS`, names
  matched whole like `NO_FEEDBACK_INTERVIEWS`. They add to the interview number, not the
  hours, and the row says so ("+ 5 Build Time") so a low hours figure explains itself; a
  note above the table names them. Poetic: `Build Time` (work-trial build blocks, 3.3 to 5
  hours; Poetic confirmed the engineer isn't with the candidate throughout). "Working Time"
  isn't on the list: nobody has been on one in 92 days of schedules; it's the candidate's
  time. Checked every client for long titles with real people on them (3 hours or more):
  Pace's are real 3-hour panels; LiteLLM's 3.5 to 5 hour "Interview" (feedback owed, two
  people) is probably real, to confirm with them.
- **Follows the department / job / recruiter / coordinator filter** (19 November 2026).
  The filter bar moved above the tabs and shows on the Dashboard and Interviewer Info only
  (hidden on Offers and Feedback Leaderboard, so a selection is never in force out of
  sight); one selection drives both. Each interview carries its candidate's application's
  job, department, recruiter and coordinator. Filtered, a row reads "3 **of 20**", "1.5 h
  **of 14 h**": the selected roles' share, then the person's whole-period total, so a
  filtered row is never read as someone's whole load; a note above the table says so. The
  bar's length stays the person's total, the darker part the share. Who appears: anyone who
  interviewed for a selected role in the last 90 days. Weekly Limits and Training still
  ignore the filter. The filter's options now also include roles that only have interviews
  (no flagged candidate), so a role picked for Interviewer Load can leave the Dashboard tab
  empty.
  - **Role details** come from `<DATA_DIR>/application-roles.json` (`applicationRoles.js`):
    seeded from the application cache whatever its age (a job rarely changes; that cache
    deletes entries after 45 days, too soon for 90), then up to 100 `application.info`
    lookups per refresh, two at a time (Forus's first fill, about 450, takes a few
    refreshes). Until an application is known, its interviews count in the totals only, and
    the note says how many.
  - **Known overstatement:** with two or more roles selected, someone double-booked across
    exactly those roles has the overlap counted twice in their filtered hours. Their "of"
    total is always exact.
- **Not yet, on purpose:** no Ashby limits or over-limit note (Interviewer Weekly Limits
  still shows those), no stepping to other weeks. The
  over-limit note waits on checking what Ashby's own limits count (its composer).
  Ashby has daily as well as weekly limits (`user.interviewerSettings`: `dailyLimit`,
  `weeklyLimit`).
- **Bars** are neutral greys, scaled to the second-busiest person when the busiest
  is more than 1.5 times them (Pace: 107 this month against 49), with that bar notched
  at the end. A name search appears from 60 people. On a phone the bar sits on its own
  full-width line under each row (until 20 November 2026 it was hidden there); with a
  filter on, the name also takes its own line, above the "14 of 20" figures.
- **Split by stage** (20 November 2026): each bar is cut into the client's own Ashby
  stage groups, in plan order, with a legend above the table. Shades are one warm grey in
  five lightness steps, early stage light to late stage dark (DESIGN.md § Stage shades),
  never hues. Anything outside the chosen groups is hatched "Other". Filtered, the
  selected roles' share is split by stage and the person's other roles follow as an
  outline. The legend's shades and order never change with the period or filter; the
  hours beside them do. Segments are shares of the person's hours, so an overlap across
  two stages can't make a bar too long.
  - **Which groups:** at most five. `INTERVIEWER_LOAD_STAGE_GROUPS` names them, in order,
    where it's set. Unset: the five interview (Active) groups with the most hours in 90
    days, in plan order. No interview groups at all: no split, bars as before.
  - **Per client, checked 20 November 2026** (90 days of schedules, read-only):
    | Client | Interview groups | Segments | Other |
    |---|---|---|---|
    | Pace | 4 | Intro, Skills Screen, Deep Dive, Onsite (unset) | 8% |
    | Forus | 6 | Initial Screen, First Round, Second Round, Final Round, Onsite (unset; References, 10 h, is Other) | 3% |
    | January | 7 | set: `IPS,HMS,Round 1,Final Round,CEO Interview` | 2% |
    | Poetic | 6 | set: `Initial Screen,Skills Assessment,Case Study,Background Screen,Work Trial` | 0% |
    | Luminai | 6 | Initial Screen, Hiring Manager Screen, Skills Assessment, Onsite, Founder Interview(s) (unset; Pre-Sell has no hours) | 10% |
    | Runlayer | 0 | none: no stage groups in Ashby (28 stage names) | n/a |
    | LiteLLM | 0 | none: no stage groups in Ashby (4 stage names) | n/a |

    Picking the first five in plan order was rejected: it dropped Poetic's Work Trial (56%
    of its hours) and January's CEO Interview. Grouping by stage name was rejected too:
    Pace's "Intermediate" is a Skills Screen in one plan and a Deep Dive in another. Forus
    and Luminai have stages in plans with no group set (3%, 9%); they're Other until the
    client sets a group in Ashby. Runlayer and LiteLLM get the split as soon as they set
    up stage groups.
  - **Data:** `interviewStage.info` per stage for its group, kept in
    `<DATA_DIR>/interview-stages.json` (`interviewStageCache.js`) and read again after a
    week; up to 100 lookups a refresh, two at a time (Forus starts with about 290). A
    stage Ashby won't return (deleted: three at Pace) is kept as Other. Plus one
    `interviewStageGroup.list` per refresh. No split until every stage in the 90 days is
    known, so a half-read client never shows real work as Other.
- **Shared calendar accounts** are left out by name with `INTERVIEWER_LOAD_EXCLUDE`. Forus
  (19 November 2026): `recruiting@forus.com`, which holds each candidate's whole onsite day
  ("[Forus] Onsite Day" and similar) as one 4 to 9.5 hour event, several at once: 202 such
  events in 90 days, 191 starting while another was running. Counted, it sat at the top of
  Forus's list. Checked the other six the same day (events of 4 hours or more, accounts
  overlapping themselves, role-style addresses): none has a shared account. Poetic's long
  events are work-trial "Build Time" (4 to 5 hours, real people, no feedback owed); its
  overlaps are work-trial lunches and dinners with one host. Run the same check when
  onboarding a client.
- **Data:** `interviewerLoadSnapshot()` in `src/interviewer-load.js` over the schedule
  sync the dashboard already keeps, and the cached user list. The only Ashby reads it
  adds are the stage lookups above. The
  sync keeps 92 days wherever this section is on (it was 8 at LiteLLM).

## Section keys

Every section has a stable key — its field name in the `/api/issues`
snapshot (`issues.js`/`ashby.js`) and its `DISABLED_SECTIONS` entry (see
below). `recentSourced`/`onsiteToday`/`interviewsToday`/`interviewerLimits`/`interviewerLoad`/
`interviewerTraining`/the three Offers keys also use it as their
`<section data-key="...">` attribute in `index.html`; `feedbackOverdue`/
`needsScheduling`/`availabilitySubmitted`/`rescheduledInterviews` don't —
those four are merged into one Action queue table (see § Action queue
below) instead of each having their own section:

| Key | Section |
| --- | --- |
| `feedbackOverdue` | Feedback Overdue |
| `needsScheduling` | Needs Scheduling |
| `availabilitySubmitted` | Availability Submitted |
| `interviewerLimits` | Interviewer Weekly Limits |
| `interviewerLoad` | Interviewer Load (Interviewer Info tab). Off, it's never computed, like the leaderboard. |
| `recentSourced` | Recently Sourced |
| `onsiteToday` | Onsite Interviews Today |
| `interviewsToday` | Interviews Today |
| `rescheduledInterviews` | Rescheduled Interviews |
| `interviewerTraining` | Interviewer Training |
| `offersNotYetSent` | Offers Not Yet Sent |
| `offersAwaitingAcceptance` | Offers Awaiting Acceptance |
| `offersSigned` | Offers Signed |
| `feedbackLeaderboard` | Feedback Leaderboard (its own tab) |
| `sourcingOutbound` | Outbound (Sourcing tab): health strip, Sent by, one section per role. The three Sourcing keys are off unless `SOURCING_JOBS` is set; with all three disabled nothing is read. |
| `sourcingConversion` | The reached-screen figures inside Outbound (role headers and each role's To screen line). No section of its own; off removes them. |
| `sourcingPipeline` | Pipeline (Sourcing tab) |

`config.js`'s `SECTION_KEYS` array is the single source of truth for this
list — keep it, this table, and each section's `data-key` in sync if a
section is ever added, renamed, or removed.

### Disabling a section per client

Set `DISABLED_SECTIONS` (comma-separated keys from the table above) to hide
sections a client has no use for — e.g. a client that doesn't configure
Ashby `weeklyLimit`s has no reason to show an always-empty Interviewer
Weekly Limits. For the eight keys that still have their own
`<section data-key="...">`, the frontend (`applyDisabledSections()` in
`app.js`) removes that element entirely (not just `hidden`), and collapses
`.side-margin` around it if that was its only remaining child — so a
disabled section never leaves a gap. The four Action queue keys
(feedbackOverdue/needsScheduling/availabilitySubmitted/
rescheduledInterviews) have no section of their own to remove — disabling
one just drops its rows from the merged table and its entry from the
sidebar/chip row (`TRIAGE_QUEUES`-driven, checked via `isSectionDisabled()`
inside `buildActionQueueRows()`/`renderQueueNav()`/`renderSignalChips()`).
Either way, the backend still computes every section's data regardless of
`DISABLED_SECTIONS` (it's a display-only toggle); only rendering is
skipped.

Two safeguards against a silent typo: on startup, `config.js` logs the full
list of recognized keys (`[config] Recognized section keys: ...`), and
warns on any `DISABLED_SECTIONS` entry that doesn't match one of them
(`[config] Warning: DISABLED_SECTIONS entry "..." doesn't match any known
section key`) — both visible in deploy logs, so a typo (e.g.
`interviewerWeeklyLimits` instead of `interviewerLimits`) is loud rather
than just quietly leaving the section visible.

## Department / Job / Recruiter / Coordinator filter

A multi-select menu at the top of the page filters every candidate-facing
section (Feedback Overdue, Needs Scheduling, Availability Submitted,
Rescheduled Interviews, Recently Sourced, Onsite Interviews Today,
Interviews Today). A segmented
**Department / Job / Recruiter / Coordinator** toggle picks which field it
filters on — only one is ever live at a time (switching doesn't AND
multiple fields together, it replaces which one is active), and each
remembers its own selection independently, so switching back and forth
doesn't lose any of them. **Interviewer Weekly Limits is not affected** by
any mode — an interviewer isn't tied to one department/job/recruiter/
coordinator the way a candidate's application is, so there's no natural
mapping to filter by.

- **Department/Job/Recruiter/Coordinator options are all derived
  client-side** from whichever ones are actually represented among the
  candidates currently shown across all sections — there's no separate
  org-wide list call used to populate the dropdown for any of them. This is
  deliberate: a full `department.list`/`job.list` would include every
  archived/closed department or job in the org, making for a dropdown full
  of dead options that return nothing when checked. Ashby's `department.list`
  (`includeArchived: true`, still fetched as an id-to-name lookup — see
  `ashby.listDepartments()`) is only used to resolve each candidate's
  `departmentId` to a name and `isArchived` flag; the options actually
  offered are the intersection of that lookup with the department IDs
  present among current candidates, exactly mirroring how Job/Recruiter/
  Coordinator options already worked. Recruiter/Coordinator come from
  each application's `hiringTeam[]` (already present on every
  `application.list`/`application.info` result — no extra lookup),
  matched by exact role name (`RECRUITER_ROLE_NAME`/`COORDINATOR_ROLE_NAME`,
  defaults `Recruiter`/`Recruiting Coordinator` — **this org's actual
  `hiringTeamRole.list` values, not an Ashby-wide standard**; verify with
  `scripts/check-ashby-compatibility.js` before onboarding a new client).
- **Duplicate department names are disambiguated, never deduped.** Some
  orgs have two departments sharing a `name` — most often an archived one
  and its active replacement, but occasionally two genuinely distinct
  active departments. Since dropping archived-with-no-current-candidates
  departments (above) resolves the common case on its own, any name
  collision that survives is between records that are still both live and
  meaningful, so `collectDistinctDepartments()`
  (`public/app.js`) labels them instead of merging them: an archived member
  of a colliding pair gets " (archived)" appended; if a collision remains
  after that (e.g. two active departments with the same name), each gets
  " (1)"/" (2)"/etc., numbered oldest-created-first for stability across
  refreshes. Two distinct department IDs are never collapsed into one
  dropdown row — that would make checking the surviving option silently
  filter by only one of the two records.

The button opens a checkbox dropdown, positioned from JS via the button's
real viewport rect (fixed, not absolute, so it's never clipped by a
scrollable ancestor); any number of options can be checked at once, and a candidate is shown if their
department/job/recruiter/coordinator is any of the checked ones (an OR, not
an AND). No selection means no filter ("All departments", etc). The button
label reflects the current selection: "All departments", a single option's
name, or "N departments"/"N jobs"/etc.

The filter is purely client-side: department options and each candidate's
`departmentId`/`jobId`/`recruiterId`/`coordinatorId` are already part of the
normal `/api/issues` payload, so checking/unchecking an option or switching
modes re-renders instantly from the already-fetched snapshot — no
additional network request.

Two things were scoped out because Ashby has no data for them:

- **"Awaiting Reply"** (candidate emailed back but no one replied) — no
  email-activity endpoint; would need a Gmail integration.
- **"Declined meetings"** (declined by interviewer or candidate) — a
  `Cancelled` schedule carries no reason code (checked a real example: no
  cancellation-reason field at all), and none of Ashby's other statuses
  distinguish a decline from a reschedule or any other cancellation. A real
  decline signal would live in Google Calendar's attendee RSVP status (each
  event carries an `interviewerCalendarEventId`), which would need a Calendar
  integration.

Both were dropped for now to keep this Ashby-only; revisit if either
integration becomes worth the added complexity.

## Scope

This dashboard does **not** scan every "Active" application in Ashby. In this
org, the vast majority of active applications sit untouched in
**Application Review** — no interview activity, nothing to flag. Instead:

1. It pulls interview schedules created in the **last 30 days**
   (`SCHEDULE_LOOKBACK_DAYS` in `src/ashby.js`) — this is the bounded, fast
   call.
2. It looks up full details only for the applications those schedules
   reference (not the whole org), and drops anything no longer Active or
   still sitting in Application Review.

Tradeoff: an interview stuck in `NeedsScheduling` for more than 30 days
without any update would age out of this window and stop being flagged.
That's an intentional bound to keep each refresh cycle fast rather than
paginating thousands of records; increase `SCHEDULE_LOOKBACK_DAYS` if you'd
rather trade speed for catching very old stragglers.

**Recently Sourced** queries `application.list` directly too, but bounded to
`createdAfter` = the last `SOURCED_LOOKBACK_DAYS` (default 3), so it's ~100
records, not the whole org. It intentionally does *not* apply the
Active-only / past-Application-Review filter the other sections do: a
candidate referred or agency-submitted 3 days ago is normally still in
Application Review and may be any status.

## Per-person feedback

`interviewEvents[].hasSubmittedFeedback` is one flag per interview event,
and it turns true as soon as **anyone** on the event submits. On a panel it
can read "in" while a required interviewer has never submitted. Until
2026-11-17 Feedback Overdue trusted it, so those panels never showed.
On a live Forus sample, 12 of 50 panels that ended 48h+ earlier were like
this. Most of them belonged to candidates the dashboard deliberately leaves
out anyway (not Active, superseded by a later interview, or moved to a
later stage). On the day of the fix, it added 3 rows at Pace and 1 at
Poetic, and none elsewhere.

When an event's flag is true and the event would otherwise be overdue,
`listIssues()` reads `applicationFeedback.list` for that application (at most
8 at a time) and checks each person who owes feedback against the scorecards
tied to that exact `interviewEventId`. A flag-false event needs no lookup.
If the lookup fails for an application, its events keep the old reading
(flag true = not flagged) and a warning is logged.

**A scorecard counts for `creditedToUser`, not `submittedByUser`.** A
coordinator or colleague sometimes submits on an interviewer's behalf (3
such scorecards in the Forus sample). The interviewer it's credited to has
their feedback in; the person who clicked submit may not even be on the
panel. `submittedByUser` is used only when a scorecard carries no credit.
This is intentional. Don't "fix" it to match on the submitter.

## Sourcing tab

Pace only (`SOURCING_JOBS`), agreed 30 November 2026. Rules in
`src/sourcing.js` (pure, tested in `test/sourcing.test.js`).

**Layout** (rearranged 30 November 2026): Pipeline first, all roles. Then
Outbound: the health strip (§ Outbound health strip below), then "Sent by"
with a caption saying it sets the role sections below, then one collapsible section per role. A
closed role shows its headline numbers (enrolled from the selected senders,
reached screen with %, "N from others: name"), so roles compare without
opening any; open, it shows sender and template with status counts, the To
screen line ("Calculated by us"), and who else sent outreach there. All
closed by default; each browser remembers which are open and its Sent by
selection. Sent by sits below Pipeline on purpose: it never applies there.

- **Two populations, never one funnel.** Outbound is Ashby sourcing
  sequence enrollments (`sequence.list`): people reached out to, most of
  whom never apply. Pipeline is applications on the same roles however they
  arrived. They're separate blocks; "Sent by" applies to the outbound two
  only. All three follow the shared filter, which narrows inside the
  `SOURCING_JOBS` list.
- **Who sent it** is the enrollment's own `stages[].from`, the mailbox the
  sequence sends from. It's the only person field Ashby gives a sequence:
  templates have no owner, and a template named after a person is a
  convention, not data. Where the application's credit disagrees (Pace: one
  sender's 12 enrollments credited to another person), the sender wins.
  Don't switch to `creditedToUser`.
- **Linking an enrollment to a role:** Ashby's `applicationId` when present,
  otherwise our match: the candidate's application on one of the tab's jobs
  created nearest the enrollment. At Pace (30 November) 101 linked by
  Ashby, 97 by our match, every matched application created after its
  enrollment, and the template names agreed with the job in every case.
  The page says how many are ours. Neither = listed as not linked, by
  sender and template, never dropped (Pace: 52 from one MTS template with
  no application on the plain MTS job).
- **Conversion is ours, and says so** ("Calculated by us"): enrolled → the
  plan's first stage of type `Active` (Pace: Intro Screen) → each later
  Active/Offer/Hired stage. An enrollment counts at a stage if its
  application entered that stage or a later one after the enrollment
  started, from stage history (`application.info`'s `applicationHistory`),
  never current status, so screened-then-archived still counts. Lead stages
  aren't steps: every enrollment becomes a Lead automatically, and
  "Replied" is skipped in practice (all three Agent PM screens bypassed
  it), so it is **not a reply count**.
- **Replies are Ashby's own figure, all roles, never split.** Ashby's API
  has no reply field on a sequence; a saved Ashby report does
  (`SOURCING_REPLY_REPORT_ID`, read with `report.synchronous`). Pace's has
  Week as its only dimension (no sequence, template, sender or role), so
  the health strip shows it as one figure, labelled "Ashby's figure", that
  ignores "Sent by" and the filter, with the weekly split on its chart. On 30 November
  2026 it read 14 replies of 251 sequences sent; its 251 matched
  `sequence.list` exactly, and its 14 against the 3 people ever moved to
  Replied is why that stage isn't used. A report Ashby won't return shows
  Ashby's reason on the page, never 0.
- **Initial screens** are schedules at each role's screen stage, this week
  and last (`DISPLAY_TIMEZONE`, Monday first), done vs booked. Booked
  interviews, not stage moves.
- **Reads:** sequences, templates, the jobs' applications and their plans'
  stages at most every 30 minutes, one page at a time (Pace: about 30
  calls); stage history one `application.info` per enrolled application,
  cached on the volume and re-read when `application.list`'s `updatedAt`
  changes, at most 100 per refresh.
- **The 4–20 November window is real (confirmed 30 November 2026).** Every
  enrollment `sequence.list` returned at Pace started between 4 and 20
  November 2026. Checked against Ashby's own sequence view: this month's
  outreach there matches, so the API isn't showing a partial picture, and
  a default sender's zero is real for this window.

### Outbound health strip

Agreed 1 December 2026 (`outboundHealth()` in `src/sourcing.js`). The
top of Outbound, so the state of outreach reads without opening any role.

- **Always every sequence and every sender, never filtered.** The reply
  figure can't be filtered, and a strip where some numbers follow the
  filter and others don't gets misread. Everything below it follows the
  filters. The strip says so.
- **First line: what's in flight.** "N running · last started X", or
  "Nothing in flight · last sequence started 20 Nov, 11 days ago". No
  staleness threshold: the date carries it.
  - *Running* is any status that isn't Completed or Cancelled. At Pace
    (1 December 2026) every one of 251 was Completed (218) or Cancelled
    (33), so the value Ashby gives a live sequence has never been seen.
    Matching a guessed word like "Running" would say "Nothing in flight"
    while outreach was going out.
  - *The date is the last START, never "last email sent".* A sequence's
    steps carry only `id`, `type`, `from` and `sendAfter`: Ashby records
    no send time and no cancellation reason. Pace's templates send 1 to 4
    emails, the first at once and each later one 3 days after the last,
    weekdays only, so a sequence runs about nine days at most.
- **Sent, last 7 days**, against the 7 before: rolling, not calendar
  weeks, so Monday morning isn't always near zero.
- **Replied**: Ashby's figure (above), count beside the percentage.
- **Reached a screen**: ours, over every enrollment in the window,
  linked or not. Never "replies that reached a screen": the reply report
  is counts by week, so replies can't be joined to people.
- **Sequences started per week**, our count by start date
  (`DISPLAY_TIMEZONE`, Monday first), from the first week with a send in
  the window up to this week, empty weeks kept: a run of zeros at the end
  is the point. Ashby's replies are shaded at the base of each bar (one
  axis: replies are a subset of sent) and written under it as replied /
  sent. Ashby files a reply under the week the sequence was sent, so a
  week counts as settled 14 days after it ends; until then it's marked
  "replies may still come in". Report weeks are placed by their ISO date
  label; a label that isn't one is counted on the page, never guessed.
- **Reached a screen, per week, by cohort** (agreed 1 December 2026):
  under each bar, sent / replied / screen, where screen is how many of
  that week's people have reached Intro Screen since, whenever it
  happened. Never by the week the screen happened: Ashby files replies
  under the week sent, so all three rows count the same people, and the
  "what happened this week" view is Pipeline's initial screens. Reaching
  Intro Screen is the lead's activation at Pace: checked 1 December, all
  six enrolled applications that left Lead went straight to Intro Screen,
  none through Application Review. Screens settle 21 days after the week
  ends (Pace: 3.3 to 20.3 days from sequence start, median 8.3, over six
  people; revisit with more). A settling number is marked *, a week with
  no sends says "none sent".
- **Counts only, no trend yet.** At Pace a week holds one to three
  screens, so a weekly rate would move more than a point per person.
  Until six weeks with sends have settled screens, the chart says how many
  weeks there are and that it's too few to read a trend. The reply report
  covers the last 3 months, so the reply row can never run longer than
  about 13 weeks without changing the report or keeping our own copy.
- **No targets.** No benchmark exists for Pace, published reply rates
  count different things, and at these volumes a colour would mostly
  react to noise. Trend and counts only, in the stage greys.
- **No extra Ashby calls**: everything comes from the sourcing reads above.

## Feedback leaderboard

Rules agreed on 2026-11-17 (`src/feedback-leaderboard.js`, a pure function,
tested in `test/feedback-leaderboard.test.js`):

- **The measure is completion.** Rank is the share of a person's completed
  interviews with their scorecard in. Ties go to the faster median time
  from interview end to submission, then more completed interviews, then
  name. Ties are the common case (most people at most clients are at 100%),
  so among people who are all complete the board shows promptness, which
  they control, rather than volume (changed from count-first on 17 November
  2026, before release).
- **Completed** means the schedule isn't cancelled, and the interview
  ended within the window and at least `FEEDBACK_OVERDUE_HOURS` (24h) ago,
  so nothing counts as missing before it's due. A late scorecard still
  counts as in.
- **Only people who owe feedback count**, by the same rule as Feedback
  Overdue (§ Who owes feedback). Hosts, debriefs and `NO_FEEDBACK_INTERVIEWS`
  events don't count for or against anyone. Someone who only hosts never
  appears.
- **A scorecard counts for the person it's credited to**, not who clicked
  submit (§ Per-person feedback).
- **Minimum 8 completed interviews** in the window to appear at all.
- **People who have left are excluded entirely**: anyone not in Ashby's
  enabled users. If `user.list` fails, the refresh keeps the last good
  board rather than risk ranking a leaver.
- **Top ten only.** No full ranking, no bottom of the table, no "where you
  sit". Under the table, "N others also at 100%" counts qualifying people
  with every scorecard in who didn't make the ten, without naming them, so
  a perfect record isn't invisible. With fewer than ten qualifying, only
  those are shown, with a line saying how many qualified; with none, an
  empty state. Never placeholder rows.

**Data.** The every-schedule sync (`createScheduleSync`) keeps schedules
for the window plus two days instead of eight. Scorecards come from
`src/feedback-sync.js`: `applicationFeedback.list` works org-wide with
`createdAfter` and returns a `syncToken` on its last page (confirmed on
January, 2026-11-17). So the first refresh reads every scorecard in the
window, one page at a time, and later refreshes read only changes. Forus,
the largest client, is about 60 pages for the first read.

**Off for small clients.** `DISABLED_SECTIONS=feedbackLeaderboard` turns it
off on the server as well as the page: it is never computed, no scorecards
are read, and the ranking never reaches `/api/issues` (hiding only the tab
would still have sent it to every signed-in browser). With few interviewers
a "top ten" is the whole team ranked, which is the full ranking the board
was designed not to show. Off at LiteLLM (18 November 2026: 3 of 8
interviewers had 8+ interviews in 90 days).

**Kept across restarts.** Both syncs save their state on the volume
(`schedule-sync.json`, `feedback-sync.json`, via `src/syncStateFile.js`) and
a restart carries on from the saved sync token. Before this (17 November
2026), every Forus deploy re-read every schedule ever (~350 pages) plus the
scorecards: 557s with nothing on the Feedback Leaderboard tab, and the Dashboard tab's
schedule sections waited on the same schedule read. A saved state is
ignored, and everything read again once, when it is unreadable, from an
older format, or kept for fewer days than `FEEDBACK_LEADERBOARD_DAYS` now
needs; an expired sync token does the same. State is saved straight after
a full read, then at most every 10 minutes, so a restart replays at most
ten minutes of changes. To force a full read, delete the two files from
the volume and restart.

Preview on 2026-11-17 (before release; Forus not run):

| Client | People with 8+ interviews | Top ten share range |
| --- | --- | --- |
| Pace | 32 | 88–100% |
| Runlayer | 29 | 97–100% |
| Poetic | 41 | 99–100% |
| Luminai | 15 | 67–100% |
| January | 36 | all 100% |

## Correction: "Needs Scheduling" vs. "Availability Submitted"

An earlier version of this README claimed Ashby's `interviewSchedule.status`
only had three values (`NeedsScheduling` / `Complete` / `Cancelled`) and that
"has the candidate submitted availability" wasn't representable at all. That
was wrong — it was based on too small a sample of live data. The real status
enum, confirmed against this org, is much more granular:

```
NeedsScheduling → WaitingOnCandidateAvailability / WaitingOnCandidateBooking
                → CandidateAvailabilitySubmitted → Scheduled → WaitingOnFeedback → Complete
                                                                          (or Cancelled at any point)
```

- `NeedsScheduling` — nothing sent yet. This is the **Needs Scheduling** section.
- `WaitingOnCandidateAvailability` / `WaitingOnCandidateBooking` — an
  availability-request email or a self-schedule link *was* sent; waiting on
  the candidate. Not currently surfaced as its own section.
- `CandidateAvailabilitySubmitted` — the candidate replied with their times;
  waiting on someone to book. This is the **Availability Submitted** section.

So "Needs Scheduling" and "Availability Submitted" are genuinely distinct and
mutually exclusive states, not an ambiguous single flag — no custom field was
ever needed for this.

## Prerequisites

- Node.js 18+
- An Ashby API key (Admin → Integrations → API Keys)

## Setup

```bash
cp .env.example .env
npm install
```

Fill in `.env`:

| Variable | Required | Purpose |
| --- | --- | --- |
| `DASHBOARD_USER` | yes | HTTP Basic Auth username, required in front of every route (including `/api/*`) except `GET /privacy` and `GET /terms` (every dashboard: the privacy policy and terms Google's consent screen links to, in `legal/`), `/privacy.html` (scheduling pilot dashboards only: the Google Calendar policy) and Slack's `POST /api/slack/interactions` and `POST /api/slack/events`. One shared set of credentials, not per-user. |
| `DASHBOARD_PASSWORD` | yes | HTTP Basic Auth password. Compared with `crypto.timingSafeEqual`, not `===`. |
| `ALLOWED_EMAIL_DOMAINS` | no | Turns on Google sign-in (`src/signin.js`) in place of Basic Auth, e.g. `withpace.com,carrara.is`. Someone gets in only if Google's verified ID token has `email_verified`, an email on one of these domains, and a signed `hd` claim (the managing Google Workspace) on one of them too, which keeps out a personal Google account registered on a work address. Needs the four variables below; if any is missing or wrong, startup warns and the dashboard stays on Basic Auth. Unset everywhere but where it's being rolled out. |
| `GOOGLE_SIGNIN_CLIENT_ID` | with sign-in | The sign-in OAuth client (scopes `openid email profile` only). Not the Luminai calendar client. |
| `GOOGLE_SIGNIN_CLIENT_SECRET` | with sign-in | That client's secret. |
| `GOOGLE_SIGNIN_REDIRECT_URI` | with sign-in | `https://<this dashboard's address>/auth/google/callback`, exactly as registered on the client (Pace: `https://coordbots-production-d6be.up.railway.app/auth/google/callback`). Sign in on that address: the sign-in cookie is set there, so starting from any other address of the same dashboard fails as expired. |
| `SESSION_SECRET` | with sign-in | At least 32 characters (`openssl rand -hex 32`). Signs the session cookie; changing it signs everyone out. |
| `SESSION_HOURS` | no | How long a sign-in lasts. Default `24`. Nothing ends a session earlier, so this is how long someone removed from the company's Workspace keeps access. |
| `PASSWORD_SIGNIN` | no | With sign-in on, the shared password is a form on the sign-in page (no longer a Basic Auth header), and every use is logged (`[auth] Password sign-in`). `off` removes it and ends every password session. Rotating `DASHBOARD_PASSWORD` also ends them. The scheduling pilot's coordinator logins work as before. |
| `ADMIN_EMAILS` | no | With Google sign-in on, turns on the usage log (`src/usage-log.js`) and lists exactly who can read it at `/usage`, e.g. `someone@carrara.is`. Unset, nothing is recorded and `/usage` is a 404. Records sign-ins, page/tab/queue/section opens, Ashby links opened, hides, snoozes, restores, notes (not their text) and refreshes, kept 90 days on the volume. |
| `INTERVIEWER_LOAD_UNTIMED_INTERVIEWS` | no | Interview names (matched whole, comma-separated) that count toward Interviewer Load's interview number but not its hours: long blocks a real person is on but isn't with the candidate for. Poetic: `Build Time`. |
| `INTERVIEWER_LOAD_EXCLUDE` | no | Shared calendar accounts left out of Interviewer Load (counts and hours), by email, comma-separated, case-insensitive. Named on purpose, never a pattern. Forus: `recruiting@forus.com`. See § Interviewer load. |
| `INTERVIEWER_LOAD_STAGE_GROUPS` | no | Ashby stage groups (titles, comma-separated, case-insensitive) that get their own shade in Interviewer Load's bar, in order, at most five; the rest is Other. Unset: the five interview groups with the most hours in 90 days. Set where a client has more than five: January `IPS,HMS,Round 1,Final Round,CEO Interview`; Poetic `Initial Screen,Skills Assessment,Case Study,Background Screen,Work Trial`. See § Interviewer load. |
| `REMINDER_BOT_URL` | no | Turns on the Remind button on Feedback Overdue rows, with `REMINDER_BOT_SECRET`: the scorecard reminder bot's address on Railway's private network, e.g. `http://scorecard-bot.railway.internal:3000`. See § Scorecard reminders. Pace only. |
| `REMINDER_BOT_SECRET` | with reminders | The bot's `REMIND_SECRET`. Only one of the two set warns at startup and leaves reminders off. |
| `ASHBY_API_KEY` | yes | Reads applications and interview schedules. |
| `ASHBY_APP_BASE_URL` | no | Only change for a custom Ashby domain. |
| `FEEDBACK_OVERDUE_HOURS` | no | Default `24`. |
| `NEEDS_SCHEDULING_ALERT_HOURS` | no | Default `48`. This is a dashboard-defined threshold, not an Ashby concept. |
| `STALE_FEEDBACK_HOURS` | no | Default `350`. Feedback Overdue rows past this are marked "stale" in the Action queue. |
| `STALE_SCHEDULING_HOURS` | no | Default `168` (7 days). Needs Scheduling rows past this are marked "stale" in the Action queue. |
| `NO_FEEDBACK_INTERVIEWS` | no | Interview names nobody owes feedback on, comma-separated (see § Who owes feedback). Default none. |
| `FEEDBACK_LEADERBOARD_DAYS` | no | Default `90`. The leaderboard's rolling window. Also how long the every-schedule sync keeps schedules (window + 2 days). |
| `FEEDBACK_LEADERBOARD_MIN_INTERVIEWS` | no | Default `8`. Completed interviews needed to appear on the leaderboard at all. |
| `SOURCING_JOBS` | no | Ashby job ids (comma-separated) the Sourcing tab covers. Unset (every client but Pace): no tab, no sequence reads. Pace's three job ids live only in its Railway settings, not here. Needs the key's sourcing read permission. |
| `SOURCING_DEFAULT_SENDERS` | no | Sending mailboxes (emails) the Sourcing tab's "Sent by" starts on; listed even at zero. Set in Railway only. |
| `SOURCING_DAYS` | no | Default `90`. How far back an enrollment's start counts. |
| `SOURCING_REPLY_REPORT_ID` | no | The id (from its URL) of a saved Ashby report of sequences sent by reply received. Read with `report.synchronous` (needs the key's reports read permission); shown as one all-roles reply line. Set in Railway only. Unset: no reply line. |
| `INTERVIEWER_LIMIT_BUFFER` | no | Default `1`. An interviewer is flagged once remaining weekly capacity drops to this many slots or fewer. |
| `SOURCED_LOOKBACK_DAYS` | no | Default `3`. Recently Sourced shows referral/agency applications created within this many days. |
| `AVAILABILITY_SUBMITTED_ALERT_HOURS` | no | Default `24`. Color-coding threshold only — every submitted-and-unbooked candidate is shown regardless of age. |
| `REFRESH_INTERVAL_MINUTES` | no | How often the server re-pulls Ashby for the nine sections. Default `5`. The page itself polls the cached snapshot every 60s regardless. |
| `RESCHEDULE_COUNT_THRESHOLD` | no | Default `2`. Flags an interview event once its (self-tracked) reschedule count exceeds this. See § Rescheduled Interviews above. |
| `OFFERS_SIGNED_LOOKBACK_DAYS` | no | Default `7`. Offers Signed shows offers accepted (`decidedAt`) within this many days. Real Ashby enum field, not org-configured naming — no compatibility-script verification needed, unlike the keyword-matched vars below. |
| `DATA_DIR` | no | Where dismissals (`dismissals.json`), self-tracked history (`reschedule-tracking.json`) and the schedule and scorecard sync state (`schedule-sync.json`, `feedback-sync.json`) are persisted. Resolution order: `RAILWAY_VOLUME_MOUNT_PATH` (set automatically by Railway when a volume is attached — no manual config needed there) → `DATA_DIR` → `./data`. On any other cloud host, set `DATA_DIR` to a mounted volume so this state survives redeploys; on Railway, just attach a volume and both env vars can be left unset. The resolved path is logged on startup (`[server] Data directory: ...`). |
| `SCHEDULE_LOOKBACK_DAYS` | no | Default `30`. How far back `interviewSchedule.list` is pulled for the schedule-driven sections. Tune per client's interview volume — see § Scope. |
| `SOURCE_REFERRAL_KEYWORDS` / `SOURCE_AGENCY_KEYWORDS` | no | Defaults `referr` / `agenc`. Comma-separated, case-insensitive substrings matched against `source.sourceType.title` to classify Recently Sourced. **Every Ashby org names these differently** — run `scripts/check-ashby-compatibility.js` against a new client before trusting the defaults. Set to an empty value to disable a category. |
| `ONSITE_STAGE_KEYWORDS` | no | Default `final,exec`. Comma-separated, case-insensitive substrings matched against interview stage titles to approximate "onsite" (Ashby has no real location signal — see § Onsite Interviews Today). **January's convention, not an Ashby default** — verify with `scripts/check-ashby-compatibility.js` before onboarding a new client. Empty value disables the section. |
| `CLIENT_NAME` | no | Single source of truth for the client this deployment is for. Drives the browser tab title and page header: `"<CLIENT_NAME> Coordination Dashboard"`. Unset means a plain, unbranded `Candidate Dashboard`. |
| `DASHBOARD_TITLE` | no | Full override for the title/header text above — wins outright over the `CLIENT_NAME`-derived title if set. Only needed when the title doesn't fit the `"<name> Coordination Dashboard"` shape; not part of `.env.example` since most deployments won't need it. |
| (no variable) | — | Every response on every dashboard carries `X-Robots-Tag: noindex, nofollow`, and `/robots.txt` is public and disallows everything but `/privacy` and `/terms` (`src/no-index.js`), so no dashboard appears in search results. |
| `GOOGLE_SITE_VERIFICATION` | no | The file name Search Console's HTML-file method gives for this dashboard's address, e.g. `google1234abcd.html`. Served at exactly `/<that name>` without a login, containing `google-site-verification: <that name>`, so Google's OAuth Branding review can confirm ownership of a `*.up.railway.app` address. Keep it set after verifying; Google re-checks. |
| `CLIENT_LOGO` | no | The topbar logo: the name of a file in `public/assets/clients/` (`CLIENT_LOGO=luminai` serves `luminai.svg`, `.png` or `.webp`, and `luminai-dark.*` in dark mode if present). Unset shows Carrara's mark; a name with no file warns at startup and shows Carrara's mark. See that directory's README. |
| `CLIENT_ACCENT_COLOR` | no | Overrides the header accent color (topbar border + title text, default Carrara ember) so each client deployment is visually distinguishable at a glance. Any valid CSS color. |
| `DISPLAY_TIMEZONE` | no | Default `America/New_York`. Real IANA time zone name (e.g. `America/Los_Angeles`, `Europe/London`) — formats every absolute time in the UI (`app.js`, via `appConfig`) and computes the "is this today" day boundary for Onsite Interviews Today (`ashby.js`, read directly). **Must be an IANA name, not a fixed abbreviation** — `EST`/`PST`/`CST` etc. silently resolve to a fixed UTC offset that never observes daylight saving (confirmed: Node resolves `EST` to the fixed `America/Panama`, not real US Eastern time), reading an hour off for roughly half the year. Warns on startup (not silently) if the value looks like a fixed abbreviation instead of an IANA name. |
| `RECRUITER_ROLE_NAME` / `COORDINATOR_ROLE_NAME` | no | Defaults `Recruiter` / `Recruiting Coordinator`. Exact `hiringTeamRole.list` values (not a substring match) used for the Recruiter/Coordinator filter. **This org's actual role names, not an Ashby standard** — verify with `scripts/check-ashby-compatibility.js` before onboarding a new client. |
| `DISABLED_SECTIONS` | no | Comma-separated section keys (see § Section keys) to hide from this client's dashboard entirely. Empty by default (nothing hidden). An unrecognized key logs a startup warning rather than silently doing nothing. A tab whose sections are all off disappears (button and panel), and with only the Dashboard left the tab bar is hidden too. `feedbackLeaderboard` is also switched off on the server: never computed, never sent to the page (see § Feedback leaderboard). |
| `SCHEDULING_CLIENT_ID` | no | Turns on the scheduling pilot for this dashboard (see § Scheduling review). Empty by default: the Scheduling tab, the ready-to-schedule section, the booking and connection pages and their API routes all return 404, and the queue keeps the name "Needs scheduling". |

## Onboarding a new client

This was originally built against one specific Ashby org (January) and some
behavior is a best-effort approximation rather than something Ashby's API
actually guarantees for every org:

- **Source classification** (`SOURCE_REFERRAL_KEYWORDS`/`SOURCE_AGENCY_KEYWORDS`)
  keyword-matches `source.sourceType.title` — every org names its source
  types differently.
- **Onsite Interviews Today** (`ONSITE_STAGE_KEYWORDS`) keyword-matches
  interview stage titles, because Ashby has no structured onsite/location
  field anywhere. "final"/"exec" is January's naming convention, not
  anything Ashby-standard.
- **Interviewer Weekly Limits** only shows anything if the client actually
  uses Ashby's `weeklyLimit` interviewer-settings feature — some orgs never
  configure it, in which case this section is correctly empty, not broken.
- **Recruiter/Coordinator filter** (`RECRUITER_ROLE_NAME`/
  `COORDINATOR_ROLE_NAME`) matches an exact `hiringTeamRole.list` value —
  this org's roles happen to be "Recruiter"/"Recruiting Coordinator", but
  that's this org's naming, not an Ashby default.
- **Interviewer Load's split by stage** uses the client's Ashby stage groups
  (structural: `interviewStageGroup.list`, `interviewStage.info`), but how many
  they have is up to them. The compatibility script lists their interview groups
  with 90 days of hours. More than five: set `INTERVIEWER_LOAD_STAGE_GROUPS`. None:
  no split until they set some up. See § Interviewer load.
## Interviewer training tracker

On only where `TRAINING_TRACKER_CLIENT_ID` is set (Forus). It **replaces** the
Interviewer Training section above rather than sitting alongside it, and adds a
Training History section under it on the Interviewer Info tab, folded closed
(its own tab until 18 November 2026). Its "Completed (all time)" list is the
permanent record; the tracker's "Complete — not yet in the Ashby pool" group is
the to-do list, so someone can appear in both until they're added to the pool.

### Why it doesn't use Ashby's training paths

Ashby has a native interviewer-pool training path, and the section above reads
it. Two things make it unusable as the source of truth:

1. **One path per interviewer.** An interviewer can be on only one Ashby
   training path at a time, so anyone training on a second interview is
   invisible to it.
2. **Nobody uses it.** Confirmed against Forus's live org on 29 September 2026:
   of 29 interviewer pools exactly **one** has a training path enabled (`Bug
   Bash Engineers - Javascript`, configured `Shadow:1 + Shadow:1 +
   ReverseShadow:1`), and all 12 of its trainees sit at 0 of 1 completed.

So progress is derived from `interviewSchedule.list` instead — the same fetch
`listIssues()` already pages through, so the tracker adds **no** extra schedule
or application calls.

### It never writes to Ashby

`interviewerPool.addUser` is the only interviewer-pool write endpoint Ashby
exposes. There is no API to enrol someone in a training path, set their stage,
pause them, or change a required count — and this app deliberately writes
nothing back regardless. Consequences to keep in mind:

- Enrolment, pausing and requirements live in **this app's store**
  (`<DATA_DIR>/interviewer-training.json`). Point `DATA_DIR` at a mounted
  volume or every enrolment is lost on redeploy.
- A finished trainee shows as **"Complete — not yet in the Ashby pool"**. Adding
  them to the real pool stays a manual step, so the two can drift; that state
  exists specifically so the drift is visible rather than silent.
- Ashby's native training data is still read, but **only** to flag disagreement
  on a card. It never feeds the counts.

### What a path is

One Ashby interview title scoped to **one job** — "Coding Interview — Backend
Engineer". Both halves are load-bearing, because neither is unique alone
(confirmed against Forus's live data):

- One interview record can serve several roles: `[Forus] Portfolio
  Prioritization Work Time` covered both Strategic Accounts Lead and Enterprise
  CSM. Keying on the interview id alone would merge two roles' training.
- One role can be split across duplicate records: `[Tandem - Software Engineer]
  Technical Phone Screen` exists twice and Security Operations Lead appears
  under both. Keying on the id alone would split one role's training in half,
  and neither half would ever reach its required count.

Paths store resolved **interview ids**, not the title string, so renaming an
interview in Ashby can't silently orphan one. A new Ashby record matching a
path's title and job is surfaced as a **suggestion** to accept, never absorbed
automatically — same-titled duplicates aren't always equivalent.

The path picker is built from interviews actually **observed in schedules**,
not from `interview.list`: that endpoint returns only a fraction of an org's
interviews (103 of 364 at Forus), and most of what it does return is dormant
(all 8 `[Forus] Coding Interview` records produced zero events in 60 days).

### How a session is counted

A qualifying session is an interview event where the trainee is one of the
interviewers, on one of the path's interview ids, for the path's job, that has
finished and whose schedule isn't `Cancelled`.

- **Shadow vs reverse shadow is a sequence rule.** The schedule data can't tell
  them apart — both are "trainee on the panel" — so the first N counting
  sessions are shadows and the next are reverse shadows. Any session can be
  reclassified by hand, and an explicit role always wins over the rule.
- **Counting starts at enrolment.** Anything earlier is added deliberately as a
  manual credit, so enrolling someone mid-training can never retroactively
  complete them off the back of history.
- **A sole interviewer is not a shadow.** If the trainee was the *only*
  interviewer they ran the interview rather than shadowed it. Those are flagged
  for a human to confirm or discount, never counted silently.
- **Attendance can't be detected.** Ashby exposes no RSVP or response status
  anywhere on an event's interviewers — the full field set is `id`,
  `firstName`, `lastName`, `email`, `globalRole`, `isEnabled`, `updatedAt`,
  `isFeedbackRequired`, `interviewerPool`. A trainee who no-showed an interview
  that went ahead is therefore a manual "didn't attend" discount. Same wall as
  the declined-meetings note in § Scope.
- **Paused means recorded, not counted.** A session during a pause appears on
  the card, flagged, but doesn't advance progress and doesn't unpause anyone.

### Grouping and recency

**One card per interviewer, one row per path.** Counts are never combined
across paths — a shadow on the System Design interview says nothing about
readiness for the Bug Bash one, so each row keeps its own requirement,
progress, last-used date and actions. Consolidating the card is what stops
someone training on three interviews occupying three places on the page.

Cards group into Needs a decision / Paused / Stalled / In training / Complete.
A person's paths can disagree, so the card goes wherever its **most
attention-needing** path belongs, and every row carries its own state chip so
the choice hides nothing: a decision to make outranks a deliberate pause,
which outranks accidental neglect, which outranks routine progress. A person
reaches Complete only when **every** path is finished — one finished path
among several in flight isn't a finished interviewer. Archived paths appear in
Training History only, so they never drag a working card into a bucket.

A card's left border shades by time since the last interview that **happened**
on any path (counted or not) — the question is "is this person being used?",
not "is their progress advancing?". Steps at 7, 14 and 30 days; "Stalled" is
`TRAINING_STALLED_AFTER_DAYS` (30) and applies only to active trainees.

### Cost

The tracker reuses `listIssues()`'s schedules and applications, so it adds no
calls there. It resolves interview **titles** via `interview.info`, cached
permanently in `<DATA_DIR>/interview-titles-cache.json` and capped at 60 per
refresh cycle — a cold cache faces ~360 unseen interviews at Forus, and that
cycle is already rate-limited by its ~1,300 `application.info` calls. Titles
only feed the picker and the duplicate suggestion, never counting, so warming
over several cycles costs nothing.

- **Interviewer Training** only shows anything if the client actually uses
  Ashby's interviewer-pool training-path feature — some orgs never
  configure it, in which case this section is correctly empty, not broken.
  Unlike the naming-convention items above, this one uses real Ashby
  `Shadow`/`ReverseShadow` enum values, so there's no keyword to tune —
  it's purely a "does this org use this Ashby feature" question.
- **Offers** (Awaiting Acceptance / Not Yet Sent / Signed) uses
  real Ashby `offerProcessStatus` enum values — same "no keyword to tune"
  category as Interviewer Training above. Only shows anything if the client
  actually uses Ashby's Offers feature (and, for Offers Not Yet Sent,
  has an approval chain configured at all — `WaitingOnApprovalDefinition` is
  what shows if it doesn't). Ashby has no org-wide "approvals enabled"
  setting to check directly — `scripts/check-ashby-compatibility.js` samples
  `latestVersion.approvalStatus` across the org's offers instead (null means
  no approval process was ever configured for that offer) to tell "this
  client doesn't use approvals" apart from "just nothing pending right now."

Before turning this on for a new client, run:

```bash
node scripts/check-ashby-compatibility.js --api-key=<their Ashby API key>
```

It queries their Ashby org read-only (never creates/updates/deletes
anything) and reports, section by section, whether it'll work out of the
box, needs one of the keyword env vars above tuned to their naming, or will
be empty because of an Ashby-side configuration choice outside this app's
control — printing the actual source-type and stage titles it found so you
can pick the right keywords rather than guessing. See the script's own
header comment for all CLI options.

## Running locally against a different client

This repo's `.env` is the full local dev config (Basic Auth creds, thresholds,
etc.) for whichever client it's currently checked out for. Alongside it,
`.env.<client>` files (e.g. `.env.january`, `.env.luminai`, `.env.poetic`,
`.env.forus`) hold just that client's `ASHBY_API_KEY`, each starting with
a comment naming the client and its Railway project — e.g.:

```
# Client: Forus — Railway project "dashboard-forus"
ASHBY_API_KEY=...
```

`.gitignore` covers `.env` and `.env.*` (with an explicit exception for
`.env.example`), so none of these are ever committed.

To run the dashboard against one of these clients' real Ashby data instead of
whatever's in `.env`, override just `ASHBY_API_KEY` for that one run — **strip
the comment line first**, since `env`'s argument-list syntax can't parse it
(a bare `#` word gets treated as the command to run, failing with `env: #: No
such file or directory`):

```bash
env $(grep -v '^#' .env.forus) npm start
```

Everything else (`DASHBOARD_USER`, thresholds, `CLIENT_NAME`, etc.) still
comes from `.env` — this only swaps which Ashby org's data populates the
dashboard, and does not rebrand the header/title to match. `env $(cat
.env.forus) ...)` (no `grep`) will fail the same way on any of these files
now that they carry the identifying comment.

**Pace bulk reads against a client's key.** Each client's `ASHBY_API_KEY` is
the same key its live dashboard uses, and Ashby rate-limits per key. A local
run of `listIssues()`, a survey script, or anything else that pages through a
client's schedules shares that limit with the dashboard people are using, and
can throttle it. On 2026-11-17 two local `listIssues()` runs plus a survey
against Forus at once drew a stream of 429s that the live Forus dashboard
had to absorb too. Run one heavy read per client at a time, keep concurrency
low (4 or fewer), and spread multi-client work across clients rather than
stacking it on one. Profound is no longer a client: leave it out of these
runs entirely.

## Run

```bash
npm start
```

Open `http://localhost:3000`. The background refresh loop for all seven
sections starts immediately on startup and then runs on its own interval;
there's also a "Refresh now" button on the page for an on-demand pull.

## Dismissing cards

Every card, Action queue table row, and Onsite Interviews Today timeline
entry has the same two always-visible buttons (no click-to-open menu — see
§ Correction below):

- **Snooze** — hide until tomorrow; the card reappears at the next midnight in `DISPLAY_TIMEZONE`.
- **Hide** — hide indefinitely; the card stays hidden until someone restores it.

Either one fires immediately, no confirmation step, and a small toast at the
bottom of the page offers **Undo** for 12 seconds afterward. The first Snooze or
Hide in a browser asks for a name (or Skip), kept in that browser and saved with
each one as "Hidden by (self-reported)". It's a convenience so people know who
to ask, not a record: the dashboard has one shared login and anyone can type
any name.

The Action queue's last chip, **Hidden & snoozed**, lists every hide and snooze
in force, whatever the entity filters: what it's hiding from, Hidden or Snoozed,
by whom (self-reported) and when, with **Restore** on each. A candidate or
interviewer hidden but not on the dashboard right now is listed separately, so a
Hide can always be found. Entries from before this tab have no time or name.

Dismissals are per-candidate (they hide that person from *all* candidate
sections at once) or per-interviewer (for the Interviewer Weekly Limits
section), and are persisted to `<DATA_DIR>/dismissals.json` so "indefinitely"
survives restarts. The one exception is Ready to schedule (scheduling pilot only):
its dismissals are per submission, keyed `schedule:<scheduleId>:<submittedAt>`,
so a candidate dismissed elsewhere stays in Ready to schedule, and any later change
to the schedule in Ashby brings a hidden row back. Its status line counts hidden rows. Beyond the Undo toast and Restore, a card can also be brought back by
waiting for its "until tomorrow" window to lapse, `POST /api/undismiss` with
`{ "key": "candidate:<id>" }`, or deleting the relevant entry from
`dismissals.json`.

### Correction: the dismiss control used to be a floating menu

Originally a single **×** toggled a `position: fixed` popup menu offering
the two durations as a second click. Dropped after a live report of dismiss
"not working": a browser extension's own fixed-position overlay sat above
the popup and silently swallowed that second click (confirmed by
reproducing it in a normal profile and it going away in incognito — nothing
wrong with `dismissals.json` or the filtering logic, both of which already
covered every section correctly). Rather than chase that with a
higher z-index (a losing arms race — extensions commonly use
`z-index: 2147483647`, the maximum a 32-bit signed value allows), both
actions moved inline into the card's normal layout, where the "×" toggle
always lived and was never the fragile part. Clicks are handled on
`pointerdown` as well as `click` (see `activateDismissControl()` in
`app.js`) as further defense — `pointerdown` fires earlier in the same
interaction and is far less commonly intercepted than `click`. The Undo
toast replaces the old menu's second click as the safety net against an
accidental dismiss.

## Files

| File | What it does |
| --- | --- |
| `src/index.js` | Entry point — starts the server + background refresh loop. |
| `src/config.js` | Reads and validates env vars. Also owns `SECTION_KEYS` (see § Section keys) and warns on startup about any unrecognized `DISABLED_SECTIONS` entry. |
| `src/server.js` | Express app: serves the static dashboard, `GET /api/issues`, `POST /api/refresh`, `POST /api/dismiss`, `POST /api/undismiss`. |
| `src/ashby.js` | Paginated Ashby client; computes Feedback Overdue, Needs Scheduling, Availability Submitted (with stale rows marked), Interviewer Weekly Limits, Recently Sourced, Onsite Interviews Today, and the three Offers sections. |
| `src/concurrency.js` | `mapWithConcurrency` — bounds parallel `application.info` / `user.interviewerSettings` lookups. |
| `src/dismissals.js` | Persisted store of dismissed cards (`dismissals.json`); handles "today" expiry and "forever". |
| `src/issues.js` | Orchestrates the twelve sections (schedule/application-driven, interviewer training pool data, and offer data), guards against overlapping refreshes, filters out dismissed cards at serve time, holds the cached snapshot. |
| `src/syncStateFile.js` | Where the schedule and scorecard syncs keep their state on the volume (`schedule-sync.json`, `feedback-sync.json`), so a restart continues from the saved sync token. |
| `src/rescheduleTracking.js` | Persisted (`<DATA_DIR>/reschedule-tracking.json`) reschedule counter per interview event id, since Ashby has none of its own — see § Rescheduled Interviews above. |
| `public/` | The dashboard itself — plain HTML/CSS/JS, polls `/api/issues` every 60s. |

## Notes & limitations

- Only **Active** Ashby applications are considered (not Hired/Archived/Lead),
  and only those past Application Review (see Scope above) — **except**
  Recently Sourced, which shows all statuses. In that section, only Active
  candidates get a clickable Ashby link; others show as plain text because
  the profile URL hardcodes the "active" pipeline segment (see below).
- The Ashby profile link uses the `.../pipeline/active/...` URL pattern, which
  is only verified for Active applications. Recently Sourced therefore links
  Active candidates only; a non-Active candidate's row is intentionally
  unlinked rather than pointing at a URL that may 404.
- Interview-schedule lookback is 30 days — anything older and still
  unresolved wouldn't surface (see Scope above for the tradeoff). Interviewer
  Weekly Limits is not bounded by it: it counts from every schedule, kept
  current with Ashby's `syncToken` (`src/interviewer-load.js`; the whole
  history is read once, then each refresh reads only what changed, and the
  state is kept on the volume across restarts, see § Feedback leaderboard), so an interview booked months ago for this week still counts.
- Interviewer Weekly Limits counts interviews for the current calendar week,
  Monday to Sunday in `DISPLAY_TIMEZONE` (was Monday 00:00 UTC until November
  5, 2026), regardless of timezone settings in Ashby itself. Cancelled
  schedules don't count toward load.
- If an Ashby refresh fails outright, the dashboard keeps serving the last
  good snapshot rather than going blank, and shows the error next to the
  "Updated" timestamp.
- If a refresh is still running when the next one would normally start
  (interval tick, or clicking "Refresh now"), the new one is skipped rather
  than run concurrently — you'll see `refresh already in progress, skipping
  duplicate trigger` in the server log.

## Scheduling review (Luminai pilot deployed; automatic booking disabled)

Everything in this section is on only where `SCHEDULING_CLIENT_ID` is set (today:
Luminai). Other dashboards get 404s for its routes and pages, and `index.html` is
sent with its `<!-- scheduling:start -->`/`<!-- scheduling:end -->` blocks removed
(`src/scheduling/page-gate.js`, tested in `test/scheduling-flag.test.js`).

A fourth **Scheduling** tab supports coordinator-authored onsite drafts, current
Ashby interview-plan lookup, and approval before posting to a configured Slack
channel. Candidate-specific channels are the default; each client may explicitly
choose a shared channel. Approval for discussion never authorizes booking.

**Automatic booking is not connected.** Luminai's hosted Ashby session is saved
and read-only inspection is deployed. Anna's Google OAuth connection passed its
account-level read-only test on September 22; the complete interviewer calendar
check and calendar-aware full-agenda integration remain pending.
See [the pilot guide](docs/scheduling-pilot.md) for configuration, remaining work,
storage/recovery limits, and testing instructions.
