#!/usr/bin/env node
// The dependency bot's policy gate (feature 011): the pin inventory, rules C1–C13 and the run verdict.
//
// WHY THIS EXISTS. MovieCollectionManager (MCM) runs the same bot, and measured that almost every
// way it fails is SILENT:
//   - a schedule window its cron never intersected, so four weekly windows did nothing;
//   - a lock-file channel whose binary was missing, so it vanished;
//   - a regex manager that matched no file, which looks exactly like one with no work;
//   - a run that exited 0 having done nothing.
// Every one of these is a fact sitting statically in renovate.json, the workflow or the tree, so a
// parser can catch it before the bot runs. The rules are contracts/renovate-config.md in
// specs/011-renovate-dependency-bot/, and the run verdict is its data-model.md "Run verdict".
//
// Usage:
//   node scripts/check-renovate-config.mjs                         # rules C1–C13 against the tree; exit 0 / 1
//   node scripts/check-renovate-config.mjs --selftest              # prove every rule can fail; exit 0 / 1
//   node scripts/check-renovate-config.mjs --print-renovate-version
//   node scripts/check-renovate-config.mjs --run-verdict <log.ndjson> [--publish-verdict]
//   node scripts/check-renovate-config.mjs --preflight | --publish-mode   # the workflow's credential and mode steps
//   node scripts/check-renovate-config.mjs --root <dir>            # another root (tests)
//
// Exit codes: 0 pass · 1 a violation, a failed run or a broken selftest · 2 bad arguments or unreadable input.

import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parseYaml } from 'yaml';
import { isMain } from './lib/is-main.mjs';
import { CHECKSUM_PAIRS } from './refresh-pin-checksum.mjs';
import { DETECTORS, COMMENT, VERSIONISH, WORKFLOW, DOCKERFILE } from './lib/pin-line-detectors.mjs';
import { readPins } from './lib/digest-pins.mjs';
import { POLICY_PATH, globMatch, loadPolicy } from './lib/automerge-policy.mjs';

/**
 * The bot's own version: EXACT, and managed by a custom manager in renovate.json, so the bot proposes
 * its own upgrades. That PR's guardrails validator step runs the proposed version against
 * renovate.json before anything uses it (research R1). Both workflows read it from here.
 */
export const RENOVATE_VERSION = '44.264.1';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_REPOSITORY = 'jumbleknot/BELAY';
const DASHBOARD_LABEL = 'status/bot-managed';
const USAGE = 'Usage: check-renovate-config.mjs [--root <dir>] | --selftest | --print-renovate-version | --run-verdict <log> [--publish-verdict] | --preflight | --publish-mode';
/** The post-upgrade task that deletes image-allowlist entries a Docker re-pin strands (scripts/discharge-allowlist.mjs). */
export const DISCHARGE_COMMAND = 'node scripts/discharge-allowlist.mjs';
const ALLOWLIST_FILE = 'security/images/allowlist.yaml';

/** Datasources that list a version only once its release is published (C8, FR-057). */
export const PUBLISHED_ONLY_DATASOURCES = Object.freeze(['github-releases', 'custom.rustup-dist']);
export const RULE_IDS = ['C1', 'C2', 'C3', 'C4', 'C5', 'C6', 'C7', 'C8', 'C9', 'C10', 'C11', 'C12', 'C13'];

// ── the pin inventory (research R8, data-model.md "Managed pin") ─────────────────────────────────

// Never scanned. Prose and records are not pins. Test fixtures pin on purpose. The lock file is the
// npm manager's, by definition. `.claude/` holds agent skills, which install nothing.
const SKIP_PATH = [
  /^(specs|docs|openwiki|node_modules|\.claude|\.git)\//,
  /(^|\/)__tests__\//,
  /(^|\/)node_modules\//,
  /\.md$/,
  /(^|\/)pnpm-lock\.yaml$/,
  /^security\/(images|sast)\/reports\//,
  // The image allowlist's `image:` lines are scanner keys, not installs: check-allowlist-pins (FR-046) ties each to a
  // pin elsewhere. Entries come and go (the re-pin's discharge deletes them), so an exclusion here went stale the
  // moment the list emptied and failed C6 on the re-pin PR itself (rehearsed 2026-12-20). C6 does not read it.
  /^security\/images\/allowlist\.yaml$/,
  /\.(png|jpe?g|gif|ico|gz|tgz|zip|woff2?)$/,
];

function listFiles(root) {
  const top = spawnSync('git', ['-C', root, 'rev-parse', '--show-toplevel'], { encoding: 'utf8' });
  if (top.status === 0 && realpathSync(top.stdout.trim()) === realpathSync(root)) {
    const r = spawnSync('git', ['-C', root, 'ls-files', '-z', '--cached', '--others', '--exclude-standard'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    // --others --exclude-standard: a new, not-yet-committed file is in the change being checked.
    if (r.status === 0) return [...new Set(r.stdout.split('\0').filter(Boolean))].filter((f) => existsSync(join(root, f))).sort();
  }
  const out = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const abs = join(dir, name);
      const rel = relative(root, abs).split(sep).join('/');
      if (statSync(abs).isDirectory()) { if (!/^(\.git|node_modules)$/.test(name)) walk(abs); } else out.push(rel);
    }
  };
  walk(root);
  return out.sort();
}

const scannable = (f) => !SKIP_PATH.some((re) => re.test(f));
const shaPairName = new Map(CHECKSUM_PAIRS.map((p) => [p.shaName, p.pin]));
const derivedPairName = (name) => name.replace(/(_PIN\.sha256|_SHA256)$/, '').toLowerCase().replace(/_/g, '-');

/**
 * Rule C6's per-line pin detectors (feature 026, research R2), defined in lib/pin-line-detectors.mjs so the auto-merge
 * controller can read them without this file's `yaml` import. Each is `{kind, frozenField, match(file, line)}`.
 */
export function pinLineDetectors() {
  return DETECTORS;
}

function linePins(file, text) {
  const pins = [];
  const add = (line, kind, name, value, lineText) => {
    const pin = { file, line, kind, name, value, text: lineText };
    if (kind === 'script-constant' && /(_SHA256|\.sha256)$/.test(name)) pin.checksumOf = shaPairName.get(name) ?? derivedPairName(name);
    pins.push(pin);
  };
  const isJs = /\.(m?js|cjs)$/.test(file);
  let frozen = null; // the *_PIN = Object.freeze({ … }) block we are inside, if any
  text.split('\n').forEach((raw, i) => {
    const n = i + 1;
    if (COMMENT.test(raw)) return;
    let m;
    if (isJs && frozen && /^\s*\}\)/.test(raw)) frozen = null;
    const opensFrozen = isJs && (m = raw.match(/^\s*(?:export\s+)?const\s+([A-Z][A-Z0-9_]*_PIN)\s*=\s*Object\.freeze\(\{\s*$/));
    let frozenFieldHere = false;
    for (const d of DETECTORS) {
      if (d.frozenField) {
        if (frozen && !opensFrozen) {
          for (const p of d.match(file, raw)) {
            add(n, 'script-constant', `${frozen}.${p.name}`, p.value, raw);
            frozenFieldHere = true;
          }
        }
        continue;
      }
      // The line that opens a frozen block, or one of its field lines, is never also read as a bare constant.
      if (d.kind === 'script-constant' && (opensFrozen || frozenFieldHere)) continue;
      for (const p of d.match(file, raw)) add(n, p.kind, p.name, p.value, raw);
    }
    if (opensFrozen) frozen = m[1];
  });
  return pins;
}

function packageJsonPins(file, text) {
  let pkg;
  try { pkg = JSON.parse(text); } catch { return []; }
  const lines = text.split('\n');
  const lineOf = (key, value) => lines.findIndex((l) => l.includes(`"${key}"`) && l.includes(`"${value}"`)) + 1;
  const pin = (kind, name, key, value) => ({ file, line: lineOf(key, value), kind, name, value, text: lines[lineOf(key, value) - 1] ?? '' });
  const pins = [];
  for (const field of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']) {
    for (const [name, value] of Object.entries(pkg[field] ?? {})) pins.push(pin('npm', name, name, value));
  }
  for (const [name, value] of Object.entries(pkg.engines ?? {})) pins.push(pin('npm', `engines.${name}`, name, value));
  if (pkg.packageManager) pins.push(pin('package-manager', 'packageManager', 'packageManager', pkg.packageManager));
  return pins;
}

/** Every pinned version or digest in the tree (data-model.md ManagedPin.file/.line/.kind/.value/.checksumOf). */
export function detectPins(root) {
  const pins = [];
  for (const file of listFiles(root).filter(scannable)) {
    let text;
    try { text = readFileSync(join(root, file), 'utf8'); } catch { continue; }
    if (text.includes('\0')) continue;
    pins.push(...(basename(file) === 'package.json' ? packageJsonPins(file, text) : linePins(file, text)));
  }
  return pins.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
}

// ── exclusions (data-model.md "Exclusion") ───────────────────────────────────────────────────────

export class ConfigInputError extends Error {}

/** Parse and validate security/dependencies/unmanaged-pins.yaml. A bad entry is refused, naming it. */
export function loadExclusions(text) {
  const list = parseYaml(text) ?? [];
  if (!Array.isArray(list)) throw new ConfigInputError('unmanaged-pins.yaml must be a list of exclusions');
  return list.map((e, i) => {
    const at = `exclusion #${i + 1}${e?.file ? ` (${e.file})` : ''}`;
    for (const k of ['file', 'match', 'reason', 'addedBy']) {
      if (typeof e?.[k] !== 'string' || !e[k].trim()) throw new ConfigInputError(`${at}: ${k} is required`);
    }
    if (e.reason.trim().length < 20) throw new ConfigInputError(`${at}: reason must be at least 20 characters, so it explains something`);
    try { new RegExp(e.match); } catch (err) { throw new ConfigInputError(`${at}: match is not a valid regular expression: ${err.message}`); }
    return { file: e.file, match: e.match, reason: e.reason, addedBy: e.addedBy };
  });
}

// ── custom managers, evaluated offline ───────────────────────────────────────────────────────────

/** `/re/flags` → RegExp. A glob returns null: only the regex form can be evaluated here exactly. */
function parsePattern(s) {
  const m = /^\/(.*)\/([a-z]*)$/s.exec(String(s));
  return m ? new RegExp(m[1], m[2].replace('g', '')) : null;
}

