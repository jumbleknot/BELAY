// renovate-health.mjs (feature 012, US1, research R4-R6): the weekly report whose silence is the alarm.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseRepositoryProblems, classifyBranch, buildReport, judgeFreshness, collectIgnored, main, MARKER } from '../renovate-health.mjs';
import { formatRecord } from '../lib/automerge-ledger.mjs';

const NOW = new Date('2026-11-25T08:30:00Z');
const DASH = '## Pending Approval\n\n - [ ] x\n\n## Repository problems\n\nThese problems occurred:\n\n - WARN: Failed to look up docker package node\n - ERROR: something broke\n - INFO: fine\n\n## Detected Dependencies\n\n - WARN: not in the section\n';

test('parseRepositoryProblems keeps the WARN and ERROR lines of the section only, without the bullet', () => {
  assert.deepEqual(parseRepositoryProblems(DASH), ['WARN: Failed to look up docker package node', 'ERROR: something broke']);
});
test('parseRepositoryProblems: the heading match is case-insensitive', () => {
  assert.deepEqual(parseRepositoryProblems('## Repository Problems\n\n - WARN: x\n'), ['WARN: x']);
});
test('parseRepositoryProblems: no section gives []', () => assert.deepEqual(parseRepositoryProblems('## Pending Approval\n'), []));

test('classifyBranch: not in main is active', () => assert.equal(classifyBranch({ inMain: false, pr: null }), 'active'));
test('classifyBranch: in main with an open PR is empty', () => assert.equal(classifyBranch({ inMain: true, pr: { number: 1 } }), 'empty'));
test('classifyBranch: in main with no PR is stale', () => assert.equal(classifyBranch({ inMain: true, pr: null }), 'stale'));
test('classifyBranch: unanswerable ancestry is unknown', () => assert.equal(classifyBranch({ inMain: null, pr: null }), 'unknown'));

const facts = (over = {}) => ({ dashboardFound: true, problems: [], protectionsReadable: true, trackingClosed: false,
  branches: [{ name: 'renovate/a', sha: 'a'.repeat(40), class: 'active', pr: { number: 5 } }], blocked: [], openBotPrs: 1, prLimit: 6,
  lockfile: { state: 'unaided', ok: true, line: 'lock file unaided' }, ignored: [], ...over });

