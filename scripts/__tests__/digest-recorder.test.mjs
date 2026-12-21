// The base-image digest recorder, with injected registry and forge (feature 026, Story 11; ported from MCM feature 121).
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  ACCEPTED_FLAGS, RECORD_BRANCH, RUNS_PATH, USAGE, forgeClient, judgeRuns, main, maturity, record, registryClient,
  resolveCommand, updateRecord, validateRecord,
} from '../digest-recorder.mjs';
import { usageNamesEveryFlag } from '../lib/argv-contract.mjs';

const BOT = 'bot';
const d = (c) => `sha256:${c.repeat(64)}`;
const NOW = new Date('2026-12-23T05:00:10.900Z');
const IMAGE = 'node:26-bookworm';
const PATH = 'records/node/26-bookworm.json';
const pin = (over = {}) => ({ path: 'Dockerfile', line: 2, name: 'node', tag: '26-bookworm', image: IMAGE, digest: d('a'), stamp: '20261201000000', ...over });
const uv = pin({ name: 'ghcr.io/astral-sh/uv', tag: '0.14.0', image: 'ghcr.io/astral-sh/uv:0.14.0', stamp: null });
const isoOf = (s) => s.replace(/^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)$/, '$1-$2-$3T$4:$5:$6Z');
const entry = (c, stamp, over = {}) => ({ version: stamp, digest: d(c), releaseTimestamp: isoOf(stamp), firstSeenAt: isoOf(stamp), source: 'registry', ...over });
const served = async () => true;
const update = (previous, over = {}) => updateRecord(previous, { image: IMAGE, pins: [pin()], current: { digest: d('b'), pushedAt: null }, isServed: served, now: NOW, ...over });

function fakeForge({ files = {}, head = 'h1', authors = [BOT], commitError = null } = {}) {
  const calls = { commits: [], seeded: 0 };
  return {
    calls,
    head: async () => (calls.seeded && head === null ? 'seeded' : head),
    recentAuthors: async () => authors,
    readFile: async (path) => (files[path] ? { text: files[path], sha: `blob-${path}` } : null),
    commit: async (c) => { if (commitError) throw commitError; calls.commits.push(c); return 'h2'; },
    seed: async () => { calls.seeded++; },
  };
}
const fakeRegistry = (tags) => ({
  resolveTag: async (p) => { if (!tags[p.image]) throw new Error('GET manifests → 503'); return tags[p.image]; },
  isServed: served,
});
const NODE_B = fakeRegistry({ [IMAGE]: { digest: d('b'), pushedAt: '2026-12-19T17:39:41.654404Z' } });
const run = async (over) => {
  const lines = [];
  const refs = [];
  const code = await record({ pins: [pin()], forge: fakeForge(), registry: NODE_B, bot: BOT, now: NOW, log: (l) => lines.push(l), setRef: (r) => refs.push(r), ...over });
  return { code, lines, ref: refs.at(-1) ?? null };
};
const runsOf = (forge) => JSON.parse(forge.calls.commits[0].files.find((f) => f.path === RUNS_PATH).text).runs;

