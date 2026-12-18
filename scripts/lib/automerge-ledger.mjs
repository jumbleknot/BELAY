// Feature 026: the automerge ledger. One issue whose labels are the controller's state and whose comments are its
// records (contracts/automerge-ledger.md, data-model.md "Merging state", "Automatic merge record").
// Ported from MCM:scripts/lib/automerge-ledger.mjs (features 117, 118), with these BELAY changes:
//   - `deploy` is renamed `main-run`: BELAY has no deploy, so a merge is judged by main's own guardrails run (R7);
//   - `missing-record` is new: a `merged` record that could not be back-filled halts merging (FR-032);
//   - an absent field is omitted rather than written as `-`, and only the LAST trailer in a body is read, anchored
//     at the start of a line, so a `>`-quoted record is not a record at all.
// A comment counts only when the merging account (policy accounts.automerge) posted it (FR-031). A valid trailer
// from anyone else is returned in `ignored[]`, for the weekly report, and never decides anything. Node built-ins only.

export const PAUSED = 'automerge/paused';
export const STOPPED = 'automerge/stopped';
/** On a bot PR carrying a commit the dependency bot did not make: never rebuilt automatically; merges when green. */
export const NON_BOT_WORK = 'automerge/non-bot-work';

/** Trailer fields, in the order they are written. */
export const FIELDS = Object.freeze(['pr', 'branch', 'head', 'updates', 'cause', 'prs', 'merge', 'outcome', 'combined', 'run', 'state', 'reason']);

/** Each kind's required fields (contracts/automerge-ledger.md, "Record format"). */
export const KINDS = Object.freeze({
  merged: ['pr', 'branch', 'head', 'updates', 'merge', 'run'],
  'main-run': ['merge', 'outcome', 'run'],
  retried: ['pr', 'branch', 'updates', 'cause', 'run'],
  rebased: ['pr', 'head'],
  'shared-failure': ['cause', 'prs'],
  're-requested': ['cause', 'branch', 'updates'],
  skipped: ['state', 'reason'],
  'missing-record': ['pr', 'merge'],
});

export const OUTCOMES = Object.freeze(['passed', 'failed', 'cancelled']);

/**
 * A main-run record's optional `combined`: the state of EVERY context on the judged commit, required or not — what the
 * forge's red/green mark shows. `outcome` reads only the required checks (it drives the stop rule); `combined` is the
 * record's answer to "is main green", so a reader never takes "passed" for green (2026-12-18). Absent on older records.
 */
export const COMBINED = Object.freeze(['success', 'failure', 'pending']);

/** Idempotency keys (data-model.md). `skipped` is keyed by change, not by presence: see hasRecord. */
const KEYS = Object.freeze({
  merged: ['pr', 'head'],
  'main-run': ['merge'],
  retried: ['pr', 'branch', 'updates', 'cause'],
  rebased: ['pr', 'head'],
  'shared-failure': ['cause'],
  're-requested': ['cause', 'branch', 'updates'],
  skipped: ['state', 'reason'],
  'missing-record': ['pr', 'merge'],
});

/** At most this many rebases per (pr, updates); after that the conflict is reported and left to a person. */
export const REBASE_CAP = 3;

