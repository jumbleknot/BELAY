# Feature Specification: Dependency update parity

**Feature Branch**: `026-dependency-update-parity`

**Created**: 2026-12-14

**Status**: Draft

**Input**: User description: "Proposal #147: Proposal: Dependency update parity"

## Context

MovieCollectionManager (MCM) delivered two features on 2026-12-13, 117 (dependency update reliability) and 118
(dependency bot identity), after a 48-hour dependency catch-up showed where its update process broke down. BELAY
runs the same kind of dependency bot (ADR-0004, features 011 and 012) but has only part of that behaviour. The two
repositories now work differently, and BELAY is still exposed to the failures MCM just fixed.

What BELAY already has:

- a dedicated, restricted bot account that cannot push to `main`;
- lock-file maintenance, patch updates and the daily security-heal fix merging themselves once the required checks
  pass (ADR-0007);
- bot pull requests rebased when they fall behind `main`;
- version-and-checksum pairs that move together and are verified on every pull request;
- a weekly health report, and a watchdog that fails the bot's run when that report is stale.

What BELAY lacks, compared with MCM after features 117 and 118:

- **Minor updates, pin updates and security fixes wait for a hand merge.** The rule for what merges itself lives
  in a decision record and a configuration guard, not in one written policy. Nothing lets a person pause it, and
  nothing stops it when `main` goes red.
- **Routine updates are not grouped by kind, and the merge order is not written down** where a person and the
  automation both use it.
- **A failed batch needs hands.** A failure the update did not cause is not retried, and once a shared cause is fixed
  on `main`, waiting updates are re-requested by hand.
- **Repo-wide breakage can first show on bot pull requests.** No check is guaranteed to have completed on `main` just
  before the routine window, and a dependency override with no upper bound can merge.
- **The steps of clearing a batch are not permanent tools** that report failure honestly.
- **The weekly report does not say** when the week's pull requests share one failing check, whether the waiting list
  grew, or what merged automatically.
- **Eligibility and records are not tied to verified identity.** A pull request is not required to be authored by the
  bot account to merge itself, records are not checked for who posted them, a person's fix pushed to a bot branch is
  not marked or protected from a rebase, and the accounts are not named settings.

The value sought: a normal Wednesday window on BELAY clears the same day with no hands-on work; a bot pull request is
red only when the update itself is the problem; repo-wide breakage shows on `main` before the window; automatic
merging rests on a written policy and verified identity, can be paused in one action, and stops when `main` breaks;
and BELAY and MCM behave the same way, so what is learned on one applies to the other.

One thing is different on BELAY and shapes this feature: **a merge to BELAY's `main` is a release to the repositories
that use it.** That is why ADR-0007 kept self-merging to the two smallest kinds of change. Widening it is a recorded
decision, not a configuration edit.

## Clarifications

### Session 2026-12-14

- Q: Which pins belong in BELAY's self-merging "CI tool pin group"? → A: All pins: versioned tool pins, workflow
  action pins and image digest pins all merge themselves when green.
- Q: What cap and merge order should BELAY's routine window use for its update pull requests? → A: MCM's: at most 5
  routine pull requests, with the lock-file refresh merged last. The weekly health check keeps reporting a lock-file
  refresh that did not arrive.
- Q: Should BELAY keep its own record of each automatic merge and the result on `main` that followed, as MCM's
  ledger does? → A: Yes. One record per automatic merge and its outcome, trusted only from the merging account; the
  stop rule and the weekly report read it.
- Q: What should happen to a base-image digest update that leaves an image-scan allowlist entry unmatched? → A: It
  is blocked. It does not merge itself while an allowlist entry is left unmatched; once a person adds the deletion
  and the checks pass, it merges.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Eligible updates merge themselves under one written policy (Priority: P1)

An update pull request that the written policy names merges on its own once every required check has passed, with no
action from the Engineer. The policy is one reviewed statement that the Engineer, the automation and the
configuration guard all read. A major upgrade never merges itself, and neither does a pull request that changes the
policy.

**Why this priority**: merging green minor, pin and security pull requests by hand is the largest remaining
weekly chore, and the written policy is what every other story's safety rests on.

**Independent Test**: raise one green pull request of each kind. The policy's kinds merge with no human action; the
major and a pull request that edits the policy stay open.

**Acceptance Scenarios**:

1. **Given** an update pull request of a kind the policy names, **When** every required check has passed on its
   latest commit, **Then** it merges without any human action.
2. **Given** an eligible pull request with a failed, pending, skipped or missing required check, **When** the merge
   decision is made, **Then** it is not merged.
3. **Given** a major upgrade, or any pull request of a kind the policy does not name, **When** all its checks pass,
   **Then** it is not merged automatically.
4. **Given** a pull request that changes the policy itself, **When** its checks pass, **Then** it is not merged
   automatically.
5. **Given** an update that waits for approval on the dashboard, or carries a hold, **When** it is green, **Then**
   the approval or hold still applies and it is not merged automatically.
6. **Given** the existing guard that holds the automatic-merge boundary, **When** this feature is delivered, **Then**
   the guard asserts the new policy and still fails when merging spreads beyond it. It has not been deleted.
7. **Given** the decision to widen automatic merging, **When** this feature is delivered, **Then** a decision record
   states the new policy, why it is acceptable for a repository whose merges are releases to its consumers, and what
   it supersedes in ADR-0007.
8. **Given** a pin update of any kind in the pin group (a versioned tool, a workflow action or an image digest),
   **When** every required check has passed, **Then** it merges without any human action.