describe('the record model', () => {
  test('a new digest is aged from the registry\'s push time (FR-048)', async () => {
    const next = await update(null, { current: { digest: d('b'), pushedAt: '2026-12-19T17:39:41.654404Z' } });
    assert.deepEqual(next.history.at(-1), { version: '20261219173941', digest: d('b'), releaseTimestamp: '2026-12-19T17:39:41Z', firstSeenAt: '2026-12-23T05:00:10Z', source: 'registry' });
    assert.deepEqual(validateRecord(next), []);
  });

  test('with no push time it is aged from first-seen, and says so (FR-048)', async () => {
    const got = (await update(null)).history.at(-1);
    assert.deepEqual([got.version, got.source], ['20261223050010', 'first-seen']);
  });

  test('an unreadable push time is an error, never an age', async () => {
    await assert.rejects(update(null, { current: { digest: d('b'), pushedAt: 'yesterday' } }), /push time/);
  });

  test('an existing entry is never changed, removed or duplicated, a rollback re-push included (FR-047)', async () => {
    const before = { image: IMAGE, history: [entry('a', '20261201000000'), entry('b', '20261210000000')], releases: [] };
    const frozen = structuredClone(before.history);
    const next = await update(before, { current: { digest: d('a'), pushedAt: '2026-12-21T01:00:00Z' } });
    assert.deepEqual(next.history, frozen);
    assert.deepEqual(before.history, frozen, 'the input is not mutated');
  });

  test('the pinned digest is recorded first, under the stamp in the file, so Renovate never proposes the pin to itself', async () => {
    const next = await update(null, { current: { digest: d('a'), pushedAt: '2026-12-05T00:00:00Z' } });
    assert.deepEqual(next.history.map((e) => [e.digest, e.version, e.source]), [[d('a'), '20261201000000', 'pin']]);
  });

  test('releases offers only the pin and digests newer than it, by the pinned digest\'s recorded time even under a stale stamp (FR-049, FR-050)', async () => {
    const before = { image: IMAGE, history: [entry('c', '20261205000000'), entry('a', '20261210000000')], releases: [] };
    const next = await update(before, { pins: [pin({ stamp: '20261101000000' })], current: { digest: d('b'), pushedAt: '2026-12-15T00:00:00Z' } });
    assert.deepEqual(next.history.map((e) => e.digest), [d('c'), d('a'), d('b')]);
    assert.deepEqual(next.releases.map((e) => e.digest), [d('a'), d('b')]);
  });

  test('a digest the registry no longer serves leaves releases and stays in history (FR-050)', async () => {
    const before = { image: IMAGE, history: [entry('a', '20261201000000'), entry('c', '20261210000000')], releases: [] };
    const next = await update(before, { isServed: async (x) => x !== d('c') });
    assert.deepEqual(next.history.map((e) => e.digest), [d('a'), d('c'), d('b')]);
    assert.deepEqual(next.releases.map((e) => e.digest), [d('a'), d('b')]);
  });

  test('validateRecord refuses a malformed record', () => {
    const good = { image: IMAGE, history: [entry('a', '20261201000000')], releases: [entry('a', '20261201000000')] };
    assert.deepEqual(validateRecord(good), []);
    const bad = (mutate) => { const r = structuredClone(good); mutate(r); return validateRecord(r).length > 0; };
    assert.ok(bad((r) => { r.extra = 1; }));
    assert.ok(bad((r) => { r.image = 'node'; }));
    assert.ok(bad((r) => { delete r.history; }));
    assert.ok(bad((r) => { r.history[0].version = '2026'; }));
    assert.ok(bad((r) => { r.history[0].digest = 'sha256:x'; }));
    assert.ok(bad((r) => { r.history[0].source = 'other'; }));
    assert.ok(bad((r) => { r.history[0].releaseTimestamp = '2026-12-02T00:00:00Z'; }), 'version and releaseTimestamp must agree');
    assert.ok(bad((r) => { r.history.push(r.history[0]); }), 'a digest is unique');
    assert.ok(bad((r) => { r.releases = [entry('c', '20261201000000')]; }), 'releases ⊆ history');
    assert.ok(validateRecord(null).length > 0);
  });
});

