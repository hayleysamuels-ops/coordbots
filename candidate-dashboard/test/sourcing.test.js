'use strict';
// Sourcing tab rules (src/sourcing.js), agreed 30 November 2026: outbound
// (sequence enrollments) and pipeline (applications) are separate
// populations; the sender is the enrollment's own stages[].from; an
// enrollment links to a role by Ashby's applicationId, else by our match on
// candidate; conversion counts stages entered after the enrollment, from
// history, never current status.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { buildSourcing, outboundHealth, linkEnrollments, describeRoles, senderOf } = require('../src/sourcing');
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

function build({ enrollments = [], apps = [], histories = new Map(), schedules = [], defaultSenders = [], jobIds = [JOB_PM] } = {}) {
  return buildSourcing({
    jobIds, enrollments, apps, histories, schedules, roleOf, defaultSenders,
    templates: new Map([['t-pm', 'Agent PM Outreach'], ['t-ae', 'AE Sourcing']]),
    stagesByPlan: new Map([[PLAN, STAGES]]),
    now: NOW, days: 90,
    weekKey: (ms) => weekKey(ms, 'America/New_York'),
  });
}

const entered = (stageId, daysAgo) => ({ stageId, title: stage(stageId).title, enteredStageAt: iso(NOW - daysAgo * D) });

test('sender is the enrollment\'s own from address, lowercased; templates carry no person', () => {
  assert.deepEqual(senderOf(enrollment('e', { from: 'Sender-B@Example.test', name: 'Sender B' })), { email: 'sender-b@example.test', name: 'Sender B' });
  assert.equal(senderOf({ stages: [] }).name, 'Unknown sender');
});

test('links by Ashby applicationId first, then by our match on candidate, nearest creation wins', () => {
  const apps = [
    app('a1'),
    app('a2', { candidate: 'cand-e2', createdDaysAgo: 19 }), // 1 day from the enrollment
    app('a3', { candidate: 'cand-e2', createdDaysAgo: 2 }), // 18 days away
  ];
  const links = linkEnrollments({
    enrollments: [enrollment('e1', { applicationId: 'a1' }), enrollment('e2'), enrollment('e3'), enrollment('e4', { applicationId: 'elsewhere' })],
    apps, now: NOW, days: 90,
  });
  assert.deepEqual(links.map((l) => [l.enrollment.id, l.app && l.app.id, l.linkedBy, l.otherJob]), [
    ['e1', 'a1', 'ashby', false],
    ['e2', 'a2', 'match', false],
    ['e3', null, null, false],
    ['e4', null, null, true],
  ]);
});

test('enrollments started before the window are left out', () => {
  const links = linkEnrollments({ enrollments: [enrollment('old', { daysAgo: 91 }), enrollment('new', { daysAgo: 89 })], apps: [], now: NOW, days: 90 });
  assert.deepEqual(links.map((l) => l.enrollment.id), ['new']);
});

test('screen is the first Active-type stage; later steps skip exits; pipeline stages drop Archived and Hired', () => {
  const [role] = describeRoles({ jobIds: [JOB_PM], apps: [app('a')], stagesByPlan: new Map([[PLAN, STAGES]]) });
  assert.equal(role.screen.title, 'Intro Screen');
  assert.deepEqual(role.later.map((s) => s.title), ['Intermediate', 'Onsite', 'Offer', 'Hired']);
  assert.deepEqual(role.pipelineStages.map((s) => s.title), ['New Lead', 'Reached Out', 'Replied', 'Application Review', 'Intro Screen', 'Intermediate', 'Onsite', 'Offer']);
});

