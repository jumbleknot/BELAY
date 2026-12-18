// Guards scripts/check-override-consistency.mjs.
//
// Every entry in pnpm-workspace.yaml's `overrides:` map is a security control stored as a RANGE
// KEYED ON A RANGE: the key names the vulnerable span being excluded, the value names the patched
// floor being forced. Move one half without the other and the result still LOOKS remediated — the
// override no longer excludes the version its own key names.
//
// Ported from MovieCollectionManager (MCM), where it is not hypothetical: a half-bumped nx pair
// (package.json raised, nx.json left behind) let the stale half win at runtime, and Renovate's npm
// manager reads `fast-uri@<3.1.4` as an opaque DEPNAME and `>=3.1.4 <4` as the version, so every
// floor raise it proposes rewrites the value and leaves the key stale, by construction (measured in
// MCM: 12 deps extracted from that file, five with pending updates).
//
// BELAY has no override yet, so the live scan examines zero keyed floors — and must SAY so, so a scan
// of nothing is visible rather than a silent pass. The fixtures below carry the detection.
//
// The riskiest way to get this guard wrong is the opposite direction: legitimate PLAIN PINS have no
// key half at all, and flagging them would be a gate that fails on correct input. Case (d) pins that.
//
// Every case runs against a throwaway directory through the `--dir` seam. Nothing here reads or
// writes the real pnpm-workspace.yaml, except the live-tree case, which only reads it.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { parse } from 'yaml';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const GATE = resolve(HERE, '..', 'check-override-consistency.mjs');

const run = (...args) => {
  const res = spawnSync(process.execPath, [GATE, ...args], { encoding: 'utf8' });
  return { status: res.status, out: `${res.stdout}${res.stderr}` };
};

