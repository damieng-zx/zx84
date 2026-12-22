# ULAplus ("256-colour ULA") and other Spectrum graphics extensions

Status: phases 1 and 2 built (2026-12-04); phases 3-5 not started.

## What "ULA 256" is

The "256-colour ULA" is **ULAplus**. Each palette entry is one byte (G3R3B2),
so there are 256 possible colours, of which 64 can be on screen at once (four
16-entry CLUTs, 32 inks and 32 papers). John Elliott's `ULA256` / `PAL256` CP/M
utilities use the same name. The final official spec is 1.1 (the itch.io page
names 1.1d as current and also lists a 1.1e that changes no behaviour).

It was a replacement-ULA / FPGA feature, not a Sinclair product, so it is fitted
as an option on the existing models, like the SpecDrum. Hardware that has it
built in: ZX-Uno, ZX Spectrum Next (in its ULA+ mode), The Spectrum (2024).

## What zx84 already has

- `src/machines/spectrum/ula.ts`: 16-entry ABGR palettes (`basic` / `measured` /
  `vivid`, the `color-map` setting), `decodeAttr()`, a per-cell renderer
  (`renderDisplayCell`) driven by the beam (`renderLineSegment` in
  `spectrum.ts`), and a whole-frame renderer for the low-accuracy path.
- Timex SCLD video (TC2048 only): screen 1, 8x1 hi-colour, 512x192 hi-res, with
  the buffer widening to 512 for any frame that uses hi-res (`xScale`).
- Pentagon 1024 hardware multicolour (`attrPerByte`, port 0xEFF7 bit 5).
- `flushBeam()`, so a mid-frame video change draws everything before it in the
  old mode (used by 7FFD bit 3, 0xFF, 0xEFF7).
- `screen-formats.ts`: decodes .scr 6144 / 6912 / 12288 / 12289 and .mlt
  (library thumbnails); `screenExportBytes()` saves .scr / .mlt.
- SZX load/save with an `SCLD` block (`snapshots/szx.ts`).
- Monochrome phosphor tints in `src/display/phosphor.ts`. No frame blending.

## ULAplus facts the implementation rests on

From the spec (zxdesign.itch.io/ulaplus) and the Sinclair Wiki ULAplus page.
Spectrusty's `plus.rs` was read as a behaviour reference only.

