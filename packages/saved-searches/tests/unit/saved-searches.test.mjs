// Saved-search domain rules (feature 017; specs/017-saved-searches/contracts/saved-searches-api.md).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  SAVED_SEARCH_LIMIT,
  SavedSearchError,
  createCollection,
  saveSearch,
  listSearches,
  runSearch,
  toJSON,
  fromJSON,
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

// ── User Story 1: save and rerun a search ───────────────────────────────────────────────────────────────────────

const SCI_FI = { genre: 'sci-fi', watched: false, maxMinutes: 120 };
const saved = (names, owner = 'ana') =>
  names.reduce((c, name) => saveSearch(c, owner, { name, filters: { name } }).collection, createCollection(owner));

test('a saved search appears in its owner\'s list, in the order saved (US1-AC1, FR-001, FR-002)', () => {
  const first = saveSearch(createCollection('ana'), 'ana', { name: 'Unwatched sci-fi', filters: SCI_FI });
  assert.deepEqual(first.search, { id: 's1', name: 'Unwatched sci-fi', filters: SCI_FI });
  const second = saveSearch(first.collection, 'ana', { name: 'Short films', filters: { maxMinutes: 40 } });
  assert.deepEqual(listSearches(second.collection, 'ana'), [
    { id: 's1', name: 'Unwatched sci-fi' },
    { id: 's2', name: 'Short films' },
  ]);
});

test('saving never changes the collection it was given', () => {
  const before = createCollection('ana');
  saveSearch(before, 'ana', { name: 'Unwatched sci-fi', filters: SCI_FI });
  assert.deepEqual(before, createCollection('ana'));
});

test('running a saved search returns exactly what the same filters return by hand (US1-AC2, FR-003)', () => {
  const { collection, search } = saveSearch(createCollection('ana'), 'ana', { name: 'Unwatched sci-fi', filters: SCI_FI });
  const library = [
    { title: 'Arrival', genre: 'sci-fi', minutes: 116, watched: false },
    { title: 'Dune', genre: 'sci-fi', minutes: 155, watched: false },
  ];
  const searchLibrary = (f) => library.filter((m) => m.genre === f.genre && m.watched === f.watched && m.minutes <= f.maxMinutes);
  assert.deepEqual(runSearch(collection, 'ana', search.id, searchLibrary), searchLibrary(SCI_FI));
  library.shift(); // an item it used to match is removed: it simply does not come back
  assert.deepEqual(runSearch(collection, 'ana', search.id, searchLibrary), []);
});

test('the 26th save is refused, telling the user to delete one first (US1-AC3, FR-008)', () => {
  const full = saved(Array.from({ length: SAVED_SEARCH_LIMIT }, (_, i) => `Search ${i + 1}`));
  assert.equal(listSearches(full, 'ana').length, 25);
  assert.throws(
    () => saveSearch(full, 'ana', { name: 'One more', filters: {} }),
    (e) => refusedWith('limit_reached')(e) && /delete one/i.test(e.message),
  );
});

test('a name is trimmed, and a blank one is refused', () => {
  const { search } = saveSearch(createCollection('ana'), 'ana', { name: '  Sci-fi  ', filters: SCI_FI });
  assert.equal(search.name, 'Sci-fi');
  for (const name of ['', '   ', undefined]) {
    assert.throws(() => saveSearch(createCollection('ana'), 'ana', { name, filters: SCI_FI }), refusedWith('name_required'));
  }
});

test('a name already in the list, in any case, is refused', () => {
  assert.throws(() => saveSearch(saved(['Sci-fi']), 'ana', { name: 'SCI-FI ', filters: {} }), refusedWith('name_taken'));
});

test('another user, a household member included, can neither save to, list nor run someone\'s searches (FR-005, FR-009)', () => {
  const c = saved(['Sci-fi']);
  assert.throws(() => saveSearch(c, 'ben', { name: 'Mine', filters: {} }), refusedWith('not_owner'));
  assert.throws(() => listSearches(c, 'ben'), refusedWith('not_owner'));
  assert.throws(() => runSearch(c, 'ben', 's1', () => []), refusedWith('not_owner'));
});

test('running an unknown search is refused', () => {
  assert.throws(() => runSearch(saved(['Sci-fi']), 'ana', 's9', () => []), refusedWith('not_found'));
});

test('saved searches survive a store round-trip, as on sign-out and sign-in (FR-006, SC-003)', () => {
  const c = saveSearch(saved(['Sci-fi', 'Shorts']), 'ana', { name: 'Unwatched sci-fi', filters: SCI_FI }).collection;
  const stored = JSON.stringify(toJSON(c));
  assert.deepEqual(fromJSON(JSON.parse(stored)), c);
});

test('a stored value that breaks the rules is refused on load', () => {
  const good = toJSON(saved(['Sci-fi', 'Shorts']));
  const tooMany = toJSON(saved(Array.from({ length: 25 }, (_, i) => `S${i}`)));
  tooMany.searches.push({ id: 's99', name: 'Extra', filters: {} });
  const cases = [
    tooMany,
    { ...good, searches: [good.searches[0], { ...good.searches[1], id: good.searches[0].id }] },
    { ...good, searches: [{ ...good.searches[0], name: '  ' }] },
    { ...good, ownerId: '' },
    null,
  ];
  for (const value of cases) assert.throws(() => fromJSON(value), refusedWith('invalid_collection'));
});
