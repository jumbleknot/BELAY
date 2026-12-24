#!/usr/bin/env node
// The dependency bot's weekly health report (feature 012, US1, research R4–R6).
//
// WHY THIS EXISTS. A bot that silently stops working is worse than no bot, because you believe you
// are covered (ADR-0004). MovieCollectionManager (MCM) found its bot broken four independent ways,
// each for weeks, because nothing asked "is it still doing its job?". So once a week this posts ONE
// comment on one tracking issue: four short lines when healthy, one line per finding otherwise. Because it
// posts every week, a missing week means this job died, and the bot's own run checks for exactly
// that (`--check-freshness`, research R6).
//
// What it reads:
//   - the Dependency Dashboard's "Repository problems" section;
//   - every renovate/* branch, classified active / empty / stale / unknown with git ancestry;
//   - every open bot PR's required checks: MCM's report said "Healthy" twice while bot PRs were red;
//   - the lock-file verdict from check-lockfile-refresh.mjs.
//
// Unlike MCM's version it never exits 0 on a failed read. It posts a failure comment (without the
// report marker, so the watchdog does not count it as a report) and exits 1.
//
// Usage:
//   node scripts/renovate-health.mjs [--lockfile-verdict <file>] [--dry-run]
//   node scripts/renovate-health.mjs --check-freshness [--out <file>]
//   node scripts/renovate-health.mjs --selftest
//
// WHOSE COMMENTS COUNT (feature 026, US8, FR-031). Only reports posted by the policy's accounts.ciDigest count for
// freshness, and only the tracking issue that account created (and the dashboard accounts.dependencyBot opened) is
// read. A forged ledger record, CI digest or report is listed in the report with its link, and "ignored records: none"
// says so explicitly when there is none.
//
// Tokens: GITHUB_TOKEN reads; CI_DIGEST_TOKEN (write:issue) posts the comment and creates the issue.
// Exit codes: 0 posted (whatever the findings) · 1 a read or the post failed · 2 bad arguments.

import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { computeMergeVerdict, parseRequiredGlobs } from './ci-status.mjs';
import { listAll } from './lib/forge-list.mjs';
import { isMain } from './lib/is-main.mjs';
import { loadPolicy } from './lib/automerge-policy.mjs';
import { NON_BOT_WORK, readRecords } from './lib/automerge-ledger.mjs';
import { sharedFailures } from './lib/automerge-recovery.mjs';
import { findBoxes } from './lib/renovate-dashboard.mjs';
import { deriveState } from './dependency-automerge.mjs';
import { parseDigest } from './lib/failure-cause.mjs';
import { readPins, recordPath } from './lib/digest-pins.mjs';
import { RECORD_BRANCH, RUNS_PATH, judgeRuns, maturity } from './digest-recorder.mjs';
import { deriveWindow } from './check-lockfile-refresh.mjs';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const USAGE = 'Usage: renovate-health.mjs [--lockfile-verdict <file>] [--dry-run] | --check-freshness [--out <file>] | --selftest';
export const MARKER = '<!-- renovate-health -->';
export const TRACKING_TITLE = 'Dependency-bot health reports';
const DASHBOARD_TITLE = 'Dependency Dashboard';
const BOT_LABEL = 'status/bot-managed';
const DAY_MS = 86_400_000;
const STALE_AFTER_MS = 8 * DAY_MS;

/** The tracking issue's description (research R5); docs/runbooks/renovate.md quotes it. */
export const TRACKING_BODY = [
  'The dependency bot\'s weekly health report (feature 012). `.forgejo/workflows/renovate-health.yml` posts one comment',
  'here every Wednesday after the routine window: four short lines when healthy, one line per finding otherwise.',
  '',
  '**A week with no comment means the health job itself stopped.** The bot\'s own run checks this, and fails its',
  '`renovate/verdict` when the newest report is more than 8 days old. See docs/runbooks/renovate.md, "The health loop".',
  '',
  'Never close or relabel this issue: it is bot-managed, and `backlog.mjs ready` deliberately hides it.',
].join('\n');

// ── pure parts ───────────────────────────────────────────────────────────────────────────────────