9. **Given** a base-image digest update that leaves an image-scan allowlist entry unmatched, **When** its other
   checks pass, **Then** it does not merge automatically; **and given** a person adds the deletion of that entry and
   every check passes on the new commit, **Then** it merges automatically.

---

### User Story 2 - Automatic merging can be paused, and stops when main goes red (Priority: P1)

The Engineer can pause automatic merging with one action and resume it with one action. When the run on `main` that
follows an automatic merge fails, automatic merging stops by itself until `main` is green again, and the failure is
reported.

**Why this priority**: a green check becomes the merge decision for more kinds of update, and each merge reaches
BELAY's consumers. A stop that needs no one watching is the safeguard that makes Story 1 acceptable.

**Independent Test**: pause automatic merging and let an eligible pull request go green: it stays open. Resume, and
it merges. Then make the run on `main` after an automatic merge fail, and confirm the next eligible green pull
request does not merge until `main` has passed again.

**Acceptance Scenarios**:

1. **Given** a person pauses automatic merging, **When** eligible pull requests go green, **Then** none merges until
   a person resumes it.
2. **Given** automatic merging is paused, **When** a person merges a pull request by hand, **Then** that merge is
   unaffected.
3. **Given** the run on `main` that follows an automatic merge fails, **When** the failure is detected, **Then** no
   further automatic merge happens until a run on `main` has passed again, and the failure is reported.
4. **Given** an eligible pull request goes green while the run on `main` for the previous automatic merge is still in
   progress, **When** the merge decision is made, **Then** it waits for that run's outcome.
5. **Given** automatic merging is paused or stopped, **When** anyone looks, **Then** the state and its reason are
   visible without reading a log.
6. **Given** an automatic merge has happened, **When** the Engineer or Scrum Master looks, **Then** one record shows
   the merge and the outcome of the run on `main` that followed it.

---

### User Story 3 - Only the dependency bot's own pull requests are eligible (Priority: P1)

A pull request can merge itself only when the dependency bot account named in the settings authored it and it
carries the bot's footer. A pull request the owner opens by hand never merges itself, however closely it resembles a
bot pull request. Each account that has a job in dependency updates is named in one place as a setting.

**Why this priority**: widening automatic merging widens what a look-alike pull request could do. Tying eligibility
to the author is what stops appearance from being enough.

**Independent Test**: as the owner, open a pull request that copies a bot pull request's footer, branch name and
update table, and confirm it does not merge automatically when green. Change the bot account's name in its one
setting and confirm only the newly named account's pull requests are treated as the bot's.

**Acceptance Scenarios**:

1. **Given** a green pull request opened by the owner that carries the bot's footer, a bot-style branch name and a
   valid update table, **When** the merge decision is made, **Then** it does not merge automatically.
2. **Given** a green pull request authored by the bot account that lacks the bot's footer, **When** the merge
   decision is made, **Then** it does not merge automatically.
3. **Given** the accounts that have a job in dependency updates, **When** someone looks for which account does which
   job, **Then** each is named in exactly one place as a setting.
4. **Given** one account's name is changed in its setting, **When** the automation next runs, **Then** it uses the
   new name with no other change.
5. **Given** the account that proposes updates and the account that merges them are set to the same account,
   **When** the configuration is checked, **Then** the check fails.
6. **Given** the bot's credential is missing or refused, **When** a bot run starts, **Then** the run fails and names
   the credential, as it does today.

---

### User Story 4 - A few grouped pull requests in a written order (Priority: P2)

The routine window creates a small number of update pull requests grouped by kind, not one per package. The order
they merge in is written down in one place that the Engineer, the helpers and automatic merging all use, and the
lock-file refresh comes last.

**Why this priority**: there is one runner, and each extra pull request is another full pass. It ranks below Stories
1 to 3 because grouping pays off only once grouped pull requests can merge themselves safely.

**Independent Test**: count the routine pull requests one window creates, and confirm that merging them in the
written order needs no rebase caused by the lock-file refresh.

**Acceptance Scenarios**:

1. **Given** several pins have newer versions, **When** the window completes, **Then** they arrive together in one
   pull request.
2. **Given** several patch and minor updates are available, **When** the window completes, **Then** they arrive
   together in one pull request.
3. **Given** the existing lockstep groups, **When** the window completes, **Then** each still moves as one pull
   request of its own.
4. **Given** a security fix or a major upgrade, **When** it is proposed, **Then** it is separate from the routine
   groups and is not delayed by them.
5. **Given** one member of a grouped pull request breaks the build, **When** the Engineer reads the failure,
   **Then** the member responsible can be identified and held back so the rest can merge.
6. **Given** a normal window, **When** it completes, **Then** it has created at most 5 routine pull requests, not
   counting security fixes and major upgrades.
7. **Given** the week's routine pull requests and the lock-file refresh, **When** they merge in the written order,
   **Then** the lock-file refresh is last and no other routine pull request needed a rebase because of it.
8. **Given** the lock-file refresh did not arrive in a window, **When** the weekly health check runs, **Then** it
   still reports that, as it does today.

---

### User Story 5 - A failed batch recovers by itself (Priority: P2)

A window hits trouble that is not a real problem with any update: a download is cut off, or every pull request
failed for a shared cause that has since been fixed on `main`. The batch gets going again without the Engineer
ticking the dashboard or starting bot runs. What needs judgement still comes to a person.

**Why this priority**: together with Story 1 it is what takes a normal week to zero hands-on work.

