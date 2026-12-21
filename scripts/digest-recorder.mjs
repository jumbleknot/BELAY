#!/usr/bin/env node
// Record every pinned base image's digests, so Renovate can propose one that has aged (feature 026, Story 11).
//
// WHY THIS EXISTS. Renovate knows only a tag's CURRENT digest and ages a refresh from that digest's push time. A tag
// rebuilt more often than the 3-day cooling-off restarts the clock every time, so its pin is never refreshed and a
// base-image fix never arrives (node:26-bookworm was rebuilt twice in two days, 2026-12). Registries do not list a tag's
// past digests, so somebody has to write them down as they appear.
//
// WHAT IT DOES, as a step of renovate.yml before Renovate. For every image pinned by tag and digest it asks the registry
// for the tag's current digest, appends an unseen one to that tag's file on the data branch, and rebuilds the file's
// `releases`, the list Renovate reads: the pin, and each newer digest the registry still serves (FR-049, FR-050).
//
// APPEND-ONLY (FR-047): a `history` entry is never changed or removed. TRUST (FR-052): it refuses a branch whose recent
// commits are not all the bot's, and hands Renovate the exact commit it verified (the step output `ref`), never the
// branch name. With no `ref` Renovate finds no record and proposes nothing from it.
//
// A failure never stops Renovate (FR-053): the step is `continue-on-error`. Each run is logged on the branch
// (`records/_runs.json`), and the weekly report names failed and missed runs.
//
// Ported from MCM:scripts/digest-recorder.mjs (its feature 121). BELAY's differences: a digest is aged from the registry's
// push time, not from when it was first seen (FR-048); the verified `ref`; the run log. Node built-ins only.
// Contract: specs/026-dependency-update-parity/contracts/digest-record.md.

import { spawnSync } from 'node:child_process';
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ArgvError, partitionArgs, wantsHelp } from './lib/argv-contract.mjs';
import { loadPolicy } from './lib/automerge-policy.mjs';
import { normaliseImage, readPins, recordPath } from './lib/digest-pins.mjs';
import { isMain } from './lib/is-main.mjs';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export const RECORD_BRANCH = 'renovate-digest-record';
export const RUNS_PATH = 'records/_runs.json';
export const ACCEPTED_FLAGS = ['--dry-run', '--help', '-h'];
export const USAGE = `Usage: node scripts/digest-recorder.mjs record [--dry-run]

  record            Append each pinned tag's current digest to its record on the data branch
                    ${RECORD_BRANCH}, in one commit. Needs RENOVATE_TOKEN (the dependency bot's),
                    GITHUB_SERVER_URL and GITHUB_REPOSITORY. Writes ref=<verified commit> to GITHUB_OUTPUT.
  record --dry-run  Resolve and print the same, write nothing to the branch. Without credentials it
                    compares with an empty record.
  --help, -h        This text.

Exit: 0 recorded or nothing new; 1 at least one image, or the write, failed; 2 usage error.`;

const DIGEST = /^sha256:[0-9a-f]{64}$/;
const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const COOLING_OFF_MS = 3 * DAY_MS; // renovate.json's minimumReleaseAge, which rule C10 holds at "3 days"
const MAX_GAP_MS = 26 * HOUR_MS; // the bot runs every six hours; a day of silence is not a slipped cron
const RUNS_KEPT = 60; // two weeks of six-hourly runs, so the weekly report always sees its whole week
const TIMEOUT_MS = 20_000;
const INDEX_ACCEPT = [
  'application/vnd.oci.image.index.v1+json',
  'application/vnd.docker.distribution.manifest.list.v2+json',
  // A single-platform tag has no index: the digest a pin then holds is the manifest's.
  'application/vnd.oci.image.manifest.v1+json',
  'application/vnd.docker.distribution.manifest.v2+json',
].join(', ');

// ── The record model (pure) ──────────────────────────────────────────────────────────────────────

const isoSeconds = (date) => `${date.toISOString().slice(0, 19)}Z`;
const stampOf = (iso) => iso.slice(0, 19).replace(/\D/g, '');
const isoOf = (stamp) => stamp.replace(/^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)$/, '$1-$2-$3T$4:$5:$6Z');

