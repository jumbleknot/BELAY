// The contract files an adopting repository copies from BELAY (feature 022): the list check_setup compares a target's
// copies with, and the fingerprint both sides use. The list is generated from BELAY's own copies by
// scripts/contract-manifest.mjs and shipped in ../contract/, like the master form.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

/** sha256 of the text with CRLF normalised to LF, so a Windows checkout of a copy is in step. */
export const fingerprint = (text) => createHash('sha256').update(String(text).replace(/\r\n/g, '\n'), 'utf8').digest('hex');

/** { files: [{ path, sha256 }] } as shipped. */
export const loadContractFiles = () => JSON.parse(readFileSync(new URL('../contract/library-files.json', import.meta.url), 'utf8'));
