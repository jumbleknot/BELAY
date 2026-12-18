#!/usr/bin/env node
// security-heal — find a newly published advisory on `main` before it reddens an unrelated PR, fix it
// when the fix is mechanical, and open a pull request for it (ADR-0007). The dependency auto-merge controller merges
// that PR once CI is green, under the written policy's `security-heal` entry (feature 026, ADR-0009).
//
// WHY THIS EXISTS. On 2026-12-06 three cross-spawn advisories were published against a lockfile nothing
// had touched. Nothing scans `main` on a schedule, so the first anyone heard of them was an unrelated
// docs PR (#132) going red in `sast`, and then every open bot PR (#129-#131), all cut before the fix.
// Both fixes that day were mechanical:
//   1. an in-range refresh — `pnpm update -r --depth Infinity cross-spawn` (the parent's range already
//      allowed the fixed release; only the lockfile pinned the old one);
//   2. an override floor in the same major — `'minimatch@>=11.0.6 <11.0.10': '>=11.0.10 <12'`, for a
//      transitive dependency its parent pins exactly.
// This script tries them in that order, re-auditing after each, and reports anything left by name.
//
// WHAT IT NEVER DOES: cross a major (a floor is capped at the resolved major), touch an advisory the
// allowlist accepts (that is an operator's decision), push to `main` (it opens a PR on its own branch,
// `security-heal/sca`; the controller, scripts/dependency-automerge.mjs, merges it only when the required checks pass,
// recognising it by its author and the <!-- security-heal --> trailer that ends its body), or touch a Renovate branch.
//
// Usage:
//   node scripts/security-heal.mjs [--apply] [--verdict-out <path>]
//   node scripts/security-heal.mjs --publish-verdict <path>
//
// Without --apply it is a dry run: it makes the fix in the working tree and reports it, but commits,
// pushes and posts nothing. --apply needs, in the environment:
//   SECURITY_HEAL_TOKEN  the dependency bot's token (Actions secret RENOVATE_TOKEN, ADR-0007): pushes
//                        the branch and opens the PR. A PAT, so the PR's CI runs. It asks for no merge:
//                        the controller merges (feature 026).
//   CI_DIGEST_TOKEN      write:issue: one backlog item per advisory it cannot fix (feature 026).
//   GITHUB_SERVER_URL, GITHUB_REPOSITORY, GITHUB_RUN_NUMBER (set by Actions).
//
// Exit codes: 0 main is clean, or a fix PR is open · 1 an advisory needs a human, or a step failed ·
// 2 usage error.

import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ArgvError, dieOnArgvError, partitionArgsWithValues, wantsHelp } from './lib/argv-contract.mjs';
import { isMain } from './lib/is-main.mjs';
import { loadPolicy } from './lib/automerge-policy.mjs';
import { listAll } from './lib/forge-list.mjs';
import { applyAllowlist, compareVersions, suggestOverrideFloor } from './check-dependency-downgrade.mjs';
import { loadAllowlist } from './check-sast-findings.mjs';
import { inclusiveLowerBound, parseOverrideKey } from './check-override-consistency.mjs';
import { pnpmAdvisoryId, pnpmFindingLocation } from './sast-scan.mjs';
import { resolveNames } from './backlog.mjs';
import { carriesNonBotWork } from './lib/non-bot-work.mjs';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const NATIVE = resolve(REPO_ROOT, 'security/sast/reports/pnpm-audit-native.json');
const ALLOWLIST = resolve(REPO_ROOT, 'security/sast/allowlist.yaml');
const WORKSPACE_YAML = 'pnpm-workspace.yaml';
const ROOT_LOCK = 'pnpm-lock.yaml';
export const HEAL_BRANCH = 'security-heal/sca';
/** One backlog item per advisory the heal cannot fix (feature 026, FR-023): the title carries the advisory id. */
export const advisoryItemTitle = (id) => `security-heal: ${id} has no automatic fix`;
/** The labels each per-advisory item carries (data-model.md Per-advisory backlog item). */
const ADVISORY_LABELS = ['type/bug', 'priority/p1'];
/** The account that pushes and commits the heal: `accounts.securityHeal` in the merging policy (feature 026, US3-AC3). */
const healAccount = () => loadPolicy().accounts.securityHeal;
/** The trailer that ends the PR body: the controller's footer for the security-heal entry (feature 026). */
export const HEAL_FOOTER = '<!-- security-heal -->';
const TAG = '[security-heal]';

