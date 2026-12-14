// Feature 026 (T049): the one-character Dependency Dashboard tick (research R12, port of MCM's
// scripts/lib/renovate-dashboard.mjs). Re-read the live body, take the key from it, refuse an absent or duplicated
// box, report a ticked one as done without writing, and write a body that differs by exactly one character.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { findBoxes, tickCheckbox, tickBody, DashboardError } from '../lib/renovate-dashboard.mjs';

const BODY = [
  'This issue lists Renovate updates and detected dependencies.',
  '',
  '## Rate-Limited',
  '',
  ' - [ ] <!-- unlimit-branch=renovate/uv -->chore(deps): update uv',
  '',
  '## Open',
  '',
  ' - [ ] <!-- rebase-branch=renovate/pin-group -->[chore(deps): update the pin group](../pull/12)',
  ' - [x] <!-- rebase-branch=renovate/nx -->[chore(deps): update nx](../pull/13)',
  '',
].join('\n');

/** A dashboard whose body can change between reads (Renovate rewrites it), recording every write. */
function dashboard(...bodies) {
  const reads = [...bodies];
  const io = { writes: [], reads: 0 };
  io.readBody = async () => { io.reads += 1; return reads.length > 1 ? reads.shift() : reads[0]; };
  io.writeBody = async (b) => { io.writes.push(b); };
  return io;
}
const diffCount = (a, b) => [...a].filter((ch, i) => ch !== b[i]).length;

describe('findBoxes', () => {
  test('lists each branch box with its section, key and state', () => {
    const boxes = findBoxes(BODY);
    assert.deepEqual(boxes.map((b) => [b.section, b.key, b.branch, b.checked]), [
      ['Rate-Limited', 'unlimit-branch', 'renovate/uv', false],
      ['Open', 'rebase-branch', 'renovate/pin-group', false],
      ['Open', 'rebase-branch', 'renovate/nx', true],
    ]);
  });
});

describe('tickCheckbox', () => {
  test('ticks the one box, and the written body differs by exactly one character', async () => {
    const io = dashboard(BODY);
    const r = await tickCheckbox(io, 'renovate/pin-group', { key: 'rebase-branch' });
    assert.deepEqual(r, { status: 'ticked', marker: 'rebase-branch=renovate/pin-group' });
    assert.equal(io.writes.length, 1);
    assert.equal(io.writes[0].length, BODY.length);
    assert.equal(diffCount(BODY, io.writes[0]), 1);
    assert.match(io.writes[0], /- \[x\] <!-- rebase-branch=renovate\/pin-group -->/);
  });

  test('re-reads the live body: a box Renovate removed since the caller looked is absent, and nothing is written', async () => {
    const live = BODY.replace(/^.*renovate\/pin-group.*$/m, '');
    const io = dashboard(live);
    assert.equal((await tickCheckbox(io, 'renovate/pin-group')).status, 'absent');
    assert.equal(io.reads, 1);
    assert.deepEqual(io.writes, []);
  });

  test('takes the key from the body: an unlimit box is ticked as unlimit, not guessed as rebase', async () => {
    const io = dashboard(BODY);
    assert.equal((await tickCheckbox(io, 'renovate/uv')).marker, 'unlimit-branch=renovate/uv');
  });

  test('refuses a box that occurs twice, writing nothing', async () => {
    const twice = `${BODY}\n - [ ] <!-- rebase-branch=renovate/pin-group -->again\n`;
    const io = dashboard(twice);
    assert.equal((await tickCheckbox(io, 'renovate/pin-group', { key: 'rebase-branch' })).status, 'ambiguous');
    assert.deepEqual(io.writes, []);
  });

  test('reports a box already ticked as done, without writing', async () => {
    const io = dashboard(BODY);
    assert.equal((await tickCheckbox(io, 'renovate/nx')).status, 'already-ticked');
    assert.deepEqual(io.writes, []);
  });
});

describe('tickBody', () => {
  test('throws a coded DashboardError instead of guessing', () => {
    assert.throws(() => tickBody(BODY, 'rebase-branch=renovate/none'), (e) => e instanceof DashboardError && e.code === 'absent');
    assert.throws(() => tickBody(BODY, 'rebase-branch=renovate/nx'), (e) => e instanceof DashboardError && e.code === 'already-ticked');
  });
});
