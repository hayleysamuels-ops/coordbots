"use strict";

const { parseSequenceRoles } = require("./sourcing");
const path = require("path");

require("dotenv").config();

function required(name) {
  const value = process.env[name];
  if (!value || value.trim() === "") {
    console.warn(`[config] Warning: ${name} is not set. See .env.example.`);
  }
  return value || "";
}

function hours(name, fallback) {
  const parsed = parseFloat(process.env[name]);
  return !Number.isNaN(parsed) && parsed >= 0 ? parsed : fallback;
}
// Same generic parser as `hours`, aliased for non-hour numeric settings.
const number = hours;

// Comma-separated substrings, lowercased/trimmed — used for keyword-matching
// against free-text Ashby fields (source type titles, interview stage
// titles) that vary by org and aren't a fixed enum. `fallback` is an array
// of already-lowercase keywords. Pass an explicitly empty env var
// (`FOO=`) to disable a keyword-matched feature entirely, rather than
// falling back to the default.
function list(name, fallback) {
  const raw = process.env[name];
  if (raw == null) return fallback;
  return raw
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

// Same shape as `list` above, but case-preserving — for comma-separated
// values that are matched exactly (e.g. section keys, which are camelCase
// JS property names) rather than lowercased free-text keyword matching.
function exactList(name, fallback) {
  const raw = process.env[name];
  if (raw == null) return fallback;
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

// Validates DISPLAY_TIMEZONE is a real IANA name, warning (not throwing) and
// falling back otherwise — same "loud warning, not silent no-op" philosophy
// as the DISABLED_SECTIONS check below. Two distinct failure modes:
// 1. Genuinely invalid (e.g. "Not/AZone") — Intl.DateTimeFormat throws a
//    RangeError constructing it, caught here.
// 2. A fixed abbreviation like "EST"/"PST"/"CST" instead of an IANA name —
//    Intl does NOT throw for these; it silently resolves "EST" to
//    "America/Panama" (a fixed UTC-5 zone that never observes daylight
//    saving), which reads correctly in winter but is wrong by an hour
//    against real US Eastern time for roughly eight months of the year
//    (confirmed live: EST shows "7:00 AM EST" in both January AND July,
//    while America/New_York correctly shows "8:00 AM EDT" in July). Real
//    IANA names always contain a "/" (the one bare exception is "UTC"
//    itself), so that's the heuristic used to catch this specific mistake.
function validateTimeZone(value, fallback) {
  const tz = value || fallback;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
  } catch (err) {
    console.warn(`[config] Warning: DISPLAY_TIMEZONE "${tz}" is not a valid IANA time zone name (${err.message}). Falling back to "${fallback}".`);
    return fallback;
  }
  if (tz !== "UTC" && !tz.includes("/")) {
    console.warn(
      `[config] Warning: DISPLAY_TIMEZONE "${tz}" looks like a fixed abbreviation (e.g. EST/PST/CST), not an IANA time ` +
        `zone name — these silently ignore daylight saving (Node resolves "EST" to the fixed America/Panama, not real ` +
        `US Eastern time) and will be off by an hour for roughly half the year. Use an IANA name instead, e.g. ` +
        `"America/New_York".`
    );
  }
  return tz;
}

// Single source of truth for valid DISABLED_SECTIONS entries — the same
// keys each section's `data-key` attribute (index.html) and snapshot field
// (issues.js/app.js) use. Keep in sync with both when a section is added,
// renamed, or removed.
const SECTION_KEYS = [
  "feedbackOverdue",
  "needsScheduling",
  "availabilitySubmitted",
  "interviewerLimits",
  "interviewerLoad",
  "recentSourced",
  "onsiteToday",
  "interviewsToday",
  "rescheduledInterviews",
  "interviewerTraining",
  "feedbackLeaderboard",
  "sourcingOutbound",
  "sourcingPipeline",
  "offersNotYetSent",
  "offersAwaitingAcceptance",
  "offersSigned",
];

// Keys that used to be sections. Still accepted in DISABLED_SECTIONS (a
// leftover entry does nothing) but warned about by name, so a deploy log
// says why the toggle stopped mattering instead of calling it a typo.
const RETIRED_SECTION_KEYS = {
  staleCandidates:
    "Stale Candidates is no longer its own section (2026-11-17): stale rows sit in the Action queue, marked \"stale\", with a Stale chip to show or hide them",
  sourcingConversion:
    "The Sourcing tab's conversion line is part of its funnel table since 2026-12-01; disable sourcingOutbound to hide the funnel",
};

// An interview name as matched by NO_FEEDBACK_INTERVIEWS: trimmed, lowercased,
// inner whitespace collapsed. Ashby titles carry stray trailing spaces
// ("[Forus] Project Orientation "), so an exact raw match would miss them.
function normalizeInterviewName(name) {
  return String(name || "").trim().toLowerCase().replace(/\s+/g, " ");
}

function schedulingJson(name, fallback) {
  try { return process.env[name] ? JSON.parse(process.env[name]) : fallback; }
  catch (_) { throw new Error(name + " must contain valid JSON"); }
}
const schedulingApprovers = schedulingJson("SCHEDULING_APPROVERS_JSON", []);
if (!Array.isArray(schedulingApprovers) || schedulingApprovers.some(a => !a || typeof a.username !== "string" || !a.username || typeof a.password !== "string" || a.password.length < 16)) throw new Error("Scheduling approvers need a username and password of at least 16 characters");
const schedulingCandidateChannels = schedulingJson("SCHEDULING_CANDIDATE_CHANNELS_JSON", {});
if (!schedulingCandidateChannels || Array.isArray(schedulingCandidateChannels) || typeof schedulingCandidateChannels !== "object") throw new Error("Candidate channel routing must be a JSON object");
if (process.env.SCHEDULING_SLACK_ROUTING && !["candidate", "client"].includes(process.env.SCHEDULING_SLACK_ROUTING)) throw new Error("Scheduling Slack routing must be candidate or client");
// Slack interactivity (the "Schedule" button). Approvers are identified by the
// email Slack reports for the clicking user, so this is a list of emails. The
// dashboard approver logins are shared username/password entries with no email.
const slackApprovers = schedulingJson("SCHEDULING_SLACK_APPROVERS", []);
if (!Array.isArray(slackApprovers) || slackApprovers.some(e => typeof e !== "string" || !/^[^@\sA-Z]+@[^@\sA-Z]+\.[^@\sA-Z]+$/.test(e))) throw new Error("SCHEDULING_SLACK_APPROVERS must be a JSON list of lowercase emails");
const config = {
  schedulingApprovers,
  schedulingSlackSigningSecret: process.env.SCHEDULING_SLACK_SIGNING_SECRET || "",
  schedulingSlackTeamId: process.env.SCHEDULING_SLACK_TEAM_ID || "",
  schedulingSlackAppId: process.env.SCHEDULING_SLACK_APP_ID || "",
  schedulingSlackApprovers: slackApprovers,
  // Auto-post (scheduling/auto-post.js): exactly "on" to post the best
  // calendar-checked option when a candidate submits availability; only for
  // the applications listed in auto-post.js (TEST so far).
  schedulingAutoPost: process.env.SCHEDULING_AUTO_POST === "on",
  // Amending a proposal by @mentioning the bot in its thread (slack-events.js,
  // amend.js): exactly "on". Off, mentions are ignored and logged.
  // Auto-post beyond TEST: every job and stage on the worker's
  // BOOKING_COMPOSE_JOBS. Off unless exactly "on" (auto-post.js).
  schedulingAutoPostComposeJobs: process.env.SCHEDULING_AUTO_POST_COMPOSE_JOBS === "on",
  // The weekday 8am digest in the scheduling channel (scheduling/digest.js):
  // "on" posts it, "log" writes it to the log only; anything else is off.
  // Closing open Slack posts whose first session has passed (scheduling/post-expiry.js): exactly "on".
  schedulingPostExpiry: process.env.SCHEDULING_POST_EXPIRY === "on",
  // Closing open Slack posts whose interview request Ashby shows booked,
  // cancelled or left behind (scheduling/post-watch.js): exactly "on".
  schedulingPostWatch: process.env.SCHEDULING_POST_WATCH === "on",
  // Two-person panels (scheduling/panel.js): "on" proposes them for every
  // job, "test" for TEST's application only; anything else refuses them as
  // needing a person, as before they were built.
  schedulingPanels: ["on", "test"].includes(process.env.SCHEDULING_PANELS) ? process.env.SCHEDULING_PANELS : "off",
  schedulingDigest: ["on", "log"].includes(process.env.SCHEDULING_DIGEST) ? process.env.SCHEDULING_DIGEST : "off",
  schedulingAmend: process.env.SCHEDULING_AMEND === "on",
  // The model that reads those requests (amend-interpret.js), through
  // Anthropic's API. Only needed with SCHEDULING_AMEND on.
  anthropicApiKey: process.env.ANTHROPIC_API_KEY || "",
  schedulingAmendModel: process.env.SCHEDULING_AMEND_MODEL || "claude-sonnet-5-5",
  googleCalendarClientId: process.env.GOOGLE_CALENDAR_CLIENT_ID || "",
  googleCalendarClientSecret: process.env.GOOGLE_CALENDAR_CLIENT_SECRET || "",
  googleCalendarRedirectUri: process.env.GOOGLE_CALENDAR_REDIRECT_URI || "",
  googleCalendarExpectedEmail: process.env.GOOGLE_CALENDAR_EXPECTED_EMAIL || "",
  googleCalendarEncryptionKey: process.env.GOOGLE_CALENDAR_ENCRYPTION_KEY || "",
  ashbyWorkerUrl: process.env.ASHBY_WORKER_URL || "",
  ashbyWorkerSecret: process.env.ASHBY_WORKER_SECRET || "",
  ashbyExpectedIdentity: process.env.ASHBY_EXPECTED_IDENTITY || "",
  schedulingClientId: process.env.SCHEDULING_CLIENT_ID || "",
  // The scheduling pilot (booking review, Ashby and Google connections, the
  // ready-to-schedule section) is on only for dashboards with a scheduling
  // client ID. Everywhere else its routes and pages return 404 — see
  // scheduling/page-gate.js.
  schedulingEnabled: Boolean(process.env.SCHEDULING_CLIENT_ID),
  schedulingRouting: process.env.SCHEDULING_SLACK_ROUTING || "candidate",
  schedulingChannelId: process.env.SCHEDULING_SLACK_CHANNEL_ID || "",
  schedulingChannelName: process.env.SCHEDULING_SLACK_CHANNEL_NAME || "",
  schedulingCandidateChannels,
  schedulingSlackToken: process.env.SCHEDULING_SLACK_BOT_TOKEN || "",

  port: parseInt(process.env.PORT || "3000", 10),

  // Every persisted file lives under here. Resolution order:
  // RAILWAY_VOLUME_MOUNT_PATH (set automatically by Railway when a volume is
  // attached — no manual config needed on that platform) -> DATA_DIR (for
  // any other host with its own mounted-volume path) -> ./data (local dev).
  // Point this at a mounted volume on any cloud host so dismissals and the
  // self-tracked history files survive redeploys.
  dataDir: process.env.RAILWAY_VOLUME_MOUNT_PATH || process.env.DATA_DIR || path.join(__dirname, "..", "data"),

  // HTTP Basic Auth, checked in front of every route (see src/auth.js).
  dashboardUser: required("DASHBOARD_USER"),
  dashboardPassword: required("DASHBOARD_PASSWORD"),

  // Google sign-in (signin.js): on only where ALLOWED_EMAIL_DOMAINS is set
  // (Pace: withpace.com,carrara.is). Everywhere else the dashboard keeps the
  // Basic Auth password above and none of these are read. signin.js checks
  // that the rest are set and sane, and leaves sign-in off, with a warning,
  // if they aren't.
  allowedEmailDomains: list("ALLOWED_EMAIL_DOMAINS", []),
  googleSignInClientId: (process.env.GOOGLE_SIGNIN_CLIENT_ID || "").trim(),
  googleSignInClientSecret: (process.env.GOOGLE_SIGNIN_CLIENT_SECRET || "").trim(),
  googleSignInRedirectUri: (process.env.GOOGLE_SIGNIN_REDIRECT_URI || "").trim(),
  // Signs the session cookie. Changing it signs everyone out.
  sessionSecret: process.env.SESSION_SECRET || "",
  // How long a sign-in lasts. There is no users table, so this is how long
  // someone who has left the company keeps access after their Google
  // account is suspended.
  sessionHours: hours("SESSION_HOURS", 24),
  // "off" removes the password from the sign-in page and ends every password
  // session. Anything else keeps it, each use logged.
  passwordSignIn: (process.env.PASSWORD_SIGNIN || "on").trim().toLowerCase() !== "off",
  passwordSignInRaw: (process.env.PASSWORD_SIGNIN || "").trim(),
  // Who can read the usage log at /usage (usage-log.js): exact emails,
  // signed in with Google. Unset, nothing is recorded and /usage doesn't
  // exist; with Google sign-in off, the same.
  adminEmails: list("ADMIN_EMAILS", []),

  ashbyApiKey: required("ASHBY_API_KEY"),
  ashbyAppBaseUrl: (process.env.ASHBY_APP_BASE_URL || "https://app.ashbyhq.com").replace(/\/+$/, ""),

  feedbackOverdueHours: hours("FEEDBACK_OVERDUE_HOURS", 24),
  needsSchedulingAlertHours: hours("NEEDS_SCHEDULING_ALERT_HOURS", 48),
  refreshIntervalMinutes: hours("REFRESH_INTERVAL_MINUTES", 5),

  // Rows this far past the normal thresholds are marked "stale" in the
  // Action queue (they're still in it; the Stale chip shows or hides them).
  staleFeedbackHours: hours("STALE_FEEDBACK_HOURS", 350),
  staleSchedulingHours: hours("STALE_SCHEDULING_HOURS", 7 * 24),

  // An interviewer is flagged once their remaining weekly capacity
  // (their Ashby-configured weeklyLimit minus interviews already on their
  // calendar this week) drops to this many slots or fewer. Only interviewers
  // with a weeklyLimit set in Ashby are considered at all.
  interviewerLimitBuffer: number("INTERVIEWER_LIMIT_BUFFER", 1),

  // "Recently Sourced" section: applications created within this many days
  // whose source is a referral or an agency.
  sourcedLookbackDays: number("SOURCED_LOOKBACK_DAYS", 3),

  // "Availability Submitted" section: severity threshold (for color-coding
  // only, not filtering — every currently-submitted candidate is shown) for
  // how long a candidate's submitted availability has sat unbooked.
  availabilitySubmittedAlertHours: hours("AVAILABILITY_SUBMITTED_ALERT_HOURS", 24),

  // How far back to pull interviewSchedule.list for the schedule-driven
  // sections (Feedback Overdue, Needs Scheduling, Availability Submitted,
  // Interviewer Weekly Limits, Onsite Interviews Today). Org-specific
  // interview volume/velocity determines the right tradeoff between
  // catching old stragglers and refresh-cycle speed — see README § Scope.
  scheduleLookbackDays: number("SCHEDULE_LOOKBACK_DAYS", 30),

  // "Rescheduled Interviews" section: flag once an interview event's
  // tracked reschedule count exceeds this many (default 2, i.e. "more than
  // 2 times" = 3rd reschedule onward). Ashby has no reschedule history of
  // its own — see src/rescheduleTracking.js — so this only counts
  // reschedules that happen from whenever this app first started tracking
  // a given event onward, not any that happened before.
  rescheduleCountThreshold: number("RESCHEDULE_COUNT_THRESHOLD", 2),

  // "Recently Sourced" / source classification: which `source.sourceType.title`
  // substrings count as a referral or an agency. Every Ashby org names these
  // differently — verify against this client's actual source.list before
  // relying on the defaults (see scripts/check-ashby-compatibility.js).
  sourceReferralKeywords: list("SOURCE_REFERRAL_KEYWORDS", ["referr"]),
  sourceAgencyKeywords: list("SOURCE_AGENCY_KEYWORDS", ["agenc"]),

  // "Onsite Interviews Today": Ashby has no structured onsite/location field
  // anywhere, so this matches on interview STAGE title substrings instead —
  // entirely dependent on this client's own stage-naming convention. Empty
  // list (`ONSITE_STAGE_KEYWORDS=`) disables the section rather than
  // matching nothing silently. Verify against this client's real stage
  // titles first (see scripts/check-ashby-compatibility.js) — "final"/
  // "exec" (matching this org's real "Final Round"/"Final Round (series)"
  // and "Executive Interview" stage titles) was January's convention, not
  // a real Ashby default. Previously also matched "panel" ("Panel Round");
  // narrowed per product decision to final-round and executive interviews
  // only.
  onsiteStageKeywords: list("ONSITE_STAGE_KEYWORDS", ["final", "exec"]),

  // Interviews nobody owes feedback on, by Ashby interview NAME (never by
  // person): comma-separated, matched whole after trimming, lowercasing and
  // collapsing spaces. Anyone on such an event is a host — never counted as
  // missing in Feedback Overdue or Interviews today, even when Ashby marks
  // them feedback-required (Luminai's Welcome hosts are). Org-configured
  // naming, so set per client and only for clear cases: excluding a real
  // interview hides its missing feedback for good, while including an exempt
  // one only shows a row someone can dismiss. Names can't contain commas.
  noFeedbackInterviews: exactList("NO_FEEDBACK_INTERVIEWS", []).map(normalizeInterviewName),
  // Shared calendar accounts left out of Interviewer Load entirely (counts and
  // hours): an address on interviews that isn't a person. Named, never a
  // pattern match, so a real person can't be hidden by a lookalike address.
  // Forus: recruiting@forus.com, which holds every candidate's whole onsite
  // day as one 4-9.5h block, several at once. Emails, case-insensitive.
  interviewerLoadExclude: list("INTERVIEWER_LOAD_EXCLUDE", []),
  // Interview names (matched whole, like NO_FEEDBACK_INTERVIEWS) that count
  // toward Interviewer Load's interview number but not its hours: a long
  // block a real person is on but isn't with the candidate for. Poetic:
  // "Build Time" (work-trial build blocks, 3.3-5h; checked with Poetic).
  interviewerLoadUntimed: exactList("INTERVIEWER_LOAD_UNTIMED_INTERVIEWS", []).map(normalizeInterviewName),
  // The same names as written, for the page ("+ 2 Build Time").
  interviewerLoadUntimedNames: exactList("INTERVIEWER_LOAD_UNTIMED_INTERVIEWS", []),
  // Ashby stage groups (titles, case-insensitive) that get their own segment
  // of Interviewer Load's bar, in the order to draw them, at most five;
  // every other stage counts as Other. Unset: the five interview groups with
  // the most hours in 90 days, in plan order (chooseStageSegments). Set where
  // a client has more than five, so the choice is deliberate and stable:
  // January, Poetic. A client with no interview stage groups (Runlayer,
  // LiteLLM) gets no split either way.
  interviewerLoadStageGroups: exactList("INTERVIEWER_LOAD_STAGE_GROUPS", []),

  // Feedback leaderboard (Feedback Leaderboard tab): the top 10 interviewers by the share
  // of their completed interviews with their scorecard in, over this many
  // days, among people with at least FEEDBACK_LEADERBOARD_MIN_INTERVIEWS
  // completed. "Completed" = ended at least FEEDBACK_OVERDUE_HOURS ago, so a
  // scorecard isn't counted missing before it's due. Agreed 2026-11-17: 90
  // days, minimum 8. Only the top 10 are ever shown, by design.
  feedbackLeaderboardDays: number("FEEDBACK_LEADERBOARD_DAYS", 90),
  feedbackLeaderboardMinInterviews: number("FEEDBACK_LEADERBOARD_MIN_INTERVIEWS", 8),

  // Sourcing tab (src/sourcing.js): on only where SOURCING_JOBS lists Ashby
  // job ids (Pace: Agent PM NY, Enterprise AE NY, Member of Technical Staff
  // NY). Stage history is read from applications on those jobs.
  // SOURCING_DAYS: how far back an enrollment's start counts.
  sourcingJobIds: exactList("SOURCING_JOBS", []),
  sourcingDays: number("SOURCING_DAYS", 90),
  // Which role each sequence template belongs to, in the table's order:
  // "Agent PM=<templateId>;MTS=<id>,<id>". The role comes from the sequence,
  // never the candidate's application. A template with enrollments that
  // isn't listed shows under "Other sequences".
  sourcingSequenceRoles: parseSequenceRoles(process.env.SOURCING_SEQUENCE_ROLES),
  // Link to one sequence in Ashby, with {id} for the template id. Unset: no
  // links (the format hasn't been confirmed from a real link).
  sourcingSequenceUrl: (process.env.SOURCING_SEQUENCE_URL || "").trim(),
  // A saved Ashby report giving sequences sent by reply received (Ashby has
  // no reply field on a sequence). Its id, from the report's URL; set in
  // Railway only. Unset: no reply line.
  sourcingReplyReportId: (process.env.SOURCING_REPLY_REPORT_ID || "").trim(),

  // "Offers Signed" section: an offer counts as "signed" once its
  // offerStatus is Ashby's real "CandidateAccepted" value (there's no
  // separate e-signature timestamp exposed), shown if its decidedAt (when
  // that acceptance decision landed) falls within this many days.
  offersSignedLookbackDays: number("OFFERS_SIGNED_LOOKBACK_DAYS", 7),

  // Real IANA time zone name (e.g. "America/New_York", "Europe/London") —
  // the single source of truth for both (1) formatting every absolute time
  // shown in the UI (public/app.js reads this via appConfig) and (2)
  // computing the "is this today" day boundary for Onsite Interviews Today
  // (ashby.js reads it directly) instead of the server container's UTC day.
  // Must be an IANA name, not a fixed abbreviation — see validateTimeZone
  // above for why "EST" specifically is a trap, not just a style nitpick.
  displayTimeZone: validateTimeZone(process.env.DISPLAY_TIMEZONE, "America/New_York"),

  // The client this deployment is for — single source of truth for the page
  // header and browser tab title (client name first: "<name> Coordination
  // Dashboard"). Empty by default so an unbranded deployment falls back to
  // the plain generic title below.
  clientName: process.env.CLIENT_NAME || "",

  // Cosmetic, but client-specific: shown in the browser tab and page header.
  // DASHBOARD_TITLE, if set, wins outright over the CLIENT_NAME-derived
  // title above — an escape hatch for a title that doesn't fit the
  // "<name> Coordination Dashboard" shape.
  dashboardTitle:
    process.env.DASHBOARD_TITLE ||
    (process.env.CLIENT_NAME ? `${process.env.CLIENT_NAME} Coordination Dashboard` : "Candidate Dashboard"),

  // Overrides the header accent color (topbar border + title text, default
  // Carrara ember — see --header-accent in style.css) so each client
  // deployment is visually distinguishable at a glance. Any valid CSS color
  // value. Empty means "use the default token," not "no accent."
  clientAccentColor: process.env.CLIENT_ACCENT_COLOR || "",

  // The topbar logo: the name of a file in public/assets/clients/ (see
  // client-logo.js), e.g. "luminai" for luminai.svg. Empty means Carrara's
  // mark.
  clientLogo: (process.env.CLIENT_LOGO || "").trim().toLowerCase(),

  // Scorecard reminders from the Action queue: the reminder bot's address
  // on Railway's private network (e.g. http://scorecard-bot.railway.internal:3000)
  // and the secret it expects (the bot's REMIND_SECRET). Both set turns the
  // Remind button on; it shows only to people signed in with Google.
  reminderBotUrl: (process.env.REMINDER_BOT_URL || "").trim().replace(/\/+$/, ""),
  reminderBotSecret: process.env.REMINDER_BOT_SECRET || "",

  // Search Console's ownership file for this dashboard's address, e.g.
  // google1234abcd.html (site-verification.js). Empty serves nothing.
  googleSiteVerification: process.env.GOOGLE_SITE_VERIFICATION || "",

  // Recruiter/Coordinator filter: exact hiringTeam[].role name to match
  // (not a substring/keyword list like source/stage above — Ashby's
  // hiringTeamRole.list is a small controlled per-org list, not free text,
  // but still org-specific naming; this org's roles are "Hiring Manager",
  // "Recruiter", "Recruiting Coordinator", "Sourcer"). Verify a new
  // client's real hiringTeamRole.list before trusting the defaults.
  recruiterRoleName: process.env.RECRUITER_ROLE_NAME || "Recruiter",
  coordinatorRoleName: process.env.COORDINATOR_ROLE_NAME || "Recruiting Coordinator",

  // Interviewer training tracker. Gated the same way as the scheduling pilot
  // (SCHEDULING_CLIENT_ID) so the other five dashboards are untouched: with
  // this unset, the Interviewer Training section keeps reading Ashby's own
  // interviewer-pool training paths exactly as before, and none of the
  // tracker's routes are mounted.
  //
  // On, the section is instead computed from scheduled interviews and this
  // app's own enrolment list (src/training/), because Ashby can't support
  // the real workflow: an interviewer can be on only ONE Ashby training path
  // at a time, and `interviewerPool.addUser` is the only interviewer-pool
  // write endpoint Ashby has - there is no API to enrol someone in a
  // training path, set their stage, pause them, or change a required count.
  // This app deliberately writes nothing back to Ashby.
  trainingTrackerEnabled: Boolean(process.env.TRAINING_TRACKER_CLIENT_ID),
  trainingTrackerClientId: process.env.TRAINING_TRACKER_CLIENT_ID || "",

  // An active trainee with no session this long is grouped as "Stalled"
  // rather than left sitting in the active list looking healthy. Paused,
  // archived and complete trainees are never stalled - they're inactive on
  // purpose or finished.
  trainingStalledAfterDays: number("TRAINING_STALLED_AFTER_DAYS", 30),

  // Default requirement for a newly created training path. Per-path and
  // per-person overrides both sit on top of this (see src/training/store.js).
  // NOT inherited from Ashby: Forus's single enabled Ashby training path is
  // configured Shadow:1 + Shadow:1 + ReverseShadow:1 with every trainee at
  // 0 of 1, so there was nothing there worth defaulting to.
  trainingDefaultShadows: number("TRAINING_DEFAULT_SHADOWS", 2),
  trainingDefaultReverseShadows: number("TRAINING_DEFAULT_REVERSE_SHADOWS", 2),

  // Per-deployment section toggle: exact, case-sensitive section keys (see
  // SECTION_KEYS above and README § Section keys) to hide from this client's
  // dashboard entirely, e.g. a client that doesn't configure Ashby
  // weeklyLimits has no use for Interviewer Weekly Limits. Generic on
  // purpose — add a client-specific flag per section instead of extending
  // this list.
  disabledSections: exactList("DISABLED_SECTIONS", []),

  knownSectionKeys: SECTION_KEYS,
  normalizeInterviewName,
};

console.log(`[config] Recognized section keys: ${SECTION_KEYS.join(", ")}`);

// A typo in DISABLED_SECTIONS (e.g. "interviewerWeeklyLimits" instead of
// "interviewerLimits") would otherwise silently do nothing — the section
// stays visible and nothing indicates why the toggle "didn't work."
for (const key of config.disabledSections) {
  if (RETIRED_SECTION_KEYS[key]) {
    console.warn(`[config] DISABLED_SECTIONS entry "${key}" no longer does anything. ${RETIRED_SECTION_KEYS[key]}.`);
  } else if (!SECTION_KEYS.includes(key)) {
    console.warn(
      `[config] Warning: DISABLED_SECTIONS entry "${key}" doesn't match any known section key. ` +
        `Recognized keys: ${SECTION_KEYS.join(", ")}.`
    );
  }
}

// The feedback leaderboard is the one section DISABLED_SECTIONS switches
// off on the SERVER too, not just on the page. It ranks named people, so
// hiding the tab while still computing it would leave the ranking in
// /api/issues for anyone signed in. Off, it is never computed or served, no
// scorecards are read, and the schedule sync keeps 8 days instead of 92.
// For small clients (LiteLLM, 18 November 2026: three people qualified out
// of eight interviewers, so the "top ten" was the whole team ranked).
config.feedbackLeaderboardEnabled = !config.disabledSections.includes("feedbackLeaderboard");

// Interviewer load (Interviewer Info tab) needs 90 days of schedules for who
// appears, so it decides how long the schedule sync keeps them (ashby.js).
// Off, it's never computed and that window doesn't grow for it: the second
// exception to DISABLED_SECTIONS being display-only, for the same reason as
// the leaderboard (what it costs to read).
config.interviewerLoadEnabled = !config.disabledSections.includes("interviewerLoad");

// Sourcing tab: opt-in, unlike every other section. Without SOURCING_JOBS
// (every client but Pace) its three sections count as disabled, so the tab
// never appears and nothing reads sequences; with every one of them in
// DISABLED_SECTIONS, the same. Its own exception to DISABLED_SECTIONS being
// display-only, for the same reason as the leaderboard (what it costs to read).
const SOURCING_SECTION_KEYS = ["sourcingOutbound", "sourcingPipeline"];
config.sourcingEnabled =
  config.sourcingJobIds.length > 0 && SOURCING_SECTION_KEYS.some((key) => !config.disabledSections.includes(key));
if (!config.sourcingEnabled) {
  config.disabledSections = [...new Set([...config.disabledSections, ...SOURCING_SECTION_KEYS])];
} else if (!config.sourcingSequenceRoles.length) {
  console.warn("[config] Warning: SOURCING_SEQUENCE_ROLES is not set, so every sequence shows under \"Other sequences\". See .env.example.");
}

// Scorecard reminders (reminder-route.js): on with both settings. One
// without the other is a half-finished setup, so say so.
config.remindersEnabled = Boolean(config.reminderBotUrl && config.reminderBotSecret);
if (Boolean(config.reminderBotUrl) !== Boolean(config.reminderBotSecret)) {
  console.warn("[config] Warning: REMINDER_BOT_URL and REMINDER_BOT_SECRET must be set together; scorecard reminders are off.");
}

module.exports = config;
