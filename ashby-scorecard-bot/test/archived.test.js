"use strict";
// Agreed 1 December 2026: no reminder ever goes out for an archived
// candidate's application, by either route. Fictional people and ids; no
// Slack or Ashby calls.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

process.env.SLACK_BOT_TOKEN = process.env.SLACK_BOT_TOKEN || "xoxb-fictional";
const { createRemindNow } = require("../src/remind-now");
const { filterAlreadySubmitted } = require("../src/reminders");

const EVENT = "11111111-1111-4111-8111-111111111111";
const APP = "22222222-2222-4222-8222-222222222222";
const ana = { userId: "u-ana", email: "ana@example-client.com", name: "Ana Diaz" };
const ben = { userId: "u-ben", email: "ben@example-client.com", name: "Ben Ito" };
const quiet = { log() {}, warn() {} };

test("shared check: an archived application has no recipients, verified, and says why", async () => {
  const r = await filterAlreadySubmitted(
    { applicationId: APP, interviewEventId: EVENT, interviewers: [ana, ben] },
    { statusOf: async () => "Archived", submittedFor: async () => [] }
  );
  assert.deepEqual(r, { recipients: [], verified: true, archived: true });
});

test("shared check: Active goes on to the submitted filter as before", async () => {
  const r = await filterAlreadySubmitted(
    { applicationId: APP, interviewEventId: EVENT, interviewers: [ana, ben] },
    { statusOf: async () => "Active", submittedFor: async () => [{ submitterUserId: "u-ana", interviewEventId: EVENT }] }
  );
  assert.deepEqual(r.recipients, [ben]);
  assert.equal(r.archived, undefined);
});

test("shared check: a status that can't be read goes ahead (the dashboard checked within 15 minutes)", async () => {
  const r = await filterAlreadySubmitted(
    { applicationId: APP, interviewEventId: EVENT, interviewers: [ana] },
    { statusOf: async () => null, submittedFor: async () => [] }
  );
  assert.deepEqual(r.recipients, [ana]);
});

test("Remind button: archived since the dashboard looked = nobody messaged, each skipped as archived", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "remind-archived-"));
  const sent = [];
  const remindNow = createRemindNow({
    filterAlreadySubmitted: async () => ({ recipients: [], verified: true, archived: true }),
    sendManualReminder: async (i) => { sent.push(i.email); return { sent: true }; },
    interviewLinks: () => ({ scorecardUrl: "https://ashby.example/f" }),
    dataDir: dir, cooldownHours: 4, log: quiet,
  });
  const out = await remindNow.remind({
    interviewEventId: EVENT, applicationId: APP, interviewers: [ana, ben],
    requestedByName: "Kit Quinn", requestedByEmail: "kit@example-client.com",
  });
  assert.deepEqual(sent, []);
  assert.deepEqual(out.skipped.map((s) => s.reason), ["candidate archived", "candidate archived"]);
  assert.equal(fs.existsSync(path.join(dir, "manual-reminders.json")), false, "nothing recorded as sent");
});
