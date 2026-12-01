"use strict";

// The Sourcing tab, as pure functions: no Ashby, no disk, so every rule here
// is directly testable (test/sourcing.test.js). ashby.js's listSourcing()
// reads the inputs and calls these.
//
// Agreed 30 November 2026 (Pace first):
// - Two populations, never one funnel. OUTBOUND is sourcing sequence
//   enrollments (sequence.list): people Pace reached out to, most of whom
//   never apply. PIPELINE is applications on the tab's roles, however they
//   arrived. The page keeps them as separate blocks.
// - The tab covers a per-client list of jobs (SOURCING_JOBS). The shared
//   department/job/recruiter/coordinator filter narrows inside that list.
// - Who sent it: the enrollment's own `stages[].from` (the mailbox the
//   sequence sends from). It's the only person field Ashby gives a sequence:
//   templates have no owner, and a template named after a person is a
//   convention, not data. Where the application's credit disagrees (Pace:
//   one sender's 12 enrollments credited to another person), the sender
//   wins: it's the outreach field.
// - Linking an enrollment to a role: Ashby's own `applicationId` when it has
//   one. Otherwise OUR match: the candidate's application on one of the
//   tab's jobs created nearest the enrollment (Pace, 30 November: 97 of 251
//   linked this way, every one created after its enrollment, and the
//   template names agreed with the job in every case). The page says how
//   many are ours. Enrollments with neither stay unlinked and are listed by
//   sender and template, never dropped.
// - Conversion is calculated by us, never presented as Ashby's figure:
//   enrolled → the first interview stage (the plan's first stage of type
//   Active; Pace: Intro Screen) → each later stage. An enrollment has
//   reached a stage if its application entered that stage, or any later
//   interview stage, after the enrollment started. From stage history, not
//   current status, so someone screened then archived still counts.
//   Lead stages (New Lead, Reached Out, Replied) are not steps: every
//   enrollment becomes a Lead automatically, and Replied is skipped in
//   practice (all three Agent PM screens bypassed it).

const DAY = 24 * 60 * 60 * 1000;

// Stage types that are steps past the screen. Archived is an exit, not a
// step; Lead and PreInterviewScreen come before it.
const PROGRESS_TYPES = new Set(["Active", "Offer", "Hired"]);

// The mailbox an enrollment sends from: the first stage with a `from`.
function senderOf(enrollment) {
  for (const stage of enrollment.stages || []) {
    const from = stage && stage.from;
    if (from && from.email) return { email: String(from.email).toLowerCase(), name: String(from.displayName || "").trim() || from.email };
  }
  return { email: "", name: "Unknown sender" };
}

// Links each enrollment started in the window to an application on the
// tab's jobs. `apps` are application.list results for those jobs only.
// Returns [{ enrollment, sender, app|null, linkedBy: "ashby"|"match"|null,
// otherJob: bool }].
function linkEnrollments({ enrollments, apps, now, days }) {
  const since = now - days * DAY;
  const byId = new Map(apps.map((a) => [a.id, a]));
  const byCandidate = new Map();
  for (const a of apps) {
    const id = a.candidate && a.candidate.id;
    if (!id) continue;
    if (!byCandidate.has(id)) byCandidate.set(id, []);
    byCandidate.get(id).push(a);
  }
  const out = [];
  for (const e of enrollments) {
    const started = Date.parse(e.createdAt);
    if (!(started >= since)) continue;
    const sender = senderOf(e);
    if (e.applicationId) {
      const app = byId.get(e.applicationId) || null;
      out.push({ enrollment: e, sender, app, linkedBy: app ? "ashby" : null, otherJob: !app });
      continue;
    }
    const candidates = byCandidate.get(e.candidateId) || [];
    let best = null;
    for (const a of candidates) {
      const gap = Math.abs(Date.parse(a.createdAt) - started);
      if (!best || gap < best.gap) best = { app: a, gap };
    }
    out.push({ enrollment: e, sender, app: best ? best.app : null, linkedBy: best ? "match" : null, otherJob: false });
  }
  return out;
}

