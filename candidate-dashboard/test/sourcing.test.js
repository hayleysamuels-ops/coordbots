'use strict';
// Sourcing tab rules (src/sourcing.js), rebuilt 1 December 2026: a funnel
// per role and sequence, the role taken from the sequence (config), stages
// counted on any of the candidate's applications on the tab's jobs after
// the sequence started, from history; replies only from Ashby's report.
// Pipeline (applications however they arrived) is a separate block.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { buildSourcing, buildFunnel, outboundHealth, describeRoles, senderOf, parseSequenceRoles } = require('../src/sourcing');
const { weekKey } = require('../src/interviewer-load');

const NOW = Date.parse('2026-11-30T15:00:00Z'); // a Monday
const D = 24 * 36e5;
const iso = (ms) => new Date(ms).toISOString();

const JOB_PM = 'job-pm', JOB_AE = 'job-ae';
const PLAN = 'plan-1';
const STAGES = [
  ['s-new', 'New Lead', 'Lead', 0],
  ['s-out', 'Reached Out', 'Lead', 1],
  ['s-rep', 'Replied', 'Lead', 2],
  ['s-rev', 'Application Review', 'PreInterviewScreen', 3],
  ['s-scr', 'Intro Screen', 'Active', 4],
  ['s-mid', 'Intermediate', 'Active', 5],
  ['s-on', 'Onsite', 'Active', 6],
  ['s-off', 'Offer', 'Offer', 7],
  ['s-arc', 'Archived', 'Archived', 8],
  ['s-hir', 'Hired', 'Hired', 9],
].map(([id, title, type, orderInInterviewPlan]) => ({ id, title, type, orderInInterviewPlan }));
const stage = (id) => STAGES.find((s) => s.id === id);

function app(id, { job = JOB_PM, candidate = `c-${id}`, status = 'Lead', at = 's-out', createdDaysAgo = 10, title = 'Agent PM' } = {}) {
  const s = stage(at);
  return {
    id, status, createdAt: iso(NOW - createdDaysAgo * D), updatedAt: iso(NOW - D),
    candidate: { id: candidate },
    job: { id: job, title, departmentId: 'dep' },
    currentInterviewStage: { id: s.id, title: s.title, type: s.type, interviewPlanId: PLAN },
    hiringTeam: [],
  };
}

function enrollment(id, { applicationId = null, candidateId = `cand-${id}`, daysAgo = 20, status = 'Completed', from = 'sender-a@example.test', name = 'Sender A', template = 't-pm' } = {}) {
  return {
    id, applicationId, candidateId, status, sequenceTemplateId: template, createdAt: iso(NOW - daysAgo * D),
    stages: [{ id: 'e1', type: 'Email', from: { email: from, displayName: name } }, { id: 'e2', type: 'Email', from: { email: from, displayName: name } }],
  };
}

const roleOf = (a) => ({ jobId: a.job.id, jobTitle: a.job.title, departmentId: 'dep', recruiterId: null, recruiterName: null, coordinatorId: null, coordinatorName: null });

const ROLES = [{ role: 'Agent PM', templateIds: ['t-pm'] }, { role: 'Enterprise AE', templateIds: ['t-ae'] }];

function build({ enrollments = [], apps = [], histories = new Map(), schedules = [], jobIds = [JOB_PM], replies = null, sequenceRoles = ROLES, sequenceUrl = '' } = {}) {
  return buildSourcing({
    jobIds, enrollments, apps, histories, schedules, roleOf, sequenceRoles, sequenceUrl, replies,
    templates: new Map([['t-pm', 'Agent PM Outreach'], ['t-ae', 'AE Sourcing'], ['t-x', 'Someone Else']]),
    stagesByPlan: new Map([[PLAN, STAGES]]),
    now: NOW, days: 90,
    weekKey: (ms) => weekKey(ms, 'America/New_York'),
  });
}

