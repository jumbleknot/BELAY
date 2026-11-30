// The proposal stage change as a library (feature 021; contracts/libraries.md). An adopting repository calls it from
// its own backlog tool with its own forge access (the port), instead of porting backlog.mjs stage by hand (#116 item 7).
// Every decision and the order of writes live here; credentials, the origin guard and output stay with the caller.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { moveProposalStage, ProposalStageRefusal } from '../lib/proposal-stage.mjs';

const LABELS = [
  { id: 1, name: 'type/proposal' }, { id: 2, name: 'status/needs-spec' }, { id: 3, name: 'status/spec-in-progress' },
  { id: 4, name: 'status/ready-to-plan' }, { id: 5, name: 'status/in-engineering' }, { id: 6, name: 'status/merged' },
  { id: 7, name: 'status/bot-managed' }, { id: 8, name: 'priority/p2' }, { id: 9, name: 'type/bug' },
];
const BRANCH = '021-probe';
const SPEC = 'specs/021-probe';
const trailer = (stage, branch = BRANCH) => `Text.\n\n<!-- pdlc-stage: stage=${stage} branch=${branch} spec=${SPEC}/ -->`;

function fakePort({ labels = ['type/proposal', 'status/needs-spec', 'priority/p2'], state = 'open', pull = false, comments = [], fail } = {}) {
  const writes = [];
  const issue = { number: 42, state, labels: labels.map((name) => ({ name })), ...(pull ? { pull_request: {} } : {}) };
  const maybeFail = (op) => { if (fail === op) { const e = new Error(`${op} failed`); e.code = 'transport'; throw e; } };
  const port = {
    async getIssue(n) { maybeFail('getIssue'); assert.equal(n, 42); return structuredClone(issue); },
    async listComments(n) { assert.equal(n, 42); return comments.map((body) => ({ body })); },
    async listLabels() { return LABELS; },
    async comment(n, body) { maybeFail('comment'); writes.push(['comment', n, body]); },
    async removeLabel(n, id) { writes.push(['removeLabel', n, id]); },
    async addLabel(n, id) { writes.push(['addLabel', n, id]); },
  };
  return { port, writes };
}

test('021 US1-AC1: ready → spec-in-progress comments with its trailer first, then swaps the one stage label', async () => {
  const f = fakePort();
  assert.deepEqual(await moveProposalStage(f.port, { number: 42, target: 'spec-in-progress', branch: BRANCH, spec: SPEC }), { status: 'moved', from: 'ready' });
  assert.deepEqual(f.writes, [
    ['comment', 42, `Spec started on branch \`${BRANCH}\` in \`${SPEC}/\` (Claude Code).\n\n<!-- pdlc-stage: stage=spec-in-progress branch=${BRANCH} spec=${SPEC}/ -->`],
    ['removeLabel', 42, 2],
    ['addLabel', 42, 3],
  ]);
});

test('021 US1-AC1: ready-to-plan → in-engineering uses the planning text', async () => {
  const f = fakePort({ labels: ['type/proposal', 'status/ready-to-plan'], comments: [trailer('ready-to-plan')] });
  assert.deepEqual(await moveProposalStage(f.port, { number: 42, target: 'in-engineering', branch: BRANCH, spec: SPEC }), { status: 'moved', from: 'ready-to-plan' });
  assert.equal(f.writes[0][2], `Planning started on branch \`${BRANCH}\`. The spec is locked from Claude Desktop.\n\n<!-- pdlc-stage: stage=in-engineering branch=${BRANCH} spec=${SPEC}/ -->`);
  assert.deepEqual(f.writes.slice(1), [['removeLabel', 42, 4], ['addLabel', 42, 5]]);
});

test('021 US1-AC2: already at that stage on that branch writes nothing and says so', async () => {
  const f = fakePort({ labels: ['type/proposal', 'status/in-engineering'], comments: [trailer('in-engineering')] });
  assert.deepEqual(await moveProposalStage(f.port, { number: 42, target: 'in-engineering', branch: BRANCH, spec: SPEC }), { status: 'already', from: 'in-engineering' });
  assert.deepEqual(f.writes, []);
});

