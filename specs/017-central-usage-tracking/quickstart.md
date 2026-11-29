# Quickstart: validating central session usage tracking

**Feature**: [spec.md](spec.md) | **Plan**: [plan.md](plan.md)

Run after implementation, in this order. Each step names the success criterion it checks.

## Prerequisites

- The publishing decision (research R9) is made and recorded in an ADR, and a first tracker release exists.
- The store is reachable from BELAY's dev container (research R6), and the container provides the `CC_USAGE_*`
  values.
- Snapshot taken: every MCM session's totals from the store (data-model.md, step 1).

## 1. Automated tiers (dev container and CI)

`pnpm nx run cc-usage:lint` and `pnpm nx run cc-usage:test` pass with **0 skipped**.
- MCM's moved tests must pass unchanged, apart from where they import from.
- The new tests (repository attribution, `--repo` scoping, configuration fallback, idempotent `install`) pass too.

## 2. SC-001: a BELAY session is measured

In BELAY, start a session and do a little work. Then:
1. Ask the `usage` skill "how much has this session used?". Expected: token counts by type for this session.
2. After the next ship, or after `cc-usage sync --session <id>`, run `cc-usage sessions --since 1d`. Expected: the
   session appears, and `doctor` reports `repository: BELAY`.

## 3. SC-003: MCM's history is kept

Apply the migration, then take the snapshot again (data-model.md, step 4). Expected: every session from the first
snapshot is present, with identical totals, and every one of them has `repository = mcm`.

## 4. SC-002, SC-005 and SC-006: MCM after its follow-up change

In MCM, after its own change (remove its copy, add the install step):
- Searching MCM's source for the tracker finds nothing (`git grep -l "cc-usage" -- scripts .claude` returns only
  documentation, if anything).
- Exactly one line was added to MCM's dev-container definition for the tracker.
- All four capabilities answer in an MCM session: `now`, a history question, a ship (`doctor` shows a recent last
  ship) and local capture (`doctor` shows no unshipped transcripts after a sweep).
- Repeat the four checks in BELAY.

## 5. SC-004: scoping

With sessions from both repositories in the store:
- In BELAY, `cc-usage sessions --since 7d` returns BELAY rows only.
- `cc-usage sessions --since 7d --repo all` returns both, each row naming its repository.

## 6. SC-007: an update arrives

Publish a patch release of the tracker from BELAY, then rebuild MCM's dev container with no edit to MCM. Expected:
`cc-usage --version` reports the new version.

## 7. SC-008: unchanged behaviour

- The moved timing tests pass: the ship interval, the shipment at session end, the stale rule, and the spool and
  back-off rules.
- Block the store, for example by setting `CC_USAGE_INGEST_URL` to a closed port, and run a session. Expected: the
  session is never interrupted, `doctor` shows the batch spooled, and after restoring the URL the next ship drains the
  spool.
