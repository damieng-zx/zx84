# Emulation benchmarks

Run from the repository root with the pinned pnpm and installed dependencies.

```sh
pnpm run perf
pnpm run perf --compare tools/perf/baseline.json
pnpm run perf --save tools/out/before.json
pnpm run perf --compare tools/out/before.json --save tools/out/after.json
pnpm exec tsc -p tools/perf/tsconfig.json
```

Create the output directory first. A save requires a new file. For a change,
measure its parent and the candidate on the same idle host with the same Node
version. Keep the benchmark code, case order and batch sizes fixed. Compare
several runs and check unrelated cases for host drift. Negative percentages
mean less time per frame. Avoid timing thresholds in CI.

Each case runs three warm-up batches and nine measured batches, interleaved.
The summary shows median microseconds per frame. JSON retains all nine samples
and the host details. The clock is monotonic and excludes setup and teardown.

- **zx48k** runs two synthetic Z80 instruction loops, one register-heavy and
  one accessing uncontended RAM. **ts2068** runs the register loop with EXROM
  over the lower display chunk. **apple1** executes a 6502 register loop.
  These run complete machine frames with default timing, headless, without
  downloaded ROMs. Premature stops and excursions outside the loop fail the run.
- **mcp** repeats the corresponding workload after the same trap setup as MCP
  with no user traps. Server startup and transport are excluded.
- **bridge** measures the real ZX128K frame callback and inspection services
  with developer panes hidden or visible. Its simulated clock advances 20 ms
  per callback so throttled inspections run at their normal frequency.
  This isolates presentation work without CPU execution, DOM or GPU rendering.

## Initial reference

[baseline.json](baseline.json) was recorded on dev revision `69ee66f5` with
the benchmark added. Results are specific to the recorded host and synthetic
workloads. They do not predict browser frame rate or game performance.

| Case | Median µs/frame |
| --- | ---: |
| zx48k-registers | 599.798 |
| zx48k-memory | 493.774 |
| ts2068-overlay | 2391.749 |
| apple1 | 159.369 |
| mcp-zx48k-registers | 668.216 |
| mcp-zx48k-memory | 577.576 |
| mcp-apple1 | 207.903 |
| bridge-hidden | 1.455 |
| bridge-visible | 1.508 |

## Individual changes

Each comparison runs the indicated parent and candidate consecutively on
the same logical CPU (Windows processor affinity mask 1024). The numbers
below are median µs/frame. Compare within rows, since machine load and
clock speed differ between runs.

| Change | Parent | Case | Before | After | Time saved |
| --- | --- | --- | ---: | ---: | ---: |
| Screen views | `62024eee` | zx48k-registers | 768.034 | 699.681 | 8.9% |
| Screen views | `62024eee` | zx48k-memory | 635.922 | 580.017 | 8.8% |
| Screen views | `62024eee` | ts2068-overlay | 2127.218 | 627.553 | 70.5% |

### Idle MCP hooks

The ordinary machine controls also ran 14–16% faster on the second pass.
To account for this, divide each MCP time by its corresponding ordinary
frame time on the same pass, then compare the two ratios. Times are in
µs/frame. The parent is `a8b14694`.

| Case | MCP before | Control before | MCP after | Control after | Adjusted reduction |
| --- | ---: | ---: | ---: | ---: | ---: |
| zx48k-registers | 857.271 | 722.500 | 611.189 | 621.334 | 17.1% |
| zx48k-memory | 697.285 | 598.045 | 509.682 | 504.745 | 13.4% |
| apple1 | 233.467 | 184.096 | 154.448 | 154.848 | 21.4% |

The after ratios are within 2% of ordinary execution. This change applies
to MCP sessions without an armed PC or reset trap.
