# Plan: GCE / Milton Bradley Vectrex

Status: **Phases 1-5 (MC6809 core, 6809 debug family, 6522 extensions, machine
skeleton, analogue board + CPU raster) done; the boot logo, Mine Storm, Test
Rev. 4 and Clean Sweep draw correctly headless, and Vectrex_EMU's hardware
test carts match their photos. Phase 6 done: both four-button controllers
(keys, pad, gamepads) and the AY + DAC sound work. Display path decided (GPU vector renderer); system ROM (Mine Storm +
executive) and the TOSEC software library on R2, catalogue code built and tested.** Branch `feature/vectrex`
(worktree `F:/src/zx/zx84-vectrex`, cut from `origin/dev` 66102fed).

The Vectrex is unlike anything zx84 runs today in three ways:

- it has a **new CPU family** (Motorola 6809);
- it has **no raster**: the picture is an analogue beam steered by two
  integrators that the CPU drives through a 6522 and a DAC;
- it is a **console**, with no keyboard, two analogue controllers and a cartridge slot.

Everything else is parts zx84 already has: the 6522 VIA core, the AY-3-891x
core, the Oric's VIA-to-PSG bus pattern, `AnalogSticks`, the audio mixer, and
the shared frame driver.

Follow [`docs/adding-a-machine.md`](../adding-a-machine.md) for the
definition of done. When the machine lands, this file becomes
`docs/machines/vectrex.md`, written to [`TEMPLATE.md`](../machines/TEMPLATE.md).

> Other emulators (MAME, vecx, Vectrexy, VIDE, Vectrex_EMU) were read as
> **behaviour references only**. No code from them may be copied
> (AGENTS.md). Ground each behaviour in the GCE programmer's documentation,
> the Vectrex Repair Manual schematics, the Motorola/Rockwell datasheets, the
> annotated BIOS disassembly, or measurements on real hardware.

---

## 1. The machine

| | Vectrex (`vectrex`, one model) |
| --- | --- |
| CPU | MC68A09 at **1.5 MHz** (6 MHz crystal, E = ÷4) |
| RAM | 1 KB (2 × 2114), C800–CBFF, mirrored at CC00 |
| ROM | 8 KB at E000–FFFF: Mine Storm E000–EFFF, executive F000–FFFF |
| I/O | one 6522 VIA (D000–D7FF, registers on A0–A3) |
| Sound | AY-3-8912 at 1.5 MHz (E), plus the DAC routed through the mux to the speaker |
| Video | 9" monochrome vector CRT (Samsung 240RB40), portrait, about 0.80 W:H |
| Input | two controllers, each with an analogue stick (2 pots) and 4 buttons |
| Cart | 0000–7FFF (32 KB); larger carts bank-switch on VIA PB6 |

### Memory map

This comes from the repair manual's decode gates (IC202/IC203).

| Range | Contents |
| --- | --- |
| 0000–7FFF | Cartridge (/CART). Empty slot: open bus. |
| 8000–BFFF | Nothing internal. Carts may decode it: 48K carts; the RA+A Spectrum I+ puts RAM at 8000 and LEDs at A000. |
| C000–C7FF | Open bus |
| C800–CFFF | 1 KB RAM, mirrored twice |
| D000–D7FF | VIA, 16 registers repeating |
| D800–DFFF | RAM **and** VIA both selected. A write goes to both. A read is bus contention: return RAM ANDed with VIA (to verify). |
| E000–FFFF | BIOS ROM |

**Open bus** is the last byte on the data bus, not $FF. Mine Storm reads it
when no cart is fitted (Vectrex_EMU measured this on real hardware). The 6809
core therefore has to keep a `lastBus` byte, including the bytes it reads
during dead cycles.

### Interrupts

| Line | Driven by |
| --- | --- |
| IRQ | VIA IRQ, wire-ORed with a cart pin |
| FIRQ | Controller 1, button 4 (light pen on port 1) |
| NMI | Cart pin only |
| VIA CA1 | Controller 2, button 4 (light pen, 3D Imager index) |

Sources label the ports left/right inconsistently. Controller 1 → FIRQ and
controller 2 → CA1 is the consistent reading. The BIOS polls IFR and does not
enable IRQ itself. Its vectors point at RAM trampolines (CBF2–CBFB).

### The VIA wiring (the heart of the machine)

| Pin | Use |
| --- | --- |
| PA0–7 | MC1408 DAC input, signed ($80 is most negative). Also the AY data bus. |
| PB0 | /SWITCH: 4052 mux inhibit. 0 = sample the selected S/H, 1 = hold. |
| PB1–2 | Mux select. On the X side: 0 = Y S/H, 1 = zero-ref/offset S/H, 2 = Z (brightness) S/H, 3 = sound. On the Y side: joystick pots 1X, 1Y, 2X, 2Y. |
| PB3 | AY BC1 |
| PB4 | AY BDIR |
| PB5 | Comparator output (pot > DAC → 1); input |
| PB6 | Cart line / bank select. Input at boot; the pull-up reads 1. |
| PB7 | /RAMP. T1 one-shot output (ACR bit 7): integrators run while low. |
| CA2 | /ZERO (PCR manual output): low shorts the integrators back to the origin |
| CB2 | /BLANK. The shift-register output in ACR mode 110; otherwise PCR manual output. |
| CB1 | Not connected |

The **DAC always feeds the X integrator**. Any port-A write while RAMP is
low bends X, including PSG writes and joystick probing. Y, offset and Z only
change through their sample-and-holds while PB0 = 0 on that channel.

The beam velocity is (DAC − offset) per cycle on X and (offset − Y) on Y. The
T1 latch is the line "scale", meaning the ramp length in cycles.

