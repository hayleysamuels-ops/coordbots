"use strict";

// The Sourcing tab, as pure functions: no Ashby, no disk, so every rule here
// is directly testable (test/sourcing.test.js). ashby.js's listSourcing()
// reads the inputs and calls these.
//
// Rebuilt 1 December 2026 (Pace; Hayley and Catherine's call): one funnel
// table, a row per role, Reached out → Replied → First screen → Offer →
// Hired, pass-through rates between, overall conversion at the end, and a
// role opens to its sequences. Outreach activity (in flight, sent per week)
// sits below it. Pipeline (applications however they arrived) is a
// different population and lives on the Dashboard tab.
//
// - The unit is the sequence enrollment, and a sequence's ROLE is set in
//   config (SOURCING_SEQUENCE_ROLES), never taken from an application:
//   Pace's 82 Agent PM enrollees all also have an MTS application, so a
//   job-based rule puts people in the wrong role.
// - A stage counts when ANY of the candidate's applications on the tab's
//   jobs entered it after the enrollment started, from stage history (so
//   screened-then-archived still counts). Stage TYPES, not titles: first
//   screen = any Active-type stage, offer = Offer or Hired, hired = Hired.
//   Lead stages (incl. "Replied") are not steps. Checked 1 December 2026
//   against Ashby's own Sequences page: this count matched its conversion
//   rate on all three sequences shown (Greg MTS 1 of 49 = 2%, Luis Sourcing
//   MTS 2 of 64 = 3%, AE Sourcing 0 of 56).
// - Replied is Ashby's figure, from the saved report
//   (SOURCING_REPLY_REPORT_ID). Its API has no reply field anywhere on a
//   sequence. Per sequence only once the report is grouped by sequence;
//   until then the total alone, never split by us.
// - Sender: the enrollment's own `stages[].from` (the sending mailbox). The
//   API has no "Created by" on a template.

const DAY = 24 * 60 * 60 * 1000;

// The mailbox an enrollment sends from: the first stage with a `from`.
function senderOf(enrollment) {
  for (const stage of enrollment.stages || []) {
    const from = stage && stage.from;
    if (from && from.email) return { email: String(from.email).toLowerCase(), name: String(from.displayName || "").trim() || from.email };
  }
  return { email: "", name: "Unknown sender" };
}

// SOURCING_SEQUENCE_ROLES: "Role=templateId,templateId;Role=templateId".
// Order is the table's order. Returns [{ role, templateIds }].
function parseSequenceRoles(text) {
  const out = [];
  for (const part of String(text || "").split(";")) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    const role = part.slice(0, i).trim();
    const templateIds = part.slice(i + 1).split(",").map((s) => s.trim()).filter(Boolean);
    if (role && templateIds.length) out.push({ role, templateIds });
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
      // Where people sit, for the pipeline block: every stage but the exits
      // (the block counts Active and Lead applications only).
      pipelineStages: stages.filter((s) => s.type !== "Archived" && s.type !== "Hired").map((s) => ({ id: s.id, title: s.title, type: s.type })),
    };
  });
}

// Where a stage's type is looked up: by id across every plan, then by
// title (a history entry from an older plan). A title that means two
// different types in two plans is left unknown rather than guessed.
function stageTypes(stagesByPlan) {
  const byId = new Map();
  const byTitle = new Map();
  for (const stages of stagesByPlan.values()) {
    for (const s of stages) {
      byId.set(s.id, s.type);
      const t = String(s.title || "").trim().toLowerCase();
      if (!byTitle.has(t)) byTitle.set(t, s.type);
      else if (byTitle.get(t) !== s.type) byTitle.set(t, null);
    }
  }
  return (h) => byId.get(h.stageId) || byTitle.get(String(h.title || "").trim().toLowerCase()) || null;
}


function emptyCounts() {
  return { reached: 0, replied: null, screen: 0, offer: 0, hired: 0 };
}

function addCounts(into, c) {
  into.reached += c.reached;
  into.screen += c.screen;
  into.offer += c.offer;
  into.hired += c.hired;
}

