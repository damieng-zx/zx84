# Adding a machine

This is the definition-of-done checklist for the "machines as hardware" layout.
Adding a machine — including a 6502-based one — touches a new
`src/machines/<name>/` folder, the three catalogue declarations (`MachineKind`
in `machines/machine.ts`, the model type/union member in `models.ts`, the
`registry.ts` entry), optional `ui/` contributions, an optional new
`debug/<family>/` module, and the lists that *present* the machine (the model
picker, the UI manifest when it contributes UI, the README table, the machine
index and its sheet under `docs/machines/`, and the image tools). It never changes a shell file, a generic
component, or a core to add a machine: those bind to services, descriptor
capabilities and the catalogue. If you find yourself editing one of those, stop —
the seam you need already exists (or belongs in your machine folder).

The catalogue is genuinely all there is to *define*, and drift is a **compile
error, not a runtime surprise**. `registry.ts` derives the union of its entries'
`kind`s and `models` and asserts each is *exactly* `MachineKind` / `MachineModel`
(an `AssertEqual` that only accepts both directions); it also asserts no two
entries claim the same model or kind. Add a model to `models.ts` without a
registry entry, register one the union does not name, or list one twice, and
`tsc` fails — there is no machine that 404s only when a user selects it.

The presentation lists cannot define a machine either. The UI manifest's keys
are typed by `MachineKind`, the model picker's `MODEL_LABELS` is exhaustive over
`MachineModel`, and `tests/ui/model-menu.test.ts` proves the picker reaches every
registered model exactly once.

`pnpm run depcheck` enforces a different boundary (a machine folder may not import
UI/state/shell); it does **not** check the catalogue. `tsc` owns the catalogue.

## The mental model

A machine folder is a motherboard. It instantiates commodity chips from
`src/cores/`, owns its custom silicon and peripherals, wires port decode and
interrupts, and exposes everything above it through **services** — never by
letting the shell/UI/MCP narrow to your concrete class. The generic panes bind
to `machine.services` and your `descriptor.ui` capability flags; they must stay
machine-blind.

## Checklist

### 1. Create the folder `src/machines/<name>/`

Populate it as a motherboard (omit what your hardware lacks):

- `<name>-machine.ts` — the machine class. Extend the base for its CPU family —
  `Z80MachineBase`, `M6502MachineBase`, `M6809MachineBase`, `Mcs48MachineBase` or
  `Tms9900MachineBase` (`src/machines/shared/`), which extends
  `BaseMachine` (frame loop, pacing, turbo, audio back-pressure, debug-field
  storage) — and implement the `Machine` SPI from `machines/machine.ts`. The
  family base answers the CPU-facing debug seams (`cpuCycles`, `stackPointer`,
  `cpuPc`, `interruptedPc`) from your `cpu` and `memory` fields, so the machine
  declares those two and supplies what differs. Own your `runFrame()`: poll chip
  interrupt flags and call `cpu.interrupt()` yourself (the audited model — cores
  never call back into the machine). Keep `cpu.portInHandler`/`portOutHandler`
  and the `cpu.read`/`cpu.write` bus hooks as direct closures — they are tier-1
  hot paths. Override `peekOpcode()` when an opcode could be fetched from a page
  whose reads have side effects (the BBC, C64, Plus/4 and VIC-20 machines do),
  and call `completeFrame()` at the top of a native `saveState`, so a state is
  always taken between frames.
- Custom silicon and support files as needed: `ula.ts`/`gate-array.ts`/`vdp`
  wiring, `contention.ts`, `variants/`, `memory.ts`, `io.ts` (the port-decode
  if-chain), `keyboard.ts`, `peripherals/`, `snapshots/`, `tape-loader.ts`.
  Commodity chips come from `src/cores/`; format codecs from `src/media/`.
- `models.ts` — your family's model-classification helpers. The `MachineModel`
  union members themselves live in the top-level `src/models.ts` (step 6).

A machine folder is an **island**: it may import its own folder, the SPI
(`machine.ts`), `base-machine.ts`, `registry.ts`, `shared/`, its CPU family's
`src/debug/<family>/` module, `src/cores/`, `src/media/`, and `src/utils/` — and **nothing** from
another machine folder, UI, state, the store, the shell, or solid-js. (`ui/` is
the sole exception — see step 4.) `pnpm run depcheck` enforces this.