The BIOS sets **ACR = $98**, which means:

- T1 one-shot with PB7 output;
- T2 timed;
- shift register mode 110 (shift out under φ2).

How the BIOS uses the shift register:

- Solid lines write SR = $FF, blank moves write SR = $00, and patterned lines
  rewrite the pattern.
- The register shifts **1 bit per 2 cycles**.
- After the 8th bit, CB2 **holds the last bit**.

### Frame

The BIOS frame is software: `Wait_Recal` polls T2, reloads it with 30000
cycles (20 ms, 50 Hz) and recalibrates. Games may run slower than that. zx84's
frame is a fixed **30000-cycle grid** (`openFrame`/`gridBeam`), and the
phosphor model makes a 25 Hz game flicker the way it does on the tube.

---

## 2. What has to be built

| Piece | Where | New or changed |
| --- | --- | --- |
| MC6809 CPU | `src/cores/mc6809.ts` | **New commodity core.** The 6809 also runs the Dragon, CoCo and Williams boards. |
| 6522 shift register, CB2/CA2 outputs, exact T1 | `src/cores/m6522.ts` | **Core extension.** See §3.2 for the risk to the BBC, VIC-20, Oric and Apple. |
| 6809 debug family | `src/debug/m6809/` (`disasm.ts`, `service.ts`, `trace.ts`) | New |
| `M6809MachineBase` | `src/machines/shared/m6809-machine-base.ts` | New |
| `CpuFamily` gains `'m6809'` | `machines/machine.ts`, `ui/components/Registers.tsx` (exhaustive record), `mcp/beam.ts` (`packRegs`/`formatRegs`/header), `debug/beam-log.ts` (`m6809ReturnAddress`) | Sanctioned family seams (adding-a-machine step 5) |
| Vectrex machine | `src/machines/vectrex/` | New island (§4) |
| Catalogue | `MachineKind` `'vectrex'`, `models.ts`, `registry.ts`, `model-menu.ts` | One line each |
| GPU vector renderer | `src/display/vector-renderer.ts` + `src/display/vector-frame.ts`; `screen.vector` on the descriptor; one branch in `shell/context.ts` `createDisplay` | **New generic display path** (§5): the first machine-blind seam for a non-raster screen |

The renderer is the only change outside the machine, the cores and the family
seams. It is generic: it reads a descriptor flag, never the machine kind, and
any later vector machine reuses it.

---

## 3. The commodity parts

### 3.1 MC6809 core

The core models every 6809 instruction to the cycle:

- all addressing modes, with the **indexed post-byte extra cycles** from the
  datasheet table;
- the page-2/3 prefixes ($10/$11);
- `CWAI`, `SYNC`, and the E flag on stacking. IRQ and NMI push the whole state
  (12 bytes); FIRQ pushes PC and CC with E = 0.

**Bus timing.** The core counts `tStates` **as it goes**, bus cycle by bus
cycle including dead cycles, the way the Z80 core does. The 6502 core instead
batches cycles after the instruction. Counting as it goes lets the machine's
`read`/`write` hooks catch the VIA and the analogue board up to the exact
cycle of an access. Vectrex_EMU measured that the 6809 touches the VIA on an
instruction's **last** cycle, and beam placement depends on it. It also means
`deferAccessStamps` stays false and no `bus-cycles.ts` is needed.

**Undocumented opcodes.** These follow the bus traces on hoglet67's
6809Decoder wiki:

- $01/$41-class NEG aliases;
- $02 NEG/COM on C;
- $0B XDEC;
- $18;
- $1B NOP;
- $38 ANDCC;
- $3E XRES;
- $4E/$5E CLR;
- store-immediate;
- repeated prefixes;
- HCF ($14/$15/$CD).

No commercial title is known to need them, but homebrew might.

**Tests.** The expected values are derived from the datasheet, not from the
core. The cases to cover:

- the flag edge cases: DAA (including V), H on ADD/ADC only, SEX, MUL C = bit 7,
  NEG $80, and TFR/EXG between 8- and 16-bit registers;
- the cycle table for every indexed mode;
- interrupt stacking order and E;
- `CWAI` then FIRQ;
- `SYNC` wake without a vector.

There are three oracles:

- reyco2000's `6809_6309_code_tester` (self-checking functional, interrupt
  and cycle programs), run headless;
- hoglet67's real-hardware traces, where useful;
- **not** neetandev's SingleStepTests vectors, which are generated from MAME
  and so are not independent. They are acceptable as a smoke cross-check only.

### 3.2 6522 extensions

The existing core has timers and port callbacks. It lacks four things the
Vectrex depends on:

1. **Shift register.** All eight ACR modes: the IFR SR flag set two cycles
   after the 8th bit, CB2 driven from the SR, and CB2 holding the last bit.
   The Vectrex uses mode 110. Others are cheap to add while in there.
2. **CA2/CB2 output levels.** Manual modes 110/111, plus the pulse and
   handshake modes, readable as pins.
3. **Exact T1 one-shot.** The datasheet says N+1.5 cycles; Vectrex_EMU's
   CPU timing cart, photographed on a Vectrex, shows the flag and PB7 to a
   read N+2 cycles after the write, which is the datasheet's tick N+2. PB7 is shown on port-B reads when ACR bit 7 is set. After
   the one-shot times out, the counter reads $FFFF for a cycle and then
   reloads from the latch.
4. **A per-cycle `tick()`**, or an `addCycles` that reports pin edges with
   their cycle offsets. Without it, a RAMP or BLANK edge inside an instruction
   lands on the right cycle only by luck.

**Risk.** The BBC Micro, VIC-20, Oric, Apple II and others use this core.

- Every change is additive: a mode they never set, or timing they already
  rely on.