**Independent Test**: interrupt a download during a bot pull request's run, and fix a shared cause on `main` while
updates are waiting. Each recovers with no hand-started action.

**Acceptance Scenarios**:

1. **Given** a bot pull request's run fails for a reason the change did not cause, **When** the failure is detected,
   **Then** the run is retried automatically, once.
2. **Given** the retry also fails, **When** it finishes, **Then** the pull request stays red, is not retried again
   automatically, and is reported.
3. **Given** a run fails because of the change itself, or the cause cannot be classified, **When** the failure is
   detected, **Then** it is not retried automatically.
4. **Given** updates are waiting because a shared cause failed the batch, **When** that cause is fixed on `main`,
   **Then** the waiting updates are re-requested without anyone ticking the dashboard.
5. **Given** a shared failure has no fix yet, **When** the batch is evaluated, **Then** nothing is retried in a
   loop, and tracing the cause, accepting a risk or changing a hold stays with a person.

---

### User Story 6 - Repo-wide breakage shows on main first (Priority: P2)

A new security advisory lands on a dependency BELAY already uses, or an override is written with no upper bound. The
Engineer learns of it from `main`, before the routine window starts, not from a set of unrelated bot pull requests
all turning red.

**Why this priority**: a shared cause that first appears on bot pull requests makes every update look broken. BELAY
already heals the mechanical cases daily; this closes the remaining gaps.

**Independent Test**: with no bot pull request open, confirm that a newly applying advisory is visible on `main`
within a day with exactly one backlog item; that the repo-wide check has completed within the hour before a window;
and that a change adding an override with no upper bound cannot merge.

**Acceptance Scenarios**:

1. **Given** an advisory is published against a dependency in use, **When** the daily check on `main` next runs,
   **Then** it is detected within 1 day of publication, with no bot pull request needing to be open.
2. **Given** the daily security-heal job can fix it mechanically, **When** it runs, **Then** it does so as today.
3. **Given** an advisory the daily job cannot fix, **When** the job finishes, **Then** exactly one open backlog item
   exists for that advisory, and merges of unrelated work are not blocked by it.
4. **Given** the same advisory is found on a later day, **When** the job finishes, **Then** no duplicate item is
   filed.
5. **Given** the routine window is about to start, **When** it starts, **Then** the repo-wide check has completed on
   the current `main` within the hour before, and its result is known.
6. **Given** that pre-window check failed or could not run, **When** the window creates its pull requests, **Then**
   the window still proceeds, and the weekly report names the shared cause, or says the result was not available.
7. **Given** a change adds or edits a dependency override with no upper bound, **When** its checks run, **Then** a
   check fails before merge and names the override.
8. **Given** the existing overrides, **When** this feature is delivered, **Then** each has an upper bound or a
   written reason the check can read.
9. **Given** the tools the checksum guard covers, **When** they are compared with the tools whose checksums are
   refreshed automatically, **Then** the two lists are the same, and a check fails naming any tool in one list only.

---

### User Story 7 - A person's fix on a bot pull request survives and still merges (Priority: P2)

Some bot pull requests legitimately need a commit from a person, for example a base-image update that must also
delete an allowlist entry. That pull request is recognised as carrying non-bot work and is labelled. It is never
rebased or rebuilt automatically, so the commit cannot be discarded, and it still merges on its own once every check
on the newest commit has passed.

**Why this priority**: it protects work that is otherwise lost without notice, but it applies to a minority of bot
pull requests.

**Independent Test**: push a commit from a non-bot account to an eligible bot pull request and confirm it gains the
label; make it fall behind `main` and confirm no automatic rebase happens and the commit is still there; bring it up
to date by hand, let the checks pass, and confirm it merges automatically.

**Acceptance Scenarios**:

1. **Given** an eligible bot pull request, **When** an account other than the bot pushes a commit to its branch,
   **Then** the pull request carries a label marking it as carrying non-bot work.
2. **Given** a labelled pull request that has fallen behind or conflicts with `main`, **When** the automation runs,
   **Then** no automatic rebase, retry or other rebuild of the branch happens, the pushed commits remain, and the
   pull request is reported as needing a person.
3. **Given** a labelled pull request, **When** every required check on its newest commit has passed, **Then** it
   merges automatically under the same rules as any eligible bot pull request.
4. **Given** a labelled pull request whose branch no longer carries any non-bot commit, **When** the automation
   next runs, **Then** the label is removed.
5. **Given** a person removes the label by hand while the commits are still there, **When** the automation next
   runs, **Then** the label is added back.
6. **Given** a bot pull request with no non-bot commits, **When** it falls behind `main`, **Then** it is rebased
   automatically as today.

---

### User Story 8 - Only the right account's records count (Priority: P3)

Wherever the automation decides something from a record (a weekly health report, a CI failure digest, a record of an
automatic merge), it trusts that record only when the account whose job it is posted it. A record anyone else posts,
quotes or copies changes nothing, and the weekly report says that it was ignored.

**Why this priority**: the realistic risk is an accident, such as quoting a comment that carries a hidden record.
The repository is private, and a false record cannot merge a pull request that is not eligible and green.

**Independent Test**: as an account other than the one whose job it is, post a comment that carries a valid-looking
record. Run the automation and the weekly report, and confirm both behave as if the comment were not there and that
the report lists it as ignored.

**Acceptance Scenarios**:

1. **Given** a record posted by any account other than the one whose job it is, **When** the automation next runs,
   **Then** its decisions are the same as if the record did not exist.
2. **Given** a person quotes a genuine record in a reply, **When** the automation next runs, **Then** the quoted
   copy is ignored and the genuine record counts once.