// Per job: the interview plan most of its applications are on, and that
// plan's stages in order. The screen is the first Active-type stage.
function describeRoles({ jobIds, apps, stagesByPlan }) {
  return jobIds.map((jobId) => {
    const own = apps.filter((a) => a.job && a.job.id === jobId);
    const planCounts = new Map();
    for (const a of own) {
      const planId = a.currentInterviewStage && a.currentInterviewStage.interviewPlanId;
      if (planId) planCounts.set(planId, (planCounts.get(planId) || 0) + 1);
    }
    const planId = [...planCounts].sort((x, y) => y[1] - x[1])[0]?.[0] || null;
    const stages = [...(stagesByPlan.get(planId) || [])]
      .sort((a, b) => a.orderInInterviewPlan - b.orderInInterviewPlan)
      .map((s) => ({ id: s.id, title: String(s.title || "").trim(), type: s.type, order: s.orderInInterviewPlan }));
    const screen = stages.find((s) => s.type === "Active") || null;
    const jobTitle = (own.find((a) => a.job && a.job.title) || {}).job?.title || "Unknown role";
    return {
      jobId,
      jobTitle,
      planId,
      stages,
      screen: screen ? { id: screen.id, title: screen.title, order: screen.order } : null,
      // The steps after the screen, for the conversion block.
      later: screen ? stages.filter((s) => s.order > screen.order && PROGRESS_TYPES.has(s.type)).map((s) => ({ id: s.id, title: s.title, order: s.order })) : [],
      // Where people sit, for the pipeline block: every stage but the exits
      // (the block counts Active and Lead applications only).
      pipelineStages: stages.filter((s) => s.type !== "Archived" && s.type !== "Hired").map((s) => ({ id: s.id, title: s.title, type: s.type })),
    };
  });
}

// The furthest interview stage (by plan order, Active/Offer/Hired types
// only) the application entered after `since`, or -1 for none. Stages are
// matched by id, then by title (a history entry from an older plan).
function furthestOrderAfter(history, since, role) {
  const byId = new Map(role.stages.map((s) => [s.id, s]));
  const byTitle = new Map(role.stages.map((s) => [s.title.toLowerCase(), s]));
  let furthest = -1;
  for (const h of history || []) {
    if (!(Date.parse(h.enteredStageAt) >= since)) continue;
    const stage = byId.get(h.stageId) || byTitle.get(String(h.title || "").trim().toLowerCase());
    if (!stage || !PROGRESS_TYPES.has(stage.type)) continue;
    if (stage.order > furthest) furthest = stage.order;
  }
  return furthest;
}

