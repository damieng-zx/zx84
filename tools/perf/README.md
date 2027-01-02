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
and the Node version. Reports omit hardware and operating system details.
The clock is monotonic and excludes setup and teardown.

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
the benchmark added. Results are specific to the test environment and synthetic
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
the same logical CPU. The numbers below are median µs/frame. Compare
within rows, since machine load and clock speed differ between runs.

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

### Idle Z80 debugger checks

Decide once when a frame starts or resumes whether the debugger needs to see
every instruction. All 16 affected Z80 machine families share the guard.
Breakpoints, traps, beam stops, watchpoints, tracing, interrupt logging and
pending resume or interrupt state keep the hooks active.

The CPU, display, audio and cassette logic still run in their original order.
Spectrum keeps its existing implementation and serves as the control.

[Paired results](z80-instruction-checks-results.json) compare the change with
`cb89b819`, which includes the Z80 internal cycle optimisation from #253.

| Workload | Before µs/frame | After µs/frame | Paired time saved | Faster rounds |
| --- | ---: | ---: | ---: | ---: |
| CPC 6128 | 385.97 | 377.35 | 4.056% | 18/24 |
| MSX HX-10 | 333.47 | 300.75 | 10.514% | 24/24 |
| ColecoVision | 318.44 | 284.81 | 12.669% | 24/24 |
| SG-1000 | 247.98 | 240.77 | 6.543% | 18/24 |
| Four loops above | 325.73 | 300.97 | 8.754% | 24/24 |
| All 16 RAM loops | 393.18 | 356.62 | 8.715% | 23/24 |
| Three firmware boots | 1064.06 | 1020.37 | 3.588% | 23/24 |
| Spectrum 48K loop (control) | 314.96 | 311.38 | 0.471% | 14/24 |

The CPC 6128 firmware boot took **4.20% longer** and improved in only 6 of 24
rounds, even though its RAM loop improved. The HX-10 and Einstein boots saved
10.43% and 20.51% respectively. The SAM Coupé and Osborne 1 loop results were
inconclusive, with only 12 and 13 faster rounds.

A local harness ran the `pnpm run perf --z80` RAM workloads and separate CPC
6128, MSX HX-10 and Einstein TC-01 firmware boots. Four fresh pairs of Node
processes alternated execution order on one logical core. Each case ran three
warm-ups and six measured batches of 100 frames per pair.

Before and after are separate medians. The paired saving is the median
percentage reduction within matching rounds, weighting models equally in each
group. Spectrum is excluded from the groups. The numbers measure headless
emulation time. Game FPS depends on the workload and browser.

The earlier run on `b190d45c` saved 6.62% across the 16 loops and 4.96%
across the three boots. The JSON retains these measurements under
`beforeContentionChange`, including the single-machine follow-up. Both
comparisons measure the debugger change alone on their respective baselines.

CPU state, opcode fetch counts, pixels and Float32 stereo samples matched
across 3,480 frames, 399,360,000 pixels and 2,983,230 stereo pairs. The
replay ran 120 frames per RAM loop and 360 per boot, including the Spectrum
controls. The four individually listed loops had changing colours and nonzero
audio. Some other loops had static screens or silence.

### Hidden debugger panes

Compared with `c7053283`, the median time spent in the ZX128K frame
callback changed as follows (µs per callback). The visible case still
performs the inspections. The CPU and renderer are excluded from both.

| Run | Hidden before | Hidden after | Reduction | Visible before | Visible after |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1 | 1.413 | 0.518 | 63.3% | 1.477 | 1.777 |
| 2 | 1.462 | 0.510 | 65.1% | 1.491 | 2.403 |

Host load rose during the two candidate runs. The unchanged Apple I case
also slowed by 15% and 72%. A separate check loaded both worktrees in
one Node process and alternated which callback ran first. With five
warm-up pairs followed by 21 pairs of 20,400 calls each, the median
paired time change was −79.5% hidden (faster in all 21 pairs) and +4.2%
visible. Median visible callback time rose from 1.472 to 1.569 µs.
The default hidden layout avoids both BASIC snapshots and per-frame
memory layout construction. Visible panes still pay for visibility checks.

## Production JavaScript

Run `pnpm exec vite build --manifest` and then `node tools/perf/bundle.mjs`
from the repository root. The script walks static imports from the entry and
each machine loader, counting shared chunks once per selection. It reads the
emitted Brotli files and counts smaller files without a compressed copy at
their full size. These are payload estimates. They exclude HTTP overhead, time
to parse and execute, ROMs, CSS and fonts. Optional UI chunks count only in
the last row.

The [baseline](bundle-baseline.json) is from dev `654fe43d`. The middle column
uses the same lazy factories with the manual chunk rule disabled. All sizes
are compressed KiB. The non-Spectrum median covers 37 families and includes
the app entry. A warm switch can reuse previously fetched modules.

| JavaScript | Baseline | Lazy | Lazy with grouping |
| --- | ---: | ---: | ---: |
| Spectrum | 762.4 | 322.9 | 322.5 |
| Apple I | 762.4 | 346.1 | 346.0 |
| Median non-Spectrum startup | 762.4 | 349.0 | 350.3 |
| All boards and shared code | 762.4 | 950.6 | 944.1 |
| All JS including optional UI | 969.0 | 1,158.3 | 1,151.7 |

Grouping small shared services reduces non-Spectrum startup from 12 files to
8 at the median and from 25 to 19 at the maximum. Spectrum remains one file.
A global minimum chunk size can fold unrelated boards into the entry or
obscure ownership of lazy modules. Keep a separate dynamic entry for each
family so a selective offline copy can follow its imports.