describe('a run', () => {
  test('records the image and the run in one commit, and hands on the new commit as the ref Renovate reads', async () => {
    const forge = fakeForge();
    const { code, ref } = await run({ forge });
    assert.deepEqual([code, ref, forge.calls.commits.length], [0, 'h2', 1]);
    assert.deepEqual(forge.calls.commits[0].files.map((f) => f.path), [RUNS_PATH, PATH]);
    assert.deepEqual(runsOf(forge), [{ at: '2026-12-23T05:00:10Z', errors: [] }]);
  });

  test('a registry error for one image records the others, reports the failed one and still hands on a ref (FR-053)', async () => {
    const forge = fakeForge();
    const { code, lines, ref } = await run({ pins: [pin(), uv], forge });
    assert.deepEqual([code, ref], [1, 'h2']);
    assert.ok(lines.some((l) => l.startsWith('::warning::') && l.includes('astral-sh/uv')));
    assert.deepEqual(runsOf(forge)[0].errors.map((e) => e.image), ['ghcr.io/astral-sh/uv:0.14.0']);
    assert.ok(forge.calls.commits[0].files.some((f) => f.path === PATH));
  });

  test('nothing new: only the run log changes, newest first and capped', async () => {
    const rec = { image: IMAGE, history: [entry('a', '20261201000000'), entry('b', '20261219173941')], releases: [entry('a', '20261201000000'), entry('b', '20261219173941')] };
    const runs = Array.from({ length: 60 }, (_, i) => ({ at: new Date(NOW - (i + 1) * 6 * 3600e3).toISOString(), errors: [] }));
    const forge = fakeForge({ files: { [PATH]: `${JSON.stringify(rec, null, 2)}\n`, [RUNS_PATH]: JSON.stringify({ runs }) } });
    assert.equal((await run({ forge })).code, 0);
    assert.deepEqual(forge.calls.commits[0].files.map((f) => f.path), [RUNS_PATH]);
    assert.equal(runsOf(forge).length, 60);
    assert.equal(runsOf(forge)[0].at, '2026-12-23T05:00:10Z');
  });

  test('--dry-run writes nothing, not even the branch, and hands on the verified head', async () => {
    const forge = fakeForge();
    assert.equal((await run({ forge, dryRun: true })).ref, 'h1');
    const none = fakeForge({ head: null });
    assert.equal((await run({ forge: none, dryRun: true })).ref, null);
    assert.deepEqual([forge.calls.commits.length, none.calls.commits.length, none.calls.seeded], [0, 0, 0]);
    assert.equal((await run({ forge: null, dryRun: true })).code, 0);
  });

  test('a missing data branch is seeded once, then written', async () => {
    const forge = fakeForge({ head: null });
    assert.equal((await run({ forge })).code, 0);
    assert.deepEqual([forge.calls.commits.length, forge.calls.seeded], [1, 1]);
  });

  test('a record file that breaks the contract is refused, never overwritten', async () => {
    const forge = fakeForge({ files: { [PATH]: '{"image":"x"}' } });
    assert.equal((await run({ forge })).code, 1);
    assert.deepEqual(forge.calls.commits[0].files.map((f) => f.path), [RUNS_PATH]);
  });

  test('a refused write is reported, never retried, and the verified older record is still handed on', async () => {
    const { code, lines, ref } = await run({ forge: fakeForge({ commitError: new Error('forge POST → 409') }) });
    assert.deepEqual([code, ref], [1, 'h1']);
    assert.ok(lines.some((l) => l.startsWith('::warning::') && l.includes('409')));
  });
});

describe('trust (FR-052)', () => {
  test('a commit by anyone but the dependency bot stops recording, and Renovate is handed nothing to read', async () => {
    for (const authors of [['someone', BOT], [BOT, 'owner'], [null], []]) {
      const forge = fakeForge({ authors });
      const { code, lines, ref } = await run({ forge });
      assert.deepEqual([code, ref, forge.calls.commits.length], [1, null, 0], JSON.stringify(authors));
      assert.ok(lines.some((l) => l.startsWith('::warning::') && l.includes(RECORD_BRANCH)));
    }
  });
});

