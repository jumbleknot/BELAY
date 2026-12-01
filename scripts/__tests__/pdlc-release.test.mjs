// pdlc-release.mjs (backlog item #105): plan and publish against a fake forge, a fake git and a fake filesystem.
// No network, no build.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { KEEP_RELEASES, MANIFEST, PACKAGE, assetNames, createPdlcRelease, main, parseArgs, tagFor, versionAt } from '../pdlc-release.mjs';

const SHA = 'a'.repeat(40);
const BEFORE = 'b'.repeat(40);
const PARENT = 'c'.repeat(40);
const OTHER = 'd'.repeat(40);
const REPO = '/repos/op/BELAY';

function world({ versions = { [SHA]: '0.2.11', [BEFORE]: '0.2.10', [PARENT]: '0.2.10' }, packaged = versions[SHA], release = null,
  auth = {}, tokens = { GITHUB_TOKEN: 'run-token' }, built = true, tagCommit = SHA } = {}) {
  const state = { release, writes: [], uploads: [], tokens: [] };
  const deny = (token) => { if (auth[token]) { const e = new Error(`HTTP ${auth[token]}`); e.status = auth[token]; throw e; } };
  const request = async (path, { method = 'GET', body, token } = {}) => {
    state.tokens.push(token);
    deny(token);
    if (method === 'GET' && path.startsWith(`${REPO}/releases/tags/`)) {
      if (!state.release) { const e = new Error('HTTP 404'); e.status = 404; throw e; }
      return state.release;
    }
    if (method === 'GET' && path.startsWith(`${REPO}/tags/`)) return { name: state.release.tag_name, commit: { sha: tagCommit } };
    if (method === 'POST' && path === `${REPO}/releases`) {
      state.writes.push(body);
      state.release = { id: 7, tag_name: body.tag_name, target_commitish: body.target_commitish, assets: [] };
      return state.release;
    }
    const e = new Error(`no route ${method} ${path}`); e.status = 500; throw e;
  };
  const upload = async (path, file, { token }) => {
    state.tokens.push(token);
    deny(token);
    const name = decodeURIComponent(/name=([^&]+)/.exec(path)[1]);
    state.uploads.push({ path, file, name });
    state.release.assets.push({ name });
    return { name };
  };
  const git = (args) => {
    const k = args.join(' ');
    const show = /^show ([0-9a-f]{40}):(.+)$/.exec(k);
    if (show && show[2] === MANIFEST && versions[show[1]] !== undefined) return JSON.stringify({ version: versions[show[1]] });
    if (show && show[2] === PACKAGE && show[1] === SHA && packaged !== undefined) return JSON.stringify({ version: packaged });
    if (k === `rev-parse ${SHA}^1`) return `${PARENT}\n`;
    throw new Error(`fake git: ${k}`);
  };
  const log = [];
  const r = createPdlcRelease({ request, upload, git, exists: () => built, log: (l) => log.push(l), tokens, repoPath: REPO });
  return { r, state, log };
}

const full = (version, target = SHA) => ({ id: 7, tag_name: tagFor(version), target_commitish: target, assets: assetNames(version).map((name) => ({ name })) });

test('the tag and the two asset names', () => {
  assert.equal(tagFor('0.2.6'), 'pdlc-v0.2.6');
  assert.deepEqual(assetNames('0.2.6'), ['pdlc-0.2.6.mcpb', 'proposal-intake-0.2.6.zip']);
});

test('versionAt reads the manifest, and is undefined for an unreadable or malformed one', () => {
  assert.equal(versionAt('x', () => '{"version":"1.2.3"}'), '1.2.3');
  assert.equal(versionAt('x', () => '{"version":"latest"}'), undefined);
  assert.equal(versionAt('x', () => 'not json'), undefined);
  assert.equal(versionAt('x', () => { throw new Error('missing'); }), undefined);
});

test('plan: a push that changes the version releases it', async () => {
  const { r, log } = world();
  assert.deepEqual(await r.plan({ sha: SHA, before: BEFORE, event: 'push' }), { release: true, version: '0.2.11', reason: 'no release yet for 0.2.11' });
  assert.match(log.join('\n'), /0\.2\.10 -> 0\.2\.11/);
});

