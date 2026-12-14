// A bot PR carrying a person's commit (feature 026, research R10, data-model.md "Bot PR carrying non-bot work").
//
// Ported from MovieCollectionManager's carriesNonBotWork(). A commit counts as non-bot when its author OR committer
// login is not the bot account; a null login (an email no forge account owns) counts too. That matches Renovate's own
// isBranchModified, which is what makes Renovate stop rebasing such a branch.
//
// The label automerge/non-bot-work is the state (FR-027). Every live pass reconciles it from the commits: added when
// such a commit is there, removed when none remains, and restored if a person removes it by hand. While it is on, the
// controller withholds every rebase-branch= tick, retry and re-request (a tick regenerates the branch and drops the
// person's commit), and the PR still merges when green (FR-029).

import { NON_BOT_WORK } from './automerge-ledger.mjs';

/** Whether any commit `{author, committer}` (logins, null when unlinked) is not by `bot`. */
export function carriesNonBotWork(commits, bot) {
  return (commits ?? []).some((c) => c?.author !== bot || c?.committer !== bot);
}

/**
 * Reconcile the label on one PR. Only a PR opened by one of the bot accounts is touched; it is judged against the
 * account that opened it (the dependency bot, or the security-heal account for its own branch).
 *
 * @param pr      the forge PR: `number`, `user.login`, `labels`
 * @param commits the PR's commits as `{author, committer}` logins
 * @param accounts the policy's `accounts` (`dependencyBot`, `securityHeal`)
 * @param io      `addPrLabel(n, name)`, `removePrLabel(n, name)`, `log`
 * @returns `{nonBotWork, action}` with action 'add', 'remove' or null; null for a PR no bot opened
 */
export async function reconcileLabel(pr, commits, accounts, io, { dryRun = false } = {}) {
  const author = pr?.user?.login;
  if (author == null || (author !== accounts.dependencyBot && author !== accounts.securityHeal)) return null;
  const nonBotWork = carriesNonBotWork(commits, author);
  const has = (pr.labels ?? []).some((l) => (l?.name ?? l) === NON_BOT_WORK);
  const action = nonBotWork && !has ? 'add' : !nonBotWork && has ? 'remove' : null;
  if (action) {
    const log = io.log ?? console.log;
    if (dryRun) log(`[dry-run] would ${action} ${NON_BOT_WORK} ${action === 'add' ? 'to' : 'from'} #${pr.number}`);
    else {
      if (action === 'add') await io.addPrLabel(pr.number, NON_BOT_WORK);
      else await io.removePrLabel(pr.number, NON_BOT_WORK);
      log(`#${pr.number}: ${action === 'add' ? 'carries a commit not by the bot — labelled' : 'no commit by anyone but the bot remains — unlabelled'} ${NON_BOT_WORK}`);
    }
  }
  return { nonBotWork, action };
}
