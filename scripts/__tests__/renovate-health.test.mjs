// renovate-health.mjs (feature 012, US1, research R4-R6): the weekly report whose silence is the alarm.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
  lockfile: { state: 'unaided', ok: true, line: 'lock file unaided' }, ignored: [],
  // Feature 026 (contracts/weekly-report.md): the week's story.
  shared: [], waiting: 3, previousWaiting: { value: 5, date: '2026-11-18' }, advisory: { state: 'success', findings: 0 },
  merging: { state: 'running', since: null, reason: null }, merges: [], routine: { n: 4, cap: 5, branches: [] }, nonBotWork: [], ...over });

// Feature 026 (FR-040): the premise changed from one line to at most four: the header, the two always-present
// sections, and the trailer the next report reads its trend from.
test('buildReport: all clear is a header line, the two always-present sections and the trailer', () => {
  const r = buildReport(facts(), NOW);
  assert.equal(r.healthy, true);
  assert.deepEqual(r.body.split('\n'), [
    `${MARKER} ✅ 2026-11-25 healthy: dashboard 0 problems · 1 bot branches active · 1/6 open PRs, none blocked · lock file unaided · merging running, 0 merged · routine 4/5 · waiting 3 (−2)`,
    'Ignored for who posted them this week: none',
    'Bot pull requests carrying non-bot work: none',
    '<!-- renovate-health: waiting=3 routine=4 -->',
  ]);
});
test('buildReport: without a lock-file verdict the healthy line says "not checked"', () => {
  assert.match(buildReport(facts({ lockfile: null }), NOW).body.split('\n')[0], /lock file not checked · /);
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

// Feature 026, Story 11: the digest record the bot keeps on its data branch.
const digestEntry = (c, daysAgo) => { const at = new Date(NOW - daysAgo * 86_400_000).toISOString().slice(0, 19); return { version: at.replace(/\D/g, ''), digest: `sha256:${c.repeat(64)}`, releaseTimestamp: `${at}Z` }; };
const RECORD = { image: 'node:26-bookworm', history: [], releases: [digestEntry('a', 12), digestEntry('b', 4), digestEntry('c', 2)] };
const RUNS = { runs: Array.from({ length: 28 }, (_, i) => ({ at: new Date(NOW - i * 6 * 3600e3).toISOString(), errors: [] })) };
const PINS = [{ path: 'Dockerfile', line: 2, name: 'node', tag: '26-bookworm', image: 'node:26-bookworm', digest: `sha256:${'a'.repeat(64)}`, stamp: '20261113083000' }];

function world({ tracking = TRACKING, failOn = null, tasks = [], issues, ledger = [], prComments = [], reports = [comment(9)], advisory = 'success', record = RECORD, runs = RUNS, openPrs, allPrs = [] } = {}) {
  const posts = [];
  const list = (rows) => ({ body: rows, total: rows.length });
  const routes = {
    'GET /issues?state=all': list(issues ?? (tracking ? [DASHBOARD, tracking] : [DASHBOARD])),
    'GET /issues/70/comments': { body: ledger },
    'GET /issues/5/comments': { body: prComments },
    'GET /issues/172/comments': { body: [] },
    'GET /issues/70': { body: { number: 70, state: 'open', labels: [] } },
    'GET /commits?sha=main': { body: advisory ? [{ sha: 'c'.repeat(40) }] : [] },
    [`GET /commits/${'c'.repeat(40)}/status`]: { body: { statuses: [{ context: 'dependency-advisories', status: advisory, description: 'findings=0: no un-allowlisted advisory on main' }] } },
    'GET /branches': list([{ name: 'renovate/a', commit: { id: 'a'.repeat(40) } }, { name: 'feature-x', commit: { id: 'b'.repeat(40) } }]),
    'GET /pulls?state=open': list(openPrs ?? [{ number: 5, title: 'bump a', head: { ref: 'renovate/a', sha: 'a'.repeat(40) } }]),
    'GET /pulls?state=all': list(allPrs),
    'GET /branch_protections': { body: [{ rule_name: 'main', branch_name: 'main', enable_status_check: true, status_check_contexts: ['guardrails / guardrails (pull_request)'] }] },
    [`GET /commits/${'a'.repeat(40)}/status`]: { body: { statuses: [{ context: 'guardrails / guardrails (pull_request)', status: 'success', created_at: NOW.toISOString() }] } },
    'GET /labels': list([{ id: 3, name: 'status/bot-managed' }]),
    'GET /issues/66/comments': { body: reports },
    'GET /raw/records/node/26-bookworm.json?ref=renovate-digest-record': { body: record },
    'GET /raw/records/_runs.json?ref=renovate-digest-record': { body: runs },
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
const deps = (w) => ({ env: ENV, fetch: w.fetch, git: w.git, now: NOW, config: { prConcurrentLimit: 6 }, policy: POLICY, pins: PINS, log: () => {}, error: () => {} });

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
  assert.match(body, /^Ignored for who posted them this week: 3 — /m);
  for (const link of ['https://forge.example/issues/70#c-1', 'https://forge.example/pulls/5#c-2', 'https://forge.example/issues/66#issuecomment-3']) assert.ok(body.includes(link), body);
});

test('health main: a merge\'s main-run record carries its combined state into the report', async () => {
  const at = NOW.toISOString();
  const merged = formatRecord('merged', { pr: 11, branch: 'renovate/x', head: 'a'.repeat(40), updates: 'u', merge: 'b'.repeat(40), run: 'r' });
  const mainRun = formatRecord('main-run', { merge: 'b'.repeat(40), outcome: 'passed', combined: 'failure', run: 'r' });
  const w = world({ ledger: [{ body: merged, user: { login: 'merger' }, created_at: at }, { body: mainRun, user: { login: 'merger' }, created_at: at }] });
  await main([], deps(w));
  const body = w.posts.find((p) => p.path === '/issues/66/comments').body.body;
  assert.match(body, /1 merged \(all main runs passed; 1 left main not green\)|main run passed, but main is not green/, body);
});

// ── feature 026 (T079, US10): the week's story (contracts/weekly-report.md) ─────────────────────────

describe('week story', () => {
  const lines = (over) => buildReport(facts(over), NOW).body.split('\n');
  const findingsOf = (over) => lines(over).filter((l) => l.startsWith('- '));

  test('US8-AC5: ignored records are listed with their links on the always-present line; none says none', () => {
    const ignored = [{ source: 'ledger', kind: 'merged', author: 'mallory', url: 'https://forge.example/i/1#c-1' }, { source: 'ci-digest', kind: 'sast', author: 'mallory', url: 'https://forge.example/p/5#c-2', pr: 5 }];
    assert.ok(lines({ ignored }).includes('Ignored for who posted them this week: 2 — https://forge.example/i/1#c-1, https://forge.example/p/5#c-2'));
    assert.ok(lines({}).includes('Ignored for who posted them this week: none'));
  });

  test('US10-AC1: a shared failure is the first finding, naming the context', () => {
    const f = findingsOf({ shared: [{ context: 'guardrails/sast', prs: [11, 12, 13, 14, 15], since: '2026-11-23T10:00:00Z' }], openBotPrs: 6, problems: ['WARN: x'] });
    assert.equal(f[0], '- shared failure: 5 of 6 bot PRs fail guardrails/sast (since 2026-11-23)');
  });

  test('US10-AC2: the waiting count with +k, −k or =, from the prior trusted trailer, or no previous report', () => {
    const shared = [{ context: 'guardrails/sast', prs: [1, 2], since: null }];
    assert.ok(findingsOf({ shared, waiting: 7, previousWaiting: { value: 5, date: '2026-11-18' } }).includes('- waiting: 7 updates (+2 since 2026-11-18)'));
    assert.ok(findingsOf({ shared, waiting: 3, previousWaiting: { value: 5, date: '2026-11-18' } }).includes('- waiting: 3 updates (−2 since 2026-11-18)'));
    assert.ok(findingsOf({ shared, waiting: 5, previousWaiting: { value: 5, date: '2026-11-18' } }).includes('- waiting: 5 updates (= since 2026-11-18)'));
    assert.ok(findingsOf({ shared, waiting: 5, previousWaiting: null }).includes('- waiting: 5 updates (no previous report)'));
    assert.match(lines({ previousWaiting: null })[0], /waiting 3 \(no previous report\)$/);
  });

  test('US6-AC6: the advisory check reads passed, failed (n findings) or not available, and is never a pass when absent', () => {
    assert.ok(findingsOf({ advisory: { state: 'failure', findings: 3 } }).includes('- advisory check before the window: failed (3 findings)'));
    for (const advisory of [{ state: null }, { state: 'error' }, null]) {
      const r = buildReport(facts({ advisory }), NOW);
      assert.equal(r.healthy, false, JSON.stringify(advisory));
      assert.ok(r.body.includes('- advisory check before the window: not available'), r.body);
    }
    const bad = findingsOf({ advisory: { state: 'failure', findings: 1 } });
    assert.ok(findingsOf({ advisory: { state: 'failure', findings: 1 }, problems: [] }).length >= 1);
    assert.ok(lines({ shared: [{ context: 'c', prs: [1, 2], since: null }] }).includes('- advisory check before the window: passed'), 'a findings week shows the pass too');
    assert.ok(bad.length);
  });

  test('US10-AC3: automatic merges are listed with their main run outcome', () => {
    const merges = [{ pr: 11, id: 'patch-and-minor', mainRun: 'passed' }, { pr: 12, id: 'pin-group', mainRun: 'failed' }];
    const f = findingsOf({ merges, merging: { state: 'stopped', since: '2026-11-23T08:30:00Z', reason: 'main-failed' } });
    assert.ok(f.includes('- merged #11 patch-and-minor → main run passed'), f.join('\n'));
    assert.ok(f.includes('- merged #12 pin-group → main run failed'), f.join('\n'));
    assert.match(lines({ merges: [{ pr: 11, id: 'x', mainRun: 'passed' }] })[0], /merging running, 1 merged \(all main runs passed\)/);
    assert.match(lines({ merges: [{ pr: 11, id: 'x', mainRun: 'passed' }, { pr: 12, id: 'y', mainRun: 'pending' }] })[0], /merging running, 2 merged \(1 passed, 1 pending\)/);
  });

  test('a main run that passed its required checks but left main red says so: "passed" is not "green"', () => {
    const merges = [{ pr: 11, id: 'uv', mainRun: 'passed', combined: 'failure' }, { pr: 12, id: 'nx', mainRun: 'passed', combined: 'pending' }, { pr: 13, id: 'pnpm', mainRun: 'passed', combined: 'success' }, { pr: 14, id: 'old', mainRun: 'passed' }];
    const f = findingsOf({ merges, merging: { state: 'stopped', since: '2026-11-23T08:30:00Z', reason: 'main-failed' } });
    assert.ok(f.includes('- merged #11 uv → main run passed, but main is not green (an optional check failed)'), f.join('\n'));
    assert.ok(f.includes('- merged #12 nx → main run passed, optional checks still running'), f.join('\n'));
    assert.ok(f.includes('- merged #13 pnpm → main run passed, main green'), f.join('\n'));
    assert.ok(f.includes('- merged #14 old → main run passed'), 'a record from before the field existed reads as before');
    assert.match(lines({ merges: [{ pr: 11, id: 'x', mainRun: 'passed', combined: 'failure' }, { pr: 12, id: 'y', mainRun: 'passed', combined: 'success' }] })[0],
      /merging running, 2 merged \(all main runs passed; 1 left main not green\)/);
  });

  test('US10-AC4: a paused or stopped state is shown with its duration and reason', () => {
    assert.ok(findingsOf({ merging: { state: 'paused', since: '2026-11-22T08:30:00Z', reason: 'label' } }).includes('- merging paused for 3d (label)'));
    assert.ok(findingsOf({ merging: { state: 'stopped', since: '2026-11-25T02:30:00Z', reason: 'main-failed' } }).includes('- merging stopped for 6h (main-failed)'));
    assert.ok(findingsOf({ merging: { state: 'off', since: null, reason: 'the ledger issue is closed' } }).includes('- merging off (the ledger issue is closed)'));
    assert.equal(buildReport(facts({ merging: { state: 'waiting', since: null, reason: null } }), NOW).healthy, true, 'waiting for a main run is a healthy state');
  });

  test('US4-AC8: routine n/cap, with exceeded when over', () => {
    assert.match(lines({})[0], /routine 4\/5/);
    const f = findingsOf({ routine: { n: 6, cap: 5, branches: ['renovate/a', 'renovate/b'] } });
    assert.ok(f.some((l) => /^- routine 6\/5 · exceeded: 1 more than the cap/.test(l)), f.join('\n'));
  });

  test('US10-AC5: bot PRs carrying non-bot work are listed; none says none; neither makes the week unhealthy', () => {
    const r = buildReport(facts({ nonBotWork: [12, 14] }), NOW);
    assert.equal(r.healthy, true);
    assert.ok(r.body.split('\n').includes('Bot pull requests carrying non-bot work: #12, #14'));
  });

  test('US10-AC6: a healthy week is 4 lines or fewer; a findings week keeps both sections and the trailer', () => {
    assert.ok(lines({}).length <= 4);
    const busy = lines({ shared: [{ context: 'c', prs: [1, 2], since: null }], waiting: 9, routine: { n: 2, cap: 5, branches: [] } });
    assert.ok(busy.includes('Ignored for who posted them this week: none'));
    assert.ok(busy.includes('Bot pull requests carrying non-bot work: none'));
    assert.equal(busy.at(-1), '<!-- renovate-health: waiting=9 routine=2 -->');
  });

  test('the findings come in the contract\'s order', () => {
    const f = findingsOf({
      shared: [{ context: 'c', prs: [1, 2], since: null }], advisory: { state: 'failure', findings: 2 },
      merging: { state: 'stopped', since: '2026-11-25T02:30:00Z', reason: 'main-failed' }, merges: [{ pr: 12, id: 'x', mainRun: 'failed' }],
      routine: { n: 6, cap: 5, branches: [] }, problems: ['WARN: p'], lockfile: { state: 'starved', ok: false, line: 'lock file starved: x' },
    });
    const at = (re) => f.findIndex((l) => re.test(l));
    const order = [/shared failure/, /^- waiting:/, /advisory check/, /merging stopped/, /merged #12/, /routine 6\/5/, /dashboard problem/, /lock file starved/].map(at);
    assert.ok(order.every((i) => i >= 0), JSON.stringify(order));
    assert.deepEqual(order, [...order].sort((a, b) => a - b));
  });

  test('the existing lock file starved finding is still produced (FR-017)', () => {
    assert.ok(findingsOf({ lockfile: { state: 'starved', ok: false, line: 'lock file starved: 3 windows' } }).includes('- lock file starved: 3 windows'));
  });

  test('main (T080): the trend is read from the prior TRUSTED report\'s trailer; a forged trailer is ignored', async () => {
    const trusted = comment(7, `${MARKER} ✅ x\n<!-- renovate-health: waiting=1 routine=3 -->`);
    const forged = comment(2, `${MARKER} ✅ forged\n<!-- renovate-health: waiting=40 routine=3 -->`, 'mallory');
    const w = world({ reports: [trusted, forged], advisory: null });
    await main([], deps(w));
    const body = w.posts.find((p) => p.path === '/issues/66/comments').body.body;
    // The world's dashboard has no waiting section (0 waiting), and no advisory status (so a findings week).
    assert.ok(body.includes('- waiting: 0 updates (−1 since 2026-11-18)'), body);
    assert.ok(body.includes('- advisory check before the window: not available'), body);
    assert.match(body, /\n<!-- renovate-health: waiting=0 routine=0 -->$/);
  });
});

// ── Feature 026, Story 11, scenario 6: the digest record in the report ──────────────────────────────────────────
const posted = async (over) => { const w = world(over); assert.equal(await main([], deps(w)), 0); return w.posts.find((p) => p.path === '/issues/66/comments').body.body; };

test('health main: a healthy week names each base image\'s pin, newest and matured digest ages, within four lines', async () => {
  const body = await posted();
  assert.match(body, /healthy: .* · node:26-bookworm pinned 12d old, newest recorded 2d, newest past the cooling-off 4d/);
  assert.equal(body.split('\n').length, 4);
});
test('health main: a failed recorder run and a missed day are findings, beside the image line', async () => {
  const runs = { runs: [{ at: NOW.toISOString(), errors: [{ image: 'node:26-bookworm', message: 'hub 503' }] }, ...RUNS.runs.slice(8)] };
  const body = await posted({ runs });
  assert.match(body, /- digest record: .*1 run.*hub 503/);
  assert.match(body, /- digest record: no run for 48h/);
  assert.match(body, /- node:26-bookworm pinned 12d old/);
});
test('health main: a record that cannot be read is a finding, never a hidden pass or a failed report', async () => {
  const body = await posted({ failOn: '/raw/' });
  assert.match(body, /- digest record: unreadable .*500/);
  assert.doesNotMatch(body, /✅/);
});
test('health main: with no digest pin there is nothing to say about the record', async () => {
  const w = world({ failOn: '/raw/' });
  assert.equal(await main([], { ...deps(w), pins: [] }), 0);
  assert.doesNotMatch(w.posts.at(-1).body.body, /digest record/);
});

// ── feature 026 amendment 2026-12-24 (FR-058, FR-059, items #175 and #176): the window's own PRs ───────────────────

describe('the window\'s routine PRs (FR-058, FR-059)', () => {
  // NOW is Wednesday 2026-11-25 08:30Z; the window is that day's 05:00–06:00.
  const CFG = { prConcurrentLimit: 6, timezone: 'UTC', schedule: ['* 5 * * 3'], lockFileMaintenance: { schedule: ['* 5 * * 3'] } };
  const IDS = ['pin-group', 'node-toolchain', 'nx', 'uv', 'patch-and-minor', 'lock-file-maintenance'];
  const RPOLICY = { ...POLICY, routineCap: 5, eligible: [{ id: 'security', branchPattern: '^renovate/.+-vulnerability$', author: 'dependencyBot' },
    ...IDS.map((id) => ({ id, branch: `renovate/${id}`, author: 'dependencyBot' }))] };
  const pr = (number, id, { at = '2026-11-25T05:02:00Z', author = 'bot', state = 'closed', merged = true } = {}) => ({
    number, title: id, state, merged, created_at: at, user: { login: author }, head: { ref: `renovate/${id}`, sha: 'a'.repeat(40) },
  });
  const report = async (w, argv = []) => {
    const errs = [];
    assert.equal(await main(argv, { ...deps(w), config: CFG, policy: RPOLICY, error: (m) => errs.push(m) }), 0, errs.join("\n"));
    return w.posts.find((p) => p.path === '/issues/66/comments').body.body;
  };

  test('FR-058: the count includes the window\'s PRs that have already merged, and over the cap is a finding', async () => {
    const all = IDS.map((id, i) => pr(167 + i, id));
    const body = await report(world({ openPrs: [], allPrs: all }));
    assert.match(body, /^- routine 6\/5 · exceeded: 1 more than the cap; opened: #167, #168, #169, #170, #171, #172$/m, body);
    assert.match(body, /<!-- renovate-health: waiting=\d+ routine=6 -->/);
  });

  test('FR-058: every PR the bot opened in the window counts, its own update too, but not a security fix', async () => {
    // 2026-12-23: Renovate's self-update #171 took one of the window's slots, so the window opened 6 against the cap of 5.
    const all = [pr(170, 'uv'), pr(171, 'renovate-44.x', { state: 'open', merged: false }), pr(173, 'undici-vulnerability')];
    const body = await report(world({ openPrs: [], allPrs: all }));
    assert.match(body, /routine 2\/5/, body);
  });

  test('FR-058: a merged PR whose branch was deleted still counts: the forge keeps its branch only in head.label', async () => {
    // Measured 2026-12-24 on #172: head.ref "refs/pull/172/head", head.label "renovate/lock-file-maintenance".
    const gone = { ...pr(172, 'lock-file-maintenance'), head: { ref: 'refs/pull/172/head', label: 'renovate/lock-file-maintenance', sha: 'a'.repeat(40) } };
    const body = await report(world({ openPrs: [], allPrs: [pr(170, 'uv'), gone] }));
    assert.match(body, /routine 2\/5/, body);
  });

  test('FR-058: a person\'s PR on a routine branch, and a PR from before the window, are not counted', async () => {
    const all = [pr(170, 'uv'), pr(178, 'nx', { author: 'jumbleknot' }), pr(160, 'pin-group', { at: '2026-11-18T05:02:00Z' })];
    const body = await report(world({ openPrs: [], allPrs: all }));
    assert.match(body, /routine 1\/5/, body);
  });

  test('FR-059: an open, unblocked PR the window opened is named as still draining', async () => {
    const open = pr(172, 'lock-file-maintenance', { state: 'open', merged: false });
    const body = await report(world({ openPrs: [open], allPrs: [pr(170, 'uv'), open] }));
    assert.match(body, /still draining: #172 lock-file-maintenance/, body);
  });

  test('FR-059: the lock file is not starved while its PR is still draining', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'health-'));
    const verdict = join(dir, 'lock.json');
    writeFileSync(verdict, JSON.stringify({ ok: false, state: 'starved', line: 'lock file starved: pr-limit-reached' }));
    const open = pr(172, 'lock-file-maintenance', { state: 'open', merged: false });
    const body = await report(world({ openPrs: [open], allPrs: [open] }), ['--lockfile-verdict', verdict]);
    assert.doesNotMatch(body, /lock file starved/, body);
    assert.match(body, /lock file draining \(#172\)/, body);
    rmSync(dir, { recursive: true, force: true });
  });
});