/** Per custom manager: the { file, line } of every currentValue / currentDigest it captures. */
function managerCaptures(config, root, files) {
  return (config.customManagers ?? []).map((mgr) => {
    const patterns = (mgr.managerFilePatterns ?? []).map(parsePattern);
    const caps = [];
    if (patterns.some((p) => p === null)) return { caps, globs: true };
    for (const file of files.filter((f) => patterns.some((p) => p.test(f)))) {
      const text = readFileSync(join(root, file), 'utf8');
      for (const src of mgr.matchStrings ?? []) {
        for (const m of text.matchAll(new RegExp(src, 'gd'))) {
          for (const g of ['currentValue', 'currentDigest']) {
            const at = m.indices?.groups?.[g];
            if (at) caps.push({ file, line: text.slice(0, at[0]).split('\n').length });
          }
        }
      }
    }
    return { caps, globs: false };
  });
}

/** Assign each pin its ManagedPin.managedBy: builtin:<manager>, custom:<index>, excluded, or null. */
export function classifyPins(pins, config, exclusions = [], root = REPO_ROOT) {
  const captures = managerCaptures(config, root, listFiles(root));
  const customOf = (p) => captures.findIndex((c) => c.caps.some((x) => x.file === p.file && x.line === p.line));
  const out = pins.map((p) => {
    let managedBy = null;
    if (p.kind === 'action-sha' || p.kind === 'node-version') managedBy = 'builtin:github-actions';
    else if (p.kind === 'npm' || p.kind === 'package-manager') managedBy = 'builtin:npm';
    else if (p.kind === 'image-digest' && DOCKERFILE(p.file) && /^\s*FROM\s/i.test(p.text)) managedBy = 'builtin:dockerfile';
    else if (customOf(p) >= 0) managedBy = `custom:${customOf(p)}`;
    else if (exclusions.some((e) => e.file === p.file && new RegExp(e.match).test(p.text))) managedBy = 'excluded';
    return { ...p, managedBy };
  });
  // A checksum is moved by its pair's post-upgrade task (research R7), so it is managed exactly when
  // its version is. C8 checks that the task exists.
  for (const p of out.filter((x) => x.checksumOf && !x.managedBy)) {
    const pair = CHECKSUM_PAIRS.find((c) => c.pin === p.checksumOf);
    const version = pair && out.find((x) => x.file === p.file && x.name === pair.versionName);
    if (version?.managedBy?.startsWith('custom:')) p.managedBy = version.managedBy;
  }
  return out;
}

// ── cron (five fields; the window and the triggers) ──────────────────────────────────────────────

function cronField(field, lo, hi) {
  const set = new Set();
  for (const part of field.split(',')) {
    const [range, stepS] = part.split('/');
    const step = stepS === undefined ? 1 : Number(stepS);
    let [a, b] = range === '*' ? [lo, hi] : range.split('-').map(Number);
    if (b === undefined) b = stepS === undefined ? a : hi;
    if (![a, b, step].every(Number.isInteger) || a < lo || b > hi || step < 1) throw new Error(`bad cron field "${field}"`);
    for (let v = a; v <= b; v += step) set.add(v);
  }
  return set;
}

/** The most distinct clock hours a cron fires in on any one day (FR-056). */
export function clockHoursPerDay(expr) {
  const perDay = new Map();
  for (const m of cronMinutes(expr)) {
    const day = Math.floor(m / 1440);
    if (!perDay.has(day)) perDay.set(day, new Set());
    perDay.get(day).add(Math.floor((m % 1440) / 60));
  }
  return Math.max(0, ...[...perDay.values()].map((h) => h.size));
}

/** The minutes of the week (0 = Sunday 00:00, UTC) a five-field cron fires on. */
export function cronMinutes(expr) {
  const f = String(expr).trim().split(/\s+/);
  if (f.length !== 5) throw new Error(`"${expr}" is not a five-field cron`);
  if (f[2] !== '*' || f[3] !== '*') throw new Error(`"${expr}": day-of-month and month must be *`);
  const mins = cronField(f[0], 0, 59);
  const hours = cronField(f[1], 0, 23);
  const days = new Set([...cronField(f[4], 0, 7)].map((d) => d % 7));
  const out = new Set();
  for (const d of days) for (const h of hours) for (const m of mins) out.add(d * 1440 + h * 60 + m);
  return out;
}

/** Does a Renovate schedule window contain at least one firing of a workflow cron? */
export function cronIntersects(windowCron, triggerCron) {
  const w = cronMinutes(windowCron);
  for (const t of cronMinutes(triggerCron)) if (w.has(t)) return true;
  return false;
}

function durationMinutes(s) {
  const m = /^(\d+)\s*(minute|hour|day|week)s?$/.exec(String(s ?? '').trim());
  if (!m) return null;
  return Number(m[1]) * { minute: 1, hour: 60, day: 1440, week: 10080 }[m[2]];
}

// ── workflow helpers ─────────────────────────────────────────────────────────────────────────────

const workflowCrons = (wf) => (wf?.on?.schedule ?? []).map((s) => s.cron).filter(Boolean);
const isDaily = (cron) => String(cron).trim().split(/\s+/)[4] === '*';
function workflowSteps(wf) {
  return Object.values(wf?.jobs ?? {}).flatMap((j) => (j.steps ?? []).map((s) => ({ ...s, env: { ...(j.env ?? {}), ...(s.env ?? {}) } })));
}
function allowedCommands(wf) {
  for (const s of workflowSteps(wf)) {
    const v = s.env?.RENOVATE_ALLOWED_COMMANDS;
    if (v) { try { return JSON.parse(v).map((r) => new RegExp(r)); } catch { return []; } }
  }
  return [];
}

// ── the rules ────────────────────────────────────────────────────────────────────────────────────

const rules = (config) => config.packageRules ?? [];
const descOf = (r) => [].concat(r.description ?? []).join(' ');
const matchKeys = (r) => Object.keys(r).filter((k) => k.startsWith('match'));
const names = (r) => [...(r.matchPackageNames ?? []), ...(r.matchDepNames ?? [])].join(', ') || matchKeys(r).join(', ');
const starRule = (config) => rules(config).find((r) => JSON.stringify(r.matchPackageNames) === '["*"]' && r.minimumReleaseAge);
const covers = (r, name) => (r.matchPackageNames ? namesMatch(r.matchPackageNames, name) : false)
  || (r.matchDepNames ? namesMatch(r.matchDepNames, name) : false);

// ── resolving an update the way Renovate does (feature 026) ──────────────────────────────────────────────────
// packageRules apply in order and the last match wins, key by key. C4, C7, C10 and C12 ask what an update RESOLVES to
// rather than how a rule is shaped, so a later rule that silently takes a member over is caught.

/** One Renovate name pattern: `/regex/flags`, `*` (everything, scoped names included), a glob, or an exact name. */
function namePattern(p) {
  const re = parsePattern(p);
  if (re) return (n) => re.test(n);
  if (p === '*') return () => true;
  if (p.includes('*')) {
    const g = new RegExp(`^${p.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*\*/g, '\u0000').replace(/\*/g, '[^/]*').replace(/\u0000/g, '.*')}$`, 'i');
    return (n) => g.test(n);
  }
  return (n) => n.toLowerCase() === p.toLowerCase();
}

/** Renovate's list semantics: any negated (`!`) pattern that matches excludes; otherwise one positive must match. */
export function namesMatch(patterns, name) {
  if (name === undefined) return false;
  const neg = patterns.filter((p) => p.startsWith('!')).map((p) => namePattern(p.slice(1)));
  if (neg.some((m) => m(name))) return false;
  const pos = patterns.filter((p) => !p.startsWith('!'));
  return pos.length === 0 || pos.some((p) => namePattern(p)(name));
}

const MATCHERS = {
  matchPackageNames: (r, d) => namesMatch(r.matchPackageNames, d.packageName ?? d.depName),
  matchDepNames: (r, d) => namesMatch(r.matchDepNames, d.depName),
  matchManagers: (r, d) => r.matchManagers.includes(d.manager),
  matchDatasources: (r, d) => r.matchDatasources.includes(d.datasource),
  matchUpdateTypes: (r, d) => r.matchUpdateTypes.includes(d.updateType),
  matchDepTypes: (r, d) => r.matchDepTypes.includes(d.depType),
};

/** Whether a packageRules entry applies to `dep`. A matcher this gate does not model is assumed to match. */
export function ruleMatches(rule, dep) {
  return matchKeys(rule).every((k) => (MATCHERS[k] ? MATCHERS[k](rule, dep) : true));
}

/** The settings `dep` ends with after every matching rule, in order, plus `ruleIndex` per key that set it. */
export function resolveDep(config, dep) {
  const out = { setBy: {} };
  (config.packageRules ?? []).forEach((r, i) => {
    if (!ruleMatches(r, dep)) return;
    for (const [k, v] of Object.entries(r)) {
      if (k.startsWith('match') || k === 'description') continue;
      out[k] = v;
      out.setBy[k] = i;
    }
  });
  return out;
}

/** The lockstep groups of data-model.md "Group": each one groupName, covering every member. */
// `samples` are the updates each member really arrives as (manager, datasource), which C10 resolves (feature 026).
export const LOCKSTEP_GROUPS = [
  { groupName: 'node toolchain', members: ['node'],
    samples: [{ depName: 'node', manager: 'dockerfile', datasource: 'docker' }, { depName: 'node', manager: 'github-actions', datasource: 'node-version' }] },
  { groupName: 'nx', members: ['nx', '@nx/js'],
    samples: [{ depName: 'nx', manager: 'npm', datasource: 'npm' }, { depName: '@nx/js', manager: 'npm', datasource: 'npm' }] },
  { groupName: 'rust toolchain', members: ['rust'], samples: [{ depName: 'rust', manager: 'custom.regex', datasource: 'rust-version' }] },
  { groupName: 'uv', members: ['astral-sh/uv'], samples: [{ depName: 'astral-sh/uv', manager: 'custom.regex', datasource: 'github-releases' }] },
  { groupName: 'spec kit', members: ['github/spec-kit'], samples: [{ depName: 'github/spec-kit', manager: 'custom.regex', datasource: 'github-releases' }] },
];

