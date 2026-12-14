// Feature 026 (T050): shared failures and re-requesting after a fix on main (research R12, data-model.md "Shared
// failure"). A failure most bot PRs share is recorded once; it is re-requested only once its context passes on main
// (or dependency-advisories turns from failure to success), once per (cause, branch, updates); nothing loops.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { sharedFailures, contextKey, recover } from '../lib/automerge-recovery.mjs';
import { readRecords, formatRecord } from '../lib/automerge-ledger.mjs';

const MERGER = 'merger';
const SAST = 'guardrails / sast (pull_request)';
const LINT = 'guardrails / guardrails (pull_request)';
const sha = (c) => c.repeat(40);

const check = (pr, code, failed = []) => ({ pr, code, failed });

describe('sharedFailures (data-model.md Shared failure: context, prs, since)', () => {
  test('2 of 3 bot PRs failing one context is shared', () => {
    const s = sharedFailures([check(11, 1, [SAST]), check(12, 1, [SAST]), check(13, 0)]);
    assert.deepEqual(s, [{ context: 'guardrails/sast', prs: [11, 12], since: null }]);
  });

  test('1 of 3 is not shared, and neither is 1 of 1 (at least 2 PRs)', () => {
    assert.deepEqual(sharedFailures([check(11, 1, [SAST]), check(12, 0), check(13, 0)]), []);
    assert.deepEqual(sharedFailures([check(11, 1, [SAST])]), []);
  });

  test('exactly half is not more than half', () => {
    assert.deepEqual(sharedFailures([check(11, 1, [SAST]), check(12, 0)]), []);
  });

  test('a pending PR counts toward the total, never toward the failure', () => {
    assert.deepEqual(sharedFailures([check(11, 1, [SAST]), check(12, 3, [SAST]), check(13, 3)]), []);
  });

  test('since is the time the open shared-failure record was posted', () => {
    const recs = [{ kind: 'shared-failure', cause: 'guardrails/sast', prs: '11,12', at: '2026-12-14T09:00:00Z' }];
    assert.equal(sharedFailures([check(11, 1, [SAST]), check(12, 1, [SAST])], { records: recs })[0].since, '2026-12-14T09:00:00Z');
  });

  test('contextKey makes one key for a context on either event', () => {
    assert.equal(contextKey(SAST), 'guardrails/sast');
    assert.equal(contextKey('guardrails / sast (push)'), 'guardrails/sast');
  });
});

/** A pass context for recover(): the ledger, a dashboard and a dispatch counter, all in memory. */
function harness({ dashboard, records = [] } = {}) {
  const h = { posts: [], ticks: [], dispatches: 0, logs: [], body: dashboard };
  h.ctx = {
    policy: { accounts: { ciDigest: 'digest-bot' } },
    records: readRecords(records.map((r) => ({ body: r, user: { login: MERGER } })), { author: MERGER }).records,
    dryRun: false,
    log: (m) => h.logs.push(String(m)),
    io: {
      runUrl: 'https://forge.example/actions/runs/7',
      readBody: async () => h.body,
      writeBody: async (b) => { h.ticks.push(b); h.body = b; },
      dispatchRenovate: async () => { h.dispatches += 1; },
      prComments: async () => [],
    },
    async record(kind, fields, sentence) {
      const body = formatRecord(kind, fields, sentence);
      h.posts.push(body);
      h.ctx.records.push(...readRecords([{ body, user: { login: MERGER } }], { author: MERGER }).records);
    },
  };
  return h;
}
const kinds = (h, kind) => h.ctx.records.filter((r) => r.kind === kind);
const botPr = (number, branch, { failed = [SAST], code = 1, eligible = true, updates = `u${number}`.padEnd(12, '0') } = {}) => ({
  p: { number, head: { ref: branch, sha: sha(String(number % 10)) }, mergeable: true },
  v: eligible ? { eligible: true, id: 'patch-and-minor', updates } : { eligible: false, reason: 'major' },
  check: { pr: number, code, failed },
  updates,
});
const DASH = [
  '## Rate-Limited',
  ' - [ ] <!-- unlimit-branch=renovate/uv -->uv',
  '## Open',
  ' - [ ] <!-- rebase-branch=renovate/a -->a',
  ' - [ ] <!-- rebase-branch=renovate/b -->b',
  ' - [ ] <!-- rebase-branch=renovate/c -->c',
].join('\n');
const SHARED = [botPr(11, 'renovate/a'), botPr(12, 'renovate/b'), botPr(13, 'renovate/c', { failed: [], code: 0 })];
const MAIN_RED = { code: 1, failed: ['guardrails / sast (push)'], advisories: 'failure' };
const MAIN_FIXED = { code: 0, failed: [], advisories: 'failure' };

