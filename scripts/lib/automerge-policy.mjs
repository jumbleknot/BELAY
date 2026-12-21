// Feature 026: the dependency auto-merge policy. Load it, validate it, and judge one PR against it
// (contracts/automerge-policy.md, data-model.md "Auto-merge policy", "Account settings", "Eligibility verdict").
// Ported from MCM:scripts/lib/automerge-policy.mjs (features 117, 118), with BELAY's four accounts, regex branch
// patterns, and the pin-only and deletion-only path rules.
//
// Node built-ins only: the controller's workflow runs no `pnpm install`. So the schema is checked by the small
// validator below, which implements exactly the JSON Schema keywords the policy schema uses (its description lists
// them). A keyword it does not know is refused rather than ignored, so the schema cannot silently outgrow it.

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { DETECTORS } from './pin-line-detectors.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
export const POLICY_PATH = '.forgejo/dependency-automerge-policy.json';
export const SCHEMA_PATH = 'scripts/schemas/dependency-automerge-policy.schema.json';

/**
 * Paths the policy must never let an automatic merge change: the policy itself, its schema, the controller, its
 * workflow, its libraries and renovate.json (FR-004). Each must be matched by some `neverAutomerge` glob; a broader
 * glob such as `scripts/**` satisfies `scripts/lib/**`. Checked against a representative file under each.
 */
export const SELF_EXCLUSIONS = Object.freeze([
  POLICY_PATH,
  SCHEMA_PATH,
  'renovate.json',
  'scripts/dependency-automerge.mjs',
  'scripts/lib/automerge-policy.mjs',
]);

/**
 * The controller's own workflow carries action pins, so the pin-group must be able to bump them. It is covered by
 * `pinOnlyPaths` (only detector pin lines may change) or by `neverAutomerge`; the delivered policy uses pin-only
 * (owner's decision at the P1 checkpoint, research R2).
 */
export const PIN_ONLY_SELF_EXCLUSIONS = Object.freeze(['.forgejo/workflows/dependency-automerge.yml']);

/** Pairs of account roles that must name different accounts (data-model.md "Account settings"). */
const DISTINCT_ACCOUNTS = Object.freeze([
  ['dependencyBot', 'automerge'], // FR-013: the proposer never merges its own work
  ['automerge', 'ciDigest'], // CI_DIGEST_TOKEN reaches pull-request workflows: its posts must never count as records
  ['dependencyBot', 'ciDigest'],
]);

export const LAST_IN_ORDER = 'lock-file-maintenance';

/**
 * Paths whose change must pass an extra check, and that check (feature 026 amendment, 2026-12-18). Deleting an
 * image-allowlist entry is safe only if the image now pinned is clean, which is what image-scan's sweep on the PR's head
 * proves. A policy that lets such a path change must list the context for it in `extraRequiredContexts`.
 */
export const SCAN_GUARDED = Object.freeze([{ path: 'security/images/allowlist.yaml', context: /^image-scan \/ sweep\b/ }]);

export function loadSchema({ root = ROOT } = {}) {
  return JSON.parse(readFileSync(resolve(root, SCHEMA_PATH), 'utf8'));
}

/** Read and parse the policy file. Throws on an unreadable or malformed file: the caller fails closed. */
export function loadPolicy({ root = ROOT } = {}) {
  return JSON.parse(readFileSync(resolve(root, POLICY_PATH), 'utf8'));
}

const KNOWN_KEYWORDS = new Set([
  '$schema', '$id', 'title', 'description',
  'type', 'const', 'enum', 'required', 'properties', 'additionalProperties', 'items',
  'minItems', 'uniqueItems', 'minLength', 'pattern', 'minimum', 'oneOf',
]);

const typeOf = (v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : Number.isInteger(v) ? 'integer' : typeof v);