3. **Given** a CI failure digest posted by another account, **When** the automation decides whether a failure was
   caused by the change, **Then** that digest earns no retry.
4. **Given** a weekly health report comment posted by another account, **When** the watchdog checks freshness,
   **Then** that comment does not count as a report.
5. **Given** one or more records were ignored because of who posted them, **When** the weekly report is produced,
   **Then** it shows how many and links each one; **and given** none were, **Then** it says so explicitly.
6. **Given** a failed run on `main` after an automatic merge and a "run passed" record posted by another account,
   **When** the automation next runs, **Then** automatic merging is stopped as it would be without that record.

---

### User Story 9 - Permanent, honest batch helpers (Priority: P3)

The steps of clearing a batch exist as permanent helpers in the repository: select waiting updates on the bot's
dashboard, merge a pull request when it is green, and wait for a run on `main` to finish. The automation uses them,
and the Engineer, working with the coding agent, can run them by hand. Each reports failure when it fails.

**Why this priority**: they are the building blocks of Stories 2 and 5, and their value arrives through those
stories.

**Independent Test**: run each helper against a case where it cannot do its job, and confirm it exits with a failure
and says why.

**Acceptance Scenarios**:

1. **Given** the merge helper is asked to merge and merges nothing, **When** it exits, **Then** it exits with a
   failure and states that nothing was merged.
2. **Given** the wait helper is waiting and the run fails, **When** it exits, **Then** it exits with a failure;
   **and given** the run passes, **Then** it exits with success.
3. **Given** a helper's wait runs out with nothing failed, **When** it exits, **Then** it reports a timeout,
   distinct from both success and failure.
4. **Given** a helper is interrupted and run again, **When** it finishes, **Then** nothing has been merged or
   selected twice.
5. **Given** the helpers, **When** the repository's tests run, **Then** each helper's success, failure and timeout
   outcomes are covered.

---

### User Story 10 - The weekly report tells the week's story (Priority: P3)

After the window, the Scrum Master or the Engineer reads the existing weekly health report and sees at once whether
the week's bot pull requests are failing for one shared reason, whether the waiting list is growing, what merged by
itself, and whether automatic merging is paused or stopped.

**Why this priority**: it is the cheapest change, and Story 6 removes the most damaging case. It still closes the
gap that lets a backlog build unnoticed.

**Independent Test**: in a week where all bot pull requests fail the same check, confirm the report says so and
names the check.

**Acceptance Scenarios**:

1. **Given** all or most of the week's bot pull requests fail the same check, **When** the report is published,
   **Then** it states that they share a failure and names the check.
2. **Given** updates are waiting, **When** the report is published, **Then** it shows how many and whether that
   number grew since the previous report.
3. **Given** pull requests merged automatically during the week, **When** the report is published, **Then** it lists
   them with the outcome of the run on `main` that followed each.
4. **Given** automatic merging is paused or stopped, **When** the report is published, **Then** it says so and for
   how long.
5. **Given** open bot pull requests carrying non-bot work, **When** the report is published, **Then** it lists them.
6. **Given** a healthy week, **When** the report is published, **Then** it is still short enough to read at a
   glance.

---

### User Story 11 - A base-image fix is not lost to a rebuild inside the cooling-off (Priority: P2)

*Amendment, 2026-12-20.* The Engineer relies on the base image's digest being refreshed by the bot, under the 3-day
cooling-off, without anyone stepping in. Today the bot only ever proposes the tag's **current** digest. When upstream
rebuilds the tag again before that digest is 3 days old, the clock restarts, and an older digest that has passed the
cooling-off is never proposed. If upstream keeps rebuilding faster than every 3 days, the pin is never refreshed, and
a fix it would carry waits for ever.

Measured in the first week: `node:26-bookworm` was rebuilt on 2026-12-17 18:21Z and again on 2026-12-19 17:39Z.
The 12-17 digest passed the cooling-off on 12-20 and was never proposed. A local scan showed it still carried the
`linux-libc-dev` CVE, and only the 12-19 digest fixed it. So for that CVE nothing older would have helped. But a
third rebuild before 12-22 17:40Z would have pushed the fix back another week, and nothing would have proposed the
12-19 digest once it was old enough.

**Why this priority**: it decides whether a base-image fix arrives at all when upstream rebuilds often. The owner
keeps the 3-day cooling-off (2026-12-18), so the answer is to propose the newest digest that has passed it, not to
skip it.

**Independent Test**: feed the bot a recorded history with two digests of one tag, pushed 2 days apart. At a time
when only the older one is 3 days old, confirm the bot proposes the older one. Once the newer one is 3 days old,
confirm it proposes that one.

**Acceptance Scenarios**:

1. **Given** a tag pinned by digest and two newer recorded digests D1 (pushed at T) and D2 (pushed at T + 2 days),
   **When** the bot runs at T + 3 days, **Then** it proposes D1.
2. **Given** the same history, **When** the bot runs at T + 5 days, **Then** it proposes D2.
3. **Given** no recorded digest that is both newer than the pin and at least 3 days old, **When** the bot runs,
   **Then** it proposes nothing for that image, and never a digest younger than the cooling-off.
4. **Given** a recorded digest older than the current pin, **When** the bot runs, **Then** it never proposes it: a
   re-pin only moves forward.
5. **Given** a proposed digest, **When** its pull request is built, **Then** it takes the existing re-pin path
   unchanged: the allowlist discharge, `image-scan / sweep` required, and the `pin-group` policy entry.