const entered = (stageId, daysAgo) => ({ stageId, title: stage(stageId).title, enteredStageAt: iso(NOW - daysAgo * D) });
const NY = (ms) => weekKey(ms, 'America/New_York');
const roleRow = (out, name) => out.funnel.roles.find((r) => r.role === name);

test('sender is the enrollment\'s own from address, lowercased; templates carry no person', () => {
  assert.deepEqual(senderOf(enrollment('e', { from: 'Sender-B@Example.test', name: 'Sender B' })), { email: 'sender-b@example.test', name: 'Sender B' });
  assert.equal(senderOf({ stages: [] }).name, 'Unknown sender');
});

test('SOURCING_SEQUENCE_ROLES parses in order; blanks and malformed parts are skipped', () => {
  assert.deepEqual(parseSequenceRoles('Agent PM=t-pm; MTS = t-1 , t-2 ;;junk;Empty='), [
    { role: 'Agent PM', templateIds: ['t-pm'] },
    { role: 'MTS', templateIds: ['t-1', 't-2'] },
  ]);
  assert.deepEqual(parseSequenceRoles(undefined), []);
});

test('the role comes from the sequence, never the application\'s job', () => {
  // Pace: Agent PM enrollees also hold an MTS application. Here an Agent PM
  // sequence's candidate screens on the AE job; it still counts for Agent PM.
  const out = build({
    jobIds: [JOB_PM, JOB_AE],
    apps: [app('a1', { job: JOB_AE, candidate: 'cand-e1', title: 'Enterprise AE' })],
    histories: new Map([['a1', [entered('s-scr', 5)]]]),
    enrollments: [enrollment('e1', { template: 't-pm' })],
  });
  assert.equal(roleRow(out, 'Agent PM').counts.screen, 1);
  assert.equal(roleRow(out, 'Enterprise AE').counts.reached, 0);
});

test('a stage counts on ANY of the candidate\'s applications, after the sequence started', () => {
  const apps = [
    app('a1', { candidate: 'cand-e1' }),
    app('a2', { candidate: 'cand-e1', job: JOB_AE }),
    app('a3', { candidate: 'cand-e2' }),
  ];
  const histories = new Map([
    ['a1', [entered('s-out', 19)]],
    ['a2', [entered('s-scr', 10), entered('s-arc', 5)]], // screened then archived: counts
    ['a3', [entered('s-scr', 40)]], // before this sequence started: not ours
  ]);
  const out = build({ jobIds: [JOB_PM, JOB_AE], apps, histories, enrollments: [enrollment('e1'), enrollment('e2')] });
  assert.deepEqual(roleRow(out, 'Agent PM').counts, { reached: 2, replied: null, screen: 1, offer: 0, hired: 0 });
});

test('stage types, cumulative: a later stage counts every earlier one; Lead and Application Review are not steps', () => {
  const apps = [app('a1', { candidate: 'cand-e1' }), app('a2', { candidate: 'cand-e2' }), app('a3', { candidate: 'cand-e3' })];
  const histories = new Map([
    ['a1', [entered('s-hir', 2)]],
    ['a2', [entered('s-off', 2)]],
    ['a3', [entered('s-rep', 5), entered('s-rev', 4)]],
  ]);
  const out = build({ apps, histories, enrollments: [enrollment('e1'), enrollment('e2'), enrollment('e3')] });
  assert.deepEqual(roleRow(out, 'Agent PM').counts, { reached: 3, replied: null, screen: 2, offer: 2, hired: 1 });
});

