// security-heal.mjs (ADR-0007): the scheduled audit of main that fixes what is mechanical and opens a
// self-merging PR. Every effect is injected, so the whole run is driven here with no network or git.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadAllowlist } from '../check-sast-findings.mjs';
import {
  openAdvisories, mergeOverrides, planFloors, prBody, heal, publish, reportHuman, publishVerdict, forge, HEAL_BRANCH, advisoryItemTitle,
} from '../security-heal.mjs';

const NOW = new Date('2026-12-06T01:00:00Z');
const NO_ALLOWLIST = [];

const made = [];
after(() => made.forEach((d) => rmSync(d, { recursive: true, force: true })));
const tempDir = (prefix) => { const d = mkdtempSync(join(tmpdir(), prefix)); made.push(d); return d; };

function adv({ name, versions, range, patched, ghsa, severity = 'high' }) {
  return { module_name: name, vulnerable_versions: range, patched_versions: patched, github_advisory_id: ghsa, severity, title: 't',
    findings: versions.map((version) => ({ version, paths: ['.>x'] })) };
}
const CROSS_SPAWN = adv({ name: 'cross-spawn', versions: ['7.0.6'], range: '<7.0.7', patched: '>=7.0.7', ghsa: 'GHSA-ghv9-86vm-4v8m' });
const MINIMATCH = adv({ name: 'minimatch', versions: ['11.0.8'], range: '>=11.0.6 <11.0.10', patched: '>=11.0.10', ghsa: 'GHSA-3924-r96c-gp9w', severity: 'low' });
const NO_FIX = adv({ name: 'old', versions: ['2.5.0'], range: '<3.0.0', patched: '>=3.0.0', ghsa: 'GHSA-xxxx-xxxx-xxxx' });
const natives = (...advs) => ({ 'pnpm-lock.yaml': { advisories: Object.fromEntries(advs.map((a, i) => [String(i + 1), a])) } });

const WORKSPACE = [
  'packages:', "  - 'packages/*'", '',
  '# header comment', 'overrides:',
  '  # GHSA-ph9p-34f9-6g65 (high): tmp before 0.2.6.',
  "  'tmp@<0.2.6': '>=0.2.6 <1'",
  '  # GHSA-3924-r96c-gp9w (low): minimatch 11.0.6 to 11.0.9.',
  "  'minimatch@>=11.0.6 <11.0.10': '>=11.0.10 <12'",
  '', 'allowBuilds:', '  esbuild: true', '',
].join('\n');

// ── what is vulnerable ──────────────────────────────────────────────────────────────────────────────

test('openAdvisories: one row per (package, resolved version, advisory), allowlisted ones dropped', () => {
  const rows = openAdvisories(natives(CROSS_SPAWN, MINIMATCH), NO_ALLOWLIST, '2026-12-06');
  assert.deepEqual(rows.map((r) => `${r.location} ${r.id}`), ['cross-spawn@7.0.6 GHSA-ghv9-86vm-4v8m', 'minimatch@11.0.8 GHSA-3924-r96c-gp9w']);
  const file = join(tempDir('heal-allow-'), 'allowlist.yaml');
  writeFileSync(file, ['- scanner: "pnpm-audit"', '  id: "GHSA-ghv9-86vm-4v8m"', '  locationPattern: "^cross-spawn@7\\\\.0\\\\.6$"',
    '  justification: "test"', '  addedBy: "test"', '  expiry: "2099-01-01"', ''].join('\n'));
  const allow = loadAllowlist(file);
  assert.deepEqual(openAdvisories(natives(CROSS_SPAWN), allow, '2026-12-06'), [], 'an operator acceptance is never healed over');
});

// ── the override edit ───────────────────────────────────────────────────────────────────────────────

