// Feature 026: the dependency auto-merge policy. Load it, validate it, and judge one PR against it
// (contracts/automerge-policy.md, data-model.md "Auto-merge policy", "Account settings", "Eligibility verdict").
// Ported from MCM:scripts/lib/automerge-policy.mjs (features 117, 118), with BELAY's four accounts, regex branch
// patterns, and the pin-only and deletion-only path rules.
//
// Node built-ins only: the controller's workflow runs no `pnpm install`. So the schema is checked by the small
// validator below, which implements exactly the JSON Schema keywords the policy schema uses (its description lists
// them). A keyword it does not know is refused rather than ignored, so the schema cannot silently outgrow it.

import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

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
  '.forgejo/workflows/dependency-automerge.yml',
  'scripts/dependency-automerge.mjs',
  'scripts/lib/automerge-policy.mjs',
]);

/** Pairs of account roles that must name different accounts (data-model.md "Account settings"). */
const DISTINCT_ACCOUNTS = Object.freeze([
  ['dependencyBot', 'automerge'], // FR-013: the proposer never merges its own work
  ['automerge', 'ciDigest'], // CI_DIGEST_TOKEN reaches pull-request workflows: its posts must never count as records
  ['dependencyBot', 'ciDigest'],
]);

export const LAST_IN_ORDER = 'lock-file-maintenance';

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
 * controller merges nothing and exits 1. At delivery the file carries three placeholders (ledgerItem,
 * dashboardItem, accounts.ciDigest), so it reports exactly those until the owner steps fill them (T092).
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
  return problems;
}

/** An eligible id's position in the merge order; an id outside `order` sorts after every listed one. */
export function orderIndex(policy, id) {
  const i = (policy.order ?? []).indexOf(id);
  return i === -1 ? Infinity : i;
}