/** The group every digest update must land in (research R8): a digest never shares a version group's branch. */
export const PIN_GROUP = 'pin group';
const DIGEST_SAMPLES = [
  { depName: 'node', manager: 'dockerfile', datasource: 'docker' },
  { depName: 'actions/checkout', manager: 'github-actions', datasource: 'github-tags' },
];

/** Renovate's branch topic for a group: `renovate/<slug>` (the policy's eligible branches are written this way). */
export const groupSlug = (g) => String(g).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const isMajorOnly = (r) => JSON.stringify(r.matchUpdateTypes) === '["major"]';
const isHoldOrApproval = (r) => r.enabled === false || r.allowedVersions !== undefined || r.ignoreDeps !== undefined || r.dependencyDashboardApproval === true;
const policyMissing = (ctx) => (ctx.policy ? null : { file: POLICY_PATH, detail: `the merging policy could not be read${ctx.policyError ? ` (${ctx.policyError})` : ''}: this rule compares renovate.json with it` });
/** The policy entry a renovate group's PRs fall under: the eligible entry whose branch is `renovate/<slug>`. */
const entryForGroup = (policy, g) => (policy.eligible ?? []).find((e) => e.branch === `renovate/${groupSlug(g)}`);
/** An entry Renovate opens as a group branch (not the vulnerability pattern, the heal, or lock-file maintenance). */
const isGroupEntry = (e) => e && e.branch?.startsWith('renovate/') && e.author !== 'securityHeal' && !(e.updateTypes ?? []).includes('lockFileMaintenance');
const isLockEntry = (e) => (e?.updateTypes ?? []).includes('lockFileMaintenance');

// The package-manager lock files lockFileMaintenance refreshes, and what installs their toolchain.
const LOCK_TOOLCHAINS = [
  { lock: /(^|\/)pnpm-lock\.yaml$/, toolchain: /install-pnpm\.sh/, name: 'pnpm (scripts/install-pnpm.sh)' },
  { lock: /(^|\/)Cargo\.lock$/, toolchain: /rustup|sast-prepare\.mjs rust/, name: 'cargo (rustup)' },
  { lock: /(^|\/)uv\.lock$/, toolchain: /setup-uv|astral\.sh\/uv/, name: 'uv' },
  { lock: /(^|\/)package-lock\.json$/, toolchain: /setup-node/, name: 'npm (setup-node)' },
];

/** The custom datasource scripts/digest-recorder.mjs feeds (Story 11), and the digest-pinned image shape it serves. */
const RECORD_DATASOURCE = 'custom.digest-record';
const isTagAndDigest = (p) => p.kind === 'image-digest' && /[^/]:[^/@]+@sha256:/.test(p.value);
/** Every value of `key` anywhere in a config object. */
const deepHas = (o, key) => Boolean(o) && typeof o === 'object' && (Object.hasOwn(o, key) || Object.values(o).some((x) => deepHas(x, key)));