The complete download grows because independently compressed chunks share
less compression history. The uncompressed JS for all features grows from
3,708,738 to 3,742,778 bytes. Recheck both totals when changing the grouping.

### All-machines download

With offline support from dev `654fe43d`, selecting every model uses the
machine pack. The same measurement command verifies the pack against the
emitted files and reports both transfer sizes in `machinePack`.

| Machine JavaScript and CSS | Requests | Brotli |
|---|---:|---:|
| Individual files | 239 | 848.9 KiB |
| Pack | 1 | 630.1 KiB |

This saves 25.8% on these assets. The figures exclude the shared application,
the manifest and firmware. Transfer sizes depend on the server's content
encoding. The offline picker still shows the uncompressed installed sizes.

The build concatenates files in manifest order. The browser verifies the
download with Subresource Integrity and uses the original byte counts to
slice the decoded response. Each file retains its URL and MIME type. The
cache stores no second copy of the pack. Partial selections fetch individual
files. A same-version repair skips the pack when all its files are cached.

## Browser rendering

[render.mjs](render.mjs) serves a production build locally. It uses Playwright
Core and its Chromium browser as optional test tools. To keep them outside
the project, point `PLAYWRIGHT_CORE` at an existing installation or use a
temporary directory in PowerShell.

```powershell
$bench = New-Item -ItemType Directory -Force -Path "$env:TEMP/zx84-render-tools"
pnpm --dir $bench.FullName add playwright-core@1.65.1
pnpm --dir $bench.FullName exec playwright-core install chromium
$env:PLAYWRIGHT_CORE = Join-Path $bench.FullName 'node_modules/playwright-core'
```

Build the parent revision first. Keep its output and run both measurements
from the worktree containing the benchmark. Use a fresh filename for each run.

```powershell
# Before changing the renderer
pnpm exec vite build --outDir tools/out/before

# With the change in place
pnpm exec vite build
node tools/perf/render.mjs --dist tools/out/before --save tools/out/before.json
node tools/perf/render.mjs --dist dist --save tools/out/after.json
```

Each scene boots a Spectrum 48K using an intercepted synthetic ROM. The
static loop keeps executing instructions with an unchanged picture. The
moving loop increments bitmap bytes with contrasting ink and paper. Pause
uses the app's pause button. Each sample lasts 2.5 seconds after warm-up.

The benchmark counts WebGL texture uploads, source bytes, draw calls and
Canvas 2D image writes. Chromium's TaskDuration covers time spent running
main-thread tasks, including script. These headless timings depend on the
host and graphics backend. They cannot measure GPU utilization, power or
whole-system CPU savings. Compare presentation counts first.

### Frame reuse

[Raw samples](render-results.json) come from three runs per build against
`6f5cf193` with headless Chromium at about 60 Hz. The middle
pair ran in reverse order. Each column reports the median of three samples.

| Scene | Uploads/s | Draws/s | Canvas writes/s | Task ms/s |
| --- | ---: | ---: | ---: | ---: |
| WebGL static | 50.0 → 0 | 100.1 → 0 | – | 621.5 → 32.1 |
| WebGL paused | 60.1 → 0 | 120.2 → 0 | – | 754.7 → 7.6 |
| WebGL moving | 49.6 → 50.0 | 99.2 → 100.0 | – | 620.2 → 553.4 |
| WebGL paused with noise | 59.9 → 0 | 119.8 → 120.0 | – | 678.9 → 637.8 |
| Canvas static | – | – | 50.3 → 0 | 45.6 → 37.5 |
| Canvas paused | – | – | 59.9 → 0 | 25.5 → 12.4 |
| Canvas moving | – | – | 49.9 → 49.9 | 51.3 → 49.8 |

Static and paused WebGL saved 13.93 and 16.72 MiB/s of uploads respectively.
WebGL stores one extra RGBA frame (285 KiB for this scene). Canvas reuses
its ImageData except when applying a phosphor tint. Running machines still
produce frames. The renderer compares the pixels and stops at the first
difference. Ordinary paused screens skip the comparison too.

Animated effects still draw. With paused noise the upload savings came
with a small increase in script time, from 5.84 to 7.19 ms/s. Both moving
cases maintained about 50 updates/s. Timing samples overlap for motion,
so these measurements do not establish a gameplay speedup.

### Single-pass RGB

Use the same Playwright setup as above. From the candidate worktree, supply
the reference checkout's source directory to build the original renderer.
Use a trusted local bundle for `--compare` since it runs in the test page.

```powershell
New-Item -ItemType Directory -Force -Path tools/out
node tools/perf/webgl.mjs --src ../reference/src --baseline tools/out/reference.js
node tools/perf/webgl.mjs --compare tools/out/reference.js --save tools/out/webgl.json
```

[webgl.mjs](webgl.mjs) builds the renderer with Vite and runs both versions
on separate canvases in one headless Chromium page. Each frame changes a
pixel in a 304 × 240 RGBA buffer. A one-pixel readback at the end of each
eight-frame batch waits for completion. The test discards two warm-up
batches and alternates the order of the renderers across seven measured
batches. Full pixel comparisons run outside the timed batches.

[Recorded results](webgl-results.json) compare `b6f798c5` to single-pass RGB.
Times are median milliseconds per changed frame, including the upload and
the amortized readback. These isolate WebGL work from CPU emulation and
frame pacing. Hardware and graphics drivers can give very different timings.

| Scale | Two passes | One pass | Reduction |
| --- | ---: | ---: | ---: |
| 1× | 3.425 | 0.200 | 94.2% |
| 2× | 9.838 | 0.500 | 94.9% |
| 4× | 31.713 | 1.750 | 94.5% |