test('mergeOverrides: a new package is appended inside the block, with its comment, and nothing else moves', () => {
  const out = mergeOverrides(WORKSPACE, [{ key: 'cross-spawn@>=7.0.0 <7.0.7', value: '>=7.0.7 <8', note: 'GHSA-ghv9 (high): cross-spawn.' }]);
  const lines = out.split('\n');
  const at = lines.indexOf("  'cross-spawn@>=7.0.0 <7.0.7': '>=7.0.7 <8'");
  assert.ok(at > lines.indexOf("  'minimatch@>=11.0.6 <11.0.10': '>=11.0.10 <12'"), 'after the existing entries');
  assert.ok(at < lines.indexOf('allowBuilds:'), 'still inside overrides:');
  assert.equal(lines[at - 1], '  # GHSA-ghv9 (high): cross-spawn.');
  assert.equal(out.replace(/\n {2}# GHSA-ghv9[^\n]*\n[^\n]*cross-spawn[^\n]*/, ''), WORKSPACE, 'only two lines were added');
});

test('mergeOverrides: the same package and major RAISES the existing floor, both halves, widening the key', () => {
  const out = mergeOverrides(WORKSPACE, [{ key: 'minimatch@>=11.0.10 <11.0.13', value: '>=11.0.13 <12', note: 'GHSA-next (high): minimatch.' }]);
  assert.match(out, /'minimatch@>=11\.0\.6 <11\.0\.13': '>=11\.0\.13 <12'/);
  assert.doesNotMatch(out, /<11\.0\.10'/, 'the old pair is gone, not left beside the new one');
  assert.match(out, /# GHSA-3924-r96c-gp9w \(low\)[^\n]*\n {2}# GHSA-next/, 'the old comment is kept above the new one');
});

test('mergeOverrides: a bare-key override stays bare when raised (major 0, no lower bound)', () => {
  const out = mergeOverrides(WORKSPACE, [{ key: 'tmp@<0.2.9', value: '>=0.2.9 <1', note: 'n' }]);
  assert.match(out, /'tmp@<0\.2\.9': '>=0\.2\.9 <1'/);
});

test('mergeOverrides: a different major of the same package is a separate entry', () => {
  const out = mergeOverrides(WORKSPACE, [{ key: 'minimatch@>=10.0.0 <10.2.1', value: '>=10.2.1 <11', note: 'n' }]);
  assert.match(out, /'minimatch@>=11\.0\.6 <11\.0\.10': '>=11\.0\.10 <12'/);
  assert.match(out, /'minimatch@>=10\.0\.0 <10\.2\.1': '>=10\.2\.1 <11'/);
});

test('mergeOverrides: refuses a workspace file with no overrides: block (never invents one)', () => {
  assert.throws(() => mergeOverrides('packages: []\n', [{ key: 'a@<1.0.1', value: '>=1.0.1 <2', note: 'n' }]), /no top-level overrides/);
});

test('planFloors: one floor per package and major (the highest), and the unfixable named with a reason', () => {
  const rows = openAdvisories(natives(MINIMATCH,
    adv({ name: 'minimatch', versions: ['11.0.8'], range: '>=11.0.0 <11.0.12', patched: '>=11.0.12', ghsa: 'GHSA-high-er' }), NO_FIX), NO_ALLOWLIST, '2026-12-06');
  const { floors, unfixable } = planFloors(rows, '2026-12-06');
  assert.equal(floors.length, 1);
  assert.equal(floors[0].value, '>=11.0.12 <12');
  assert.match(floors[0].note, /GHSA-3924-r96c-gp9w \(low\), GHSA-high-er \(high\): minimatch\. Floor set by security-heal on 2026-12-06/);
  assert.deepEqual(unfixable.map((u) => [u.name, u.reason]), [['old', 'no fixed release in major 2']]);
});

test('planFloors: a nested workspace lockfile is reported, never guessed at', () => {
  const rows = openAdvisories({ 'tools/x/pnpm-lock.yaml': natives(CROSS_SPAWN)['pnpm-lock.yaml'] }, NO_ALLOWLIST, '2026-12-06');
  assert.match(planFloors(rows, '2026-12-06').unfixable[0].reason, /only the root workspace lockfile/);
});

test('prBody: names each lever and says how to stop the merge', () => {
  const body = prBody({ refreshed: [{ name: 'cross-spawn', version: '7.0.6', id: 'GHSA-a', severity: 'high' }],
    floored: [{ key: 'm@<2.0.1', value: '>=2.0.1 <3', note: 'GHSA-b (low): m.' }], runUrl: 'RUN' });
  assert.match(body, /In-range lockfile refresh[\s\S]*cross-spawn` 7\.0\.6: GHSA-a/);
  assert.match(body, /Override floors[\s\S]*'m@<2\.0\.1': '>=2\.0\.1 <3'/);
  assert.match(body, /Close it to stop that/);
  assert.match(body, /Run: RUN/);
});

// Feature 026 (T022, US1-AC1): the dependency auto-merge controller merges the heal PR under the policy's
// `security-heal` entry, which requires this trailer as the PR's footer (preCheck "footer"). Forgejo's native
// auto-merge is retired, so the body no longer claims it.
test('prBody: ends with the <!-- security-heal --> trailer, and says the controller merges it, not Forgejo auto-merge', () => {
  const body = prBody({ refreshed: [{ name: 'cross-spawn', version: '7.0.6', id: 'GHSA-a', severity: 'high' }], floored: [], runUrl: 'RUN' });
  assert.ok(body.trimEnd().endsWith('<!-- security-heal -->'), body);
  assert.doesNotMatch(body, /Forgejo auto-merge/);
  assert.match(body, /dependency-automerge-policy\.json/);
});

// ── the run, driven through fakes ───────────────────────────────────────────────────────────────────

/** A fake world: `audits` is the sequence of scan results; every effect is recorded. */
function world({ audits, changed = true, apply = true }) {
  const calls = [];
  let i = 0;
  let workspace = WORKSPACE;
  return {
    calls,
    get workspace() { return workspace; },
    deps: {
      apply, now: NOW, allowlist: NO_ALLOWLIST, log: () => {}, error: () => {}, runUrl: 'RUN',
      scan: () => { calls.push('scan'); return audits[Math.min(i++, audits.length - 1)]; },
      update: (names) => calls.push(`update ${names.join(' ')}`),
      install: () => calls.push('install'),
      readWorkspace: () => workspace,
      writeWorkspace: (t) => { workspace = t; calls.push('write'); },
      changed: () => changed,
      publish: async ({ title }) => { calls.push(`publish ${title}`); return { pr: 7 }; },
      reportHuman: async (rows) => calls.push(`human ${rows.map((r) => r.name).join(' ')}`),
      closeStale: async () => calls.push('closeStale'),
    },
  };
}

test('heal: a clean main does nothing but close a stale heal PR, and passes', async () => {
  const w = world({ audits: [natives()] });
  const r = await heal(w.deps);
  assert.equal(r.code, 0);
  assert.match(r.verdict, /✅ main is clean/);
  assert.deepEqual(w.calls, ['scan', 'closeStale']);
});

test('heal: the cross-spawn case — an in-range refresh clears it, no floor is written, a PR opens', async () => {
  const w = world({ audits: [natives(CROSS_SPAWN), natives()] });
  const r = await heal(w.deps);
  assert.equal(r.code, 0, r.verdict);
  assert.deepEqual(w.calls, ['scan', 'update cross-spawn', 'scan', 'publish fix(deps): security heal: GHSA-ghv9-86vm-4v8m']);
  assert.equal(w.workspace, WORKSPACE, 'no override when the refresh was enough');
  assert.match(r.verdict, /✅ 1 finding\(s\) fixed; fix PR #7 opened/);
});

test('heal: the minimatch case — the refresh cannot reach it, so a same-major floor is written and verified', async () => {
  const pinned = adv({ name: 'minimatch', versions: ['11.0.10'], range: '>=11.0.10 <11.0.13', patched: '>=11.0.13', ghsa: 'GHSA-next' });
  const w = world({ audits: [natives(pinned), natives(pinned), natives()] });
  const r = await heal(w.deps);
  assert.equal(r.code, 0, r.verdict);
  assert.deepEqual(w.calls.slice(0, 6), ['scan', 'update minimatch', 'scan', 'write', 'install', 'scan']);
  assert.match(w.workspace, /'minimatch@>=11\.0\.6 <11\.0\.13': '>=11\.0\.13 <12'/);
});

test('heal: what no lever can fix goes to a human and fails the run, while the fixable part still ships', async () => {
  const w = world({ audits: [natives(CROSS_SPAWN, NO_FIX), natives(NO_FIX)] });
  const r = await heal(w.deps);
  assert.equal(r.code, 1);
  assert.match(r.verdict, /❌ 1 advisory finding\(s\) need a human; fix PR #7 opened[^:]*: old@2\.5\.0 GHSA-xxxx-xxxx-xxxx/);
  assert.ok(w.calls.includes('human old'));
  assert.ok(w.calls.some((c) => c.startsWith('publish')), 'cross-spawn is still fixed');
});

test('heal: a floor that did not clear the audit is NOT claimed as fixed', async () => {
  const w = world({ audits: [natives(MINIMATCH)] });
  const r = await heal(w.deps);
  assert.equal(r.code, 1);
  assert.match(r.verdict, /need a human/);
  assert.ok(w.calls.includes('human minimatch'));
});

test('heal: a dry run makes the fix locally but publishes, reports and closes nothing', async () => {
  const w = world({ audits: [natives(CROSS_SPAWN, NO_FIX), natives(NO_FIX)], apply: false });
  const r = await heal(w.deps);
  assert.equal(r.code, 1);
  assert.match(r.verdict, /dry run: fix made in the working tree, nothing pushed/);
  assert.ok(!w.calls.some((c) => /^(publish|human|closeStale)/.test(c)), w.calls.join(', '));
});

test('heal: fixes that changed no tracked file fail loudly instead of reporting success', async () => {
  const w = world({ audits: [natives(CROSS_SPAWN), natives()], changed: false });
  const r = await heal(w.deps);
  assert.equal(r.code, 1);
  assert.match(r.verdict, /changed no tracked file/);
});

// ── publishing ──────────────────────────────────────────────────────────────────────────────────────

function fakeApi({ open = null, merge = { ok: true, status: 200 }, issues = [], commits = null, self = undefined } = {}) {
  const calls = [];
  const created = [];
  return {
    calls,
    openHealPr: async () => { calls.push('list'); return open; },
    self: async () => { calls.push('self'); return self === undefined ? { login: HEALER, email: 'heal-bot@example.test' } : self; },
    prCommits: async (n) => { calls.push(`commits #${n}`); return commits ?? [{ sha: 'a'.repeat(40), author: HEALER, committer: HEALER }]; },
    createPr: async (title) => { calls.push(`create ${title}`); return { number: 9 }; },
    updatePr: async (n, patch) => { calls.push(`update #${n} ${Object.keys(patch).join(',')}`); },
    scheduleMerge: async (n) => { calls.push(`merge #${n}`); return merge; },
    openIssues: async () => { calls.push('openIssues'); return issues; },
    labels: async () => [{ id: 1, name: 'type/bug' }, { id: 2, name: 'priority/p1' }, { id: 3, name: 'type/feature' }],
    createIssue: async (title, body, labels) => { calls.push(`createIssue ${title} [${labels.join(',')}]`); created.push({ title, body, labels }); return { number: 30 + created.length }; },
    created,
  };
}
const HEALER = (await import('../lib/automerge-policy.mjs')).loadPolicy().accounts.securityHeal;
const ENV = { SECURITY_HEAL_TOKEN: 'secret-token', CI_DIGEST_TOKEN: 'digest', GITHUB_SERVER_URL: 'https://forge.example', GITHUB_REPOSITORY: 'o/r' };

test('publish: commits on the heal branch as the bot, pushes with the token OUT of argv, opens the PR, and schedules NO merge', async () => {
  const git = [];
  const pushed = [];
  const api = fakeApi();
  const r = await publish({ title: 'T', body: 'B' }, { env: ENV, api, git: (cmd, args) => git.push([cmd, ...args].join(' ')), push: (t) => pushed.push(t), log: () => {} });
  assert.equal(r.pr, 9);
  assert.equal(git[0], `git checkout -B ${HEAL_BRANCH}`);
  assert.ok(git.every((c) => !c.includes('secret-token')), 'the token never reaches a git argv');
  assert.deepEqual(pushed, ['secret-token']);
  assert.deepEqual(api.calls, ['list', 'self', 'create T'], 'feature 026: no merge_when_checks_succeed call; the controller merges');
});

// First live window (2026-12-16): the heal committed as `<account>@noreply.invalid`, an address no forge account owns,
// so the forge linked no login, and the controller and the heal itself both read the heal's own commit as a person's:
// PR #152 was labelled non-bot work and the heal left it alone for ever. The commit now carries the email the forge
// holds for the heal account (GET /user with its own token), so the forge links it to that login.
test('publish: the heal commit is authored by the policy\'s accounts.securityHeal, with the email the forge holds for it (T041)', async () => {
  const { loadPolicy } = await import('../lib/automerge-policy.mjs');
  const who = loadPolicy().accounts.securityHeal;
  const git = [];
  await publish({ title: 'T', body: 'B' }, { env: ENV, api: fakeApi(), git: (cmd, args) => git.push([cmd, ...args].join(' ')), push: () => {}, log: () => {} });
  const commit = git.find((c) => c.includes(' commit '));
  assert.ok(commit.includes(`user.name=${who}`) && commit.includes('user.email=heal-bot@example.test'), commit);
  assert.doesNotMatch(commit, /noreply\.invalid/, 'an address no account owns is a commit the forge links to nobody');
});

test('publish: a token that is not the heal account\'s, or an account with no email, stops before any git effect', async () => {
  for (const self of [{ login: 'someone-else', email: 'x@example.test' }, { login: HEALER, email: '' }, null]) {
    const git = [];
    const pushed = [];
    await assert.rejects(
      publish({ title: 'T', body: 'B' }, { env: ENV, api: fakeApi({ self }), git: (...a) => git.push(a), push: (t) => pushed.push(t), log: () => {} }),
      /commit identity/, JSON.stringify(self));
    assert.deepEqual([git, pushed], [[], []], JSON.stringify(self));
  }
});

test('publish: an open heal PR is updated, not duplicated, and no merge is scheduled on it', async () => {
  const api = fakeApi({ open: { number: 4 }, merge: { ok: false, status: 409 } });
  const r = await publish({ title: 'T', body: 'B' }, { env: ENV, api, git: () => {}, push: () => {}, log: () => {} });
  assert.equal(r.pr, 4);
  assert.deepEqual(api.calls, ['list', 'commits #4', 'self', 'update #4 title,body']);
});

// Feature 026 (T068, US7-AC2, research R10): a person's commit on security-heal/sca is never force-pushed over.
test('publish: an open heal PR carrying a non-bot commit is left alone: no commit, no push, no update', async () => {
  const git = [];
  const pushed = [];
  const api = fakeApi({ open: { number: 4 }, commits: [{ sha: 'a'.repeat(40), author: HEALER, committer: HEALER }, { sha: 'b'.repeat(40), author: 'a-person', committer: 'a-person' }] });
  const r = await publish({ title: 'T', body: 'B' }, { env: ENV, api, git: (cmd, args) => git.push([cmd, ...args].join(' ')), push: (t) => pushed.push(t), log: () => {} });
  assert.deepEqual(r, { pr: 4, leftAlone: true });
  assert.deepEqual(pushed, [], 'pushAsBot force-pushes, which would drop the person\'s commit');
  assert.deepEqual(git, [], 'nothing is even committed on the heal branch');
  assert.deepEqual(api.calls, ['list', 'commits #4']);
});

test('publish: a null login on the heal PR counts as non-bot work too', async () => {
  const pushed = [];
  const api = fakeApi({ open: { number: 4 }, commits: [{ sha: 'a'.repeat(40), author: null, committer: HEALER }] });
  const r = await publish({ title: 'T', body: 'B' }, { env: ENV, api, git: () => {}, push: (t) => pushed.push(t), log: () => {} });
  assert.equal(r.leftAlone, true);
  assert.deepEqual(pushed, []);
});

test('heal: a heal PR left alone for non-bot work reads "left alone: carries non-bot work", and fails the run', async () => {
  const w = world({ audits: [natives(CROSS_SPAWN), natives()] });
  w.deps.publish = async () => ({ pr: 4, leftAlone: true });
  const r = await heal(w.deps);
  assert.equal(r.code, 1, r.verdict);
  assert.match(r.verdict, /left alone: carries non-bot work/);
  assert.match(r.verdict, /#4/);
});

test('publish: no auto-merge is asked for, so a forge that would refuse one changes nothing; a missing token stops before any git effect', async () => {
  const refusing = fakeApi({ merge: { ok: false, status: 403 } });
  assert.equal((await publish({ title: 'T', body: 'B' }, { env: ENV, api: refusing, git: () => {}, push: () => {}, log: () => {} })).pr, 9);
  assert.ok(!refusing.calls.some((c) => c.startsWith('merge')), refusing.calls.join(', '));
  const git = [];
  await assert.rejects(publish({ title: 'T', body: 'B' }, { env: { ...ENV, SECURITY_HEAL_TOKEN: '' }, api: fakeApi(), git: (...a) => git.push(a), push: () => {}, log: () => {} }), /SECURITY_HEAL_TOKEN is not set/);
  assert.equal(git.length, 0);
});

test('forge: the heal\'s forge client has no scheduleMerge (Forgejo native auto-merge is retired, feature 026)', () => {
  assert.equal(forge(ENV).scheduleMerge, undefined);
});

test('forge: self reads GET /user with the heal token, and a refused read throws', async () => {
  const seen = [];
  const reply = (status, body) => async (url, opts) => { seen.push(`${url} ${opts.headers.Authorization}`); return { ok: status === 200, status, json: async () => body }; };
  assert.deepEqual(await forge(ENV, reply(200, { login: HEALER, email: 'heal-bot@example.test', id: 7 })).self(), { login: HEALER, email: 'heal-bot@example.test' });
  assert.deepEqual(seen, ['https://forge.example/api/v1/user token secret-token']);
  await assert.rejects(forge(ENV, reply(403, {})).self(), /GET \/user: HTTP 403/);
});

// Feature 026 (T058, FR-023, data-model.md Per-advisory backlog item): one backlog item per advisory id the heal cannot
// fix, titled with the id and labelled type/bug + priority/p1, deduplicated by the id among open items. The umbrella
// issue is gone.
const ROW = (id, location = 'old@2.5.0') => ({ location, id, severity: 'high', range: '<3.0.0', patched: '>=3.0.0', reason: 'no fixed release in major 2' });

test('advisory item: two unfixable advisories give two backlog items, each titled with its id, labelled type/bug and priority/p1', async () => {
  const api = fakeApi();
  await reportHuman([ROW('GHSA-aaaa-bbbb-cccc'), ROW('GHSA-dddd-eeee-ffff', 'other@1.0.0')], { env: ENV, api, log: () => {} });
  assert.deepEqual(api.created.map((c) => c.title), [advisoryItemTitle('GHSA-aaaa-bbbb-cccc'), advisoryItemTitle('GHSA-dddd-eeee-ffff')]);
  for (const c of api.created) assert.deepEqual(c.labels, [1, 2]);
  assert.match(api.created[0].title, /GHSA-aaaa-bbbb-cccc/);
  assert.match(api.created[0].body, /old@2\.5\.0/);
});

test('advisory item: one advisory found in two places is one item naming both', async () => {
  const api = fakeApi();
  await reportHuman([ROW('GHSA-aaaa-bbbb-cccc'), ROW('GHSA-aaaa-bbbb-cccc', 'old@2.4.0')], { env: ENV, api, log: () => {} });
  assert.equal(api.created.length, 1);
  assert.match(api.created[0].body, /old@2\.5\.0[\s\S]*old@2\.4\.0/);
});

test('advisory item: a later day with the same advisory open creates nothing new, and comments nothing', async () => {
  const api = fakeApi({ issues: [{ number: 41, title: advisoryItemTitle('GHSA-aaaa-bbbb-cccc') }] });
  await reportHuman([ROW('GHSA-aaaa-bbbb-cccc')], { env: ENV, api, log: () => {} });
  assert.deepEqual(api.calls, ['openIssues']);
});

test('advisory item: an id that is only a prefix of an open item\'s id is not a duplicate', async () => {
  const api = fakeApi({ issues: [{ number: 41, title: 'security-heal: GHSA-aaaa-bbbb-ccccx has no automatic fix' }] });
  await reportHuman([ROW('GHSA-aaaa-bbbb-cccc')], { env: ENV, api, log: () => {} });
  assert.equal(api.created.length, 1);
});

test('advisory item: the umbrella issue is gone (no ISSUE_TITLE export, no single combined issue)', async () => {
  const mod = await import('../security-heal.mjs');
  assert.equal(mod.ISSUE_TITLE, undefined);
});

test('unable to check: a scan that throws gives the verdict "unable to check" and files nothing', async () => {
  const w = world({ audits: [natives()] });
  w.deps.scan = () => { throw new Error('[pnpm-audit] TRANSPORT/SERVICE ERROR — the advisory service could not be reached'); };
  const r = await heal(w.deps);
  assert.equal(r.code, 1);
  assert.match(r.verdict, /unable to check/);
  assert.deepEqual(w.calls, [], 'nothing published, reported or closed');
});

test('publishVerdict: success needs a green job AND a ✅ line; a missing verdict file is a failure', async () => {
  const sent = [];
  const doFetch = async (url, init) => { sent.push(JSON.parse(init.body)); return { ok: true }; };
  const env = { GITHUB_TOKEN: 't', GITHUB_SERVER_URL: 'https://forge.example', GITHUB_REPOSITORY: 'o/r', GITHUB_SHA: 'abc', JOB_STATUS: 'success' };
  const dir = tempDir('heal-verdict-');
  writeFileSync(join(dir, 'ok.txt'), '[security-heal] ✅ main is clean\n');
  assert.equal(await publishVerdict(join(dir, 'ok.txt'), { env, fetch: doFetch, log: () => {} }), 0);
  assert.equal(await publishVerdict(join(dir, 'absent.txt'), { env, fetch: doFetch, log: () => {} }), 0);
  assert.equal(await publishVerdict(join(dir, 'ok.txt'), { env: { ...env, JOB_STATUS: 'failure' }, fetch: doFetch, log: () => {} }), 0);
  assert.deepEqual(sent.map((s) => [s.context, s.state]), [['security-heal/verdict', 'success'], ['security-heal/verdict', 'failure'], ['security-heal/verdict', 'failure']]);
});