test('plan: a push that does not change the version releases nothing, and asks the forge nothing', async () => {
  const { r, state } = world({ versions: { [SHA]: '0.2.10', [BEFORE]: '0.2.10' } });
  const out = await r.plan({ sha: SHA, before: BEFORE, event: 'push' });
  assert.equal(out.release, false);
  assert.match(out.reason, /version unchanged/);
  assert.equal(state.tokens.length, 0);
});

test('plan: no usable `before` falls back to the first parent', async () => {
  const { r } = world({ versions: { [SHA]: '0.2.10', [PARENT]: '0.2.10' } });
  assert.match((await r.plan({ sha: SHA, before: '0'.repeat(40), event: 'push' })).reason, /unchanged/);
  const w2 = world({ versions: { [SHA]: '0.2.11', [PARENT]: '0.2.10' } });
  assert.equal((await w2.r.plan({ sha: SHA, before: '', event: 'push' })).release, true);
});

test('plan: a previous version it cannot read releases nothing, with a warning', async () => {
  const { r } = world({ versions: { [SHA]: '0.2.11' } });
  const out = await r.plan({ sha: SHA, before: BEFORE, event: 'push' });
  assert.equal(out.release, false);
  assert.match(out.reason, /::warning::.*Dispatch pdlc-release/);
});

test('plan: a current version it cannot read releases nothing', async () => {
  const { r } = world({ versions: {} });
  assert.equal((await r.plan({ sha: SHA, before: BEFORE, event: 'push' })).release, false);
});

test('plan: a dispatch skips the comparison (a first or missed release)', async () => {
  const { r } = world({ versions: { [SHA]: '0.2.10', [BEFORE]: '0.2.10' } });
  assert.equal((await r.plan({ sha: SHA, before: '', event: 'workflow_dispatch' })).release, true);
});

test('plan: a version already released with both files releases nothing', async () => {
  const { r } = world({ release: full('0.2.11') });
  const out = await r.plan({ sha: SHA, before: BEFORE, event: 'push' });
  assert.equal(out.release, false);
  assert.match(out.reason, /already released/);
});

test('plan: a partial release on the same commit is completed; on another commit it is refused', async () => {
  const partial = { ...full('0.2.11'), assets: [{ name: 'pdlc-0.2.11.mcpb' }] };
  const same = world({ release: partial });
  assert.match((await same.r.plan({ sha: SHA, before: BEFORE, event: 'push' })).reason, /lacks proposal-intake-0\.2\.11\.zip/);
  const other = world({ release: { ...partial, target_commitish: 'main' }, tagCommit: OTHER });
  await assert.rejects(other.r.plan({ sha: SHA, before: BEFORE, event: 'push' }), /refusing to attach files built from/);
});

test('publish: creates the release on the commit, names the commit in the notes, attaches exactly the two files', async () => {
  const { r, state } = world();
  const out = await r.publish({ sha: SHA, dir: '/out' });
  assert.deepEqual(out, { created: true, uploaded: assetNames('0.2.11'), tag: 'pdlc-v0.2.11' });
  assert.equal(state.writes.length, 1);
  const [body] = state.writes;
  assert.equal(body.tag_name, 'pdlc-v0.2.11');
  assert.equal(body.target_commitish, SHA);
  assert.equal(body.draft, false);
  assert.match(body.body, new RegExp(`from commit ${SHA}`));
  assert.deepEqual(state.uploads.map((u) => [u.name, u.file]), [['pdlc-0.2.11.mcpb', '/out/pdlc-0.2.11.mcpb'], ['proposal-intake-0.2.11.zip', '/out/proposal-intake-0.2.11.zip']]);
  assert.match(state.uploads[0].path, /^\/repos\/op\/BELAY\/releases\/7\/assets\?name=/);
});

test('publish: a re-run for a released version changes nothing and does not fail', async () => {
  const { r, state, log } = world({ release: full('0.2.11') });
  assert.deepEqual(await r.publish({ sha: SHA, dir: '/out' }), { created: false, uploaded: [], tag: 'pdlc-v0.2.11' });
  assert.equal(state.writes.length + state.uploads.length, 0);
  assert.match(log.join('\n'), /nothing changed/);
});

test('publish: a complete release on another commit is still left alone', async () => {
  const { r, state } = world({ release: full('0.2.11', OTHER) });
  assert.equal((await r.publish({ sha: SHA, dir: '/out' })).uploaded.length, 0);
  assert.equal(state.writes.length + state.uploads.length, 0);
});

