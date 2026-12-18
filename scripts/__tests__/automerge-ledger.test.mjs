// Feature 026: the automerge ledger: records as comments on one issue, trusted only from the merging account
// (contracts/automerge-ledger.md, data-model.md "Automatic merge record", "Ignored record"). FR-031, FR-032.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { formatRecord, parseTrailer, readRecords, hasRecord, rebaseCount, KINDS, REBASE_CAP } from '../lib/automerge-ledger.mjs';

const sha = (c) => c.repeat(40);
const MERGER = 'merger-login';
const OTHER = 'someone-else';
let seq = 0;
const comment = (body, login = MERGER) => {
  seq += 1;
  return { id: seq, body, user: { login }, html_url: `https://forge.example/issues/900#issuecomment-${seq}`, created_at: new Date(seq * 1000).toISOString() };
};

/** One complete field set per kind, every required field present. */
const SAMPLES = {
  merged: { pr: 152, branch: 'renovate/pin-group', head: sha('a'), updates: 'abcdef012345', merge: sha('m'), run: 'https://forge.example/actions/runs/7' },
  'main-run': { merge: sha('m'), outcome: 'passed', run: 'https://forge.example/actions/runs/8' },
  retried: { pr: 153, branch: 'renovate/patch-and-minor', updates: 'abcdef012345', cause: 'advisory-source-unreachable', run: 'https://forge.example/actions/runs/9' },
  rebased: { pr: 154, head: sha('b') },
  'shared-failure': { cause: 'guardrails/sast', prs: '152,153,154' },
  're-requested': { cause: 'guardrails/sast', branch: 'renovate/nx', updates: 'abcdef012345' },
  skipped: { state: 'paused', reason: 'label' },
  'missing-record': { pr: 152, merge: sha('m') },
};

describe('record format', () => {
  test('every kind in the contract has a sample, and no other kind exists', () => {
    assert.deepEqual(Object.keys(KINDS).sort(), Object.keys(SAMPLES).sort());
  });

  for (const [kind, fields] of Object.entries(SAMPLES)) {
    test(`formatRecord → parseTrailer round-trips a ${kind} record`, () => {
      const body = formatRecord(kind, fields);
      const parsed = parseTrailer(body);
      assert.equal(parsed.kind, kind);
      for (const [k, v] of Object.entries(fields)) assert.equal(parsed[k], String(v), `${kind}.${k}`);
    });
  }

  test('a record is a sentence, a blank line, then the trailer as its last line', () => {
    const body = formatRecord('merged', SAMPLES.merged, 'Merged #152 (pin group: 4 updates).');
    const lines = body.trimEnd().split('\n');
    assert.equal(lines[0], 'Merged #152 (pin group: 4 updates).');
    assert.equal(lines[1], '');
    assert.match(lines[2], /^<!-- dep-automerge: kind=merged /);
    assert.equal(lines.length, 3);
  });

  test('an absent field is omitted from the trailer, not written as a placeholder', () => {
    const body = formatRecord('rebased', { pr: 1, head: sha('c') });
    assert.doesNotMatch(body, /updates=/);
    assert.doesNotMatch(body, /=-( |$)/);
  });

  test('a missing required field throws, naming it', () => {
    assert.throws(() => formatRecord('merged', { ...SAMPLES.merged, merge: undefined }), /merged.*merge/);
    assert.throws(() => formatRecord('skipped', { state: 'paused' }), /reason/);
  });

  test('an unknown kind throws', () => {
    assert.throws(() => formatRecord('deploy', { merge: sha('m'), outcome: 'passed' }), /unknown/);
  });

  test('outcome is one of passed, failed and cancelled', () => {
    assert.throws(() => formatRecord('main-run', { ...SAMPLES['main-run'], outcome: 'green' }), /outcome/);
  });

  test('main-run carries the combined state of main: success, failure or pending, and nothing else', () => {
    for (const combined of ['success', 'failure', 'pending']) {
      assert.equal(parseTrailer(formatRecord('main-run', { ...SAMPLES['main-run'], combined })).combined, combined);
    }
    assert.throws(() => formatRecord('main-run', { ...SAMPLES['main-run'], combined: 'green' }), /combined/);
  });

  test('a main-run record written before the combined field existed still parses, with combined null', () => {
    const parsed = parseTrailer(formatRecord('main-run', SAMPLES['main-run']));
    assert.equal(parsed.outcome, 'passed');
    assert.equal(parsed.combined, null);
  });

  test('a value outside the trailer syntax round-trips without breaking the trailer', () => {
    const run = 'https://forge.example/actions/runs/7?attempt=2 --> x';
    const parsed = parseTrailer(formatRecord('main-run', { ...SAMPLES['main-run'], run }));
    assert.equal(parsed.run, run);
  });

  test('only the LAST trailer in a body is read', () => {
    const first = formatRecord('main-run', { ...SAMPLES['main-run'], outcome: 'failed' });
    const second = formatRecord('main-run', { ...SAMPLES['main-run'], outcome: 'passed' });
    assert.equal(parseTrailer(`${first}\n${second}`).outcome, 'passed');
  });

  test('the trailer is anchored at the start of a line: a quoted (>) trailer is not a record', () => {
    const quoted = formatRecord('merged', SAMPLES.merged).split('\n').map((l) => `> ${l}`).join('\n');
    assert.equal(parseTrailer(quoted), null);
  });

  test('a body without a trailer parses to null', () => {
    assert.equal(parseTrailer('just a comment'), null);
    assert.equal(parseTrailer(''), null);
    assert.equal(parseTrailer(undefined), null);
  });
});

