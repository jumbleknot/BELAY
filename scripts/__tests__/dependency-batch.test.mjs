// Feature 026 (T075, US9): the batch helpers' CLI and functions, per contracts/dependency-batch-cli.md. Exit codes are
// ci-status.mjs's: 0 achieved · 1 failed · 2 usage or authentication · 3 still waiting. The last line of every run is
// `outcome=<word> reason=<text>`. A re-run after an interruption ticks or merges nothing twice.
//
// select-waiting never waits, so it has no timeout case: --timeout is refused for it as a usage error (exit 2), and
// that test stands in for its timeout row.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { run, selectWaiting, mergeWhenGreen, waitForMain, outcomeLine, USAGE } from '../dependency-batch.mjs';
import { NON_BOT_WORK } from '../lib/automerge-ledger.mjs';

const sha = (c) => c.repeat(40);
const GLOBS = ['guardrails / guardrails (pull_request)', 'guardrails / sast (pull_request)'];
const statuses = (state, event = 'pull_request', description = '') =>
  ['guardrails / guardrails', 'guardrails / sast'].map((job) => ({ context: `${job} (${event})`, status: state, description, created_at: '2026-12-14T10:00:00Z' }));
const LAST = /^outcome=\S+ reason=/;

const DASH = [
  '## Rate-Limited', '',
  ' - [ ] <!-- unlimit-branch=renovate/patch-and-minor -->patch and minor',
  ' - [ ] <!-- unlimit-branch=renovate/pin-group -->pin group', '',
  '## Awaiting Schedule', '',
  ' - [ ] <!-- unschedule-branch=renovate/nx -->nx', '',
  '## Pending Approval', '',
  ' - [ ] <!-- approve-branch=renovate/spec-kit -->spec kit', '',
  '## Open', '',
  ' - [ ] <!-- rebase-branch=renovate/uv -->uv', '',
].join('\n');

/** A dashboard and PR double. Writes are recorded; the body is live (each read sees the last write). */
function world({ body = DASH, prs = [], checks = {}, mainHead = sha('d'), clock = { t: 0 } } = {}) {
  const w = {
    body,
    writes: [],
    merges: [],
    sleeps: 0,
    io: {
      readBody: async () => w.body,
      writeBody: async (b) => { w.writes.push(b); w.body = b; },
      openPrs: async () => prs.filter((p) => p.state === 'open'),
      getPr: async (n) => prs.find((p) => p.number === n) ?? null,
      commitStatuses: async (s) => (typeof checks[s] === 'function' ? checks[s]() : checks[s] ?? []),
      mainHead: async () => w.mainHead,
      requiredGlobs: async () => GLOBS,
      merge: async ({ pr, expectHead }) => {
        w.merges.push({ pr, expectHead });
        const p = prs.find((x) => x.number === pr);
        Object.assign(p, { merged: true, state: 'closed', merge_commit_sha: sha('9') });
        return { mergeCommit: sha('9') };
      },
      now: () => clock.t,
      sleep: async (ms) => { w.sleeps += 1; clock.t += ms; },
      log: () => {},
    },
    mainHead,
  };
  return w;
}
const ticked = (w, marker) => w.body.includes(`[x] <!-- ${marker} -->`);
const pr = (number, branch, head, extra = {}) => ({ number, state: 'open', merged: false, mergeable: true, user: { login: 'bot' }, head: { ref: branch, sha: head }, labels: [], ...extra });