### 2. `descriptor.ts` — pure metadata + factory

Export a `MachineEntry` (and a reusable `descriptor(model)` function). It is
imported only by `registry.ts` and **must stay headless-safe** (no solid-js, no
reactive state — the MCP/Node/test builds import it). Provide:

- `kind`, `models`, `descriptor(model)` (screen geometry + `cpuFamily` +
  `MachineUiCapabilities`), `load()`, `romSources(model)`.
- Keep metadata synchronous. In `async load()`, dynamically import the board
  and return a factory taking `(model, display, locale)`. See
  `src/machines/apple1/descriptor.ts`. For multiple boards, import one family
  factory as in `src/machines/coco/descriptor.ts`. Only Spectrum imports its
  board eagerly. The shell loads other boards in parallel with their ROMs.
- Optional `detectModelForRom(data, current)` if a raw system-ROM drop should
  boot your family (ROM-size → model classification lives here, not the shell).

Fill in `descriptor.ui` (`MachineUiCapabilities`) honestly — those flags are how
the generic panes adapt (`builtinDisk`, `cartridge`, `tape: 'deck' | 'instant'`,
`colorMapChoice`, `romPages`, `memoryRegions`, `hiddenPanes`,
`mouseTypes`, `lightSensorTypes`, `statusLeds`, …). No pane should ever need to learn your `kind`.

Two of those flags are worth calling out because they are the pattern for
everything that used to be a per-machine branch in a generic pane:

- **A colour choice** is `colorMapChoice: { setting, options }` — the persisted
  setting key and the drop-down's options, in display order. The Display pane
  draws it generically; a mono machine omits it and the control is hidden. Never
  add a `Switch` on a machine family back to the pane.
- **Snapshot save formats** are not listed in `ui.saveMenu` at all. A machine
  reports them through `SnapshotService.formats()` (each `canSave` entry becomes
  a Save-menu item), so supporting a new snapshot format is a change to your
  service, not to a shared menu or a UI table. `ui.saveMenu` names only the
  non-snapshot exports (screens, RAM, recorded tape, printer).

A capability is a promise the machine has to keep, and
`tests/machine-capabilities.test.ts` holds you to the ones that can be checked
mechanically — every registered model at once. Declaring `mouseTypes` without
an `InputService.mice` to route them, `lightSensorTypes` without an
`InputService.lightSensor`, or a `statusLeds` entry your frame probe
never drives, gives a pane that looks broken rather than absent; that test is
what stops it shipping.

### 3. `services/` — the surface everything above binds to

Implement `MachineServices`. Each service reaches your machine's internals (same
folder — allowed) and is consumed only on cold paths (user actions / once per
frame):

- `media` — file routing (`accepts()` + `mount()`); owns ALL of "which device
  inside this machine" for every extension × enabled-peripheral combination.
- `roms` — system-ROM slots + optional cartridge slot.
- `tape` / `disks` / `snapshots` — return the service, or `null` when the
  hardware isn't fitted. Optional SPI hooks (`disks.formatBlank?`,
  `snapshots.saveSync?`, `armBootTrap?`) are presence-detected by the shell.
- `debug` — a `DebugService` for your CPU family, backed by a
  `src/debug/<family>/` module (step 5).
- `input` — map host key/mouse/joystick events onto your own hardware.
- `probe` — a `FrameProbe` whose `sample()` fills the shared `FrameIndicators`
  struct and **allocates nothing** (tier-3 hot path); `frameTick()` does the
  once-per-UI-frame device bookkeeping.
- `inspect` — a `MachineInspection` with the pull-on-demand read-only views the
  debug panes and the MCP's `basic_listing`/`basic_vars` tools bind to: the
  memory map (`memoryMap`), the BASIC program and variables (`basicListing`,
  `basicVars`), `hasSysvars`, and the Font pane's `romFontCandidate`. Unlike the
  probe these may allocate freely and are read only when a pane is open or a
  tool is called, so the BASIC parsers live here, not in `sample()`. Every
  member is optional — omit what your machine has nothing to report for, and the
  panes/tools decline. Omit `inspect` entirely if that is everything.

### 4. Optional `ui/` contributions

