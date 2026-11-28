// Saved-search domain rules (feature 017; specs/017-saved-searches/contracts/saved-searches-api.md).
// Every operation is pure: it returns a new collection or a value and never changes its arguments.

/** FR-008: the most saved searches one user can keep. */
export const SAVED_SEARCH_LIMIT = 25;

export class SavedSearchError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'SavedSearchError';
    this.code = code;
  }
}

const isOwnerId = (id) => typeof id === 'string' && id !== '';

export function createCollection(ownerId) {
  if (!isOwnerId(ownerId)) throw new SavedSearchError('invalid_collection', 'a collection needs an owner');
  return { ownerId, nextId: 1, searches: [] };
}

/** FR-005, FR-009: saved searches are private to their owner (research R5). */
function requireOwner(collection, requesterId) {
  if (requesterId !== collection.ownerId) {
    throw new SavedSearchError('not_owner', 'saved searches are private to the user who saved them');
  }
}

const sameName = (a, b) => a.toLowerCase() === b.toLowerCase();

/** Research R3: trimmed, not blank, and unique in the collection ignoring case (`exceptId` may keep its own name). */
function acceptName(collection, name, exceptId = null) {
  const trimmed = typeof name === 'string' ? name.trim() : '';
  if (trimmed === '') throw new SavedSearchError('name_required', 'a saved search needs a name');
  if (collection.searches.some((s) => s.id !== exceptId && sameName(s.name, trimmed))) {
    throw new SavedSearchError('name_taken', `a saved search is already called "${trimmed}"`);
  }
  return trimmed;
}

function findSearch(collection, id) {
  const search = collection.searches.find((s) => s.id === id);
  if (!search) throw new SavedSearchError('not_found', `no saved search ${id}`);
  return search;
}

export function saveSearch(collection, requesterId, { name, filters }) {
  requireOwner(collection, requesterId);
  const accepted = acceptName(collection, name);
  if (collection.searches.length >= SAVED_SEARCH_LIMIT) {
    throw new SavedSearchError(
      'limit_reached',
      `you can keep ${SAVED_SEARCH_LIMIT} saved searches; delete one before saving another`,
    );
  }
  const search = { id: `s${collection.nextId}`, name: accepted, filters };
  return {
    collection: { ...collection, nextId: collection.nextId + 1, searches: [...collection.searches, search] },
    search,
  };
}

export function listSearches(collection, requesterId) {
  requireOwner(collection, requesterId);
  return collection.searches.map(({ id, name }) => ({ id, name }));
}

/** FR-003: the stored filters go to the caller's own search, so the result is what those filters return by hand. */
export function runSearch(collection, requesterId, id, search) {
  requireOwner(collection, requesterId);
  return search(findSearch(collection, id).filters);
}

export function toJSON(collection) {
  return structuredClone(collection);
}

/** FR-006: a stored collection loads back unchanged, and a value that breaks data-model.md's rules is refused. */
export function fromJSON(value) {
  const invalid = (why) => new SavedSearchError('invalid_collection', `not a saved-search collection: ${why}`);
  if (value === null || typeof value !== 'object') throw invalid('not an object');
  const { ownerId, nextId, searches } = value;
  if (!isOwnerId(ownerId)) throw invalid('no owner');
  if (!Number.isInteger(nextId) || nextId < 1) throw invalid('no next id');
  if (!Array.isArray(searches) || searches.length > SAVED_SEARCH_LIMIT) throw invalid(`more than ${SAVED_SEARCH_LIMIT} searches`);
  const ids = new Set();
  const names = [];
  for (const s of searches) {
    if (typeof s?.id !== 'string' || ids.has(s.id)) throw invalid('a missing or repeated id');
    if (typeof s.name !== 'string' || s.name.trim() === '' || s.name !== s.name.trim()) throw invalid('a blank or untrimmed name');
    if (names.some((n) => sameName(n, s.name))) throw invalid('a repeated name');
    ids.add(s.id);
    names.push(s.name);
  }
  return structuredClone({ ownerId, nextId, searches });
}

/** FR-004: a search may keep its own name in another case (research R3). */
export function renameSearch(collection, requesterId, id, newName) {
  requireOwner(collection, requesterId);
  findSearch(collection, id);
  const accepted = acceptName(collection, newName, id);
  return { ...collection, searches: collection.searches.map((s) => (s.id === id ? { ...s, name: accepted } : s)) };
}

/** FR-004: nextId is left alone, so a deleted search's id is never reused (research R7). */
export function deleteSearch(collection, requesterId, id) {
  requireOwner(collection, requesterId);
  findSearch(collection, id);
  return { ...collection, searches: collection.searches.filter((s) => s.id !== id) };
}

/** FR-007: what a user with no saved searches is told; null once they have one. */
export function emptyStateMessage(collection, requesterId) {
  requireOwner(collection, requesterId);
  if (collection.searches.length > 0) return null;
  return 'You have no saved searches yet. Set the filters you use often, then save them under a name to rerun them in one step.';
}