test('conversion uses history after the enrollment, so screened-then-archived still counts', () => {
  const apps = [app('a1', { status: 'Archived', at: 's-arc' }), app('a2'), app('a3')];
  const histories = new Map([
    ['a1', [entered('s-out', 20), entered('s-scr', 10), entered('s-mid', 8), entered('s-arc', 5)]],
    ['a2', [entered('s-out', 20), entered('s-rep', 15)]], // replied, never screened
    ['a3', [entered('s-scr', 40)]], // screened before this enrollment: not ours
  ]);
  const out = build({
    apps, histories,
    enrollments: [enrollment('e1', { applicationId: 'a1' }), enrollment('e2', { applicationId: 'a2' }), enrollment('e3', { applicationId: 'a3' })],
  });
  const furthest = Object.fromEntries(out.enrollments.map((e, i) => [`e${i + 1}`, e.furthestOrder]));
  assert.deepEqual(furthest, { e1: 5, e2: -1, e3: -1 });
});

test('skipping the screen to a later stage still counts as reaching the screen (furthest order)', () => {
  const out = build({
    apps: [app('a1')],
    histories: new Map([['a1', [entered('s-on', 3)]]]),
    enrollments: [enrollment('e1', { applicationId: 'a1' })],
  });
  assert.equal(out.enrollments[0].furthestOrder, 6);
});

test('an application with no history read yet is pending, not zero', () => {
  const out = build({ apps: [app('a1')], enrollments: [enrollment('e1', { applicationId: 'a1' })] });
  assert.equal(out.enrollments[0].furthestOrder, null);
  assert.equal(out.historyPending, 1);
});

test('unlinked enrollments are kept, grouped by sender and template, never dropped', () => {
  const out = build({
    enrollments: [
      enrollment('e1', { from: 'sender-c@example.test', name: 'Sender C', template: 't-pm' }),
      enrollment('e2', { from: 'sender-c@example.test', name: 'Sender C', template: 't-pm' }),
      enrollment('e3', { applicationId: 'other-job-app' }),
    ],
  });
  assert.equal(out.enrollments.length, 0);
  assert.deepEqual(out.unlinked.map((u) => [u.senderEmail, u.template, u.count, u.otherJob]), [
    ['sender-c@example.test', 'Agent PM Outreach', 2, false],
    ['sender-a@example.test', 'Agent PM Outreach', 1, true],
  ]);
});

