# ADR 0003: Draw the board in SVG with off-screen culling, not on a canvas

- Status: Accepted
- Date: 2026-11-21

## Context

The whiteboard has to stay smooth with a few thousand shapes while two people edit it. SVG gives free hit-testing, CSS theming and accessible names; a canvas draws faster but needs its own hit-test index, text layout and focus handling.

## Decision

Keep SVG. Draw only the shapes that intersect the viewport (with a margin), batch pan and zoom input into one update per animation frame, and throttle pointer awareness to about 30 Hz.

## Measured

`pnpm e2e:perf` ([`e2e/perf.spec.ts`](../../e2e/perf.spec.ts)) imports 2 000 shapes of every kind, opens two real browsers on a local sync server and throttles the CPU four times (`cpuSlowdown 4`). Five runs on an Apple M2 (8 cores, macOS), headless Chromium:

| What                                                        | Result (median over the run)                   | Budget in the test |
| ----------------------------------------------------------- | ---------------------------------------------- | ------------------ |
| Frame time while panning, board fitted (462 of 2 000 drawn) | 16.7 ms (p95 16.7 to 16.8), script work 7 to 8 | 20 ms              |
| Frame time while panning, zoomed to 10 % (all 2 000 drawn)  | 33.3 ms (p95 33.4), script work 18 to 19       | 50 ms              |
| A move in one browser drawn in the other                    | 4.8 to 6.1 ms (p95 15 to 24)                   | 100 ms             |

These are five runs on one machine against a local server, with the CPU throttled; they are not a benchmark. The test is not in the default `pnpm e2e` or in CI, because timing budgets flake on shared runners. There is no 5 000-shape run and no run without culling to compare against.

## Consequences

- The fitted view holds 60 fps under a 4x CPU slowdown. With every shape on screen (10 % zoom) it drops to about 30 fps, which is the signal to watch.
- **Revisit when** a board routinely has more than a few thousand shapes visible at once. Then move drawing to a canvas, and replace per-element hit-testing with a spatial index (a grid or an R-tree) built from the shapes in the shared map. The shared data model does not change.