describe('readRecords: author trust (FR-031, US8-AC1, US8-AC2)', () => {
  test('throws when no author is given: nothing reads the ledger unfiltered', () => {
    assert.throws(() => readRecords([]), /author/);
    assert.throws(() => readRecords([], { author: '' }), /author/);
  });

  test('a record from the merging account counts', () => {
    const { records, ignored } = readRecords([comment(formatRecord('merged', SAMPLES.merged))], { author: MERGER });
    assert.equal(records.length, 1);
    assert.equal(records[0].kind, 'merged');
    assert.equal(records[0].pr, '152');
    assert.deepEqual(ignored, []);
  });

  test('a valid trailer from another author is ignored, with its link and author', () => {
    const c = comment(formatRecord('main-run', SAMPLES['main-run']), OTHER);
    const { records, ignored } = readRecords([c], { author: MERGER });
    assert.deepEqual(records, []);
    assert.equal(ignored.length, 1);
    assert.equal(ignored[0].kind, 'main-run');
    assert.equal(ignored[0].author, OTHER);
    assert.equal(ignored[0].url, c.html_url);
  });

  test('US2-AC6: a person quoting a genuine record is ignored, and the genuine record counts once', () => {
    const genuine = formatRecord('merged', SAMPLES.merged);
    const { records, ignored } = readRecords([comment(genuine), comment(`As the bot said:\n\n${genuine}`, OTHER)], { author: MERGER });
    assert.equal(records.length, 1);
    assert.equal(ignored.length, 1);
  });

  test('a comment with no trailer is in neither list', () => {
    const { records, ignored } = readRecords([comment('hello'), comment('hi', OTHER)], { author: MERGER });
    assert.deepEqual(records, []);
    assert.deepEqual(ignored, []);
  });

  test('a comment with no user is ignored, never trusted', () => {
    const { records, ignored } = readRecords([{ body: formatRecord('rebased', SAMPLES.rebased) }], { author: MERGER });
    assert.deepEqual(records, []);
    assert.equal(ignored[0].author, null);
  });

  test('records keep comment order (oldest first) and carry their link', () => {
    const a = comment(formatRecord('rebased', SAMPLES.rebased));
    const b = comment(formatRecord('merged', SAMPLES.merged));
    const { records } = readRecords([a, b], { author: MERGER });
    assert.deepEqual(records.map((r) => r.kind), ['rebased', 'merged']);
    assert.equal(records[1].url, b.html_url);
  });
});