- The T1 change could move their timings, so it is gated by a constructor
  option unless their tests prove the datasheet figure is the right one for
  them too.
- `tests/m6522.test.ts`, `bbc-accuracy`, the VIC-20 suite and the Oric suite
  must stay green.

### 3.3 AY-3-8912

The existing core is reused. The bus is driven from PB3/PB4 with port A as
data, the same pattern as `oric/oric-psg.ts` but on port B levels instead of
CA2/CB2. Register 14 (IOA) reads the 8 buttons, active low: bits 0–3 are
controller 1 and bits 4–7 controller 2. The 3D Imager drives IOA6 as an
output; that is deferred.

---

## 4. The Vectrex folder

```
src/machines/vectrex/
  vectrex-machine.ts   M6809MachineBase subclass: frame loop, bus hooks, IRQ/FIRQ
  memory.ts            decode above, open bus, mirrors, D800 double-select
  cartridge.ts         raw image, header check, PB6 banking, 48K flag
  analog.ts            DAC, mux, S/Hs, integrators, ZERO, BLANK, comparator, delays
  vector-display.ts    beam segments → phosphor accumulation buffer → RGBA
  psg-bus.ts           PB3/PB4 bus to the AY; IOA buttons
  controllers.ts       AnalogSticks + buttons → pots, IOA, CA1, FIRQ
  sound.ts             AY + mux-channel-3 DAC into the mixer
  constants.ts, models.ts, descriptor.ts, options.ts
  services/            media, roms, debug, input, probe, inspect (memoryMap), snapshots (later)
  ui/                  (later) on-screen controller, overlay picker
```

### 4.1 Analogue model

The board is stepped **per CPU cycle**. At 1.5 MHz this is cheap, and it
keeps every edge exact. Each cycle:

- Apply the pending VIA pin changes once their **propagation delay** has
  passed: port A to the DAC, mux select and enable, RAMP on and off, ZERO,
  and BLANK.
- Settle the S/Hs. The selected S/H closes about 70% of the gap per cycle and
  is settled within about 6 cycles.
- When RAMP is low, add the velocity to the X and Y integrators. When ZERO
  is low, discharge them exponentially toward zero, with a small residual.
- Add a small drift.
- Update the comparator: pot or DAC against the DAC, through the Y-side mux.

The sources disagree on the delays:

| Source | Delays (cycles) |
| --- | --- |
| MAME | one blanket ~12.75 |
| VIDE | ZERO 5, RAMP on 11 / off 14, S/H 11 |
| Vectrexy | ramp up 5, down 10 |
| Vectrex_EMU | ramp 12 / 12.3, X 15, Y 14 |

All of them live in one **`AnalogTuning` table** with the measured defaults,
calibrated against the test carts below, not guessed per game.

The beam output is a stream of **segments**. A new segment starts whenever
position velocity, Z or BLANK changes, so a 200-cycle line is one segment,
not 200 points. Each segment carries its start and end, its brightness
(Z, lit only when 1..127) and its dwell in cycles.

### 4.2 The segment stream and the CPU fallback raster

The analogue board's output for a frame is a `VectorFrame` (§5.1): packed
segments in **normalised screen units** (-1..1 across the width, the height
scaled by the 0.80 aspect), with brightness and start/end cycle stamps. It
is what the GPU renderer draws, and it is the only thing it draws.

The machine also keeps a small **CPU rasteriser** (`vectrex/raster.ts`) for
everywhere there is no GPU: headless MCP `screenshot`, `tools/machine-images.ts`,
tests, and the Canvas renderer fallback. It splats the same segments into a
float energy buffer at **640 × 800** with the same decay and tone map,
simpler (no bloom). `framePixels()` runs it **only when the display is not a
vector display**, so in the browser the CPU does no raster work at all.

**Coordinates.** Integrator units map to pixels with about ±127 at scale
$7F spanning the screen width. The scale is calibrated on the Test Rev. 4 grid
and the BIOS boot logo.

### 4.3 Input

There are two controllers. Each stick is mapped through `AnalogSticks` (keys,
on-screen pad, gamepad axes), and the pots read 0..255 into the comparator.

The default keys are cursor keys plus A/S/D/F for buttons 1–4 (controller 1),
with gamepads on both. Controller 2's button 4 also edges CA1, and controller
1's button 4 asserts FIRQ.

### 4.4 Sound

The AY output and the DAC (while mux = 3 and PB0 = 0) are summed in the
mixer. The DAC:AY ratio is about 6:1 (a MiSTer measurement; tunable). The DAC
level is sampled per cycle-change, like a beeper, so Spike's speech and
Berzerk-style samples come through.

### 4.5 Cartridges and media

- **Formats.** `.vec`, `.bin` and `.gam` are all raw images, accepted by
  the media service and mounted with a reset. Zip handling is the shell's.
- **Header.** The BIOS checks "g GCE" plus $80 at byte 10, tolerates the year,
  and falls back to Mine Storm. zx84 only stores and reads the title for
  display; the BIOS decides.
- **Banking.**
  - Carts up to 32 KB map plainly.
  - Over 32 KB, PB6 selects a 32 KB bank (input = pull-up = 1, so the image's
    upper half boots).
  - The 48K flag maps 8000–BFFF.
  - Quad/VecFlash/V4E schemes come later.
- **No cart.** Open bus at 0000, so the BIOS runs Mine Storm.

### 4.6 Descriptor and UI capabilities

- `cpuFamily: 'm6809'`; `accuracy: 'raster'` is not meaningful here, so the
  closest honest flag is chosen when written.