All 25,338,120 output bytes matched across 18 cases. The test checks the
full canvas, odd-sized crops, non-square pixels, oversampling, fractional
scales, composite video, phosphor tint, picture controls, scanlines, LCD,
upscaling and returning to RGB. It also checks each unfiltered integer
output against source RGB with opaque alpha, independently of the reference.

In one separate production app run per build with [render.mjs](render.mjs),
the moving Spectrum scene held about 50 updates/s. Draw calls fell from
100.36 to 50.23 per second. Paused and unchanged screens still issued zero
draws, and paused noise continued at about 120 draws/s. The isolated timing
reductions above do not predict a speedup for the entire emulator.

## Audio

[Audio benchmark](audio.ts) · [Raw samples](audio-results.json)

```sh
pnpm exec tsx tools/perf/audio.ts --capture tools/out/stereo.f32 --save tools/out/before.json
pnpm exec tsx tools/perf/audio.ts --compare tools/out/stereo.f32 --save tools/out/after.json
```

Create `tools/out` first and use fresh output names. Run the same benchmark
on each revision. The synthetic 48K and 128K ROMs toggle the beeper. The
128K capture adds AY tone and noise, silence and a restart. The benchmark
compares all 69,049 stereo sample pairs as Float32 bytes, including filter
tails, before collecting timings. It uses the real shared ring with a
simulated consumer draining it after each frame.

Each case warms up for three batches, then runs nine interleaved batches.
The tables show median microseconds per frame at 48 kHz. The mixer case
feeds 14,000 five-cycle instructions into a 3.5 MHz mixer. The AY cases
render 960 stereo samples with bandlimited output. The full Spectrum cases
run the beeper loop with silent AY registers. Timings depend on host load.

### Enter the mixer only for complete samples

| Case | Before | After | Reduction |
| --- | ---: | ---: | ---: |
| Mixer | 100.053 | 52.723 | 47.3% |
| Spectrum 48K | 384.785 | 358.960 | 6.7% |
| Spectrum 128K | 511.136 | 488.234 | 4.5% |

### Publish groups of stereo samples

The writer case pushes 960 sample pairs per frame. The mixer case now
also brackets its output with the same frame calls as a running machine.
The producer publishes every 32 slots and flushes any tail at frame end.
At most 31 sample pairs await publication during a frame. A real consumer
may run concurrently, so the benchmark measures producer cost only.

| Case | Before | After | Reduction |
| --- | ---: | ---: | ---: |
| Writer | 13.192 | 2.050 | 84.5% |
| Mixer | 52.850 | 40.647 | 23.1% |
| Spectrum 48K | 357.461 | 340.003 | 4.9% |
| Spectrum 128K | 497.185 | 458.435 | 7.8% |

The first reference run was unusually slow across every case, including
the two independent AY controls. The comparison uses a fresh baseline
taken before changing the writer. Both AY controls then agreed within 1%.

### Silent sound chips

The final harness extends the machine capture with 24,576 more stereo
sample pairs from the AY and SN76489. It covers mono and stereo placement,
44.1, 48 and 96 kHz, a slow test clock, volume changes, envelope, noise and
filter tails. All 93,625 pairs matched byte for byte.

To time the old and new chip implementations in one process, copy the trusted
parent revision's `src/cores/ay-3-8910.ts` and `src/cores/sn76489.ts` into
`tools/out/psg-ref` before editing. These two files use the project's shared
helpers, which were unchanged. Use the same harness for the capture and
comparison, adding `--reference tools/out/psg-ref` to the comparison command.

Load varied between processes, so the chip timings alternate the order of
parent and candidate batches. Each cell below is the median of 27 batches
across three runs. The tone cases enable one channel. The SN76489 tone
results varied across runs, so treat that smaller difference cautiously.

| Bandlimited output | Before | After | Reduction |
| --- | ---: | ---: | ---: |
| AY silent | 130.766 | 42.520 | 67.5% |
| SN76489 silent | 109.854 | 39.438 | 64.1% |
| AY tone | 135.989 | 114.783 | 15.6% |
| SN76489 tone | 116.781 | 110.750 | 5.2% |

The fast path requires fixed zero volume on every channel, with separate
channel capture off. The generators keep clocking. The first clock can
still cause a transition to silence, and the output filters keep running
on every sample. Muting the master volume alone does not stop emulation.

## Frame bridge

[frame.mjs](frame.mjs) uses the same optional Playwright Core setup as
[render.mjs](render.mjs). Build the parent first and use the same harness
on both builds. The reference images are local to the run.

```powershell
pnpm exec vite build
node tools/perf/frame.mjs --capture tools/out/frame-ref --save tools/out/before.json
# After rebuilding the candidate
node tools/perf/frame.mjs --compare tools/out/frame-ref --save tools/out/after.json
```

A generated 128K ROM displays 768 glyphs with varying ink. The moving case
changes bitmap bytes underneath TEXT. The harness compares decoded RGBA pixels
for normal playback, Memory Layout, the static overlay and the screen after
switching TEXT off. It times the moving case separately because wall-clock
captures can land on different frames.

Results are medians of three two-second samples per scene after warm-up at
about 60 Hz. Times are milliseconds of browser main-thread work per second
for the whole app. Script time is included in task time. Compare runs on
the same hardware and browser. Scheduling and graphics costs can vary.

| Memory Layout open | Added DOM nodes/s | Script ms/s | Task ms/s |
| --- | ---: | ---: | ---: |
| dev (337e64a2) | 1745.68 | 52.13 | 130.30 |
| Retain equal snapshots | 0 | 46.03 | 66.30 |