/** This tag's record after one observation. The input record is not mutated. */
export async function updateRecord(previous, { image, pins, current, isServed, now }) {
  const history = [...(previous?.history ?? [])];
  const append = (digest, at, source) => {
    if (history.some((e) => e.digest === digest)) return;
    history.push({ version: stampOf(at), digest, releaseTimestamp: at, firstSeenAt: isoSeconds(now), source });
  };
  // The pin first, under the stamp its file carries: another version for the same digest would make Renovate propose a
  // change of stamp alone.
  for (const pin of pins) if (pin.stamp) append(pin.digest, isoOf(pin.stamp), 'pin');
  if (current.pushedAt) {
    const pushed = new Date(current.pushedAt);
    if (Number.isNaN(pushed.getTime())) throw new Error(`unreadable push time ${JSON.stringify(current.pushedAt)}`);
    append(current.digest, isoSeconds(pushed), 'registry');
  } else append(current.digest, isoSeconds(now), 'first-seen');

  // Newer than the pinned DIGEST's own time, not than the stamp in the file: a tag bump leaves the old tag's stamp behind.
  const pinned = new Set(pins.map((p) => p.digest));
  const pinnedAt = history.filter((e) => pinned.has(e.digest)).map((e) => e.version).sort()[0] ?? '';
  const releases = [];
  for (const e of history) if (pinned.has(e.digest) || (e.version > pinnedAt && await isServed(e.digest))) releases.push(e);
  return { image, history, releases };
}

const isDate = (v) => typeof v === 'string' && /^\d{4}-\d\d-\d\dT/.test(v) && !Number.isNaN(Date.parse(v));
const ENTRY_RULES = {
  version: (v) => typeof v === 'string' && /^\d{14}$/.test(v),
  digest: (v) => typeof v === 'string' && DIGEST.test(v),
  releaseTimestamp: isDate,
  firstSeenAt: isDate,
  source: (v) => ['registry', 'first-seen', 'pin'].includes(v),
};

/** Problems with a record file against contracts/digest-record.md; empty means valid. */
export function validateRecord(rec) {
  if (!rec || typeof rec !== 'object' || Array.isArray(rec)) return ['not an object'];
  const problems = Object.keys(rec).filter((k) => !['image', 'history', 'releases'].includes(k)).map((k) => `unexpected ${k}`);
  if (typeof rec.image !== 'string' || !/^[^\s@]+:[^\s@]+$/.test(rec.image)) problems.push('image is not name:tag');
  for (const list of ['history', 'releases']) {
    if (!Array.isArray(rec[list])) { problems.push(`${list} is not a list`); continue; }
    rec[list].forEach((e, i) => {
      for (const [key, ok] of Object.entries(ENTRY_RULES)) if (!ok(e?.[key])) problems.push(`${list}[${i}].${key} is invalid`);
      if (isDate(e?.releaseTimestamp) && stampOf(new Date(e.releaseTimestamp).toISOString()) !== e.version) problems.push(`${list}[${i}]: version and releaseTimestamp disagree`);
    });
    if (new Set(rec[list].map((e) => e?.digest)).size !== rec[list].length) problems.push(`${list} repeats a digest`);
  }
  if (!problems.length) {
    const known = new Set(rec.history.map((e) => JSON.stringify(e)));
    if (rec.releases.some((e) => !known.has(JSON.stringify(e)))) problems.push('releases holds an entry that is not in history');
  }
  return problems;
}

// ── What the weekly report reads (scenario 6) ────────────────────────────────────────────────────

/** Whole days since each: the pinned digest, the newest recorded one, and the newest past the cooling-off (null: none). */
export function maturity(rec, pin, now) {
  const releases = rec?.releases ?? [];
  const days = (e) => (e ? Math.floor((now - Date.parse(e.releaseTimestamp)) / DAY_MS) : null);
  const newest = (list) => [...list].sort((a, b) => (a.version < b.version ? 1 : -1))[0];
  return {
    image: pin.image,
    pinned: days(releases.find((e) => e.digest === pin.digest)),
    newest: days(newest(releases)),
    matured: days(newest(releases.filter((e) => e.digest !== pin.digest && now - Date.parse(e.releaseTimestamp) >= COOLING_OFF_MS))),
  };
}

