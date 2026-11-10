# Dev dashboard

The status task of `pnpm dev`: a live table of every app with its Nx project, named URL, port and state (up, starting, down, or served by another checkout). It is the Nx face of the root dev scripts.

| Package                   | Nx project  | Tags                     | `pnpm dev` | `pnpm dev:ports` |
| ------------------------- | ----------- | ------------------------ | ---------- | ---------------- |
| `@realtime/dev-dashboard` | `dashboard` | `type:tool`, `scope:dev` | –          | –                |

## Run

```bash
pnpm dev                       # runs dashboard:dev once every app has started
pnpm urls                      # the same table once
```

## Test

```bash
pnpm nx run dashboard:test       # the app list, role order, package names and proxy settings
pnpm nx run dashboard:coverage   # the same with v8 coverage and this project's thresholds
pnpm nx run dashboard:lint
```

## How it is built

- The code lives in the root [`scripts/`](../../scripts): [`dev-apps.mjs`](../../scripts/dev-apps.mjs) (apps, routes, port owners), [`dev-urls.mjs`](../../scripts/dev-urls.mjs) (the table), [`dev-doctor.mjs`](../../scripts/dev-doctor.mjs) (`pnpm dev:doctor`), [`portless-dev.mjs`](../../scripts/portless-dev.mjs) (runs one app behind portless).
- `dashboard:dev` waits for every app's `dev` task to start (not to be ready), so a failing app still shows as down. Tests use `node --test`; lint covers `scripts/` too.
- More in [local development](../../docs/development.md).

Back to the [project list](../../README.md#projects).
