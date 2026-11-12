# Tooling and quality gates

| Gate             | Local                                    | Where it is configured                                                                             |
| ---------------- | ---------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Commit messages  | `commit-msg` hook, `pnpm commit`         | [`commitlint.config.mjs`](../commitlint.config.mjs), [`.husky/commit-msg`](../.husky/commit-msg)   |
| Staged files     | `pre-commit` hook (ESLint fix, Prettier) | [`lint-staged.config.mjs`](../lint-staged.config.mjs), [`.husky/pre-commit`](../.husky/pre-commit) |
| Lint             | `pnpm lint` (cached per project)         | [`eslint.config.mjs`](../eslint.config.mjs), `lint` in each `package.json`                         |
| Format           | `pnpm format:check`                      | [`.prettierrc.json`](../.prettierrc.json)                                                          |
| Types            | `pnpm typecheck`                         | each project's `tsconfig.json`, [`tsconfig.base.json`](../tsconfig.base.json)                      |
| Unit tests       | `pnpm test`                              | each project's `vitest.config.ts` (`node --test` for the dev dashboard)                            |
| Coverage         | `pnpm coverage`, `pnpm coverage:summary` | `coverage.thresholds` in each `vitest.config.ts`                                                   |
| Build            | `pnpm build`                             | `targetDefaults` in [`nx.json`](../nx.json)                                                        |
| End to end       | `pnpm e2e`                               | [`playwright.config.ts`](../playwright.config.ts), [`e2e/`](../e2e)                                |
| All of the above | `pnpm verify`, then `pnpm e2e`           | root [`package.json`](../package.json)                                                             |
| Dependency age   | `pnpm install` (any resolve)             | `minimumReleaseAge` in [`pnpm-workspace.yaml`](../pnpm-workspace.yaml)                             |
| CI               | every push to `main` and every PR        | [`.github/workflows/ci.yml`](../.github/workflows/ci.yml)                                          |

## Conventional commits

Every commit is `type(scope): subject` ([Conventional Commits](https://www.conventionalcommits.org/)). `pnpm commit` asks for each part (Commitizen with `cz-git`); a plain `git commit` is checked by commitlint in the `commit-msg` hook. Scopes are the project folder names (`doc-server`, `workspace-web`, `protocol`, …) or a repo area (`dev`, `nx`, `e2e`, `ci`, `docs`, `readme`, `qa`, …); an unknown scope is a warning. `pnpm install` installs the hooks (husky, through `prepare`).

## Coverage

`pnpm coverage` runs `vitest run --coverage` (v8) in every project through Nx, so an unchanged project replays its report from the cache (`{projectRoot}/coverage` is a cached output). Each project fails under its own thresholds, set just below what it measured when they were introduced, so coverage can only go up. `pnpm coverage:summary` prints one line per project.

## Dependency age

pnpm never resolves a version published less than a week ago (`minimumReleaseAge: 10080` minutes in [`pnpm-workspace.yaml`](../pnpm-workspace.yaml)), so a hijacked release has time to be noticed and pulled before it can land here. Each exclusion in `minimumReleaseAgeExclude` carries its reason and the date after which it can go. Checked by `pnpm install --lockfile-only` (keeps the lockfile) and by a fresh resolve without the lockfile (picks only old enough versions, apart from the exclusions). Why, and what it costs: [ADR 0005](adr/0005-minimum-release-age.md).

## Module boundaries

Tags live in each `package.json` under `nx.tags`, and `@nx/enforce-module-boundaries` in [`eslint.config.mjs`](../eslint.config.mjs) checks them on every lint:

| Tag                                                             | May depend on                     |
| --------------------------------------------------------------- | --------------------------------- |
| `type:app` (web clients, hub), `type:server` (realtime servers) | `type:lib` only                   |
| `type:lib` (`protocol`, `collab-editor`, `whiteboard`)          | `type:lib`                        |
| `scope:chat`, `scope:doc`, `scope:table`, `scope:workspace`     | the same scope and `scope:shared` |
| `scope:hub`, `scope:shared` (`protocol`, `collab-editor`)       | `scope:shared`                    |

So `chat-web` importing `@realtime/whiteboard` (scope `workspace`) fails lint, and no library can import an app.

## Releases

`pnpm release:dry-run` shows what [`nx release`](https://nx.dev/features/manage-releases) would do: one version for every project (fixed), the bump from the conventional commits since the last `v*` tag, and a `CHANGELOG.md` entry. It writes nothing, and nothing is published: every package is private. `release` in `nx.json` keeps git commits and tags off.

## CI

[`.github/workflows/ci.yml`](../.github/workflows/ci.yml): install with the frozen lockfile, set the affected base with `nrwl/nx-set-shas`, check the PR's commit messages, run `nx affected -t lint typecheck coverage build`, lint and typecheck the root files, check formatting, and in a second job run the Playwright suite. Coverage reports and, on failure, the Playwright report are uploaded as artifacts.