All four reference captures matched (922,554 pixels). The map was stable for
the entire sample. Actual paging changes still publish a new snapshot.

| Spectrum TEXT | Static script ms/s | Static task ms/s | Moving script ms/s | Moving task ms/s |
| --- | ---: | ---: | ---: | ---: |
| After Memory Layout | 66.41 | 178.31 | 77.76 | 189.85 |
| Cache OCR results | 51.75 | 159.22 | 69.00 | 179.17 |

Caching recognition cut static script time by 22%. Both scenes still drew
about 100 times a second. The four captures matched the original baseline.

### Single-pass TEXT presentation

The display tracks submissions, including cache hits. If the overlay submitted
a masked frame, the frame loop can skip the intermediate image. Renderers
that need a refresh (including temporal effects) retain both submissions.
The measurements here use WebGL with the default display settings.

| Scene | Task ms/s before | After OCR | After single pass | Uploads/s before | Uploads/s final |
| --- | ---: | ---: | ---: | ---: | ---: |
| Normal | 55.82 | 57.77 | 59.08 | 0 | 0 |
| Memory Layout | 130.30 | 57.68 | 58.08 | 0 | 0 |
| Static TEXT | 175.24 | 159.22 | 64.33 | 99.72 | 0 |
| Moving TEXT | 194.08 | 179.17 | 153.50 | 99.61 | 49.83 |

The first column uses the original dev build. WebGL draws tracked uploads
one for one. Static TEXT script time finished at 45.68 ms/s and moving TEXT
at 66.58 ms/s. Normal playback varied across builds (55.82–63.18 ms/s)
and showed no measured improvement.

[frame-pixels.mjs](frame-pixels.mjs) checks the moving case at fixed emulated
times, including FLASH, TEXT toggles and frame blending on and off. It copies
the final submitted RGBA bytes and the OCR output for each frame. Use the
same harness with both source revisions. For example, from the candidate
worktree with dependencies installed, run these PowerShell commands.

```powershell
New-Item -ItemType Directory -Force tools/out
git archive --format=zip --output=tools/out/frame-base.zip 337e64a2 src tsconfig.json package.json
Expand-Archive -LiteralPath tools/out/frame-base.zip -DestinationPath tools/out/frame-base
pnpm exec tsx --tsconfig tools/out/frame-base/tsconfig.json tools/perf/frame-pixels.mjs --capture tools/out/ref-pixels
pnpm exec tsx --tsconfig tsconfig.json tools/perf/frame-pixels.mjs --compare tools/out/ref-pixels
```

Both runs matched across 96 frames (9,732,096 pixels) and all overlay data.
Submissions fell from 88 to 48 for each 48-frame sequence. All four browser
captures also matched the original dev build.

## Spectrum multicolour timing

Run `pnpm run perf:beam` to time four multicolour demos and two 48K games
at high scanline accuracy with contention enabled. This is separate from
the ROM-free `pnpm run perf`. The first run downloads the catalogue, firmware and
six tapes through the library, then keeps them in the ignored `mcp/.cache`.
The benchmark checks each tape against its expected size and CRC32.

For a byte-for-byte comparison, use the same version of [beam.ts](beam.ts)
with both source revisions and a fresh reference directory. If the parent
has an older benchmark, copy the new script into its `tools/perf` directory
and run it with `pnpm exec tsx tools/perf/beam.ts`. Use an absolute reference
directory when comparing separate worktrees.

```sh
# Parent, before modifying the renderer
pnpm run perf:beam --capture tools/out/beam-dev
# Candidate
pnpm run perf:beam --compare tools/out/beam-dev --save tools/out/beam-after.json
# Optional extra timing runs, each with a fresh output filename
pnpm run perf:beam --save tools/out/beam-repeat.json
```

Capture stores compressed RGBA buffers, Z80 state, fetch counts, attribute
write counts and baseline timings (about 118 MiB total). Comparison stops on
the first difference. Each demo runs for 1,600 frames from boot with 48
additional stops at different beam positions. SPACE advances both BIFROST
demos to animated tiles. A frame counts as multicolour when the tape has
finished, turbo is off, the CPU writes more than 768 attributes and at least
one 8×8 cell contains three or more colours.

The games use scheduled key presses. Tetris starts at level 0 and moves
pieces left and right. Horace Goes Skiing leaves attract mode and crosses
the road. The benchmark checks the picture CRC32 at both ends of each
gameplay window to catch menu or game-over runs. Each game compares all
1,800 frames of that window byte for byte, plus 55 partial pictures.
Tetris starts after 1,200 lead-in frames and Horace after 2,000.

Timing starts from fresh boots without beam stops or pixel comparisons
inside the timed batches.
Each process runs 1,200 lead-in frames per demo, then interleaves three
warm-up and nine measured batches of 150 frames. The table gives the median
of 27 samples from three processes per revision. Times cover headless
emulation including ULA rendering, excluding browser presentation.

| Demo | Model | dev 220e89e7 µs/frame | Deferred drawing µs/frame | Time saved |
| --- | --- | ---: | ---: | ---: |
| BIFROST\* | 128K | 420.19 | 322.37 | 23.3% |
| BIFROST\*2 | 48K | 493.47 | 371.90 | 24.6% |
| NIRVANA | 48K | 474.78 | 361.63 | 23.8% |
| NIRVANA+ | 48K | 470.31 | 355.54 | 24.4% |

[Raw timings](beam-results.json) include a separate run of the synthetic
benchmarks. The 48K register and memory loops used 23.6% and 25.1% less
time respectively. The Apple I control changed by +0.1%.