| Item | Behaviour |
| --- | --- |
| Register port | `0xBF3B`, write only. Bits 6-7 group, bits 0-5 sub-group. |
| Data port | `0xFF3B`, read/write. |
| Group 00 (palette) | Sub-group = entry 0-63. Data write sets it; read returns it. |
| Group 01 (mode) | Data bit 0 = palette on. Bit 1 = greyscale (1.0/1.1, deprecated in 1.1a). Reading returns the last mode byte written. |
| Groups 10, 11 | Reserved. |
| Entry format | Bits 7-5 green, 4-2 red, 1-0 blue. Third blue bit = b1 OR b0. Each 3-bit level `hml` becomes `hmlhmlhm`: 0, 36, 73, 109, 146, 182, 219, 255. Blue 00/01/10/11 becomes 0/109/182/255. |
| Cell colours | CLUT = `attr >> 6` (FLASH is the high bit, BRIGHT the low). Ink = CLUT*16 + INK. Paper = CLUT*16 + 8 + PAPER. FLASH no longer flashes. |
| Border | Entry 8 + border colour (CLUT 0's paper). |
| Timex hi-res | Ink 24 + n, paper 31 - n, border = paper (n = port 0xFF bits 3-5). |
| Port decode | Not stated by the spec. Spectrusty and the Klive reference treat both ports as fully decoded. |

Neither 0xBF3B nor 0xFF3B can trip anything already decoded: A0 = 1 (not the
ULA), A1 = 1 (not 7FFD / 1FFD / the AY's `& 0xC002` decodes), A5 = 1 (not
Kempston).

Gaps the spec leaves open, and what this plan does about each:

- **Reset.** The spec says nothing. Spectrusty zeroes the palette and turns the
  mode off on a hard reset, and leaves both on a soft one. Plan: reset turns
  the mode off; power-on (machine creation) zeroes the palette; reset leaves the
  palette alone.
- **Port decode.** Plan: decode fully (16 bits). That gives the fewest false
  hits on a Spectrum, where unused ports read the floating bus.
- **Contention.** Nothing is documented. Plan: ordinary uncontended I/O timing,
  which is what the port-decode rules already give a port with A0 = 1.
- **Palette writes mid-line.** These take effect at the write (spectrusty time-
  stamps them), so a raster effect splitting a line is real. `flushBeam()`
  before the write gives that for free.

## Phases

### Phase 1: the ULAplus palette mode (the core) — done

The feature people mean by "ULA 256". Everything else builds on it.

1. **`machines/spectrum/ulaplus.ts`**: the chip state: `register`, `mode`,
   `paletteBytes: Uint8Array(64)`, `rgba: Uint32Array(64)` kept in step on
   every write, `fitted`. Pure, no imports beyond utils. Holds the GRB332 →
   ABGR conversion as a 256-entry lookup built once.
2. **`ula.ts`**:
   - Add `plus: Uint32Array | null`: the 64-entry RGBA table while the palette
     mode is on, `null` otherwise. Keeping it a single nullable field makes it
     one test on the hot path.
   - `decodeAttr()`: when `plus` is set, `clut = attr >> 6`, ink =
     `plus[clut*16 + (attr & 7)]`, paper = `plus[clut*16 + 8 + ((attr >> 3) & 7)]`,
     and no flash swap.
   - Border: `fillBorder()` keeps taking a colour index (0-7 border, 8-15
     bright hi-res) and turns it into a colour through `borderRGBA(index)`,
     which under ULAplus gives entry 8 + n for the border and 24-31 for the
     hi-res pair.
   - `drawTimexCell()` hi-res inks/papers come from entries 24-31 when `plus` is
     set (only reachable on the TC2048 until phase 3).
   - `blankCells()` (text mode) already goes through `decodeAttr()`, so it needs
     no change.
3. **`io.ts`**: a `ulaplus.fitted` branch early in both if-chains: `0xBF3B`
   write sets the register; `0xFF3B` write calls `s.flushBeam()` if the colour
   on screen would change (palette entry value changes while the mode is on,
   or the mode bit flips), then writes; `0xFF3B` read returns the entry or the
   mode byte. In the TC2048's `timexOut` / `timexIn` as well, since the TC2048
   can carry one.
4. **`spectrum.ts`**: own the `UlaPlus`, push `ula.plus` when the mode or the
   fitted state changes, a `setUlaPlusFitted(on)` live toggle like
   `setSpecdrumFitted`, and read the `ulaplus` setting in the settings pump.
   Unfitting turns the mode off and redraws.
5. **UI**: a checkbox in `machines/spectrum/ui/hardware-section.tsx` next to the
   SpecDrum ("ULAplus — 64-colour palette on ports 0xBF3B/0xFF3B"), persisted
   as `ulaplus`. The `color-map` setting is ignored while the palette mode is
   on, because ULAplus colours are absolute RGB. Phosphor tints still apply.
6. **Tests** (`tests/machines/spectrum/ulaplus.test.ts`), with expected values
   taken from the spec, not from the code:
   - GRB332 conversion: all four blue codes (0/109/182/255), green and red at
     000, 001, 100, 111, a full byte such as `0b101_011_10`.
   - Attribute mapping: one cell per CLUT; FLASH set does not swap ink and paper.
   - Border uses entry 8 + n; hi-res uses 24 + n / 31 - n.
   - Port decode: `0xBF3B` / `0xFF3B` do not reach the AY, 7FFD or 1FFD on
     the 128K and +3, and an unfitted machine still reads the floating bus
     there.
   - Read-back of an entry and of the mode byte.
   - A palette write in the middle of a display line splits that line's colour
     at the beam (the beam-path renderer, the same way the Nirvana tests do).
7. **Verify** in the browser with *Uwol Quest for Money [ULAplus Support]* (in
   `E:\retro\sinclair\spectrum\Games\[TZX]`) and BasinC's
   `UlaPlusPaletteTest*.bas` (`E:\retro\sinclair\spectrum\Emulators\BasinC\examples\BasinC\Tests`).

### Phase 2: persistence and file formats — done

1. **SZX `PLTT` block**: `chFlags` (0/1), `chCurrentRegister`,
   `chPaletteRegs[64]`, `chFf` (port 0xFF, added in 1.1a). Read always; write
   only when ULAplus is fitted. Loading a snapshot that has the block fits
   ULAplus (and records the Hardware-pane option, as the board issue does) when
   the block shows the palette in use: on, or any entry set. A block with the
   palette off and every entry zero fits nothing. Refresh-resume uses SZX, so it
   comes along with it.
2. **.scr variants** in `screen-formats.ts`: 6976 (standard + 64 palette bytes),
   12352 (hi-colour + palette), 12353 (hi-res + port-0xFF byte + palette).
   Library thumbnails then show ULAplus screens in colour.
3. **Export**: `screenExportBytes('scr')` appends the 64 palette bytes when the
   palette mode is on.
4. **MCP**: report ULAplus state (mode, register, 64 entries) through the
   existing `chip_state` tool, so a palette can be checked without a screenshot.
5. Tests: SZX round trip, each new .scr size decoded against hand-built bytes.

### Phase 3 (optional): Timex video on non-Timex models

ULAplus 1.1 made the Timex screen modes an optional part of the chip, set
through port 0xFF on any Spectrum. On a 128K the display bank picks the screen
(table in the spec: bank 5 or 7).

- Reuses the TC2048 renderer (`drawTimexCell`, `xScale`) as it is. The main
  work is letting the 128K/+3 paths enable it and offsetting screen 0/1 into
  bank 5 or 7.
- **Risk:** port 0xFF on a 48K/128K reads the floating bus, and some games
  depend on that (Arkanoid, Cobra, Sidewize and others). Decoding 0xFF breaks
  them. So this is a separate setting, off by default, and not part of the
  plain "ULAplus" checkbox.

### Phase 4 (optional): Radastan mode

ZX-Uno's 128x96 linear mode, 4 bits a pixel, colours from the ULAplus palette.
It is selected through the ULAplus mode register. The exact register value,
memory layout, border source and timing must be confirmed against the ZX-Uno
documentation before any code is written: none of the ULAplus sources read so
far describe it. *Arkanoid (2002)(Radastan)* in the local library is by the
author, not a Radastan-mode program, so we still need test software.

### Phase 5 (optional): frame blending (Gigascreen and flicker)

Gigascreen / 3-colour pictures and many flicker-multiplexed games alternate two
frames and count on the eye (and CRT persistence) to mix them. A display option
that averages each frame with the previous one shows them as intended.

- Machine-agnostic, so it lives in `src/display/` (both the WebGL and canvas
  renderers keep the previous frame and mix 50/50) and the display settings, not
  in the Spectrum folder. Other machines with flicker (Atari, C64 demos) get it
  free.
- Off by default; it smears motion in ordinary games.
- Screenshots take the blended picture only if we decide they should; default
  is the raw frame.

## Out of scope

- ZX Spectrum Next layers (ULANext, Layer 2, tilemap, sprites): a separate
  machine.
- The Spectra video interface: a different 64-colour design with its own ports
  and memory; worth its own plan if wanted.

## Decisions

1. ULAplus is off by default (it is a Hardware-pane option, `ulaplus`).
2. Open: which optional phases to take on: Timex video on 128K (3), Radastan
   (4), frame blending (5).
3. Open: whether a ULAplus palette viewer (64 swatches) belongs in the debug
   panes. `chip_state` already lists the palette.

## Known gaps after phases 1-2

- OCR's styled output still names colours from the ULA's 16-colour palette,
  not the ULAplus one.
- The mode-group register sub-group (which spec 1.1 ties to the Timex port 0xFF
  modes) is stored but not acted on; that belongs to phase 3.
- Greyscale (mode bit 1) is stored but not drawn: it was deprecated in 1.1a.

## Sources

- ULAplus spec: https://zxdesign.itch.io/ulaplus
- Sinclair Wiki: https://sinclair.wiki.zxnet.co.uk/wiki/ULAplus
- Spectrusty `plus.rs` (behaviour reference only):
  https://docs.rs/crate/spectrusty/latest/source/src/chip/plus.rs
- John Elliott, ULA256 / PAL256:
  https://www.worldofspectrum.org//pub/sinclair/games-info/c/CPM256.txt
