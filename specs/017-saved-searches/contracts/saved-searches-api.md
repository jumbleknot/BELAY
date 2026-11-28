# Contract: `@belay/saved-searches`

The package exports these names from `packages/saved-searches/src/saved-searches.mjs`. Every operation is pure: it
returns a new collection or a value, and never changes its arguments.

| Export | Signature | Returns |
|---|---|---|
| `SAVED_SEARCH_LIMIT` | constant | `25` |
| `createCollection` | `(ownerId)` | an empty collection |
| `saveSearch` | `(collection, requesterId, { name, filters })` | `{ collection, search }` |
| `listSearches` | `(collection, requesterId)` | `[{ id, name }]` in saved order |
| `runSearch` | `(collection, requesterId, id, search)` | whatever `search(filters)` returns |
| `renameSearch` | `(collection, requesterId, id, newName)` | the new collection |
| `deleteSearch` | `(collection, requesterId, id)` | the new collection |
| `emptyStateMessage` | `(collection, requesterId)` | a string when the collection has no searches, else `null` |
| `toJSON` / `fromJSON` | `(collection)` / `(value)` | a plain object / a collection |
| `SavedSearchError` | class, extends `Error` | has `code`, one of the codes below |

## Error codes

| `code` | When |
|---|---|
| `name_required` | the name is empty after trimming |
| `name_taken` | another search in the collection has the same name, ignoring case |
| `limit_reached` | the collection already holds `SAVED_SEARCH_LIMIT` searches. The message tells the user to delete one first |
| `not_found` | no search has that id |
| `not_owner` | `requesterId` is not the collection's `ownerId` |
| `invalid_collection` | `fromJSON` got a value that breaks the data model's rules |

Field and code names are a persisted contract: a stored collection uses them, so renaming one breaks existing data.