/** Validate `value` against `schema` (the keyword subset above). Returns error strings; [] is valid. */
export function validateAgainstSchema(value, schema, path = '$') {
  const errs = [];
  const at = (msg) => errs.push(`${path}: ${msg}`);
  const unknown = Object.keys(schema).filter((k) => !KNOWN_KEYWORDS.has(k));
  if (unknown.length) {
    at(`the schema uses keyword(s) the validator does not implement: ${unknown.join(', ')}`);
    return errs;
  }
  if ('const' in schema && JSON.stringify(value) !== JSON.stringify(schema.const)) at(`must be ${JSON.stringify(schema.const)}`);
  if (schema.enum && !schema.enum.some((e) => JSON.stringify(e) === JSON.stringify(value))) {
    at(`must be one of ${schema.enum.join(', ')} (got ${JSON.stringify(value)})`);
  }
  if (schema.type) {
    const t = typeOf(value);
    const ok = schema.type === 'number' ? t === 'integer' || t === 'number' : t === schema.type;
    if (!ok) {
      at(`must be ${schema.type}`);
      return errs;
    }
  }
  if (typeof value === 'string') {
    if (schema.minLength !== undefined && value.length < schema.minLength) at(`shorter than ${schema.minLength}`);
    if (schema.pattern && !new RegExp(schema.pattern, 'u').test(value)) at(`${JSON.stringify(value)} does not match ${schema.pattern}`);
  }
  if (typeof value === 'number' && schema.minimum !== undefined && value < schema.minimum) at(`${value} is below ${schema.minimum}`);
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) at(`fewer than ${schema.minItems} items`);
    if (schema.uniqueItems && new Set(value.map((v) => JSON.stringify(v))).size !== value.length) at('items are not unique');
    if (schema.items) value.forEach((v, i) => errs.push(...validateAgainstSchema(v, schema.items, `${path}[${i}]`)));
  }
  if (typeOf(value) === 'object') {
    for (const k of schema.required ?? []) if (!(k in value)) at(`missing ${k}`);
    if (schema.additionalProperties === false) {
      for (const k of Object.keys(value)) if (!(k in (schema.properties ?? {}))) at(`unexpected property ${k}`);
    }
    for (const [k, sub] of Object.entries(schema.properties ?? {})) {
      if (k in value) errs.push(...validateAgainstSchema(value[k], sub, `${path}.${k}`));
    }
  }
  if (schema.oneOf) {
    const passing = schema.oneOf.filter((s) => validateAgainstSchema(value, s, path).length === 0).length;
    if (passing !== 1) at(`must match exactly one of ${schema.oneOf.length} alternatives (matched ${passing})`);
  }
  return errs;
}

/** Glob → RegExp: `**\/` is zero or more directories, `**` anything, `*` anything but `/`, `?` one non-`/` char. */
export function globToRegExp(glob) {
  let re = '';
  for (let i = 0; i < glob.length; i += 1) {
    const c = glob[i];
    if (c === '*' && glob[i + 1] === '*') {
      if (glob[i + 2] === '/') {
        re += '(?:.*/)?';
        i += 2;
      } else {
        re += '.*';
        i += 1;
      }
    } else if (c === '*') re += '[^/]*';
    else if (c === '?') re += '[^/]';
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`);
}

export const globMatch = (glob, path) => globToRegExp(glob).test(path);

/**
 * Every problem with a policy: the schema first, then the rules a schema cannot say. Any problem means the
 * controller merges nothing and exits 1. A placeholder (ledgerItem or dashboardItem 0, a ciDigest that is not a
 * login) is a schema problem, so an unfilled policy never merges.
 * @returns {string[]}
 */
export function policyProblems(policy, schema = loadSchema()) {
  const problems = validateAgainstSchema(policy, schema);
  if (typeOf(policy) !== 'object') return problems;

  const accounts = typeOf(policy.accounts) === 'object' ? policy.accounts : {};
  for (const [a, b] of DISTINCT_ACCOUNTS) {
    if (accounts[a] && accounts[a] === accounts[b]) {
      problems.push(`accounts.${a} and accounts.${b} are both ${accounts[a]}: they must be different accounts`);
    }
  }

  const eligible = Array.isArray(policy.eligible) ? policy.eligible : [];
  eligible.forEach((e, i) => {
    if (typeof e?.branchPattern !== 'string') return;
    try {
      new RegExp(e.branchPattern);
    } catch (err) {
      problems.push(`$.eligible[${i}].branchPattern does not compile: ${err.message}`);
    }
  });

  if (Array.isArray(policy.order)) {
    const ids = eligible.map((e) => e?.id);
    const order = policy.order;
    const dupes = order.filter((id, i) => order.indexOf(id) !== i);
    const missing = ids.filter((id) => !order.includes(id));
    const unknown = order.filter((id) => !ids.includes(id));
    if (dupes.length) problems.push(`order names ${[...new Set(dupes)].join(', ')} more than once`);
    if (missing.length) problems.push(`order omits eligible id(s) ${missing.join(', ')}`);
    if (unknown.length) problems.push(`order names id(s) ${unknown.join(', ')} that no eligible entry has`);
    if (ids.includes(LAST_IN_ORDER) && order[order.length - 1] !== LAST_IN_ORDER) {
      problems.push(`order must end with ${LAST_IN_ORDER}: the lock-file refresh merges last (FR-017)`);
    }
  }

  for (const key of ['allowedPaths', 'pinOnlyPaths', 'deletionOnlyPaths', 'neverAutomerge']) {
    for (const g of Array.isArray(policy[key]) ? policy[key] : []) {
      try {
        globToRegExp(String(g));
      } catch (err) {
        problems.push(`${key} glob ${JSON.stringify(g)} does not compile: ${err.message}`);
      }
    }
  }

  const never = Array.isArray(policy.neverAutomerge) ? policy.neverAutomerge : [];
  const unguarded = SELF_EXCLUSIONS.filter((path) => !never.some((g) => globMatch(String(g), path)));
  if (unguarded.length) {
    problems.push(`neverAutomerge must cover ${unguarded.join(', ')}: a PR that changes the policy or its enforcer needs a person (FR-004)`);
  }
  const pinOnly = policy.pinOnlyPaths ?? [];
  const uncovered = PIN_ONLY_SELF_EXCLUSIONS.filter((path) => ![...never, ...pinOnly].some((g) => globMatch(String(g), path)));
  if (uncovered.length) {
    problems.push(`${uncovered.join(', ')} must be covered by neverAutomerge or pinOnlyPaths: only a pin bump to the controller's workflow may merge (FR-004)`);
  }
  const changeable = [...(policy.allowedPaths ?? []), ...(policy.pinOnlyPaths ?? []), ...(policy.deletionOnlyPaths ?? [])];
  for (const { path, context } of SCAN_GUARDED) {
    if (!changeable.some((g) => globMatch(String(g), path))) continue;
    const covered = (policy.extraRequiredContexts ?? []).some((r) => (r?.paths ?? []).some((g) => globMatch(String(g), path)) && (r?.contexts ?? []).some((c) => context.test(String(c))));
    if (!covered) problems.push(`${path} may change, so extraRequiredContexts must require ${context.source.replace(/\\/g, '')} for it: deleting an allowlist entry is safe only when the image now pinned scans clean`);
  }
  return problems;
}

