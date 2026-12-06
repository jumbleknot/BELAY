// Windows DPAPI for the saved token (feature 024: FR-006, FR-007, contracts C4/C5, research R3;
// constitution 1.2.0 "Saved settings across an upgrade", ADR-0008).
//
// The built-in Windows PowerShell 5.1 runs a constant script, by its absolute path so that a planted
// powershell.exe earlier on PATH is never run. The operation and its data go in on stdin and the
// result comes back on stdout, so neither the token nor its blob is ever in the child's argv or
// environment. The blob decrypts only for the same Windows user on the same machine.
import { execFile as nodeExecFile } from 'node:child_process';
import { win32 } from 'node:path';

export class DpapiError extends Error {
  /** @param {string} message never the token or the blob */
  constructor(message) {
    super(message);
    this.name = 'DpapiError';
  }
}

export const ENTROPY = 'pdlc-saved-settings-v1';

const SCRIPT = [
  "$ErrorActionPreference = 'Stop'",
  'Add-Type -AssemblyName System.Security',
  '$mode = [Console]::In.ReadLine()',
  '$data = [Console]::In.ReadToEnd()',
  `$entropy = [Text.Encoding]::UTF8.GetBytes('${ENTROPY}')`,
  '$scope = [Security.Cryptography.DataProtectionScope]::CurrentUser',
  "if ($mode -eq 'protect') {",
  '  $out = [Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Protect([Text.Encoding]::UTF8.GetBytes($data), $entropy, $scope))',
  "} elseif ($mode -eq 'unprotect') {",
  '  $out = [Text.Encoding]::UTF8.GetString([Security.Cryptography.ProtectedData]::Unprotect([Convert]::FromBase64String($data.Trim()), $entropy, $scope))',
  '} else { exit 2 }',
  '[Console]::Out.Write($out)',
].join('\n');

/** -EncodedCommand takes base64 of the UTF-16LE script: a constant, carrying no data. */
const ENCODED = Buffer.from(SCRIPT, 'utf16le').toString('base64');

// The pipe uses the console code page, not UTF-8; forge tokens and base64 are printable ASCII.
const PRINTABLE_ASCII = /^[\x21-\x7e]+$/;
const CHILD_ENV = ['SystemRoot', 'USERPROFILE', 'LOCALAPPDATA', 'TEMP'];

/**
 * @param {{env: Record<string, string|undefined>, platform?: string, execFile?: Function}} opts
 * @returns {{protect(token: string): Promise<string>, unprotect(blob: string): Promise<string>} | null}
 *   null off Windows: there is no DPAPI, and saved settings are then off
 */
export function createDpapi({ env, platform = process.platform, execFile = nodeExecFile }) {
  if (platform !== 'win32') return null;
  const systemRoot = env.SystemRoot || env.SYSTEMROOT || 'C:\\Windows';
  const file = win32.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const childEnv = {};
  for (const k of CHILD_ENV) {
    const v = k === 'SystemRoot' ? systemRoot : env[k];
    if (typeof v === 'string' && v !== '') childEnv[k] = v;
  }

  const run = (mode, input) => new Promise((resolve, reject) => {
    const child = execFile(file, ['-NoProfile', '-NonInteractive', '-EncodedCommand', ENCODED],
      { env: childEnv, timeout: 30_000, windowsHide: true, maxBuffer: 1024 * 1024 },
      (error, stdout) => {
        // Never the child's stderr or the error's message: either could echo what went in.
        if (error) {
          const why = error.killed || error.signal ? 'timed out' : `exit ${error.code ?? '?'}`;
          reject(new DpapiError(`Windows data protection (${mode}) failed: ${why}`));
          return;
        }
        const out = String(stdout ?? '').trim();
        if (out === '') reject(new DpapiError(`Windows data protection (${mode}) returned nothing`));
        else resolve(out);
      });
    child.stdin.end(`${mode}\n${input}`);
  });

  return {
    async protect(token) {
      if (typeof token !== 'string' || !PRINTABLE_ASCII.test(token)) throw new DpapiError('the token is not printable ASCII, so it is not saved');
      return run('protect', token);
    },
    async unprotect(blob) {
      if (typeof blob !== 'string' || !PRINTABLE_ASCII.test(blob)) throw new DpapiError('the saved token is not base64');
      return run('unprotect', blob);
    },
  };
}