All 6,400 completed pictures (648,806,400 pixels, including 5,895 frames
with active multicolour effects) and 192 partial pictures matched byte for
byte. CPU state, timing and attribute write counts also matched. High
accuracy keeps the existing beam calculation at display changes, sensor
reads and debugger stops. It still draws after each instruction for active
watchpoints, external traps and RZX playback.

### ULA pixel expansion

The beam still determines the exact cells fetched before each change. The
ULA computes row addresses once for that span and expands each byte into
eight RGBA pixels using bit masks. Full-frame rendering uses the same code.
Three 256-entry tables (1.5 KiB total) store ink and paper indices for
normal, FLASH and ULAplus operation. Reading the palette at draw time keeps
mid-line colour changes visible.

The [raw samples](ula-results.json) use the four demos and the headless
`perf:beam` protocol above. Both builds ran on the same logical CPU. Three
pairs of processes ran in alternating order, with the parent first in the
first and third pairs. Each figure is the median of 27 timed batches.
These are additional savings over the deferred beam renderer in `bdb3746f`.

| Demo | Model | Before µs/frame | After µs/frame | Time saved |
| --- | --- | ---: | ---: | ---: |
| BIFROST\* | 128K | 426.76 | 393.57 | 7.8% |
| BIFROST\*2 | 48K | 504.42 | 452.13 | 10.4% |
| NIRVANA | 48K | 488.22 | 430.24 | 11.9% |
| NIRVANA+ | 48K | 483.41 | 418.41 | 13.4% |

The parent capture and candidate comparison matched all 648,806,400 pixels
in 6,400 completed frames, plus 192 partial pictures at beam stops. CPU
state, timing and attribute write counts matched throughout. Active
multicolour effects were present in 5,895 frames.

A separate single run of `pnpm run perf` showed 8.3% less time for the
48K register loop, 9.8% less for the memory loop and 8.7% less for the
Timex overlay. The Apple I control took 1.7% more time.

### Inactive Spectrum instruction checks

The frame loop checks once per entry whether it needs M1 paging and boot
hooks, debugging or extra audio hardware. It checks again on resuming a
partial frame. Tape playback stays live because a ULA read can start it.

The [raw samples](frame-checks-results.json) compare `123ea9cb` with this
change on the same logical CPU. The baseline ran first in pairs one and
three and second in pair two. Each time is the median of 27 batches. The
candidate took less time in all 18 comparisons of per-process medians,
though the margin varied across runs.

| Workload | Before µs/frame | After µs/frame | Time saved |
| --- | ---: | ---: | ---: |
| BIFROST\* | 484.18 | 407.05 | 15.9% |
| BIFROST\*2 | 554.09 | 502.17 | 9.4% |
| NIRVANA | 510.07 | 440.34 | 13.7% |
| NIRVANA+ | 527.01 | 466.36 | 11.5% |
| Tetris | 456.45 | 384.92 | 15.7% |
| Horace Goes Skiing | 538.68 | 501.83 | 6.8% |

All 1,013,760,000 pixels in 10,000 completed frames matched, as did the 302
partial pictures, CPU state, timing, fetch counts and attribute write counts.
The four demos showed active multicolour effects in 5,895 frames.

### Repeated Z80 internal cycles

The Spectrum checks its live paging map before a group of internal cycles
at one address. If the slot is uncontended, the CPU adds all the T-states
at once. A potentially contended slot still needs a check at each cycle.
The ULA can start fetching during the group even if the first cycle is
free. Boards without the optional check keep the per-cycle path.

[Paired timings](internal-contention-results.json) compare `ea7bd831` with
this change at 48 kHz, high scanline accuracy and normal contention.
Four fresh process pairs ran on one logical core. The first workload
rotated each round and the builds alternated going first. Each game started from the same local SZX
snapshot on both builds. After two warm-up batches, each build ran
five measured batches of 100 frames. The four demos started from tape,
ran 1,200 frames, then three warm-ups and nine measured batches of 150
frames. Verification ran separately from timing.

The 40 games were selected by World of Spectrum vote count in the local
ZXDB catalog. Of the first 40, ten had distribution restrictions and
eight did not reach a usable scene. Substitutions extended to rank 62.
Back to Skool used demo mode and Match Point used exhibition mode.
The JSON lists media checksums and replay inputs. Setup tokens hold
keys for six frames and release them for six. A suffix like `:80`
changes the hold duration and a standalone `:80` waits 80 frames.
`_`, `!` and `^` mean Space, Enter and Caps Shift. Each heldKeys entry
covers one batch, including warm-ups.

| Workload | Before µs/frame | After µs/frame | Paired saving | Faster rounds |
| --- | ---: | ---: | ---: | ---: |
| 40 games | 760.22 | 718.83 | 3.79% | 16/20 |
| 4 demos | 901.02 | 840.42 | 7.41% | 25/36 |
| BIFROST\* | 821.01 | 839.63 | -0.11% | 18/36 |
| BIFROST\*2 | 919.12 | 875.65 | 11.50% | 23/36 |
| NIRVANA | 793.26 | 756.38 | -0.84% | 18/36 |
| NIRVANA+ | 813.97 | 769.63 | 3.88% | 22/36 |

Group rows average the individual frame times within each round, weighting
each title equally. Before and after are separate medians. Paired saving
is the median percentage reduction across matching rounds. A negative
value means slower. 32 of 40 games had positive median paired savings.
The game savings by process pair were 3.60%, 5.92%, 4.42%, 3.23%.
For demos they were 1.49%, 14.36%, 9.59%, 1.09%.
Timing varied across runs, so treat the sizes of the gains as estimates.

