// Feature 026 (T053): the one-character Dependency Dashboard checkbox edit (research R12; a port of MCM's
// scripts/lib/renovate-dashboard.mjs). Read the live body immediately before writing; take the checkbox key FROM THE
// BODY (keys drift between Renovate runs); refuse a box that is absent, appears twice or is already ticked; write a
// body of the same length that differs by exactly one character. Node built-ins only.

/** The dashboard sections whose checkboxes ask Renovate to act on a branch. */
export const SECTIONS = Object.freeze(['Rate-Limited', 'Awaiting Schedule', 'Pending Approval', 'Pending Status Checks', 'Open']);

// ` - [ ] <!-- <key>-branch=<branch> -->`: the key is whatever Renovate wrote; only the `-branch=` shape is assumed.
const BOX = /^(\s*-\s\[)([ xX])(\]\s*<!--\s*)([A-Za-z]+-branch)=(\S+?)(\s*-->)/;

export class DashboardError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'DashboardError';
    this.code = code;
  }
}

/** Every branch checkbox in the body: `{section, key, branch, marker, checked, stateIndex}`. */
export function findBoxes(body) {
  const out = [];
  let section = null;
  let offset = 0;
  for (const line of String(body ?? '').split('\n')) {
    const heading = /^#{1,6}\s+(.+?)\s*$/.exec(line);
    if (heading) section = heading[1];
    const m = BOX.exec(line);
    if (m) out.push({ section, key: m[4], branch: m[5], marker: `${m[4]}=${m[5]}`, checked: m[2] !== ' ', stateIndex: offset + m[1].length });
    offset += line.length + 1;
  }
  return out;
}

/** Tick the box carrying `marker`; throws a DashboardError (absent | ambiguous | already-ticked | unsafe-edit). */
export function tickBody(body, marker) {
  const hits = findBoxes(body).filter((b) => b.marker === marker);
  if (hits.length === 0) throw new DashboardError('absent', `no checkbox ${marker} in the dashboard`);
  if (hits.length > 1) throw new DashboardError('ambiguous', `checkbox ${marker} appears ${hits.length} times`);
  if (hits[0].checked) throw new DashboardError('already-ticked', `checkbox ${marker} is already ticked`);
  const i = hits[0].stateIndex;
  const out = `${body.slice(0, i)}x${body.slice(i + 1)}`;
  let diff = 0;
  for (let k = 0; k < body.length; k += 1) if (body[k] !== out[k]) diff += 1;
  if (out.length !== body.length || diff !== 1) throw new DashboardError('unsafe-edit', `the edit for ${marker} would change ${diff} characters`);
  return out;
}

/**
 * Re-read the live body, then tick `branch`'s box (only its `key` box, when a key is given).
 * `io` is `{readBody(): Promise<string>, writeBody(body)}`.
 * Returns `{status: 'ticked' | 'already-ticked' | 'absent' | 'ambiguous', marker}`; only `ticked` wrote.
 */
export async function tickCheckbox(io, branch, { key = null } = {}) {
  const body = await io.readBody();
  const boxes = findBoxes(body).filter((b) => b.branch === branch && (!key || b.key === key));
  if (boxes.length === 0) return { status: 'absent', marker: null };
  const open = boxes.filter((b) => !b.checked);
  if (open.length === 0) return { status: 'already-ticked', marker: null };
  if (boxes.length > 1) return { status: 'ambiguous', marker: null };
  await io.writeBody(tickBody(body, open[0].marker));
  return { status: 'ticked', marker: open[0].marker };
}
