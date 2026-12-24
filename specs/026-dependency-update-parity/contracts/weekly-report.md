# Contract: the weekly health report, after feature 026

`renovate-health.mjs` keeps its tracking issue, its marker `<!-- renovate-health -->` and its schedule (Wednesday 08:30
UTC). Feature 026 adds a trailer and sections.

## A healthy week

It stays short (FR-040):

```text
<!-- renovate-health --> ✅ 2026-12-23 healthy: dashboard 0 problems · 6 bot branches active · 2/7 open PRs, none blocked · lock file merged · merging running, 4 merged (all main runs passed) · routine 4/5 · waiting 3 (−2)
Ignored for who posted them this week: none
Bot pull requests carrying non-bot work: none
<!-- renovate-health: waiting=3 routine=4 -->
```

## A week with findings

The header comes first, then the findings in this order:

1. **Shared failure**: `shared failure: 5 of 6 bot PRs fail <context> (since <date>)` (FR-037).
2. **Waiting**: `waiting: <n> updates (<+k|−k|=> since <previous date>)` (FR-038). The previous value is read from the
   prior trusted report's trailer, or `no previous report` when there is none.
3. **Advisory check**: `advisory check before the window: passed | failed (<n> findings) | not available` (FR-024).
   It is never shown as a pass when it is absent.
4. **Merging state**: `merging <running|paused|stopped|off> for <duration> (<reason>)` (FR-039).
5. **Automatic merges**: one line each, `merged #<pr> <id> → main run <passed|failed|cancelled|pending>` (FR-039).
   When the record carries `combined`, a passed run adds `, main green`, `, optional checks still running` or
   `, but main is not green (an optional check failed)`; the healthy line's merge note adds `; <n> left main not green`.
6. **Routine PRs against the cap**: `routine <n>/<cap>`, with `exceeded: <why>` when over (edge case).
   *Amended 2026-12-24 (FR-058, FR-059)*: `<n>` counts every PR opened since the window started, merged or not, whose
   author is `accounts.dependencyBot`, except security fixes. Over the cap is a finding: `routine <n>/<cap> · exceeded: <k> more than
   the cap; opened: #<pr>, …`. While a PR the window opened is still open with no failing required check, a `still
   draining: #<pr> <id>, …` line follows, and that PR's lock file is not called `starved`.
   Then each base image's digest ages (Story 11): `node:26-bookworm pinned 12d old, newest recorded 2d, newest past the
   cooling-off 4d`. A healthy week carries this on its header line.
7. The existing findings: dashboard problems, `empty`, `stale`, `blocked`, and `lock file <state>`, which still
   includes `starved` (FR-017). Also `digest record: …` when a recorder run failed, none ran for over 26 hours, or the
   record cannot be read (FR-053).
8. `Ignored for who posted them this week: <n> — <link>, <link>` or `none` (FR-033). This line is always present.
9. `Bot pull requests carrying non-bot work: #<pr>, …` or `none` (FR-039). This line is always present.

## Trust

- **Freshness** (`judgeFreshness`) counts a comment as a report only when its author is `accounts.ciDigest` (Story 8,
  scenario 4).
- **The tracking issue** is selected by title, label and author `accounts.ciDigest`.
- **Ignored reports**: report-marked comments from any other author are added to the "Ignored" line.
- **Trailer reads**: the waiting-trend trailer is read only from trusted reports.

## Tests (FR-042)

`scripts/__tests__/renovate-health.test.mjs` gains cases for:

- a forged report not counting toward freshness;
- the shared-failure line naming the check;
- the trend arrow;
- automatic merges with their outcomes;
- the paused or stopped duration;
- both always-present sections reading `none` and listing items;
- a healthy week staying within 4 lines.
