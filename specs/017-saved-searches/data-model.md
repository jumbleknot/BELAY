# Data model: Saved searches

## Saved-search collection (one per user)

| Field | Type | Rules |
|---|---|---|
| `ownerId` | string, not empty | The user who owns every search in it (FR-005) |
| `nextId` | integer ≥ 1 | The counter for the next id. It never decreases, so an id is never reused (research R7) |
| `searches` | array of Saved search, length 0 to 25 | Held in the order they were saved (FR-008) |

A collection is plain JSON: `fromJSON(toJSON(c))` equals `c` (FR-006). `fromJSON` refuses a value that breaks these
rules with `invalid_collection`.

## Saved search

| Field | Type | Rules |
|---|---|---|
| `id` | string, `s<n>` | Unique in its collection |
| `name` | string | Trimmed and not empty (`name_required`). Unique in its collection, ignoring case (`name_taken`) |
| `filters` | JSON object | Stored as given and returned unchanged to the caller's search function (FR-003) |

## Operations and their results

| Operation | Success | Refusals |
|---|---|---|
| save | the new collection, with the search appended | `name_required`, `name_taken`, `limit_reached`, `not_owner` |
| list | the searches, as `{ id, name }` in saved order | `not_owner` |
| run | the caller's search result | `not_found`, `not_owner` |
| rename | the new collection | `not_found`, `name_required`, `name_taken`, `not_owner` |
| delete | the new collection, without the search | `not_found`, `not_owner` |
| empty state | an explanatory message when the list is empty, otherwise `null` (FR-007) | `not_owner` |

There are no state transitions beyond create, rename and delete.
