// Every base image a Dockerfile pins by TAG AND DIGEST, read in one place (feature 026, Story 11). The digest recorder,
// rule C13 and the weekly report ask the same question, so a pin one of them sees is never missed by another.
// Ported from MCM:scripts/lib/digest-pins.mjs (its feature 121). BELAY reads Dockerfiles only: rule C13 fails a digest
// pin anywhere else until it is excluded.
//
// A pin's STAMP is the 14-digit UTC time on a `# renovate-matured:` line DIRECTLY ABOVE it: a Dockerfile instruction
// cannot carry a trailing comment. Renovate orders digests by it, since a digest itself has no order. Node built-ins only.

import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { DOCKERFILE } from './pin-line-detectors.mjs';

const SKIP_DIRS = new Set(['.git', '.nx', 'node_modules', '__tests__']);
const PIN = /^\s*(?:FROM\s+(?:--\S+\s+)*|COPY\s+(?:--\S+\s+)*--from=)(?<name>[^\s@"'=]+):(?<tag>\w[\w.-]*)@(?<digest>sha256:[0-9a-f]{64})(?:\s|$)/i;
const STAMP_LINE = /^\s*# renovate-matured: (\d{14})\s*$/;

/** `node` → docker.io + library/node. A first component is a registry when it has a dot or a port, or is localhost. */
export function normaliseImage(name) {
  const [first, ...rest] = name.split('/');
  if (rest.length && (/[.:]/.test(first) || first === 'localhost')) return { registry: first, repository: rest.join('/') };
  return { registry: 'docker.io', repository: rest.length ? name : `library/${name}` };
}

/** The image's record on the data branch. renovate.yml's datasource template builds the same path from the image. */
export const recordPath = (image) => `records/${image.replaceAll(':', '/')}.json`;

/** Every tag-and-digest pin in one Dockerfile: `{line, image, name, tag, digest, stamp|null}[]`. */
export function findPins(text) {
  const lines = text.split(/\r?\n/);
  return lines.flatMap((line, i) => {
    const m = PIN.exec(line);
    if (!m) return [];
    const { name, tag, digest } = m.groups;
    return [{ line: i + 1, image: `${name}:${tag}`, name, tag, digest, stamp: STAMP_LINE.exec(lines[i - 1] ?? '')?.[1] ?? null }];
  });
}

/** Every pin in the repository at `root`, with its `path`. */
export function readPins(root) {
  const files = [];
  const walk = (dir) => {
    for (const e of readdirSync(join(root, dir), { withFileTypes: true })) {
      const path = dir ? `${dir}/${e.name}` : e.name;
      if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) walk(path); } else if (e.isFile() && DOCKERFILE(path)) files.push(path);
    }
  };
  walk('');
  return files.sort().flatMap((path) => findPins(readFileSync(join(root, path), 'utf8')).map((p) => ({ path, ...p })));
}
