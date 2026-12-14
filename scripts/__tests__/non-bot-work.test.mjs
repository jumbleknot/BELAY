// Feature 026 (T066): a bot PR carrying a person's commit (research R10, data-model.md "Bot PR carrying non-bot
// work"). Any commit whose author or committer login is not the bot account counts, and so does a null login (an
// unlinked email). The label automerge/non-bot-work is the state: added, removed, and restored after a hand removal,
// on bot PRs only.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { carriesNonBotWork, reconcileLabel } from '../lib/non-bot-work.mjs';
import { NON_BOT_WORK } from '../lib/automerge-ledger.mjs';

const BOT = 'bot';
const HEAL = 'healer';
const commit = (author, committer = author) => ({ sha: 'a'.repeat(40), author, committer });
const pr = (n, { user = BOT, labels = [] } = {}) => ({ number: n, user: { login: user }, head: { ref: `renovate/x-${n}` }, labels: labels.map((name) => ({ name })) });

describe('carriesNonBotWork', () => {
  test('all-bot commits carry no non-bot work', () => {
    assert.equal(carriesNonBotWork([commit(BOT), commit(BOT)], BOT), false);
  });
  test('a non-bot author counts', () => {
    assert.equal(carriesNonBotWork([commit(BOT), commit('person', BOT)], BOT), true);
  });
  test('a non-bot committer counts (a person who amended or rebased the bot commit)', () => {
    assert.equal(carriesNonBotWork([commit(BOT, 'person')], BOT), true);
  });
  test('a null login counts as non-bot (an email no account owns)', () => {
    assert.equal(carriesNonBotWork([commit(null, BOT)], BOT), true);
    assert.equal(carriesNonBotWork([commit(BOT, null)], BOT), true);
  });
  test('no commits carry no work', () => {
    assert.equal(carriesNonBotWork([], BOT), false);
  });
});

/** An io double recording label calls. */
function labelIo() {
  const calls = [];
  return {
    calls,
    addPrLabel: async (n, name) => { calls.push(['add', n, name]); },
    removePrLabel: async (n, name) => { calls.push(['remove', n, name]); },
    log: () => {},
  };
}
const bots = { dependencyBot: BOT, securityHeal: HEAL };

describe('reconcileLabel (the label is the state, FR-027)', () => {
  test('a person\'s commit adds the label', async () => {
    const io = labelIo();
    const r = await reconcileLabel(pr(11), [commit(BOT), commit('person')], bots, io);
    assert.deepEqual(r, { nonBotWork: true, action: 'add' });
    assert.deepEqual(io.calls, [['add', 11, NON_BOT_WORK]]);
  });

  test('a labelled PR that still carries the work is left alone', async () => {
    const io = labelIo();
    const r = await reconcileLabel(pr(11, { labels: [NON_BOT_WORK] }), [commit('person')], bots, io);
    assert.deepEqual(r, { nonBotWork: true, action: null });
    assert.deepEqual(io.calls, []);
  });

  test('the label comes back after a person removes it by hand', async () => {
    const io = labelIo();
    // Pass 1 adds it; a person removes it; pass 2 sees no label and the same commits, and adds it again.
    await reconcileLabel(pr(11), [commit('person')], bots, io);
    const r = await reconcileLabel(pr(11, { labels: [] }), [commit('person')], bots, io);
    assert.equal(r.action, 'add');
    assert.deepEqual(io.calls, [['add', 11, NON_BOT_WORK], ['add', 11, NON_BOT_WORK]]);
  });

  test('it is removed when no such commit remains (the bot rebuilt the branch)', async () => {
    const io = labelIo();
    const r = await reconcileLabel(pr(11, { labels: [NON_BOT_WORK] }), [commit(BOT)], bots, io);
    assert.deepEqual(r, { nonBotWork: false, action: 'remove' });
    assert.deepEqual(io.calls, [['remove', 11, NON_BOT_WORK]]);
  });

  test('an unlabelled all-bot PR is not touched', async () => {
    const io = labelIo();
    assert.deepEqual(await reconcileLabel(pr(11), [commit(BOT)], bots, io), { nonBotWork: false, action: null });
    assert.deepEqual(io.calls, []);
  });

  test('a security-heal PR is judged against the security-heal account', async () => {
    const io = labelIo();
    assert.equal((await reconcileLabel(pr(12, { user: HEAL }), [commit(HEAL)], bots, io)).nonBotWork, false);
    assert.equal((await reconcileLabel(pr(12, { user: HEAL }), [commit(BOT)], bots, io)).nonBotWork, true);
  });

  test('only bot PRs are touched: a person\'s own PR gets no label, whatever its commits', async () => {
    const io = labelIo();
    assert.equal(await reconcileLabel(pr(13, { user: 'person' }), [commit('person')], bots, io), null);
    assert.equal(await reconcileLabel(pr(13, { user: 'person', labels: [NON_BOT_WORK] }), [commit(BOT)], bots, io), null);
    assert.deepEqual(io.calls, []);
  });

  test('a dry run says what it would do and calls nothing', async () => {
    const io = labelIo();
    const lines = [];
    const r = await reconcileLabel(pr(11), [commit('person')], bots, { ...io, log: (l) => lines.push(l) }, { dryRun: true });
    assert.deepEqual(r, { nonBotWork: true, action: 'add' });
    assert.deepEqual(io.calls, []);
    assert.match(lines.join('\n'), /\[dry-run\] would add automerge\/non-bot-work to #11/);
  });
});