A machine's `ui/` subfolder is the ONLY place its files may import solid-js and
the shell/state layers. Put Hardware-pane sections, sysvars/BASIC panels, an
on-screen keyboard, and per-family debug panels here. Register them in the
UI-side manifest `src/ui/machine-ui.ts` (`kind` → lazily-imported
components) — that manifest is the single sanctioned exception to
"components never import a machine folder". A `ui/` file that needs its concrete
machine narrows the shell's handle itself (see `spectrum/ui/active.ts`).

**Add-ons go in the Peripherals pane, not a Hardware-pane section.** Anything
that was sold separately — a disk or microdrive interface, an expansion card, a
RAM pack, a sound or speech board, a printer, a freeze cartridge — is declared
as data: list it in `descriptor.ui.peripherals` (a `PeripheralInfo` each; keep
the list in the machine's `add-ons.ts`) and give its setting
`pane: 'peripherals'` in `src/store/settings.ts`. The pane draws a switch or a
list for it and fits it by its `fit` (`live` re-pumps `applySettings`, `rebuild`
rebuilds the machine), removing whatever its `excludes` names. Only if it needs
more — a ROM load then a reset, a freeze button, a printout, several rows on one
setting — add a `ui/add-ons.tsx` exporting a `PeripheralUi` (appliers, controls,
accessories, details by peripheral id) and register it as the manifest's
`Peripherals` loader. `tests/shell/peripherals.test.ts` checks every model's
list against the settings catalogue. The Hardware pane keeps only facts of the
board itself (a board issue, a CRTC type, the RAM on the board).

### 5. Optional new `debug/<family>/` (new CPU family)

If your machine's CPU isn't already supported (i.e. not `z80`, `m6502`,
`m6809`, `mcs48` or `tms9900`):

- Add `src/debug/<family>/` — the disassembler, step-over/step-out reasoning,
  trace formats, register descriptors, and the family's **text formatting**
  (`stepLine`, `regsText`, `regsSummary`) for that family. This is shared
  substrate; any machine of that family imports it.
- Set `descriptor.cpuFamily` to the new family and extend the `CpuFamily` union
  in `machines/machine.ts`.
- Implement the whole of `DebugService`. Beyond stepping and disassembly it
  carries the seams that keep the hosts family-blind:
  `getReg`/`setReg` (register poking by the family's own names),
  `returnStack`/`returnFromCall` (the RET/RTS chain, used by the reset trap and
  respond-mode traps), and `ports` — return `null` there if your CPU has no I/O
  port space and memory-maps its hardware instead (any 6502), and the MCP
  `port_in`/`port_out` tools say so rather than failing.
- A register panel is **optional**: `src/ui/components/Registers.tsx` maps
  `cpuFamily` → panel and falls back to `GenericRegisters`, which renders
  whatever `RegisterSnapshot` reports. Your machine is debuggable in the UI the
  day its `DebugService` lands; add
  `src/ui/components/registers/<Family>Registers.tsx` and one line in that map
  when you want a hand-laid-out one (`Z80Registers.tsx` is the model).

**Worked example — the 6502, first used by the BBC:** `src/machines/bbc/` follows
steps 1–4, `src/debug/m6502/` has the disassembler, register descriptors and
`M6502DebugService`, and the descriptor sets `cpuFamily: 'm6502'`. Nothing under
`mcp/` or `src/ui/` changes: the MCP `registers`/`step`/`disassemble`/trap tools,
the breakpoint list, the memory pane and the register panel all bind to
`DebugService`. `tests/mcp/cpu-family-decoupling.test.ts` holds that line — it
drives the trap system and the shared formatters with a fabricated non-Z80
service, so a Z80 assumption creeping back into a host fails there.

The one deliberate exception is the MCP `frame_trace` tool, which is Spectrum
hardware forensics (per-instruction contention attribution) behind the
`activeSpectrum()` narrowing, not a generic debug tool.

### 6. Register it (the catalogue)

Three declarations, in this order — `tsc` checks each against the others:

- `src/machines/machine.ts` — add your family's `kind` to the `MachineKind`
  union. A new kind is a new hardware family, not just another model.
- `src/models.ts` — add your model type and its union member to `MachineModel`
  (plus any leaf helper like an `isBbcModel` guard). The union is half of the
  proof: extend it and forget the registry and `RegistryCoversModels` fails.
- `src/machines/registry.ts` — one `import` + one array entry. Export the entry
  as `export const <name>Entry = { … } satisfies MachineEntry` with a literal
  `models: [...] as const`: the registry compares that list against the
  `MachineModel` union at compile time (and the `kind` against `MachineKind`),
  rejects a model that is registered but absent from the union, in the union but
  in no entry, or owned by two entries, and rejects a kind no entry claims.
  `pnpm run depcheck` does not check this; `tsc` does.

### 7. Present it (the lists that make it reachable)

None of these is a definition; each is held to the catalogue.

- `src/ui/panes/model-menu.ts` — add a `MODEL_LABELS` entry and a
  `modelEntry(...)` under the right maker group. A model missing here exists but
  cannot be selected: `MODEL_LABELS` is a `Record<MachineModel, string>` (so a
  missing or extra label is a `tsc` error) and `tests/ui/model-menu.test.ts`
  proves the menu reaches every registered model exactly once.
- `src/ui/machine-ui.ts` — only if you contribute `ui/` components (step 4). Its
  keys are typed against `MachineKind`, so a renamed kind fails `tsc`.
- `README.md`, `docs/machines/README.md` and `docs/machines/<name>.md` — the
  compact table entry, the index row with its model ids, and the sheet (step 9).
  `tools/check-readme-machines.ts` fails when a registered model or a sheet on
  disk is undocumented. Add the machine to the tables in
  `docs/developer-tools.md` too.

### 8. ROM sources

List each model's system-ROM image URLs in `descriptor.romSources(model)`. The
shared `rom-manager` fetches, caches (IndexedDB), concatenates, and persists them
generically; peripheral ROMs go through `AuxRomRequest` from your `prepare()`/
`bootRoms()` hooks.

The offline picker uses these same hooks. If an add-on needs a setting to
request its firmware, include that configuration in
[the offline catalogue](../tools/offline/firmware.ts). After changing hosted
files, run `pnpm exec tsx tools/offline/measure.ts` and check in the updated
byte counts. The production build reads those sizes without network access.

### 9. The machine sheet and its pictures

Every machine has a sheet under `docs/machines/` — start from `TEMPLATE.md` — and
links from the README's table and the machine index. It opens with two pictures: the machine at its
boot prompt and the on-screen keyboard the pane draws (omit the picture where
the machine has no keyboard contribution).

Generate both rather than pasting screenshots:

```
pnpm exec tsx tools/machine-images.ts screen    # every machine's boot screen
pnpm exec tsx tools/machine-images.ts keyboard  # needs `pnpm exec vite --port 5199`
pnpm exec tsx tools/add-machine-images.ts       # put them in the sheets
pnpm exec tsx tools/verify-machine-images.ts    # every reference resolves
```

Add the new machine to `SHOTS` in `tools/machine-images.ts` and to `PAIRS` in
`tools/add-machine-images.ts` in the same commit, so the sheet and its pictures
stay in step. Screens come straight from the machine's frame buffer; keyboards
are the real faces captured headless through `tools/cdp.ts` (a Chromium-family
browser is needed for those).

Pictures are embedded **without** a `width` or `height` attribute, so each draws
at its natural size and is never resampled. The keyboard captures are generated
at the width of a docs column (`TARGET_WIDTH` in `tools/machine-keyboards.ts`),
which keeps the key legends crisp; a larger capture would be scaled down by the
renderer and blur them. `tools/verify-machine-images.ts` fails on any sheet that
adds a size attribute back.

`tools/check-readme-machines.ts` is the companion check for the README and the
machine index: it fails if a registered model id or a sheet on disk is not
documented.

## What NOT to touch

Nothing else. In particular: no edits to `src/cores/` (add a *new* core only if
your machine uses a genuinely new commodity chip), `src/shell/*`,
`src/frame-bridge.ts`, `src/ui/*` generic panes, `src/state/*`,
`src/media/*`, or another machine's folder. If a generic pane can't express your
machine, add a `descriptor.ui` capability flag it can read — don't branch on
`kind`.

## Gates

Run all three green before considering it done:

```
pnpm exec tsc --noEmit    # clean
pnpm exec vitest run      # 0 failed
pnpm run depcheck         # 0 violations, 0 exceptions
```

`depcheck` is the structural proof: if your machine folder leaked an import into
UI/state/shell, or a pane learned your `kind`, it fails.
