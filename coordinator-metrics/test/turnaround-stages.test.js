"use strict";

const test = require("node:test");
const assert = require("node:assert");
const os = require("node:os");
const path = require("node:path");
const fs = require("node:fs");

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "coordmetrics-stages-"));
process.env.CLIENTS = "";

const { turnaroundByStage } = require("../src/metrics");

const samples = (stage, values) => values.map((value) => ({ stage, value, at: "2026-11-02T15:00:00.000Z" }));

test("splits turnaround by stage and says what the median would be without each", () => {
  const rows = turnaroundByStage([
    ...samples("Recruiter Screen", [1, 1, 2, 2, 2, 3, 3, 3]),
    ...samples("Onsite", [20, 22, 25, 30, 40]),
    ...samples("Reference Check", [5, 6]),
  ]);

  // Ordered by bookings, never by speed.
  assert.deepStrictEqual(rows.map((r) => r.stage), [
    "Recruiter Screen",
    "Onsite",
    "Other stages (1, under 5 bookings each)",
  ]);

  const screen = rows[0];
  assert.strictEqual(screen.sample, 8);
  assert.strictEqual(screen.medianHours, 2);
  assert.strictEqual(screen.share, 53.3);

  const onsite = rows[1];
  assert.strictEqual(onsite.medianHours, 25);
  // Without the onsite, the median falls to that of the other 10 bookings.
  assert.strictEqual(onsite.medianWithoutHours, 2.5);

  // A stage under 5 bookings never gets its own row.
  assert.ok(rows[2].other);
  assert.strictEqual(rows[2].sample, 2);
});

test("an empty window has no rows", () => {
  assert.deepStrictEqual(turnaroundByStage([]), []);
});