describe('select-waiting', () => {
  test('success: ticks the waiting boxes (rate-limited and awaiting-schedule by default), one character each', async () => {
    const w = world();
    const r = await selectWaiting({}, w.io);
    assert.equal(r.outcome, 'ticked');
    assert.equal(r.code, 0);
    assert.equal(w.writes.length, 3);
    for (const m of ['unlimit-branch=renovate/patch-and-minor', 'unlimit-branch=renovate/pin-group', 'unschedule-branch=renovate/nx']) assert.ok(ticked(w, m), m);
  });

  test('it never ticks pending-approval: approving is a person\'s decision (FR-021)', async () => {
    const w = world();
    await selectWaiting({ sections: ['rate-limited', 'awaiting-schedule', 'pending-status-checks', 'open-rebase'] }, w.io);
    assert.equal(ticked(w, 'approve-branch=renovate/spec-kit'), false);
    assert.equal(await run(['select-waiting', '--section', 'pending-approval'], { env: { FORGE_TOKEN: 'read' }, makeIo: () => w.io, log: () => {} }), 2, 'not even a section name');
  });

  test('--branch narrows it, and --section open-rebase reaches the Open section', async () => {
    const w = world();
    const r = await selectWaiting({ sections: ['open-rebase'], branches: ['renovate/uv'] }, w.io);
    assert.equal(r.outcome, 'ticked');
    assert.deepEqual([ticked(w, 'rebase-branch=renovate/uv'), w.writes.length], [true, 1]);
  });

  test('a branch whose PR carries automerge/non-bot-work is skipped and reported', async () => {
    const w = world({ prs: [pr(5, 'renovate/pin-group', sha('a'), { labels: [{ name: NON_BOT_WORK }] })] });
    const r = await selectWaiting({ sections: ['rate-limited'] }, w.io);
    assert.equal(ticked(w, 'unlimit-branch=renovate/pin-group'), false);
    assert.ok(ticked(w, 'unlimit-branch=renovate/patch-and-minor'));
    assert.ok(r.lines.some((l) => /skipped renovate\/pin-group: .*non-bot work/.test(l)), r.lines.join('\n'));
  });

  test('a re-run after an interruption ticks nothing twice: already-ticked boxes count as achieved', async () => {
    const w = world();
    await selectWaiting({}, w.io);
    const writes = w.writes.length;
    const r = await selectWaiting({}, w.io);
    assert.equal(w.writes.length, writes, 'no second write');
    assert.equal(r.outcome, 'nothing-to-tick');
    assert.equal(r.code, 0);
    assert.ok(r.lines.some((l) => /already ticked/.test(l)), r.lines.join('\n'));
  });

  test('failure: a requested --branch with no box in the sections exits 1', async () => {
    const r = await selectWaiting({ branches: ['renovate/missing'] }, world().io);
    assert.equal(r.outcome, 'failed');
    assert.equal(r.code, 1);
  });

  test('a dry run writes nothing, says what it would tick, and never reports achieved (exit 1)', async () => {
    const w = world();
    const r = await selectWaiting({ dryRun: true }, w.io);
    assert.equal(w.writes.length, 0);
    assert.deepEqual([r.outcome, r.code], ['failed', 1]);
    assert.ok(r.lines.some((l) => /would tick unlimit-branch=renovate\/pin-group/.test(l)), r.lines.join('\n'));
  });
});

describe('merge-when-green', () => {
  test('success: green, re-read, merged with --expect-head', async () => {
    const w = world({ prs: [pr(11, 'renovate/x', sha('a'))], checks: { [sha('a')]: statuses('success') } });
    const r = await mergeWhenGreen({ pr: 11, requiredGlobs: GLOBS }, w.io);
    assert.deepEqual([r.outcome, r.code], ['merged', 0]);
    assert.deepEqual(w.merges, [{ pr: 11, expectHead: sha('a') }]);
  });

  test('failure: a red required check exits 1', async () => {
    const w = world({ prs: [pr(11, 'renovate/x', sha('a'))], checks: { [sha('a')]: statuses('failure', 'pull_request', 'Failure') } });
    const r = await mergeWhenGreen({ pr: 11, requiredGlobs: GLOBS }, w.io);
    assert.deepEqual([r.outcome, r.code], ['failed', 1]);
  });

  test('a closed or unmergeable PR exits 1 with outcome nothing-merged', async () => {
    const closed = world({ prs: [pr(11, 'renovate/x', sha('a'), { state: 'closed' })] });
    assert.equal((await mergeWhenGreen({ pr: 11, requiredGlobs: GLOBS }, closed.io)).outcome, 'nothing-merged');
    const conflict = world({ prs: [pr(11, 'renovate/x', sha('a'), { mergeable: false })], checks: { [sha('a')]: statuses('success') } });
    const r = await mergeWhenGreen({ pr: 11, requiredGlobs: GLOBS }, conflict.io);
    assert.deepEqual([r.outcome, r.code], ['nothing-merged', 1]);
  });

  test('an already-merged PR at the expected head exits 0 with already-merged; a re-run merges nothing twice', async () => {
    const w = world({ prs: [pr(11, 'renovate/x', sha('a'))], checks: { [sha('a')]: statuses('success') } });
    await mergeWhenGreen({ pr: 11, requiredGlobs: GLOBS }, w.io);
    const again = await mergeWhenGreen({ pr: 11, expectHead: sha('a'), requiredGlobs: GLOBS }, w.io);
    assert.deepEqual([again.outcome, again.code], ['already-merged', 0]);
    assert.equal(w.merges.length, 1);
  });

  test('timeout: still pending at the deadline exits 3, nothing merged', async () => {
    const w = world({ prs: [pr(11, 'renovate/x', sha('a'))], checks: { [sha('a')]: statuses('pending') } });
    const r = await mergeWhenGreen({ pr: 11, requiredGlobs: GLOBS, timeoutSeconds: 60, pollSeconds: 30 }, w.io);
    assert.deepEqual([r.outcome, r.code], ['timeout', 3]);
    assert.equal(w.merges.length, 0);
    assert.ok(w.sleeps >= 1);
  });
});