test('a history entry from another plan is typed by title; an ambiguous title is left uncounted', () => {
  const other = [{ id: 'x-scr', title: 'Phone Screen', type: 'Active', orderInInterviewPlan: 1 }, { id: 'x-amb', title: 'Intermediate', type: 'PreInterviewScreen', orderInInterviewPlan: 2 }];
  const out = buildFunnel({
    enrollments: [enrollment('e1'), enrollment('e2')], templates: new Map([['t-pm', 'Agent PM Outreach']]), sequenceRoles: ROLES,
    apps: [app('a1', { candidate: 'cand-e1' }), app('a2', { candidate: 'cand-e2' })],
    histories: new Map([
      ['a1', [{ stageId: 'old-id', title: 'Phone Screen', enteredStageAt: iso(NOW - 3 * D) }]],
      ['a2', [{ stageId: 'old-id-2', title: 'Intermediate', enteredStageAt: iso(NOW - 3 * D) }]],
    ]),
    stagesByPlan: new Map([[PLAN, STAGES], ['plan-2', other]]),
    now: NOW, days: 90, weekKey: NY,
  });
  assert.equal(out.roles[0].counts.screen, 1);
});

test('missing history is pending, counted on the sequence and overall', () => {
  const out = build({ apps: [app('a1', { candidate: 'cand-e1' })], enrollments: [enrollment('e1')] });
  assert.equal(out.funnel.historyPending, 1);
  assert.equal(roleRow(out, 'Agent PM').sequences[0].historyPending, 1);
});

test('sequences sit under their role with senders by count; an unmapped template goes under Other sequences', () => {
  const out = build({
    enrollments: [
      enrollment('e1'), enrollment('e2'), enrollment('e3', { from: 'sender-b@example.test', name: 'Sender B' }),
      enrollment('e4', { template: 't-x' }),
      enrollment('old', { daysAgo: 91 }),
    ],
  });
  assert.deepEqual(out.funnel.roles.map((r) => [r.role, r.mapped, r.counts.reached]), [['Agent PM', true, 3], ['Enterprise AE', true, 0], ['Other sequences', false, 1]]);
  const pm = roleRow(out, 'Agent PM').sequences[0];
  assert.equal(pm.title, 'Agent PM Outreach');
  assert.deepEqual(pm.senders.map((s) => [s.name, s.count]), [['Sender A', 2], ['Sender B', 1]]);
  assert.equal(out.funnel.totals.reached, 4);
  assert.equal(out.funnel.firstStartedAt, iso(NOW - 20 * D));
});

test('sequence link only when SOURCING_SEQUENCE_URL is set', () => {
  assert.equal(roleRow(build({ enrollments: [enrollment('e1')] }), 'Agent PM').sequences[0].url, null);
  const out = build({ enrollments: [enrollment('e1')], sequenceUrl: 'https://ashby.example/seq/{id}' });
  assert.equal(roleRow(out, 'Agent PM').sequences[0].url, 'https://ashby.example/seq/t-pm');
});

test('replies: total only until the report is grouped by sequence, never split by us', () => {
  const out = build({ enrollments: [enrollment('e1'), enrollment('e2', { template: 't-ae' })], replies: { replied: 14, total: 251, weeks: [], bySequence: null } });
  assert.equal(out.funnel.repliesBy, 'total');
  assert.equal(roleRow(out, 'Agent PM').counts.replied, null);
  assert.equal(roleRow(out, 'Agent PM').sequences[0].counts.replied, null);
  assert.equal(out.funnel.totals.replied, 14);
});

test('replies: per sequence (matched by title) once grouped; a sequence with no row has none', () => {
  const replies = { replied: 6, total: 251, weeks: [], bySequence: { 'agent pm outreach': { title: 'Agent PM Outreach', replied: 6, total: 82 } } };
  const out = build({ enrollments: [enrollment('e1'), enrollment('e2', { template: 't-ae' })], replies });
  assert.equal(out.funnel.repliesBy, 'sequence');
  assert.equal(roleRow(out, 'Agent PM').counts.replied, 6);
  assert.equal(roleRow(out, 'Enterprise AE').counts.replied, 0);
  assert.equal(out.funnel.totals.replied, 6);
});

test('replies: an unreadable report leaves Replied empty and says why', () => {
  const out = build({ enrollments: [enrollment('e1')], replies: { error: 'nope' } });
  assert.equal(out.funnel.repliesBy, null);
  assert.equal(out.funnel.repliesError, 'nope');
  assert.equal(out.funnel.totals.replied, null);
});

