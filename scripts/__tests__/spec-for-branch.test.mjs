// Which spec folder belongs to a branch (feature 020, research R1): close-on-merge and the planning hook share this
// rule. An exact folder name wins; otherwise the folders sharing the branch's feature number (or timestamp); several
// candidates are refused, never guessed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { specForBranch } from '../lib/spec-for-branch.mjs';

const FOLDERS = ['019-clean-spec-first-look', '020-adopter-spec-resolution', '108-proposal-intake', '20260319-143022-user-auth'];

test('an exact folder name wins (today\'s single-branch features)', () => {
  assert.deepEqual(specForBranch('020-adopter-spec-resolution', FOLDERS), { folder: '020-adopter-spec-resolution' });
});

test('a second branch of a feature finds the spec by its number (020 US1-AC1, US2-AC2)', () => {
  assert.deepEqual(specForBranch('108-proposal-intake-outcomes', FOLDERS), { folder: '108-proposal-intake' });
});

test('a prefixed branch uses its last segment', () => {
  assert.deepEqual(specForBranch('feature/108-proposal-intake-outcomes', FOLDERS), { folder: '108-proposal-intake' });
});

test('an exact match wins over a number match even when the number is shared', () => {
  const folders = ['108-proposal-intake', '108-proposal-intake-outcomes'];
  assert.deepEqual(specForBranch('108-proposal-intake-outcomes', folders), { folder: '108-proposal-intake-outcomes' });
});

test('a timestamp branch matches its timestamp folder, not a folder sharing its first digits', () => {
  const folders = [...FOLDERS, '202-something'];
  assert.deepEqual(specForBranch('20260319-143022-user-auth-part2', folders), { folder: '20260319-143022-user-auth' });
});

test('two folders sharing the number with no exact match are ambiguous, naming both (020 US1-AC5)', () => {
  const folders = ['108-proposal-intake', '108-other-thing'];
  assert.deepEqual(specForBranch('108-proposal-intake-outcomes', folders), { ambiguous: ['108-other-thing', '108-proposal-intake'] });
});

test('a branch with no feature number, or no matching folder, has none', () => {
  for (const b of ['main', 'docs-016-close-out', 'renovate/node-22.x', '021-not-specced', '']) {
    assert.deepEqual(specForBranch(b, FOLDERS), { none: true }, b);
  }
});

test('a number is matched whole: 02 does not match 020, and 1080 does not match 108', () => {
  assert.deepEqual(specForBranch('1080-x', FOLDERS), { none: true });
  assert.deepEqual(specForBranch('02-x', FOLDERS), { none: true });
});