describe('idempotency keys (data-model.md "Automatic merge record")', () => {
  const recs = (...pairs) => readRecords(pairs.map(([k, f]) => comment(formatRecord(k, f))), { author: MERGER }).records;

  test('merged is keyed by (pr, head)', () => {
    const r = recs(['merged', SAMPLES.merged]);
    assert.ok(hasRecord(r, 'merged', { pr: 152, head: sha('a') }));
    assert.ok(!hasRecord(r, 'merged', { pr: 152, head: sha('e') }));
  });

  test('main-run is keyed by (merge)', () => {
    const r = recs(['main-run', SAMPLES['main-run']]);
    assert.ok(hasRecord(r, 'main-run', { merge: sha('m') }));
    assert.ok(!hasRecord(r, 'main-run', { merge: sha('n') }));
  });

  test('retried is keyed by (pr, branch, updates, cause)', () => {
    const r = recs(['retried', SAMPLES.retried]);
    assert.ok(hasRecord(r, 'retried', SAMPLES.retried));
    assert.ok(!hasRecord(r, 'retried', { ...SAMPLES.retried, updates: '000000000000' }));
    assert.ok(!hasRecord(r, 'retried', { ...SAMPLES.retried, cause: 'other' }));
  });

  test('rebased is keyed by (pr, head), and counted per (pr, updates) against the cap of 3', () => {
    assert.equal(REBASE_CAP, 3);
    const r = recs(['rebased', { pr: 7, head: sha('1'), updates: 'u1' }], ['rebased', { pr: 7, head: sha('2'), updates: 'u1' }], ['rebased', { pr: 7, head: sha('3'), updates: 'u2' }]);
    assert.ok(hasRecord(r, 'rebased', { pr: 7, head: sha('1') }));
    assert.equal(rebaseCount(r, 7, 'u1'), 2);
    assert.equal(rebaseCount(r, 7, 'u2'), 1);
  });

  test('shared-failure is keyed by (cause)', () => {
    const r = recs(['shared-failure', SAMPLES['shared-failure']]);
    assert.ok(hasRecord(r, 'shared-failure', { cause: 'guardrails/sast' }));
    assert.ok(!hasRecord(r, 'shared-failure', { cause: 'guardrails/guardrails' }));
  });

  test('re-requested is keyed by (cause, branch, updates)', () => {
    const r = recs(['re-requested', SAMPLES['re-requested']]);
    assert.ok(hasRecord(r, 're-requested', SAMPLES['re-requested']));
    assert.ok(!hasRecord(r, 're-requested', { ...SAMPLES['re-requested'], branch: 'renovate/uv' }));
  });

  test('skipped counts only as the LATEST skipped record: it is posted when (state, reason) changes', () => {
    const r = recs(['skipped', { state: 'paused', reason: 'label' }], ['skipped', { state: 'running', reason: 'resumed' }]);
    assert.ok(hasRecord(r, 'skipped', { state: 'running', reason: 'resumed' }));
    assert.ok(!hasRecord(r, 'skipped', { state: 'paused', reason: 'label' }), 'an older skipped record does not suppress a change back');
  });

  test('missing-record is keyed by (pr, merge)', () => {
    const r = recs(['missing-record', SAMPLES['missing-record']]);
    assert.ok(hasRecord(r, 'missing-record', { pr: 152, merge: sha('m') }));
  });

  test('a record from another author never satisfies a key', () => {
    const { records } = readRecords([comment(formatRecord('merged', SAMPLES.merged), OTHER)], { author: MERGER });
    assert.ok(!hasRecord(records, 'merged', { pr: 152, head: sha('a') }));
  });
});