const USAGE = `usage: node scripts/security-heal.mjs [--apply] [--verdict-out <path>]
       node scripts/security-heal.mjs --publish-verdict <path>

Audits main's pnpm lockfile, fixes each un-allowlisted advisory by an in-range refresh or a same-major
override floor, and with --apply opens a PR the dependency auto-merge controller merges when green
(ADR-0007, ADR-0009). See docs/runbooks/ci.md.`;

// ── pure: what is vulnerable ───────────────────────────────────────────────────────────────────────

/**
 * Every (lockfile, package, resolved version, advisory) the audit reports and no unexpired allowlist
 * entry accepts. PURE; `allowlist` is loadAllowlist's result.
 */
export function openAdvisories(natives, allowlist, now) {
  const rows = [];
  for (const [lockfile, audit] of Object.entries(natives ?? {})) {
    const workspace = dirname(lockfile);
    for (const [key, adv] of Object.entries(audit?.advisories ?? {})) {
      const versions = [...new Set((adv.findings ?? []).map((f) => f.version).filter(Boolean))].sort(compareVersions);
      for (const version of versions) {
        rows.push({
          lockfile, workspace, name: adv.module_name, version, baseVersions: [],
          id: pnpmAdvisoryId(adv, key), severity: String(adv.severity ?? 'unknown'),
          range: String(adv.vulnerable_versions), patched: adv.patched_versions ? String(adv.patched_versions) : null,
          location: pnpmFindingLocation(workspace, adv.module_name, version),
        });
      }
    }
  }
  return applyAllowlist(rows, allowlist, now).failures;
}

// ── pure: the override edit ────────────────────────────────────────────────────────────────────────