test('pipeline roles: screen is the first Active-type stage; stages drop Archived and Hired', () => {
  const [role] = describeRoles({ jobIds: [JOB_PM], apps: [app('a')], stagesByPlan: new Map([[PLAN, STAGES]]) });
  assert.equal(role.screen.title, 'Intro Screen');
  assert.deepEqual(role.pipelineStages.map((s) => s.title), ['New Lead', 'Reached Out', 'Replied', 'Application Review', 'Intro Screen', 'Intermediate', 'Onsite', 'Offer']);
});

test('pipeline counts Active and Lead applications by current stage, not Archived or Hired', () => {
  const out = build({
    apps: [app('a1', { status: 'Active', at: 's-scr' }), app('a2', { status: 'Active', at: 's-scr' }), app('a3', { status: 'Lead', at: 's-out' }), app('a4', { status: 'Archived', at: 's-arc' }), app('a5', { status: 'Hired', at: 's-hir' })],
  });
  const byStage = Object.fromEntries(out.pipeline.map((g) => [g.stageTitle, g.count]));
  assert.deepEqual(byStage, { 'Intro Screen': 2, 'Reached Out': 1 });
});

test('initial screens: screen-stage schedules this week and last, done vs booked, cancelled left out', () => {
  const apps = [app('a1', { status: 'Active', at: 's-scr' })];
  const sched = (id, startDaysAgo, { stageId = 's-scr', status = 'Scheduled', hours = 1 } = {}) => ({
    id, status, applicationId: 'a1', interviewStageId: stageId,
    interviewEvents: [{ startTime: iso(NOW - startDaysAgo * D), endTime: iso(NOW - startDaysAgo * D + hours * 36e5) }],
  });
  const out = build({
    apps,
    schedules: [
      sched('done-this', 0.4),           // Monday morning, ended
      sched('booked-this', -1),          // Tuesday
      sched('last', 3),                  // previous Friday
      sched('older', 10),
      sched('cancelled', -1, { status: 'Cancelled' }),
      sched('not-screen', -1, { stageId: 's-mid' }),
    ],
  });
  const got = out.screens.map((s) => [s.week, s.done, s.count]).sort();
  assert.deepEqual(got, [['last', true, 1], ['this', false, 1], ['this', true, 1]]);
});

const { summarizeReplyReport } = require('../src/sourcing');

// Shaped like Pace's saved report as read on 30 November 2026.
const REPORT = {
  columnNames: ['Week', "Sequence's Has Received Reply?", 'Count'],
  data: [
    ['Week', "Sequence's Has Received Reply?", 'Count'],
    ['2026-10-26', 'Replied', '0'], ['2026-10-26', 'No Reply', '0'],
    ['2026-11-02', 'Replied', '2'], ['2026-11-02', 'No Reply', '45'],
    ['2026-11-09', 'Replied', '7'], ['2026-11-09', 'No Reply', '71'],
    ['2026-11-16', 'Replied', '5'], ['2026-11-16', 'No Reply', '121'],
  ],
  metadata: { title: 'Sequences Sent, By Reply Received, Last 3 Months', reportGeneratedAt: '2026-12-01T00:43:11Z' },
};

test('reply report: one all-roles total, header row skipped, empty weeks dropped', () => {
  const r = summarizeReplyReport(REPORT);
  assert.equal(r.replied, 14);
  assert.equal(r.total, 251);
  assert.equal(r.title, 'Sequences Sent, By Reply Received, Last 3 Months');
  assert.deepEqual(r.weeks.map((w) => [w.week, w.replied, w.total]), [['2026-11-02', 2, 47], ['2026-11-09', 7, 78], ['2026-11-16', 5, 126]]);
});

test('reply report without reply and count columns is an error, never a zero', () => {
  assert.throws(() => summarizeReplyReport({ columnNames: ['Week', 'Total'], data: [] }), /no reply and count columns/);
});