Across 28,000 game frames and 12,000 demo frames, all 4,055,040,000 pixels
and 38,338,593 Float32 stereo pairs matched byte for byte. The demos also
matched at 384 mid-frame beam stops. The comparison included Z80 state,
T-states, fetch counts and attribute write counts at each checkpoint.

## Z80 boards without internal waits

```sh
pnpm run perf --z80 --save tools/out/z80-before.json
pnpm run perf --z80 --compare tools/out/z80-before.json
```

Use the same benchmark code on both revisions. This opt-in set runs one
model from each Z80 family, including the 48K Spectrum as a control. It
loads a small program into writable RAM without firmware. The loop mixes
register work with ordinary memory accesses, an indexed read and DJNZ.
The last two exercise groups of five internal cycles. This measures a
workload rich in internal cycles. Real games vary in instruction mix and
time spent on graphics and sound.

The core now recognises its own empty contention handler. With that handler
it advances all the internal cycles together. Installing a custom handler
restores individual calls, and the Spectrum keeps its address-based check.
The memory and port hooks still handle their own waits.

[Paired measurements](z80-contention-results.json) compare this change with
`b190d45c`. A local runner used four fresh process pairs on one logical
core, rotating the starting title and alternating which build ran first.
Each process ran three warm-ups and six measured batches of 100 frames per
case. The runner also booted the CPC 6128, Toshiba HX-10, Einstein TC-01
and Spectrum 48K from local firmware. These extra boot cases are separate
from the ROM-free command above.

| Group excluding Spectrum | Before µs/frame | After µs/frame | Paired saving | Faster rounds |
| --- | ---: | ---: | ---: | ---: |
| 16 RAM loops | 515.22 | 480.25 | 5.84% | 23/24 |
| 3 firmware boots | 1,284.29 | 1,229.06 | 1.33% | 15/24 |

Before and after are medians of the per-round means, weighting each model
equally. Paired saving is the median percentage reduction between matching
rounds. Fifteen loops improved. The Osborne 1 was essentially flat (−0.08%).
Boot results varied in direction across process pairs.

The Spectrum boot control was 2.49% slower in the mixed run. In separate
single-model runs it was 2.11% faster and the MSX boot was 0.39% faster.
Those checks used three process pairs with four warm-ups and nine measured
batches of 120 frames. Small boot differences were inconclusive.

A separate replay compared CPU state, fetch counts, frame pixels and
Float32 stereo output using SHA-256 digests. All matched across 120 frames
per RAM loop and 360 per boot, totalling 3,480 frames, 399,360,000 pixels
and 2,983,232 stereo pairs. Most RAM loops displayed a static picture.
The verification run drove sound chips and beepers on selected models,
producing 870,769 nonzero stereo pairs.

## TMS9918A pixel expansion

Run the same benchmark file on both revisions. The default run needs no
firmware. It draws all 192 active scanlines with seeded VRAM, separate
tables, a changing backdrop and no sprites in each of the four modes.

```sh
pnpm exec tsx tools/perf/tms9918a.ts --save tools/out/tms-before.json
pnpm exec tsx tools/perf/tms9918a.ts --compare tools/out/tms-before.json
```

For full ColecoVision frames add `--games <directory>` on both runs. Supply
the NTSC BIOS as `ntsc-bios.rom` and the following local cartridge images.
The runner checks cartridge CRCs and never downloads media.

| Game | File | Before µs/frame | After µs/frame | Saved vs dev | Saved vs pre-#253 |
| --- | --- | ---: | ---: | ---: | ---: |
| Antarctic Adventure | `275c800e.col` | 284.96 | 244.63 | 14.61% | 21.28% |
| Frogger | `20502339.col` | 297.51 | 254.68 | 13.12% | 20.15% |
| Galaxian | `987bc7ac.col` | 296.61 | 281.55 | 4.39% | 8.07% |
| Donkey Kong | `3c77198c.col` | 345.35 | 324.77 | 6.14% | 10.89% |
| Four games | | 306.45 | 276.69 | 9.46% | 15.02% |

[Paired measurements](tms9918a-results.json) compare the final renderer with
`dev` at `e6de6f30` and the cumulative result with `b190d45c` before #253
and #254. The games run the full headless machine with scripted controls
after 1,328 startup frames. All four use Graphics II in this replay.
The individual mode timings below isolate the video chip.

| Scene | dev µs/frame | Byte expansion | Skip extra fill | Text and multicolour | Saved vs dev |
| --- | ---: | ---: | ---: | ---: | ---: |
| Graphics I | 152.51 | 37.66 | 32.20 | 32.53 | 78.49% |
| Graphics II | 178.95 | 40.60 | 34.38 | 34.45 | 80.74% |
| Text | 112.60 | 110.02 | 110.47 | 39.58 | 64.72% |
| Multicolour | 51.93 | 51.62 | 51.71 | 20.21 | 61.03% |

In successive stages, the games saved 7.71% from expanding a pattern byte
at a time and 2.90% from removing the redundant backdrop fill. The final
stage saved 64.16% in text and 60.94% in multicolour. The games took 0.89%
longer in that stage alone. A games-only repeat of the last two builds
showed a 0.27% slowdown, with the direction varying between process pairs.

The CLI runs three warm-ups and nine measured batches per case, rotating
the case order. A batch is 200 scene frames or 50 game frames. For this
report a local driver ran four fresh groups of processes on one logical
core, rotating the order of the five builds. The table times are medians.
Savings are the median percentage reduction within 36 matching rounds,
using the mean time across games in each round for the group. The group
improved in every round against both baselines. These timings exclude the
browser and do not predict display FPS.