6. **Given** the recorder failed or missed runs during the week, **When** the weekly report is published, **Then** it
   says so. For each pinned base image it shows the pin's age, the newest recorded digest and the newest digest that
   has passed the cooling-off.

---

### Edge Cases

- A digest update has no release date and skips the cooling-off period: it is in the pin group and merges itself
  once every required check has passed, without having aged. The decision record (FR-006) states this.
- A base-image digest update leaves an image-scan allowlist entry unmatched: it does not merge itself until a person
  adds the deletion of that entry (FR-046). It then carries the non-bot-work label and merges once green.
- A patch or minor update turns out to change behaviour but passes every check: it reaches `main` and BELAY's
  consumers unread. It stays in history and is reverted like any merge, and the automatic stop applies if `main`
  goes red.
- A security fix requires a major version: it is a major and waits for the Engineer.
- An eligible pull request is green but automatic merging is stopped because `main` is red for an unrelated reason:
  it waits; nothing is merged onto a red `main`.
- `main` stays red for a long time: the weekly report keeps saying that automatic merging is stopped.
- A person pushes a commit to an eligible pull request: it merges only once the checks on the new commit have
  passed, and it carries the non-bot-work label.
- The advisory source is unreachable when the daily check runs: the run is reported as unable to check, not as a
  pass.
- The pre-window check is still running when the window opens: the weekly report says the result was not available.
- A week needs more than 5 routine pull requests: the cap applies to a normal week, and the report shows when it is
  exceeded and why.
- The lock-file refresh is last in the order and the window's budget runs out before it: the weekly health check
  reports it as not delivered, as today.
- A failure cannot be told apart as caused by the change or not: it is treated as caused by the change.
- Someone sets two roles to the same account: the configuration check fails before any merge.
- A bot pull request is closed by hand: as today, the bot reads it as rejected; nothing in this feature reopens it.
- A Spec Kit update, or any update that waits on the dashboard for approval: approval still comes first, whatever
  its kind.
- An automatic merge happens but its record cannot be written: the merge is not repeated, the missing record is
  reported, and automatic merging does not continue as if the outcome were known.

## Requirements *(mandatory)*

### Functional Requirements

**The written policy (Story 1)**

- **FR-001**: A written, reviewed policy MUST state which update pull requests may merge automatically. Initially
  these are: the pin group (versioned tool pins, workflow action pins and image digest pins), the patch and minor
  group, the lock-file refresh, patch or minor security fixes, and the daily security-heal fix.
- **FR-002**: Major upgrades, updates waiting for dashboard approval, updates under a hold, and any pull request the
  policy does not name MUST never merge automatically.
- **FR-003**: An eligible pull request MUST merge automatically only when every required check has passed on its
  latest commit. A failed, pending, skipped or missing required check MUST prevent the merge. No required check is
  removed or relaxed for it.
- **FR-004**: A pull request that changes the policy itself MUST never merge automatically.
- **FR-005**: The existing guard on the automatic-merge boundary MUST be changed to assert the new policy and MUST
  still fail when merging spreads beyond it. It MUST NOT be deleted.
- **FR-006**: A decision record MUST state the new policy, the reason it is acceptable for a repository whose merges
  are releases to its consumers, that digest pins merge without a cooling-off period, and what it supersedes in
  ADR-0007.
- **FR-046**: A base-image digest update that leaves an image-scan allowlist entry unmatched MUST NOT merge
  automatically. It MUST become eligible again once the entry is deleted in the same pull request and every required
  check has passed on the new commit.

**Pause and stop (Story 2)**

- **FR-007**: A person MUST be able to pause and to resume automatic merging with one action each. Pausing MUST NOT
  affect merges a person makes by hand.
- **FR-008**: When the run on `main` that follows an automatic merge fails, further automatic merges MUST stop until
  a run on `main` has passed again, and the failure MUST be reported.
- **FR-009**: An eligible pull request that goes green while the run on `main` for the previous automatic merge is in
  progress MUST wait for that run's outcome.
- **FR-010**: Whether automatic merging is running, paused or stopped, and why, MUST be visible without reading a
  log.

**Identity (Story 3)**

- **FR-011**: A pull request MUST be eligible for automatic merging only when it is authored by the dependency bot
  account named in the settings and carries the bot's footer. A pull request authored by any other account,
  including the owner, MUST NOT merge automatically, whatever it looks like. The security-heal fix is eligible on
  the same terms under the account named for it.
- **FR-012**: Each account that has a job in dependency updates MUST be named in exactly one place as a setting.
  Changing one MUST need no other change.
- **FR-013**: A configuration in which the account that proposes updates and the account that merges them are the
  same MUST be rejected by an automated check.
- **FR-014**: The dependency bot account MUST keep its present restrictions: write access to this repository only,
  the permissions the bot's work needs and no more, and no ability to push to `main`.

**Grouping and order (Story 4)**

- **FR-015**: Pin updates MUST be raised together as one pull request per window, and routine patch and minor
  updates together as one pull request per window. The existing lockstep groups MUST keep moving as one pull request
  each.
- **FR-016**: Security fixes and major upgrades MUST remain separate from those groups and MUST NOT be delayed by
  them.
- **FR-017**: A normal window MUST create at most 5 routine pull requests, not counting security fixes and major
  upgrades. The intended merge order MUST place the lock-file refresh last, and the cap and the order MUST be
  written down in one place that the Engineer, the helpers and automatic merging use. The weekly health check MUST
  keep reporting a lock-file refresh that did not arrive in the window.