test('reply report: a sequence column groups replies by title; Pace\'s reply column is not one', () => {
  assert.equal(summarizeReplyReport(REPORT).bySequence, null);
  const grouped = summarizeReplyReport({
    columnNames: ['Sequence Template', "Sequence's Has Received Reply?", 'Count'],
    data: [['Greg MTS ', 'Replied', '3'], ['Greg MTS ', 'No Reply', '46'], ['Agent PM Outreach', 'No Reply', '82']],
  });
  assert.deepEqual(grouped.bySequence, {
    'greg mts': { title: 'Greg MTS', replied: 3, total: 49 },
    'agent pm outreach': { title: 'Agent PM Outreach', replied: 0, total: 82 },
  });
  assert.equal(grouped.replied, 3);
});

// ---- Outreach by week (under the funnel) ----

const at = (isoString, status = 'Completed') => ({ id: isoString, status, createdAt: isoString, stages: [] });
function health({ enrollments = [], replies = null, now = NOW, days = 90 } = {}) {
  return outboundHealth({ enrollments, replies, now, days, weekKey: NY });
}

test('health: running is any status that is not Completed or Cancelled, never a guessed word', () => {
  const h = health({ enrollments: [at('2026-11-20T16:33:58Z'), at('2026-11-19T10:00:00Z', 'Cancelled'), at('2026-11-18T10:00:00Z', 'Active'), at('2026-11-18T11:00:00Z', 'Paused'), at('2026-11-18T12:00:00Z', '')] });
  assert.equal(h.running, 2);
  assert.equal(h.total, 5);
});

test('health: nothing in flight still dates the newest START', () => {
  const h = health({ enrollments: [at('2026-11-04T21:20:08Z'), at('2026-11-20T16:33:58Z'), at('2026-11-10T09:00:00Z', 'Cancelled')] });
  assert.equal(h.running, 0);
  assert.equal(h.lastStartedAt, '2026-11-20T16:33:58.000Z');
  assert.equal(health().lastStartedAt, null);
});

test('health: sent is rolling 7 days against the 7 before, not calendar weeks', () => {
  const h = health({ enrollments: [at(iso(NOW - 1 * D)), at(iso(NOW - 6.9 * D)), at(iso(NOW - 7.1 * D)), at(iso(NOW - 13 * D)), at(iso(NOW - 15 * D))] });
  assert.equal(h.sent7, 2);
  assert.equal(h.sentPrior7, 2);
});

test('health: weeks run from the first send to this week, empty weeks kept, replies matched by Ashby week', () => {
  const enrollments = [
    ...Array.from({ length: 47 }, () => at('2026-11-04T21:20:08Z')),
    ...Array.from({ length: 78 }, () => at('2026-11-10T15:00:00Z')),
    ...Array.from({ length: 126 }, () => at('2026-11-19T15:00:00Z')),
  ];
  const replies = { replied: 14, total: 251, title: 't', weeks: [{ week: '2026-11-02', replied: 2, total: 47 }, { week: '2026-11-09', replied: 7, total: 78 }, { week: '2026-11-16', replied: 5, total: 126 }] };
  const h = health({ enrollments, replies, now: Date.parse('2026-12-01T15:00:00Z') });
  assert.deepEqual(h.weeks.map((w) => [w.week, w.sent, w.replied, w.ashbyTotal]), [
    ['2026-11-02', 47, 2, 47], ['2026-11-09', 78, 7, 78], ['2026-11-16', 126, 5, 126], ['2026-11-23', 0, null, null], ['2026-11-30', 0, null, null],
  ]);
  assert.equal(h.unplacedReplyWeeks, 0);
});

test('health: a Sunday-start Ashby week lands on the Monday week holding six of its days', () => {
  const replies = { replied: 2, total: 3, title: 't', weeks: [{ week: '2026-11-01', replied: 2, total: 3 }] };
  const h = health({ enrollments: [at('2026-11-03T15:00:00Z')], replies });
  assert.equal(h.weeks[0].week, '2026-11-02');
  assert.equal(h.weeks[0].replied, 2);
});

