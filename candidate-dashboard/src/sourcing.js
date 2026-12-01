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
    if (!history) historyPending += 1;
    records.push({
      ...roleOf(l.app),
      senderEmail: l.sender.email,
      template,
      status: l.enrollment.status || "Unknown",
      startedAt: l.enrollment.createdAt,
      linkedBy: l.linkedBy,
      // null while this application's stage history hasn't been read yet.
      furthestOrder: history && role ? furthestOrderAfter(history, Date.parse(l.enrollment.createdAt), role) : null,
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

module.exports = { buildSourcing, linkEnrollments, describeRoles, furthestOrderAfter, senderOf, summarizeReplyReport };