test('publish: a partial release gets only its missing file; on another commit it is refused', async () => {
  const partial = { ...full('0.2.11'), assets: [{ name: 'pdlc-0.2.11.mcpb' }] };
  const { r, state } = world({ release: structuredClone(partial) });
  assert.deepEqual((await r.publish({ sha: SHA, dir: '/out' })).uploaded, ['proposal-intake-0.2.11.zip']);
  assert.equal(state.writes.length, 0);
  const other = world({ release: { ...structuredClone(partial), target_commitish: OTHER } });
  await assert.rejects(other.r.publish({ sha: SHA, dir: '/out' }), /exists on d{40}/);
  assert.equal(other.state.uploads.length, 0);
});

test('publish: refuses unbuilt files, a version mismatch with package.json, and an unreadable manifest', async () => {
  await assert.rejects(world({ built: false }).r.publish({ sha: SHA, dir: '/out' }), /not built: .*pdlc:pack/);
  await assert.rejects(world({ packaged: '0.2.10' }).r.publish({ sha: SHA, dir: '/out' }), /package\.json says 0\.2\.10/);
  await assert.rejects(world({ versions: {} }).r.publish({ sha: SHA, dir: '/out' }), /cannot read a version/);
});

test('tokens: the run token first; PDLC_RELEASE_TOKEN only after a 401/403; a refusal with no fallback names the secret', async () => {
  const fallback = world({ auth: { 'run-token': 403 }, tokens: { GITHUB_TOKEN: 'run-token', PDLC_RELEASE_TOKEN: 'release-token' } });
  await fallback.r.publish({ sha: SHA, dir: '/out' });
  assert.equal(fallback.state.tokens[0], 'run-token');
  assert.equal(fallback.state.tokens[1], 'release-token');
  assert.equal(fallback.state.uploads.length, 2);
  await assert.rejects(world({ auth: { 'run-token': 403 } }).r.publish({ sha: SHA, dir: '/out' }), /PDLC_RELEASE_TOKEN secret \(write:repository\)/);
  await assert.rejects(world({ tokens: {} }).r.publish({ sha: SHA, dir: '/out' }), /no token/);
});

test('parseArgs: both forms, defaults, and every refusal', () => {
  assert.deepEqual(parseArgs(['plan', '--sha', SHA, '--before', BEFORE]), { command: 'plan', sha: SHA, before: BEFORE, event: 'push', dir: 'target/pdlc' });
  assert.deepEqual(parseArgs(['publish', `--sha=${SHA}`, '--dir', 'x']), { command: 'publish', sha: SHA, before: '', event: 'push', dir: 'x' });
  assert.equal(parseArgs(['plan', '--sha', SHA, '--event', 'workflow_dispatch']).event, 'workflow_dispatch');
  for (const bad of [[], ['ship', '--sha', SHA], ['plan'], ['plan', '--sha', 'abc1234'], ['plan', '--sha', SHA, '--event', 'schedule'],
    ['publish', '--sha', SHA, '--before', BEFORE], ['plan', '--sha', SHA, '--dir', 'x'], ['plan', '--sha', SHA, '--bogus']]) {
    assert.throws(() => parseArgs(bad), undefined, bad.join(' '));
  }
});

test('main: --help prints the usage and acts on nothing; bad arguments exit 2', async () => {
  const lines = [];
  assert.equal(await main(['--help'], { env: {}, log: (l) => lines.push(l) }), 0);
  assert.match(lines.join('\n'), /plan --sha/);
  assert.equal(await main(['plan'], { env: {}, log: () => {} }), 2);
  assert.equal(await main(['plan', '--sha', SHA, '--nope'], { env: {}, log: () => {} }), 2);
});

