// Feature 026 (T052): is a red bot PR's failure caused by its change? (research R11, data-model.md "Failure cause";
// a port of MCM's scripts/lib/failure-cause.mjs). An ordered table of MEASURED signatures, each a failing step plus a
// log-tail pattern. A PR is `not-change` only when every failing required job's digest matches one. No match, no
// digest, or a digest another account posted is `change` (FR-019): a wrong "not caused" retries a real failure, while
// a wrong "caused" only leaves a PR for a person. The table grows only by PR, and only from a measured failure.
// Node built-ins only: the controller's job runs no install.

/** The measured signatures, in order: the first match wins. */
export const SIGNATURES = Object.freeze([
  Object.freeze({
    id: 'advisory-source-unreachable',
    // The steps whose scanners retry through scripts/lib/scanner-retry.mjs: guardrails' SCA scan, and the advisory
    // check's scan (renovate.yml job advisory-check). Image scans do not run on a bot PR, so they are not listed.
    step: /^(?:sast-static-scan|advisory-check)$/,
    logTail: /TRANSPORT\/SERVICE ERROR — the advisory service could not be reached/,
    measured: 'scripts/lib/scanner-retry.mjs retryTransient exhaustion message (BELAY\'s own scanners); seen in MCM run 3328 (osv.dev), item #449',
  }),
]);

const DIGEST_MARKER = /<[!]--\s*ci-digest:job=([^\s>]+)\s*-->/;

/** Read one digest comment (scripts/ci-failure-digest.mjs buildDigest): `{job, commit, step, text}`, or null. */
export function parseDigest(body) {
  const text = String(body ?? '');
  const m = DIGEST_MARKER.exec(text);
  if (!m) return null;
  const commit = /\|\s*\*\*Commit\*\*\s*\|\s*`([0-9a-f]{7,40})`/.exec(text)?.[1] ?? null;
  const rawStep = /\|\s*\*\*Failing step\*\*\s*\|\s*([^|\n]+?)\s*\|/.exec(text)?.[1] ?? '';
  // A step with a suffix (the digest appends `— ⏱ <reason>` to a timed-out step) is not a bare step name.
  const step = /^[a-z0-9][a-z0-9-]*$/.test(rawStep) ? rawStep : null;
  return { job: m[1], commit, step, text };
}

/** `guardrails / sast (pull_request)` → `sast`: the job (GITHUB_JOB) a required context's digest is posted under. */
export const jobOf = (context) => String(context).replace(/\s*\((?:push|pull_request)\)\s*$/, '').split('/').at(-1).trim();

/**
 * The verdict for one PR head (data-model.md Failure cause): `not-change` only when every failing job has a digest
 * that matches a signature. `failingJobs` are job names; `digests` are parsed digests (usableDigests, then parseDigest).
 * @returns {{caused: 'change' | 'not-change', signatures: string[]}}
 */
export function classify(failingJobs, digests) {
  const caused = { caused: 'change', signatures: [] };
  if (!Array.isArray(failingJobs) || failingJobs.length === 0) return caused;
  const ids = [];
  for (const job of failingJobs) {
    const d = (digests ?? []).find((x) => x?.job === job);
    const hit = d?.step ? SIGNATURES.find((s) => s.step.test(d.step) && s.logTail.test(d.text)) : null;
    if (!hit) return caused;
    if (!ids.includes(hit.id)) ids.push(hit.id);
  }
  return { caused: 'not-change', signatures: ids };
}

/**
 * The digests on one PR that may count (FR-013): for `head`, posted by `author` (the policy's accounts.ciDigest). The
 * same body from any other login is an ignored record, listed with its link. Comments that are not digests, or are
 * digests for another head, are in neither list. Returns digest bodies, newest first.
 */
export function usableDigests(comments, { author, head, pr } = {}) {
  if (typeof author !== 'string' || !author) throw new Error('usableDigests needs the author whose digests count (policy accounts.ciDigest)');
  const digests = [];
  const ignored = [];
  for (const c of comments ?? []) {
    const body = c?.body ?? '';
    const d = parseDigest(body);
    if (!d?.commit || !String(head).startsWith(d.commit)) continue;
    const login = c?.user?.login ?? null;
    if (login === author) digests.push(body);
    else ignored.push({ source: 'ci-digest', kind: d.job, author: login, url: c?.html_url ?? null, at: c?.created_at ?? null, ...(pr === undefined ? {} : { pr }) });
  }
  return { digests: digests.reverse(), ignored };
}