test('default senders are listed first, even at zero; everyone who sent is listed', () => {
  const out = build({
    apps: [app('a1')],
    enrollments: [enrollment('e1', { applicationId: 'a1' }), enrollment('e2', { from: 'sender-d@example.test', name: 'Sender D' }), enrollment('e3', { from: 'sender-d@example.test', name: 'Sender D' })],
    defaultSenders: [{ email: 'sender-a@example.test', name: 'Sender A' }, { email: 'sender-e@example.test', name: 'Sender E' }],
  });
  assert.deepEqual(out.senders.map((s) => [s.name, s.count, s.isDefault]), [
    ['Sender A', 1, true],
    ['Sender E', 0, true],
    ['Sender D', 2, false],
  ]);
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

test('reply figure passes through buildSourcing untouched', () => {
  const replies = { replied: 14, total: 251, weeks: [], title: 't' };
  assert.equal(build({}).replies, null);
  assert.deepEqual(buildSourcing({
    jobIds: [], enrollments: [], apps: [], histories: new Map(), schedules: [], roleOf, defaultSenders: [],
    templates: new Map(), stagesByPlan: new Map(), now: NOW, days: 90, weekKey: (ms) => weekKey(ms, 'UTC'), replies,
  }).replies, replies);
});

// ---- Outbound health strip (agreed 1 December 2026) ----

const NY = (ms) => weekKey(ms, 'America/New_York');
const at = (isoString, status = 'Completed') => ({ id: isoString, status, createdAt: isoString, stages: [] });
function health({ enrollments = [], replies = null, now = NOW, days = 90, windowTotal = enrollments.length, reachedScreen = 0, historyPending = 0 } = {}) {
  return outboundHealth({ enrollments, replies, now, days, weekKey: NY, windowTotal, reachedScreen, historyPending });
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
  // A week settles 14 days after it ends: 9 Nov ended 16 Nov, 15 days ago.
  assert.deepEqual(h.weeks.map((w) => w.settling), [false, false, true, true, true]);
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

test('health in buildSourcing: every enrollment in the window, screens from history, filter-free', () => {
  const apps = [app('a1', { status: 'Active', at: 's-mid' }), app('a2')];
  const out = build({
    enrollments: [enrollment('e1', { applicationId: 'a1', daysAgo: 20 }), enrollment('e2', { applicationId: 'a2', daysAgo: 20 }), enrollment('e3', { daysAgo: 5, status: 'Active' })],
    apps,
    histories: new Map([['a1', [entered('s-scr', 10)]], ['a2', [entered('s-out', 19)]]]),
  });
  assert.equal(out.health.windowTotal, 3);
  assert.equal(out.health.reachedScreen, 1);
  assert.equal(out.health.running, 1);
  assert.equal(out.health.sent7, 1);
});

// ---- Reached a screen per week, by cohort (agreed 1 December 2026) ----

test('health weeks: screens count under the week the sequence STARTED, never the week of the screen', () => {
  // Sequenced Mon 9 Nov, screened 25 Nov: counts in 9 Nov's week.
  const now = Date.parse('2026-12-01T15:00:00Z');
  const enr = (id, startIso, applicationId) => ({ ...enrollment(id, { applicationId }), createdAt: startIso });
  const out = buildSourcing({
    jobIds: [JOB_PM],
    enrollments: [enr('e1', '2026-11-09T15:00:00Z', 'a1'), enr('e2', '2026-11-10T15:00:00Z', 'a2'), enr('e3', '2026-11-04T15:00:00Z', 'a3'), enr('e4', '2026-11-19T15:00:00Z', null)],
    apps: [app('a1', { status: 'Active', at: 's-scr' }), app('a2'), app('a3', { status: 'Active', at: 's-scr' })],
    histories: new Map([
      ['a1', [{ stageId: 's-scr', title: 'Intro Screen', enteredStageAt: '2026-11-25T15:00:00Z' }]],
      ['a2', [{ stageId: 's-rev', title: 'Application Review', enteredStageAt: '2026-11-12T15:00:00Z' }]],
      // a3: no history read yet.
    ]),
    schedules: [], roleOf, defaultSenders: [],
    templates: new Map(), stagesByPlan: new Map([[PLAN, STAGES]]),
    now, days: 90, weekKey: NY,
  });
  const w = Object.fromEntries(out.health.weeks.map((x) => [x.week, x]));
  assert.equal(w['2026-11-09'].sent, 2);
  assert.equal(w['2026-11-09'].screened, 1); // Application Review is not a screen
  assert.equal(w['2026-11-23'].screened, 0); // the week the screen happened
  assert.equal(w['2026-11-02'].screened, 0);
  assert.equal(w['2026-11-02'].historyPending, 1);
  assert.equal(w['2026-11-16'].screened, 0); // unlinked: sent, can't screen
  assert.equal(out.health.reachedScreen, 1);
});

test('health weeks: screens settle 21 days after the week ends, replies 14', () => {
  const enrollments = ['2026-11-04T15:00:00Z', '2026-11-10T15:00:00Z', '2026-11-19T15:00:00Z'].map((t) => at(t));
  const h = health({ enrollments, now: Date.parse('2026-12-01T15:00:00Z') });
  // Weeks end 9, 16, 23 Nov: 22, 15 and 8 days ago.
  assert.deepEqual(h.weeks.map((w) => [w.week, w.settling, w.screenSettling]), [
    ['2026-11-02', false, false], ['2026-11-09', false, true], ['2026-11-16', true, true], ['2026-11-23', true, true], ['2026-11-30', true, true],
  ]);
  assert.equal(h.weeksWithSends, 3);
  assert.equal(h.settledWeeks, 1);
  assert.equal(h.minTrendWeeks, 6);
});

test('health weeks: no cohort maps (older caller) means zero screens, not a crash', () => {
  const h = health({ enrollments: [at('2026-11-24T15:00:00Z')] });
  assert.equal(h.weeks[0].screened, 0);
  assert.equal(h.weeks[0].historyPending, 0);
});