- **FR-018**: Every pull request MUST keep running the full set of checks it runs today. This feature MUST NOT reduce
  what any pull request runs before merge.

**Self-recovery (Story 5)**

- **FR-019**: A failed run whose failure was not caused by the change MUST be retried automatically, once. After
  that the pull request MUST stay red and be reported. A failure that cannot be classified MUST be treated as caused
  by the change.
- **FR-020**: Once a shared cause is fixed on `main`, the updates left waiting MUST be re-requested without anyone
  selecting them on the dashboard.
- **FR-021**: Tracing a shared failure, accepting a risk and changing a hold MUST remain actions a person takes.

**Breakage visible on main (Story 6)**

- **FR-022**: A daily check on `main` MUST detect advisories newly applying to dependencies in use within 1 day,
  without depending on any bot pull request being open. The existing security-heal job keeps fixing what is
  mechanical.
- **FR-023**: An advisory the daily job cannot fix MUST result in exactly one open backlog item for that advisory,
  and MUST NOT block merges of unrelated work. "Unable to check" MUST be reported as distinct from a pass.
- **FR-024**: The repo-wide check MUST complete on the current `main` within 1 hour before each routine window. If
  it fails or cannot run, the window MUST still proceed, and the weekly report MUST name the shared cause or say the
  result was not available.
- **FR-025**: A check MUST fail before merge when a dependency override has no upper bound, naming the override.
  Every existing override MUST have an upper bound or a written reason the check can read.
- **FR-026**: A check MUST fail, naming the tool, when a tool is covered by the checksum guard but not by the
  automatic checksum refresh, or the reverse.

**A person's fix on a bot pull request (Story 7)**

- **FR-027**: The automation MUST recognise a bot pull request whose branch carries one or more commits not made by
  the dependency bot account, and MUST mark it with a label. The label MUST follow the branch's current state:
  added when such commits are present, removed when none remain, and restored if removed by hand while they are
  present.
- **FR-028**: A labelled pull request MUST NOT be rebased, retried or otherwise rebuilt automatically. When it falls
  behind or conflicts, it MUST be reported and left to a person.
- **FR-029**: A labelled pull request MUST still merge automatically once every required check on its newest commit
  has passed, under the same eligibility rules as any bot pull request.
- **FR-030**: A bot pull request with no non-bot commits MUST keep today's automatic rebase.

**Records trusted by author (Story 8)**

- **FR-031**: Wherever the automation decides from a record (a weekly health report, a CI failure digest, a record
  of an automatic merge or of the run that followed it), it MUST use only records posted by the account whose job it
  is, and MUST ignore every other comment, including one that quotes or copies a genuine record.
- **FR-032**: BELAY MUST keep one record of each automatic merge and of the outcome of the run on `main` that
  followed it, posted by the account that merges, where the Engineer and the Scrum Master can see it. The stop rule
  (FR-008) and the weekly report (FR-039) MUST read that record. When a record cannot be written, that MUST be
  reported, and automatic merging MUST NOT continue as if the outcome were known.
- **FR-033**: The weekly report MUST show how many records were ignored because of who posted them, link each one,
  and say explicitly when there were none.

**Batch helpers (Story 9)**

- **FR-034**: The repository MUST provide permanent helpers to select waiting updates on the bot's dashboard, to
  merge a pull request once its required checks pass, and to wait for a run on `main` to finish, usable both by the
  automation and by a person.
- **FR-035**: Each helper MUST exit with a failure when it did not achieve its outcome, MUST distinguish a timeout
  from a failure, MUST say which occurred, and MUST be safe to run again after an interruption.
- **FR-036**: Each helper's success, failure and timeout outcomes MUST be covered by automated tests.

**Weekly visibility (Story 10)**

- **FR-037**: The weekly health report MUST state when the week's bot pull requests share a failing check, and name
  it.
- **FR-038**: The report MUST show how many updates are waiting and whether that number grew since the previous
  report.
- **FR-039**: The report MUST list the week's automatic merges with the outcome of the run on `main` that followed
  each, MUST say whether automatic merging is paused or stopped, and MUST list open bot pull requests carrying
  non-bot work.
- **FR-040**: A healthy week's report MUST stay brief, and the existing watchdog on the report's freshness MUST keep
  working.

**Throughout**

- **FR-041**: No change in this feature may weaken an existing security gate, and no existing guard test may be
  deleted; each that held an old premise MUST be changed to assert the new one.
- **FR-042**: Each of FR-002, FR-003, FR-004, FR-008, FR-011, FR-013, FR-019, FR-025, FR-026, FR-027, FR-028,
  FR-029, FR-031, FR-032 and FR-046 MUST be proven by an automated test.
- **FR-043**: The dependency bot's operating guide and its wiki summary MUST describe the policy, pause and stop,
  the accounts and their jobs, the record of automatic merges, the non-bot-work label, the merge order and the
  weekly triage step, updated in the same change. The guide's present rule "never push to a bot branch" MUST be
  reconciled with Story 7.
- **FR-044**: Anything that needs the owner (creating an account, issuing or storing a credential, changing branch
  protection) MUST be done by the owner; the engineering work MUST stop and ask at those steps.
- **FR-045**: Delivery MUST include a live routine window under the new rules, confirmed by pull requests actually
  merging, not by a green dry run.

**Matured base-image digests (Story 11, amendment 2026-12-20)**

- **FR-047**: For every image pinned by tag and digest, each bot run MUST record the tag's current digest and the
  time the registry says it was pushed. Recording is append-only: a recorded digest's entry is never changed.