/** The last seven days' recorder problems, one line each; empty when every run worked and none is missing. */
export function judgeRuns(runs, now) {
  if (!runs?.length) return ['no run recorded'];
  const out = [];
  const weekAgo = now - 7 * DAY_MS;
  const failed = runs.filter((r) => Date.parse(r.at) >= weekAgo && r.errors.length);
  if (failed.length) out.push(`${failed.length} run(s) this week could not record an image; latest: ${failed[0].errors.map((e) => `${e.image}: ${e.message}`).join('; ')}`);
  const times = [now.getTime(), ...runs.map((r) => Date.parse(r.at))];
  let gap = 0;
  for (let i = 1; i < times.length; i++) if (times[i - 1] >= weekAgo) gap = Math.max(gap, times[i - 1] - times[i]);
  if (gap > MAX_GAP_MS) out.push(`no run for ${Math.floor(gap / HOUR_MS)}h this week (the bot runs every 6h)`);
  return out;
}

// ── The registries ───────────────────────────────────────────────────────────────────────────────

/** Anonymous reads of any v2 registry, plus Docker Hub's tag API, the only source of a push time. */
export function registryClient({ fetchImpl = fetch } = {}) {
  const tokens = new Map();
  const get = (url, init = {}) => fetchImpl(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });

  async function anonymousToken(challenge, what) {
    const field = (name) => new RegExp(`${name}="([^"]+)"`).exec(challenge ?? '')?.[1];
    if (!field('realm')) throw new Error(`${what} → 401 with no bearer challenge`);
    const url = new URL(field('realm'));
    for (const name of ['service', 'scope']) if (field(name)) url.searchParams.set(name, field(name));
    const res = await get(url.href);
    if (!res.ok) throw new Error(`${url.host} token → ${res.status}`);
    const body = await res.json();
    return body.token ?? body.access_token;
  }

  // HEAD, not GET: it carries the digest header, and Docker Hub does not count it as a pull.
  async function headManifest({ registry, repository }, reference) {
    const host = registry === 'docker.io' ? 'registry-1.docker.io' : registry;
    const what = `${host} manifests/${reference.slice(0, 19)}`;
    const key = `${host}/${repository}`;
    const ask = () => get(`https://${host}/v2/${repository}/manifests/${reference}`,
      { method: 'HEAD', headers: { Accept: INDEX_ACCEPT, ...(tokens.has(key) ? { Authorization: `Bearer ${tokens.get(key)}` } : {}) } });
    let res = await ask();
    if (res.status === 401) {
      tokens.set(key, await anonymousToken(res.headers.get('www-authenticate'), what));
      res = await ask();
    }
    return { res, what };
  }

  return {
    /** The tag's current index digest, and when it was pushed if the registry says. */
    async resolveTag(pin) {
      const at = normaliseImage(pin.name);
      let digest;
      let pushedAt = null;
      if (at.registry === 'docker.io') {
        const [namespace, ...repo] = at.repository.split('/');
        const res = await get(`https://hub.docker.com/v2/namespaces/${namespace}/repositories/${repo.join('/')}/tags/${pin.tag}`);
        if (!res.ok) throw new Error(`hub.docker.com tags/${pin.tag} → ${res.status}`);
        ({ digest, tag_last_pushed: pushedAt = null } = await res.json());
      } else {
        const { res, what } = await headManifest(at, pin.tag);
        if (!res.ok) throw new Error(`${what} → ${res.status}`);
        digest = res.headers.get('docker-content-digest');
      }
      if (!DIGEST.test(digest ?? '')) throw new Error(`the registry returned no index digest (${JSON.stringify(digest ?? null)})`);
      return { digest, pushedAt };
    },
    /** Does the registry still serve this digest? Only a 404 says no; any other failure is an error. */
    async isServed(pin, digest) {
      const { res, what } = await headManifest(normaliseImage(pin.name), digest);
      if (res.status === 404) return false;
      if (!res.ok) throw new Error(`${what} → ${res.status}`);
      return true;
    },
  };
}

// ── The data branch ──────────────────────────────────────────────────────────────────────────────

const SEED_README = `# Digest record (generated)

Written only by the dependency bot (\`scripts/digest-recorder.mjs\` on \`main\`, feature 026).
One file per pinned image tag: \`history\` is append-only, \`releases\` is what Renovate reads.
Do not edit or merge this branch. How it works: \`docs/runbooks/renovate.md\` on \`main\`.
`;