describe('recover: shared failures (FR-020, FR-021)', () => {
  test('a shared failure is recorded once, with its PRs and the advisory state, and nothing is ticked while main fails it', async () => {
    const h = harness({ dashboard: DASH });
    await recover(h.ctx, SHARED, MAIN_RED);
    await recover(h.ctx, SHARED, MAIN_RED);
    assert.equal(kinds(h, 'shared-failure').length, 1);
    assert.equal(kinds(h, 'shared-failure')[0].prs, '11,12');
    assert.equal(kinds(h, 'shared-failure')[0].state, 'failure');
    assert.deepEqual(h.ticks, [], 'no fix on main, no retry');
    assert.equal(h.dispatches, 0);
  });

  test('once the context passes on main, each affected PR and each waiting dashboard entry is re-requested, with one dispatch', async () => {
    const h = harness({ dashboard: DASH });
    await recover(h.ctx, SHARED, MAIN_RED);
    await recover(h.ctx, SHARED, MAIN_FIXED);
    const rr = kinds(h, 're-requested').map((r) => r.branch).sort();
    assert.deepEqual(rr, ['renovate/a', 'renovate/b', 'renovate/uv']);
    assert.match(h.body, /\[x\] <!-- rebase-branch=renovate\/a -->/);
    assert.match(h.body, /\[x\] <!-- unlimit-branch=renovate\/uv -->/);
    assert.match(h.body, /\[ \] <!-- rebase-branch=renovate\/c -->/, 'a PR that did not fail is not re-requested');
    assert.equal(h.dispatches, 1);
  });

  test('dependency-advisories turning from failure to success also discharges it, even while main is still pending', async () => {
    const h = harness({ dashboard: DASH });
    await recover(h.ctx, SHARED, MAIN_RED);
    await recover(h.ctx, SHARED, { code: 3, failed: [], advisories: 'success' });
    assert.equal(kinds(h, 're-requested').length, 3);
  });

  test('a pending main is not a fix', async () => {
    const h = harness({ dashboard: DASH });
    await recover(h.ctx, SHARED, MAIN_RED);
    await recover(h.ctx, SHARED, { code: 3, failed: [], advisories: 'failure' });
    assert.equal(kinds(h, 're-requested').length, 0);
  });

  test('one re-requested record per (cause, branch, updates): a second episode with the same updates does not loop', async () => {
    const h = harness({ dashboard: DASH });
    await recover(h.ctx, SHARED, MAIN_RED);
    await recover(h.ctx, SHARED, MAIN_FIXED);
    h.body = DASH; // Renovate rewrote the dashboard; the boxes are unticked again
    await recover(h.ctx, SHARED, MAIN_RED);
    await recover(h.ctx, SHARED, MAIN_FIXED);
    assert.equal(kinds(h, 'shared-failure').length, 2, 'the second episode is recorded');
    assert.equal(kinds(h, 're-requested').length, 3, 'but nothing is re-requested twice for the same update set');
  });

  test('a PR carrying non-bot work counts toward the shared failure but is never ticked', async () => {
    const h = harness({ dashboard: DASH });
    const prs = [{ ...botPr(11, 'renovate/a'), nonBotWork: true }, botPr(12, 'renovate/b'), SHARED[2]];
    await recover(h.ctx, prs, MAIN_RED);
    await recover(h.ctx, prs, MAIN_FIXED);
    assert.deepEqual(kinds(h, 're-requested').map((r) => r.branch).sort(), ['renovate/b', 'renovate/uv']);
  });
});