The separate untimed replay hashes every pixel buffer and VDP status byte.
All five builds matched across 32 frames per scene and 600 per game,
totalling 2,528 frames and 190,611,456 pixels. Comparison fails if the
digests differ or a replay has no picture changes.

## Silent AY advancement

An idle ColecoVision Super Game Module still clocks its AY-3-8910 while
the console's SN76489 plays. When channel amplitudes are fixed at zero,
individual channel taps are off, all periods are one and the envelope is
holding, the AY can advance the tone phase by parity and run just the
noise shifts due. Other periods and moving envelopes keep individual
clocks. Zero input still goes through the selected output filter.

Use the same benchmark files on both revisions. In addition to the four
ColecoVision images and BIOS listed above, the local directory needs a
TC-01 system ROM named `tc01.rom` and two Einstein disks, Galaxoids
(`1f105911.dsk`) and Manic Miner (`4849fe36.dsk`). The runner checks the
cartridge and disk CRCs. Images stay local.

```sh
pnpm exec tsx tools/perf/ay-silent.ts --games tools/out --save tools/out/ay-before.json
pnpm exec tsx tools/perf/ay-silent.ts --games tools/out --compare tools/out/ay-before.json
```

The CLI runs both the app default (`bandlimited`) and unfiltered
(`none`) with the same setting on both ColecoVision chips. It reports
median µs/frame and the change relative to the saved median. Negative
time changes are faster. Use `--verify-only` to skip timing.

### Results

[Paired timings and replay digests](ay-silent-results.json) compare the
change with `d73b2a5c`. Savings below are positive when faster.
Cumulative timings compare the same four ColecoVision games directly
with the code before #253 (`b190d45c`), including #253, #254 and #259.

| Games | Filter | Before µs/frame | After µs/frame | Paired saving | Faster rounds | Cumulative saving |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Four ColecoVision | Bandlimited | 351.34 | 325.89 | 7.77% | 34/36 | 18.28% |
| Four ColecoVision | None | 317.83 | 265.99 | 17.69% | 36/36 | 24.91% |
| Two Einstein | Bandlimited | 581.60 | 582.56 | 0.98% | 26/36 | — |
| Two Einstein | None | 555.35 | 541.06 | 2.42% | 32/36 | — |

| Game | Bandlimited saving | Unfiltered saving |
| --- | ---: | ---: |
| Antarctic Adventure | 7.96% | 18.83% |
| Frogger | 8.49% | 18.94% |
| Galaxian | 7.32% | 17.50% |
| Donkey Kong | 6.89% | 16.23% |
| Galaxoids | −0.91% | 4.80% |
| Manic Miner | 3.21% | 1.18% |

A local driver rotated the case order and alternated builds across four
fresh process groups. Each ran three warm-up and nine measured batches
of 50 frames per case. Before and after are separate medians. Paired
saving is the median reduction within matching rounds, averaging frame
time equally over games in each group first. Separate medians can differ
in direction from the paired result. A repeat with just bandlimited
Galaxoids saved 5.40% in 36 rounds (33 faster), so its result is
inconclusive. All timings are headless and exclude setup and hashing.

### Replay checks

A separate replay compared every pixel buffer, both mixer outputs at
full Float64 precision, the sample count and saved AY state at every
frame boundary. All 12 cases matched across 600 frames each, totalling
7,200 frames, 552,960,000 pixels and 5,649,350 stereo pairs.

The AY produced zero output in all four ColecoVision games. The Einstein
games exercised different loads in both modes. Galaxoids had nonzero
amplitude settings for 74,289 of 529,200 samples and Manic Miner for
493,013. Both produced nonzero AY output. The runner checks amplitudes
and output separately because a filter can keep producing samples when
all amplitudes have returned to zero.

## SN76489 bandlimited output

When no tone or noise divider can expire within a sample, all internal
ticks have the same output. Advance the dividers together and feed that
level to the filter at the first tick's time. This preserves the timing
of writes between samples. A divider due on the final tick still needs
the per-tick path. Noise rate 3 follows tone channel 2.

Use the same benchmark files on both revisions with the four local
cartridges and BIOS listed under TMS9918A pixel expansion. The
`--sn76489` option selects the ColecoVision replays and includes the
SN76489 register and divider state in the comparison.

```sh
pnpm exec tsx tools/perf/ay-silent.ts --sn76489 --games tools/out --save tools/out/sn-before.json
pnpm exec tsx tools/perf/ay-silent.ts --sn76489 --games tools/out --compare tools/out/sn-before.json
```

[Paired measurements](sn76489-results.json) use `ad40641d` as the immediate
baseline, including the silent AY change. Cumulative savings compare
directly with `b190d45c` before #253. The table shows time per headless
machine frame with the app's default bandlimited filtering.

| Game | Before µs/frame | After µs/frame | Paired saving | Faster rounds | Cumulative saving |
| --- | ---: | ---: | ---: | ---: | ---: |
| Antarctic Adventure | 315.47 | 262.67 | 14.15% | 34/36 | 28.49% |
| Frogger | 254.02 | 255.54 | −0.01% | 17/36 | 26.89% |
| Galaxian | 361.01 | 317.42 | 11.51% | 33/36 | 23.17% |
| Donkey Kong | 387.68 | 369.08 | 6.12% | 30/36 | 19.34% |
| All four | 332.10 | 305.42 | 8.40% | 32/36 | 24.13% |
| Three with active SN76489 | 356.46 | 321.84 | 10.57% | 34/36 | 24.13% |

