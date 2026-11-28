// Saved-search domain rules (feature 017; specs/017-saved-searches/contracts/saved-searches-api.md).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  SAVED_SEARCH_LIMIT,
  SavedSearchError,
  createCollection,
} from '../../src/saved-searches.mjs';

const refusedWith = (code) => (e) => e instanceof SavedSearchError && e.code === code;

// ── the collection (data-model.md "Saved-search collection") ─────────────────────────────────────────────────────

test('a user can keep at most 25 saved searches (FR-008)', () => {
  assert.equal(SAVED_SEARCH_LIMIT, 25);
});

test('a new collection belongs to its owner, holds no searches, and numbers its first search 1', () => {
  assert.deepEqual(createCollection('ana'), { ownerId: 'ana', nextId: 1, searches: [] });
});

test('a refusal is an Error carrying a code', () => {
  const e = new SavedSearchError('not_found', 'no such search');
  assert.ok(e instanceof Error);
  assert.equal(e.code, 'not_found');
  assert.equal(e.message, 'no such search');
});

test('a collection needs an owner', () => {
  assert.throws(() => createCollection(''), refusedWith('invalid_collection'));
  assert.throws(() => createCollection(undefined), refusedWith('invalid_collection'));
});