/** The WARN/ERROR lines of the dashboard's "Repository problems" section (data-model.md DashboardProblem.text). */
export function parseRepositoryProblems(body) {
  const m = /^##\s+Repository problems\s*$/im.exec(body ?? '');
  if (!m) return [];
  const rest = body.slice(m.index + m[0].length);
  const next = rest.search(/^## /m);
  return (next < 0 ? rest : rest.slice(0, next)).split('\n')
    .map((l) => l.trim().replace(/^-\s+/, ''))
    .filter((l) => /\b(WARN|ERROR)\b/.test(l));
}

/** data-model.md BotBranch.class, from MCM's measured rules (spec FR-004). */
export function classifyBranch({ inMain, pr }) {
  if (inMain === null || inMain === undefined) return 'unknown';
  if (!inMain) return 'active';
  return pr ? 'empty' : 'stale';
}

const isoDate = (now) => now.toISOString().slice(0, 10);

/** The report (data-model.md HealthReport): { healthy, body }. One line when healthy. */
const MINUS = '\u2212';
const TRAILER = /<!--\s*renovate-health:\s*waiting=(\d+)\s+routine=(\d+)\s*-->/;

/** The trend against the previous trusted report: `+k`, `−k` or `=`. */
const trendOf = (now, prev) => {
  const d = now - prev;
  return d > 0 ? `+${d}` : d < 0 ? `${MINUS}${-d}` : '=';
};

/** A duration as the report writes it: whole days, else whole hours, else minutes. */
function durationText(fromIso, now) {
  const ms = now.getTime() - Date.parse(fromIso);
  if (Number.isNaN(ms)) return null;
  if (ms >= DAY_MS) return `${Math.floor(ms / DAY_MS)}d`;
  if (ms >= 3_600_000) return `${Math.floor(ms / 3_600_000)}h`;
  return `${Math.max(0, Math.floor(ms / 60_000))}m`;
}

/**
 * The weekly report (contracts/weekly-report.md). A healthy week is the header, the two always-present sections and
 * the trailer: four lines (FR-040). A week with findings lists them in the contract's order: shared failure, waiting,
 * advisory check, merging state, automatic merges, routine against the cap, then the existing findings.
 */
const LOCK_ID = 'lock-file-maintenance';

export function buildReport(facts, now) {
  const date = isoDate(now);
  const findings = [];
  const story = []; // the week's lines a findings week always shows, in order, ahead of the existing findings

  const shared = facts.shared ?? [];
  for (const sf of shared) {
    findings.push(`shared failure: ${sf.prs.length} of ${facts.openBotPrs ?? sf.prs.length} bot PRs fail ${sf.context}${sf.since ? ` (since ${String(sf.since).slice(0, 10)})` : ''}`);
  }
  const waiting = facts.waiting;
  const prev = facts.previousWaiting;
  const waitingKnown = Number.isInteger(waiting);
  story.push(waitingKnown
    ? `waiting: ${waiting} updates (${prev ? `${trendOf(waiting, prev.value)} since ${prev.date}` : 'no previous report'})`
    : 'waiting: unknown (the dashboard could not be read)');
  const adv = facts.advisory;
  const advPassed = adv?.state === 'success';
  const advText = advPassed ? 'passed' : adv?.state === 'failure' ? `failed (${adv.findings ?? '?'} findings)` : 'not available';
  if (!advPassed) findings.push(`advisory check before the window: ${advText}`);
  else story.push(`advisory check before the window: ${advText}`);
  const merging = facts.merging ?? { state: 'unknown' };
  const healthyState = merging.state === 'running' || merging.state === 'waiting';
  if (!healthyState) {
    const dur = merging.since ? durationText(merging.since, now) : null;
    findings.push(`merging ${merging.state}${dur ? ` for ${dur}` : ''}${merging.reason ? ` (${merging.reason})` : ''}`);
  }
  const merges = facts.merges ?? [];
  const failedMerges = merges.filter((m) => m.mainRun === 'failed');
  // "Passed" is the required checks only; `combined` (absent on older records) is whether main was green (2026-12-18).
  const greenNote = (m) => (m.mainRun !== 'passed' || !m.combined ? ''
    : m.combined === 'failure' ? ', but main is not green (an optional check failed)'
      : m.combined === 'pending' ? ', optional checks still running' : ', main green');
  const mergeLines = merges.map((m) => `merged #${m.pr} ${m.id} → main run ${m.mainRun}${greenNote(m)}`);
  const routine = facts.routine ?? { n: 0, cap: '?', branches: [] };
  const over = typeof routine.cap === 'number' && routine.n > routine.cap;
  const routineLine = `routine ${routine.n}/${routine.cap}${over ? ` · exceeded: ${routine.n - routine.cap} more than the cap; opened: ${routine.branches.join(', ')}` : ''}`;
  // FR-059: PRs the window opened that are still open and not blocked. The window has not finished; say so.
  const draining = facts.draining ?? [];
  const drainingLine = draining.length ? `still draining: ${draining.map((p) => `#${p.number} ${p.id}`).join(', ')}` : null;
  const lockDraining = draining.find((p) => p.id === LOCK_ID);
  const lockfile = facts.lockfile && !facts.lockfile.ok && facts.lockfile.state === 'starved' && lockDraining
    ? { ok: true, state: `draining (#${lockDraining.number})` } : facts.lockfile;

  const existing = [];
  if (!facts.dashboardFound) existing.push(`dashboard not found (no open "${DASHBOARD_TITLE}" labelled ${BOT_LABEL})`);
  for (const p of facts.problems ?? []) existing.push(`dashboard problem: ${p}`);
  for (const b of facts.branches ?? []) {
    if (b.class === 'empty') existing.push(`empty: ${b.name} (PR #${b.pr?.number} adds nothing to main)`);
    else if (b.class === 'stale') existing.push(`stale: ${b.name} (already in main, no PR: the bot would reuse it verbatim)`);
    else if (b.class === 'unknown') existing.push(`unknown ancestry: ${b.name} (git could not answer whether it is in main)`);
  }
  for (const p of facts.blocked ?? []) existing.push(`blocked: PR #${p.number} ${p.title} · failing: ${p.failing.join(', ')}`);
  if (!facts.protectionsReadable) existing.push('branch protection unreadable: blocked bot PRs cannot be judged');
  if (lockfile && !lockfile.ok) existing.push(lockfile.line);
  for (const p of facts.digestRecord?.problems ?? []) existing.push(`digest record: ${p}`);
  if (facts.trackingClosed) existing.push('tracking issue was closed: reports still post here; reopen it');

  const ignored = facts.ignored ?? [];
  const ignoredLine = `Ignored for who posted them this week: ${ignored.length ? `${ignored.length} — ${ignored.map((x) => x.url ?? `${x.source} ${x.kind} by ${x.author ?? 'nobody'} (no link)`).join(', ')}` : 'none'}`;
  const nonBot = facts.nonBotWork ?? [];
  const nonBotLine = `Bot pull requests carrying non-bot work: ${nonBot.length ? nonBot.map((n) => `#${n}`).join(', ') : 'none'}`;
  const trailer = `<!-- renovate-health: waiting=${waitingKnown ? waiting : 0} routine=${routine.n} -->`;

  const ago = (d) => (d === null ? 'none' : `${d}d`);
  const imageLines = (facts.digestRecord?.images ?? []).map((i) => `${i.image} pinned ${i.pinned === null ? '(age unknown)' : `${i.pinned}d old`}, newest recorded ${ago(i.newest)}, newest past the cooling-off ${ago(i.matured)}`);
  const lockText = lockfile ? lockfile.state : 'not checked';
  const budget = `${facts.openBotPrs ?? 0}/${facts.prLimit ?? '?'} open PRs`;
  const problems = findings.length + failedMerges.length + (over ? 1 : 0) + existing.length + (waitingKnown ? 0 : 1);
  if (!problems) {
    const n = (facts.branches ?? []).length;
    const passed = merges.filter((m) => m.mainRun === 'passed').length;
    const pending = merges.length - passed;
    const red = merges.filter((m) => m.mainRun === 'passed' && m.combined === 'failure').length;
    const redNote = red ? `; ${red} left main not green` : '';
    const mergeNote = merges.length ? (pending ? ` (${passed} passed, ${pending} pending${redNote})` : ` (all main runs passed${redNote})`) : '';
    const head = `${MARKER} ✅ ${date} healthy: dashboard 0 problems · ${n} bot branches active · ${budget}, none blocked · lock file ${lockText}` +
      ` · merging ${merging.state}, ${merges.length} merged${mergeNote} · routine ${routine.n}/${routine.cap} · waiting ${waiting} (${prev ? trendOf(waiting, prev.value) : 'no previous report'})${drainingLine ? ` · ${drainingLine}` : ''}${imageLines.map((l) => ` · ${l}`).join('')}`;
    return { healthy: true, body: [head, ignoredLine, nonBotLine, trailer].join('\n') };
  }
  // Contract order: shared failure, waiting, advisory, merging state, merges, routine, then the existing findings.
  const sharedLines = findings.filter((f) => f.startsWith('shared failure:'));
  const advLine = findings.find((f) => f.startsWith('advisory check')) ?? story.find((f) => f.startsWith('advisory check'));
  const stateLine = findings.find((f) => f.startsWith('merging '));
  const ordered = [...sharedLines, story[0], advLine, ...(stateLine ? [stateLine] : []), ...mergeLines, routineLine, ...(drainingLine ? [drainingLine] : []), ...imageLines, ...existing];
  return {
    healthy: false,
    body: [`${MARKER} ⚠️ ${date} ${problems} finding(s)`, ...ordered.map((f) => `- ${f}`), `- (info) ${budget}; lock file ${lockText}`, ignoredLine, nonBotLine, trailer].join('\n'),
  };
}

/**
 * data-model.md TrackingIssue.freshness from the issue's comments. A failure comment has no marker. Only a report
 * posted by `author` (the policy's accounts.ciDigest) counts; there is no unfiltered reading (feature 026, US8-AC4).
 */
export function judgeFreshness(comments, now, { author } = {}) {
  if (typeof author !== 'string' || !author) throw new Error('judgeFreshness needs the author whose reports count (policy accounts.ciDigest)');
  const marked = (comments ?? []).filter((c) => (c.body ?? '').includes(MARKER) && c?.user?.login === author && !Number.isNaN(Date.parse(c.created_at ?? '')));
  if (!marked.length) return 'no-report-yet';
  const newest = Math.max(...marked.map((c) => Date.parse(c.created_at)));
  const age = now.getTime() - newest;
  const days = Math.floor(age / DAY_MS);
  return age > STALE_AFTER_MS ? `stale ${days}d` : `fresh ${days}d`;
}

/**
 * Every record ignored because of who posted it (feature 026, US8-AC5): ledger records not by accounts.automerge, CI
 * digests not by accounts.ciDigest, and health reports not by accounts.ciDigest. Each is `{source, kind, author, url,
 * at}`; a digest also carries its `pr`.
 *
 * @param sources `{ledger: comments, digests: [{pr, comments}], reports: comments}`
 */
export function collectIgnored({ ledger = [], digests = [], reports = [] }, accounts) {
  const out = [...readRecords(ledger, { author: accounts.automerge }).ignored];
  for (const { pr, comments } of digests) {
    for (const c of comments ?? []) {
      const d = parseDigest(c?.body ?? '');
      const login = c?.user?.login ?? null;
      if (d && login !== accounts.ciDigest) out.push({ source: 'ci-digest', kind: d.job, author: login, url: c?.html_url ?? null, at: c?.created_at ?? null, pr });
    }
  }
  for (const c of reports) {
    const login = c?.user?.login ?? null;
    if ((c?.body ?? '').includes(MARKER) && login !== accounts.ciDigest) out.push({ source: 'health-report', kind: 'report', author: login, url: c?.html_url ?? null, at: c?.created_at ?? null });
  }
  return out;
}

// ── the forge and git ────────────────────────────────────────────────────────────────────────────

function forge(env, doFetch) {
  const base = `${env.GITHUB_SERVER_URL}/api/v1/repos/${env.GITHUB_REPOSITORY}`;
  const read = env.GITHUB_TOKEN;
  const auth = (t) => ({ Authorization: `token ${t}` });
  return {
    base,
    protectionsToken: env.CI_DIGEST_TOKEN || read,
    list: (path, opts = {}) => listAll(path, { fetch: doFetch, token: read, base, ...opts }),
    // `as` picks the token: the run token is refused on /branch_protections (403, measured 2026-11-24, run #94),
    // so that one read uses the owner's CI_DIGEST_TOKEN (read:repository).
    async get(path, as = read) {
      const res = await doFetch(`${base}${path}`, { headers: auth(as) });
      if (!res.ok) throw new Error(`GET ${path}: HTTP ${res.status}`);
      return res.json();
    },
    async post(path, body) {
      if (!env.CI_DIGEST_TOKEN) throw new Error('CI_DIGEST_TOKEN is not set: the report cannot be posted');
      const res = await doFetch(`${base}${path}`, { method: 'POST', headers: { ...auth(env.CI_DIGEST_TOKEN), 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      if (!res.ok) throw new Error(`POST ${path}: HTTP ${res.status}`);
      return res.json();
    },
  };
}

const BOT_ISSUES = `/issues?state=all&type=issues&labels=${encodeURIComponent(BOT_LABEL)}`;
const defaultGit = (args) => spawnSync('git', args, { cwd: REPO_ROOT, encoding: 'utf8' });

function ancestry(git, sha) {
  const r = git(['merge-base', '--is-ancestor', sha, 'origin/main']);
  return r.status === 0 ? true : r.status === 1 ? false : null;
}

/** The tracking issue, as created by accounts.ciDigest: one another account created is not it (US8). */
const findTracking = (issues, accounts) => issues.find((i) => i.title === TRACKING_TITLE && i.user?.login === accounts.ciDigest) ?? null;

/** The dashboard sections whose entries are waiting on the bot's own limits, not on a person. */
const WAITING_SECTIONS = Object.freeze(['Rate-Limited', 'Awaiting Schedule']);
const ADVISORY_CONTEXT = 'dependency-advisories';

/** The previous trusted report's trailer: `{value, date}`, or null. A trailer in another account's comment is never read. */
export function previousTrailer(reports, accounts) {
  const trusted = (reports ?? []).filter((c) => c?.user?.login === accounts.ciDigest && TRAILER.test(c.body ?? ''))
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  if (!trusted.length) return null;
  return { value: Number(TRAILER.exec(trusted[0].body)[1]), date: String(trusted[0].created_at).slice(0, 10) };
}

/** The newest dependency-advisories status among main's recent commits: `{state, findings}`, or null (never a pass). */
async function advisoryOnMain(f) {
  let commits;
  try { commits = await f.get('/commits?sha=main&limit=10&stat=false&verification=false&files=false'); } catch { return null; }
  for (const c of (commits ?? []).slice(0, 10)) {
    let st;
    try { st = await f.get(`/commits/${c.sha}/status`); } catch { return null; }
    const hit = (st?.statuses ?? []).find((x) => x.context === ADVISORY_CONTEXT);
    if (hit) {
      const n = /findings=(\d+)/.exec(hit.description ?? '');
      return { state: hit.status ?? hit.state ?? null, findings: n ? Number(n[1]) : null };
    }
  }
  return null;
}

/** The controller's state from the ledger issue, with how long it has held and why (contracts/weekly-report.md). */
async function mergingState(f, policy, records) {
  if (!(policy.ledgerItem > 0)) return { state: 'off', since: null, reason: 'no ledger issue is set in the policy' };
  const issue = await f.get(`/issues/${policy.ledgerItem}`);
  const labels = new Set((issue?.labels ?? []).map((l) => l?.name ?? l));
  const state = deriveState({ issue, labels, records });
  if (state === 'off') return { state, since: null, reason: 'the ledger issue is closed' };
  const last = [...records].reverse().find((r) => r.kind === 'skipped' && r.state === state);
  return { state, since: last?.at ?? null, reason: last?.reason ?? null };
}

/** The policy entry a merged branch merged under, by branch or branch pattern; the branch itself when none matches. */
/** A merge's main-run outcome (required checks) and combined state (every check; null on older records). */
function mainRunOf(records, merge) {
  const r = records.find((x) => x.kind === 'main-run' && x.merge === merge);
  return { mainRun: r?.outcome ?? 'pending', combined: r?.combined ?? null };
}

function entryIdFor(policy, branch) {
  const e = (policy.eligible ?? []).find((x) => x.branch === branch || (x.branchPattern && new RegExp(x.branchPattern).test(branch ?? '')));
  return e?.id ?? branch ?? 'unknown';
}

/** A PR's branch. Once a merged PR's branch is deleted the forge reports head.ref as refs/pull/<n>/head, and only
 * head.label keeps the name (measured 2026-12-24, #172). */
export const branchOf = (p) => {
  const ref = p.head?.ref ?? '';
  return ref.startsWith('refs/pull/') ? String(p.head?.label ?? '').replace(/^[^:]*:/, '') : ref;
};

/**
 * The weekly batch (data-model.md Weekly batch, amended 2026-12-24, FR-058): every PR the bot opened since the window
 * started, merged or not, except security fixes, which have their own schedule. That is what the window's PR budget
 * spends, so a PR no policy entry names (Renovate's own update) counts too. Only the bot's own: a person's PR on a bot
 * branch is not the bot's batch.
 */
export function routineCount(policy, prs, windowStart) {
  const entries = policy.eligible ?? [];
  const security = entries.filter((e) => e.branchPattern).map((e) => new RegExp(e.branchPattern));
  const idOf = new Map(entries.filter((e) => e.branch).map((e) => [e.branch, e.id]));
  const bot = policy.accounts?.dependencyBot;
  const since = Date.parse(windowStart);
  const opened = prs
    .filter((p) => { const b = branchOf(p); return b.startsWith('renovate/') && !security.some((re) => re.test(b)); })
    .filter((p) => p.user?.login === bot && Date.parse(p.created_at) >= since)
    .map((p) => ({ number: p.number, id: idOf.get(branchOf(p)) ?? branchOf(p).replace(/^renovate\//, ''), open: p.state === 'open' }))
    .sort((a, b) => a.number - b.number);
  return { n: opened.length, cap: policy.routineCap, branches: opened.map((p) => `#${p.number}`), opened };
}

/** When the window this report covers started: the last window that has ended, or 7 days back without a schedule. */
function windowStartOf(config, now) {
  try { return deriveWindow(config, now).start; } catch { return new Date(now.getTime() - 7 * DAY_MS).toISOString(); }
}

/** Story 11, scenario 6: each base image's digest ages, and what went wrong with the record this week. */
async function digestRecordFacts(f, pins, now) {
  if (!pins.length) return { images: [], problems: [] };
  try {
    const read = (path) => f.get(`/raw/${path}?ref=${RECORD_BRANCH}`);
    const { runs } = await read(RUNS_PATH);
    const images = [];
    for (const pin of pins) images.push(maturity(await read(recordPath(pin.image)), pin, now));
    return { images, problems: judgeRuns(runs, now) };
  } catch (e) { return { images: [], problems: [`unreadable (${e.message})`] }; }
}

async function readFacts(f, git, config, policy, now, pins) {
  const { accounts } = policy;
  const issues = await f.list(BOT_ISSUES);
  const dashboard = issues.find((i) => i.title === DASHBOARD_TITLE && i.state === 'open' && i.user?.login === accounts.dependencyBot) ?? null;
  const tracking = findTracking(issues, accounts);
  const branches = (await f.list('/branches')).filter((b) => b.name.startsWith('renovate/'));
  const botPrs = (await f.list('/pulls?state=open')).filter((p) => (p.head?.ref ?? '').startsWith('renovate/'));
  let globs = null;
  try { globs = parseRequiredGlobs(await f.get('/branch_protections', f.protectionsToken), 'main'); } catch { globs = null; }
  const classified = branches.map((b) => {
    const sha = b.commit?.id;
    const pr = botPrs.find((p) => p.head.ref === b.name) ?? null;
    const inMain = sha ? ancestry(git, sha) : null;
    return { name: b.name, sha, inMain, pr: pr && { number: pr.number }, class: classifyBranch({ inMain, pr }) };
  });
  const blocked = [];
  const checks = [];
  if (globs) {
    for (const p of botPrs) {
      const body = await f.get(`/commits/${p.head.sha}/status`);
      const v = computeMergeVerdict(body.statuses ?? [], { requiredGlobs: globs, event: 'pull_request' });
      if (v.blocking.length) blocked.push({ number: p.number, title: p.title, failing: v.blocking.map((c) => c.context) });
      checks.push({ pr: p.number, code: v.blocking.length ? 1 : 0, failed: v.blocking.map((c) => c.context) });
    }
  }
  const ledgerComments = policy.ledgerItem > 0 ? await f.get(`/issues/${policy.ledgerItem}/comments`) : [];
  const reports = tracking ? await f.get(`/issues/${tracking.number}/comments`) : [];
  const weekAgo = now.getTime() - 7 * DAY_MS;
  const thisWeek = (at) => at == null || Date.parse(at) >= weekAgo;
  const ignored = collectIgnored({
    ledger: ledgerComments,
    digests: await Promise.all(botPrs.map(async (p) => ({ pr: p.number, comments: await f.get(`/issues/${p.number}/comments`) }))),
    reports,
  }, accounts).filter((x) => thisWeek(x.at));
  const { records } = readRecords(ledgerComments, { author: accounts.automerge });
  const allBotPrs = (await f.list('/pulls?state=all')).filter((p) => branchOf(p).startsWith('renovate/'));
  const routine = routineCount(policy, allBotPrs, windowStartOf(config, now));
  return {
    tracking,
    facts: {
      ignored,
      shared: sharedFailures(checks, { records }),
      waiting: dashboard ? findBoxes(dashboard.body).filter((b) => WAITING_SECTIONS.includes(b.section)).length : null,
      previousWaiting: previousTrailer(reports, accounts),
      advisory: await advisoryOnMain(f),
      merging: await mergingState(f, policy, records),
      merges: records.filter((r) => r.kind === 'merged' && thisWeek(r.at)).map((m) => ({
        pr: Number(m.pr), id: entryIdFor(policy, m.branch), ...mainRunOf(records, m.merge),
      })),
      digestRecord: await digestRecordFacts(f, pins, now),
      routine,
      draining: routine.opened.filter((p) => p.open && !blocked.some((b) => b.number === p.number)),
      nonBotWork: botPrs.filter((p) => (p.labels ?? []).some((l) => (l?.name ?? l) === NON_BOT_WORK)).map((p) => p.number),
      dashboardFound: Boolean(dashboard), problems: dashboard ? parseRepositoryProblems(dashboard.body) : [],
      branches: classified, blocked, protectionsReadable: Boolean(globs), openBotPrs: botPrs.length,
      prLimit: config.prConcurrentLimit, trackingClosed: tracking?.state === 'closed',
    },
  };
}

async function ensureTracking(f, tracking) {
  if (tracking) return tracking.number;
  const label = (await f.list('/labels')).find((l) => l.name === BOT_LABEL);
  if (!label) throw new Error(`label ${BOT_LABEL} does not exist: run backlog.mjs setup-labels`);
  return (await f.post('/issues', { title: TRACKING_TITLE, body: TRACKING_BODY, labels: [label.id] })).number;
}

async function freshness(f, now, accounts) {
  const tracking = findTracking(await f.list(BOT_ISSUES), accounts);
  if (!tracking) {
    const runs = await f.list('/actions/tasks', { items: 'workflow_runs' });
    return runs.some((r) => r.name === 'renovate-health' && r.status === 'success') ? 'missing' : 'no-report-yet';
  }
  // Issue comments come back whole on this forge (no paging), so one read is the full list.
  return judgeFreshness(await f.get(`/issues/${tracking.number}/comments`), now, { author: accounts.ciDigest });
}

// ── --selftest ───────────────────────────────────────────────────────────────────────────────────

export async function selftest() {
  const failures = [];
  const now = new Date('2026-11-25T08:30:00Z');
  const check = (name, ok) => { if (!ok) failures.push(name); };
  check('problems parsed', parseRepositoryProblems('## Repository problems\n - WARN: x\n## Next\n - WARN: y\n').join() === 'WARN: x');
  check('classes', ['active', 'empty', 'stale', 'unknown'].join() === [
    classifyBranch({ inMain: false }), classifyBranch({ inMain: true, pr: {} }), classifyBranch({ inMain: true, pr: null }), classifyBranch({ inMain: null })].join());
  const ok = { dashboardFound: true, problems: [], branches: [], blocked: [], protectionsReadable: true, openBotPrs: 0, prLimit: 6, lockfile: null,
    ignored: [], shared: [], waiting: 2, previousWaiting: { value: 2, date: '2026-11-18' }, advisory: { state: 'success', findings: 0 },
    merging: { state: 'running', since: null, reason: null }, merges: [], routine: { n: 3, cap: 5, branches: [] }, nonBotWork: [] };
  check('a healthy week is at most 4 lines, ending in the trailer', (() => { const l = buildReport(ok, now).body.split('\n'); return l.length <= 4 && TRAILER.test(l.at(-1)); })());
  const rich = buildReport({ ...ok, shared: [{ context: 'guardrails/sast', prs: [1, 2], since: null }], advisory: null,
    merging: { state: 'stopped', since: '2026-11-24T08:30:00Z', reason: 'main-failed' }, merges: [{ pr: 9, id: 'nx', mainRun: 'failed' }] }, now);
  check('a finding-rich week leads with the shared failure and never passes an absent advisory check',
    !rich.healthy && rich.body.split('\n')[1].startsWith('- shared failure:') && rich.body.includes('advisory check before the window: not available'));
  check('a blocked PR is a finding', !buildReport({ ...ok, blocked: [{ number: 1, title: 't', failing: ['c'] }] }, now).healthy);
  check('a missing dashboard is a finding', !buildReport({ ...ok, dashboardFound: false }, now).healthy);
  const by = { author: 'digest' };
  check('8 days + 1 minute is stale', judgeFreshness([{ body: MARKER, user: { login: 'digest' }, created_at: new Date(now - STALE_AFTER_MS - 60_000).toISOString() }], now, by).startsWith('stale'));
  check('no report yet passes', judgeFreshness([{ body: '❌ x', user: { login: 'digest' }, created_at: now.toISOString() }], now, by) === 'no-report-yet');
  check('a report by another account does not count', judgeFreshness([{ body: MARKER, user: { login: 'other' }, created_at: now.toISOString() }], now, by) === 'no-report-yet');
  return { failures };
}

// ── CLI ──────────────────────────────────────────────────────────────────────────────────────────

export async function main(argv = process.argv.slice(2), { env = process.env, fetch: doFetch = fetch, git = defaultGit, now = new Date(), config, policy, pins, log = console.log, error = console.error } = {}) {
  if (argv[0] === '--selftest') {
    const { failures } = await selftest();
    for (const x of failures) error(`[renovate-health] ✗ selftest: ${x}`);
    if (!failures.length) log('[renovate-health] ✅ selftest: problems, classes, the four-line healthy week, a finding-rich week and freshness');
    return failures.length ? 1 : 0;
  }
  const opt = (name) => { const i = argv.indexOf(name); return i < 0 ? undefined : argv[i + 1]; };
  const known = new Set(['--dry-run', '--check-freshness', '--out', '--lockfile-verdict']);
  for (let i = 0; i < argv.length; i++) {
    if (!known.has(argv[i])) { error(USAGE); return 2; }
    if (argv[i] === '--out' || argv[i] === '--lockfile-verdict') { if (!argv[i + 1]) { error(USAGE); return 2; } i++; }
  }
  const f = forge(env, doFetch);
  const readPolicy = () => policy ?? loadPolicy();

  if (argv.includes('--check-freshness')) {
    let state;
    try { state = await freshness(f, now, readPolicy().accounts); } catch (e) { state = 'unknown'; error(`[renovate-health] ✗ freshness could not be read: ${e.message}`); }
    if (opt('--out')) writeFileSync(opt('--out'), `${state}\n`);
    log(`[renovate-health] health report: ${state}`);
    return 0;
  }

  const cfg = config ?? JSON.parse(readFileSync(join(REPO_ROOT, 'renovate.json'), 'utf8'));
  const lockFile = opt('--lockfile-verdict');
  const lockfile = lockFile && existsSync(lockFile) ? JSON.parse(readFileSync(lockFile, 'utf8')) : (lockFile ? { ok: false, state: 'unknown', line: 'lock file unknown: the check wrote no verdict' } : null);

  let tracking = null;
  let report;
  try {
    const r = await readFacts(f, git, cfg, readPolicy(), now, pins ?? readPins(REPO_ROOT));
    tracking = r.tracking;
    report = buildReport({ ...r.facts, lockfile }, now);
  } catch (e) {
    const body = `❌ ${isoDate(now)} could not read: ${e.message}`;
    error(`[renovate-health] ${body}`);
    if (!argv.includes('--dry-run') && tracking === null) {
      try { tracking = findTracking(await f.list(BOT_ISSUES), readPolicy().accounts); } catch { /* the failure is already being reported */ }
    }
    if (!argv.includes('--dry-run') && tracking) {
      try { await f.post(`/issues/${tracking.number}/comments`, { body }); } catch (p) { error(`[renovate-health] ✗ the failure comment was refused too: ${p.message}`); }
    }
    return 1;
  }

  log(report.body);
  if (argv.includes('--dry-run')) return 0;
  try {
    const n = await ensureTracking(f, tracking);
    await f.post(`/issues/${n}/comments`, { body: report.body });
    log(`[renovate-health] posted on issue #${n} (${report.healthy ? 'healthy' : 'findings'})`);
    return 0;
  } catch (e) {
    error(`[renovate-health] ✗ the report could not be posted: ${e.message}`);
    return 1;
  }
}

if (isMain(import.meta.url)) main().then((code) => process.exit(code));