- **FR-048**: A digest's age MUST be measured from the registry's push time. When the registry gives none, it is
  measured from the first time the recorder saw the digest, which is never earlier than the push.
- **FR-049**: The bot MUST propose, for each such pin, the newest recorded digest that is newer than the pin and at
  least as old as the cooling-off (3 days). The cooling-off itself is unchanged.
- **FR-050**: The bot MUST NOT propose a digest older than the current pin, or one the registry no longer serves.
- **FR-051**: A proposal made this way MUST take the existing re-pin path: the allowlist discharge (FR-046), the
  sweep as a required check, and the policy entry that admits digest updates. It adds no merge rule.
- **FR-052**: The record MUST be written only by the bot's own run, and readable by it during the run. Entries from
  anyone else MUST be ignored, as the ledger does with records (FR-031).
- **FR-053**: A recorder failure MUST NOT stop the bot run. It MUST be reported in the run's log and in the weekly
  report.
- **FR-054**: The configuration gate MUST cover the new mechanism. Every image pinned by tag and digest is either
  served from the record or explicitly excluded, so no pin silently falls back to "current digest only".
- **FR-055**: FR-049, FR-050 and FR-052 MUST be proven by an automated test. Before delivery, a dry run of the bot
  against a recorded history MUST show scenarios 1 to 4.