describe('the forge client', () => {
  const at = (fetchImpl, over = {}) => forgeClient({ server: 'https://forge.example/', repository: 'o/r', token: 'SECRET', bot: BOT, fetchImpl, ...over });

  test('sends creates and updates in one call on the data branch and returns the new commit', async () => {
    const sent = [];
    const forge = at(async (url, init) => { sent.push([url, init]); return Response.json({ commit: { sha: 'new' } }, { status: 201 }); });
    assert.equal(await forge.commit({ message: 'm', files: [{ path: 'a', text: 'x', sha: null }, { path: 'b', text: 'y', sha: 's' }] }), 'new');
    assert.equal(sent[0][0], 'https://forge.example/api/v1/repos/o/r/contents');
    assert.deepEqual(JSON.parse(sent[0][1].body), { branch: RECORD_BRANCH, message: 'm',
      files: [{ operation: 'create', path: 'a', content: 'eA==' }, { operation: 'update', path: 'b', content: 'eQ==', sha: 's' }] });
  });

  test('reads the head, the authors and a file; a 404 is absent; an error names the status and never the token', async () => {
    const forge = at(async (url) => {
      const u = new URL(url);
      if (u.pathname.endsWith(`/branches/${RECORD_BRANCH}`)) return Response.json({ commit: { id: 'h9' } });
      if (u.pathname.endsWith('/commits')) return Response.json([{ author: { login: BOT } }, { author: null }]);
      if (u.pathname.endsWith('/contents/a')) return Response.json({ content: 'eA==', sha: 's1' });
      if (u.pathname.endsWith('/contents/bad')) return Response.json({}, { status: 500 });
      return Response.json({}, { status: 404 });
    });
    assert.equal(await forge.head(), 'h9');
    assert.deepEqual(await forge.recentAuthors('h9'), [BOT, null]);
    assert.deepEqual(await forge.readFile('a', 'h9'), { text: 'x', sha: 's1' });
    assert.equal(await forge.readFile('none', 'h9'), null);
    await assert.rejects(forge.readFile('bad', 'h9'), (e) => /500/.test(e.message) && !e.message.includes('SECRET'));
  });

  test('seed pushes a root commit of its own as the bot, with the token in the environment only', async () => {
    const bare = mkdtempSync(join(tmpdir(), 'bare-'));
    try {
      spawnSync('git', ['init', '--quiet', '--bare', bare]);
      const me = async () => Response.json({ login: BOT, email: 'bot@forge.example' });
      const argv = [];
      await at(me, { remote: bare, onGit: (args) => argv.push(args.join(' ')) }).seed();
      const show = spawnSync('git', ['--git-dir', bare, 'log', '--format=%an|%ae|%P', RECORD_BRANCH], { encoding: 'utf8' });
      assert.equal(show.stdout.trim(), `${BOT}|bot@forge.example|`);
      assert.ok(argv.length > 0 && !argv.join('\n').includes('SECRET'));
      await assert.rejects(at(async () => Response.json({ login: 'owner', email: 'x' })).seed(), /not bot's/);
    } finally { rmSync(bare, { recursive: true, force: true }); }
  });
});

describe('registries', () => {
  test('Docker Hub: digest and push time come from the tag API', async () => {
    const seen = [];
    const fetchImpl = async (url) => { seen.push(url); return Response.json({ digest: d('b'), tag_last_pushed: '2026-12-19T17:39:41.654404Z' }); };
    assert.deepEqual(await registryClient({ fetchImpl }).resolveTag(pin()), { digest: d('b'), pushedAt: '2026-12-19T17:39:41.654404Z' });
    assert.deepEqual(seen, ['https://hub.docker.com/v2/namespaces/library/repositories/node/tags/26-bookworm']);
  });

  test('a v2 registry: anonymous bearer token, then the index digest, no push time; the token is reused', async () => {
    const seen = [];
    const fetchImpl = async (url, { headers = {} } = {}) => {
      seen.push(url);
      if (url.startsWith('https://ghcr.io/token')) return Response.json({ token: 'anon' });
      if (headers.Authorization !== 'Bearer anon') return new Response(null, { status: 401, headers: { 'www-authenticate': 'Bearer realm="https://ghcr.io/token",service="ghcr.io",scope="repository:astral-sh/uv:pull"' } });
      return new Response(null, { headers: { 'docker-content-digest': d('c') } });
    };
    const client = registryClient({ fetchImpl });
    assert.deepEqual(await client.resolveTag(uv), { digest: d('c'), pushedAt: null });
    assert.equal(await client.isServed(uv, d('c')), true);
    assert.equal(seen.filter((u) => u.includes('/token')).length, 1);
  });

  test('isServed: 200 yes, 404 no, anything else is an error', async () => {
    const at = (status) => registryClient({ fetchImpl: async (url) => { assert.match(url, /^https:\/\/registry-1\.docker\.io\/v2\/library\/node\/manifests\/sha256:/); return new Response(null, { status }); } });
    assert.equal(await at(200).isServed(pin(), d('a')), true);
    assert.equal(await at(404).isServed(pin(), d('a')), false);
    await assert.rejects(at(429).isServed(pin(), d('a')), /429/);
    await assert.rejects(at(401).isServed(pin(), d('a')), /401/);
  });

  test('an answer without an index digest is an error, never a record', async () => {
    await assert.rejects(registryClient({ fetchImpl: async () => Response.json({}) }).resolveTag(pin()), /digest/);
    await assert.rejects(registryClient({ fetchImpl: async () => Response.json({}, { status: 404 }) }).resolveTag(pin()), /404/);
  });
});

describe('what the weekly report reads', () => {
  test('maturity: the pin\'s age, the newest recorded digest and the newest past the cooling-off', () => {
    const rec = { releases: [entry('a', '20261213050010'), entry('b', '20261219050010'), entry('c', '20261222050010')] };
    assert.deepEqual(maturity(rec, pin(), NOW), { image: IMAGE, pinned: 10, newest: 1, matured: 4 });
    assert.deepEqual(maturity({ releases: [entry('a', '20261222050010')] }, pin(), NOW), { image: IMAGE, pinned: 1, newest: 1, matured: null });
    assert.deepEqual(maturity(null, pin(), NOW), { image: IMAGE, pinned: null, newest: null, matured: null });
  });

  test('judgeRuns: failures and gaps in the last seven days, and nothing for a healthy week', () => {
    const at = (h, errors = []) => ({ at: new Date(NOW - h * 3600e3).toISOString(), errors });
    const week = Array.from({ length: 28 }, (_, i) => at(i * 6));
    assert.deepEqual(judgeRuns(week, NOW), []);
    assert.match(judgeRuns([at(0, [{ image: IMAGE, message: '503' }]), ...week.slice(1)], NOW).join(), /1 run.*node:26-bookworm.*503/);
    assert.match(judgeRuns(week.slice(6), NOW).join(), /no run for 36h/);
    assert.match(judgeRuns([...week.slice(0, 5), ...week.slice(12)], NOW).join(), /no run for 48h/);
    assert.match(judgeRuns([], NOW).join(), /no run recorded/);
    assert.deepEqual(judgeRuns([at(1), at(200, [{ image: IMAGE, message: 'old' }])].concat(), NOW).filter((x) => /old/.test(x)), [], 'an older failure is not this week\'s');
  });
});

describe('the command line', () => {
  test('rejects what it does not know, and never records by default', () => {
    for (const argv of [['record', '--dryrun'], ['record', 'x'], ['frobnicate'], [], ['--dry-run']]) assert.throws(() => resolveCommand(argv), { name: 'ArgvError' }, JSON.stringify(argv));
    assert.deepEqual(resolveCommand(['record', '--dry-run']), { command: 'record', dryRun: true });
    assert.deepEqual(usageNamesEveryFlag(USAGE, ACCEPTED_FLAGS), []);
  });

  test('exit 2 on bad arguments, 0 on --help, 1 without credentials, 0 on a dry run without them', async () => {
    const quiet = { log: () => {}, error: () => {} };
    assert.equal(await main(['nope'], { env: {}, ...quiet }), 2);
    assert.equal(await main(['--help'], { env: {}, ...quiet }), 0);
    assert.equal(await main(['record'], { env: {}, ...quiet }), 1);
    assert.equal(await main(['record', '--dry-run'], { env: {}, registry: NODE_B, pins: [pin()], ...quiet }), 0);
  });

  test('the ref reaches the next step through GITHUB_OUTPUT', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'out-'));
    try {
      const env = { RENOVATE_TOKEN: 't', GITHUB_SERVER_URL: 'https://forge.example', GITHUB_REPOSITORY: 'o/r', GITHUB_OUTPUT: join(dir, 'out') };
      assert.equal(await main(['record'], { env, forge: fakeForge(), registry: NODE_B, pins: [pin()], bot: BOT, log: () => {}, error: () => {} }), 0);
      assert.equal(readFileSync(env.GITHUB_OUTPUT, 'utf8'), 'ref=h2\n');
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});
