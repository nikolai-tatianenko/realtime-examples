# Hub: gallery and test lab

A Next.js gallery of every demo, grouped by realtime pattern, with live running status, screenshots, source links and the right URL for how the stack was started; and a test lab that opens one demo in two to four windows side by side with scenarios to try.

| Package         | Nx project | Tags                    | `pnpm dev`                  | `pnpm dev:ports` |
| --------------- | ---------- | ----------------------- | --------------------------- | ---------------- |
| `@realtime/hub` | `hub`      | `type:app`, `scope:hub` | <http://hub.localhost:1355> | `:3200`          |

Uses no shared package: it only links to the other apps.

## Run

```bash
pnpm dev                       # the whole stack; the gallery is http://hub.localhost:1355
pnpm nx run hub:dev            # the gallery alone
```

## Test

```bash
pnpm nx run hub:test       # 49 tests: grouping, URLs per mode, live status, the lab
pnpm nx run hub:coverage   # the same with v8 coverage and this project's thresholds
pnpm nx run hub:lint
pnpm nx run hub:typecheck
```

## How it is built

- [`src/projects.ts`](src/projects.ts) is the list of demos: pattern, stack, source links and how to build each URL under portless (`<name>.localhost:1355`) or fixed ports.
- [`src/Hub/useServiceStatus.ts`](src/Hub/useServiceStatus.ts) polls each demo and server so a card says whether it is running right now; [`src/useOrigin.ts`](src/useOrigin.ts) picks the URL scheme from where the hub itself is served.
- [`src/lab.ts`](src/lab.ts) and [`src/Lab`](src/Lab) build the lab: windows per demo, a fresh document room on request, and the scenarios (what to do, what you should see).
- Views (`HubView`, `LabView`) take props only; the logic lives in the container components and hooks.

Back to the [project list](../../README.md#projects).