/** A trailer value's syntax. Anything else is percent-encoded, so `%` itself is encoded too. */
const VALUE_CHAR = /[A-Za-z0-9._/:#-]/;
const encode = (v) => [...String(v)].map((ch) => (VALUE_CHAR.test(ch) ? ch : encodeURIComponent(ch).replace(/[!'()*~]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`))).join('');
const decode = (v) => {
  try {
    return decodeURIComponent(v);
  } catch {
    return v;
  }
};

const TRAILER = /^<!-- dep-automerge: kind=([a-z-]+)((?: [a-z]+=[A-Za-z0-9._/:#%-]+)*) -->[ \t]*$/gm;
const present = (v) => v !== undefined && v !== null && v !== '';

const sentenceFor = (kind, f) => {
  switch (kind) {
    case 'merged': return `Merged #${f.pr} (${f.branch}) at ${String(f.merge).slice(0, 7)}.`;
    case 'main-run': return `The run on main after ${String(f.merge).slice(0, 7)} ${f.outcome}.`;
    case 'retried': return `Retried #${f.pr} once: every failing job matched ${f.cause}.`;
    case 'rebased': return `Asked Renovate to rebase #${f.pr}.`;
    case 'shared-failure': return `${f.cause} fails on several dependency PRs (${f.prs}).`;
    case 're-requested': return `Re-requested ${f.branch}: ${f.cause} now passes on main.`;
    case 'skipped': return `Automatic merging is ${f.state}: ${f.reason}.`;
    case 'missing-record': return `#${f.pr} was merged as ${String(f.merge).slice(0, 7)} but its record could not be written. Merging is halted until a person looks.`;
    default: return kind;
  }
};

/** One record: a sentence, a blank line, then the trailer as the last line. Throws when a required field is absent. */
export function formatRecord(kind, fields = {}, sentence = sentenceFor(kind, fields)) {
  const need = KINDS[kind];
  if (!need) throw new Error(`unknown ledger record kind ${JSON.stringify(kind)}`);
  const missing = need.filter((f) => !present(fields[f]));
  if (missing.length) throw new Error(`a ${kind} record requires ${missing.join(', ')}`);
  if (present(fields.outcome) && !OUTCOMES.includes(String(fields.outcome))) {
    throw new Error(`outcome must be one of ${OUTCOMES.join(', ')} (got ${JSON.stringify(fields.outcome)})`);
  }
  if (present(fields.combined) && !COMBINED.includes(String(fields.combined))) {
    throw new Error(`combined must be one of ${COMBINED.join(', ')} (got ${JSON.stringify(fields.combined)})`);
  }
  const parts = FIELDS.filter((f) => present(fields[f])).map((f) => `${f}=${encode(fields[f])}`);
  const oneLine = String(sentence).replace(/\s+/g, ' ').trim();
  return `${oneLine}\n\n<!-- dep-automerge: kind=${kind} ${parts.join(' ')} -->\n`;
}

/** The last trailer in a body, as `{kind, ...fields}` (absent fields null); null when there is none. */
export function parseTrailer(body) {
  let last = null;
  for (const m of String(body ?? '').matchAll(TRAILER)) last = m;
  if (!last || !KINDS[last[1]]) return null;
  const rec = { kind: last[1] };
  for (const f of FIELDS) rec[f] = null;
  for (const kv of last[2].trim().split(' ').filter(Boolean)) {
    const i = kv.indexOf('=');
    const k = kv.slice(0, i);
    if (FIELDS.includes(k)) rec[k] = decode(kv.slice(i + 1));
  }
  return rec;
}

/**
 * The ledger's records, oldest first, counted only from `author` (policy accounts.automerge). A comment without a
 * trailer is in neither list; a trailer from any other login (or none) is in `ignored`.
 * @returns {{records: object[], ignored: {source: 'ledger', kind: string, author: string|null, url: string|null, at: string|null}[]}}
 */
export function readRecords(comments, { author } = {}) {
  if (typeof author !== 'string' || !author) {
    throw new Error('readRecords needs the author whose records count (policy accounts.automerge): nothing reads the ledger unfiltered');
  }
  const records = [];
  const ignored = [];
  for (const c of comments ?? []) {
    const rec = parseTrailer(c?.body);
    if (!rec) continue;
    const login = c?.user?.login ?? null;
    const url = c?.html_url ?? null;
    const at = c?.created_at ?? null;
    if (login !== author) {
      ignored.push({ source: 'ledger', kind: rec.kind, author: login, url, at });
      continue;
    }
    records.push({ ...rec, url, at });
  }
  return { records, ignored };
}

const sameKey = (r, key, fields) => key.every((k) => String(r[k] ?? '') === String(fields[k] ?? ''));

/**
 * Is this act already recorded? For `skipped`, only the latest skipped record counts: a state change is posted
 * whenever (state, reason) differs from the last one, so a change back is posted again.
 */
export function hasRecord(records, kind, fields) {
  const key = KEYS[kind];
  if (!key) throw new Error(`no idempotency key for ${JSON.stringify(kind)}`);
  if (kind === 'skipped') {
    const last = [...records].reverse().find((r) => r.kind === 'skipped');
    return Boolean(last) && sameKey(last, key, fields);
  }
  return records.some((r) => r.kind === kind && sameKey(r, key, fields));
}

/** How many rebases were requested for one update set of one PR. */
export function rebaseCount(records, pr, updates) {
  return records.filter((r) => r.kind === 'rebased' && String(r.pr) === String(pr) && r.updates === updates).length;
}