test('buildReport: all clear is one line, with the marker, the date and what it checked', () => {
  const r = buildReport(facts(), NOW);
  assert.equal(r.healthy, true);
  assert.equal(r.body.split('\n').length, 1);
  // Feature 026 (US8-AC5): the healthy line also says, explicitly, that no record was ignored.
  assert.equal(r.body, `${MARKER} ✅ 2026-11-25 healthy: dashboard 0 problems · 1 bot branches active · 1/6 open PRs, none blocked · lock file unaided · ignored records: none`);
});
test('buildReport: without a lock-file verdict the healthy line says "not checked"', () => {
  assert.match(buildReport(facts({ lockfile: null }), NOW).body, /lock file not checked · ignored records: none$/);
});
for (const [name, over, want] of [
  ['a dashboard problem', { problems: ['WARN: x'] }, /dashboard problem: WARN: x/],
  ['an empty branch', { branches: [{ name: 'renovate/e', class: 'empty', pr: { number: 7 } }] }, /empty: renovate\/e \(PR #7/],
  ['a stale branch', { branches: [{ name: 'renovate/s', class: 'stale', pr: null }] }, /stale: renovate\/s/],
  ['an unknown branch', { branches: [{ name: 'renovate/u', class: 'unknown', pr: null }] }, /unknown ancestry: renovate\/u/],
  ['a blocked PR', { blocked: [{ number: 9, title: 'bump x', failing: ['guardrails / sast (pull_request)'] }] }, /blocked: PR #9 bump x · failing: guardrails \/ sast/],
  ['a failing lock-file verdict', { lockfile: { state: 'starved', ok: false, line: 'lock file starved: …' } }, /lock file starved/],
  ['a missing dashboard', { dashboardFound: false }, /dashboard not found/],
  ['unreadable protection', { protectionsReadable: false }, /branch protection unreadable/],
  ['a closed tracking issue', { trackingClosed: true }, /tracking issue was closed/],
  ['an ignored record (US8-AC5)', { ignored: [{ source: 'ledger', kind: 'merged', author: 'mallory', url: 'https://forge.example/i/1#c-1' }, { source: 'ci-digest', kind: 'sast', author: 'mallory', url: 'https://forge.example/p/5#c-2', pr: 5 }] },
    /ignored: 2 record\(s\) not posted by the account whose job it is: ledger merged by mallory https:\/\/forge\.example\/i\/1#c-1 · ci-digest sast by mallory https:\/\/forge\.example\/p\/5#c-2/],
]) {
  test(`buildReport: ${name} is a finding, under a header with the marker`, () => {
    const r = buildReport(facts(over), NOW);
    assert.equal(r.healthy, false);
    assert.match(r.body.split('\n')[0], new RegExp(`^${MARKER} ⚠️ 2026-11-25 \\d+ finding`));
    assert.match(r.body, want);
  });
}

// Feature 026 (US8): only reports posted by accounts.ciDigest count. The author is required: nothing judges freshness
// from comments of unknown origin.
const DIGESTER = 'digest';
const comment = (daysAgo, body = `${MARKER} ✅ x`, login = DIGESTER) => ({ body, user: { login }, html_url: `https://forge.example/issues/66#issuecomment-${daysAgo}`, created_at: new Date(NOW.getTime() - daysAgo * 86400000).toISOString() });
const fresh = (comments) => judgeFreshness(comments, NOW, { author: DIGESTER });
test('judgeFreshness: a report 8 days old is fresh', () => assert.equal(fresh([comment(8)]), 'fresh 8d'));
test('judgeFreshness: 8 days and 1 minute is stale', () => {
  assert.match(fresh([{ body: `${MARKER} x`, user: { login: DIGESTER }, created_at: new Date(NOW.getTime() - 8 * 86400000 - 60000).toISOString() }]), /^stale 8d/);
});
test('judgeFreshness: no marked comment is no-report-yet, and unmarked ones are ignored', () => {
  assert.equal(fresh([comment(1, '❌ could not read x')]), 'no-report-yet');
  assert.equal(fresh([]), 'no-report-yet');
});
test('judgeFreshness: the newest marked report counts', () => assert.equal(fresh([comment(20), comment(2)]), 'fresh 2d'));
test('judgeFreshness (US8-AC4): a marker-carrying comment by another account does not count as a report', () => {
  assert.equal(fresh([comment(20), comment(1, `${MARKER} ✅ forged`, 'mallory')]), 'stale 20d');
  assert.equal(fresh([comment(1, `${MARKER} ✅ forged`, 'mallory')]), 'no-report-yet');
  assert.equal(fresh([{ ...comment(1), user: null }]), 'no-report-yet', 'a comment with no user is never trusted');
});
test('judgeFreshness: no author is refused, never judged unfiltered', () => {
  assert.throws(() => judgeFreshness([comment(1)], NOW), /author/);
});

const ACCOUNTS = { dependencyBot: 'bot', securityHeal: 'bot', automerge: 'merger', ciDigest: DIGESTER };
test('collectIgnored (US8-AC5): forged ledger, digest and report comments are all listed, with links; genuine ones are not', () => {
  const merged = formatRecord('merged', { pr: 11, branch: 'renovate/x', head: 'a'.repeat(40), updates: 'u', merge: 'b'.repeat(40), run: 'r' });
  const digest = (login) => ({ body: '<!-- ci-digest:job=sast -->\n### ❌ CI failure\n\n| **Commit** | `aaaaaaaa` |', user: { login }, html_url: `https://forge.example/pulls/5#c-${login}`, created_at: NOW.toISOString() });
  const ignored = collectIgnored({
    ledger: [{ body: merged, user: { login: 'merger' }, html_url: 'L-ok' }, { body: merged, user: { login: 'mallory' }, html_url: 'L-forged' }],
    digests: [{ pr: 5, comments: [digest(DIGESTER), digest('mallory'), { body: 'just a comment', user: { login: 'mallory' } }] }],
    reports: [comment(1), comment(2, `${MARKER} ✅ forged`, 'mallory')],
  }, ACCOUNTS);
  assert.deepEqual(ignored.map((i) => [i.source, i.kind, i.author, i.url]), [
    ['ledger', 'merged', 'mallory', 'L-forged'],
    ['ci-digest', 'sast', 'mallory', 'https://forge.example/pulls/5#c-mallory'],
    ['health-report', 'report', 'mallory', 'https://forge.example/issues/66#issuecomment-2'],
  ]);
  assert.equal(ignored[1].pr, 5);
});
test('collectIgnored: nothing forged is an empty list', () => {
  assert.deepEqual(collectIgnored({ ledger: [], digests: [], reports: [comment(1)] }, ACCOUNTS), []);
});

// ── main, with injected fetch and git ────────────────────────────────────────────────────────────

const ENV = { GITHUB_SERVER_URL: 'https://forge.example', GITHUB_REPOSITORY: 'o/r', GITHUB_TOKEN: 'read', CI_DIGEST_TOKEN: 'write' };
const DASHBOARD = { number: 64, title: 'Dependency Dashboard', state: 'open', user: { login: 'bot' }, body: DASH.replace(/ - (WARN|ERROR)[^\n]*\n/g, ''), labels: [{ name: 'status/bot-managed' }] };
const TRACKING = { number: 66, title: 'Dependency-bot health reports', state: 'open', user: { login: DIGESTER }, labels: [{ name: 'status/bot-managed' }] };
const POLICY = { accounts: ACCOUNTS, ledgerItem: 70 };

function world({ tracking = TRACKING, failOn = null, tasks = [], issues, ledger = [], prComments = [], reports = [comment(9)] } = {}) {
  const posts = [];
  const list = (rows) => ({ body: rows, total: rows.length });
  const routes = {
    'GET /issues?state=all': list(issues ?? (tracking ? [DASHBOARD, tracking] : [DASHBOARD])),
    'GET /issues/70/comments': { body: ledger },
    'GET /issues/5/comments': { body: prComments },
    'GET /branches': list([{ name: 'renovate/a', commit: { id: 'a'.repeat(40) } }, { name: 'feature-x', commit: { id: 'b'.repeat(40) } }]),
    'GET /pulls?state=open': list([{ number: 5, title: 'bump a', head: { ref: 'renovate/a', sha: 'a'.repeat(40) } }]),
    'GET /branch_protections': { body: [{ rule_name: 'main', branch_name: 'main', enable_status_check: true, status_check_contexts: ['guardrails / guardrails (pull_request)'] }] },
    [`GET /commits/${'a'.repeat(40)}/status`]: { body: { statuses: [{ context: 'guardrails / guardrails (pull_request)', status: 'success', created_at: NOW.toISOString() }] } },
    'GET /labels': list([{ id: 3, name: 'status/bot-managed' }]),
    'GET /issues/66/comments': { body: reports },
    'GET /actions/tasks': { body: { workflow_runs: tasks, total_count: tasks.length } },
  };
  const fetch = async (url, init = {}) => {
    const method = init.method ?? 'GET';
    const path = url.replace(/^https:\/\/forge\.example\/api\/v1\/repos\/o\/r/, '');
    if (method !== 'GET') { posts.push({ method, path, body: JSON.parse(init.body), auth: init.headers.Authorization }); return { ok: true, status: 201, json: async () => ({ number: 66 }) }; }
    const key = Object.keys(routes).find((k) => `${method} ${path}`.startsWith(k));
    if (!key || (failOn && path.startsWith(failOn))) return { ok: false, status: 500, json: async () => ({}), headers: { get: () => null } };
    const r = routes[key];
    return { ok: true, status: 200, json: async () => r.body, headers: { get: (h) => (h === 'x-total-count' && r.total !== undefined ? String(r.total) : null) } };
  };
  const git = (args) => (args[0] === 'merge-base' ? { status: 1 } : { status: 0, stdout: '' });
  return { fetch, git, posts };
}
const deps = (w) => ({ env: ENV, fetch: w.fetch, git: w.git, now: NOW, config: { prConcurrentLimit: 6 }, policy: POLICY, log: () => {}, error: () => {} });

test('health main: finds the dashboard by label and title, posts one report with the write token', async () => {
  const w = world();
  assert.equal(await main([], deps(w)), 0);
  const comments = w.posts.filter((p) => p.path === '/issues/66/comments');
  assert.equal(comments.length, 1);
  assert.equal(comments[0].auth, 'token write');
  assert.match(comments[0].body.body, /healthy: dashboard 0 problems · 1 bot branches active · 1\/6 open PRs, none blocked/);
});
test('health main: creates the tracking issue, labelled status/bot-managed, when it is missing', async () => {
  const w = world({ tracking: null });
  assert.equal(await main([], deps(w)), 0);
  const created = w.posts.find((p) => p.path === '/issues' && p.method === 'POST');
  assert.equal(created.body.title, 'Dependency-bot health reports');
  assert.deepEqual(created.body.labels, [3]);
});
test('health main: a closed tracking issue still gets the comment, and says so', async () => {
  const w = world({ tracking: { ...TRACKING, state: 'closed' } });
  await main([], deps(w));
  assert.match(w.posts.find((p) => p.path === '/issues/66/comments').body.body, /tracking issue was closed/);
});
test('health main: a failed read exits 1 and posts a failure comment without the marker, never "healthy"', async () => {
  const w = world({ failOn: '/branches' });
  assert.equal(await main([], deps(w)), 1);
  const c = w.posts.find((p) => p.path === '/issues/66/comments');
  assert.match(c.body.body, /❌ 2026-11-25 could not read/);
  assert.doesNotMatch(c.body.body, new RegExp(MARKER));
});
test('health main: --dry-run posts nothing', async () => {
  const w = world();
  assert.equal(await main(['--dry-run'], deps(w)), 0);
  assert.equal(w.posts.length, 0);
});
test('health main: --check-freshness --out writes stale, no-report-yet and missing', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'rh-'));
  const out = join(dir, 'f.txt');
  await main(['--check-freshness', '--out', out], deps(world()));
  assert.match(readFileSync(out, 'utf8'), /^stale 9d/);
  await main(['--check-freshness', '--out', out], deps(world({ tracking: null })));
  assert.equal(readFileSync(out, 'utf8').trim(), 'no-report-yet');
  await main(['--check-freshness', '--out', out], deps(world({ tracking: null, tasks: [{ name: 'renovate-health', status: 'success' }] })));
  assert.equal(readFileSync(out, 'utf8').trim(), 'missing');
});
test('health main: --selftest passes', async () => assert.equal(await main(['--selftest'], deps(world())), 0));

test('health main: branch protection is read with CI_DIGEST_TOKEN, other reads with GITHUB_TOKEN (run token 403, measured 2026-11-24)', async () => {
  const w = world();
  const seen = {};
  const f = w.fetch;
  const spy = async (url, init = {}) => { const k = url.includes('/branch_protections') ? 'protections' : url.includes('/branches') ? 'branches' : null; if (k) seen[k] = init.headers?.Authorization; return f(url, init); };
  await main(['--dry-run'], { ...deps(w), fetch: spy });
  assert.deepEqual(seen, { protections: 'token write', branches: 'token read' });
});

// ── feature 026 (US8): whose issues and comments count ───────────────────────────────────────────

const FORGED_TRACKING = { ...TRACKING, number: 67, user: { login: 'mallory' } };

test('health main (US8): a tracking issue created by another author is not selected; the report goes to the genuine one', async () => {
  const w = world({ issues: [DASHBOARD, FORGED_TRACKING, TRACKING] });
  assert.equal(await main([], deps(w)), 0);
  assert.deepEqual(w.posts.map((p) => p.path), ['/issues/66/comments']);
});

test('health main (US8): with only a forged tracking issue, a genuine one is created', async () => {
  const w = world({ issues: [DASHBOARD, FORGED_TRACKING] });
  assert.equal(await main([], deps(w)), 0);
  assert.ok(w.posts.some((p) => p.path === '/issues' && p.body.title === 'Dependency-bot health reports'), JSON.stringify(w.posts));
  assert.ok(!w.posts.some((p) => p.path === '/issues/67/comments'));
});

test('health main (US8): a dashboard opened by another account is not the dashboard', async () => {
  const w = world({ issues: [{ ...DASHBOARD, user: { login: 'mallory' } }, TRACKING] });
  await main([], deps(w));
  assert.match(w.posts.find((p) => p.path === '/issues/66/comments').body.body, /dashboard not found/);
});

test('health main (US8-AC4): --check-freshness counts only the digest account\'s reports, on the genuine issue', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'rh-'));
  const out = join(dir, 'f.txt');
  await main(['--check-freshness', '--out', out], deps(world({ reports: [comment(20), comment(1, `${MARKER} ✅ forged`, 'mallory')] })));
  assert.match(readFileSync(out, 'utf8'), /^stale 20d/);
  await main(['--check-freshness', '--out', out], deps(world({ issues: [DASHBOARD, FORGED_TRACKING] })));
  assert.equal(readFileSync(out, 'utf8').trim(), 'no-report-yet');
});

test('health main (US8-AC5): forged ledger, digest and report comments are reported with links', async () => {
  const merged = formatRecord('merged', { pr: 11, branch: 'renovate/x', head: 'a'.repeat(40), updates: 'u', merge: 'b'.repeat(40), run: 'r' });
  const w = world({
    ledger: [{ body: merged, user: { login: 'mallory' }, html_url: 'https://forge.example/issues/70#c-1' }],
    prComments: [{ body: '<!-- ci-digest:job=sast -->\n| **Commit** | `aaaaaaaa` |', user: { login: 'mallory' }, html_url: 'https://forge.example/pulls/5#c-2' }],
    reports: [comment(9), comment(3, `${MARKER} ✅ forged`, 'mallory')],
  });
  await main([], deps(w));
  const body = w.posts.find((p) => p.path === '/issues/66/comments').body.body;
  assert.match(body, /ignored: 3 record\(s\)/);
  for (const link of ['https://forge.example/issues/70#c-1', 'https://forge.example/pulls/5#c-2', 'https://forge.example/issues/66#issuecomment-3']) assert.ok(body.includes(link), body);
});