function buildSourcing({ jobIds, enrollments, templates, apps, histories, stagesByPlan, schedules, roleOf, defaultSenders, now, days, weekKey, replies = null }) {
  const roles = describeRoles({ jobIds, apps, stagesByPlan });
  const roleByJob = new Map(roles.map((r) => [r.jobId, r]));
  const templateTitle = (id) => (templates.get(id) || "").trim() || "Untitled template";

  const linked = linkEnrollments({ enrollments, apps, now, days });
  const records = [];
  const unlinked = new Map();
  const senders = new Map();
  let historyPending = 0;
  let reachedScreen = 0;
  // By the week the enrollment STARTED (cohort), for the health chart.
  const screenedByWeek = new Map();
  const pendingByWeek = new Map();
  const bump = (m, k) => m.set(k, (m.get(k) || 0) + 1);
  for (const l of linked) {
    const s = senders.get(l.sender.email) || { email: l.sender.email, name: l.sender.name, count: 0 };
    s.count += 1;
    senders.set(l.sender.email, s);
    const template = templateTitle(l.enrollment.sequenceTemplateId);
    if (!l.app) {
      const key = `${l.sender.email}\u0000${template}\u0000${l.otherJob ? 1 : 0}`;
      const u = unlinked.get(key) || { senderEmail: l.sender.email, senderName: l.sender.name, template, otherJob: l.otherJob, count: 0 };
      u.count += 1;
      unlinked.set(key, u);
      continue;
    }
    const role = roleByJob.get(l.app.job && l.app.job.id);
    const history = histories.get(l.app.id);
    const cohortWeek = weekKey(Date.parse(l.enrollment.createdAt));
    if (!history) { historyPending += 1; bump(pendingByWeek, cohortWeek); }
    const furthestOrder = history && role ? furthestOrderAfter(history, Date.parse(l.enrollment.createdAt), role) : null;
    if (furthestOrder !== null && role.screen && furthestOrder >= role.screen.order) { reachedScreen += 1; bump(screenedByWeek, cohortWeek); }
    records.push({
      ...roleOf(l.app),
      senderEmail: l.sender.email,
      template,
      status: l.enrollment.status || "Unknown",
      startedAt: l.enrollment.createdAt,
      linkedBy: l.linkedBy,
      // null while this application's stage history hasn't been read yet.
      furthestOrder,
    });
  }

  // Default senders always listed, at zero if they sent nothing.
  const senderList = [...senders.values()];
  for (const d of defaultSenders) {
    if (!senders.has(d.email)) senderList.push({ email: d.email, name: d.name, count: 0 });
  }
  const isDefault = new Set(defaultSenders.map((d) => d.email));
  senderList.sort((a, b) => Number(isDefault.has(b.email)) - Number(isDefault.has(a.email)) || b.count - a.count || a.name.localeCompare(b.name));

  // Pipeline: Active and Lead applications by current stage. A different
  // population from the enrollments above (most applicants were never
  // sequenced, most of the sequenced never applied).
  const pipelineGroups = new Map();
  for (const a of apps) {
    if (a.status !== "Active" && a.status !== "Lead") continue;
    const stageId = a.currentInterviewStage && a.currentInterviewStage.id;
    if (!stageId) continue;
    const r = roleOf(a);
    const key = [r.jobId, r.recruiterId, r.coordinatorId, stageId].join("\u0000");
    const g = pipelineGroups.get(key) || { ...r, stageId, stageTitle: String(a.currentInterviewStage.title || "").trim(), count: 0 };
    g.count += 1;
    pipelineGroups.set(key, g);
  }

  // Initial screens: schedules at each role's screen stage, this week and
  // last, by when the screen starts (DISPLAY_TIMEZONE weeks, Monday first).
  const appById = new Map(apps.map((a) => [a.id, a]));
  const thisWeek = weekKey(now);
  const lastWeek = weekKey(now - 7 * DAY);
  const screenGroups = new Map();
  for (const s of schedules) {
    if (s.status === "Cancelled") continue;
    const app = appById.get(s.applicationId);
    if (!app) continue;
    const role = roleByJob.get(app.job && app.job.id);
    if (!role || !role.screen || s.interviewStageId !== role.screen.id) continue;
    const starts = (s.interviewEvents || []).map((e) => Date.parse(e.startTime)).filter(Number.isFinite);
    if (!starts.length) continue;
    const start = Math.min(...starts);
    const wk = weekKey(start);
    const week = wk === thisWeek ? "this" : wk === lastWeek ? "last" : null;
    if (!week) continue;
    const ends = (s.interviewEvents || []).map((e) => Date.parse(e.endTime)).filter(Number.isFinite);
    const done = ends.length > 0 && Math.max(...ends) <= now;
    const r = roleOf(app);
    const key = [r.jobId, r.recruiterId, r.coordinatorId, week, done].join("\u0000");
    const g = screenGroups.get(key) || { ...r, week, done, count: 0 };
    g.count += 1;
    screenGroups.set(key, g);
  }

  return {
    days,
    roles: roles.map(({ jobId, jobTitle, screen, later, pipelineStages }) => ({ jobId, jobTitle, screen, later, pipelineStages })),
    senders: senderList.map((s) => ({ ...s, isDefault: isDefault.has(s.email) })),
    enrollments: records,
    unlinked: [...unlinked.values()].sort((a, b) => b.count - a.count),
    historyPending,
    pipeline: [...pipelineGroups.values()],
    screens: [...screenGroups.values()],
    // Ashby's own reply figure (summarizeReplyReport), or { error }, or null
    // where no report is configured. Passed through untouched: it has no
    // sender or role, so nothing here can split it.
    replies,
    // The health strip at the top of Outbound: every sequence, every sender,
    // never filtered. See outboundHealth().
    health: outboundHealth({ enrollments, replies, now, days, weekKey, windowTotal: linked.length, reachedScreen, historyPending, screenedByWeek, pendingByWeek }),
  };
}

// A sequence Ashby has closed. Pace (1 December 2026): 218 Completed, 33
// Cancelled, nothing else, so the value Ashby gives a live sequence has
// never been seen. "Running" is therefore anything with a status that is
// NOT one of these, rather than a match on a guessed word: matching
// "Running" and being wrong would say "Nothing in flight" while outreach
// was going out.
const CLOSED_STATUSES = new Set(["Completed", "Cancelled"]);

