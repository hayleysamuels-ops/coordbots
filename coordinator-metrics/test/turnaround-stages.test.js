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

const grouped = (group, groupOrder, stage, values) =>
  values.map((value) => ({ stage, group, groupOrder, value, at: "2026-11-02T15:00:00.000Z" }));

test("stages in the same Ashby stage group count together, in pipeline order", () => {
  const rows = turnaroundByStage([
    // Two plans name the onsite differently; neither has 5 on its own.
    ...grouped("Onsite", 5, "Onsite Interview", [20, 25, 30]),
    ...grouped("Onsite", 5, "Final Round", [22, 28]),
    ...grouped("Initial Screen", 2, "Initial Screen", [1, 2, 2, 3, 3, 1]),
    // No group in Ashby: keeps its own title.
    ...samples("Work Trial", [40, 45, 50, 55, 60]),
  ]);

  assert.deepStrictEqual(rows.map((r) => r.stage), ["Initial Screen", "Onsite", "Work Trial"]);

  const onsite = rows[1];
  assert.ok(onsite.grouped);
  assert.strictEqual(onsite.sample, 5, "3 + 2 across two stage names");
  assert.deepStrictEqual(onsite.stages, [
    { title: "Onsite Interview", count: 3 },
    { title: "Final Round", count: 2 },
  ]);
  assert.strictEqual(onsite.medianHours, 25);

  assert.ok(!rows[2].grouped, "an ungrouped stage keeps its title and comes after the groups");
});
