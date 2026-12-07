// The server's own copy of its four settings, so a newer .mcpb installed over an older one starts
// with nothing to type (feature 024; data-model.md "Setting" and "Saved settings"; contracts C2–C6;
// constitution 1.2.0 "Saved settings across an upgrade"; ADR-0008).
//
// One file, <LOCALAPPDATA>/pdlc/settings.json, replaced whole. The three plain values are stored as
// validated; the token only as a DPAPI blob made by the protector (dpapi.mjs). File I/O
// (readSavedRecord, writeSaved) never touches the protector; readSaved, buildRecord and saveIfChanged
// add it. A value the host gives always wins (resolveSettings).
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import * as nodeFs from 'node:fs';
import { isEmptyHostValue } from './config.mjs';

/** Manifest key → PDLC_* variable: an external contract shared with manifest.json. */
export const SETTING_NAMES = Object.freeze({
  forge_url: 'PDLC_FORGE_URL',
  forge_owner: 'PDLC_FORGE_OWNER',
  forge_token: 'PDLC_FORGE_TOKEN',
  clone_root: 'PDLC_CLONE_ROOT',
});
const PLAIN_KEYS = ['forge_url', 'forge_owner', 'clone_root'];
export const FORMAT = 1;

/** @param {Record<string, string|undefined>} env @returns {string|null} null: saved settings are off */
export function settingsPath(env) {
  const local = typeof env.LOCALAPPDATA === 'string' ? env.LOCALAPPDATA.trim() : '';
  if (local === '' || !isAbsolute(local)) return null;
  return join(local, 'pdlc', 'settings.json');
}

/**
 * File only. Anything unreadable, non-JSON, not an object or not format 1 is no record at all.
 * @returns {object|null}
 */
export function readSavedRecord(path, { fs = nodeFs } = {}) {
  if (!path) return null;
  let parsed;
  try { parsed = JSON.parse(fs.readFileSync(path, 'utf8')); } catch { return null; }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed) || parsed.format !== FORMAT) return null;
  return parsed;
}

/**
 * The saved values, keyed by PDLC_* name; the token decrypted. A non-string field leaves that value
 * missing; a blob that does not decrypt leaves the token missing and sets tokenUnreadable.
 * @returns {Promise<{values: Record<string,string>, blob: string|null, tokenUnreadable: boolean, record: object|null}>}
 */
export async function readSaved(path, protector, { fs = nodeFs } = {}) {
  const empty = { values: {}, blob: null, tokenUnreadable: false, record: null };
  if (!path || !protector) return empty;
  const record = readSavedRecord(path, { fs });
  if (!record) return empty;
  const values = {};
  for (const key of PLAIN_KEYS) {
    if (typeof record[key] === 'string' && record[key] !== '') values[SETTING_NAMES[key]] = record[key];
  }
  const blob = typeof record.forge_token?.dpapi === 'string' && record.forge_token.dpapi !== '' ? record.forge_token.dpapi : null;
  let tokenUnreadable = false;
  if (blob) {
    try { values.PDLC_FORGE_TOKEN = await protector.unprotect(blob); } catch { tokenUnreadable = true; }
  }
  return { values, blob, tokenUnreadable, record };
}

/**
 * Per setting: the host's value when non-empty (contracts C2), otherwise the saved one, otherwise
 * none (the variable is removed, so loadConfig names it). Never mutates hostEnv.
 * @returns {{env: Record<string,string|undefined>, sources: Record<string, 'host'|'saved'|null>}}
 */
export function resolveSettings(hostEnv, saved) {
  const env = { ...hostEnv };
  const sources = {};
  for (const [key, name] of Object.entries(SETTING_NAMES)) {
    if (!isEmptyHostValue(hostEnv[name])) { sources[key] = 'host'; continue; }
    const value = saved?.values?.[name];
    if (typeof value === 'string' && value !== '') { env[name] = value; sources[key] = 'saved'; continue; }
    delete env[name];
    sources[key] = null;
  }
  return { env, sources };
}

/** A write the allowlist refuses (FR-008): nothing was written. */
export class WriteRefused extends Error {
  constructor(message) {
    super(message);
    this.name = 'WriteRefused';
  }
}

const RETRY_CODES = new Set(['EPERM', 'EBUSY']);
const RENAME_ATTEMPTS = 5;
const STALE_TMP_MS = 3600_000;
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });
const escapeForRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * File only, and the server's ONLY saved-settings write (constitution: write allowlist). It refuses
 * any target but `allowed` (settingsPath(env)) before any file-system call. It writes a
 * `<allowed>.<pid>-<random>.tmp` sibling, renames it into place (retrying EPERM/EBUSY, which Windows
 * gives while another process has the file open), then removes that file's stale tmp siblings.
 */
export async function writeSaved(target, record, {
  allowed, fs = nodeFs, pid = process.pid, random = () => randomBytes(6).toString('hex'), delayMs = 50, now = () => Date.now(),
} = {}) {
  if (typeof allowed !== 'string' || allowed === '' || !isAbsolute(allowed)) throw new WriteRefused('saved settings have no allowed path');
  if (typeof target !== 'string' || target === '' || resolve(target) !== resolve(allowed)) {
    throw new WriteRefused('only the saved-settings file may be written');
  }
  const dir = dirname(allowed);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmp = `${allowed}.${pid}-${random()}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(record, null, 2)}\n`, { mode: 0o600 });
  for (let attempt = 1; ; attempt += 1) {
    try {
      fs.renameSync(tmp, allowed);
      break;
    } catch (e) {
      if (!RETRY_CODES.has(e?.code) || attempt >= RENAME_ATTEMPTS) {
        try { fs.rmSync(tmp, { force: true }); } catch { /* left for the next save's sweep */ }
        throw e;
      }
      await sleep(delayMs);
    }
  }
  const sibling = new RegExp(`^${escapeForRegExp(basename(allowed))}\\.[^\\\\/]+\\.tmp$`);
  for (const name of fs.readdirSync(dir)) {
    if (!sibling.test(name)) continue;
    const f = join(dir, name);
    try { if (now() - fs.statSync(f).mtimeMs > STALE_TMP_MS) fs.rmSync(f, { force: true }); } catch { /* another process removed it */ }
  }
}

/**
 * The record to save (data-model.md "Saved settings"): the token only as a DPAPI blob. An unchanged
 * token reuses the previous blob, so no second protect runs.
 * @param {Record<string,string>} values keyed by PDLC_* name, all four validated
 */
export async function buildRecord(values, protector, { version, previous } = {}) {
  const token = values.PDLC_FORGE_TOKEN;
  const blob = previous?.blob && previous.values?.PDLC_FORGE_TOKEN === token ? previous.blob : await protector.protect(token);
  return {
    format: FORMAT,
    forge_url: values.PDLC_FORGE_URL,
    forge_owner: values.PDLC_FORGE_OWNER,
    clone_root: values.PDLC_CLONE_ROOT,
    forge_token: { dpapi: blob },
    saved_by: version,
  };
}

/**
 * Save the four validated values only when one differs from what was read (FR-004); the token is
 * compared decrypted. Returns the manifest keys that changed, or [] (also when saved settings are off).
 */
export async function saveIfChanged({ path, values, previous, protector, writeSaved: write = writeSaved, version }) {
  if (!path || !protector) return [];
  const changed = Object.entries(SETTING_NAMES)
    .filter(([, name]) => previous?.values?.[name] !== values[name])
    .map(([key]) => key);
  if (changed.length === 0) return [];
  const record = await buildRecord(values, protector, { version, previous });
  await write(path, record, { allowed: path });
  return changed;
}