/** Write a throwaway pnpm-workspace.yaml holding `body` verbatim and run the gate against it. */
function runAgainstWorkspace(body) {
  const root = mkdtempSync(join(tmpdir(), 'overrides-'));
  try {
    writeFileSync(join(root, 'pnpm-workspace.yaml'), body);
    return run('--dir', root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

/** A workspace file whose `overrides:` map is `overridesYaml` (indented entries). */
const runAgainst = (overridesYaml) =>
  runAgainstWorkspace(`packages:\n  - 'packages/*'\n\noverrides:\n${overridesYaml}\n`);

test('(a) value raised, vulnerable-range key left stale — the half-bump', () => {
  const { status, out } = runAgainst("  fast-uri@<3.1.4: '>=3.1.5 <4'");
  assert.equal(status, 1, `expected a mismatch to fail the gate\n${out}`);
  assert.match(out, /fast-uri/, 'the failure must name the offending entry');
  assert.match(out, /3\.1\.4/, 'the failure must show the stale key bound');
  assert.match(out, /3\.1\.5/, 'the failure must show the raised value bound');
  assert.match(out, /^pnpm-workspace\.yaml:5: override-floor: /m, 'the finding follows <file>:<line>: <rule>: <message>');
});

test('(b) key raised, patched-floor value left stale — the mismatch is symmetric', () => {
  const { status, out } = runAgainst("  fast-uri@<3.1.5: '>=3.1.4 <4'");
  assert.equal(status, 1, `a mismatch in the other direction must fail too\n${out}`);
  assert.match(out, /fast-uri/);
});

test('(c) both halves agreeing passes', () => {
  const { status, out } = runAgainst("  fast-uri@<3.1.4: '>=3.1.4 <4'");
  assert.equal(status, 0, `an agreeing pair must pass\n${out}`);
  assert.match(out, /examined 1 keyed override/, `the pass line must count what it examined\n${out}`);
});

test('(c2) a compound vulnerable range compares only its exclusive upper bound', () => {
  const { status, out } = runAgainst("  js-yaml@>=3.0.0 <3.15.1: '>=3.15.1 <4'");
  assert.equal(status, 0, `only the '<' bound of a compound key is in scope\n${out}`);
});

test('(d) legitimate plain pins are out of scope, not violations', () => {
  // A guard that fails on correct input is worse than no guard. These have no key half at all. Since
  // feature 026 each still needs an upper bound (FR-025), so postcss carries one.
  const { status, out } = runAgainst(
    ['  react-dom: 19.2.3', "  postcss: '>=8.5.18 <9'", "  '@scope/plain-pin': ^56.0.5"].join('\n'),
  );
  assert.equal(status, 0, `plain pins carry no vulnerable-range key and must pass\n${out}`);
  assert.match(out, /examined 0 keyed override/, `plain pins are not counted as keyed floors\n${out}`);
  assert.match(out, /3 plain pin/, `the plain pins are reported as out of scope\n${out}`);
});

test('(e) a scoped package name is split on the LAST @, not the first', () => {
  const agreeing = runAgainst("  '@scope/name@<1.2.3': '>=1.2.3 <2'");
  assert.equal(agreeing.status, 0, `a scoped keyed floor must parse and agree\n${agreeing.out}`);

  const mismatched = runAgainst("  '@scope/name@<1.2.3': '>=1.2.4 <2'");
  assert.equal(mismatched.status, 1, `a scoped keyed floor must still be checked\n${mismatched.out}`);
  assert.match(mismatched.out, /@scope\/name/, 'the scoped name must survive the split intact');
});

test('(f) a keyed floor whose value has no >= bound exits 2 rather than being silently skipped', () => {
  // Silently skipping the entry it cannot read is exactly how a gate comes to protect nothing.
  const { status, out } = runAgainst("  fast-uri@<3.1.4: '^3.1.4'");
  assert.equal(status, 2, `an unparseable value must be refused out loud\n${out}`);
  assert.match(out, /fast-uri/);
});

test('(f2) an unparseable pnpm-workspace.yaml exits 2', () => {
  const { status, out } = runAgainstWorkspace('overrides:\n  a: [unclosed\n');
  assert.equal(status, 2, `a file the gate cannot parse must be refused out loud\n${out}`);
});

test('(f3) a missing pnpm-workspace.yaml exits 2', () => {
  const root = mkdtempSync(join(tmpdir(), 'overrides-'));
  try {
    const { status, out } = run('--dir', root);
    assert.equal(status, 2, `a file the gate cannot read must be refused out loud\n${out}`);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('(g) --selftest proves detection independently of the real map', () => {
  const { status, out } = run('--selftest');
  assert.equal(status, 0, out);
});

test('(h) an unknown argument is a usage error, not a silent full scan', () => {
  const { status, out } = run('--nope');
  assert.equal(status, 2, out);
});

test('(h2) --help prints usage and exits 0', () => {
  const { status, out } = run('--help');
  assert.equal(status, 0, out);
  assert.match(out, /Usage: check-override-consistency\.mjs/);
});

test('(h3) --dir with no directory is a usage error', () => {
  const { status, out } = run('--dir');
  assert.equal(status, 2, out);
});

test('(i) a workspace with NO overrides map passes and says it examined 0 keyed overrides', () => {
  // BELAY's state today: the `overrides` comment block exists, no entries do. A pass over nothing is
  // correct, but it must be visible as nothing.
  const { status, out } = runAgainstWorkspace("packages:\n  - 'packages/*'\n# overrides: none yet\n");
  assert.equal(status, 0, out);
  assert.match(out, /examined 0 keyed override/, out);
});

test('(j) the REAL override map is consistent today — the guard is green on arrival, and counts', () => {
  const { status, out } = run();
  assert.equal(status, 0, `the live pnpm-workspace.yaml must pass\n${out}`);
  assert.match(out, /examined \d+ keyed override/, `the live scan must print its count\n${out}`);
});

// ── The CAP rule ──────────────────────────────────────────────────────────────────────────────────
//
// The rule above checks the FLOOR half. Renovate attacks the other half: its npm manager reads a keyed
// override's value as a plain version range and "widens" its upper bound to admit the newest major, so
// `undici@<6.27.0: '>=6.27.0 <7'` arrives as `'>=6.27.0 <9'`. The floor is untouched, so the floor rule
// above stays green — and the override now hands any dependent that resolved into the vulnerable span
// a DIFFERENT MAJOR than it declared (measured in MovieCollectionManager: js-yaml 5 arrived this way,
// and six such proposals were pending at once — all six in the table below).
//
// THE RULE: a keyed floor's value cap (its exclusive `<` bound) may not exceed the key's major + 1.
// A cap tighter than the major is fine; a value with NO cap is reported by name and out of this rule's
// scope; a cap written in a form the gate cannot read (`<=`, `||`) is refused with exit 2, never skipped.

const MEASURED_WIDENINGS = [
  // [key, the major-bounded value, the value Renovate proposed]
  ['undici@<6.27.0', '>=6.27.0 <7', '>=6.27.0 <9'],
  ['undici@>=7.0.0 <7.29.1', '>=7.29.1 <8', '>=7.29.1 <9'],
  ['js-yaml@>=3.0.0 <3.15.1', '>=3.15.1 <4', '>=3.15.1 <6'],
  ['js-yaml@>=4.0.0 <4.3.1', '>=4.3.1 <5', '>=4.3.1 <6'],
  ['fast-uri@<3.1.5', '>=3.1.5 <4', '>=3.1.5 <5'],
  ['nanoid@>=3.0.0 <3.3.18', '>=3.3.18 <4', '>=3.3.18 <7'],
];

for (const [key, bounded, widened] of MEASURED_WIDENINGS) {
  test(`(cap) the Renovate widening ${key}: '${widened}' FAILS the gate`, () => {
    const { status, out } = runAgainst(`  '${key}': '${widened}'`);
    assert.equal(status, 1, `a cap past the key's major must fail the gate\n${out}`);
    assert.match(out, /cap/i, 'the failure must say it is the CAP rule that fired');
    assert.ok(out.includes(key), `the failure must name the offending entry ${key}\n${out}`);
  });

  test(`(cap) the major-bounded value ${key}: '${bounded}' passes`, () => {
    const { status, out } = runAgainst(`  '${key}': '${bounded}'`);
    assert.equal(status, 0, `the major-bounded value must pass\n${out}`);
  });
}

test('(cap) a genuine FLOOR RAISE inside the major is still accepted — the security stream stays open', () => {
  const { status, out } = runAgainst("  undici@<6.28.0: '>=6.28.0 <7'");
  assert.equal(status, 0, `a floor raise with both halves moved and the cap kept must pass\n${out}`);
});

test('(cap) a cap tighter than the major passes', () => {
  const { status, out } = runAgainst("  undici@<6.27.0: '>=6.27.0 <6.30.0'");
  assert.equal(status, 0, `a cap below the next major admits no other major\n${out}`);
});

test("(cap) a bounded plain pin is out of the cap rule's scope too", () => {
  const { status, out } = runAgainst(['  react-dom: 19.2.3', "  '@scope/plain-pin': '^56.0.5'"].join('\n'));
  assert.equal(status, 0, `plain pins have no key major to cap against\n${out}`);
});

test('(cap) an UNCAPPED keyed floor FAILS, naming the override (feature 026, FR-025)', () => {
  // The premise changed with feature 026: an uncapped value used to be named on the pass line. It now
  // fails the gate unless override-cap-exemptions.yaml carries a reviewed reason for it.
  const { status, out } = runAgainst("  form-data@<4.0.6: '>=4.0.6'");
  assert.equal(status, 1, `an uncapped floor admits every major and must fail\n${out}`);
  assert.match(out, /override-uncapped: /, 'the finding names the uncapped rule');
  assert.ok(out.includes('form-data@<4.0.6'), `the failure must NAME the uncapped override\n${out}`);
});

for (const value of ['>=6.27.0 <=8.0.0', '>=6.27.0 <7 || >=8.0.0']) {
  test(`(cap) a value cap the gate cannot read ('${value}') exits 2, never skipped`, () => {
    const { status, out } = runAgainst(`  undici@<6.27.0: '${value}'`);
    assert.equal(status, 2, `an unreadable cap must be refused out loud\n${out}`);
    assert.match(out, /undici/);
  });
}

// ── Upper bounds and their exemptions (feature 026, FR-025, US6-AC7/AC8) ──────────────────────────
//
// Every override needs an upper bound: a keyed floor's `<` cap, or a plain pin that is exact or
// caret/tilde-bounded. An override that genuinely cannot be capped is listed in
// security/dependencies/override-cap-exemptions.yaml with a key, a reason of at least 20 characters, a
// reviewed date and an owner. An exemption that no longer matches an uncapped override is stale and fails.

const EXEMPTIONS = 'security/dependencies/override-cap-exemptions.yaml';

/** Run the gate against a throwaway root holding the overrides and, when given, an exemptions file. */
function runWithExemptions(overridesYaml, exemptionsYaml) {
  const root = mkdtempSync(join(tmpdir(), 'overrides-'));
  try {
    writeFileSync(join(root, 'pnpm-workspace.yaml'), `packages:\n  - 'packages/*'\n\noverrides:\n${overridesYaml}\n`);
    if (exemptionsYaml !== undefined) {
      mkdirSync(join(root, 'security', 'dependencies'), { recursive: true });
      writeFileSync(join(root, EXEMPTIONS), exemptionsYaml);
    }
    return run('--dir', root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const exemption = ({ key = 'form-data@<4.0.6', reason = 'form-data 5 drops the API our only consumer calls; capped when it moves.', reviewed = '2026-12-14', owner = 'maintainer' } = {}) =>
  `- key: '${key}'\n  reason: '${reason}'\n  reviewed: '${reviewed}'\n  owner: '${owner}'\n`;

test('(bound) an uncapped plain override fails, naming it', () => {
  const { status, out } = runAgainst("  postcss: '>=8.5.18'");
  assert.equal(status, 1, out);
  assert.match(out, /override-uncapped: postcss/, out);
});

for (const value of ['*', 'latest', '>8.0.0', '>=8.0.0 || 7.1.0']) {
  test(`(bound) a plain override '${value}' with no upper bound fails`, () => {
    const { status, out } = runAgainst(`  postcss: '${value}'`);
    assert.equal(status, 1, out);
    assert.match(out, /override-uncapped: postcss/, out);
  });
}

for (const value of ['4.6.7', '^56.0.5', '~1.2.3', '>=8.5.18 <9']) {
  test(`(bound) an exact or bounded plain override '${value}' passes`, () => {
    const { status, out } = runAgainst(`  '@anthropic-ai/mcpb>zod': '${value}'`);
    assert.equal(status, 0, out);
  });
}

test('(bound) an uncapped override with a valid exemption passes, and the pass line names it as exempt', () => {
  const { status, out } = runWithExemptions("  form-data@<4.0.6: '>=4.0.6'", exemption());
  assert.equal(status, 0, out);
  assert.match(out, /1 exempt/, out);
  assert.ok(out.includes('form-data@<4.0.6'), out);
});

for (const [label, fields, pattern] of [
  ['a reason under 20 characters', { reason: 'too short' }, /reason/],
  ['a reviewed date not in YYYY-MM-DD', { reviewed: '14/12/2026' }, /reviewed/],
  ['a reviewed date that is not a real day', { reviewed: '2026-02-30' }, /reviewed/],
  ['an empty owner', { owner: '' }, /owner/],
]) {
  test(`(bound) an exemption with ${label} is refused, and does not exempt`, () => {
    const { status, out } = runWithExemptions("  form-data@<4.0.6: '>=4.0.6'", exemption(fields));
    assert.equal(status, 1, out);
    assert.match(out, /override-exemption: /, out);
    assert.match(out, pattern, out);
    assert.match(out, /override-uncapped: form-data/, 'an invalid exemption exempts nothing');
  });
}

test('(bound) a stale exemption (its key matches no override) fails', () => {
  const { status, out } = runWithExemptions("  tmp@<0.2.6: '>=0.2.6 <1'", exemption({ key: 'gone@<1.0.0' }));
  assert.equal(status, 1, out);
  assert.match(out, /override-exemption: gone@<1\.0\.0: stale/, out);
});

test('(bound) an exemption for an override that now has a cap is stale too', () => {
  const { status, out } = runWithExemptions("  form-data@<4.0.6: '>=4.0.6 <5'", exemption());
  assert.equal(status, 1, out);
  assert.match(out, /override-exemption: form-data@<4\.0\.6: stale/, out);
});

test('(bound) an exemptions file that is not a list of entries exits 2', () => {
  const { status, out } = runWithExemptions("  tmp@<0.2.6: '>=0.2.6 <1'", 'key: nope\n');
  assert.equal(status, 2, out);
  assert.match(out, /override-cap-exemptions\.yaml/, out);
});

test('(bound) an empty exemptions file is no exemptions', () => {
  const { status, out } = runWithExemptions("  tmp@<0.2.6: '>=0.2.6 <1'", '# none\n');
  assert.equal(status, 0, out);
});

// The real file's keyed overrides, counted here without the gate's parser: a key with a version range after a non-leading
// `@`. A fixed count broke the first security-heal PR (#152, 2026-12-16): the heal ADDS a keyed floor by design, so the
// premise is "the gate examined every keyed override the file has, and there is at least one", not a number.
const realKeyedOverrides = () => Object.keys(parse(readFileSync(resolve(HERE, '..', '..', 'pnpm-workspace.yaml'), 'utf8')).overrides ?? {})
  .filter((k) => /.@\s*[<>=~^\d]/.test(k)).length;

test('(bound) the real overrides are bounded, every keyed one is examined, and the real exemptions file is empty', () => {
  const { status, out } = run();
  assert.equal(status, 0, out);
  const keyed = realKeyedOverrides();
  assert.ok(keyed >= 1, 'the real file has keyed overrides, so a scan that examined none would be a gate protecting nothing');
  assert.match(out, new RegExp(`examined ${keyed} keyed override`), out);
  assert.match(out, /0 exempt/, out);
  const real = readFileSync(resolve(HERE, '..', '..', EXEMPTIONS), 'utf8');
  assert.equal(parse(real) ?? null, null, 'the exemptions file ships with no entries');
});