// The funnel: roles (config order, then "Other sequences" for any template
// with enrollments that isn't mapped), each with its sequences.
function buildFunnel({ enrollments, templates, sequenceRoles, apps, histories, stagesByPlan, now, days, weekKey, replies = null, sequenceUrl = "" }) {
  const since = now - days * DAY;
  const typeOf = stageTypes(stagesByPlan);
  const appsByCandidate = new Map();
  for (const a of apps) {
    const id = a.candidate && a.candidate.id;
    if (!id) continue;
    if (!appsByCandidate.has(id)) appsByCandidate.set(id, []);
    appsByCandidate.get(id).push(a);
  }
  const roleOfTemplate = new Map();
  for (const r of sequenceRoles) for (const id of r.templateIds) roleOfTemplate.set(id, r.role);
  const repliesBySeq = replies && !replies.error ? replies.bySequence || null : null;

  const sequences = new Map();
  const screenedByWeek = new Map();
  let historyPending = 0;
  let first = Infinity, last = -Infinity;
  for (const e of enrollments) {
    const started = Date.parse(e.createdAt);
    if (!(started >= since && started <= now)) continue;
    if (started < first) first = started;
    if (started > last) last = started;
    const id = e.sequenceTemplateId || "";
    let q = sequences.get(id);
    if (!q) {
      const title = String(templates.get(id) || "").trim() || "Untitled sequence";
      q = { templateId: id, title, role: roleOfTemplate.get(id) || null, senders: new Map(), counts: emptyCounts(), historyPending: 0 };
      sequences.set(id, q);
    }
    const sender = senderOf(e);
    const sd = q.senders.get(sender.email) || { ...sender, count: 0 };
    sd.count += 1;
    q.senders.set(sender.email, sd);
    q.counts.reached += 1;

    let screen = false, offer = false, hired = false, pending = false;
    for (const a of appsByCandidate.get(e.candidateId) || []) {
      const history = histories.get(a.id);
      if (!history) { pending = true; continue; }
      for (const h of history) {
        if (!(Date.parse(h.enteredStageAt) >= started)) continue;
        const type = typeOf(h);
        if (type === "Active") screen = true;
        else if (type === "Offer") screen = offer = true;
        else if (type === "Hired") screen = offer = hired = true;
      }
    }
    if (screen) {
      q.counts.screen += 1;
      const wk = weekKey(started);
      screenedByWeek.set(wk, (screenedByWeek.get(wk) || 0) + 1);
    }
    if (offer) q.counts.offer += 1;
    if (hired) q.counts.hired += 1;
    if (pending) { q.historyPending += 1; historyPending += 1; }
  }

  const seqList = [...sequences.values()].map((q) => {
    const r = repliesBySeq ? repliesBySeq[q.title.toLowerCase()] : undefined;
    // Grouped report: a sequence with no row there had no replies counted.
    q.counts.replied = repliesBySeq ? (r ? r.replied : 0) : null;
    return {
      templateId: q.templateId,
      title: q.title,
      role: q.role,
      url: sequenceUrl && q.templateId ? sequenceUrl.replace("{id}", encodeURIComponent(q.templateId)) : null,
      senders: [...q.senders.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
      counts: q.counts,
      historyPending: q.historyPending,
    };
  });

  const roleNames = sequenceRoles.map((r) => r.role);
  if (seqList.some((q) => !q.role)) roleNames.push(null);
  const roles = roleNames.map((role) => {
    const own = seqList.filter((q) => q.role === role).sort((a, b) => b.counts.reached - a.counts.reached || a.title.localeCompare(b.title));
    const counts = emptyCounts();
    for (const q of own) addCounts(counts, q.counts);
    counts.replied = repliesBySeq ? own.reduce((n, q) => n + q.counts.replied, 0) : null;
    return { role: role || "Other sequences", mapped: Boolean(role), sequences: own, counts };
  });

  const totals = emptyCounts();
  for (const r of roles) addCounts(totals, r.counts);
  if (repliesBySeq) totals.replied = roles.reduce((n, r) => n + r.counts.replied, 0);
  else if (replies && !replies.error) totals.replied = replies.replied;

  return {
    roles,
    totals,
    // Ashby's replies per sequence (report grouped by sequence) or only as
    // the total; null where there's no readable report.
    repliesBy: repliesBySeq ? "sequence" : replies && !replies.error ? "total" : null,
    repliesError: replies && replies.error ? replies.error : null,
    firstStartedAt: Number.isFinite(first) ? new Date(first).toISOString() : null,
    lastStartedAt: Number.isFinite(last) ? new Date(last).toISOString() : null,
    historyPending,
    screenedByWeek,
  };
}

function buildSourcing({ jobIds, enrollments, templates, sequenceRoles, apps, histories, stagesByPlan, schedules, roleOf, now, days, weekKey, replies = null, sequenceUrl = "" }) {
  const roles = describeRoles({ jobIds, apps, stagesByPlan });
  const roleByJob = new Map(roles.map((r) => [r.jobId, r]));
  const funnel = buildFunnel({ enrollments, templates, sequenceRoles, apps, histories, stagesByPlan, now, days, weekKey, replies, sequenceUrl });
  const { screenedByWeek, ...funnelOut } = funnel;

  // Pipeline: Active and Lead applications by current stage. A different
  // population from the funnel's enrollments (most applicants were never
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
    funnel: funnelOut,
    // Pipeline (Dashboard tab): applications on these jobs by current stage,
    // and initial screens this week and last. Follows the shared filter.
    pipelineRoles: roles.map(({ jobId, jobTitle, screen, pipelineStages }) => ({ jobId, jobTitle, screen, pipelineStages })),
    pipeline: [...pipelineGroups.values()],
    screens: [...screenGroups.values()],
    // Ashby's reply report (summarizeReplyReport), or { error }, or null.
    replies,
    health: outboundHealth({ enrollments, replies, now, days, weekKey, screenedByWeek }),
  };
}

