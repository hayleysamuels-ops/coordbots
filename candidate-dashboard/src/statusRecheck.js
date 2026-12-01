"use strict";

// Re-checks the CURRENT status of applications about to be shown as
// something to chase (Feedback Overdue, Needs Scheduling, Availability
// Submitted, Rescheduled Interviews, Ready to schedule; stale rows are in the
// first two), so an archived candidate drops off within 15 minutes.
//
// Why: application status otherwise comes from applicationInfoCache, keyed on
// the schedule's updatedAt with a 24h ceiling. Archiving an application
// doesn't touch its schedules, so an archived candidate could stay on the
// Action queue for up to a day (1 December 2026: 4 of Pace's 17 overdue rows
// and 1 of Forus's 25, all archived within that day). The queue is for things
// someone can act on, and the Remind button DMs interviewers from it.
//
// Agreed 1 December 2026: only these rows, and each at most every `maxAgeMs`
// (15 minutes), not every application on every refresh: about 75 calls per
// refresh across the seven clients instead of about 225. A check that fails
// leaves the row showing with its cached status; never drop a row on a guess.
// Interviews Today deliberately isn't re-checked: it's a record of what
// happened, not something anyone chases.
//
// In memory only: after a restart the first refresh checks every row once.

function createStatusRecheck({ fetchApplication, now = () => Date.now(), maxAgeMs = 15 * 60 * 1000, concurrency = 4, mapWithConcurrency, log = console }) {
  const checked = new Map(); // applicationId -> { status, at }

  // applicationId -> current status, for those we know (fresh or checked
  // within maxAgeMs). Ids missing from the result couldn't be checked.
  // `onFetched(id, app)` lets the caller refresh its own cache with the
  // full record it just paid for.
  async function statuses(applicationIds, { onFetched = () => {} } = {}) {
    const ids = [...new Set(applicationIds.filter(Boolean))];
    const t = now();
    const due = ids.filter((id) => {
      const c = checked.get(id);
      return !c || !(t - c.at < maxAgeMs);
    });
    let failed = 0;
    await mapWithConcurrency(due, concurrency, async (id) => {
      try {
        const app = await fetchApplication(id);
        if (!app || !app.status) throw new Error("no status in the response");
        checked.set(id, { status: app.status, at: now() });
        onFetched(id, app);
      } catch (err) {
        failed += 1;
        log.warn(`[status-recheck] couldn't re-check ${id}, showing it with its cached status: ${err.message}`);
      }
    });
    // Forget applications that are no longer on any chase list.
    const keep = new Set(ids);
    for (const id of checked.keys()) if (!keep.has(id)) checked.delete(id);
    const out = new Map();
    for (const id of ids) if (checked.has(id)) out.set(id, checked.get(id).status);
    return { statuses: out, checkedNow: due.length - failed, failed };
  }

  return { statuses };
}

// Drops rows whose application is now known not to be Active. Unknown status
// (the check failed) keeps the row.
function keepActive(rows, statuses) {
  return rows.filter((r) => {
    const s = statuses.get(r.applicationId);
    return s === undefined || s === "Active";
  });
}

module.exports = { createStatusRecheck, keepActive };
