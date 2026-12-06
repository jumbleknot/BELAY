# Porting the AI-PDLC, part 2: adopting the workflow in a repository

**Audience:** the team that will make a repository accept proposals and specs through the AI-PDLC workflow, once the core tooling exists in their ecosystem.
**Companion:** part 1, [The core intake and workflow tools](pdlc-core-tools.md), which defines the contracts (C-), workflow requirements (W-, T-) and checks (V-) referred to here.
**Source of truth:** how the MovieCollectionManager (MCM) repository adopted the workflow from this repository (BELAY, the tooling), as of early December 2026. MCM is the worked example throughout.

This document states what an adopting repository must deliver, the decisions it owns, and how to confirm the adoption. It focuses on requirements and approach, and assumes no particular tracker, source host, assistant or CI product, only spec-driven development with GitHub Spec Kit. The decisions a port must make for its own products are in part 1, section 10; section 10 below adds the ones specific to an adopter.

---

## 1. What adoption means

Adoption is opt-in per repository. Before it, the repository is unaffected and the desktop tooling simply declines to work with it. After it:

- a proposal can be filed for the repository, through the tracker's form or from the desktop assistant;
- one tracker item follows each proposed feature from draft to merge, showing one stage at a time;
- engineers find ready proposals and approved specs in the ready listing, with the branch to check out;
- the item closes on its own when the whole feature merges.

Three rules shape every adoption:

1. **The desktop tool server is optional.** Everything the repository gains must work with the server stopped: a proposal filed through the form, specified in the IDE, planned, built and closed on merge. Nothing in the repository may call, require or check for the server, and a guard test proves it.
2. **Work that is not a proposal is unchanged.** Filing an ordinary item, listing ready work, and running the spec-driven flow for a feature with no proposal behave exactly as before. No item is touched and no extra task appears.
3. **The adopter keeps its own rules where they are its own.** The contracts are shared; credentials, output, test counting and CI layout belong to the repository.

---

## 2. Roles in an adoption

| Role | Does |
| --- | --- |
| Tooling team | Owns the master contracts, the shared libraries, the tool server and the hand-off guide. Fixes tooling defects the adoption exposes. |
| Repository maintainers | Deliver the adoption as a normal spec-driven feature in their own repository, and own every decision in section 5. |
| Operator | Installs the desktop tooling, runs the one-time tracker setup after the merge, and runs the confirmation. |
| Product Owner or Analyst | Files the confirmation proposal and approves its spec. |

In the worked example one person played all four, which hid nothing technical but did mean hand-offs between people were never exercised. Expect to find wording and permission gaps the first time different people fill these roles.

---

## 3. Prerequisites

Before starting in the repository:

1. **The core contracts are final** in the tooling repository: the proposal form, the stage values, the transition table and the stage-trace grammar.
2. **The full loop has been proven on the tooling repository itself.** The tooling repository is its own first adopter, so the hand-off guide describes steps that are known to work.
3. **The default branch is protected** against direct pushes. The desktop route relies on the source host to refuse a publish to it. The setup check reports protected, not protected or unknown.
4. **Spec Kit is initialised** at a version the desktop route supports. Without it, proposals still work; only spec writing from the desktop is refused.
5. **The repository has a backlog tool** the IDE assistant drives, with a ready listing, a known set of type and status values, and a refusal for unknown values. Adoption extends it; it does not introduce it.
6. **The repository has a guard for its local Spec Kit changes**, so hooks and edits that an upgrade drops fail a check. Adoption adds several such changes.

---

## 4. What the repository must deliver

The worked example ran this as one spec-driven feature in the adopter, started from a short requirements document supplied by the tooling team, and delivered in this order. Each item names the part 1 contract it implements.

### 4.1 The proposal form

- **A-01** The repository offers the proposal form beside its existing item form, which is unchanged. The proposal form is an exact copy of the master. (C-03, C-05)
- **A-02** A guard fails when the copy differs from the master by a single byte. Form validation checks both forms.
- **A-03** The form takes effect only once it is on the default branch, so the setup check passes only after the adoption merges.

