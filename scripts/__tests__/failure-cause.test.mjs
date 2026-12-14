// Feature 026 (T048): is a red bot PR's failure caused by its change? (research R11, data-model.md "Failure cause").
// A retry is earned only when EVERY failing required job's digest, posted by accounts.ciDigest for the current head,
// matches a measured signature. Anything else is caused by the change: a wrong "not caused" retries a real failure.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { SIGNATURES, parseDigest, classify, usableDigests, jobOf } from '../lib/failure-cause.mjs';

const HEAD = 'a1b2c3d4'.padEnd(40, '0');
const OLD = 'ffff0000'.padEnd(40, '0');
const DIGESTER = 'digest-bot';
const TRANSPORT = '[osv-scanner] TRANSPORT/SERVICE ERROR — the advisory service could not be reached, so this is NOT a security finding';

/** A digest comment as scripts/ci-failure-digest.mjs builds it (buildDigest: marker, title, the row table). */
const digest = (job, { step = 'sast-static-scan', commit = HEAD, tail = TRANSPORT } = {}) => [
  `<!-- ci-digest:job=${job} -->`,
  `### ❌ CI failure — \`guardrails\` / \`${job}\``,
  '',
  '| | |',
  '|---|---|',
  `| **Commit** | \`${commit.slice(0, 8)}\` |`,
  '| **PR** | #12 |',
  `| **Failing step** | ${step} |`,
  '| **Run** | `412` |',
  '',
  '```',
  tail,
  '```',
].join('\n');
const comment = (body, login = DIGESTER, n = 1) => ({ body, user: { login }, html_url: `https://forge.example/pulls/12#issuecomment-${n}`, created_at: '2026-12-14T10:00:00Z' });

describe('the signature table', () => {
  test('holds exactly one measured signature, advisory-source-unreachable, with the data-model fields', () => {
    assert.deepEqual(SIGNATURES.map((s) => s.id), ['advisory-source-unreachable']);
    const [s] = SIGNATURES;
    for (const k of ['id', 'step', 'logTail', 'measured']) assert.ok(s[k], `signature lacks ${k}`);
    assert.match(s.measured, /scanner-retry\.mjs/, 'measured cites where the message comes from');
  });

  test('it matches the scanner-retry.mjs message on the SCA steps, and nowhere else', () => {
    assert.equal(classify(['sast'], [parseDigest(digest('sast'))]).caused, 'not-change');
    assert.equal(classify(['sast'], [parseDigest(digest('sast', { step: 'advisory-check' }))]).caused, 'not-change');
    assert.equal(classify(['sast'], [parseDigest(digest('sast', { step: 'sast-gate' }))]).caused, 'change', 'the message on another step');
    assert.equal(classify(['sast'], [parseDigest(digest('sast', { tail: 'Error: 3 findings above the threshold' }))]).caused, 'change', 'another message on the step');
  });

  test('the message it matches is the one scanner-retry.mjs really throws', async () => {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync(new URL('../lib/scanner-retry.mjs', import.meta.url), 'utf8');
    assert.match(src, /TRANSPORT\/SERVICE ERROR — the advisory service could not be reached/);
  });
});

describe('classify (data-model.md Failure cause.caused)', () => {
  test('not-change only when every failing required job matches, naming the signatures', () => {
    const v = classify(['guardrails', 'sast'], [parseDigest(digest('guardrails')), parseDigest(digest('sast'))]);
    assert.deepEqual(v, { caused: 'not-change', signatures: ['advisory-source-unreachable'] });
  });

  test('one unclassified failing job makes the whole PR caused by the change', () => {
    const v = classify(['guardrails', 'sast'], [parseDigest(digest('guardrails', { step: 'guardrails-test', tail: 'AssertionError' })), parseDigest(digest('sast'))]);
    assert.equal(v.caused, 'change');
  });

  test('a failing job with no digest is caused by the change', () => {
    assert.equal(classify(['guardrails', 'sast'], [parseDigest(digest('sast'))]).caused, 'change');
  });

  test('no failing jobs, or no digests, is caused by the change (never retried by default)', () => {
    assert.equal(classify([], []).caused, 'change');
    assert.equal(classify(['sast'], []).caused, 'change');
  });

  test('a timed-out step (the digest appends ⏱) is not a transport failure', () => {
    assert.equal(classify(['sast'], [parseDigest(digest('sast', { step: 'sast-static-scan — ⏱ timed out after 20m' }))]).caused, 'change');
  });
});

describe('usableDigests: only accounts.ciDigest, only the current head', () => {
  test('a digest from another author is ignored, and listed with its link', () => {
    const r = usableDigests([comment(digest('sast'), 'someone')], { author: DIGESTER, head: HEAD, pr: 12 });
    assert.deepEqual(r.digests, []);
    assert.equal(r.ignored.length, 1);
    assert.equal(r.ignored[0].author, 'someone');
    assert.match(r.ignored[0].url, /issuecomment-1/);
  });

  test('a digest for an older head is ignored, and is not an ignored record either', () => {
    const r = usableDigests([comment(digest('sast', { commit: OLD }))], { author: DIGESTER, head: HEAD });
    assert.deepEqual(r, { digests: [], ignored: [] });
  });

  test('a digest from accounts.ciDigest for the head counts', () => {
    const r = usableDigests([comment('an ordinary comment'), comment(digest('sast'))], { author: DIGESTER, head: HEAD });
    assert.equal(r.digests.length, 1);
    assert.equal(parseDigest(r.digests[0]).job, 'sast');
  });

  test('refuses to run without the author whose digests count', () => {
    assert.throws(() => usableDigests([], { head: HEAD }), /accounts\.ciDigest/);
  });
});

describe('parseDigest and jobOf', () => {
  test('reads the job, the short commit and the failing step', () => {
    const d = parseDigest(digest('sast'));
    assert.equal(d.job, 'sast');
    assert.equal(d.commit, HEAD.slice(0, 8));
    assert.equal(d.step, 'sast-static-scan');
  });

  test('a body without the marker is not a digest', () => assert.equal(parseDigest('no marker'), null));

  test('a required context names the job its digest is posted under', () => {
    assert.equal(jobOf('guardrails / sast (pull_request)'), 'sast');
    assert.equal(jobOf('guardrails / guardrails (push)'), 'guardrails');
  });
});