- `cartridge: true`, `tape`/`builtinDisk` absent.
- `hiddenPanes`: keyboard, tape, disk, and the BASIC panes.
- `soundDevices`: AY plus DAC.
- `memoryMap` from `inspect`.
- A beam via `openFrame(30000)` with `beamInfo().note` = "no raster: one
  'line' is the 30000-cycle BIOS frame", so `tests/beam-all-machines.test.ts`
  still holds.

### 4.7 ROMs

**Hosted:** `roms/vectrex/exec-gce-1982.rom` — the user's TOSEC
"Vectrex BIOS (1982)(GCE)", 4096 bytes, CRC32 `f27d4371`, SHA1
`b9bbf5bb0eac52d039a4a993a2d8064b862c9e28`. It is the **executive only**
(F000–FFFF; reset vector $F000, interrupt vectors into the CBF2–CBFB RAM
trampolines). Uploaded 2026-12-07 and verified over the CDN.

**Hosted:** `roms/vectrex/minestorm-gce-1982.rom` — Mine Storm, E000–EFFF,
4096 bytes, CRC32 `6d509566`: the lower half of TOSEC's
"Mine Storm (1982)(GCE).bin", whose upper half is byte-identical to the
executive above.

`romSources('vectrex')` is therefore
`['vectrex/minestorm-gce-1982.rom', 'vectrex/exec-gce-1982.rom']`; the
rom-manager concatenates them into the 8 KB E000–FFFF image, CRC32
`ba13fb57` — MAME's `exec_rom.bin`, checked over the CDN. The international
`6d2bd167` is optional. Johannsen lists GCE rev A and Milton Bradley revs B
and C.

### 4.8 Software library

**Built and published 2026-12-07.** There is no ZXDB for the Vectrex, so the
library is built from the TOSEC set (archive.org
`GCE_Vectrex_TOSEC_2012_04_23`):

- `src/library/tosec-name.ts` — a TOSEC Naming Convention parser (title,
  demo, date, publishers, copyright, dev status, dump flags, more info).
  Generic: any future TOSEC-sourced library reuses it.
- `src/library/library-source.ts` — a library as one JSON document on R2 that
  names the sites its files come from: `fetchLibrary`, `downloadLibraryFile`.
  Generic: other machines' libraries can use it.
- `src/library/vectrex-library.ts` — the title format, `buildVectrexTitles`
  (pure grouping) and the browser's search and filters.
- `tools/build-vectrex-library.ts` (`pnpm run library:vectrex`, `--check` to
  download every image) and `pnpm run deploy:library:vectrex`.
- Tests: `tests/library/tosec-name.test.ts`, `library-source.test.ts`,
  `vectrex-library.test.ts`.

The rules: one entry per title/date/publisher (+ demo/dev status); dumps best
first (clean, verified, `[a]`, overdumps, hacks); a bad dump is dropped when
a good one exists and kept, marked bad, when it is all there is; an image
without the "g GCE" header the BIOS checks is not a cart (the system ROM, the
Karrsoft fast-boot BIOS, `ZZZ-UNK` unknowns, a Dark Tower fragment); the
Firmware folder is left out.

Result: 315 images → **232 titles, 266 files**, in `library/vectrex.json`.
That document is all the app reads from zx84's own storage (since 2026-12-30);
the images come from the sites it names. Each file carries its size,
CRC32 and a list of `<source>:<path>` links, tried in order; the `sources`
table gives each source's URL prefix. Today there is one, the TOSEC set on
archive.org, which serves any file inside a zip at its own address with CORS
headers. A download is used only when its CRC32 matches, on its own or inside
a zip, so a link that has gone bad falls through to the next.

Browser done 2026-12-09: `src/machines/vectrex/ui/LibraryBrowser.tsx`, on the
`zx8x` pattern. It lists all 232 titles at once (no search needed), with a
year column, and filters by category, origin (commercial, or homebrew: TOSEC
PD/FW), status (released, or proto/beta/preview) and hardware (controller
only, light pen, spinner). A title with several dumps opens a picker that
spells out the TOSEC flags, and light-pen and spinner titles say what
they need. Carts are downloaded from the library's links and load under a
TOSEC-style name. The pure parts
(`matchesVectrexGame`, `vectrexCartFileName`, `describeVectrexDump`) are
tested in `tests/library/vectrex-library.test.ts`. Checked in a browser
2026-12-30 (Armor Attack, downloaded from archive.org).

The system ROM permission is Jay Smith's 1992 non-commercial grant. It is not
public domain. Mine Storm is built into a real unit, so once its image is
hosted beside the executive the machine is useful with no cart.

---

## 5. The GPU vector renderer

Decided 2026-12-07: the browser draws the Vectrex with a **dedicated WebGL2
vector renderer**, crisp at any window size, not a raster scaled up.

### 5.1 The seam (generic, machine-blind)

- **`src/display/vector-frame.ts`** — pure types, headless-safe:
  `VectorFrame { segments: Float32Array; count: number; frameCycles: number;
  cyclesPerSecond: number }`. Seven floats per segment: x0, y0, x1, y1,
  intensity (0..1), tStart, tEnd (cycles from the frame start). The machine
  owns and reuses the buffer; nothing is allocated per frame.
- **`IScreenRenderer.drawVectors?(frame: VectorFrame): void`** — an optional
  method. A raster renderer omits it. The machine calls
  `this.display?.drawVectors?.(frame)` at the end of each frame and, when
  the method is present, skips its CPU raster.
- **`MachineDescriptor.screen.vector?: true`** — the data flag. In
  `shell/context.ts` `createDisplay`, a vector screen with WebGL2 available
  gets `VectorRenderer`; otherwise the normal `CanvasRenderer`/`WebGLRenderer`
  showing the CPU raster. That one branch on a flag is the whole shell change.