### 4.2 The stage and type values

- **A-04** The backlog tool's value set gains the proposal type and the stage values: draft, spec in progress, ready to plan, in engineering and merged. (Ready reuses the existing "needs a spec" status, which was already the documented bridge into spec-driven work.)
- **A-05** An unknown value in a filter or a write is still refused locally, so an unknown name never returns the unfiltered list.
- **A-06** Value setup stays create-only: it creates what is missing and never edits an existing value. The setup check compares names only, so colours and descriptions are the repository's own.
- **A-07** A deliberate difference from the master is pinned by a test, so it reads as a decision and not as drift. (The worked example kept its own colour and description for the "owned by automation" value.)
- **A-08** After the adoption merges, the operator runs value setup once.

### 4.3 The ready listing

- **A-09** Implements W-01 to W-05: ready proposals with their pick-up line; ready-to-plan specs with branch and spec folder; drafts, specs in progress, items in engineering and automation-owned items hidden with a count and reason each.
- **A-10** For a backlog with no proposals, the output is identical to before the adoption.

### 4.4 The stage verb and the hooks

- **A-11** The backlog tool gains a stage verb that implements C-07 to C-14, built on the shared stage library rather than ported by hand. The repository supplies only its tracker access (the small port in W-07), its working-copy checks, its output and its exit codes.
- **A-12** The trace grammar and transition table are tested against the tooling team's fixtures, copied unchanged.
- **A-13** A mandatory hook after the specify step and a mandatory hook after the plan step run the stage verb. Both read the proposal number from the spec's Input line, and both do nothing, and say so, when the line names no proposal.
- **A-14** **The stage hook's name follows the naming rule** (`speckit.<the repository's extension id>.spec-stage`). The name is part of the contract: the desktop route recognises a stage hook only by it. No other mandatory hook may sit at the specify or clarify points; other work there must be optional or moved.
- **A-15** A hook that cannot record the stage never blocks the Spec Kit command. It prints a "stage not recorded" warning with the reason and the exact command to re-run. It stops only when the Input line names two different proposals, and then asks which.
- **A-16** A mandatory hook before the plan step resolves the feature folder from the branch (W-10), so a branch published from the desktop plans without a fix-up. Any committed copy of Spec Kit's local planning state is untracked.
- **A-17** Every new hook is registered in the repository's Spec Kit guard.

### 4.5 The Input-line rule in every specify entry point

- **A-18** Each specify entry point the repository uses carries the rule in C-16: when the description starts with `Proposal #<n>: <title>`, that first line alone becomes the spec's Input line, and the rest is used to write the spec but never copied into it.
- **A-19** The worked example has two entry points, one for each IDE assistant its Spec Kit is set up for, and applied the rule to both.
- **A-20** The rule is a registered local edit under one fixed, recognisable heading, so the guard fails if an upgrade removes it.
- **A-21** The rule's wording must not contain the template's literal placeholder. One assistant replaces every literal placeholder with the whole description when it loads the instruction, which turned the first wording into nonsense.
- **A-22** Whether the assistant follows the rule is model behaviour. It is verified by one recorded manual pick-up, not by a test that gates merges. The gating test covers only the rule's presence.

### 4.6 Close on merge

- **A-23** A CI job on every push to the default branch implements W-13 to W-20 with the title-marker rule in C-19 and C-20.
- **A-24** The repository's pull-request tool refuses an unmarked title on a branch whose spec names a proposal (C-21).
- **A-25** The spec is found by the shared branch-to-spec rule (C-22, C-23), so every branch of a feature shipped in several pull requests reaches the one spec.
- **A-26** The job uses CI's own run credential first, and a fallback credential with tracker write only when the first is refused. Measure once which is needed.

### 4.7 The test counts and suite outcomes (optional module)