// A week's replies "may still come in" until the week ended this long ago.
// Ashby's report files a reply under the week the sequence was SENT, and
// Pace's templates run up to four emails three weekdays apart (about nine
// days), with replies after that.
const SETTLING_DAYS = 14;

// The same for reaching a screen, counted under the week the sequence
// started. Pace, 1 December 2026: the six who reached Intro Screen did so
// 3.3 to 20.3 days after their sequence started (median 8.3). Six people
// can't set a firm rule; revisit once there are more.
const SCREEN_SETTLING_DAYS = 21;

// Below this many weeks with sends whose screens have settled, the chart
// says there's too little history to read a trend. Counts only either way.
const MIN_TREND_WEEKS = 6;

// The health strip, agreed 1 December 2026. Always every sequence in Ashby
// and every sender: the reply figure can't be filtered, and a strip where
// some numbers follow the filter and others don't gets misread. The detail
// below it follows the filters.
// - In flight: how many sequences are running, and when the newest one
//   started. Ashby records no send time per email (a step has only
//   id/type/from/sendAfter), so the date is the last START, never "last
//   email sent". No staleness threshold: the date carries it.
// - Sent: sequences started in the last 7 days against the 7 before
//   (rolling, so Monday morning isn't always near zero).
// - Reached a screen: ours, over every enrollment in the window. Replies
//   can't be joined to people (the report is counts by week), so this is
//   per enrollment, never "replies that reached a screen".
// - Weeks: sequences started per week (DISPLAY_TIMEZONE, Monday first),
//   from the first week with a send in the window up to this week, empty
//   weeks included: a run of zeros at the end is the point. Replies come
//   from Ashby's report, matched to our weeks by its week label.
// - Reached a screen per week (agreed 1 December 2026): by COHORT, the week
//   the sequence started, never the week the screen happened. Ashby files
//   replies under the week sent, so all three series count the same people.
//   Counts only, no weekly rates: at Pace a week holds one to three. A
//   "reached Intro Screen" is the lead's activation: none of Pace's
//   enrolled applications stopped in Application Review on the way.
function outboundHealth({ enrollments, replies, now, days, weekKey, windowTotal, reachedScreen, historyPending, screenedByWeek = new Map(), pendingByWeek = new Map() }) {
  let running = 0, lastStarted = -Infinity, sent7 = 0, sentPrior7 = 0;
  const since = now - days * DAY;
  const sentByWeek = new Map();
  for (const e of enrollments) {
    const status = String(e.status || "").trim();
    if (status && !CLOSED_STATUSES.has(status)) running += 1;
    const started = Date.parse(e.createdAt);
    if (!Number.isFinite(started)) continue;
    if (started > lastStarted) lastStarted = started;
    if (started > now - 7 * DAY && started <= now) sent7 += 1;
    else if (started > now - 14 * DAY && started <= now - 7 * DAY) sentPrior7 += 1;
    if (started >= since && started <= now) {
      const wk = weekKey(started);
      sentByWeek.set(wk, (sentByWeek.get(wk) || 0) + 1);
    }
  }

  // Ashby's week labels, onto our Monday weeks. A label that isn't an ISO
  // date is counted (unplacedReplyWeeks), never guessed. Read 36 hours into the
  // labelled day so a bare date (parsed as UTC midnight) lands on that day
  // in the display timezone, and a Sunday-start week lands on the Monday
  // after it, the week holding six of its seven days.
  const ashbyByWeek = new Map();
  let unplacedReplyWeeks = 0;
  for (const w of (replies && !replies.error && replies.weeks) || []) {
    // ISO dates only (Pace's report: "2026-11-02"). Date.parse alone is too
    // lenient: it reads "Week 45" as the year 45.
    const m = /^(\d{4}-\d{2}-\d{2})/.exec(String(w.week).trim());
    const ms = m ? Date.parse(m[1]) : NaN;
    if (!Number.isFinite(ms)) { unplacedReplyWeeks += 1; continue; }
    const wk = weekKey(ms + 36 * 60 * 60 * 1000);
    const a = ashbyByWeek.get(wk) || { replied: 0, total: 0 };
    a.replied += w.replied;
    a.total += w.total;
    ashbyByWeek.set(wk, a);
  }

  const weeks = [];
  const thisWeek = weekKey(now);
  const first = [...sentByWeek.keys(), ...ashbyByWeek.keys()].filter((k) => k <= thisWeek).sort()[0];
  if (first) {
    for (let wk = first, guard = 0; wk <= thisWeek && guard < 60; guard += 1) {
      const a = ashbyByWeek.get(wk) || null;
      const weekEnd = Date.parse(wk) + 7 * DAY;
      weeks.push({
        week: wk,
        sent: sentByWeek.get(wk) || 0,
        // null where the report has no row for this week (or no report).
        replied: a ? a.replied : null,
        ashbyTotal: a ? a.total : null,
        settling: now - weekEnd < SETTLING_DAYS * DAY,
        // Cohort: of this week's sends, how many have reached a screen since.
        screened: screenedByWeek.get(wk) || 0,
        screenSettling: now - weekEnd < SCREEN_SETTLING_DAYS * DAY,
        historyPending: pendingByWeek.get(wk) || 0,
      });
      wk = weekKey(Date.parse(wk) + 7 * DAY + 36 * 60 * 60 * 1000);
    }
  }

  return {
    running,
    total: enrollments.length,
    lastStartedAt: Number.isFinite(lastStarted) ? new Date(lastStarted).toISOString() : null,
    sent7,
    sentPrior7,
    windowTotal,
    reachedScreen,
    historyPending,
    weeks,
    unplacedReplyWeeks,
    settlingDays: SETTLING_DAYS,
    screenSettlingDays: SCREEN_SETTLING_DAYS,
    settledWeeks: weeks.filter((w) => w.sent > 0 && !w.screenSettling).length,
    weeksWithSends: weeks.filter((w) => w.sent > 0).length,
    minTrendWeeks: MIN_TREND_WEEKS,
  };
}

