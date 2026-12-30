# ZX84 — Codex Guidelines

You may learn how old hardware works from other open source emulators. You may not copy code from them.

## Architecture

The codebase is layered "machines as hardware, components as chips" — see
`docs/adding-a-machine.md` for the new-machine checklist, and `docs/README.md`
for every other guide. Dependencies point strictly downward and the boundaries
are enforced mechanically (`pnpm run depcheck`, zero exceptions).

### Layer map

- `src/cores/` — **commodity silicon only**: chips that shipped in more than one
  machine: CPUs (Z80, 6502 and 65C02, 6809, 8048, TMS9900), video (TMS9918A, V9938, 6845, 6847,
  VIC-II), sound (AY-3-891x, SN76489, SID, SAA1099, TMS5200 speech), disk controllers (uPD765A,
  WD179x/1772, Intel 8271) and I/O (8255, 6522, 6526, 6820, TMS9901, Z80 CTC). Pure —
  imports only other cores, `src/media/` *types*, `src/utils/`.
  Custom silicon that only ever existed in one machine (the Spectrum's Ferranti
  ULA, the CPC's Amstrad gate array, the microdrive) is **not** here — it lives
  in that machine's folder.
- `src/machines/<name>/` — **one folder per machine = a motherboard**. Everything
  specific to that machine: the machine class (extends its CPU-family base,
  which extends `base-machine.ts`), its
  custom silicon (`spectrum/ula.ts`, `cpc/gate-array.ts`), `contention.ts`,
  `variants/`, `memory.ts`, `io.ts` (port decode if-chain — hot, load-bearing),
  `keyboard.ts`, `peripherals/`, `snapshots/`, `tape-loader.ts`, per-family
  `models.ts` helpers, `descriptor.ts` (pure metadata + factory), `services/`
  (the service surface), and `ui/` (Solid contributions — the ONLY machine files
  allowed to import solid-js and the shell/state layers). A machine folder is an
  island: it never imports another machine folder, nor UI/state/store/shell.
- `src/machines/machine.ts` — the **SPI**: `Machine`, `MachineServices`, the
  service interfaces (media/roms/tape/disks/snapshots/debug/input/probe),
  `MachineDescriptor` + `MachineUiCapabilities`, `MachineHost`, `MachineEntry`.
- `src/machines/base-machine.ts` — shared driver loop (frame pacing, turbo pump,
  audio back-pressure, lifecycle, debug-field storage). Untouched by machines.
- `src/machines/shared/z80-machine-base.ts` / `m6502-machine-base.ts` /
  `m6809-machine-base.ts` / `mcs48-machine-base.ts` /
  `tms9900-machine-base.ts` — the
  CPU-family bases every machine extends. They answer the CPU-facing debug seams
  (`cpuCycles`/`stackPointer`/`cpuPc`/`interruptedPc`, the 6502's deferred access
  stamps) from the machine's `cpu`, so a machine supplies only its frame loop,
  port decode and bus hooks.
- `src/machines/shared/cbm/` — what the Commodore 8-bits share. `cbm-machine.ts`
  is the base of all five machines (the Datasette, the disk drives, program
  loading, turbo, frame end); `drive-bus.ts` keeps the drives whatever bus they
  are on, the serial bus in `serial-bus.ts` or the PET's IEEE-488; `vic-ii-machine.ts` adds the board the C64
  and C128 have in common (VIC-II, SID, both CIAs, their frame loop). The media,
  input, ROM and frame-probe services are here too, and a machine passes in its
  own formats and ports. Each machine keeps its own CPU bus hooks and port decode.
- `src/machines/shared/acorn/` — what the BBC Micro and the Electron share.
  `acorn-machine.ts` is the base of both (the cassette and its turbo, the
  analogue joysticks, SHIFT+BREAK, the border, the drive count, frame end, the
  common part of a snapshot); `wd1770-interface.ts` is their WD1770 disc
  interface. The disc, media, input, ROM and frame-probe services are here too.
  Each machine keeps its own chips, frame loop, CPU bus hooks and port decode.
  Their bitmap-mode text reader is `src/ocr/acorn-bitmap.ts`.
- `src/machines/shared/apple/` — the Disk II controller and drives (`disk2.ts`)
  and turbo while loading (`load-turbo.ts`), which the Apple II and the Apple III share. Each machine passes in its drive
  count and clock and decodes its own drive selects.
- `src/machines/shared/sam/` — the board the Color Computer and Dragon share: the
  6809, MC6883 SAM and 6847. (The SAM Coupé is unrelated: `sam-coupe/`.)
- `src/machines/registry.ts` — the **parts catalog**: one entry per
  `MachineKind`, with a literal list of that family's `MachineModel`s.
  Compile-time assertions hold it to the `MachineKind` union in
  `machines/machine.ts` and the `MachineModel` union in `src/models.ts`. Stays
  headless-safe.
- `src/media/` — format codecs → neutral models: `floppy/` (`DskImage`,
  DSK/HFE/SCP/MGT/TRD/SCL, `disk-detect.ts`, `floppy-sound.ts`), `tape/`
  (TAP/TZX/CSW deck + `.cas`), `zip.ts`. Pure — imports only media + utils.
- `src/shell/` — the host: `context.ts` (shared machine handle + managers),
  `lifecycle.ts` (create/switch/destroy, pause/turbo, stepping, refresh state),
  `media.ts` (zip/picker/dispatch/persistence + transport wrappers),
  `settings.ts` (SettingsView pump), `rom.ts` (fetch/cache/persist). Reaches
  machines **only** through `machine.services` and the SPI/registry — never a
  concrete machine folder.
- `src/state/` — Solid reactive stores (machine, debug, disk, tape, activity,
  microdrive). Shared flat signal bags; the *writers* are generic (shell + probe).
- `src/store/` — settings + IndexedDB persistence.
- `src/ui/` — generic UI: `panes/` hosts panes and `components/` hosts reusable
  elements. Bind to `machine.services` and the descriptor's `ui` capabilities;
  never import a concrete machine or branch on machine kind. `machine-ui.ts` is
  the UI-side manifest mapping a kind → its
  lazily-imported `ui/` contributions (the sole sanctioned exception).
- `src/frame-bridge.ts` — the generic per-frame consumer of each machine's
  `FrameProbe`; owns presentation policy (LED latch, formatting, diffing).
- `src/managers/` — `debug-manager` + `rom-manager`: generic orchestration.
- `src/models.ts` — the `MachineModel` union manifest + leaf helpers
  (`isCpcModel`, …). Per-family helpers (`is128kClass`, `isPlusDCapable`, …)
  live in each machine's own `models.ts`.
- `src/debug/` — machine-agnostic debug tools (BASIC parser) plus per-CPU-family
  debug substrate in `src/debug/<family>/`
  (`z80/`: `disasm.ts` disassembler + `service.ts` `Z80DebugService`/`z80Cpu()`,
  step-over/out logic, register surface — shared by every Z80 machine;
  `m6502/`, `m6809/`, `mcs48/` and `tms9900/`: the same for those CPUs). A
  machine may import its *family* module — that's substrate, not another
  machine. Imports only cores, utils, and machine SPI *types*. These tools take
  `Uint8Array`, not `ByteReader`.
- `src/ocr/` — machine-specific screen OCR engines, each returning neutral text
  and styling data from display memory.
- `src/display/` — Canvas and WebGL renderers with upscaling shaders (xBR, ScaleFX/MMPX, Depixelize, Contour).
- `src/emulator.ts` — a thin **compatibility shim** (re-exports shell + state),
  retained only because `frame-bridge.ts` and its module-mock tests still import
  from it. New code imports from `@/shell/*` and `@/state/*` directly.
- `mcp/` — MCP server (persistent Node process; `mcp/server.ts` entry, tools
  under `mcp/tools/`). Binds to `state.spec.services`; `mcp/concrete.ts` is the
  single sanctioned module that narrows to a concrete machine.

### Services model (UI binds to services, never machine kinds)

Everything above the machine layer reaches machine internals through
`machine.services` and the descriptor's static
`ui` capabilities — never by narrowing to a concrete machine or testing
`machine.kind`. A machine that lacks a piece of hardware returns `null` for that
service (or omits an optional SPI hook) and the pane hides/disables itself. The
only concrete narrowings left are the two sanctioned seams: `mcp/concrete.ts`
(bench-probe machine-specific MCP tools) and `machines/spectrum/ui/active.ts`
(the Spectrum's own `ui/` contributions reaching their machine).

### Hot-path rules

- **Tiers 1–2 are untouchable** (per-t-state exec + memory access, per-scanline
  render). No interface sits between a machine and its chips, memory, or port
  handlers; inside a machine, code refers to concrete `this.ula`/`this.fdc`
  fields, never through its own service interfaces.
- **The `Machine` SPI is consumed only on tiers 3–4** (once-per-frame probe +
  user actions). `FrameProbe.sample()` overwrites one preallocated
  `FrameIndicators` struct and allocates nothing. Services may allocate freely.

### Memory architecture

`SpectrumMemory` lives at `machines/spectrum/memory.ts`. Each of the 8 × 16KB
RAM banks is the single authoritative source for its data. The Z80 address space
is a 4-slot view into those banks (and ROM pages), updated O(1) on each bank switch.

- **Z80 execution** — must go through `memory.readByte(addr)` / `memory.writeByte(addr, val)`. These do the slot/paging lookup.
- **Debug tools and UI** — use `Uint8Array` directly via the SPI: `machine.memory.snapshot()` for a full 64KB view, or `machine.memory.getRamBank(n)` for a specific bank.
- **`memory.snapshot()`** allocates a fresh 64KB `Uint8Array` — don't call it from hot paths (e.g. per traced instruction). The trace path goes through `machine.services.debug` (disassembly reads just a few bytes).
- **Multiface / VTX overlays** use `memory.setSlot0(overlay)` / `memory.restoreSlot0()` to temporarily replace slot 0. Pass `skipSlot0 = true` to `bankSwitch()` while an overlay is active.

## Build and type-checking

The project uses **pnpm** (version pinned by `packageManager` in
`package.json`; `pnpm-lock.yaml` is the lockfile). Don't use `npm`/`npx` — they
would write a `package-lock.json`. Install with `pnpm install`; packages whose
install scripts may run are listed under `allowBuilds` in `pnpm-workspace.yaml`.

```
pnpm exec tsc --noEmit    # type-check (no output = clean)
pnpm exec vite build      # production build
```

## Fix broken tools, don't work around them

We do not struggle past broken tools — we fix the tool. If a tool (the MCP
server and its `type`/`ocr`/`screenshot` helpers, a build step, a test harness,
a script) misbehaves or gives unreliable output, **stop and fix the tool at its
root cause** before continuing the task that surfaced it. Squinting at garbled
output, retrying, or hand-compensating for a flaky tool wastes time and hides
real bugs. A reliable toolchain is a prerequisite, not a nice-to-have.

## Writing tests

Tests must be written critically against a known-correct specification, not as a mirror of the current implementation.

- **Don't blindly assert existing behaviour.** Before writing an assertion, verify the expected value is correct — check the hardware spec, reference docs, or a trusted external source. If the code under test is wrong, the test should catch it, not encode the bug.
- **Derive expectations independently.** Work out the correct result yourself (or from spec) and hard-code that value. Never call the function under test to generate the expected value.
- **Prefer edge cases over happy paths.** The interesting bugs live at boundaries: overflow, underflow, wrap-around, flag interactions, off-by-one errors. Cover those first.
- **One clear failure message.** Each test should have a single, obvious reason to fail so the diagnostic points directly to the broken behaviour.
- **Tests that can never fail are useless.** If an assertion can only fail when you've already broken the test itself, delete it.

## Branching and releases

### Branch management

- **`dev` is the long-lived integration branch.** All PRs branch from and merge
  into `dev`. `main` tracks released code — the release commit lands there, and
  `dev` runs ahead of it between releases. **Merging to `main` auto-deploys to
  production** (see [Releasing](#releasing) below).
- **Starting new work: sync `dev`, then create a sibling worktree from its tip.**
  First bring `dev` up to date (`git fetch origin && git checkout dev && git pull`),
  then create a new sibling worktree branched off the freshly-synced tip
  (`git worktree add ../<branch> -b <branch> dev`). Never edit or commit in the
  shared working tree.
- **Branch naming** mirrors the Conventional Commit types (`feat:`, `fix:`, …).
  `<name>` is short kebab-case (e.g. `feature/tape-fast-load`, `fix/gx4000-palette`):

  | Prefix | Use for |
  | --- | --- |
  | `feature/<name>` | New features |
  | `fix/<name>` | Bug fixes |
  | `chore/<name>` | Maintenance: deps, tooling, build, config |
  | `docs/<name>` | Documentation only |
  | `refactor/<name>` | Internal restructuring, no behaviour change |
  | `perf/<name>` | Performance work |

### Releasing

Production is **main-driven**: Cloudflare auto-deploys `main`, so merging the
release commit into `main` — the repo's convention is a `dev` → `main` PR —
*is* the deployment. Merging to `dev` alone never touches production.

A tag-triggered `Deploy to Cloudflare` workflow also exists
(`.github/workflows/deploy.yml`) as an explicit way to publish one exact
commit, but normal releases do not use it.

The app version lives in **two** places that must stay in sync:

1. **`package.json`** — the `version` field (single source injected into the app as
   `__APP_VERSION__` via `vite.config.ts`, rendered as the version superscript).
2. **`src/ui/panes/ChangelogPane.tsx`** — the top entry of the hand-maintained
   `CHANGELOG` array. This one does *not* derive from `package.json`, so it silently
   drifts if you forget it.

**Steps:**

1. Bump `version` in `package.json` (e.g. `0.11.0` → `0.12.0`).
2. Add the matching new entry at the top of the `CHANGELOG` array in
   `src/ui/panes/ChangelogPane.tsx`.
3. Verify locally: `pnpm exec vitest run` (green) and `pnpm exec tsc --noEmit` (clean).
4. Commit both files (`git commit -F <tempfile>`) and merge `dev` into `main`
   via a PR (`gh pr create --base main --head dev`, then `gh pr merge --merge`).
5. The merge auto-deploys production. Confirm the live version superscript and
   changelog match the release.

Version numbers follow the existing `MAJOR.MINOR.PATCH` scheme.

The library **catalog** (R2) is deployed separately and only when catalog data
changes — it is unaffected by app releases:

```sh
pnpm run deploy:catalog
```

## Workflow rules

- **The shell is PowerShell, and `bash` on PATH is the wrong bash.** Commands run
  through PowerShell on Windows. There is a usable Git bash, but you must give
  its full path — the bare word `bash` resolves to WSL's
  `C:\WINDOWS\system32\bash.exe`, which cannot see the repo or Windows paths:
  `& 'C:\Program Files\Git\bin\bash.exe' -c 'cd /f/src/zx/zx84 && git status'`.
  Use it whenever a command needs real bash quoting. Do not assume a step
  "using bash" actually ran in bash: if it went through PowerShell, its quoting
  rules were PowerShell's.
- **No `cd` in commands.** Don't prefix commands with `cd /path &&`. It breaks the permission model. Qualify file paths on the command itself (e.g. `pnpm exec tsc --noEmit` run from the project root).
- **Never commit.** Do not run `git add`, `git commit`, or `git push` unless the user explicitly asks. The user manages their own commits.
- **Run the full test suite before any commit, and only commit when it's green.** Before running `git commit`, run `pnpm exec vitest run` and confirm `0 failed`. If anything fails — even a test unrelated to your change — stop and surface it; do not commit over red tests. `pnpm exec tsc --noEmit` should also be clean.
- **Commit messages go in a file, every time — never as `-m "..."`.** Inline
  `-m` is the single most reliable way to corrupt a commit: any quote, `$`,
  backtick or non-ASCII character in the message is parsed by PowerShell first,
  and a stray `"` silently turns words into pathspecs (`error: pathspec 'the'
  did not match any file(s)`). Write the message to a file, then
  `git commit --only -F <file> -- <files>`. The same applies to `gh pr create
  --body-file` and to any heredoc — do not build either inline.
- **`git commit --only -F <file> -- <files>`: options first, then `--`, then paths.** Never place `-F` after `--` — it won't be recognised as an option there. Multiple Codex instances may share this working tree, so the index can already contain files staged by another instance. `git add` followed by `git commit` sweeps those in. `git commit --only -F $env:TEMP\commit-msg.txt -- AGENTS.md src/foo.ts` commits *only* the listed paths with the given message, leaving everything else in the index untouched. Always run `git diff --cached --name-only` first as a sanity check.
- **For PRs, write the description to a temp file and use `gh pr create` with `--body-file`.** The full command is `gh pr create --title "feat: short title" --body-file <tempfile> --base main`. Never inline multi-line descriptions in the shell command; they will be truncated or corrupted.
- **Present options for non-trivial features.** If there are multiple reasonable approaches, describe them and let the user choose — don't silently pick the smallest diff.

## Common pitfalls

- **Port 0xFE is shared**: keyboard reads and tape EAR reads both hit the ULA port. Distinguish by the high byte of the port address (0xFF = no row selected = EAR-only read; anything else selects keyboard half-rows).

- **Memory access layer**: only the Z80 execution path uses `readByte`/`writeByte`. Debug tools (`src/debug/`), UI components, and snapshot code use `Uint8Array` directly — either a `snapshot()` or a specific bank array. Don't add `ByteReader` parameters to debug tool functions.

- **Contention models differ**: Ferranti ULA (48K/128K/+2) vs Amstrad gate array (+2A/+3) have different contention patterns, different contended banks, and different IO contention rules. Check `machines/spectrum/contention.ts` before touching timing-sensitive code.

- **Port decode is hot**: `machines/spectrum/io.ts` (and each machine's `io.ts`) wires CPU port I/O to the cores as an ordered if-chain whose early returns prevent double-decode. It's a tier-1 hot path — no interfaces, no logic changes beyond the wiring.

- **FDC drive aliasing**: on the +3, units 2/3 alias to physical drives 0/1 (`physUnit = unit & 1`). Use the alias for all physical resource access (disk images, track positions); keep the original logical unit for ST0/ST3 result bits.

- **`romPages` indexing**: for +2A/+3 (4 ROM pages), the 48K BASIC ROM is page 3. For 128K/+2 (2 ROM pages), it's page 1. `spectrum.romFont` (on `machines/spectrum/spectrum.ts`) handles this correctly — use it rather than indexing `romPages` directly.
