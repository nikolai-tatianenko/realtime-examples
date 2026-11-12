# ADR 0005: Install only dependency versions at least a week old

- Status: Accepted
- Date: 2026-11-11

## Context

Most supply-chain attacks on npm ship as a fresh version of a trusted package and are found and unpublished within days. A lockfile protects a clean install, but every resolve (`pnpm add`, `pnpm update`, a deleted lockfile, a new transitive range) takes the newest matching version, however new it is. On 2026-11-11, 23 locked versions were younger than a week, among them `nx` 24.0.5, `playwright` 1.65.0 and `portless` 0.17.0.

## Decision

`minimumReleaseAge: 10080` (one week, in minutes) in `pnpm-workspace.yaml`. A too-young version is pinned back to an older one when every gate still passes (`nx` and `@nx/eslint-plugin` went to 24.0.4; four young transitive versions were re-resolved to older ones). When that cannot be checked here, the package goes into `minimumReleaseAgeExclude` with a comment naming the reason and the date after which the entry can be removed (its release time plus seven days).

## Alternatives

- **No rule, rely on the lockfile.** Protects only installs that never resolve; every update is unprotected.
- **A longer window (two weeks or more).** Safer, but security fixes also wait longer; one week covers the usual time to detection.
- **Exclude every young package.** Zero effort, but then the rule protects nothing today.

## Consequences

- A security fix released this week needs an explicit exclusion to be installed early.
- Exclusions are temporary by design and must be removed on their date; today: `playwright`, `playwright-core` and `@playwright/test` (1.65.0, after 2026-11-12 21:00 UTC) and `portless` (0.17.0, after 2026-11-15 23:00 UTC).

## How it is proven

`pnpm install --frozen-lockfile` passes; `pnpm install --lockfile-only` leaves the lockfile unchanged; a resolve without the lockfile succeeds and its only versions younger than a week are the excluded ones.