Frogger kept all four channels at maximum attenuation in this window.
It provides a control for the existing silence shortcut. The unfiltered
code path also stayed unchanged. It took 1.44% longer in the mixed run
and 0.90% less time in a separate 54-round comparison. Those results
varied in direction between processes.

A local driver rotated the cases, alternated builds and ran four fresh
process groups with three warm-up and nine measured batches of 50 frames
per case. The unfiltered repeat used six groups. Times are separate
medians. Savings are the median percentage reduction within matching
rounds, averaging the game times per round first for group rows.

A separate replay compared the pixel buffers, full-precision stereo
samples, sample counts and saved AY and SN76489 states on every frame.
Both modes matched across 4,800 frames, 368,640,000 pixels and 3,532,550
stereo pairs. Of the 2,539,316 samples with an active SN76489, 1,846,206
had no divider edge. Only the bandlimited path uses the shortcut.

## TMS9918A sprite rendering

The renderer skips empty pattern bits and clears the priority and
collision buffer only when the first sprite reaches a scanline. Sprite
selection still counts transparent and empty sprites toward the limit
of four. Set bits in transparent sprites still count for coincidence.

[Paired measurements](tms9918a-sprites-results.json) compare full headless
ColecoVision frames against `e5f4b27a` with the SN76489 change. Use the
four cartridges and both audio modes from the SN76489 benchmark above.
The same paired method uses four fresh process groups with three warm-up
and nine measured batches of 50 frames each. Each round weights the four
games equally. The times are separate medians and the savings are medians
of paired percentages. Cumulative savings compare directly to `b190d45c`.

| Audio | Before µs/frame | After µs/frame | Paired saving | Faster rounds | Cumulative saving |
| --- | ---: | ---: | ---: | ---: | ---: |
| Bandlimited (default) | 299.16 | 289.44 | 2.85% | 31/36 | 27.59% |
| Unfiltered | 255.07 | 248.25 | 2.90% | 29/36 | 29.67% |

A separate local replay checked 600 frames per game and audio mode.
All 368,640,000 pixels, 3,532,550 stereo sample pairs, sample counts
and saved AY and SN76489 states matched across 4,800 frames. The VDP
status byte also matched after every active scanline (921,600 checks),
including coincidence and fifth-sprite flags.

To measure just the video chip, use the same runner on both revisions.
These synthetic scenes need no cartridges or BIOS.

```sh
pnpm exec tsx tools/perf/tms9918a.ts --sprites --save tools/out/sprites-before.json
pnpm exec tsx tools/perf/tms9918a.ts --sprites --compare tools/out/sprites-before.json
```

The paired video timings include the Graphics II background and use
200 frames per batch. All seven synthetic scenes matched on pixels and
status over 32 frames each.

| Graphics II scene | Before µs/frame | After µs/frame | Paired saving |
| --- | ---: | ---: | ---: |
| No sprites | 35.68 | 33.20 | 7.15% |
| 8×8 | 46.36 | 44.31 | 4.28% |
| 16×16 | 55.90 | 52.82 | 5.42% |
| 16×16 magnified | 71.61 | 67.29 | 5.87% |

## Audio mixing on machines without a beeper

Machines that always fed zero into the beeper and have a sound chip
can advance the sample clock directly with `generateChipSamples`. They
skip the beeper duty calculation and DC filter. The clock still carries
fractional cycles across instructions. The mixer still handles speech,
a second sound chip, channel splitting, clipping and output as before.
Machines with a beeper or sampled DAC keep the duty calculation even
when muted.

[Paired timings and replay digests](chip-mixer-results.json) compare
against `38eff658`. Use the four ColecoVision cartridges and two Einstein
disks listed under Silent AY advancement. Run the first two commands
on the baseline and the last two on the candidate. The second replay
also checks the ColecoVision SN76489 state.

```sh
pnpm exec tsx tools/perf/ay-silent.ts --games tools/out --save tools/out/mixer-before.json
pnpm exec tsx tools/perf/ay-silent.ts --games tools/out --sn76489 --verify-only --save tools/out/mixer-sn-before.json
pnpm exec tsx tools/perf/ay-silent.ts --games tools/out --compare tools/out/mixer-before.json
pnpm exec tsx tools/perf/ay-silent.ts --games tools/out --sn76489 --verify-only --compare tools/out/mixer-sn-before.json
```

| Games | Audio | Before µs/frame | After µs/frame | Paired saving | Faster rounds |
| --- | --- | ---: | ---: | ---: | ---: |
| ColecoVision (4) | Bandlimited | 304.01 | 300.63 | 2.20% | 25/36 |
| Einstein (2) | Bandlimited | 588.91 | 573.47 | 2.66% | 29/36 |
| All six | Bandlimited | 404.46 | 394.26 | 2.10% | 31/36 |
| ColecoVision (4) | Unfiltered | 269.40 | 259.92 | 3.61% | 31/36 |
| Einstein (2) | Unfiltered | 554.22 | 541.37 | 1.63% | 27/36 |
| All six | Unfiltered | 363.78 | 357.26 | 2.00% | 25/36 |

For the table a local driver alternated baseline and candidate batches
in separate processes and rotated the game order. Each of four fresh
process pairs ran three warm-up and nine measured batches of 50 frames
per case. Times are separate medians of mean headless frame times,
weighting games equally. Savings are median percentage reductions within
paired rounds. The other eight machines using this path were not timed.

Across the 600-frame replays for each game in both modes, all 552,960,000
pixels, 5,649,350 stereo pairs, per-frame sample counts and saved AY and
SN76489 chip states matched. Galaxoids and Manic Miner both produced
nonzero AY output. The separate `audio.ts` control with Spectrum beeper
and sound chip workloads matched all 93,625 stereo pairs.
