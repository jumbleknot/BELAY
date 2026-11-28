# @belay/saved-searches

The saved-search domain rules (feature 017, proposal item #88). A user saves the current search filters under a name,
lists them, runs one in one action, renames and deletes them. Each user keeps up to 25, private to that user.

This package is the domain core only. A future backend service and app own storage, sign-in and the screens
(`specs/017-saved-searches/plan.md`).

## The interface

`src/saved-searches.mjs` exports the operations:

- `createCollection`
- `saveSearch`, `listSearches` and `runSearch`
- `renameSearch` and `deleteSearch`
- `emptyStateMessage`
- `toJSON` and `fromJSON`

It also exports the `SAVED_SEARCH_LIMIT` constant and the `SavedSearchError` class. Each operation is pure: it returns
a new collection or a value and never changes its arguments. A refusal is a `SavedSearchError` with a `code`:
`name_required`, `name_taken`, `limit_reached`, `not_owner`, `not_found` or `invalid_collection`. The full contract,
row by row, is [specs/017-saved-searches/contracts/saved-searches-api.md](../../specs/017-saved-searches/contracts/saved-searches-api.md).

## Checks

```bash
pnpm nx run saved-searches:lint   # node --check on the source
pnpm nx run saved-searches:test   # the unit tests; guardrails runs both
```
