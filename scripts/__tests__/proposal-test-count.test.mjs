// The test-count comment as a library (feature 021; contracts/libraries.md). The caller counts with its own counter
// and passes the numbers; the library decides whether and where to comment, with BELAY's wording.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { postTestCount, testCountBody } from '../lib/proposal-test-count.mjs';

const HEAD = 'a'.repeat(40);
const BASE = 'b'.repeat(40);
const spec = (input) => `# Spec\n\n**Input**: User description: "${input}"\n`;

function fakePort({ labels = ['type/proposal', 'status/in-engineering'], state = 'open', pull = false } = {}) {
  const writes = [];
  return {
    writes,
    port: {
      async getIssue(n) { return { number: n, state, labels: labels.map((name) => ({ name })), ...(pull ? { pull_request: {} } : {}) }; },
      async comment(n, body) { writes.push([n, body]); },
    },
  };
}

test('021 US2-AC1: baseline and close-out post today\'s texts on the one proposal the spec names', async () => {
  const base = fakePort();
  assert.deepEqual(await postTestCount(base.port, { specText: spec('Proposal #42: x'), point: 'baseline', head: HEAD, branch: '021-x', count: 2001 }), { posted: 42 });
  assert.deepEqual(base.writes, [[42, 'Test baseline at aaaaaaa on branch `021-x`: 2001 test declarations.']]);
  const close = fakePort();
  assert.deepEqual(await postTestCount(close.port, { specText: spec('Proposal #42: x'), point: 'close-out', head: HEAD, branch: '021-x', count: 2024, base: BASE, delta: 23 }), { posted: 42 });
  assert.deepEqual(close.writes, [[42, 'Test count at aaaaaaa on branch `021-x`: 2024 test declarations (+23 since the merge base bbbbbbb).']]);
  assert.equal(testCountBody({ point: 'close-out', head: HEAD, branch: 'b', count: 1, base: BASE, delta: -2 }), 'Test count at aaaaaaa on branch `b`: 1 test declarations (-2 since the merge base bbbbbbb).');
});

test('021 US2-AC2: each skip reason posts nothing and says why', async () => {
  const cases = [
    [{}, spec('a plain description'), /not from a proposal/],
    [{}, spec('Proposal #42: x and Proposal #43: y'), /more than one proposal \(#42, #43\)/],
    [{ labels: ['type/bug'] }, spec('Proposal #42: x'), /item #42 is not a proposal/],
    [{ pull: true }, spec('Proposal #42: x'), /item #42 is not a proposal/],
    [{ labels: ['type/proposal', 'status/bot-managed'] }, spec('Proposal #42: x'), /item #42 is bot-managed/],
    [{ state: 'closed' }, spec('Proposal #42: x'), /proposal #42 is not open/],
  ];
  for (const [world, specText, why] of cases) {
    const f = fakePort(world);
    const r = await postTestCount(f.port, { specText, point: 'baseline', head: HEAD, branch: 'b', count: 1 });
    assert.match(r.skipped, why, JSON.stringify(world));
    assert.deepEqual(f.writes, []);
  }
});

// ── feature 023: an adopter's own detail line (backlog item #124) ────────────────────────────────────────────────
test('023 US5-AC1: a detail ends the comment as its own paragraph; blank or absent leaves today\'s text', async () => {
  const at = { point: 'close-out', head: HEAD, branch: 'b', count: 3056, base: BASE, delta: 12 };
  const plain = 'Test count at aaaaaaa on branch `b`: 3056 test declarations (+12 since the merge base bbbbbbb).';
  assert.equal(testCountBody({ ...at, detail: '  node-test 2744, playwright 312 ' }), `${plain}\n\nnode-test 2744, playwright 312`);
  for (const detail of [undefined, '', '   ']) assert.equal(testCountBody({ ...at, detail }), plain);
  const f = fakePort();
  await postTestCount(f.port, { specText: spec('Proposal #42: x'), ...at, detail: 'node-test 2744' });
  assert.deepEqual(f.writes, [[42, `${plain}\n\nnode-test 2744`]]);
});