test('main: plan writes release and version to GITHUB_OUTPUT (real git, this repository)', async () => {
  const { execFileSync } = await import('node:child_process');
  const head = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  const dir = mkdtempSync(join(tmpdir(), 'pdlc-release-'));
  try {
    const out = join(dir, 'out');
    const lines = [];
    // `before` = HEAD itself: the version cannot have changed, so the forge is never asked.
    assert.equal(await main(['plan', '--sha', head, '--before', head], { env: { GITHUB_OUTPUT: out }, log: (l) => lines.push(l) }), 0);
    assert.match(readFileSync(out, 'utf8'), /^release=false\nversion=\d+\.\d+\.\d+\n$/);
    assert.match(lines.join('\n'), /version unchanged/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('main: a failure exits 1 and never prints a token', async () => {
  const lines = [];
  const code = await main(['publish', '--sha', 'f'.repeat(40), '--dir', 'nowhere'], { env: { GITHUB_TOKEN: 'sekrit-run-token' }, log: (l) => lines.push(l) });
  assert.equal(code, 1);
  assert.doesNotMatch(lines.join('\n'), /sekrit-run-token/);
});

// ── prune: keep only the newest KEEP_RELEASES pdlc releases (backlog item #126) ─────────────────────────────────────

function pruneWorld({ tags, failDelete = {}, auth = {}, pageSize = 50 } = {}) {
  const releases = tags.map((tag_name, i) => ({ id: 100 + i, tag_name }));
  const calls = [];
  const request = async (path, { method = 'GET', token } = {}) => {
    calls.push({ method, path, token });
    if (auth[token]) { const e = new Error(`HTTP ${auth[token]}`); e.status = auth[token]; throw e; }
    const list = /^\/repos\/op\/BELAY\/releases\?limit=(\d+)&page=(\d+)$/.exec(path);
    if (method === 'GET' && list) {
      const [limit, page] = [Number(list[1]), Number(list[2])];
      assert.ok(limit <= pageSize);
      return releases.slice((page - 1) * limit, page * limit);
    }
    const del = /^\/repos\/op\/BELAY\/(releases|tags)\/(.+)$/.exec(path);
    if (method === 'DELETE' && del) {
      const key = decodeURIComponent(del[2]);
      if (failDelete[key]) { const e = new Error(`DELETE ${del[1]}/${key}: HTTP ${failDelete[key]}`); e.status = failDelete[key]; throw e; }
      return null;
    }
    const e = new Error(`no route ${method} ${path}`); e.status = 500; throw e;
  };
  const git = (args) => {
    const m = /^show ([0-9a-f]{40}):(.+)$/.exec(args.join(' '));
    if (m && m[2] === MANIFEST && m[1] === SHA) return JSON.stringify({ version: '0.2.11' });
    throw new Error(`fake git: ${args.join(' ')}`);
  };
  const log = [];
  const r = createPdlcRelease({ request, upload: async () => { throw new Error('no upload'); }, git, exists: () => true, log: (l) => log.push(l), tokens: { GITHUB_TOKEN: 'run-token', PDLC_RELEASE_TOKEN: 'fallback' }, repoPath: REPO });
  const deletes = () => calls.filter((c) => c.method === 'DELETE').map((c) => decodeURIComponent(c.path.replace('/repos/op/BELAY/', '')));
  return { r, calls, log, deletes };
}

test('#126: keeps the newest 3 by version (not by list order), deleting each older release and then its tag', async () => {
  assert.equal(KEEP_RELEASES, 3);
  const w = pruneWorld({ tags: ['pdlc-v0.2.9', 'pdlc-v0.2.11', 'pdlc-v0.2.2', 'pdlc-v0.2.10', 'pdlc-v0.10.0', 'pdlc-v0.2.8'] });
  const res = await w.r.prune({ sha: SHA });
  assert.deepEqual(res.kept, ['0.10.0', '0.2.11', '0.2.10']);
  assert.deepEqual(res.deleted, ['0.2.9', '0.2.8', '0.2.2']);
  assert.deepEqual(res.failed, []);
  assert.deepEqual(w.deletes(), ['releases/100', 'tags/pdlc-v0.2.9', 'releases/105', 'tags/pdlc-v0.2.8', 'releases/102', 'tags/pdlc-v0.2.2']);
});

test('#126: only pdlc-v<semver> releases are ever touched', async () => {
  const w = pruneWorld({ tags: ['v1.0.0', 'pdlc-v0.2.1', 'pdlc-v0.2.2', 'pdlc-v0.2.3', 'pdlc-v0.2.4', 'pdlc-vnext', 'pdlc-v0.2', 'pdlc-v0.2.0 ', 'other-pdlc-v0.0.1'] });
  const res = await w.r.prune({ sha: SHA });
  assert.deepEqual(res.deleted, ['0.2.1']);
  for (const d of w.deletes()) assert.match(d, /^(releases\/101|tags\/pdlc-v0\.2\.1)$/);
});

test('#126: a pre-release sorts below its release', async () => {
  const w = pruneWorld({ tags: ['pdlc-v0.3.0-rc.1', 'pdlc-v0.3.0', 'pdlc-v0.2.11', 'pdlc-v0.2.10'] });
  assert.deepEqual((await w.r.prune({ sha: SHA })).deleted, ['0.2.10']);
});

test('#126: the version just published is never deleted, even when 3 higher ones exist (a rollback)', async () => {
  const w = pruneWorld({ tags: ['pdlc-v0.2.11', 'pdlc-v0.3.0', 'pdlc-v0.3.1', 'pdlc-v0.3.2', 'pdlc-v0.2.10'] });
  const res = await w.r.prune({ sha: SHA });
  assert.deepEqual(res.kept, ['0.3.2', '0.3.1', '0.3.0', '0.2.11']);
  assert.deepEqual(res.deleted, ['0.2.10']);
});

test('#126: a failed delete is a warning and the rest carry on; the tag of a release that failed is left alone', async () => {
  const w = pruneWorld({ tags: ['pdlc-v0.2.11', 'pdlc-v0.2.10', 'pdlc-v0.2.9', 'pdlc-v0.2.8', 'pdlc-v0.2.7'], failDelete: { 103: 500, 'pdlc-v0.2.7': 409 } });
  const res = await w.r.prune({ sha: SHA });
  assert.deepEqual(res.deleted, []);
  assert.deepEqual(res.failed, ['0.2.8', '0.2.7']);
  assert.ok(!w.deletes().includes('tags/pdlc-v0.2.8'), 'a tag whose release survived stays');
  assert.match(w.log.join('\n'), /::warning::.*pdlc-v0\.2\.8.*HTTP 500/);
  assert.match(w.log.join('\n'), /::warning::.*pdlc-v0\.2\.7.*HTTP 409/);
});

test('#126: the run token first, PDLC_RELEASE_TOKEN only when it is refused', async () => {
  const w = pruneWorld({ tags: ['pdlc-v0.2.11', 'pdlc-v0.2.10', 'pdlc-v0.2.9', 'pdlc-v0.2.8'], auth: { 'run-token': 403 } });
  const res = await w.r.prune({ sha: SHA });
  assert.deepEqual(res.deleted, ['0.2.8']);
  // Each delete is tried with the run token, refused, then made with the fallback.
  assert.deepEqual(w.calls.filter((c) => c.method === 'DELETE').map((c) => c.token), ['run-token', 'fallback', 'run-token', 'fallback']);
});

test('#126: --dry-run lists what would go and deletes nothing', async () => {
  const w = pruneWorld({ tags: ['pdlc-v0.2.11', 'pdlc-v0.2.10', 'pdlc-v0.2.9', 'pdlc-v0.2.8'] });
  const res = await w.r.prune({ sha: SHA, dryRun: true });
  assert.deepEqual(res.deleted, ['0.2.8']);
  assert.deepEqual(w.deletes(), []);
  assert.match(w.log.join('\n'), /would delete pdlc-v0\.2\.8 \(dry run\)/);
});

test('#126: the listing is read page by page until a short page', async () => {
  const tags = Array.from({ length: 120 }, (_, i) => `pdlc-v0.${i}.0`);
  const w = pruneWorld({ tags });
  const res = await w.r.prune({ sha: SHA });
  assert.equal(res.deleted.length, 117);
  assert.equal(w.calls.filter((c) => c.method === 'GET').length, 3);
});

test('#126: prune parses --sha and --dry-run only', () => {
  assert.deepEqual(parseArgs(['prune', '--sha', SHA]), { command: 'prune', sha: SHA, before: '', event: 'push', dir: 'target/pdlc', dryRun: false });
  assert.equal(parseArgs(['prune', '--sha', SHA, '--dry-run']).dryRun, true);
  assert.throws(() => parseArgs(['prune', '--sha', SHA, '--dir', 'x']), /prune takes --sha and --dry-run only/);
  assert.throws(() => parseArgs(['publish', '--sha', SHA, '--dry-run']), /--dry-run/);
});