- **A-27** The repository names its own counting rule for every kind of test it has, and implements it in its own counter (section 5.1). The closing comment's created count comes from that counter.
- **A-28** Each CI job that runs tests posts its own outcomes from the run it already makes, as its last-but-one step, and never fails its job doing so. No test run is added, repeated or re-selected. (T-02 to T-05)
- **A-29** The tasks template gains the two count tasks, emitted only for a feature whose spec names a proposal. (T-06)

### 4.8 Keeping the copies verifiable

- **A-30** The shared libraries and fixtures are copied byte for byte to the same paths as in the tooling repository. They are never edited locally: a needed change is requested from the tooling team.
- **A-31** Where the copies came from, and at which version of the tooling, is recorded in one provenance note, not inside the files.
- **A-32** The repository keeps a copy of the published fingerprint list and a local check that fails, naming the file, when any copy is missing or differs. This gives the same answer as the desktop setup check without needing the desktop tooling.

### 4.9 Documentation, tests and independence

- **A-33** The repository's backlog runbook describes the stages, the form, both pick-ups, close on merge and the counts. Its lifecycle page says where the proposal stage now lives. Derived summaries are refreshed in the same change.
- **A-34** The backlog skill for the IDE assistant explains the stages, how to pick up a ready proposal, how to pick up a ready-to-plan spec, and close on merge.
- **A-35** Tests cover the values, the ready listing, the stage verb, the trace, the close on merge and the outcomes.
- **A-36** A guard test proves that nothing in the repository refers to the desktop tool server.

---

## 5. Decisions the adopter owns

### 5.1 The test-counting rule

The tooling repository's counter recognises one kind of test. A kind it does not recognise counts as zero, so the created count would be silently low. Before adopting the counts, name the rule for each kind of test the repository has.

The worked example defined a rule for each of its eight kinds. The principles carry over even where the frameworks differ:

- one declaration counts one, whatever a table or parameter list expands it to;
- skipped, todo and focused forms count;
- grouping constructs, steps and setup hooks never count;
- helper files that are not tests are excluded by a stated naming rule;
- every existing counter output keeps its meaning, per-kind counts are added beside the total, and the measurement log records the method change.

The count is taken from repository history at the merge commit and its first parent. It runs no test.

### 5.2 Which CI jobs report outcomes, and how

Decide per job where its outcomes come from: the test runner's built-in report where it has one, otherwise the step log CI already writes. The worked example's decisions:

- every job that runs tests is in scope, across all its CI pipelines;
- a blocking tier and a non-blocking tier of the same suite are reported in separate rows, and a non-blocking failure is never added to the blocking tier's failures;
- a job that runs only affected projects, and so runs nothing on the default branch, reports "not run on the default branch: tested in the pull request's checks";
- retries count once, by the final attempt, with a flaky marker;
- the list of reported targets lives in one configuration file, guarded against the CI steps.

### 5.3 How a feature in several pull requests closes

The contract is fixed: only a `[Full Feature]` merge closes. The adopter decides what makes a pull request "full". The worked example's pull-request tool refuses to open a `[Full Feature]` pull request while the spec's task list has an unchecked task that must be done first, naming it. The task that opens the pull request, and tasks marked as after-merge, are exempt.

### 5.4 Branch naming and feature numbering

Spec Kit numbers a new feature from the last part of existing branch names. A repository that names work-item branches `<type>/<item>-<slug>` gets item numbers read as feature numbers, in the IDE and through the desktop route alike. Choose one:

- keep such branches off numbers;
- configure a branch prefix for feature branches in Spec Kit's git settings;
- patch Spec Kit's branch script to ignore such branches, register the patch in the Spec Kit guard, and declare it so the setup check stops warning. The worked example did this.

### 5.5 Delivery in more than one pull request

The worked example delivered its adoption as two pull requests under one spec: everything except outcome reporting in its application pipeline, then that reporting on its own. The reason was diagnostic: a failure in the application pipeline would never be ambiguous. The adoption therefore used the partial and full markers on itself.

### 5.6 What the hooks do on failure

The contract only requires that hooks do not silently skip. The worked example chose "finish and warn" over "stop" for every failure except an ambiguous proposal number, because a tracker outage should not block specification or planning.

---

## 6. One-time steps after the merge