- **Display pane.** The controls that mean nothing on a vector screen
  (scanlines, mask type, dot pitch, scaling mode, the upscalers) are
  hidden through a new capability list, e.g. `ui.displayControls`, read by
  the pane — not by testing the kind. Brightness, contrast, gamma, phosphor
  tint, curvature, noise and smoothing (repurposed as bloom) stay.

### 5.2 Inside the renderer

Each `drawVectors` call runs three passes. The accumulation textures are
RGBA16F at the canvas's device-pixel size, ping-ponged.

1. **Decay.** Multiply the previous accumulation by exp(−Δt/τ), where Δt is
   the **emulated** time since the last frame (from `frameCycles` /
   `cyclesPerSecond`). Pause freezes the picture; turbo fades it at the
   emulated rate. τ is the phosphor persistence (a tuning value; P4-like
   assumed until measured).
2. **Beam.** One instanced quad per segment, expanded in the vertex shader to
   a capsule a few device pixels wide. The fragment shader takes the distance
   to the segment and deposits a Gaussian beam profile with additive blending.
   Energy = intensity × dwell ÷ length, so slow lines are brighter than fast
   ones, and a dot (zero length, long dwell) is a bright blob, as on the tube.
   Each segment is also pre-decayed by exp(−(frameEnd − tEnd)/τ), so what was
   drawn early in the frame is already dimmer when it is presented.
3. **Composite** to the canvas:
   - tone map, 1 − exp(−k·E), so overdraw saturates rather than clips;
   - bloom (two or three downsampled blur levels, strength from the smoothing
     slider);
   - phosphor tint (white by default), brightness, contrast, gamma, noise;
   - curvature;
   - later: an overlay texture multiplied in (§6 phase 9).

**Edge cases.**

- Canvas resize reallocates the accumulation (the afterglow restarts).
- Context loss rebuilds everything on restore, through `dispose`.
- No WebGL2 or no float colour buffer (`EXT_color_buffer_float` /
  half-float): fall back to the Canvas renderer and the CPU raster, with the
  status message the WebGL renderer already uses.

### 5.3 Screenshots and readback

- **Browser "Save screenshot"** already does `canvas.toBlob` on the renderer's
  canvas, so it works if the composite pass is re-run just before the read
  (or `preserveDrawingBuffer` is set).
- **MCP `screenshot`, image tools and tests** run headless with no display,
  so they get the CPU raster. They will look softer than the browser, which
  is acceptable for checking geometry.

### 5.4 Testing the renderer

- The CPU raster is unit-tested: a known segment lights the right pixels, a
  dot with dwell N is N times as bright as a dwell of 1, decay after k frames
  matches exp(−k·Δt/τ).
- The shaders are not testable in Node. They are checked in the browser with a
  **synthetic segment source** (a test pattern: a star, a dot grid, a slow
  and a fast line of equal length) before the Vectrex drives them, so a
  renderer bug is never confused with an emulation bug.

---

## 6. Phases

Each phase ends with `pnpm exec tsc --noEmit`, `pnpm exec vitest run` (0 failed) and
`pnpm run depcheck`, all green.