/** The data branch through the forge API. The token travels in a header or the environment, never in argv or a message. */
export function forgeClient({ server, repository, token, bot, fetchImpl = fetch, remote, onGit = () => {} }) {
  const root = server.replace(/\/+$/, '');
  const call = async (method, path, payload) => {
    const res = await fetchImpl(`${root}/api/v1${path}`, {
      method,
      headers: { Authorization: `token ${token}`, 'Content-Type': 'application/json' },
      body: payload ? JSON.stringify(payload) : undefined,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (method === 'GET' && res.status === 404) return null;
    if (!res.ok) throw new Error(`forge ${method} ${path.replace(/\?.*/, '')} → ${res.status}`);
    return res.json();
  };
  const repo = `/repos/${repository}`;
  return {
    /** The branch's head sha, or null when the branch does not exist yet. */
    head: async () => (await call('GET', `${repo}/branches/${RECORD_BRANCH}`))?.commit?.id ?? null,
    /** Author logins of the newest commits; null for an author the forge knows no account for. */
    recentAuthors: async (head) =>
      ((await call('GET', `${repo}/commits?sha=${head}&limit=50&stat=false&files=false&verification=false`)) ?? []).map((c) => c?.author?.login ?? null),
    async readFile(path, head) {
      const file = await call('GET', `${repo}/contents/${path}?ref=${head}`);
      return file && { text: Buffer.from(file.content, 'base64').toString('utf8'), sha: file.sha };
    },
    /**
     * All files in one commit; resolves to its sha. The endpoint takes no expected branch head, so the base is pinned per
     * file: an update names the blob it was computed from, and a create fails if the path now exists (409/422).
     */
    commit: async ({ message, files }) => (await call('POST', `${repo}/contents`, {
      branch: RECORD_BRANCH,
      message,
      files: files.map(({ path, text, sha }) => ({
        operation: sha ? 'update' : 'create', path, content: Buffer.from(text).toString('base64'), ...(sha ? { sha } : {}),
      })),
    }))?.commit?.sha ?? null,
    /**
     * Create the branch with a history of its own. The API can only branch FROM a branch, which would give the record all
     * of main's files and commits, so the root commit is pushed with git. Never forced.
     */
    async seed() {
      const user = await call('GET', '/user');
      if (user?.login !== bot || !user.email) throw new Error(`the token is not ${bot}'s, or the account has no email`);
      const cwd = mkdtempSync(join(tmpdir(), 'digest-record-'));
      const basic = Buffer.from(`${bot}:${token}`).toString('base64');
      const env = { ...process.env, GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'http.extraHeader', GIT_CONFIG_VALUE_0: `Authorization: Basic ${basic}`, GIT_TERMINAL_PROMPT: '0' };
      const git = (...args) => {
        onGit(args);
        const r = spawnSync('git', args, { cwd, env, encoding: 'utf8' });
        if (r.status !== 0) throw new Error(`git ${args[0] === '-c' ? 'commit' : args[0]} failed (exit ${r.status}) while creating ${RECORD_BRANCH}`);
      };
      try {
        git('init', '--quiet', `--initial-branch=${RECORD_BRANCH}`);
        writeFileSync(join(cwd, 'README.md'), SEED_README);
        git('add', 'README.md');
        git('-c', `user.name=${bot}`, '-c', `user.email=${user.email}`, '-c', 'commit.gpgsign=false', 'commit', '--quiet', '-m', 'chore(deps): start the base-image digest record');
        git('push', '--quiet', remote ?? `${root}/${repository}.git`, `HEAD:refs/heads/${RECORD_BRANCH}`);
      } finally {
        rmSync(cwd, { recursive: true, force: true });
      }
    },
  };
}

// ── One run ──────────────────────────────────────────────────────────────────────────────────────

/** The branch's head once every recent commit is known to be the bot's, creating the branch when it is missing. */
async function verifiedHead(forge, { bot, dryRun, log }) {
  let head = await forge.head();
  if (head === null) {
    if (dryRun) return null;
    await forge.seed();
    log(`digest-recorder: created ${RECORD_BRANCH}`);
    head = await forge.head();
    if (head === null) throw new Error('the branch is missing after it was created');
  }
  const authors = await forge.recentAuthors(head);
  const foreign = [...new Set(authors.filter((a) => a !== bot))];
  if (!authors.length || foreign.length) {
    throw new Error(`recent commits are not all ${bot}'s (${foreign.join(', ') || 'none listed'}); nothing is recorded or served until a person has checked the branch`);
  }
  return head;
}

/** Record every pinned tag. Resolves to the exit code; `setRef` receives the commit Renovate may read. */
export async function record({ pins, forge, registry, bot, now = new Date(), dryRun = false, log = console.log, setRef = () => {} }) {
  const warn = (what, err) => log(`::warning::digest-recorder: ${what}: ${err.message}`);
  let head = null;
  try {
    if (forge) head = await verifiedHead(forge, { bot, dryRun, log });
  } catch (err) {
    warn(RECORD_BRANCH, err);
    return 1;
  }
  if (head) setRef(head);

  const stored = async (path) => (head === null ? null : forge.readFile(path, head));
  const files = [];
  const errors = [];
  const byImage = Map.groupBy(pins, (p) => p.image);
  for (const image of [...byImage.keys()].sort()) {
    const group = byImage.get(image);
    const path = recordPath(image);
    try {
      const file = await stored(path);
      const previous = file && JSON.parse(file.text);
      const broken = file ? validateRecord(previous) : [];
      if (broken.length) throw new Error(`${path} breaks the record contract: ${broken[0]}`);
      const current = await registry.resolveTag(group[0]);
      const next = await updateRecord(previous, { image, pins: group, current, isServed: (digest) => registry.isServed(group[0], digest), now });
      const invalid = validateRecord(next);
      if (invalid.length) throw new Error(`refusing to write an invalid record: ${invalid[0]}`);
      const changed = JSON.stringify(next) !== JSON.stringify(previous);
      if (changed) files.push({ path, text: `${JSON.stringify(next, null, 2)}\n`, sha: file?.sha ?? null });
      log(`${changed ? 'recorded' : 'unchanged'} ${image} ${current.digest.slice(0, 19)} ${next.history.find((e) => e.digest === current.digest).version}`);
    } catch (err) {
      errors.push({ image, message: err.message });
      warn(image, err);
    }
  }

  const summary = `${byImage.size} image(s), ${files.length} changed, ${errors.length} failed`;
  if (dryRun) {
    log(`digest-recorder: ${summary} (dry run: nothing written)`);
    return errors.length ? 1 : 0;
  }
  try {
    const runs = await stored(RUNS_PATH);
    const kept = (runs ? JSON.parse(runs.text).runs : []).slice(0, RUNS_KEPT - 1);
    files.unshift({ path: RUNS_PATH, text: `${JSON.stringify({ runs: [{ at: isoSeconds(now), errors }, ...kept] }, null, 2)}\n`, sha: runs?.sha ?? null });
    const written = await forge.commit({ message: `chore(deps): base-image digest record: ${summary}`, files });
    if (written) setRef(written);
  } catch (err) {
    warn(`writing to ${RECORD_BRANCH}`, err);
    return 1;
  }
  log(`digest-recorder: ${summary}`);
  return errors.length ? 1 : 0;
}

// ── The command line ─────────────────────────────────────────────────────────────────────────────

/** Rejects anything it does not know, a bare invocation included: this script writes to the forge. */
export function resolveCommand(argv) {
  if (wantsHelp(argv)) return { command: 'help' };
  const { flags, positionals } = partitionArgs(argv, { accepted: ACCEPTED_FLAGS, maxPositionals: 1, usage: USAGE });
  if (positionals[0] !== 'record') throw new ArgvError(`${positionals[0] ?? 'no command'}: expected \`record\`\n\n${USAGE}`);
  return { command: 'record', dryRun: flags.has('--dry-run') };
}

export async function main(argv = process.argv.slice(2), { env = process.env, log = console.log, error = console.error, pins, registry, forge, bot } = {}) {
  let cmd;
  try { cmd = resolveCommand(argv); } catch (err) { error(err.message); return 2; }
  if (cmd.command === 'help') { log(USAGE); return 0; }
  const { RENOVATE_TOKEN: token, GITHUB_SERVER_URL: server, GITHUB_REPOSITORY: repository } = env;
  const ready = Boolean(token && server && repository);
  if (!cmd.dryRun && !ready) {
    error('::warning::digest-recorder: RENOVATE_TOKEN, GITHUB_SERVER_URL and GITHUB_REPOSITORY must all be set');
    return 1;
  }
  const account = bot ?? loadPolicy().accounts.dependencyBot;
  let ref = null;
  const code = await record({
    pins: pins ?? readPins(REPO_ROOT),
    forge: forge ?? (ready ? forgeClient({ server, repository, token, bot: account }) : null),
    registry: registry ?? registryClient(),
    bot: account, dryRun: cmd.dryRun, log, setRef: (r) => { ref = r; },
  });
  if (ref && env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, `ref=${ref}\n`);
  return code;
}

if (isMain(import.meta.url)) main().then((code) => { process.exitCode = code; });