1. Run the backlog tool's value setup once, so the new stage and type values exist in the tracker. Use the dry run first.
2. Confirm both forms are in effect on the default branch.
3. Install or update the desktop tooling to the version the adoption was built against.

---

## 7. Confirming the adoption

Run every step. Steps 1 to 6 use the desktop tooling. Step 7 repeats the flow without it, and is the proof of the first rule in section 1.

1. **Setup check, from the desktop assistant:** the repository is ready; the default branch is protected; warnings are empty or each is understood; every copied contract file is in step. **Spec Kit check:** supported.
2. **File a proposal** into the repository from the desktop assistant and confirm it as ready.
3. **Start its spec, clarify it and approve it.** The item shows spec in progress, then ready to plan with a link to the spec folder on the published branch.
4. **In the IDE**, the ready listing names the branch. Check it out in a fresh working copy and run the plan step with no other action. The item moves to in engineering.
5. **Finish and merge the feature.** If it ships in parts, confirm the earlier merge posts "partly merged" and leaves the item open.
6. **Check the item's history:** each stage in turn, never two at once, closed only when the full merge landed. If the counts module is adopted: the created count equals the counter run by hand at the merge commit and its parent, each outcomes comment matches that job's own test log, and CI ran the tests once.
7. **Repeat steps 2 to 6 with the tool server stopped**, filing the proposal through the tracker's form and running the specify step in the IDE. The flow works end to end, and no step fails, warns or skips because the server is missing.

Also confirm, once:

- a feature with no proposal touches no item and gets no count tasks;
- the ready listing on a backlog with no proposals is identical to before;
- re-running the close on merge for a processed merge posts nothing twice;
- no merge was blocked, delayed or turned red by the close on merge or by outcome reporting.

---

## 8. Keeping in step

- **The form.** When the master form changes, the setup check reports the repository's copy as out of step. The copy is refreshed by hand in a pull request.
- **The values.** A new value appears as missing in the setup check.
- **The shared libraries and fixtures.** The setup check and the local check both name each copy that is missing or out of step. The fix is always a byte-for-byte copy of the current master, in one pull request, with the provenance note updated.
- **Version by version.** Each tooling release that changes a shared file puts every adopter out of step until it copies again. The worked example needed two such catch-up features within days of each other. Plan for this as routine work, and batch tooling changes where possible.
- **Local rules that differ.** Where the adopter's rule and the tooling's differ, record it as deliberate and tell the tooling team. In the worked example the adopter's rule (an unmarked title stays partial) was the better one, and the tooling adopted it.
- **Retire local workarounds.** The adopter wrapped the shared stage library to finish an interrupted move, asked for the behaviour upstream, and deleted its wrapper once the library did it. A workaround should be written to be deleted.

---

## 9. Traps the worked example hit

| Trap | What happened | How to avoid it |
| --- | --- | --- |
| The stage hook's name | The hook was named after the repository, the hand-off guide had not said the name mattered, and the desktop route refused every proposal | Follow the naming rule in A-14 from the start |
| Item branches read as feature numbers | A branch named for work item 1129 made Spec Kit propose feature 1130 | Decide section 5.4 before the first spec |
| Committed planning state | A committed copy of Spec Kit's local state pointed every new branch at the previous feature | Untrack it; resolve the folder from the branch first |
| Hooks dropped by tooling | Adding a Spec Kit extension rewrote the hook configuration and dropped hand-added hooks | Register every hook in the Spec Kit guard |
| Ignore rules | Common ignore patterns silently kept copied files out of version control, and CI then failed on missing files | Check every copied path against the ignore rules before committing |
| Report folders | A test runner exited with an error when the folder for its results report did not exist | Create report folders first, or write to an existing temporary folder |
| The literal placeholder | An instruction that named the template placeholder was rewritten by the assistant's loader | Describe the Input line in words (A-21) |
| The second pull request | A second branch of the same feature matched no spec folder and its merge was skipped silently | Use the shared branch-to-spec rule (A-25) |
| Zero versus not run | A job that ran nothing on the default branch would have reported zero tests | Report "not run" with the reason (5.2) |