describe('wait-for-main', () => {
  const MERGE = sha('e');
  const push = (state, description = '') => statuses(state, 'push', description);

  test('success: the push run on the sha passes, exit 0', async () => {
    const w = world({ checks: { [MERGE]: push('success') } });
    const r = await waitForMain({ sha: MERGE, requiredGlobs: GLOBS }, w.io);
    assert.deepEqual([r.outcome, r.code, r.judged], ['passed', 0, MERGE]);
  });

  test('--pr waits on the PR\'s merge commit', async () => {
    const w = world({ prs: [pr(11, 'renovate/x', sha('a'), { merged: true, state: 'closed', merge_commit_sha: MERGE })], checks: { [MERGE]: push('success') } });
    assert.equal((await waitForMain({ pr: 11, requiredGlobs: GLOBS }, w.io)).outcome, 'passed');
  });

  test('failure: the push run fails, exit 1; an unmerged --pr fails too', async () => {
    const w = world({ checks: { [MERGE]: push('failure', 'Failure') } });
    const r = await waitForMain({ sha: MERGE, requiredGlobs: GLOBS }, w.io);
    assert.deepEqual([r.outcome, r.code], ['failed', 1]);
    const open = world({ prs: [pr(11, 'renovate/x', sha('a'))] });
    assert.equal((await waitForMain({ pr: 11, requiredGlobs: GLOBS }, open.io)).outcome, 'failed');
  });

  test('a cancelled run is followed to main\'s newest head, which descends from it (R7)', async () => {
    const N = sha('f');
    const w = world({ checks: { [MERGE]: push('failure', 'Has been cancelled'), [N]: push('success') } });
    w.mainHead = N;
    w.io.mainHead = async () => N;
    const r = await waitForMain({ sha: MERGE, requiredGlobs: GLOBS }, w.io);
    assert.deepEqual([r.outcome, r.judged], ['passed', N]);
  });

  test('timeout: still pending at the deadline exits 3', async () => {
    const w = world({ checks: { [MERGE]: push('pending') } });
    const r = await waitForMain({ sha: MERGE, requiredGlobs: GLOBS, timeoutSeconds: 60, pollSeconds: 30 }, w.io);
    assert.deepEqual([r.outcome, r.code], ['timeout', 3]);
  });

  test('pending, then green: it polls until the run concludes', async () => {
    let n = 0;
    const w = world({ checks: { [MERGE]: () => (n++ < 2 ? push('pending') : push('success')) } });
    const r = await waitForMain({ sha: MERGE, requiredGlobs: GLOBS, timeoutSeconds: 600, pollSeconds: 30 }, w.io);
    assert.equal(r.outcome, 'passed');
    assert.equal(w.sleeps, 2);
  });
});