const RULES = {
  // C1 — the bot merges nothing itself (feature 026, ADR-0009; amended from ADR-0007's two self-merging tracks). The
  // dependency auto-merge controller (scripts/dependency-automerge.mjs) is the ONLY automatic merger, under the
  // written policy .forgejo/dependency-automerge-policy.json, so any `automerge` here would be a second merger the
  // policy cannot see (FR-005). `rebaseWhen: behind-base-branch` stays required: main merges only up-to-date branches,
  // and the controller merges only what Renovate keeps rebased. Branch automerge and a disabled platform automerge
  // stay refused, so re-enabling automerge here could never push to the protected main.
  C1({ config }) {
    const v = [];
    const add = (detail) => v.push({ file: 'renovate.json', detail });
    const walk = (o, path) => {
      if (Array.isArray(o)) return o.forEach((x, i) => walk(x, `${path}[${i}]`));
      if (!o || typeof o !== 'object') return;
      for (const [k, val] of Object.entries(o)) {
        const here = `${path}${path ? '.' : ''}${k}`;
        if (k === 'automerge' && val !== false) {
          add(`${here} is ${JSON.stringify(val)}: renovate.json merges nothing itself; automatic merging is decided by .forgejo/dependency-automerge-policy.json and done by scripts/dependency-automerge.mjs (ADR-0009)`);
        }
        if (k === 'platformAutomerge' && val === false) add(`${here} is false: the bot would push merges itself instead of the forge merging a green PR`);
        if (k === 'automergeType' && val !== 'pr') add(`${here} is ${JSON.stringify(val)}: branch automerge pushes to the protected main`);
        walk(val, here);
      }
    };
    walk(config, '');
    if (config.rebaseWhen !== 'behind-base-branch') {
      add(`rebaseWhen is ${JSON.stringify(config.rebaseWhen)}: main merges only up-to-date branches, so bot PRs must be rebased when behind ("behind-base-branch")`);
    }
    return v;
  },

  // C2 — UTC, every schedule meets a cron, the window cron lands in the window, security does not (FR-013).
  C2({ config, workflow }) {
    const v = [];
    const crons = workflowCrons(workflow);
    const wfFile = '.forgejo/workflows/renovate.yml';
    if (config.timezone !== 'UTC') v.push({ file: 'renovate.json', detail: `timezone is ${JSON.stringify(config.timezone)}: it must be "UTC", so daylight saving cannot move the window off the cron` });
    if (!config.lockFileMaintenance?.schedule) {
      v.push({ file: 'renovate.json', detail: 'lockFileMaintenance has no schedule: the config:recommended preset default ("before 4am on monday") would replace the window' });
    }
    const schedules = [['schedule', config.schedule], ['lockFileMaintenance.schedule', config.lockFileMaintenance?.schedule],
      ...rules(config).map((r, i) => [`packageRules[${i}].schedule`, r.schedule])].filter(([, s]) => s !== undefined);
    for (const [where, sched] of schedules) {
      if (!Array.isArray(sched) || !sched.length) { v.push({ file: 'renovate.json', detail: `${where} must be a non-empty list of crons` }); continue; }
      try {
        if (!sched.some((w) => crons.some((c) => cronIntersects(w, c)))) {
          v.push({ file: 'renovate.json', detail: `${where} ${JSON.stringify(sched)} meets none of the workflow's crons ${JSON.stringify(crons)}` });
        }
      } catch (e) { v.push({ file: 'renovate.json', detail: `${where}: ${e.message}` }); }
    }
    const window = config.schedule ?? [];
    const inWindow = (c) => { try { return window.some((w) => cronIntersects(w, c)); } catch { return false; } };
    const weekly = crons.filter((c) => !isDaily(c));
    const daily = crons.filter(isDaily);
    if (!weekly.length) v.push({ file: wfFile, detail: 'no weekly window cron' });
    for (const c of weekly) if (!inWindow(c)) v.push({ file: wfFile, detail: `the window cron "${c}" does not land in the window ${JSON.stringify(window)}` });
    if (!daily.length) v.push({ file: wfFile, detail: 'no daily security cron' });
    for (const c of daily) if (inWindow(c)) v.push({ file: wfFile, detail: `the security cron "${c}" falls inside the window ${JSON.stringify(window)}: routine work would run on it` });
    return v;
  },

  // C3 — security fixes outside the window, within 24 hours, with a shorter cooling-off (FR-003, FR-006, SC-001).
  C3({ config, workflow }) {
    const v = [];
    const va = config.vulnerabilityAlerts ?? {};
    if (JSON.stringify(va.schedule) !== '[]') v.push({ file: 'renovate.json', detail: 'vulnerabilityAlerts.schedule must be [] so security fixes ignore the window' });
    if (config.osvVulnerabilityAlerts !== true) v.push({ file: 'renovate.json', detail: 'osvVulnerabilityAlerts must be true: Forgejo has no advisory API of its own' });
    const age = durationMinutes(va.minimumReleaseAge);
    const routine = durationMinutes(starRule(config)?.minimumReleaseAge);
    if (age === null || routine === null || age >= routine) {
      v.push({ file: 'renovate.json', detail: `vulnerabilityAlerts.minimumReleaseAge (${va.minimumReleaseAge}) must be shorter than the routine cooling-off (${starRule(config)?.minimumReleaseAge})` });
    }
    const fires = [...new Set(workflowCrons(workflow).filter(isDaily).flatMap((c) => [...cronMinutes(c)]))].sort((a, b) => a - b);
    if (fires.length && age !== null) {
      const gaps = fires.map((m, i) => (i + 1 < fires.length ? fires[i + 1] : fires[0] + 10080) - m);
      const worst = Math.max(...gaps) + age;
      if (worst > 1440) v.push({ file: '.forgejo/workflows/renovate.yml', detail: `worst-case security delay is ${Math.round(worst / 60)}h (cooling-off + the largest gap between security crons): it must be ≤ 24h` });
    }
    return v;
  },

  // C4 — limits and the slot order (FR-004, SC-004; amended 2026-12, feature 026: FR-015 to FR-017, research R8).
  // prHourlyLimit is the policy's routineCap; prPriority follows the policy's order, so the window creates PRs in the
  // order the controller merges them, with lock-file maintenance lowest; the group rules sit before every hold and
  // approval, so a hold placed after them still wins for its package (last match wins).
  C4(ctx) {
    const { config, policy } = ctx;
    const v = [];
    const f = 'renovate.json';
    const missing = policyMissing(ctx);
    if (missing) return [missing];
    if (!(config.prHourlyLimit >= 1)) v.push({ file: f, detail: 'prHourlyLimit must be at least 1' });
    if (config.prHourlyLimit !== policy.routineCap) v.push({ file: f, detail: `prHourlyLimit (${config.prHourlyLimit}) must equal the policy's routineCap (${policy.routineCap}): the window creates at most as many routine PRs as the policy counts` });
    if (!(config.prConcurrentLimit > config.prHourlyLimit)) v.push({ file: f, detail: `prConcurrentLimit (${config.prConcurrentLimit}) must exceed prHourlyLimit (${config.prHourlyLimit}), or open PRs starve the window` });
    if (config.lockFileMaintenance?.prPriority !== undefined) v.push({ file: f, detail: 'lockFileMaintenance.prPriority is ignored there: set it in a packageRules entry matching lockFileMaintenance' });
    // Feature 026 amendment 2026-12-24 (FR-056): the controller starts bot runs inside the window, so each clock hour the
    // window spans is another prHourlyLimit. One hour keeps prHourlyLimit = routineCap the window's real cap.
    for (const [where, sched] of [['schedule', config.schedule], ['lockFileMaintenance.schedule', config.lockFileMaintenance?.schedule]]) {
      for (const expr of sched ?? []) {
        let hours;
        try { hours = clockHoursPerDay(expr); } catch { continue; } // C2 reports an unreadable cron
        if (hours > 1) v.push({ file: f, detail: `${where}: schedule "${expr}" spans ${hours} clock hours in a day, so the window allows ${hours} × prHourlyLimit routine PRs, more than the policy's routineCap (${policy.routineCap}): make it one clock hour` });
      }
    }
    rules(config).forEach((r, i) => {
      if (r.groupName !== undefined && r.prPriority === undefined) v.push({ file: f, detail: `packageRules[${i}] (${r.groupName}) sets groupName without prPriority, so it inherits an earlier rule's` });
    });
    const lockRule = rules(config).find((r) => (r.matchUpdateTypes ?? []).includes('lockFileMaintenance') && r.prPriority !== undefined);
    const priorityOf = (id) => {
      const e = (policy.eligible ?? []).find((x) => x.id === id);
      if (isLockEntry(e)) return lockRule?.prPriority;
      if (!isGroupEntry(e)) return undefined;
      return rules(config).find((r) => r.groupName !== undefined && `renovate/${groupSlug(r.groupName)}` === e.branch && r.prPriority !== undefined)?.prPriority;
    };
    const seq = (policy.order ?? []).map((id) => [id, priorityOf(id)]).filter(([, p]) => p !== undefined);
    for (let i = 1; i < seq.length; i++) {
      const [[prevId, prev], [id, p]] = [seq[i - 1], seq[i]];
      if (p > prev) v.push({ file: f, detail: `prPriority must follow the policy's order: ${id} (${p}) is above ${prevId} (${prev}), which merges first` });
    }
    const others = rules(config).filter((r) => r !== lockRule && r.prPriority !== undefined).map((r) => r.prPriority).concat(0);
    if (!(lockRule && lockRule.prPriority < Math.min(...others))) {
      v.push({ file: f, detail: `lockFileMaintenance prPriority (${lockRule?.prPriority}) must be the lowest, below ${Math.min(...others)} (Renovate's default 0 included), so the lock-file refresh is created last (FR-017)` });
    }
    const lastGroup = rules(config).reduce((at, r, i) => (r.groupName !== undefined ? i : at), -1);
    const firstHold = rules(config).findIndex((r) => r.groupName === undefined && isHoldOrApproval(r));
    if (firstHold !== -1 && firstHold < lastGroup) {
      v.push({ file: f, detail: `packageRules[${lastGroup}] (${rules(config)[lastGroup].groupName}) comes after packageRules[${firstHold}] (${names(rules(config)[firstHold])}): group rules must come before every hold and approval rule, or a group would override the hold` });
    }
    return v;
  },

  // C5 — lock-file maintenance on, and every lock file's toolchain on PATH (FR-005).
  C5({ config, workflow, files }) {
    const v = [];
    if (config.lockFileMaintenance?.enabled !== true) v.push({ file: 'renovate.json', detail: 'lockFileMaintenance.enabled must be true' });
    const runs = workflowSteps(workflow).map((s) => `${s.run ?? ''} ${s.uses ?? ''}`).join('\n');
    for (const t of LOCK_TOOLCHAINS) {
      const lock = files.find((f) => t.lock.test(f));
      if (lock && !t.toolchain.test(runs)) v.push({ file: lock, detail: `the bot job installs no ${t.name}, so its lock-file channel would die silently` });
    }
    return v;
  },

  // C6 — every pin managed or excluded; every manager and exclusion earns its place (FR-008, SC-002).
  C6({ config, root, exclusions, files }) {
    const v = [];
    (config.customManagers ?? []).forEach((m, i) => {
      if (m.fileMatch !== undefined) v.push({ file: 'renovate.json', detail: `customManagers[${i}] uses fileMatch: renovate@41+ reads managerFilePatterns and silently ignores fileMatch` });
      if ((m.managerFilePatterns ?? []).some((p) => !parsePattern(p))) v.push({ file: 'renovate.json', detail: `customManagers[${i}] has a glob managerFilePattern: use the /regex/ form, which this gate can evaluate exactly` });
    });
    managerCaptures(config, root, files).forEach((c, i) => {
      if (!c.globs && !c.caps.length) v.push({ file: 'renovate.json', detail: `customManagers[${i}] (${config.customManagers[i].depNameTemplate ?? '?'}) captures nothing: a manager that matches nothing looks like one with no work` });
    });
    const pins = classifyPins(detectPins(root), config, exclusions, root);
    for (const p of pins.filter((x) => !x.managedBy)) {
      v.push({ file: `${p.file}:${p.line}`, detail: `${p.kind} ${p.name} = ${p.value} is neither managed nor excluded (security/dependencies/unmanaged-pins.yaml)` });
    }
    for (const e of exclusions) {
      if (!pins.some((p) => p.file === e.file && new RegExp(e.match).test(p.text))) v.push({ file: e.file, detail: `exclusion /${e.match}/ is stale: it matches no detected pin` });
    }
    return v;
  },

  // C7 — every hold explained; every major approved; no approval on a patch track (FR-010, FR-011).
  C7({ config, policy }) {
    const v = [];
    const f = 'renovate.json';
    if (config.ignoreDeps !== undefined) v.push({ file: f, detail: 'top-level ignoreDeps is a hold with nowhere to explain it: use a packageRules entry' });
    if (config.dependencyDashboardApproval === true) v.push({ file: f, detail: 'top-level dependencyDashboardApproval would hold every update, security patches included' });
    rules(config).forEach((r, i) => {
      const at = `packageRules[${i}] (${names(r)})`;
      const d = descOf(r);
      const hold = r.enabled === false || r.allowedVersions !== undefined || r.ignoreDeps !== undefined;
      if (hold) {
        if (!matchKeys(r).length) v.push({ file: f, detail: `${at} is a hold with no match* key: it would hold everything` });
        const missing = [[/Why:/, 'Why:'], [/item #\d+/i, 'item #N'], [/Re-check:/, 'Re-check:']].filter(([re]) => !re.test(d)).map(([, n]) => n);
        if (missing.length) v.push({ file: f, detail: `${at} is a hold whose description lacks ${missing.join(', ')}` });
      }
      if (r.dependencyDashboardApproval === true) {
        const missing = [[/Why:/, 'Why:'], [/Re-check:/, 'Re-check:']].filter(([re]) => !re.test(d)).map(([, n]) => n);
        if (missing.length) v.push({ file: f, detail: `${at} is an approval rule whose description lacks ${missing.join(', ')}` });
        const types = r.matchUpdateTypes;
        const onPatch = !types || types.some((t) => t === 'patch' || t === 'minor');
        const ruleNames = [...(r.matchPackageNames ?? []), ...(r.matchDepNames ?? [])];
        const neverOnly = ruleNames.length > 0 && ruleNames.every((n) => (policy?.neverPackages ?? []).includes(n));
        if (onPatch && r.groupName !== 'spec kit' && !neverOnly) v.push({ file: f, detail: `${at} requires approval on a patch/minor track: a security patch would wait for a tick` });
      }
    });
    const majors = rules(config).some((r) => r.dependencyDashboardApproval === true && JSON.stringify(r.matchUpdateTypes) === '["major"]'
      && matchKeys(r).length === 1);
    if (!majors) v.push({ file: f, detail: 'no rule requires dashboard approval for every major ({ matchUpdateTypes: ["major"], dependencyDashboardApproval: true })' });
    // Feature 026: a package the policy never merges automatically keeps its dashboard approval, as Renovate resolves it.
    for (const name of policy?.neverPackages ?? []) {
      if (resolveDep(config, { depName: name, packageName: name, updateType: 'minor' }).dependencyDashboardApproval !== true) {
        v.push({ file: f, detail: `${name} is in the policy's neverPackages but no longer resolves to a dashboard approval: a person must approve and run its upgrade` });
      }
    }
    return v;
  },

  // C8 — each version-and-checksum pair moves together, through an allowed post-upgrade task (FR-009). And the two
  // tool sets are one (feature 026, FR-026): every sha256 constant in the tree is a CHECKSUM_PAIRS entry, so the bot
  // refreshes it, and every entry's constant is in its file, so the refresh guards something.
  C8({ config, workflow, root }) {
    const v = [];
    const allowed = allowedCommands(workflow);
    const isRefresh = (c) => /^node scripts\/refresh-pin-checksum\.mjs [a-z-]+$/.test(c);
    rules(config).forEach((r, i) => {
      for (const c of r.postUpgradeTasks?.commands ?? []) {
        if (!isRefresh(c) && c !== DISCHARGE_COMMAND) v.push({ file: 'renovate.json', detail: `packageRules[${i}] runs "${c}": the only post-upgrade tasks allowed are the checksum refresh and "${DISCHARGE_COMMAND}"` });
      }
    });
    // Feature 026 amendment (2026-12-18): every Docker update deletes the image-allowlist entries its re-pin strands, so
    // check-allowlist-pins passes without a person. Every Docker update, never a narrowed set: any image can be re-pinned.
    const discharge = rules(config).find((r) => JSON.stringify(r.postUpgradeTasks?.commands) === JSON.stringify([DISCHARGE_COMMAND])
      && (r.matchDatasources ?? []).includes('docker') && !r.matchDepNames && !r.matchPackageNames
      && (r.postUpgradeTasks?.fileFilters ?? []).includes(ALLOWLIST_FILE));
    if (!discharge) {
      v.push({ file: 'renovate.json', detail: `no rule runs "${DISCHARGE_COMMAND}" on every Docker update (matchDatasources ["docker"], no name filter) with fileFilters ["${ALLOWLIST_FILE}"]: a base-image re-pin would strand its allowlist entry and need a person` });
    } else if (!allowed.some((re) => re.test(DISCHARGE_COMMAND))) {
      v.push({ file: '.forgejo/workflows/renovate.yml', detail: `"${DISCHARGE_COMMAND}" (the allowlist discharge) is not allowed by RENOVATE_ALLOWED_COMMANDS` });
    }
    for (const pair of CHECKSUM_PAIRS) {
      const cmd = `node scripts/refresh-pin-checksum.mjs ${pair.pin}`;
      const rule = rules(config).find((r) => JSON.stringify(r.postUpgradeTasks?.commands) === JSON.stringify([cmd]) && (r.postUpgradeTasks?.fileFilters ?? []).includes(pair.file));
      if (!rule) { v.push({ file: 'renovate.json', detail: `the ${pair.pin} pair has no post-upgrade task "${cmd}" with fileFilters ["${pair.file}"]` }); continue; }
      if (!allowed.some((re) => re.test(cmd))) v.push({ file: '.forgejo/workflows/renovate.yml', detail: `"${cmd}" (the ${pair.pin} pair) is not allowed by RENOVATE_ALLOWED_COMMANDS` });
    }
    // Feature 026 amendment 2026-12-24 (FR-057): a checksum can only be refreshed for a released version, so each pair's
    // versions come from a source that lists only releases. A git tag or a crates.io version can exist before the
    // release that carries the checksum (rustup 1.29.4, PR #167).
    for (const pair of CHECKSUM_PAIRS) {
      for (const m of (config.customManagers ?? []).filter((x) => x.depNameTemplate === pair.depName)) {
        if (!PUBLISHED_ONLY_DATASOURCES.includes(m.datasourceTemplate)) v.push({ file: 'renovate.json', detail: `the ${pair.pin} pair reads its versions from ${m.datasourceTemplate}, which lists versions before their release publishes a checksum: use ${PUBLISHED_ONLY_DATASOURCES.join(' or ')}` });
      }
    }
    const sums = detectPins(root).filter((p) => p.checksumOf);
    for (const p of sums) {
      if (!CHECKSUM_PAIRS.some((c) => c.shaName === p.name && c.file === p.file)) {
        v.push({ file: `${p.file}:${p.line}`, detail: `${p.name} guards ${p.checksumOf} with a sha256, but no CHECKSUM_PAIRS entry (scripts/refresh-pin-checksum.mjs) refreshes it: a version bump would leave the checksum behind` });
      }
    }
    for (const pair of CHECKSUM_PAIRS) {
      if (!sums.some((p) => p.name === pair.shaName && p.file === pair.file)) {
        v.push({ file: pair.file, detail: `the ${pair.pin} pair refreshes ${pair.shaName}, but ${pair.file} has no such sha256 constant: the refresh guards nothing` });
      }
    }
    return v;
  },

  // C9 — one dashboard, labelled so `backlog.mjs ready` hides it (FR-014, SC-005).
  // renovate@44 takes the dashboard as ONE object, { enabled, labels }. The older pair,
  // dependencyDashboard: true plus dependencyDashboardLabels, is a "Config migration necessary" that
  // --strict refuses (measured in PR #63's first sast run), so the legacy shape fails here too, offline.
  C9({ config }) {
    const v = [];
    const d = config.dependencyDashboard;
    if (typeof d !== 'object' || d === null || config.dependencyDashboardLabels !== undefined) {
      v.push({ file: 'renovate.json', detail: 'dependencyDashboard must be the object { enabled, labels }: the legacy true + dependencyDashboardLabels shape is a config migration renovate@44 --strict refuses' });
      return v;
    }
    if (d.enabled !== true) v.push({ file: 'renovate.json', detail: 'dependencyDashboard.enabled must be true' });
    if (JSON.stringify(d.labels) !== JSON.stringify([DASHBOARD_LABEL])) {
      v.push({ file: 'renovate.json', detail: `dependencyDashboard.labels must be ["${DASHBOARD_LABEL}"], the label backlog.mjs ready excludes` });
    }
    return v;
  },

  // C10 — lockstep groups move as one, and the cooling-off holds (FR-006, FR-007).
  C10({ config }) {
    const v = [];
    for (const g of LOCKSTEP_GROUPS) {
      const r = rules(config).find((x) => x.groupName === g.groupName);
      if (!r) { v.push({ file: 'renovate.json', detail: `lockstep group "${g.groupName}" has no rule` }); continue; }
      const missing = g.members.filter((m) => !covers(r, m));
      if (missing.length) v.push({ file: 'renovate.json', detail: `lockstep group "${g.groupName}" does not match ${missing.join(', ')}, so a bump would split it` });
    }
    // Feature 026: what each member's version update RESOLVES to must be its own lockstep group (the pin group or the
    // patch-and-minor group never takes it), and every digest update must resolve to the pin group (research R8).
    for (const g of LOCKSTEP_GROUPS) {
      const r = rules(config).find((x) => x.groupName === g.groupName);
      if (!r) continue;
      for (const s of g.samples.filter((x) => covers(r, x.depName))) {
        const got = resolveDep(config, { ...s, updateType: 'minor' }).groupName;
        if (got !== g.groupName) v.push({ file: 'renovate.json', detail: `the ${got ? `"${got}"` : 'no'} group takes lockstep member ${s.depName} (${s.manager}) of "${g.groupName}", so the lockstep would split` });
      }
    }
    for (const s of DIGEST_SAMPLES) {
      for (const updateType of ['digest', 'pinDigest']) {
        const got = resolveDep(config, { ...s, updateType }).groupName;
        if (got !== PIN_GROUP) v.push({ file: 'renovate.json', detail: `a ${updateType} update of ${s.depName} (${s.manager}) resolves to ${got ? `"${got}"` : 'no group'}, not "${PIN_GROUP}": a digest must never share a version group's branch, or Renovate de-duplicates it away` });
      }
    }
    if (starRule(config)?.minimumReleaseAge !== '3 days') v.push({ file: 'renovate.json', detail: 'the routine cooling-off ({ matchPackageNames: ["*"], minimumReleaseAge }) must be "3 days"' });
    for (const [matcher, source] of [['matchDatasources', 'docker'], ['matchManagers', 'github-actions']]) {
      const tsOptional = rules(config).some((r) => (r[matcher] ?? []).includes(source) && ['pinDigest', 'digest'].every((t) => (r.matchUpdateTypes ?? []).includes(t))
        && r.minimumReleaseAgeBehaviour === 'timestamp-optional');
      if (!tsOptional) v.push({ file: 'renovate.json', detail: `${source} pinDigest/digest updates need minimumReleaseAgeBehaviour "timestamp-optional", or they stay pending for ever` });
    }
    return v;
  },

  // C11 — no wiki page cites a file the bot rewrites (ADR-0002; the OKF gate's V17 would fail every bot PR).
  C11({ config, root, files }) {
    const v = [];
    const patterns = (config.customManagers ?? []).flatMap((m) => (m.managerFilePatterns ?? []).map(parsePattern)).filter(Boolean);
    const rewritten = (p) => /(^|\/)package\.json$/.test(p) || /(^|\/)pnpm-lock\.yaml$/.test(p) || /^\.forgejo\/workflows\//.test(p)
      || DOCKERFILE(p) || patterns.some((re) => re.test(p));
    for (const page of files.filter((f) => /^openwiki\/.*\.md$/.test(f))) {
      const fm = /^---\n([\s\S]*?)\n---/.exec(readFileSync(join(root, page), 'utf8'));
      const res = fm && /^resource:\s*(\S+)\s*$/m.exec(fm[1]);
      if (res && rewritten(res[1])) v.push({ file: page, detail: `its resource ${res[1]} is rewritten by the bot, so every bot PR would make this page stale` });
    }
    return v;
  },

  // C12 — renovate.json and the merging policy agree (feature 026, contracts/renovate-config-rules.md). Every group that
  // is not major-only has an eligible entry (branch renovate/<slug>) or is never-eligible (all its packages in
  // neverPackages); lock-file maintenance is on; every group the policy's order names exists; and no update that rewrites
  // a never-automerge file resolves to an eligible group, which would make every PR of that group ineligible.
  C12(ctx) {
    const { config, policy, files } = ctx;
    const missing = policyMissing(ctx);
    if (missing) return [missing];
    const v = [];
    const f = 'renovate.json';
    const groups = [...new Set(rules(config).filter((r) => r.groupName !== undefined && !isMajorOnly(r)).map((r) => r.groupName))];
    for (const g of groups) {
      if (entryForGroup(policy, g)) continue;
      const pkgs = rules(config).filter((r) => r.groupName === g).flatMap((r) => [...(r.matchPackageNames ?? []), ...(r.matchDepNames ?? [])]).filter((n) => !n.startsWith('!'));
      if (pkgs.length && pkgs.every((n) => (policy.neverPackages ?? []).includes(n))) continue;
      v.push({ file: f, detail: `group "${g}" (branch renovate/${groupSlug(g)}) has no eligible entry in ${POLICY_PATH} and is not never-eligible (its packages are not all in neverPackages)` });
    }
    if (config.lockFileMaintenance?.enabled !== true) v.push({ file: f, detail: 'lockFileMaintenance must be enabled: the policy\'s order ends with the lock-file refresh' });
    for (const id of policy.order ?? []) {
      const e = (policy.eligible ?? []).find((x) => x.id === id);
      if (!isGroupEntry(e)) continue;
      if (!groups.some((g) => `renovate/${groupSlug(g)}` === e.branch)) v.push({ file: f, detail: `the policy's order entry "${id}" expects a group whose branch is ${e.branch}, and renovate.json has none` });
    }
    (config.customManagers ?? []).forEach((m) => {
      const pats = (m.managerFilePatterns ?? []).map(parsePattern).filter(Boolean);
      const file = files.find((x) => pats.some((re) => re.test(x)) && (policy.neverAutomerge ?? []).some((g) => globMatch(g, x)));
      if (!file || !m.depNameTemplate) return;
      const dep = { depName: m.depNameTemplate, packageName: m.packageNameTemplate ?? m.depNameTemplate, manager: 'custom.regex', datasource: m.datasourceTemplate };
      const g = ['patch', 'minor'].map((updateType) => resolveDep(config, { ...dep, updateType }).groupName).find((x) => x && entryForGroup(policy, x));
      if (g) v.push({ file: f, detail: `${dep.depName} rewrites ${file}, which the policy never merges automatically, yet it resolves to "${g}": every "${g}" PR carrying it would be ineligible. Keep it out of the group` });
    });
    return v;
  },

  // C13 — a base image pinned by tag and digest is served from the digest record, or excluded (feature 026, FR-054).
  // Left to the built-in update alone, a tag rebuilt inside the cooling-off is never refreshed, and nothing says so.
  C13({ config, workflow, root, exclusions, files }) {
    const v = [];
    const f = 'renovate.json';
    const wf = '.forgejo/workflows/renovate.yml';
    const excluded = (file, text) => exclusions.some((e) => e.file === file && new RegExp(e.match).test(text));
    const stamped = readPins(root);
    const pins = detectPins(root).filter((p) => isTagAndDigest(p) && !excluded(p.file, p.text));
    if (!pins.length) return v;
    const managers = (config.customManagers ?? []).filter((m) => m.datasourceTemplate === RECORD_DATASOURCE);
    const captured = managerCaptures({ customManagers: managers }, root, files).flatMap((c) => c.caps);
    for (const p of pins) {
      const at = `${p.file}:${p.line}`;
      const pin = stamped.find((x) => x.path === p.file && x.line === p.line);
      if (!pin) { v.push({ file: at, detail: `${p.name} is pinned by digest where the digest record cannot serve it: pin it in a Dockerfile, or exclude it (security/dependencies/unmanaged-pins.yaml)` }); continue; }
      if (!pin.stamp) { v.push({ file: at, detail: `${p.name} has no "# renovate-matured: <YYYYMMDDHHMMSS>" line directly above it: its digest would be refreshed only from the tag's current one (docs/runbooks/renovate.md)` }); continue; }
      if (!captured.some((c) => c.file === p.file && c.line === p.line)) v.push({ file: at, detail: `no ${RECORD_DATASOURCE} custom manager reads ${p.name}` });
      const builtin = (updateType) => resolveDep(config, { depName: pin.name, manager: 'dockerfile', datasource: 'docker', updateType });
      if (builtin('digest').enabled !== false) v.push({ file: f, detail: `the dockerfile manager still updates ${pin.name}'s digest, so two updates would edit one line: disable its "digest" updates` });
      if (builtin('minor').enabled === false) v.push({ file: f, detail: `${pin.name}'s tag updates are disabled too: only its "digest" updates come from the record` });
      const got = resolveDep(config, { depName: pin.image, manager: 'custom.regex', datasource: RECORD_DATASOURCE, updateType: 'patch' });
      if (got.groupName !== PIN_GROUP) v.push({ file: f, detail: `a ${RECORD_DATASOURCE} update of ${pin.image} resolves to ${got.groupName ? `"${got.groupName}"` : 'no group'}, not the pin group ("${PIN_GROUP}")` });
      if (got.minimumReleaseAge !== '3 days' || got.minimumReleaseAgeBehaviour !== undefined) v.push({ file: f, detail: `a ${RECORD_DATASOURCE} update of ${pin.image} does not wait out the cooling-off (minimumReleaseAge ${got.minimumReleaseAge})` });
      if (!(got.postUpgradeTasks?.commands ?? []).includes(DISCHARGE_COMMAND)) v.push({ file: f, detail: `a ${RECORD_DATASOURCE} update runs no "${DISCHARGE_COMMAND}": a re-pin would strand its allowlist entry` });
    }
    if (deepHas(config, 'allowInternal')) v.push({ file: f, detail: 'allowInternal is a global-only option: here it makes Renovate reject the whole file. Set it in RENOVATE_HOST_RULES (renovate.yml)' });
    const steps = workflowSteps(workflow);
    const at = steps.findIndex((s) => /digest-recorder\.mjs record/.test(s.run ?? ''));
    const runAt = steps.findIndex((s) => /(^|\s)renovate@/.test(s.run ?? '') && !/renovate-config-validator/.test(s.run ?? ''));
    const rec = steps[at];
    const env = steps[runAt]?.env ?? {};
    if (!rec) v.push({ file: wf, detail: 'no step runs "node scripts/digest-recorder.mjs record": the record would never grow' });
    else {
      if (rec['continue-on-error'] !== true) v.push({ file: wf, detail: 'the digest-recorder step lacks continue-on-error: its failure would stop the bot (FR-053)' });
      if (at > runAt) v.push({ file: wf, detail: 'the digest-recorder step must come before the Renovate step' });
    }
    if (!String(env.RENOVATE_CUSTOM_DATASOURCES ?? '').includes('"digest-record"')) v.push({ file: wf, detail: 'the Renovate step sets no "digest-record" datasource in RENOVATE_CUSTOM_DATASOURCES' });
    else if (!env.RENOVATE_CUSTOM_DATASOURCES.includes(`?ref=\${{ steps.${rec?.id}.outputs.ref }}`)) v.push({ file: wf, detail: 'Renovate must read the record at the commit the recorder verified (?ref=${{ steps.<id>.outputs.ref }}), not at the branch' });
    if (!/"allowInternal": true/.test(env.RENOVATE_HOST_RULES ?? '')) v.push({ file: wf, detail: 'the Renovate step sets no RENOVATE_HOST_RULES entry with "allowInternal": true for the record: Renovate will refuse an internal host' });
    return v;
  },
};

/** Run the rules (all, or `only`) and return sorted violations [{ rule, file, detail }]. */
export function checkRules({ config, workflow, root = REPO_ROOT, exclusions = [], only = RULE_IDS, policy }) {
  const files = listFiles(root);
  let policyError;
  if (policy === undefined) {
    try { policy = loadPolicy({ root }); } catch (e) { policy = null; policyError = e.message; }
  }
  const ctx = { config, workflow, root, exclusions, files, policy, policyError };
  const out = [];
  for (const id of only) for (const x of RULES[id](ctx)) out.push({ rule: id, ...x });
  return out.sort((a, b) => Number(a.rule.slice(1)) - Number(b.rule.slice(1)) || a.file.localeCompare(b.file) || a.detail.localeCompare(b.detail));
}

// ── the run verdict (research R11, data-model.md "Run verdict") ──────────────────────────────────

const PASSING = new Set(['done', 'no-work', 'not-scheduled']);
const REFUSAL = /Failed to look up|\b40[13]\b|authenticat/i;

/** Judge Renovate's JSON log records: RunVerdict.result, .errors, .refusals and .repository. */
/** The lock-file-maintenance branch's result in this run, from Renovate's own record (feature 012, R3). */
function lockfileResult(records) {
  const info = records.filter((r) => r.msg === 'branches info extended').at(-1);
  return info?.branchesInformation?.find((b) => b.branchName === 'renovate/lock-file-maintenance')?.result ?? 'absent';
}

// The health report's freshness states that fail the bot's own verdict (feature 012, research R6).
const STALE_HEALTH = /^(stale|missing|unknown)\b/;

export function judgeRun(records, { repository = DEFAULT_REPOSITORY, health } = {}) {
  const fail = (reason) => ({ ok: false, reason, line: `❌ renovate run: ${reason}` });
  if (!records.length) return fail('the run produced no log');
  const error = records.find((r) => r.level >= 50);
  if (error) return fail(`ERROR: ${error.msg}${error.err?.message ? ` (${error.err.message})` : ''}`);
  const refusal = records.find((r) => r.level === 40 && REFUSAL.test(`${r.msg ?? ''} ${r.err?.message ?? ''} ${r.statusCode ?? ''}`));
  if (refusal) return fail(`a lookup or credential was refused: ${refusal.msg}`);
  const finished = records.filter((r) => /^Repository finished/i.test(r.msg ?? '') && r.repository === repository);
  if (!finished.length) return fail(`the run never reached the repository ${repository}`);
  const last = finished.at(-1);
  const result = last.result ?? last.res;
  if (!PASSING.has(result)) return fail(`the repository finished with result "${result}"`);
  const prs = records.filter((r) => /^PR created/i.test(r.msg ?? '')).length;
  // The lock-file suffix is what check-lockfile-refresh.mjs reads off this status on the window run.
  const tail = `; lock file: ${lockfileResult(records)}${health ? `; health report: ${health}` : ''}`;
  if (health && STALE_HEALTH.test(health)) {
    return { ok: false, result, reason: `the weekly health report is ${health}`, line: `❌ renovate run: ${result}, ${prs} PR(s) created${tail}` };
  }
  return { ok: true, result, line: `✅ renovate run: ${result}, ${prs} PR(s) created${tail}` };
}

/** Post the verdict as the commit status renovate/verdict: a scheduled run has no other readable record. */
export async function publishVerdict(verdict, { env = process.env, fetch: doFetch = fetch, log = console.log, error = console.error } = {}) {
  for (const k of ['GITHUB_TOKEN', 'GITHUB_SERVER_URL', 'GITHUB_REPOSITORY', 'GITHUB_SHA']) {
    if (!env[k]) { error(`[renovate] ✗ cannot publish the verdict status: ${k} is not set`); return 1; }
  }
  const state = verdict.ok ? 'success' : 'failure';
  try {
    const res = await doFetch(`${env.GITHUB_SERVER_URL}/api/v1/repos/${env.GITHUB_REPOSITORY}/statuses/${env.GITHUB_SHA}`, {
      method: 'POST',
      headers: { Authorization: `token ${env.GITHUB_TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ state, context: 'renovate/verdict', description: verdict.line.slice(0, 250),
        target_url: `${env.GITHUB_SERVER_URL}/${env.GITHUB_REPOSITORY}/actions/runs/${env.GITHUB_RUN_NUMBER ?? ''}` }),
    });
    if (!res.ok) { error(`[renovate] ✗ the status POST was refused: HTTP ${res.status}`); return 1; }
  } catch (e) { error(`[renovate] ✗ the status POST failed: ${e.message}`); return 1; }
  log(`[renovate] renovate/verdict → ${state}`);
  return 0;
}

function readLog(path) {
  if (!existsSync(path)) return [];
  return readFileSync(path, 'utf8').split('\n').filter((l) => l.trim()).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });
}

// ── the real tree ────────────────────────────────────────────────────────────────────────────────

export function loadTree(root = REPO_ROOT) {
  const cfgPath = join(root, 'renovate.json');
  if (!existsSync(cfgPath)) throw new ConfigInputError('no renovate.json at the repository root');
  const config = JSON.parse(readFileSync(cfgPath, 'utf8'));
  const wfPath = join(root, '.forgejo/workflows/renovate.yml');
  const workflow = existsSync(wfPath) ? parseYaml(readFileSync(wfPath, 'utf8')) : {};
  const exPath = join(root, 'security/dependencies/unmanaged-pins.yaml');
  const exclusions = existsSync(exPath) ? loadExclusions(readFileSync(exPath, 'utf8')) : [];
  return { config, workflow, root, exclusions };
}

// ── --selftest ───────────────────────────────────────────────────────────────────────────────────
// Every rule must pass a compliant fixture and fail a broken one, before CI trusts its silence.

function selftestFixture() {
  const window = '* 5 * * 3'; // one clock hour (FR-056)
  const root = mkdtempSync(join(tmpdir(), 'renovate-selftest-'));
  const put = (p, t) => { mkdirSync(dirname(join(root, p)), { recursive: true }); writeFileSync(join(root, p), t); };
  put('pnpm-lock.yaml', '');
  put('scripts/tool.mjs', "export const SEMGREP_PIN = '1.185.0';\n");
  // The checksum-guarded tools' constants, so C8's parity half has each pair's sha256 to find (feature 026).
  for (const pair of CHECKSUM_PAIRS) {
    const sha = 'b'.repeat(64);
    const text = pair.shaName.includes('.')
      ? `export const ${pair.shaName.split('.')[0]} = Object.freeze({\n  sha256: '${sha}',\n});\n`
      : `export const ${pair.shaName} = '${sha}';\n`;
    const path = join(root, pair.file);
    put(pair.file, (existsSync(path) ? readFileSync(path, 'utf8') : '') + text);
  }
  // One base image pinned by digest and served from the record, for C13 (Story 11).
  put('x.Dockerfile', `# renovate-matured: 20261219173941\nFROM base:1@sha256:${'c'.repeat(64)}\n`);
  put('openwiki/x.md', '---\nresource: docs/runbooks/x.md\n---\n');
  const config = {
    timezone: 'UTC', schedule: [window], prHourlyLimit: 5, prConcurrentLimit: 6, osvVulnerabilityAlerts: true,
    rebaseWhen: 'behind-base-branch',
    vulnerabilityAlerts: { schedule: [], minimumReleaseAge: '12 hours' }, lockFileMaintenance: { enabled: true, schedule: [window] },
    dependencyDashboard: { enabled: true, labels: [DASHBOARD_LABEL] },
    customManagers: [{ customType: 'regex', managerFilePatterns: ['/^scripts\\/tool\\.mjs$/'], matchStrings: ["SEMGREP_PIN = '(?<currentValue>[\\d.]+)'"], depNameTemplate: 'semgrep', datasourceTemplate: 'pypi' },
    { customType: 'regex', managerFilePatterns: ['/^x\\.Dockerfile$/'], datasourceTemplate: RECORD_DATASOURCE,
      matchStrings: ['# renovate-matured: (?<currentValue>\\d{14})\\nFROM (?<depName>[^\\s@]+)@(?<currentDigest>sha256:[a-f0-9]{64})'] }],
    packageRules: [
      { matchPackageNames: ['*'], minimumReleaseAge: '3 days' },
      { matchUpdateTypes: ['lockFileMaintenance'], prPriority: -1 },
      { matchManagers: ['github-actions', 'custom.regex'], matchUpdateTypes: ['patch', 'minor', 'digest', 'pinDigest', 'pin'],
        matchDepNames: ['*', ...LOCKSTEP_GROUPS.flatMap((g) => (g.groupName === 'nx' ? ['!nx', '!/^@nx\\//'] : g.members.map((m) => `!${m}`))), '!renovate'], groupName: PIN_GROUP, prPriority: 4 },
      { matchManagers: ['npm'], matchUpdateTypes: ['patch', 'minor'], matchPackageNames: ['*', '!nx', '!/^@nx\\//'], groupName: 'patch and minor', prPriority: 2 },
      ...LOCKSTEP_GROUPS.map((g) => ({ matchPackageNames: g.groupName === 'nx' ? ['nx', '/^@nx\\//'] : g.members, groupName: g.groupName, prPriority: g.groupName === 'spec kit' ? 1 : 3,
        ...(g.groupName === 'spec kit' ? { dependencyDashboardApproval: true, description: 'Why: x. Re-check: y.' } : {}) })),
      { matchUpdateTypes: ['digest', 'pinDigest'], groupName: PIN_GROUP, prPriority: 4 },
      { matchDatasources: ['docker'], matchUpdateTypes: ['pinDigest', 'digest'], minimumReleaseAgeBehaviour: 'timestamp-optional' },
      { matchManagers: ['github-actions'], matchUpdateTypes: ['pinDigest', 'digest'], minimumReleaseAgeBehaviour: 'timestamp-optional' },
      { matchUpdateTypes: ['major'], dependencyDashboardApproval: true, description: 'Why: x. Re-check: y.' },
      { matchPackageNames: ['actions/upload-artifact'], allowedVersions: '<4', description: 'Why: x. item #1. Re-check: y.' },
      ...CHECKSUM_PAIRS.map((p) => ({ matchDepNames: [p.depName], postUpgradeTasks: { commands: [`node scripts/refresh-pin-checksum.mjs ${p.pin}`], fileFilters: [p.file] } })),
      { matchManagers: ['dockerfile'], matchPackageNames: ['base'], matchUpdateTypes: ['digest'], enabled: false, description: 'Why: x. item #1. Re-check: y.' },
      { matchDatasources: ['docker', RECORD_DATASOURCE], postUpgradeTasks: { commands: [DISCHARGE_COMMAND], fileFilters: [ALLOWLIST_FILE] } },
    ],
  };
  const workflow = { on: { schedule: [{ cron: '17 1,7,13,19 * * *' }, { cron: '0 5 * * 3' }] }, jobs: { r: { steps: [
    { run: 'bash scripts/install-pnpm.sh' },
    { env: { RENOVATE_ALLOWED_COMMANDS: JSON.stringify([`^node scripts/refresh-pin-checksum\\.mjs (${CHECKSUM_PAIRS.map((p) => p.pin).join('|')})$`, '^node scripts/discharge-allowlist\\.mjs$']) } },
    { id: 'rec', 'continue-on-error': true, run: 'node scripts/digest-recorder.mjs record' },
    { run: 'npx renovate@1', env: { RENOVATE_CUSTOM_DATASOURCES: '{"digest-record": "?ref=${{ steps.rec.outputs.ref }}"}', RENOVATE_HOST_RULES: '[{"allowInternal": true}]' } },
  ] } } };
  const eligible = (id, extra = {}) => ({ id, branch: `renovate/${id}`, author: 'dependencyBot', updateTypes: ['patch', 'minor'], ...extra });
  const policy = {
    version: 1, accounts: { dependencyBot: 'bot', securityHeal: 'bot', automerge: 'merger', ciDigest: 'digest' },
    ledgerItem: 1, dashboardItem: 2, routineCap: 5, majors: 'never',
    eligible: ['pin-group', 'node-toolchain', 'nx', 'rust-toolchain', 'uv', 'patch-and-minor'].map((id) => eligible(id))
      .concat(eligible('lock-file-maintenance', { updateTypes: ['lockFileMaintenance'] })),
    order: ['pin-group', 'node-toolchain', 'nx', 'rust-toolchain', 'uv', 'patch-and-minor', 'lock-file-maintenance'],
    allowedPaths: ['pnpm-lock.yaml'], pinOnlyPaths: ['.forgejo/workflows/*.yml'], deletionOnlyPaths: [],
    neverAutomerge: ['renovate.json', 'scripts/check-renovate-config.mjs', 'scripts/lib/**'], neverPackages: ['github/spec-kit'],
  };
  // The pair constants carry no version here, so they are excluded rather than managed: C6 then judges the rest.
  const exclusions = CHECKSUM_PAIRS.map((pair) => ({ file: pair.file, match: 'sha256|SHA256', reason: 'a selftest fixture constant for C8 parity', addedBy: 'selftest' }))
    .filter((e, i, all) => all.findIndex((x) => x.file === e.file) === i);
  return { config, workflow, root, exclusions, policy };
}

const labelled = (label, fn) => Object.assign(fn, { label });
const ruleOf = (c, pred) => c.config.packageRules.findIndex(pred);
const isPinVersions = (r) => r.groupName === PIN_GROUP && r.matchManagers;

// Each rule's breaks. A list proves each mutation separately: the rule must catch every one. A labelled break is
// reported as `<rule>:<label>` in `proved`.
const BREAKS = {
  C1: [
    (c) => { c.config.rebaseWhen = 'conflicted'; },
    // Feature 026: the controller is the only merger, so automerge on the lock-file track is now a break too.
    Object.assign((c) => { c.config.lockFileMaintenance.automerge = true; }, { label: 'lockFileMaintenance.automerge' }),
  ],
  C2: (c) => { c.config.timezone = 'America/New_York'; },
  C3: (c) => { c.config.vulnerabilityAlerts.schedule = ['* 5-6 * * 3']; },
  C4: [
    (c) => { c.config.prConcurrentLimit = 1; },
    // Feature 026: the limit is the policy's routineCap, priorities follow its order, lock files lowest, groups first.
    labelled('routineCap', (c) => { c.config.prHourlyLimit = 4; }),
    labelled('order', (c) => { c.config.packageRules[ruleOf(c, (r) => r.groupName === 'patch and minor')].prPriority = 9; }),
    labelled('lock-lowest', (c) => { c.config.packageRules[ruleOf(c, (r) => (r.matchUpdateTypes ?? []).includes('lockFileMaintenance'))].prPriority = 0; }),
    labelled('group-before-hold', (c) => { const [hold] = c.config.packageRules.splice(ruleOf(c, (r) => r.allowedVersions), 1); c.config.packageRules.splice(2, 0, hold); }),
    labelled('one-hour-window', (c) => { c.config.schedule = ['* 5-6 * * 3']; }),
  ],
  C5: (c) => { c.workflow.jobs.r.steps[0].run = 'echo'; },
  C6: (c) => { c.config.customManagers = []; },
  C7: [
    (c) => { c.config.packageRules = c.config.packageRules.filter((r) => JSON.stringify(r.matchUpdateTypes) !== '["major"]'); },
    labelled('neverPackages-approval', (c) => { delete c.config.packageRules[ruleOf(c, (r) => r.groupName === 'spec kit')].dependencyDashboardApproval; }),
  ],
  C8: [
    (c) => { c.config.packageRules = c.config.packageRules.filter((r) => !r.postUpgradeTasks); },
    labelled('guarded-not-refreshed', (c) => { writeFileSync(join(c.root, 'scripts/install-extra.mjs'), `export const EXTRA_SHA256 = '${'b'.repeat(64)}';\n`); }),
    labelled('refreshed-not-guarded', (c) => { rmSync(join(c.root, CHECKSUM_PAIRS[0].file)); }),
    labelled('unreleased-source', (c) => { c.config.customManagers.push({ customType: 'regex', managerFilePatterns: ['/^x$/'], matchStrings: ["V = '(?<currentValue>[\\d.]+)'"], depNameTemplate: CHECKSUM_PAIRS[0].depName, datasourceTemplate: 'github-tags' }); }),
  ],
  C9: (c) => { c.config.dependencyDashboard.labels = ['renovate']; },
  C10: [
    (c) => { c.config.packageRules = c.config.packageRules.filter((r) => r.groupName !== 'nx'); },
    labelled('pin-takes-lockstep', (c) => {
      const [pin] = c.config.packageRules.splice(ruleOf(c, isPinVersions), 1);
      pin.matchDepNames = ['*'];
      c.config.packageRules.splice(ruleOf(c, (r) => r.groupName === 'spec kit') + 1, 0, pin);
    }),
    labelled('digest-in-pin-group', (c) => { c.config.packageRules.splice(ruleOf(c, (r) => r.groupName === PIN_GROUP && !r.matchManagers), 1); }),
  ],
  C11: (c) => { writeFileSync(join(c.root, 'openwiki/x.md'), '---\nresource: package.json\n---\n'); },
  C12: [
    (c) => { c.config.packageRules.splice(2, 0, { matchPackageNames: ['foo'], groupName: 'foo group', prPriority: 2 }); },
    labelled('lockFileMaintenance', (c) => { c.config.lockFileMaintenance.enabled = false; }),
    labelled('order-group', (c) => { c.config.packageRules = c.config.packageRules.filter((r) => r.groupName !== 'uv'); }),
    labelled('never-automerge-file', (c) => {
      writeFileSync(join(c.root, 'scripts/check-renovate-config.mjs'), "export const RENOVATE_VERSION = '44.264.1';\n");
      c.config.customManagers.push({ customType: 'regex', managerFilePatterns: ['/^scripts\\/check-renovate-config\\.mjs$/'],
        matchStrings: ["RENOVATE_VERSION = '(?<currentValue>[\\d.]+)'"], depNameTemplate: 'renovate', datasourceTemplate: 'npm' });
      const pin = c.config.packageRules[ruleOf(c, isPinVersions)];
      pin.matchDepNames = pin.matchDepNames.filter((n) => n !== '!renovate');
    }),
  ],
  C13: [
    (c) => { writeFileSync(join(c.root, 'x.Dockerfile'), `FROM base:1@sha256:${'c'.repeat(64)}\n`); },
    labelled('built-in-digest', (c) => { c.config.packageRules.splice(ruleOf(c, (r) => r.enabled === false), 1); }),
    labelled('recorder-step', (c) => { c.workflow.jobs.r.steps = c.workflow.jobs.r.steps.filter((x) => x.id !== 'rec'); }),
    labelled('verified-commit', (c) => { const s = c.workflow.jobs.r.steps.find((x) => x.env?.RENOVATE_HOST_RULES); s.env.RENOVATE_CUSTOM_DATASOURCES = '{"digest-record": "?ref=main"}'; }),
  ],
};

export function renovateConfigSelftest() {
  const failures = [];
  const proved = [];
  for (const id of RULE_IDS) {
    const breaks = [BREAKS[id]].flat();
    let ok = true;
    for (const brk of breaks) {
      const fx = selftestFixture();
      const clean = checkRules({ ...fx, only: [id] });
      if (clean.length) { failures.push(`${id} fails the compliant fixture: ${clean[0].detail}`); ok = false; break; }
      brk(fx);
      const name = brk.label ? `${id}:${brk.label}` : id;
      if (!checkRules({ ...fx, only: [id] }).length) { failures.push(`${name} passes a broken fixture`); ok = false; continue; }
      if (brk.label) proved.push(name);
    }
    if (ok) proved.push(id);
  }
  const good = judgeRun([{ level: 30, msg: 'Repository finished', repository: DEFAULT_REPOSITORY, result: 'done' }]);
  if (good.ok && !judgeRun([]).ok) proved.push('verdict'); else failures.push('the run verdict passes an empty log or fails a done run');
  return { proved, failures };
}

// ── CLI ──────────────────────────────────────────────────────────────────────────────────────────

// ── the workflow's preflight and dispatch-mode steps ─────────────────────────────────────────────
// Here rather than as `curl -H "Authorization: token $X"` in the workflow, which would put a credential
// on a process's argv (scripts/check-no-argv-secrets.mjs exists for exactly that).

/**
 * Fail the run by name, before Renovate starts, when its credential is missing or refused (FR-015), or when it
 * belongs to an account other than the dependency bot the merging policy trusts (feature 026, US3-AC6). The expected
 * login is `accounts.dependencyBot` in .forgejo/dependency-automerge-policy.json, so a rename is one edit there.
 */
export async function preflightToken({ env = process.env, fetch: doFetch = fetch, policy } = {}) {
  if (!env.RENOVATE_TOKEN?.trim()) {
    return { ok: false, line: '❌ RENOVATE_TOKEN is empty: add the bot account\'s token as the repository Actions secret RENOVATE_TOKEN (docs/runbooks/renovate.md)' };
  }
  let status;
  let login;
  try {
    const res = await doFetch(`${env.GITHUB_SERVER_URL}/api/v1/user`, { headers: { Authorization: `token ${env.RENOVATE_TOKEN}` }, signal: AbortSignal.timeout(30_000) });
    status = res.status;
    if (res.ok) login = String((await res.json())?.login ?? '');
  } catch (e) { return { ok: false, line: `❌ GET /api/v1/user failed before an answer: ${e.message}` }; }
  if (login === undefined) return { ok: false, line: `❌ GET /api/v1/user with RENOVATE_TOKEN answered HTTP ${status}: the token is expired, revoked or lacks read:user` };
  let expected;
  try {
    expected = (policy ?? loadPolicy()).accounts?.dependencyBot;
  } catch (e) { return { ok: false, line: `❌ the dependency bot account could not be read from .forgejo/dependency-automerge-policy.json: ${e.message}` }; }
  if (!login || login !== expected) return { ok: false, line: `✗ RENOVATE_TOKEN belongs to ${login || '(no login)'}, not the dependency bot account ${expected}` };
  return { ok: true, line: `✅ RENOVATE_TOKEN accepted (GET /api/v1/user → 200) and belongs to the dependency bot account ${expected}` };
}

/** On a dispatch, record the RESOLVED mode as renovate/mode: this forge shows no step's resolved expression. */
export async function publishMode({ env = process.env, fetch: doFetch = fetch, log = console.log, error = console.error } = {}) {
  const mode = env.RENOVATE_DRY_RUN ? 'DRY RUN (creates nothing)' : 'LIVE';
  log(`[renovate] resolved mode: ${mode}`);
  try {
    const res = await doFetch(`${env.GITHUB_SERVER_URL}/api/v1/repos/${env.GITHUB_REPOSITORY}/statuses/${env.GITHUB_SHA}`, {
      method: 'POST',
      headers: { Authorization: `token ${env.GITHUB_TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ context: 'renovate/mode', state: 'success', description: mode }),
    });
    if (!res.ok) { error(`[renovate] ✗ the renovate/mode POST was refused: HTTP ${res.status}`); return 1; }
  } catch (e) { error(`[renovate] ✗ the renovate/mode POST failed: ${e.message}`); return 1; }
  return 0;
}

export async function main(argv = process.argv.slice(2), { env = process.env, log = console.log, error = console.error } = {}) {
  if (argv.includes('--help')) { log(USAGE); return 0; }
  if (argv[0] === '--print-renovate-version') { log(RENOVATE_VERSION); return 0; }
  if (argv[0] === '--selftest') {
    const { proved, failures } = renovateConfigSelftest();
    for (const f of failures) error(`[renovate-config] ✗ selftest: ${f}`);
    if (failures.length) return 1;
    log(`[renovate-config] ✅ selftest: ${proved.join(', ')} each fail a broken fixture and pass a compliant one`);
    return 0;
  }
  if (argv[0] === '--preflight') {
    const r = await preflightToken({ env });
    (r.ok ? log : error)(`[renovate] ${r.line}`);
    return r.ok ? 0 : 1;
  }
  if (argv[0] === '--publish-mode') return publishMode({ env, log, error });
  if (argv[0] === '--run-verdict') {
    if (!argv[1]) { error(USAGE); return 2; }
    const h = argv.indexOf('--health-freshness');
    // A freshness file the watchdog step failed to write is `unknown`, which fails: never silently fresh.
    const health = h < 0 ? undefined : (existsSync(argv[h + 1] ?? '') ? readFileSync(argv[h + 1], 'utf8').trim() || 'unknown' : 'unknown');
    const verdict = judgeRun(readLog(argv[1]), { repository: env.GITHUB_REPOSITORY || DEFAULT_REPOSITORY, health });
    (verdict.ok ? log : error)(`[renovate] ${verdict.line}`);
    if (argv.includes('--publish-verdict')) await publishVerdict(verdict, { env, log, error });
    return verdict.ok ? 0 : 1;
  }
  let root = REPO_ROOT;
  if (argv[0] === '--root') { if (!argv[1]) { error(USAGE); return 2; } root = resolve(argv[1]); } else if (argv.length) { error(USAGE); return 2; }
  let tree;
  try { tree = loadTree(root); } catch (e) { error(`[renovate-config] ✗ ${e.message}`); return 2; }
  const violations = checkRules(tree);
  for (const x of violations) error(`[renovate-config] ✗ ${x.rule} ${x.file}: ${x.detail}`);
  if (violations.length) { error(`[renovate-config] ❌ ${violations.length} violation(s)`); return 1; }
  const pins = classifyPins(detectPins(root), tree.config, tree.exclusions, root);
  const excluded = pins.filter((p) => p.managedBy === 'excluded').length;
  const holds = rules(tree.config).filter((r) => r.enabled === false || r.allowedVersions !== undefined || r.ignoreDeps !== undefined).length;
  log(`[renovate-config] ✅ renovate config: ${pins.length - excluded} pins managed, ${excluded} excluded, ${holds} holds justified`);
  return 0;
}

if (isMain(import.meta.url)) {
  main().then((code) => process.exit(code), (e) => { console.error(`[renovate-config] ✗ ${e.message}`); process.exit(2); });
}
