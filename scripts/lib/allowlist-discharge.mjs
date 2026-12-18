// Delete the image-allowlist entries keyed to a pin that is no longer in the tree (feature 026 amendment, 2026-12-18).
//
// WHY. check-allowlist-pins.mjs (FR-046, run by scripts:lint) fails a PR while an entry in security/images/allowlist.yaml
// matches no pinned image. So a base-image re-pin from the dependency bot could never merge without a person deleting
// the entry by hand. The bot now runs scripts/discharge-allowlist.mjs as a post-upgrade task, which deletes exactly those
// entries, and the auto-merge controller merges such a PR only when `image-scan / sweep` passed on its head
// (`extraRequiredContexts` in the policy): the new image really is clean, so the judgement no longer needs a person.
//
// CONSERVATIVE BY CONSTRUCTION. An entry is deleted only when its image regex matches NO TEXT AT ALL in the files
// image-scan inventories (not just their parsed references). So this deletes a subset of what check-allowlist-pins
// calls stale; whatever it keeps that the gate still refuses stays visible as a red lint, never a silent merge.
//
// Node built-ins only: Renovate runs post-upgrade tasks in its own clone, where there is no node_modules. The list is
// read line by line in the house shape (`- image: '…'` first in each item); anything else is refused, never half-edited.

/** The files image-scan.mjs inventories (its DOCKERFILE, COMPOSE and WORKFLOW; a test keeps them equal). */
export const TREE_PATTERNS = Object.freeze([
  /(?:^|\/)[^/]*Dockerfile[^/]*$/,
  /^infrastructure-as-code\/.+\.ya?ml$/,
  /^\.forgejo\/workflows\/[^/]+\.ya?ml$/,
]);

export const ALLOWLIST_PATH = 'security/images/allowlist.yaml';

const ITEM = /^- /;
const IMAGE_LINE = /^- image:\s*(?:'((?:[^']|'')*)'|"([^"\\]*)"|([^'"\s#][^#]*?))\s*$/;
const ID_LINE = /^ {2}id:\s*(?:'((?:[^']|'')*)'|"([^"\\]*)"|([^'"\s#][^#]*?))\s*$/;

const unquote = (m) => (m[1] !== undefined ? m[1].replace(/''/g, "'") : m[2] ?? m[3]);

/**
 * The list's items, read line by line: `{image, id, start, end}` with `start`..`end` the item's lines (inclusive).
 * An item runs from its `- ` line through its last indented line; a column-0 comment or blank after it belongs to
 * whatever follows. Throws ("cannot read") on any item not in the house shape.
 */
export function readEntries(text) {
  const lines = String(text).split('\n');
  const entries = [];
  for (let i = 0; i < lines.length; i += 1) {
    if (!ITEM.test(lines[i])) continue;
    const im = lines[i].match(IMAGE_LINE);
    if (!im) throw new Error(`cannot read allowlist item at line ${i + 1}: each item must start "- image: '…'"`);
    let end = i;
    let id;
    for (let j = i + 1; j < lines.length && !/^\S/.test(lines[j]); j += 1) {
      if (lines[j].trim() === '') continue;
      end = j;
      const idm = lines[j].match(ID_LINE);
      if (idm) id = unquote(idm);
    }
    if (id === undefined) throw new Error(`cannot read allowlist item at line ${i + 1}: no "  id: '…'" line`);
    entries.push({ image: unquote(im), id, start: i, end });
  }
  return entries;
}

/**
 * The allowlist with every entry whose image regex matches no text in `files` deleted.
 * @param {{allowlistText: string, files: {path: string, content: string}[]}} input
 * @returns {{text: string, removed: {image: string, id: string}[]}}
 */
export function dischargeAllowlist({ allowlistText, files }) {
  const text = String(allowlistText);
  const entries = readEntries(text);
  const scanned = files.filter((f) => TREE_PATTERNS.some((re) => re.test(f.path)));
  const stale = entries.filter((e) => {
    let re;
    try { re = new RegExp(e.image); } catch { throw new Error(`cannot read allowlist item "${e.image}": not a valid regex`); }
    return !scanned.some((f) => re.test(f.content));
  });
  if (!stale.length) return { text, removed: [] };
  const drop = new Set(stale.flatMap((e) => Array.from({ length: e.end - e.start + 1 }, (_, k) => e.start + k)));
  const out = text.split('\n').filter((_, i) => !drop.has(i)).join('\n');
  const kept = readEntries(out).map((e) => `${e.image}\0${e.id}`);
  const want = entries.filter((e) => !stale.includes(e)).map((e) => `${e.image}\0${e.id}`);
  if (JSON.stringify(kept) !== JSON.stringify(want)) throw new Error('cannot read the allowlist safely: the edit would change more than the stale entries');
  return { text: out, removed: stale.map(({ image, id }) => ({ image, id })) };
}