// A sequence Ashby has closed. Pace (1 December 2026): 218 Completed, 33
// Cancelled, nothing else, so the value Ashby gives a live sequence has
// never been seen. "Running" is therefore anything with a status that is
// NOT one of these, rather than a match on a guessed word: matching
// "Running" and being wrong would say "Nothing in flight" while outreach
// was going out.
const CLOSED_STATUSES = new Set(["Completed", "Cancelled"]);

// Below this many weeks with sends, the chart says there's too little
// history to read a trend. Counts only either way.
const MIN_TREND_WEEKS = 6;

// Outreach activity, below the funnel (1 December 2026). Every sequence and
// every sender. In flight: how many are running and when the newest
// STARTED (Ashby records no send time per email). Sent: last 7 days against
// the 7 before, rolling. Weeks: by the week each sequence started (Monday
// first, DISPLAY_TIMEZONE), first send to this week, empty weeks kept: sent
// (ours), replied (Ashby's report, filed under the week sent) and first
// screen (the funnel's count, by the same cohort). Counts only.
function outboundHealth({ enrollments, replies, now, days, weekKey, screenedByWeek = new Map() }) {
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
      weeks.push({
        week: wk,
        sent: sentByWeek.get(wk) || 0,
        // null where the report has no row for this week (or no report).
        replied: a ? a.replied : null,
        ashbyTotal: a ? a.total : null,
        // Cohort: of this week's sends, how many have reached a screen since.
        screened: screenedByWeek.get(wk) || 0,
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
    weeks,
    unplacedReplyWeeks,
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
  // A sequence (template) column, once someone adds that grouping in Ashby.
  // Not the reply column: Pace's is titled "Sequence's Has Received Reply?".
  const seqCol = columns.findIndex((c, i) => i !== replyCol && /sequence|template/i.test(String(c)) && !/repl/i.test(String(c)));
  if (replyCol < 0 || countCol < 0) throw new Error(`reply report has no reply and count columns (columns: ${columns.join(", ") || "none"})`);
  let rows = (reportData.data || []).filter(Array.isArray);
  if (rows.length && JSON.stringify(rows[0]) === JSON.stringify(columns)) rows = rows.slice(1);
  const isReplied = (v) => /^(replied|yes|true)$/i.test(String(v).trim());
  const weeks = new Map();
  const sequences = new Map();
  let replied = 0, total = 0;
  for (const row of rows) {
    const n = Number(row[countCol]);
    if (!Number.isFinite(n)) continue;
    total += n;
    if (isReplied(row[replyCol])) replied += n;
    if (seqCol >= 0) {
      const title = String(row[seqCol] == null ? "" : row[seqCol]).trim();
      const key = title.toLowerCase();
      const q = sequences.get(key) || { title, replied: 0, total: 0 };
      q.total += n;
      if (isReplied(row[replyCol])) q.replied += n;
      sequences.set(key, q);
    }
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
    // Per sequence title (lowercased key), or null when the report has no
    // sequence grouping: then replies exist only as the total.
    bySequence: seqCol >= 0 ? Object.fromEntries(sequences) : null,
  };
}

module.exports = { buildSourcing, buildFunnel, outboundHealth, describeRoles, senderOf, parseSequenceRoles, summarizeReplyReport };