**Fixes from the 2026-12-23 window (amendment 2026-12-24, items #173 to #176)**

- **FR-056**: A routine window MUST create at most `routineCap` routine pull requests in total, however many bot runs
  fall inside it, including the runs the controller starts. The configuration gate MUST refuse a configuration whose
  hourly budget, over all the clock hours the window spans, allows more (item #174).
- **FR-057**: The bot MUST NOT propose a version of a checksum-paired tool before that version's checksum is
  published. The configuration gate MUST refuse a checksum-paired tool whose versions come from a source that lists
  unreleased versions, such as git tags (item #173).
- **FR-058**: The weekly report's routine count MUST be every pull request the bot opened in the window, merged or not,
  except security fixes, because each one spends the window's budget, including an update no policy entry names. It
  MUST count only pull requests whose author is the bot. A count over the cap MUST be a finding (item #175).
- **FR-059**: When the report runs while pull requests the window opened are still open and not blocked, it MUST say
  the window is still draining and name them, instead of presenting that state as final (item #176).

### Key Entities

- **Auto-merge policy**: the written, reviewed statement of which update pull requests may merge without a person.
  Changed only through a pull request a person merges.
- **Pin group**: the week's updates to versioned tool pins, workflow action pins and image digest pins, raised as
  one pull request.
- **Routine update**: a patch or minor dependency update, a pin update, or the lock-file refresh. Excludes security
  fixes and major upgrades.
- **Routine window**: BELAY's weekly bot run (Wednesday), which creates the weekly batch.
- **Weekly batch**: the routine update pull requests one window creates (at most 5 in a normal week), with their
  written merge order, lock-file refresh last.
- **Merging state**: running, paused (by a person) or stopped (because `main` failed after an automatic merge), with
  its reason and since when.
- **Automatic merge record**: what merged automatically, when, and the outcome of the run on `main` that followed.
  It counts only when the account that merges posted it.
- **Dependency bot account**: the account that proposes updates. Restricted, and unable to push to `main`.
- **Automatic-merge account**: the account that decides and merges, and the only author whose automatic merge
  records count. Never the same account as the dependency bot.
- **Account settings**: the one place each account with a job in dependency updates is named.
- **Record**: a comment or status the automation decides from; it counts only when the account whose job it is
  posted it.
- **Ignored record**: a record posted by another account; it has no effect and is listed in the weekly report.
- **Bot pull request carrying non-bot work**: a bot pull request whose branch has at least one commit not made by the
  bot account; it carries the non-bot-work label.
- **Override**: a rule that forces a transitive dependency into a version range; has a lower bound and, after this
  feature, an upper bound.
- **Checksum-guarded tool**: a tool downloaded at a pinned version and verified against a recorded checksum.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: In a normal week, every eligible pull request whose checks pass is merged with zero Engineer actions.
- **SC-002**: No major upgrade, no pull request with a failed or missing required check, no pull request that
  changes the policy, and no pull request authored by an account other than the dependency bot is ever merged
  automatically.
- **SC-003**: Automatic merging can be paused, and resumed, with one action each; while paused, zero pull requests
  merge automatically.
- **SC-004**: After a failed run on `main` that follows an automatic merge, zero further automatic merges happen
  until `main` has passed again.
- **SC-005**: A normal window creates at most 5 routine pull requests, not counting security fixes and majors, and
  the lock-file refresh merges last with no other routine pull request rebased because of it.
- **SC-006**: A normal week needs zero hand merges, zero hand-ticked dashboard entries and zero hand-started bot
  runs.
- **SC-007**: Each routine window starts with a repo-wide check result less than 1 hour old.
- **SC-008**: A newly applying advisory is detected on `main` within 1 day with no bot pull request open, and one
  that cannot be fixed mechanically has exactly one backlog item.
- **SC-009**: An override without an upper bound fails a check before it can merge.
- **SC-010**: The set of tools the checksum guard covers and the set refreshed automatically are identical.
- **SC-011**: No commit a person pushes to a bot pull request is ever discarded by an automatic rebase, and such a
  pull request merges without further human action once its checks pass.
- **SC-012**: A record posted by any account other than the one whose job it is changes nothing the automation
  does, and appears, linked, in the weekly report covering the week it was ignored.
- **SC-013**: A helper that merges nothing, or that sees a failed run, exits with a failure.
- **SC-014**: The weekly report names a shared failing check, the waiting count and its trend, the week's automatic
  merges, and the merging state, in every week where each applies.
- **SC-015**: Renaming any one account takes a change to one setting and, where it applies, one secret.
- **SC-016**: No existing guard test is deleted.
- **SC-017**: 100% of automatic merges have a record showing the merge and the outcome of the run on `main` that
  followed.
- **SC-018**: No base-image digest update merges automatically while it leaves an image-scan allowlist entry
  unmatched.
- **SC-019**: With upstream rebuilding a tag every 2 days, a digest that has passed the 3-day cooling-off and is
  newer than the pin is proposed in the next window. *Amendment, 2026-12-20.*
- **SC-020**: No digest younger than the cooling-off, or older than the pin, is ever proposed.
- **SC-021**: A window creates at most 5 routine pull requests, counted by the report's routine line, which counts
  the window's pull requests whether or not they have merged.
- **SC-022**: No checksum-paired tool's update fails its checksum refresh because its version was not yet published.
- **Done when**: SC-001 to SC-018 hold (SC-019 and SC-020 for the 2026-12-20 amendment), and the first routine window after delivery is cleared the same day with
  zero hand merges, zero dashboard ticks and zero hand-started bot runs.

## Assumptions

- **Parity means the same rules and outcomes as MCM after features 117 and 118**, wherever they apply to BELAY,
  including a record of each automatic merge (FR-032). How BELAY reaches them is for planning. BELAY merges through
  the forge's own automatic merge today; whether that stays is a planning decision, bounded by FR-008, FR-009 and
  FR-032.
- **The people involved** are the Engineer (working with the coding agent), who handles what needs judgement, and
  the Scrum Master, who watches whether the queue is healthy.
- **"Same day"** means the calendar day the routine window creates the batch, in the repository owner's time zone.
  BELAY's window is on Wednesday and its schedules are in UTC.
- **"Normal week"** means a week with no outstanding backlog from earlier failed windows and no shared failure. The
  first window after delivery may exceed the cap while any existing backlog clears.
- **The routine window's timing is kept.** This feature does not change when routine updates are created, the
  cooling-off periods, or the security channel's cadence. It does change the window's cap (from 4 to 5) and its
  order (lock files first becomes lock-file refresh last).
- **BELAY has no deploy.** Where MCM stops automatic merging after a failed production deploy, BELAY stops after a
  failed run on `main` (FR-008).
- **The daily security-heal job stays** and keeps merging its own fix. It already reports what it cannot fix in one
  place; FR-023 asks for one item per advisory. Whether that is a change or already true is established in planning.
- **Checksum refresh already covers all three guarded tools on BELAY.** FR-026 guards that this stays true; it is not
  expected to need new coverage.
- **A separate automatic-merge account is needed**, because FR-032's records count only from the account that
  merges and FR-013 forbids it being the dependency bot. BELAY has a dedicated bot account and a CI digest
  credential today; whether a suitable merging account already exists is confirmed in planning, and creating one is
  an owner step (FR-044).
- **How an unmatched allowlist entry is detected before merge is for planning.** Today it is a signal a person acts
  on; FR-046 requires that it prevents the automatic merge.
- **Any commit not made by the dependency bot account counts as non-bot work**, including one from a coding-agent
  session that signs as the owner.
- **How a failure is classified as "not caused by the change" is for planning.** The requirement is that anything
  unclassified is not retried.
- **MCM's scripts are the reuse source**, following BELAY's porting preference: reuse them, changing only what
  removes MCM-specific coupling (production deploys, mobile flows), and carry measured fixes in both directions.
  That is an input to planning, not a requirement.
- **Defaults chosen here, not stated by the owner**: the pre-window check completes within 1 hour before the window;
  a failed pre-window check does not hold the window back; a failure not caused by the change is retried once.
- **The repository is private and only collaborators can comment.** The identity rules remove accidents and
  ambiguity; they are not a defence against a collaborator acting in bad faith.
- **Proposal #86 (self-healing dependency bot) and its draft spec 015 are not changed here.** They overlap this
  feature on which kinds merge themselves, and they say digest and action pins never merge without the maintainer;
  this feature's policy is the one in force once delivered, and #86 is to be revised afterwards to cover only what
  remains.
- **The record's storage, and how the bot reads it, are for planning** (research R19). If either needs a new
  credential, service account or top-level folder, that is a structural decision and needs an ADR first. A record kept
  where the bot's existing token already writes, read through a custom datasource in the bot's own configuration,
  needs neither.
- **Story 11 protects the 2026-12-23 window only if it records the 12-19 digest first.** It only knows digests recorded
  after it starts. Once that digest is recorded, a further upstream rebuild no longer delays its proposal, which can
  come from about 2026-12-22 17:40Z.
- **Out of scope**:
  - skipping or shortening the cooling-off for a security fix (the owner kept 3 days on 2026-12-18);
  - an automated agent that fixes or diagnoses red bot pull requests (proposal #86);
  - BELAY running or supplying this capability for MCM or any other repository; MCM keeps its own copy for now;
  - proposal #86's 6:00 AM finish target, and draining every eligible update each window;
  - a second runner, or changing the dependency tool;
  - automatic merging of major upgrades, or of anything that is not a dependency update pull request;
  - MCM's model-dependent mobile assistant flows and production deploy handling, which have no BELAY equivalent;
  - defending against a collaborator with write access who deliberately imitates the bot.