test('021 US1-AC3: every refusal throws ProposalStageRefusal ending "nothing was written", and writes nothing', async () => {
  const cases = [
    [{}, { target: 'merged' }, /spec-in-progress or in-engineering only/],
    [{}, { branch: '' }, /needs --branch/],
    [{}, { branch: 'bad branch name' }, /./],
    [{ pull: true }, {}, /is a pull request, not a proposal/],
    [{ labels: ['type/bug', 'status/needs-spec'] }, {}, /is not labelled type\/proposal/],
    [{ labels: ['type/proposal', 'status/needs-spec', 'status/bot-managed'] }, {}, /carries status\/bot-managed/],
    [{ state: 'closed' }, {}, /is closed/],
    [{ labels: ['type/proposal', 'status/proposal-draft'] }, {}, /./],
    [{ labels: ['type/proposal', 'status/in-engineering'] }, {}, /cannot move/],
  ];
  for (const [world, args, why] of cases) {
    const f = fakePort(world);
    await assert.rejects(
      moveProposalStage(f.port, { number: 42, target: 'spec-in-progress', branch: BRANCH, spec: SPEC, ...args }),
      (e) => e instanceof ProposalStageRefusal && why.test(e.message) && /nothing was written$/.test(e.message),
      JSON.stringify([world, args]),
    );
    assert.deepEqual(f.writes, [], JSON.stringify([world, args]));
  }
});

test('021: a port error is not a refusal: it propagates unchanged, so the caller keeps its exit codes', async () => {
  for (const op of ['getIssue', 'comment']) {
    const f = fakePort({ fail: op });
    await assert.rejects(moveProposalStage(f.port, { number: 42, target: 'spec-in-progress', branch: BRANCH, spec: SPEC }),
      (e) => !(e instanceof ProposalStageRefusal) && e.code === 'transport');
  }
});

test('021: a repository missing a stage label is refused before the comment, so nothing is half-written', async () => {
  const f = fakePort();
  f.port.listLabels = async () => LABELS.filter((l) => l.name !== 'status/spec-in-progress');
  await assert.rejects(moveProposalStage(f.port, { number: 42, target: 'spec-in-progress', branch: BRANCH, spec: SPEC }),
    (e) => e instanceof ProposalStageRefusal && /has no status\/spec-in-progress label; nothing was written$/.test(e.message));
  assert.deepEqual(f.writes, []);
});

// ── feature 023: finishing a move that stopped after its comment (backlog item #124, item 4) ────────────────────
// The write order is comment, remove the old label, add the new one, so an interruption leaves one of two states.
// A re-run whose latest trailer already names the target stage, branch and spec makes only the missing label writes.

test('023 US3-AC1: trailer posted, old label still there → swap the labels, no second comment, resumed', async () => {
  const f = fakePort({ labels: ['type/proposal', 'status/ready-to-plan'], comments: [trailer('ready-to-plan'), trailer('in-engineering')] });
  assert.deepEqual(await moveProposalStage(f.port, { number: 42, target: 'in-engineering', branch: BRANCH, spec: SPEC }), { status: 'resumed', from: 'ready-to-plan' });
  assert.deepEqual(f.writes, [['removeLabel', 42, 4], ['addLabel', 42, 5]]);
});

test('023 US3-AC2: trailer posted, old label removed, new one missing → add it only, resumed', async () => {
  const f = fakePort({ labels: ['type/proposal', 'priority/p2'], comments: [trailer('spec-in-progress')] });
  assert.deepEqual(await moveProposalStage(f.port, { number: 42, target: 'spec-in-progress', branch: BRANCH, spec: SPEC }), { status: 'resumed', from: null });
  assert.deepEqual(f.writes, [['addLabel', 42, 3]]);
});

test('023: a target-stage trailer on ANOTHER branch is not a resumable move: the normal rules apply', async () => {
  const other = fakePort({ labels: ['type/proposal', 'status/ready-to-plan'], comments: [trailer('in-engineering', '021-other')] });
  assert.deepEqual(await moveProposalStage(other.port, { number: 42, target: 'in-engineering', branch: BRANCH, spec: SPEC }), { status: 'moved', from: 'ready-to-plan' });
  assert.equal(other.writes[0][0], 'comment');
  const none = fakePort({ labels: ['type/proposal'], comments: [trailer('in-engineering', '021-other')] });
  await assert.rejects(moveProposalStage(none.port, { number: 42, target: 'in-engineering', branch: BRANCH, spec: SPEC }), /no stage label/);
  assert.deepEqual(none.writes, []);
});

test('023: a held label the move does not allow is still refused, even with a matching trailer', async () => {
  const f = fakePort({ labels: ['type/proposal', 'status/needs-spec'], comments: [trailer('in-engineering')] });
  await assert.rejects(moveProposalStage(f.port, { number: 42, target: 'in-engineering', branch: BRANCH, spec: SPEC }), ProposalStageRefusal);
  assert.deepEqual(f.writes, []);
});