describe('the CLI', () => {
  // writeToken is always injected: the default reads the machine's git credential store, which a dev container has
  // and CI does not, so a write command would pass here and fail in CI (PR #149, run 9958).
  const cli = async (argv, w, env = { FORGE_TOKEN: 'read' }, writeToken = () => 'write') => {
    const lines = [];
    const code = await run(argv, { env, log: (l) => lines.push(String(l)), makeIo: () => w.io, writeToken });
    return { code, lines, last: lines.at(-1) };
  };

  for (const argv of [[], ['nope'], ['merge-when-green'], ['merge-when-green', 'x'], ['merge-when-green', '11', '--bogus'], ['select-waiting', '--timeout', '5'],
    ['select-waiting', '--section', 'pending-approval'], ['wait-for-main'], ['wait-for-main', '--sha', 'abc'], ['wait-for-main', '--sha', sha('a'), '--pr', '3']]) {
    test(`usage: ${JSON.stringify(argv)} exits 2 and does nothing`, async () => {
      const w = world();
      const r = await cli(argv, w);
      assert.equal(r.code, 2, r.lines.join('\n'));
      assert.match(r.last, /^outcome=usage reason=/);
      assert.equal(w.writes.length + w.merges.length, 0);
    });
  }

  test('--help prints the usage and exits 0', async () => {
    const r = await cli(['--help'], world());
    assert.equal(r.code, 0);
    assert.ok(r.lines.join('\n').includes(USAGE));
  });

  test('every run ends with outcome=… reason=…, and the exit code follows the outcome', async () => {
    const w = world({ prs: [pr(11, 'renovate/patch-and-minor', sha('a'))], checks: { [sha('a')]: statuses('success'), [sha('e')]: statuses('pending', 'push') } });
    const sel = await cli(['select-waiting'], w);
    assert.equal(sel.code, 0);
    assert.match(sel.last, LAST);
    const wait = await cli(['wait-for-main', '--sha', sha('e'), '--timeout', '0'], w);
    assert.equal(wait.code, 3);
    assert.match(wait.last, /^outcome=timeout reason=/);
  });

  test('merge-when-green runs the eligibility check unless --any-author; an ineligible PR exits 1, nothing merged', async () => {
    const policy = (await import('../lib/automerge-policy.mjs')).loadPolicy();
    const w = world({ prs: [pr(11, 'feature/mine', sha('a'), { user: { login: 'a-person' } })], checks: { [sha('a')]: statuses('success') } });
    w.io.readPolicy = async () => policy;
    w.io.prFiles = async () => [];
    const r = await cli(['merge-when-green', '11', '--timeout', '0'], w);
    assert.equal(r.code, 1, r.lines.join('\n'));
    assert.match(r.last, /^outcome=nothing-merged reason=.*not eligible/);
    assert.equal(w.merges.length, 0);
    const any = await cli(['merge-when-green', '11', '--timeout', '0', '--any-author'], w);
    assert.equal(any.code, 0, any.lines.join('\n'));
    assert.equal(w.merges.length, 1);
  });

  test('no read credential is an authentication failure: exit 2, outcome=auth', async () => {
    const lines = [];
    const code = await run(['select-waiting', '--dry-run'], { env: {}, log: (l) => lines.push(l), makeIo: () => { throw new Error('never built'); } });
    assert.equal(code, 2);
    assert.match(lines.at(-1), /^outcome=auth reason=/);
  });

  test('a write command with no write credential is an authentication failure: exit 2, nothing merged', async () => {
    const w = world({ prs: [pr(11, 'renovate/patch-and-minor', sha('a'))], checks: { [sha('a')]: statuses('success') } });
    const r = await cli(['merge-when-green', '11', '--timeout', '0'], w, { FORGE_TOKEN: 'read' }, () => { throw new Error('no stored credential'); });
    assert.equal(r.code, 2, r.lines.join('\n'));
    assert.match(r.last, /^outcome=auth reason=no write credential: no stored credential/);
    assert.equal(w.merges.length, 0);
  });

  test('a token never appears in the output', async () => {
    const r = await cli(['select-waiting', '--dry-run'], world(), { FORGE_TOKEN: 'sekrit-token-value' });
    assert.ok(!r.lines.join('\n').includes('sekrit-token-value'));
  });

  test('outcomeLine folds whitespace so the last line is one line', () => {
    assert.equal(outcomeLine({ outcome: 'failed', reason: 'a\n  b' }), 'outcome=failed reason=a b');
  });
});
