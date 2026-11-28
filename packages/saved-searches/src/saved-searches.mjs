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
