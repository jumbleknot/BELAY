# Contract: the tracker and the usage store

MCM 105's `contracts/store-http.md` is the base contract, and BELAY now owns the client side of it. Authentication is
unchanged: Client Credentials against the realm's `dev-usage-capture` client, a short-lived bearer token, and a
`usage_writer` role.

## Changes

- Every session and feature row in a shipped batch carries `repository` (data-model.md). The store accepts batches
  with or without it, so an MCM container still running the old tracker during the move keeps shipping.
- History reads add a `repository=in.(…)` filter, unless the scope is `all`.
- The store must already have the migration (data-model.md, step 2). Before it, a batch carrying `repository` is
  refused with a client error, and the tracker spools it, as with any failed ship. Nothing is lost, and the spool
  drains once the migration lands.
