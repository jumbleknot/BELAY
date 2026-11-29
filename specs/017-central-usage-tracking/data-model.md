# Data model: Central session usage tracking

**Feature**: [spec.md](spec.md) | **Research**: [research.md](research.md)

This feature changes MCM 105's data model in one way: it adds **repository**. Every other field, and its privacy
rule, stays as MCM 105's `data-model.md` defines it. Only the additions and changed rules are listed here.

## Session record (`usage.sessions`, and the shipped batch's session row)

| Field | Change | Rule |
| --- | --- | --- |
| `repository` | **new** | The forge repository's name: the last path segment of the starting checkout's `origin` remote, without `.git`; when there is no remote, the last segment of `project_dir`. Text only, never a host or a path (FR-004). Set on every session shipped after the move. Rows recorded before the move are set to `mcm` by the migration (R7). |

**Validation**: 1 to 100 characters, matching `[A-Za-z0-9._-]+`. Anything else is dropped by the privacy allowlist
and the session ships with `repository` unset. The client never invents a value.

## Feature record (`usage.features`)

| Field | Change | Rule |
| --- | --- | --- |
| `repository` | **new** | Same rule as the session's field. Set from the session that first saw the feature. |
| `feature_id` | **rule changed** | Features first seen after the move: `<repository>:<branch>@<date>`. Ids stored before the move keep `<branch>@<date>`, so references made before the move still resolve (R7). |

## Repository

Not a stored table. It is the distinct values of `repository`. A history question's scope is a set of them: by
default just the asking checkout's, or `all` (R4).

## Tracker release

Exists only once R9 is decided:
- a version (semver) and a published artifact;
- a consuming repository records the major version it accepts, never an exact version, so a rebuild takes the newest
  one within it (spec assumption, "automatically").

## State and migration

| Step | Store state | Who |
| --- | --- | --- |
| 1 | Snapshot every session's totals (session id → per-type token sums) from the total views | Operator, before migrating |
| 2 | Migration adds `repository` to both tables and sets `mcm` on every existing row (idempotent) | MCM's schema folder, deployed from MCM |
| 3 | The BELAY tracker ships with `repository` set | Every consuming repository |
| 4 | Snapshot again and compare with step 1: every session from step 1 is present with identical totals (SC-003) | Operator |