const ENTRY = /^ {2}'([^']+)':\s*'([^']+)'\s*$/;

/**
 * Merge floors into pnpm-workspace.yaml's `overrides:` block, keeping every comment. A floor for a
 * package and major that already has a keyed override REPLACES it, both halves together, with the
 * key's lower bound widened to cover both spans (check-override-consistency.mjs holds the shape); any
 * other floor is appended with a comment naming its advisory. PURE: text in, text out.
 *
 * @param {string} text
 * @param {Array<{ key: string, value: string, note: string }>} floors
 */
export function mergeOverrides(text, floors) {
  const lines = text.split('\n');
  const start = lines.findIndex((l) => /^overrides:\s*$/.test(l));
  if (start < 0) throw new Error(`${WORKSPACE_YAML} has no top-level overrides: block`);
  let end = start + 1;
  while (end < lines.length && (lines[end] === '' || /^\s/.test(lines[end]))) end++;
  while (end > start + 1 && lines[end - 1].trim() === '') end--; // keep trailing blank lines after the block

  for (const floor of floors) {
    const want = parseOverrideKey(floor.key);
    const wantMajor = floor.value.match(/<\s*(\d+)/)?.[1];
    let replaced = false;
    for (let i = start + 1; i < end; i++) {
      const m = ENTRY.exec(lines[i]);
      if (!m) continue;
      const have = parseOverrideKey(m[1]);
      if (!have || have.name !== want.name || m[2].match(/<\s*(\d+)/)?.[1] !== wantMajor) continue;
      const lows = [inclusiveLowerBound(have.vulnerableRange), inclusiveLowerBound(want.vulnerableRange)];
      const low = lows.includes(null) ? null : lows.sort(compareVersions)[0];
      const fixed = inclusiveLowerBound(floor.value);
      const key = `${want.name}@${low ? `>=${low} ` : ''}<${fixed}`;
      lines.splice(i, 1, `  # ${floor.note}`, `  '${key}': '${floor.value}'`);
      end++;
      replaced = true;
      break;
    }
    if (!replaced) {
      lines.splice(end, 0, `  # ${floor.note}`, `  '${floor.key}': '${floor.value}'`);
      end += 2;
    }
  }
  return lines.join('\n');
}

/** One override per package and major: the highest floor any of its advisories needs. PURE. */
export function planFloors(rows, today) {
  const byKey = new Map();
  const unfixable = [];
  for (const r of rows) {
    if (r.lockfile !== ROOT_LOCK) { unfixable.push({ ...r, reason: 'only the root workspace lockfile is healed' }); continue; }
    const floor = suggestOverrideFloor(r);
    if (!floor) { unfixable.push({ ...r, reason: `no fixed release in major ${r.version.split('.')[0]}` }); continue; }
    const id = `${r.name}|${floor.value.match(/<\s*(\d+)/)[1]}`;
    const prev = byKey.get(id);
    const ids = [...new Set([...(prev?.ids ?? []), `${r.id} (${r.severity})`])];
    const higher = !prev || compareVersions(inclusiveLowerBound(floor.value), inclusiveLowerBound(prev.value)) > 0;
    byKey.set(id, { ...(higher ? floor : prev), name: r.name, ids });
  }
  const floors = [...byKey.values()].map((f) => ({
    key: f.key, value: f.value,
    note: `${f.ids.join(', ')}: ${f.name}. Floor set by security-heal on ${today} (ADR-0007).`,
  }));
  return { floors, unfixable };
}

/** The PR body: what was vulnerable, which lever cleared it. PURE. */
export function prBody({ refreshed, floored, runUrl }) {
  const lines = [
    'The scheduled `security-heal` run found advisories on `main` with a mechanical fix, and made it (ADR-0007).',
    'The dependency auto-merge controller merges it once `guardrails` and `sast` pass, under the `security-heal` entry of `.forgejo/dependency-automerge-policy.json` (ADR-0009). Close it to stop that.',
    '',
  ];
  if (refreshed.length) {
    lines.push('**In-range lockfile refresh** (the parent ranges already allowed the fix):', '');
    for (const r of refreshed) lines.push(`- \`${r.name}\` ${r.version}: ${r.id} (${r.severity})`);
    lines.push('');
  }
  if (floored.length) {
    lines.push('**Override floors** in `pnpm-workspace.yaml` (same major; the parent pins the vulnerable release):', '');
    for (const f of floored) lines.push(`- \`'${f.key}': '${f.value}'`, `  ${f.note}`);
    lines.push('');
  }
  if (runUrl) lines.push(`Run: ${runUrl}`, '');
  // The footer the controller requires (policy entry security-heal, preCheck "footer"). It must stay the last line.
  lines.push(HEAL_FOOTER);
  return lines.join('\n');
}

// ── the run ────────────────────────────────────────────────────────────────────────────────────────

/**
 * The heal, with every effect injected so the tests can drive it. Returns `{ code, verdict }`; the
 * verdict is one line for the security-heal/verdict status.
 *
 * deps: scan() → natives · update(names) · install() · readWorkspace() / writeWorkspace(text) ·
 *       changed() → bool · publish({ title, body }) → { pr } · closeStale() · reportHuman(rows) ·
 *       allowlist · now · log · error · apply
 */
export async function heal(deps) {
  const { log = console.log, error = console.error, apply = false } = deps;
  const today = (deps.now ?? new Date()).toISOString().slice(0, 10);
  const audit = () => openAdvisories(deps.scan(), deps.allowlist, today);

  let found;
  try {
    found = audit();
  } catch (e) {
    // Feature 026: a scan that could not run checked nothing, so it is neither clean nor a finding.
    error(`${TAG} ✗ the scan failed: ${e.message}`);
    return { code: 1, verdict: `${TAG} ❌ unable to check: ${String(e.message).split('\n')[0].slice(0, 160)}` };
  }
  if (!found.length) {
    if (apply) await deps.closeStale?.();
    return { code: 0, verdict: `${TAG} ✅ main is clean: no un-allowlisted advisory` };
  }
  log(`${TAG} ${found.length} open advisory finding(s): ${found.map((r) => `${r.location} ${r.id}`).join(', ')}`);

  // Lever 1: refresh in range. Root lockfile only; a nested workspace is reported, never guessed at.
  const rootNames = [...new Set(found.filter((r) => r.lockfile === ROOT_LOCK).map((r) => r.name))];
  if (rootNames.length) deps.update(rootNames);
  const afterRefresh = rootNames.length ? audit() : found;
  const left = new Set(afterRefresh.map((r) => `${r.name}|${r.id}`));
  const refreshed = found.filter((r) => !left.has(`${r.name}|${r.id}`));

  // Lever 2: a same-major floor for whatever the refresh could not reach.
  const { floors, unfixable } = planFloors(afterRefresh, today);
  let remaining = afterRefresh;
  if (floors.length) {
    deps.writeWorkspace(mergeOverrides(deps.readWorkspace(), floors));
    deps.install();
    remaining = audit();
  }

  const human = remaining.map((r) => unfixable.find((u) => u.location === r.location && u.id === r.id)
    ?? { ...r, reason: 'still vulnerable after the fix was applied' });
  if (human.length) error(`${TAG} ✗ ${human.length} finding(s) need a human:\n${human.map((h) => `  ${h.location} ${h.id}: ${h.reason}`).join('\n')}`);

  let prText = '';
  let leftAlone = false;
  if (deps.changed()) {
    const ids = [...new Set(found.map((r) => r.id))].filter((id) => !human.some((h) => h.id === id));
    const title = `fix(deps): security heal: ${ids.slice(0, 3).join(', ')}${ids.length > 3 ? ` and ${ids.length - 3} more` : ''}`;
    const body = prBody({ refreshed, floored: floors, runUrl: deps.runUrl });
    if (apply) {
      const published = await deps.publish({ title, body });
      const { pr } = published;
      leftAlone = Boolean(published.leftAlone);
      prText = leftAlone
        ? `left alone: carries non-bot work (PR #${pr}); a person finishes it`
        : `fix PR #${pr} opened, merges itself when green`;
    } else {
      prText = 'dry run: fix made in the working tree, nothing pushed';
      log(`${TAG} ${title}\n${body}`);
    }
  }

  if (human.length) {
    if (apply) await deps.reportHuman(human);
    return { code: 1, verdict: `${TAG} ❌ ${human.length} advisory finding(s) need a human${prText ? `; ${prText}` : ''}: ${human.map((h) => `${h.location} ${h.id}`).join(', ')}` };
  }
  if (!prText) {
    return { code: 1, verdict: `${TAG} ❌ the fixes cleared the audit but changed no tracked file: see the run log` };
  }
  if (leftAlone) return { code: 1, verdict: `${TAG} ❌ ${found.length} finding(s) not fixed on main; ${prText}` };
  return { code: 0, verdict: `${TAG} ✅ ${found.length} finding(s) fixed; ${prText}` };
}

// ── the effects ────────────────────────────────────────────────────────────────────────────────────

function sh(cmd, args, { env, allowFail = false } = {}) {
  const r = spawnSync(cmd, args, { cwd: REPO_ROOT, encoding: 'utf8', env: { ...process.env, ...env }, maxBuffer: 256 * 1024 * 1024 });
  if (r.status !== 0 && !allowFail) {
    throw new Error(`${cmd} ${args.join(' ')} failed (exit ${r.status}): ${(r.stderr || r.stdout || '').trim().slice(-600)}`);
  }
  return r;
}

function scan() {
  sh(process.execPath, ['scripts/sast-scan.mjs', '--scope', 'full', '--only', 'pnpm-audit']);
  return JSON.parse(readFileSync(NATIVE, 'utf8'));
}

/** The forge, as the bot (writes) and as the digest token (the per-advisory items). Never prints a token. */
export function forge(env, doFetch = fetch) {
  const base = `${env.GITHUB_SERVER_URL}/api/v1/repos/${env.GITHUB_REPOSITORY}`;
  const call = async (method, path, body, token) => {
    const res = await doFetch(`${base}${path}`, {
      method,
      headers: { Authorization: `token ${token}`, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    return { ok: res.ok, status: res.status, json: text ? (() => { try { return JSON.parse(text); } catch { return text; } })() : null };
  };
  const must = async (...a) => {
    const r = await call(...a);
    if (!r.ok) throw new Error(`${a[0]} ${a[1]}: HTTP ${r.status}`);
    return r.json;
  };
  const bot = env.SECURITY_HEAL_TOKEN;
  const issues = env.CI_DIGEST_TOKEN;
  return {
    openHealPr: async () => (await listAll('/pulls?state=open', { fetch: doFetch, token: bot, base }))
      .find((p) => p.head?.ref === HEAL_BRANCH) ?? null,
    prCommits: async (n) => (await listAll(`/pulls/${n}/commits`, { fetch: doFetch, token: bot, base }))
      .map((c) => ({ sha: c.sha, author: c.author?.login ?? null, committer: c.committer?.login ?? null })),
    createPr: (title, body) => must('POST', '/pulls', { base: 'main', head: HEAL_BRANCH, title, body }, bot),
    /** The heal token's own account: `{login, email}` (GET /user, as Renovate reads its git author with the same token). */
    self: async () => {
      const res = await doFetch(`${env.GITHUB_SERVER_URL}/api/v1/user`, { headers: { Authorization: `token ${bot}` } });
      if (!res.ok) throw new Error(`GET /user: HTTP ${res.status}`);
      const u = await res.json();
      return { login: u?.login ?? null, email: u?.email ?? null };
    },
    updatePr: (n, patch) => must('PATCH', `/pulls/${n}`, patch, bot),
    openIssues: () => listAll(`/issues?state=open&type=issues&q=${encodeURIComponent('security-heal')}`, { fetch: doFetch, token: issues, base }),
    labels: () => listAll('/labels', { fetch: doFetch, token: issues, base }),
    createIssue: (title, body, labels) => must('POST', '/issues', { title, body, labels }, issues),
  };
}

/** Push HEAD to the heal branch as the bot. The token travels in the environment, never in argv. */
function pushAsBot(token) {
  const basic = Buffer.from(`${healAccount()}:${token}`).toString('base64');
  sh('git', ['push', '--force', 'origin', `HEAD:refs/heads/${HEAL_BRANCH}`], {
    env: { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'http.extraHeader', GIT_CONFIG_VALUE_0: `Authorization: Basic ${basic}`, GIT_TERMINAL_PROMPT: '0' },
  });
}

export async function publish({ title, body }, { env = process.env, api = forge(env), push = pushAsBot, git = sh, log = console.log } = {}) {
  for (const k of ['SECURITY_HEAL_TOKEN', 'GITHUB_SERVER_URL', 'GITHUB_REPOSITORY']) {
    if (!env[k]) throw new Error(`${k} is not set: --apply cannot publish the fix`);
  }
  // Feature 026 (research R10): a person's commit on the heal branch is never force-pushed over. Read the open PR's
  // commits first; if any is not by the security-heal account (a null login counts), leave the branch alone.
  const who = healAccount();
  const open = await api.openHealPr();
  if (open && carriesNonBotWork(await api.prCommits(open.number), who)) {
    log(`${TAG} PR #${open.number} carries a commit not by ${who}: left alone, nothing pushed over it`);
    return { pr: open.number, leftAlone: true };
  }
  // The commit carries the email the forge holds for the heal account, so the forge links it to that login. An address
  // no account owns (the old `@noreply.invalid`) leaves a null login, which the controller and the check above both read
  // as a person's commit (first live window, 2026-12-16: PR #152 was left alone for ever).
  const me = await api.self();
  if (me?.login !== who || !me?.email) {
    throw new Error(`commit identity: SECURITY_HEAL_TOKEN belongs to ${me?.login ?? 'nobody'}${me?.login === who ? ', which has no email' : `, not ${who}`}; nothing committed`);
  }
  git('git', ['checkout', '-B', HEAL_BRANCH]);
  git('git', ['add', '-u']);
  git('git', ['-c', `user.name=${who}`, '-c', `user.email=${me.email}`, 'commit', '-m', `${title}\n\n${body}`]);
  push(env.SECURITY_HEAL_TOKEN);
  const pr = open ? open.number : (await api.createPr(title, body)).number;
  if (open) await api.updatePr(pr, { title, body });
  // No merge is requested here: the dependency auto-merge controller merges the PR when green (feature 026).
  log(`${TAG} PR #${pr} ${open ? 'updated' : 'opened'}; the dependency auto-merge controller merges it when guardrails and sast pass`);
  return { pr };
}

/** Whether an open item's title names `id` as a whole token (so GHSA-…-abc is not GHSA-…-abcd). */
const namesAdvisory = (title, id) => new RegExp(`(^|[^A-Za-z0-9-])${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^A-Za-z0-9-]|$)`).test(String(title ?? ''));

/**
 * One backlog item per advisory id the heal could not fix (feature 026, FR-023; data-model.md Per-advisory backlog
 * item), labelled type/bug and priority/p1 (resolved through backlog.mjs's label resolution, which refuses an unknown
 * label). Deduplicated by the id among open items: a later day's finding for an open item creates and comments nothing.
 */
export async function reportHuman(rows, { env = process.env, api = forge(env), log = console.log } = {}) {
  if (!env.CI_DIGEST_TOKEN) throw new Error('CI_DIGEST_TOKEN is not set: the per-advisory backlog items cannot be filed');
  const run = env.GITHUB_RUN_NUMBER ? `${env.GITHUB_SERVER_URL}/${env.GITHUB_REPOSITORY}/actions/runs/${env.GITHUB_RUN_NUMBER}` : '';
  const byId = new Map();
  for (const r of rows) byId.set(r.id, [...(byId.get(r.id) ?? []), r]);
  const open = await api.openIssues();
  let labelIds;
  for (const [id, found] of byId) {
    const existing = open.find((i) => namesAdvisory(i.title, id));
    if (existing) { log(`${TAG} ${id}: item #${existing.number} is already open`); continue; }
    labelIds ??= resolveNames(ADVISORY_LABELS, await api.labels(), 'label').map((l) => l.id);
    const body = [
      `The scheduled \`security-heal\` run could not fix the advisory ${id} on \`main\`:`, '',
      ...found.map((r) => `- \`${r.location}\` (${r.severity}; vulnerable ${r.range}${r.patched ? `; fixed ${r.patched}` : ''}): ${r.reason}`),
      '', 'Upgrade the parent that pins it, or record an operator-approved allowlist entry (docs/runbooks/sast.md). Close this item when main no longer carries it.',
      run && `Run: ${run}`,
    ].filter((l) => l !== '').join('\n');
    const item = await api.createIssue(advisoryItemTitle(id), body, labelIds);
    log(`${TAG} ${id}: opened item #${item.number}`);
  }
}

/** An open heal PR on a clean main was overtaken (main got the fix another way): close it. */
async function closeStale({ env = process.env, api = forge(env), log = console.log } = {}) {
  if (!env.SECURITY_HEAL_TOKEN) return;
  const open = await api.openHealPr();
  if (!open) return;
  await api.updatePr(open.number, { state: 'closed' });
  log(`${TAG} closed #${open.number}: main is already clean`);
}

/** The security-heal/verdict commit status: the only readable record of a scheduled run. */
export async function publishVerdict(path, { env = process.env, fetch: doFetch = fetch, log = console.log, error = console.error } = {}) {
  for (const k of ['GITHUB_TOKEN', 'GITHUB_SERVER_URL', 'GITHUB_REPOSITORY', 'GITHUB_SHA']) {
    if (!env[k]) { error(`${TAG} ✗ cannot publish the verdict status: ${k} is not set`); return 1; }
  }
  const line = existsSync(path) ? readFileSync(path, 'utf8').trim() : `${TAG} ❌ the run failed before a verdict: see the failure digest`;
  const state = env.JOB_STATUS === 'success' && line.includes('✅') ? 'success' : 'failure';
  const res = await doFetch(`${env.GITHUB_SERVER_URL}/api/v1/repos/${env.GITHUB_REPOSITORY}/statuses/${env.GITHUB_SHA}`, {
    method: 'POST',
    headers: { Authorization: `token ${env.GITHUB_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ state, context: 'security-heal/verdict', description: line.replace(`${TAG} `, '').slice(0, 250) }),
  });
  if (!res.ok) { error(`${TAG} ✗ the status POST was refused: HTTP ${res.status}`); return 1; }
  log(`${TAG} security-heal/verdict → ${state}: ${line}`);
  return 0;
}

export async function main(argv = process.argv.slice(2), env = process.env) {
  if (wantsHelp(argv)) { console.log(USAGE); return 0; }
  const { values, flags } = partitionArgsWithValues(argv, { accepted: ['--apply'], withValues: ['--verdict-out', '--publish-verdict'], usage: USAGE });
  if (values.has('--publish-verdict')) return publishVerdict(values.get('--publish-verdict'), { env });
  const apply = flags.has('--apply');
  const out = values.get('--verdict-out');
  let result;
  try {
    result = await heal({
      apply,
      scan,
      allowlist: loadAllowlist(ALLOWLIST),
      update: (names) => sh('pnpm', ['update', '-r', '--depth', 'Infinity', ...names]),
      install: () => sh('pnpm', ['install', '--no-frozen-lockfile']),
      readWorkspace: () => readFileSync(resolve(REPO_ROOT, WORKSPACE_YAML), 'utf8'),
      writeWorkspace: (t) => writeFileSync(resolve(REPO_ROOT, WORKSPACE_YAML), t),
      changed: () => sh('git', ['status', '--porcelain', '--untracked-files=no']).stdout.trim() !== '',
      runUrl: env.GITHUB_RUN_NUMBER ? `${env.GITHUB_SERVER_URL}/${env.GITHUB_REPOSITORY}/actions/runs/${env.GITHUB_RUN_NUMBER}` : '',
      publish: (p) => publish(p, { env }),
      reportHuman: (rows) => reportHuman(rows, { env }),
      closeStale: () => closeStale({ env }),
    });
  } catch (e) {
    result = { code: 1, verdict: `${TAG} ❌ ${String(e.message).split('\n')[0].slice(0, 200)}` };
    console.error(`${TAG} ✗ ${e.message}`);
  }
  console.log(result.verdict);
  if (out) writeFileSync(out, `${result.verdict}\n`);
  return result.code;
}

if (isMain(import.meta.url)) {
  main().then((code) => { process.exitCode = code; }, (e) => {
    if (e instanceof ArgvError) dieOnArgvError(e);
    else { console.error(`${TAG} ✗ ${e.message}`); process.exitCode = 1; }
  });
}
