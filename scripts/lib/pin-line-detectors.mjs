// Feature 026 (research R2): the pin-line detectors, one list read by two parties:
//   - rule C6 in scripts/check-renovate-config.mjs, which inventories every pin in the tree (re-exported there as
//     pinLineDetectors());
//   - the auto-merge policy's pinOnlyPaths rule (scripts/lib/automerge-policy.mjs), which accepts a change to a
//     guarded file only when every changed line is a pin line.
// So what counts as a pin cannot drift between the guard and the merger. Node built-ins only: the controller's workflow
// runs no `pnpm install` (dependency-automerge-workflow.guard.test.mjs asserts its import graph).

import { basename } from 'node:path';

export const COMMENT = /^\s*(#|\/\/|\*|<!--)/;
export const VERSIONISH = /^(v?\d+(\.\d+)+([-+][\w.]+)?|[0-9a-f]{64})$/;
/** A dotted version inside a file name such as `trivy_0.76.2_Linux-64bit.tar.gz` or `powershell-7.7.1-linux-x64.tar.gz`. */
export const ASSET_VERSION = /(?<![A-Za-z0-9.])\d+(?:\.\d+){2,}(?![\d.]*\d)/;
export const WORKFLOW = /^\.forgejo\/workflows\/[^/]+\.ya?ml$/;
export const DOCKERFILE = (f) => /Dockerfile/.test(basename(f));

// One detector per pin kind that can be recognised from a single line. `match(file, line)` returns the pins on the
// line ({kind, name, value}[]), or [] when the line is not one of its kind. C6's inventory (linePins) and the auto-merge
// policy's pinOnlyPaths rule (feature 026, scripts/lib/automerge-policy.mjs) read this same list, so what counts as a
// pin line cannot drift between the guard and the merger. `frozenField` is the one contextual detector: C6 applies it
// only inside a `*_PIN = Object.freeze({ … })` block; a diff line has no such context, so the policy applies it alone.
export const DETECTORS = Object.freeze([
  { kind: 'action-sha', scope: (f) => WORKFLOW.test(f), find: (raw) => [...raw.matchAll(/\buses:\s*([\w.-]+\/[\w./-]+)@([0-9a-f]{40})\b/g)].map((m) => [m[1], m[2]]) },
  { kind: 'node-version', scope: (f) => WORKFLOW.test(f), find: (raw) => [...raw.matchAll(/\bnode-version:\s*['"]?(\d+\.\d+\.\d+)['"]?/g)].map((m) => ['node', m[1]]) },
  { kind: 'image-digest', scope: () => true, find: (raw) => [...raw.matchAll(/([\w./:-]+@sha256:[0-9a-f]{64})/g)].map((d) => [d[1].split('@')[0], d[1]]) },
  // `asset` is the release file name, which carries the version (renovate.json's customManagers capture it there, so
  // the version, asset and sha256 lines move together); its pin value is that version.
  { kind: 'script-frozen-field', frozenField: true, scope: (f) => /\.(m?js|cjs)$/.test(f), find: (raw) => {
    const m = raw.match(/^\s*(version|sha256|asset):\s*['"]([^'"]+)['"]/);
    if (!m) return [];
    if (m[1] !== 'asset') return VERSIONISH.test(m[2]) ? [[m[1], m[2]]] : [];
    const v = m[2].match(ASSET_VERSION);
    return v ? [[m[1], v[0]]] : [];
  } },
  { kind: 'script-constant', scope: (f) => /\.(m?js|cjs)$/.test(f), find: (raw) => { const m = raw.match(/^\s*(?:export\s+)?const\s+([A-Z][A-Z0-9_]*?(?:_PIN|_VERSION|_TOOLCHAIN|_SHA256))\s*=\s*['"]([^'"]+)['"]/); return m && VERSIONISH.test(m[2]) ? [[m[1], m[2]]] : []; } },
  { kind: 'dockerfile-arg', scope: (f) => DOCKERFILE(f), find: (raw) => { const m = raw.match(/^\s*ARG\s+([A-Z0-9_]*VERSION)=(\S+)/); return m ? [[m[1], m[2]]] : []; } },
  { kind: 'installer-url', scope: () => true, find: (raw) => [...raw.matchAll(/https?:\/\/[^\s'"`]*?\/v?(\d+\.\d+\.\d+)\/[^\s'"`]*/g)].map((u) => [u[0], u[1]]) },
  { kind: 'toolchain-flag', scope: () => true, find: (raw) => { const m = raw.match(/--default-toolchain\s+(\d+\.\d+\.\d+)/); return m ? [['rust', m[1]]] : []; } },
  { kind: 'init-option', scope: (f) => f.startsWith('.specify/'), find: (raw) => { const m = raw.match(/speckit_version["']?\s*:\s*["']?([^"',\s]+)/); return m ? [['speckit_version', m[1]]] : []; } },
  // The one pin that IS a comment: the build stamp above a base image's FROM line (Story 11). Renovate moves it with the
  // digest. The whole line must be the stamp, so nothing else on a comment line passes for a pin.
  { kind: 'matured-stamp', comment: true, scope: (f) => DOCKERFILE(f), find: (raw) => { const m = raw.match(/^# renovate-matured: (\d{14})$/); return m ? [['renovate-matured', m[1]]] : []; } },
].map((d) => Object.freeze({
  kind: d.kind,
  frozenField: Boolean(d.frozenField),
  /** The pins on one line of `file`: `{kind, name, value}[]`, empty when it is not a pin line of this kind. */
  match: (file, raw) => ((!d.comment && COMMENT.test(raw)) || !d.scope(file) ? [] : d.find(raw).map(([name, value]) => ({ kind: d.kind, name, value }))),
})));