/**
 * The checks one PR must pass: branch protection's `globs`, plus the contexts of every `extraRequiredContexts` rule
 * whose paths the PR's `files` touch. Without its files (null), protection's set alone.
 */
export function requiredGlobsFor(policy, files, globs) {
  const out = [...globs];
  for (const r of policy?.extraRequiredContexts ?? []) {
    if (!(files ?? []).some((f) => r.paths.some((g) => globMatch(g, f.path)))) continue;
    for (const c of r.contexts) if (!out.includes(c)) out.push(c);
  }
  return out;
}

/** An eligible id's position in the merge order; an id outside `order` sorts after every listed one. */
export function orderIndex(policy, id) {
  const i = (policy.order ?? []).indexOf(id);
  return i === -1 ? Infinity : i;
}

// ── one PR against the policy (contracts/automerge-policy.md "Path rules", "Eligibility order") ─────────────────────

/** The line Renovate writes at the foot of every PR body it opens. */
export const RENOVATE_FOOTER = /This PR has been generated by \[(?:Mend )?Renovate/;
/** The trailer security-heal.mjs ends its PR body with: the heal PR's footer. */
export const HEAL_FOOTER = '<!-- security-heal -->';

/** The policy entry for a branch: an exact `branch` first, else the first `branchPattern` (a regex) that matches. */
export function entryFor(branch, policy) {
  const b = String(branch ?? '');
  return policy.eligible.find((e) => e.branch === b)
    ?? policy.eligible.find((e) => typeof e.branchPattern === 'string' && new RegExp(e.branchPattern).test(b))
    ?? null;
}

/**
 * A unified diff (the body of GET /pulls/{n}.diff) as `{path, added[], removed[]}` per file. Forgejo's
 * /pulls/{n}/files carries no patch text, and the pin-only and deletion-only rules judge changed lines.
 */
export function parseUnifiedDiff(text) {
  const files = [];
  let cur = null;
  let inHunk = false;
  let oldPath = null;
  for (const line of String(text ?? '').split('\n')) {
    if (line.startsWith('diff --git ')) {
      const m = /^diff --git a\/(.+?) b\/(.+)$/.exec(line);
      cur = { path: m ? m[2] : line.slice(11), added: [], removed: [] };
      if (m && m[1] !== m[2]) cur.from = m[1];
      files.push(cur);
      inHunk = false;
      oldPath = m ? m[1] : null;
      continue;
    }
    if (!cur) continue;
    if (!inHunk) {
      if (line.startsWith('+++ ')) {
        const target = line.slice(4);
        if (target === '/dev/null') cur.path = oldPath ?? cur.path;
        else if (target.startsWith('b/')) cur.path = target.slice(2);
      }
      if (line.startsWith('@@')) inHunk = true;
      continue;
    }
    if (line.startsWith('@@')) continue;
    if (line.startsWith('+')) cur.added.push(line.slice(1));
    else if (line.startsWith('-')) cur.removed.push(line.slice(1));
  }
  return files;
}

const no = (reason, detail) => ({ eligible: false, reason, detail });
const isPinLine = (path, line) => DETECTORS.some((d) => d.match(path, line).length > 0);

/**
 * A line with its pin values masked: a base image's build stamp, 40- and 64-hex hashes, and dotted versions (with any pre-release suffix), also
 * after an underscore (`trivy_0.76.2_…`, where `\b` never matches). A
 * detector matches a pin-SHAPED SUBSTRING, so "contains a pin" can never mean "is only a pin change" (security
 * review of PR #149). In a pin-only file each added line must equal its removed counterpart once masked.
 */
const maskPins = (line) => line.replace(/^(# renovate-matured: )\d{14}$/, '$1<stamp>').replace(/\b[0-9a-f]{64}\b|\b[0-9a-f]{40}\b/g, '<hash>').replace(/(?<![A-Za-z0-9.])v?\d+(?:\.\d+)+(?:[-+][\w.]+)?(?!\d)/g, '<version>');

/** The first changed line of a pin-only file that is not a pin VALUE change, or undefined when every line is one. */
function nonPinChange(f) {
  const lone = [...f.added, ...f.removed].find((l) => !isPinLine(f.path, l));
  if (lone !== undefined) return lone;
  if (f.added.length !== f.removed.length) return f.added.length > f.removed.length ? f.added[f.removed.length] : f.removed[f.added.length];
  return f.added.find((l, i) => maskPins(l) !== maskPins(f.removed[i]));
}

/**
 * The checks that need no diff: `draft`, `author`, `footer` (and `unmatched` for a branch no entry names). Returns
 * the rejection, or null to go on. The author is the identity check; footer, branch and table never stand in for it
 * (FR-011, research R3).
 */
export function preCheck(pr, policy) {
  if (pr.draft) return no('draft', 'the PR is a draft');
  const login = pr.user?.login ?? '';
  const branch = pr.head?.ref ?? '';
  const entry = entryFor(branch, policy);
  const expected = policy.accounts?.[entry?.author ?? 'dependencyBot'];
  if (!expected || login !== expected) return no('author', `opened by ${login || 'unknown'}, not ${expected ?? '(unset)'}${entry ? ` (policy entry ${entry.id})` : ''}`);
  if (!entry) return no('unmatched', `${branch} matches no eligible entry in the policy`);
  const body = String(pr.body ?? '');
  if (entry.author === 'securityHeal') {
    if (!body.trimEnd().endsWith(HEAL_FOOTER)) return no('footer', `the body does not end with ${HEAL_FOOTER}`);
  } else if (!RENOVATE_FOOTER.test(body)) {
    return no('footer', 'the body has no Renovate generated-by line');
  }
  return null;
}

/** The path rules, file by file, in contract order. Returns the rejection, or null when every file passes. */
function pathProblem(files, policy) {
  if (!files.length) return no('path', 'the PR changes no file');
  const any = (globs, path) => (globs ?? []).some((g) => globMatch(g, path));
  for (const f of files) {
    // Renovate and the heal never rename, and every change they make has lines: a rename would move a file out of a
    // guarded path, and a binary or mode-only change would pass the line rules with nothing to judge.
    if (f.from !== undefined) return no('path', `renames ${f.from} to ${f.path}`);
    if (!f.added.length && !f.removed.length) return no('path', `changes ${f.path} without a line diff (binary, mode or rename)`);
    const deletionOnly = any(policy.deletionOnlyPaths, f.path);
    if (any(policy.neverAutomerge, f.path) && !deletionOnly) return no('never-automerge', `changes ${f.path}, which only a person may merge`);
    if (any(policy.pinOnlyPaths, f.path)) {
      const other = nonPinChange(f);
      if (other !== undefined) return no('pin-only', `${f.path} changes a line that is not a pin: ${JSON.stringify(other.trim().slice(0, 120))}`);
      continue;
    }
    if (deletionOnly) {
      if (f.added.length) return no('deletion-only', `${f.path} may only lose lines, and this PR adds ${f.added.length}`);
      continue;
    }
    if (!any(policy.allowedPaths, f.path)) return no('path', `changes ${f.path}, outside allowedPaths`);
  }
  return null;
}

const stripLinks = (cell) => cell.replace(/\(\[(?:source|changelog)\]\([^)]*\)\)/g, '').replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/`/g, '').trim();

/**
 * The update rows of a Renovate PR body's first table with a Package column: `{package, type, from, to}`, where
 * `type` is the Update column when the table has one, else null. [] when the body has no such table (the lock-file
 * PR's table has no Package column; the heal PR has no table); null when a row's change cannot be read.
 */
export function parseUpdateRows(body) {
  const lines = String(body ?? '').split('\n');
  const start = lines.findIndex((l) => /^\|\s*Package\s*\|/.test(l));
  if (start === -1) return [];
  const header = lines[start].split('|').slice(1, -1).map((c) => stripLinks(c));
  const typeCol = header.indexOf('Update');
  const changeCol = header.indexOf('Change');
  if (changeCol === -1) return null;
  const rows = [];
  for (const line of lines.slice(start + 2)) {
    if (!line.startsWith('|')) break;
    const cells = line.split('|').slice(1, -1);
    const change = /`([^`]+)`\s*→\s*`([^`]+)`/.exec(cells[changeCol] ?? '');
    if (!change) return null;
    rows.push({
      package: stripLinks(cells[0] ?? ''),
      type: typeCol === -1 ? null : stripLinks(cells[typeCol] ?? '') || null,
      from: change[1].trim(),
      to: change[2].trim(),
    });
  }
  return rows.length ? rows : null;
}

/** The first 12 hex of sha256 over the sorted `package|from|to` rows (data-model.md Automatic merge record.updates). */
export function updatesHash(rows) {
  const text = (rows ?? []).map((r) => `${r.package}|${r.from}|${r.to}`).sort().join('\n');
  return createHash('sha256').update(text).digest('hex').slice(0, 12);
}

const numeric = (v) => {
  const m = /^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?/.exec(String(v).replace(/^[\^~=<>]+/, ''));
  return m ? m.slice(1).map((x) => (x === undefined ? null : Number(x))) : null;
};

/** A row's class from its versions: digest, major, minor, patch or pin; `unknown` when they cannot be read. */
export function rowClass(row) {
  if (/^[0-9a-f]{7,64}$/.test(row.from) && /^[0-9a-f]{7,64}$/.test(row.to)) return 'digest';
  const a = numeric(row.from);
  const b = numeric(row.to);
  if (!a || !b) return ['digest', 'pinDigest', 'pin'].includes(row.type) ? row.type : 'unknown';
  if (a[0] !== b[0]) return 'major';
  if (a[1] !== b[1]) return 'minor';
  if (a[2] !== b[2]) return 'patch';
  return 'pin';
}

/**
 * One PR's eligibility, fresh on every pass and never stored (data-model.md "Eligibility verdict").
 * `files` is parseUnifiedDiff's output for the PR.
 * @returns {{eligible: true, id: string, entry: object, rows: object[], updates: string} | {eligible: false, reason: string, detail: string}}
 */
export function eligibility(pr, files, policy) {
  const pre = preCheck(pr, policy);
  if (pre) return pre;
  const entry = entryFor(pr.head.ref, policy);
  const paths = pathProblem(files ?? [], policy);
  if (paths) return paths;

  const rows = parseUpdateRows(pr.body);
  const tableless = entry.updateTypes.length === 0 || entry.updateTypes.includes('lockFileMaintenance');
  if (rows === null) return no('table', 'the update table cannot be read, so no row can be shown not to be a major');
  if (!rows.length && !tableless) return no('table', 'the body has no update table, so no row can be shown not to be a major');

  for (const r of rows) {
    if (r.type === 'major' || rowClass(r) === 'major') return no('major', `${r.package} ${r.from} → ${r.to} is a major`);
  }
  const neverPkgs = new Set(policy.neverPackages ?? []);
  const held = rows.map((r) => String(r.package).trim().split(/\s+/)[0]).filter((name) => neverPkgs.has(name));
  if (held.length) return no('never-package', `updates ${[...new Set(held)].join(', ')}, which the policy's neverPackages holds for a person`);
  for (const r of rows) {
    const cls = rowClass(r);
    if (cls === 'unknown') return no('table', `${r.package} ${r.from} → ${r.to}: its versions cannot be classified`);
    const t = r.type && entry.updateTypes.includes(r.type) ? r.type : cls;
    const admitted = entry.updateTypes.includes(t) || (t === 'pin' && entry.updateTypes.some((u) => u === 'patch' || u === 'minor'));
    if (!admitted) return no('type', `${r.package} is a ${r.type ?? t} update, which ${entry.id} does not admit`);
  }
  return { eligible: true, id: entry.id, entry, rows, updates: updatesHash(rows) };
}