1. **MC6809 core and tests** (§3.1). **Done 2026-12-07** (uncommitted):
   `src/cores/mc6809.ts`; `tests/cores/mc6809.test.ts` (157 datasheet-derived
   cases: every indexed mode's cycles, flag edges, stacking, interrupts, the
   cycle of each data access, hoglet67's undocumented behaviour);
   `tests/cores/mc6809-suite.test.ts` runs reyco2000's `6809_functional_test`,
   `6809_interrupt_test` and `6809_cycle_test` headless, all passing. The
   programs are GPL-3.0, so they are not committed: the test reads them from
   `mcp/.cache/6809-tests/` (raw.githubusercontent.com
   `reyco2000/6809_6309_code_tester/main/bin/*.s19`) and skips without them.
   Mutation check: a DAA that ignores H and an LBRA one cycle short were each
   caught. Still unverified (flagged in the core): undefined indexed modes,
   mixed-size TFR/EXG, SYNC's exit timing, and the store-immediate opcodes'
   flags, which really depend on the previous instruction's ALU group.
2. **6809 debug family.** **Done 2026-12-08** (uncommitted):
   - `src/debug/m6809/disasm.ts`: Motorola syntax (`LDA <$12` for direct,
     `$1013,PCR` shown resolved), every page and indexed post-byte, prefix
     runs decoded as the core runs them, hoglet67's names for undocumented
     opcodes (XNC, XDEC, XCLRA, XANDCC, XRES, XSWI2, XFIRQ, XADDD, XADDU,
     X18, HCF, XSTA #…), undefined post-bytes marked `?`.
   - `src/debug/m6809/service.ts`: `M6809DebugService` (registers A B D DP X
     Y U CC S PC, flags E F H I N Z V C; step-over for JSR/BSR/LBSR runs to
     the next instruction with S restored; step-out stops at the RTS, RTI or
     `PULS`/`PULU` with PC that leaves S above where it started;
     big-endian `returnStack`; `ports: null`).
   - `src/debug/m6809/trace.ts`: `full` and `portio` modes; `<NMI>`,
     `<FIRQ>`, `<IRQ>` entry lines; SYNC/CWAI/HCF wait cycles print nothing.
   - `src/machines/shared/m6809-machine-base.ts` (accesses stamped as made,
     no deferred stamps); `CpuFamily` gains `'m6809'`; `Registers.tsx` uses
     the generic panel; `mcp/beam.ts` packs D, X, Y, U, S, DP, CC;
     `m6809ReturnAddress` reads the stacked PC at S+10 (E set) or S+1 (FIRQ).
   - The core gained an `onInterrupt(vector)` hook for the interrupt log
     (hardware interrupts only, called after the stacking).
   - Tests: `tests/debug/m6809/` (disassembler 31, trace 8, service 16) and
     `tests/mcp/beam-m6809.test.ts`, all hand-derived from the datasheet.
3. **6522 extensions** (§3.2). **Done 2026-12-08** (uncommitted):
   - `src/cores/m6522.ts`: `new M6522({ timerModel, pb7OnRead })`.
     `timerModel` is `'legacy'` (default, unchanged for every existing
     machine), `'datasheet'` (counter holds N for the load cycle, reads
     $FFFF for one cycle, then reloads; flag at tick N+2). A `'vectrex'`
     model with the T1 time-out a tick later was built here and removed in
     Phase 5, when the CPU timing cart showed a Vectrex at tick N+2.
   - A per-cycle `tick()` beside `addCycles(n)`; all eight SR modes (φ2 mode
     110: a bit every 2 cycles, first on tick 2, SR flag on tick 18 in
     `'legacy'` and tick 17 in `'datasheet'` (measured in Phase 5), CB2
     holds the 8th bit); CA2/CB2 manual, pulse and handshake outputs as
     `ca2Out`/`cb2Out`; `portBOut`; `onCa2Change`/`onCb2Change`/`onPb7Change`.
   - Snapshots: the old 26-byte block is unchanged (Mockingboard and 1541
     embed it); new state is a versioned `saveExtendedState`/
     `loadExtendedState` block the Vectrex writes after it.
   - UNVERIFIED and flagged in the core: the SR start latency (the flag
     tick has since been measured, Phase 5), the T2-rate divider's +2,
     whether PB7 also needs DDRB bit 7.
   - Tests: `tests/cores/m6522-extensions.test.ts` (43); every existing
     6522 machine suite green.
4. **Machine skeleton.** **Done 2026-12-08** (uncommitted):
   - `src/machines/vectrex/`: `constants.ts`, `models.ts` (model id
     `vectrex`), `cartridge.ts` (≤32K mirrors through the window, ≤48K flat,
     larger banked on PB6), `memory.ts` (the full decode, including the
     $D800 RAM+VIA double select and open bus via `lastBus`), `psg-bus.ts`
     (BDIR/BC1 on PB4/PB3, register 14 returns the buttons), and
     `vectrex-machine.ts` on `M6809MachineBase`. The VIA is clocked per
     cycle and caught up to the CPU before every VIA access.
   - Services: roms (a cartridge slot), media (`.vec`/`.bin`/`.gam`/`.rom`
     to the cartridge), input (A/S/D/F are controller 1's buttons), debug,
     and a zero frame probe. Tape, disks and snapshots are `null`. There is
     no BASIC or OCR support, on purpose.
   - Registered in `src/models.ts`, the registry, the model menu (a new
     "GCE" group), the README table and `docs/machines/gce-vectrex.md`.
   - `detectModelForRom` claims an 8K image only when it starts with Mine
     Storm's "g GCE" header and ends with the $F000 reset vector, so other
     machines' 8K ROMs still give "ROM too small".
   - Verified headless with the real ROM (`tests/vectrex/vectrex.test.ts`,
     19 tests): `Wait_Recal` ($F192) is called once per frame, the logo
     runs its 512 frames, and Mine Storm starts at about frame 764; a cart
     with a "g GCE" header reaches its code at $0017. The open-bus read
     returns ROM[$FFFF], because a dead cycle at $FFFF comes before each
     read. The MCP tools were not tried against the Vectrex yet.
   - The screen is black and the mixer is fed silence until Phases 5 and 6.
5. **Analogue board and CPU raster** (§4.1, §4.2). **Done 2026-12-08**
   (uncommitted):
   - `src/machines/vectrex/analog.ts`: stepped per cycle beside the VIA, with
     the pins' history in a 32-cycle ring, so each signal has its own whole-cycle
     delay (`AnalogTuning`). Segments break on any change of velocity or Z,
     and every cycle while ZERO is curving the path. The comparator drives
     PB5; mux channel 3 is kept as `soundLevel` for Phase 6.
   - `src/display/vector-frame.ts`: the generic `VectorFrame` seam (7
     floats per segment), shared with the Phase 5b renderer.
   - `src/machines/vectrex/raster.ts`: a separable Gaussian splat of
     intensity × dwell, a whole-frame exp decay (τ 14 ms) and the tone map
     1 − exp(−8E). `pixels` is tone mapped lazily, so only a reader pays for
     it. The raster runs every frame; skipping it when a GPU renderer is
     attached is Phase 5b's job.
   - `M6522.portAPins` (a getter) was added so the DAC sees the PSG's data
     when port A is an input.
   - **Calibration:** BLANK is immediate (delay 0), against the ramp's 12.
     Clean Sweep cuts its maze walls out of long ramps with the shift
     register; with BLANK 12 every horizontal wall missed its vertical by
     12 cycles of travel (~20 px), and with 0 every corner closes and the BIOS
     logo text centres. Scale: 16500 integrator units (DAC × cycles) to the
     edge of the screen. Test Rev. 4's square 16×16 grid then exactly fills
     the width, with its top and bottom marks inside the height.
   - Tests: `tests/vectrex/analog.test.ts` (16), `tests/vectrex/raster.test.ts`
     (7), and a boot-logo picture test in `tests/vectrex/vectrex.test.ts`.
   - **Test Rev. 4, Distortion 2** (2026-12-16, after Phase 6 gave the
     buttons; button 4 steps through the tests, Distortion 2 is index $16,
     routine $0634). Johannsen's page (§8) gives the real hardware's
     "mystery gaps" for its 16 rectangles, (254, 240) at scales 65..125 step
     4: 3,0,4,1,5,2,6,3,0,4,1,5,2,6,3,0. Malban's two posts (§8) explain
     them. Each line ends in a 7-cycle `BITB <$0D / BEQ` wait for T1, so the
     cart notices the timeout 0..6 cycles late depending on the scale. It
     then blanks with SR = $00. ~BLANK reacts faster than ~RAMP stops, so
     the line's end runs dark: one cycle sooner out of the loop, one cycle
     more gap.
     - The CPU/VIA side matches cycle for cycle. The cycles from the T1 write
       to the loop exit, less the scale, plus Johannsen's gap, are the same
       for all 16 rectangles. `tests/vectrex/test-rev4.test.ts` pins this,
       and it fails if T1 is one cycle off.
     - The analogue side does not: no rectangle shows a gap. The beam goes
       off (SR write, CB2 one cycle later) L + 6 cycles after PB7 rises,
       where L = 5..11 is the loop's latency. The ramp stops 12 cycles after
       PB7 rises, so the beam is always still lit when the integrators stop.
       The hardware's gaps need the ramp to stop 17 cycles after that
       CB2 edge's delay, against 12 now. No plain per-signal delay gives
       that without breaking something already right. Tried 2026-12-16,
       each reproduces the 16 gaps exactly:
       - blank-on 5 / blank-off 0, every other delay +5: Print_Str's 2-cycle
         SR pulses vanish, so text is gone;
       - ramp-off 17 / ramp-on 12: every T1 line runs 5 cycles longer, and
         Clean Sweep's maze grows and its corners open;
       - every delay +5 except BLANK (0): Clean Sweep's horizontal walls
         overshoot their corners by 5 cycles of travel.
       - A slope for the blank's turn-on (fast off, slower on) cannot help
         either (worked through 2026-12-17). Both carts pin the beam's
         turn-off edge, so how it turns on does not enter. Clean Sweep cuts
         wall ends out of a ramp that keeps running, which puts the
         turn-off 12 cycles before the ramp *starts*. Distortion 2 needs it
         17 cycles before the ramp *stops*. Together they force the ramp to
         stop 5 cycles later than it starts, which is the ramp-off 17 /
         ramp-on 12 case above: re-rendered, the maze still grows and its
         corners open.
       So the two calibrations disagree, and one of them has to give. VIDE
       (ramp on 11 / off 14) and Vectrexy (up 5 / down 10) both stop the ramp
       late, which favours Distortion 2. But Clean Sweep's "corners meet" is
       an assumption with no hardware photo behind it, and Malban only
       theorises that the scale is directly the ramp time. The model stays as
       it is (corners meet, no gaps) until hardware evidence settles it: a
       photo of Clean Sweep's maze on a real Vectrex, or vector lengths
       measured from Malban's 2019 Draw_VLp photos at scales 0..6.
   - **Not done:** Vectrex_EMU's `timing_test` has no
     hardware photo to compare with (its first page, squares at scales
     $08-$17, draws closed squares). The test carts used are fetched into
     `mcp/.cache/vectrex/carts/` (gitignored) from the project's library,
     and Vectrex_EMU's into `mcp/.cache/vectrex/vxemu/` with its photos.
   - **Vectrex_EMU's hardware carts** (2026-12-08), each against its
     README's numbers and its owner's photo:
     - `cputime_test`: all 32 values now match. Rows A/B (instruction
       cycles) already did; rows C/D did after two 6522 fixes. T1 times out
       on tick N+2 (the machine now uses `'datasheet'`; the `'vectrex'`
       model is gone) and, in the exact model, the SR flag rises with the
       8th CB1 edge (tick 17, not 18).
     - `openbus_test`: all 11 match (`00 00 00 00 B7 00 00 00 B7 00 FF`).
       The 6809's first idle cycle after an indexed post-byte reads PC (the
       next opcode), the rest are dead $FFFF cycles: `LDA ,X` sees `B7`,
       `LDD 1,X` and `LDB ,X+` see `00`.
     - `sh_test`: matches. Only the d = 4 dot falls short (0.3⁴ ≈ 0.8%
       of the jump, the photo's ~1.5 of 191 steps).
     - `bright_test`: matches after adding the gun curve (`zCutoff` $14,
       `zGamma` 2.3): bars from $20 (very faint), dots from $20 with a
       trace at $18, and the $30 / $38 bars at 0.38 / 0.61 of the $40 one
       (the photo: 0.37 / 0.64).
     - A screenshot of a page that takes more than one 50 Hz frame to draw
       shows its earlier part decayed (the open-bus page's top lines). The
       tube flickers the same way, but a camera or eye averages it.

   The original gates, judged on the CPU raster:
   - The boot screen shows the VECTREX logo and the title text in the right
     places.
   - Mine Storm plays.
   - The Test Rev. 4 grid, aspect and "mystery-gap" sequence look right
     (it is in the library: "Test rev4 (1982)(GCE)(proto)", CRC32 `7297e815`).
   - Vectrex_EMU's `timing_test`, `sh_test`, `bright_test` and `openbus_test`
     match their hardware photos.
   - Clean Sweep's maze closes.
5b. **GPU vector renderer** (§5). Can start any time after Phase 2, in
   parallel, against the synthetic segment source. Gates: the §5.4 test
   pattern looks right in Chrome and Firefox; the Canvas fallback still shows
   the CPU raster; `depcheck` proves the display layer learned no kind.
6. **Controllers and sound.**
   - Gates: BIOS `Read_Btns` and `Joy_Digital`/`Joy_Analog` see the stick
     (including the documented steps of 2 or 4 from the comparator settling).
   - AY music on the title screen.
   - Spike's speech through the DAC.
   - `tests/machine-capabilities.test.ts`.
   **Done 2026-12-08** apart from the items below (uncommitted):
   - `vectrex-machine.ts`: `setButton`, `joystickPress`/`joystickAnalog`/
     `releaseJoysticks` over a shared `AnalogSticks(2)`. Pots are ±127, right
     and up positive. Buttons are the PSG port lines; controller 1 button 4
     also drives /FIRQ, controller 2 button 4 CA1 (driven high at reset).
     The joystick path's fire is button 4 and fire 2-4 buttons 3-1; A/S/D/F
     stay controller 1's buttons 1-4.
   - Four fire buttons in the shared joystick path: `joystickFireButtons`
     takes 4, `joystickButtonLabels` captions them (the Vectrex: B4 B3 B2
     B1), `joystickFireButtonCount` reads the count. The Joysticks pane puts
     F3/F4 in the pad's bottom corners. Gamepad configuration asks for one
     fire per button the machine has (so the CPC and MSX now bind fire 2 too)
     and stores them as optional `fire2`-`fire4`; polling and blur release
     cover them. Tests in `tests/input-controller.test.ts`.
   - Sound: the AY (`audioChip` = the PSG's AY, so the sample rate reaches
     it) and the DAC on the mixer's aux line (`analog.soundLevel / 128`,
     per instruction). Two Sound-pane devices, `psg-volume` and a new
     `dac-volume` (up to 200%); the AY filter applies, stereo does not.
     Status LED `chip` from the PSG's channel volumes.
   - Checked headless: Mine Storm's Joy_Digital and Read_Btns (it sets all
     four mux values to $01, so every read is pot 1X: Y mirrors X there by
     the game's choice); Clean Sweep's Joy_Analog reads +126 / -128 at full
     deflection and +63 at half; the BIOS jingle starts where the cold start
     sets the music flag (frame $0101, ~5 s, after the tube warms); Spike's
     speech comes through the DAC (thousands of level changes a second).
   - Tests: `tests/vectrex/controls.test.ts` (13).
   - **Not done:** keyboard mappings still give only fire (Space). The DAC:AY balance is unity, not the plan's 6:1
     (unmeasured here). Of Test Rev. 4's button-driven screens, only
     Distortion 2 has been checked (Phase 5 above).
7. **Cartridge breadth.**
   - PB6 64K carts (Vecmania, Vectopia, Vector Patrol).
   - The 48K flag and the D800 double-select.
   - A sweep of the whole library (§4.8): every title boots past the BIOS
     title screen; record the ones that need the light pen or spinner.
8. **Presentation.**
   - `docs/machines/vectrex.md` (from this file).
   - The README table.
   - The library browser (§4.8).
   - `SHOTS` in `tools/machine-images.ts` and `PAIRS` in
     `tools/add-machine-images.ts`. There is no keyboard picture.
   - The browser check, which the user runs.
9. **Deferred, each optional:**
   - a native snapshot (`.vxstate`);
   - the light pen: done 2026-12-30, without the beam-arrival prediction (see
     `docs/machines/gce-vectrex.md`);
   - the 3D Imager (IOA6 motor and CA1 index, with per-title wheel tables);
   - overlays (a texture multiplied in the renderer's composite pass; the
     TOSEC set ships overlay scans — see §7);
   - VecVox / VecVoice speech;
   - Quad/VecFlash banking;
   - deflection-protect emulation;
   - a BIOS symbol file for the debugger.

Phases 1, 2 and 3 are independent and could run in parallel sessions.
Phase 4 needs 1 and 2, and Phase 5 needs 3 and 4.

---

## 7. Open questions

1. ~~Display path~~ — decided: the GPU vector renderer (§5).
2. ~~Mine Storm~~ — hosted beside the executive (§4.7).
3. ~~Cart library~~ — built and published (§4.8).
4. **Accuracy target.** The per-cycle board with tuned delays is the plan.
   A vecx-style simpler model would be faster to write but misplaces text and
   breaks Clean Sweep.
5. ~~T1 N+2~~ — decided: the Vectrex uses `timerModel: 'datasheet'`,
   which a Vectrex matches; other machines stay on `'legacy'` until their
   own tests justify a move.

## 8. Sources

- Vectrex Repair Manual (decode gates, interrupts, mux wiring): gtoal.com /
  Guimli/Vectrex-Repair-Manual
- GCE programmer's documentation (memory map, VIA): roadsidethoughts.com/vectrex/
- Annotated BIOS disassembly (Tomlin, Taft, Malban): playvectrex.com/designit/chrissalo/bios.asm
- Johannsen's BIOS and Test Rev. 4 pages: itwww.hs-pforzheim.de/daten/mitarbeiter/johannsen/vectrex_lab/projects/
  (test_rev4/test_rev4.htm; wait_recal, joy_analog and bios_versions alongside)
- Malban on the mystery gaps: vide.malban.de/20th-of-february-something-always-comes-up
  (Draw_VLp gaps by scale, with photos) and vide.malban.de/15th-of-march-2022-mystery-continued
  (the 7-cycle wait loop)
- Rockwell R6522 datasheet (SR timing, CB2 hold): playvectrex.com/designit/chrissalo/via2.htm
- Motorola MC6809 datasheet (cycle tables)
- hoglet67/6809Decoder wiki (undocumented 6809 behaviour from bus traces)
- reyco2000/6809_6309_code_tester (6809 test programs)
- hugonl31/Vectrex_EMU `docs/TECHNICAL.md` and test carts (hardware measurements)
- mametesters #7050 (SR timing), tasvideos forum 497907 (ramp delay)
- Behaviour references only: MAME `vectrex*`, vecx, Vectrexy, VIDE