test('health: an unreadable Ashby week label is counted, not guessed onto a week', () => {
  const replies = { replied: 1, total: 1, title: 't', weeks: [{ week: 'Week 45', replied: 1, total: 1 }] };
  const h = health({ enrollments: [at('2026-11-03T15:00:00Z')], replies });
  assert.equal(h.unplacedReplyWeeks, 1);
  assert.equal(h.weeks[0].replied, null);
  // A report Ashby wouldn't return contributes no weeks.
  assert.equal(health({ enrollments: [at('2026-11-03T15:00:00Z')], replies: { error: 'nope' } }).weeks[0].replied, null);
});

test('health: weeks only cover the window', () => {
  const h = health({ enrollments: [at(iso(NOW - 200 * D)), at(iso(NOW - 3 * D))] });
  // 27 Nov's week and this one; nothing from 200 days ago.
  assert.deepEqual(h.weeks.map((w) => [w.week, w.sent]), [['2026-11-23', 1], ['2026-11-30', 0]]);
  assert.equal(h.lastStartedAt, iso(NOW - 3 * D));
});

test('health in buildSourcing: every enrollment, screens per week from the funnel', () => {
  const apps = [app('a1', { candidate: 'cand-e1' }), app('a2', { candidate: 'cand-e2' })];
  const out = build({
    enrollments: [enrollment('e1', { daysAgo: 20 }), enrollment('e2', { daysAgo: 20 }), enrollment('e3', { daysAgo: 5, status: 'Active', template: 't-x' })],
    apps,
    histories: new Map([['a1', [entered('s-scr', 10)]], ['a2', [entered('s-out', 19)]]]),
  });
  assert.equal(out.health.running, 1);
  assert.equal(out.health.sent7, 1);
  assert.equal(out.health.weeks.reduce((n, w) => n + w.screened, 0), 1);
});

test('health weeks: screens count under the week the sequence STARTED, never the week of the screen', () => {
  // Sequenced Mon 9 Nov, screened 25 Nov: counts in 9 Nov's week.
  const now = Date.parse('2026-12-01T15:00:00Z');
  const enr = (id, startIso, candidateId) => ({ ...enrollment(id, { candidateId }), createdAt: startIso });
  const out = buildSourcing({
    jobIds: [JOB_PM],
    enrollments: [enr('e1', '2026-11-09T15:00:00Z', 'c1'), enr('e2', '2026-11-10T15:00:00Z', 'c2'), enr('e3', '2026-11-04T15:00:00Z', 'c3')],
    apps: [app('a1', { candidate: 'c1' }), app('a2', { candidate: 'c2' })],
    histories: new Map([
      ['a1', [{ stageId: 's-scr', title: 'Intro Screen', enteredStageAt: '2026-11-25T15:00:00Z' }]],
      ['a2', [{ stageId: 's-rev', title: 'Application Review', enteredStageAt: '2026-11-12T15:00:00Z' }]],
    ]),
    schedules: [], roleOf, sequenceRoles: ROLES,
    templates: new Map(), stagesByPlan: new Map([[PLAN, STAGES]]),
    now, days: 90, weekKey: NY,
  });
  const w = Object.fromEntries(out.health.weeks.map((x) => [x.week, x]));
  assert.equal(w['2026-11-09'].sent, 2);
  assert.equal(w['2026-11-09'].screened, 1); // Application Review is not a screen
  assert.equal(w['2026-11-23'].screened, 0); // the week the screen happened
  assert.equal(w['2026-11-02'].screened, 0);
  assert.equal(out.health.weeksWithSends, 2);
  assert.equal(out.health.minTrendWeeks, 6);
});

test('health weeks: no cohort map (older caller) means zero screens, not a crash', () => {
  const h = health({ enrollments: [at('2026-11-24T15:00:00Z')] });
  assert.equal(h.weeks[0].screened, 0);
});