// Replies, from a saved Ashby report read with report.synchronous
// (SOURCING_REPLY_REPORT_ID). Ashby's API has no reply field on a sequence;
// this report is Ashby's own count. Pace's (30 November 2026): "Sequences
// Sent, By Reply Received, Last 3 Months", columns Week | Sequence's Has
// Received Reply? (Replied / No Reply) | Count. Week is its only dimension:
// no sequence, template, sender or role, so it is shown as one all-roles
// figure and never split or filtered. Its total matched sequence.list's
// enrollment count exactly (251), and it counted 14 replies where only 3
// people were ever moved to the Replied stage.
// Columns are found by name (a client's saved report, so org-configured):
// one mentioning "repl", one mentioning "count", optionally "week".
function summarizeReplyReport(reportData) {
  const columns = (reportData && reportData.columnNames) || [];
  const find = (re) => columns.findIndex((c) => re.test(String(c)));
  const replyCol = find(/repl/i), countCol = find(/count/i), weekCol = find(/week/i);
  if (replyCol < 0 || countCol < 0) throw new Error(`reply report has no reply and count columns (columns: ${columns.join(", ") || "none"})`);
  let rows = (reportData.data || []).filter(Array.isArray);
  if (rows.length && JSON.stringify(rows[0]) === JSON.stringify(columns)) rows = rows.slice(1);
  const isReplied = (v) => /^(replied|yes|true)$/i.test(String(v).trim());
  const weeks = new Map();
  let replied = 0, total = 0;
  for (const row of rows) {
    const n = Number(row[countCol]);
    if (!Number.isFinite(n)) continue;
    total += n;
    if (isReplied(row[replyCol])) replied += n;
    if (weekCol >= 0) {
      const w = weeks.get(row[weekCol]) || { week: String(row[weekCol]), replied: 0, total: 0 };
      w.total += n;
      if (isReplied(row[replyCol])) w.replied += n;
      weeks.set(row[weekCol], w);
    }
  }
  return {
    title: (reportData.metadata && reportData.metadata.title) || "Ashby report",
    generatedAt: (reportData.metadata && reportData.metadata.reportGeneratedAt) || null,
    replied,
    total,
    weeks: [...weeks.values()].filter((w) => w.total > 0).sort((a, b) => a.week.localeCompare(b.week)),
  };
}

module.exports = { buildSourcing, outboundHealth, linkEnrollments, describeRoles, furthestOrderAfter, senderOf, summarizeReplyReport };
