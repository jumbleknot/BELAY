# Research: feature 021

## R1. Where the seam goes

- **Decision**: the library owns every *decision* and the *order of writes*; the caller owns *access* (credentials, the
  origin guard, transport errors), *environment* (git, files, counting) and *output*. Access is a port of six
  functions: `getIssue(n)`, `listComments(n)`, `listLabels()`, `comment(n, body)`, `removeLabel(n, id)`,
  `addLabel(n, id)`.
- **Rationale**: MCM's tool differs exactly in access (credential and redaction rules) and counting (its own test
  kinds); the decisions are what it had to port by hand (#116 item 7).
- **Alternatives**: pass a raw `request(path, opts)` (couples the library to Forgejo paths and pagination, which each
  client already wraps); move counting in too (MCM's counter differs).

## R2. Refusals

- **Decision**: `ProposalStageRefusal extends Error` for every "nothing was written" case, with today's messages; the
  CLI maps it to exit 2. `record-tests`' non-posting cases are results (`{ skipped }`), not errors, as today (exit 0).
