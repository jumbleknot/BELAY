#!/usr/bin/env node
// pdlc-release.mjs: publish the pdlc server's two install files as a forge release when its version changes
// (backlog item #105).
//
// WHY THIS EXISTS. `pdlc:pack` builds `pdlc-<version>.mcpb` and `proposal-intake-<version>.zip`, and until this the
// operator got them only by asking a coding session to build and hand them over. Nothing tied an installed build to
// its commit, and on 2026-11-29 the operator was still on 0.2.4 a day after 0.2.5 merged because the files never
// reached them. Now `.forgejo/workflows/pdlc-release.yml` runs this on every push to `main`:
//
//   node scripts/pdlc-release.mjs plan --sha <commit> [--before <commit>] [--event push|workflow_dispatch]
//       Decides, and writes release=true|false and version=<v> to $GITHUB_OUTPUT. On a push it releases only when
//       mcp-servers/pdlc/manifest.json's `version` differs between --before (the push's `before` sha, falling back
//       to the commit's first parent) and --sha. A manual dispatch skips that comparison: it is how a missed or
//       first release is made. Either way a version whose release already has both files is release=false.
//   node scripts/pdlc-release.mjs publish --sha <commit> [--dir target/pdlc]
//       After `pdlc:pack`: creates the release `pdlc-v<version>` on <commit> (the notes name it) and attaches the
//       two files. Idempotent: a complete release is left untouched, a partial one ON THE SAME COMMIT gets only its
//       missing files, and a partial one on ANOTHER commit is refused (files built elsewhere are never attached).
//   node scripts/pdlc-release.mjs prune --sha <commit> [--dry-run]
//       After `publish` (backlog item #126): keeps the newest KEEP_RELEASES `pdlc-v<semver>` releases by version,
//       plus the version at <commit> whatever its rank (a rollback is never deleted), and deletes every other one
//       with its tag (its attachments go with it). Best effort: a failed delete is a ::warning:: and exit 0, and the
//       next publish tries again. Any release whose tag is not exactly `pdlc-v<semver>` is never touched.
//
// Unknowns decide "no release", never a guess: a version that cannot be read on both sides of a push is a warning
// and release=false, and the manual dispatch is the way to release it. A spurious release would name a commit that
// did not change the version; a missed one costs one dispatch.
//
// Credential: the run token (GITHUB_TOKEN) first; PDLC_RELEASE_TOKEN (write:repository) only when the run token is
// refused with 401/403. Both arrive through env, never argv, and never appear in output.
//
// Exit: 0 decided / published / already published · 1 a forge call or a check failed · 2 bad arguments.
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { basename, join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ArgvError, partitionArgsWithValues, wantsHelp } from './lib/argv-contract.mjs';
import { isMain } from './lib/is-main.mjs';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export const MANIFEST = 'mcp-servers/pdlc/manifest.json';
export const PACKAGE = 'mcp-servers/pdlc/package.json';
export const tagFor = (version) => `pdlc-v${version}`;
/** How many pdlc releases `prune` keeps (backlog item #126); the version just published is kept as well. */
export const KEEP_RELEASES = 3;
/** The two files `pdlc:pack` writes, in the order they are attached. Pinned by the workflow's guard test. */
export const assetNames = (version) => [`pdlc-${version}.mcpb`, `proposal-intake-${version}.zip`];

const VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const RELEASE_TAG = /^pdlc-v(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/;
const PAGE = 50;
const MAX_PAGES = 20;

/** Newest first: numeric major.minor.patch, a release above its pre-releases, pre-releases compared numerically. */
export function compareVersionsDesc(a, b) {
  const split = (v) => { const [core, pre = ''] = v.split(/-(.*)/s); return [core.split('.').map(Number), pre]; };
  const [[a1, a2, a3], ap] = split(a);
  const [[b1, b2, b3], bp] = split(b);
  if (a1 !== b1) return b1 - a1;
  if (a2 !== b2) return b2 - a2;
  if (a3 !== b3) return b3 - a3;
  if (ap === bp) return 0;
  if (!ap) return -1;
  if (!bp) return 1;
  return bp.localeCompare(ap, 'en', { numeric: true });
}
const FULL_SHA = /^[0-9a-f]{40}$/;
const ZERO_SHA = /^0+$/;

export const USAGE = `Usage:
  node scripts/pdlc-release.mjs plan --sha <commit> [--before <commit>] [--event push|workflow_dispatch]
  node scripts/pdlc-release.mjs publish --sha <commit> [--dir target/pdlc]
  node scripts/pdlc-release.mjs prune --sha <commit> [--dry-run]

plan writes release=true|false and version=<v> to $GITHUB_OUTPUT: on a push, true only when
${MANIFEST}'s version changed since --before (default: the commit's first parent);
on workflow_dispatch, true unless that version's release already has both files.
publish creates the release pdlc-v<version> on <commit> and attaches the two files from --dir.
prune keeps the newest ${KEEP_RELEASES} pdlc-v<version> releases and the version at <commit>, and deletes the rest
with their tags; a failed delete is a warning. --dry-run lists what it would delete.
Tokens come from env only: GITHUB_TOKEN, then PDLC_RELEASE_TOKEN on a 401/403.`;

/** The manifest's version at `rev`, or undefined when it cannot be read or is not a version. */
export function versionAt(rev, git) {
  try {
    const { version } = JSON.parse(git(['show', `${rev}:${MANIFEST}`]));
    return typeof version === 'string' && VERSION.test(version) ? version : undefined;
  } catch {
    return undefined;
  }
}

/**
 * @param {{request: (path: string, opts?: {method?: string, body?: object, token: string}) => Promise<any>,
 *          upload: (path: string, file: string, opts: {token: string}) => Promise<any>,
 *          git: (args: string[]) => string, exists: (file: string) => boolean, log: (line: string) => void,
 *          tokens: {GITHUB_TOKEN?: string, PDLC_RELEASE_TOKEN?: string}, repoPath: string}} deps
 */
export function createPdlcRelease({ request, upload, git, exists, log, tokens, repoPath }) {
  const order = [tokens.GITHUB_TOKEN, tokens.PDLC_RELEASE_TOKEN].filter((t) => typeof t === 'string' && t.trim() !== '');

  /** The run token first; PDLC_RELEASE_TOKEN only when the run token is refused. */
  const call = async (fn) => {
    let last;
    for (const token of order) {
      try { return await fn(token); } catch (e) {
        last = e;
        if (e?.status !== 401 && e?.status !== 403) throw e;
      }
    }
    if (last) {
      throw new Error(`${last.message}: every token was refused. Set the PDLC_RELEASE_TOKEN secret (write:repository); ` +
        'see docs/runbooks/ci.md "The pdlc-release workflow"');
    }
    throw new Error('no token: neither GITHUB_TOKEN nor PDLC_RELEASE_TOKEN is set');
  };

  /** The release for `tag`, or null when there is none. */
  const find = async (tag) => {
    try {
      return await call((token) => request(`${repoPath}/releases/tags/${encodeURIComponent(tag)}`, { token }));
    } catch (e) {
      if (e?.status === 404) return null;
      throw e;
    }
  };

  /** The commit a release's tag points at: its target when that is a sha, else the tag's own commit. */
  const commitOf = async (release) => {
    if (FULL_SHA.test(release.target_commitish ?? '')) return release.target_commitish;
    const tag = await call((token) => request(`${repoPath}/tags/${encodeURIComponent(release.tag_name)}`, { token }));
    return tag?.commit?.sha ?? tag?.id ?? '';
  };

  const missingAssets = (release, version) => {
    const have = new Set((release.assets ?? []).map((a) => a.name));
    return assetNames(version).filter((n) => !have.has(n));
  };

  /** @returns {Promise<{release: boolean, version?: string, reason: string}>} */
  const plan = async ({ sha, before, event }) => {
    const version = versionAt(sha, git);
    if (!version) return { release: false, reason: `cannot read a version from ${MANIFEST} at ${sha}` };
    if (event !== 'workflow_dispatch') {
      let base = before && !ZERO_SHA.test(before) ? before : '';
      let previous = base ? versionAt(base, git) : undefined;
      if (previous === undefined) {
        try { base = git(['rev-parse', `${sha}^1`]).trim(); } catch { base = ''; }
        previous = base ? versionAt(base, git) : undefined;
      }
      if (previous === undefined) {
        return { release: false, version, reason: `::warning::cannot read the previous version of ${MANIFEST}; ` +
          'nothing released. Dispatch pdlc-release on main to release it' };
      }
      if (previous === version) return { release: false, version, reason: `version unchanged (${version})` };
      log(`pdlc-release: version ${previous} -> ${version}`);
    }
    const existing = await find(tagFor(version));
    if (existing) {
      const missing = missingAssets(existing, version);
      if (missing.length === 0) return { release: false, version, reason: `${tagFor(version)} is already released with both files` };
      const at = await commitOf(existing);
      if (at !== sha) {
        throw new Error(`${tagFor(version)} exists on ${at || 'an unknown commit'} without ${missing.join(', ')}; ` +
          `refusing to attach files built from ${sha}`);
      }
      return { release: true, version, reason: `${tagFor(version)} exists but lacks ${missing.join(', ')}` };
    }
    return { release: true, version, reason: `no release yet for ${version}` };
  };

  /** @returns {Promise<{created: boolean, uploaded: string[], tag: string}>} */
  const publish = async ({ sha, dir }) => {
    const version = versionAt(sha, git);
    if (!version) throw new Error(`cannot read a version from ${MANIFEST} at ${sha}`);
    let packaged;
    try { packaged = JSON.parse(git(['show', `${sha}:${PACKAGE}`])).version; } catch { packaged = undefined; }
    if (packaged !== version) {
      throw new Error(`${PACKAGE} says ${packaged ?? 'nothing'} but ${MANIFEST} says ${version}; pdlc:pack names its files by the former`);
    }
    const files = assetNames(version).map((n) => join(dir, n));
    const absent = files.filter((f) => !exists(f));
    if (absent.length) throw new Error(`not built: ${absent.join(', ')} (run pnpm nx run pdlc:pack first)`);

    const tag = tagFor(version);
    let release = await find(tag);
    let created = false;
    if (!release) {
      release = await call((token) => request(`${repoPath}/releases`, {
        method: 'POST', token,
        body: {
          tag_name: tag, target_commitish: sha, name: `pdlc ${version}`, draft: false, prerelease: false,
          body: `pdlc ${version}, built by \`pnpm nx run pdlc:pack\` from commit ${sha}.\n\n` +
            'Install both files as `docs/runbooks/pdlc.md` "Install on the workstation" says.',
        },
      }));
      created = true;
      log(`pdlc-release: created ${tag} on ${sha}`);
    } else {
      const at = await commitOf(release);
      const missing = missingAssets(release, version);
      if (missing.length === 0) {
        log(`pdlc-release: ${tag} is already released with both files; nothing changed`);
        return { created: false, uploaded: [], tag };
      }
      if (at !== sha) {
        throw new Error(`${tag} exists on ${at || 'an unknown commit'} without ${missing.join(', ')}; ` +
          `refusing to attach files built from ${sha}`);
      }
    }
    const uploaded = [];
    for (const name of missingAssets(release, version)) {
      const file = files.find((f) => basename(f) === name);
      await call((token) => upload(`${repoPath}/releases/${release.id}/assets?name=${encodeURIComponent(name)}`, file, { token }));
      uploaded.push(name);
      log(`pdlc-release: attached ${name}`);
    }
    return { created, uploaded, tag };
  };

  /** @returns {Promise<{kept: string[], deleted: string[], failed: string[]}>} `deleted` is "would delete" in a dry run. */
  const prune = async ({ sha, dryRun = false, keep = KEEP_RELEASES }) => {
    const current = versionAt(sha, git);
    if (!current) throw new Error(`cannot read a version from ${MANIFEST} at ${sha}`);
    const found = [];
    for (let page = 1; page <= MAX_PAGES; page++) {
      const rows = await call((token) => request(`${repoPath}/releases?limit=${PAGE}&page=${page}`, { token })) ?? [];
      for (const r of rows) {
        const m = RELEASE_TAG.exec(r?.tag_name ?? '');
        if (m) found.push({ id: r.id, tag: r.tag_name, version: m[1] });
      }
      if (rows.length < PAGE) break;
    }
    found.sort((a, b) => compareVersionsDesc(a.version, b.version));
    const kept = found.slice(0, keep).map((r) => r.version);
    if (!kept.includes(current) && found.some((r) => r.version === current)) kept.push(current);
    const deleted = [];
    const failed = [];
    for (const r of found.filter((x) => !kept.includes(x.version))) {
      if (dryRun) { log(`pdlc-release: would delete ${r.tag} (dry run)`); deleted.push(r.version); continue; }
      try {
        await call((token) => request(`${repoPath}/releases/${r.id}`, { method: 'DELETE', token }));
        await call((token) => request(`${repoPath}/tags/${encodeURIComponent(r.tag)}`, { method: 'DELETE', token }));
        log(`pdlc-release: deleted ${r.tag} and its tag`);
        deleted.push(r.version);
      } catch (e) {
        log(`::warning::pdlc-release: could not delete ${r.tag}: ${e.message}; the next publish tries again`);
        failed.push(r.version);
      }
    }
    return { kept, deleted, failed };
  };

  return { plan, publish, prune };
}

export function parseArgs(argv) {
  const { flags, values, positionals } = partitionArgsWithValues(argv, {
    accepted: ['--dry-run'], withValues: ['--sha', '--before', '--event', '--dir'], maxPositionals: 1, usage: USAGE,
  });
  const [command] = positionals;
  if (!['plan', 'publish', 'prune'].includes(command)) throw Object.assign(new Error(`expected plan, publish or prune\n\n${USAGE}`), { usage: true });
  const sha = values.get('--sha');
  if (!sha || !FULL_SHA.test(sha)) throw Object.assign(new Error(`--sha must be a full 40-character commit\n\n${USAGE}`), { usage: true });
  const event = values.get('--event') ?? 'push';
  if (event !== 'push' && event !== 'workflow_dispatch') throw Object.assign(new Error(`--event must be push or workflow_dispatch\n\n${USAGE}`), { usage: true });
  if (command === 'publish' && (values.has('--before') || values.has('--event'))) {
    throw Object.assign(new Error(`publish takes --sha and --dir only\n\n${USAGE}`), { usage: true });
  }
  if (command === 'plan' && values.has('--dir')) throw Object.assign(new Error(`plan takes no --dir\n\n${USAGE}`), { usage: true });
  if (command === 'prune' && (values.has('--before') || values.has('--event') || values.has('--dir'))) {
    throw Object.assign(new Error(`prune takes --sha and --dry-run only\n\n${USAGE}`), { usage: true });
  }
  if (command !== 'prune' && flags.has('--dry-run')) throw Object.assign(new Error(`--dry-run is for prune only\n\n${USAGE}`), { usage: true });
  const out = { command, sha, before: values.get('--before') ?? '', event, dir: values.get('--dir') ?? 'target/pdlc' };
  return command === 'prune' ? { ...out, dryRun: flags.has('--dry-run') } : out;
}

export async function main(argv, { env = process.env, log = (l) => process.stdout.write(`${l}\n`) } = {}) {
  if (wantsHelp(argv)) { log(USAGE); return 0; }
  let args;
  try { args = parseArgs(argv); } catch (e) {
    // Exit 2 by return, not by process.exitCode (dieOnArgvError's soft form), so a caller embedding main() keeps control.
    if (e?.usage || e instanceof ArgvError) { log(e.message); return 2; }
    throw e;
  }
  const { forgeEndpoint } = await import('./ci-status.mjs');
  const { base, owner, repo } = forgeEndpoint();
  const secrets = [env.GITHUB_TOKEN, env.PDLC_RELEASE_TOKEN].filter(Boolean);
  const scrub = (s) => secrets.reduce((t, x) => t.split(x).join('***'), String(s));
  const fail = (method, path, res) => { const e = new Error(scrub(`${method} ${path.split('?')[0]}: HTTP ${res.status}`)); e.status = res.status; return e; };
  const request = async (path, { method = 'GET', body, token }) => {
    const res = await fetch(`${base}${path}`, {
      method, headers: { Authorization: `token ${token}`, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) throw fail(method, path, res);
    const text = await res.text();
    return text ? JSON.parse(text) : null;
  };
  const upload = async (path, file, { token }) => {
    const form = new FormData();
    form.append('attachment', new Blob([readFileSync(file)]), basename(file));
    const res = await fetch(`${base}${path}`, {
      method: 'POST', headers: { Authorization: `token ${token}`, Accept: 'application/json' }, body: form,
      signal: AbortSignal.timeout(300_000),
    });
    if (!res.ok) throw fail('POST', path, res);
    return res.json();
  };
  const git = (a) => execFileSync('git', a, { cwd: REPO_ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  const releaser = createPdlcRelease({
    request, upload, git, exists: existsSync, log: (l) => log(scrub(l)),
    tokens: { GITHUB_TOKEN: env.GITHUB_TOKEN, PDLC_RELEASE_TOKEN: env.PDLC_RELEASE_TOKEN },
    repoPath: `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
  });
  try {
    if (args.command === 'plan') {
      const { release, version, reason } = await releaser.plan(args);
      log(`pdlc-release: release=${release} — ${reason}`);
      if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, `release=${release}\nversion=${version ?? ''}\n`);
      return 0;
    }
    if (args.command === 'prune') {
      const { kept, deleted, failed } = await releaser.prune({ sha: args.sha, dryRun: args.dryRun });
      log(`pdlc-release: kept ${kept.map(tagFor).join(', ') || 'none'}; ${args.dryRun ? 'would delete' : 'deleted'} ` +
        `${deleted.map(tagFor).join(', ') || 'nothing'}${failed.length ? `; could not delete ${failed.map(tagFor).join(', ')}` : ''}`);
      return 0;
    }
    const { created, uploaded, tag } = await releaser.publish({ sha: args.sha, dir: resolve(REPO_ROOT, args.dir) });
    log(`pdlc-release: ${tag}: ${created ? 'created' : 'existing'}, attached ${uploaded.length ? uploaded.join(', ') : 'nothing'}`);
    return 0;
  } catch (e) {
    log(`pdlc-release: ${scrub(e.message)}`);
    return 1;
  }
}

if (isMain(import.meta.url)) process.exitCode = await main(process.argv.slice(2));