---

## 10. Open decisions for an adopter

These add to part 1, section 10. They are the questions each adopting repository answers for its own setup.

| Area | Requirement that must hold | Open question |
| --- | --- | --- |
| Where the form lives | A person can file a structurally identical proposal without the assistant (A-01) | Is the form a file each repository copies, or one shared definition in the tracker? If shared, what does a per-repository adoption still need to deliver for it? |
| Value setup | The stage and type values exist before the first proposal (A-08) | Are the tracker's states and fields defined per repository or centrally? If centrally, value setup is done once by an administrator, not per adoption. |
| Repository to tracker | Each repository's proposals are addressable on their own (part 1, G-01) | If the tracker is a separate system, how is the repository mapped to its project there, and where is that recorded? |
| Backlog tool | The IDE assistant has a ready listing and a stage verb (A-09, A-11) | Does the repository already have one to extend, or is it supplied by the core port? |
| Tracker access port | The shared stage library is driven through six small functions (part 1, W-07) | Do the tracker's operations fit that port, or does a tracker with one stage field need a single "set stage" function instead of remove and add? |
| Specify entry points | The Input-line rule holds in every entry point (A-18) | Which IDE assistants does the repository's Spec Kit serve, and does each have its own copy of the specify prompt? |
| Hook execution | Stage hooks run without anyone remembering to run them (A-13) | Does each assistant's Spec Kit integration run mandatory extension hooks automatically? |
| CI technology | Close on merge and outcome posting behave the same in each pipeline (A-23, A-28) | Which CI technology does the repository use, and does a wrapper for it exist yet? |
| Merge strategy | The merged pull request's title and branch are recoverable from the merge (A-23) | Does the repository squash, rebase or merge? Confirm the lookup for each strategy in use. |
| Test kinds | Every test kind has a counting rule (A-27) | What kinds does the repository have? This is per repository and cannot be decided centrally. |
| Guard for Spec Kit changes | Local hooks and edits survive an upgrade (A-17, A-20) | Does the repository already have such a guard, or is it a prerequisite to build first? |

---

## 11. Suggested order for an adopter

1. Confirm the prerequisites (section 3) and make the decisions in section 5.
2. Deliver sections 4.1 to 4.6 and 4.8 to 4.9 as one spec-driven feature. This is the whole server-free workflow.
3. Run the one-time steps (section 6) and the server-free confirmation (section 7, step 7) first. It needs no desktop tooling.
4. Run the desktop confirmation (section 7, steps 1 to 6) once the desktop tooling is installed.
5. Add the counts and outcomes module (section 4.7) as a second delivery.
6. Report every difference found to the tooling team, and schedule the first catch-up.

---

## Appendix. The worked example in numbers

| Item | Worked example |
| --- | --- |
| Adoption features in the adopter | Four: the adoption itself, the Input-line rule, catching up with shared libraries, catching up with the next tooling release |
| Tooling features the adoption triggered | Six, all fixes or contract clarifications found by the adopter |
| Pull requests for the adoption itself | Two, marked partial and full |
| Shared files copied and fingerprint-checked | Nine: six libraries and three fixture files |
| New hooks | Three registrations of two hooks: stage (after specify, after plan) and feature folder (before plan) |
| Test kinds given a counting rule | Eight |
| CI jobs reporting outcomes | Every job that runs tests, across the guard pipeline and the application pipeline |

**Source documents.** In this repository: [the `pdlc` runbook](../runbooks/pdlc.md) ("Hand off to a target repository"), which is the living hand-off guide and wins where it disagrees with this document, and [the adopter's starting requirements](../proposals/claude-desktop-proposal-intake/PRD-ProposalsInBacklog.md). In the adopter (MCM): `specs/108-proposal-intake/`, `specs/109-proposal-input-line/`, `specs/110-pdlc-library-adoption/`, `specs/111-pdlc-0-2-11/`, and `docs/runbooks/backlog.md` ("Proposals").
