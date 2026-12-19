# Plan: Tandy TRS-80 Color Computer (CoCo 2, then CoCo 3)

Status: **phases 0-4 committed** on `feature/coco`, in the sibling worktree
`F:/src/zx/zx84-coco`, rebased onto `dev` at b1788961 on 2026-12-19: phase 0
is 8ecda2ec, phases 1-2 6ed57c03, phase 3 05a3d5c6, phase 4 1c7de033, the
software sweep and its two fixes f6e36c96, phase 5 (the CoCo 3) 5af6b172:
5a-5c are done, and 5d's ALT/CTRL/F1/F2, 512K, OCR and sweep; 5d's PAL board
and token table are not. `coco3.rom` went up to R2 on 2026-12-19. Nothing is pushed. The 6809 core, debugger and machine base
reached `dev` with the Vectrex (PR #106). Phase 0 added the 6809 HALT input
and the MC6821 port A pin-level read-back. Phase 1 boots the CoCo 2 and 2B to
`OK` headless; phase 2 adds the SAM's CPU rates, sound, joysticks, the
cassette, artifact colours, cartridges and snapshots; phase 3 the FD-500 and
Disk BASIC 1.1; phase 4 the BASIC listing, OCR, fast tape loading, the
on-screen keyboard and the machine sheet. All of it is tested headless against
the real ROMs. Nothing has been checked in the browser. The ROMs are on R2
under `roms/coco/` (2026-12-17).

The machine sheet is [`docs/machines/coco.md`](../machines/coco.md), written to
[`TEMPLATE.md`](../machines/TEMPLATE.md). This plan stays for phase 5.

There is one new machine kind, `coco`, in a new folder `src/machines/coco/`. It
has nothing in common with the TRS-80 Model I/III (`src/machines/trs80/`) except
the badge: the CPU, video, memory map, keyboard and tape format are all different.
The model ids are:

- `coco2`: CoCo 2 (26-3134/3136). Color BASIC 1.2 and Extended Color BASIC 1.1,
  16K or 64K RAM, the original MC6847 with no lowercase.
- `coco2b`: CoCo 2B (26-3134B/3136B). Color BASIC 1.3 and the MC6847T1 with true
  lowercase.
- `coco3`: CoCo 3 (26-3334). Adds the GIME, 128K/512K RAM and 80-column and
  320/640-wide modes. It is a separate, later phase (phase 5).

The CoCo 1 is a `coco2` with a different RAM option and Color BASIC 1.0/1.1. We
don't have a 1.0/1.1 ROM, so it gets a model id only if one turns up. The Dragon
32/64 uses the same SAM, VDG and PIAs. It is out of scope here, but the plan keeps
every chip it shares in `src/cores/` so a Dragon port later costs only a board.
The MC-10 (a 6803) and the PAL CoCo 1/2 are out of scope.

Hardware facts come from memory of the *Color Computer Technical Reference
Manual* (Tandy, 1981), the MC6883 SAM, MC6847/MC6847T1 VDG and MC6821 PIA
datasheets, the *Color Computer 3 Service Manual*, and the JVC/VDK/CAS format
notes on the CoCo community wikis. Items marked **verify** must be checked against
a primary source, or against the ROM's own behaviour, before code depends on them.
XRoar and MAME's `trs/coco*` may be read as documentation only; no code is copied
from them (see AGENTS.md).

---

## 1. The machine (CoCo 1/2)

### Clocks and frame

- The master clock is 14.31818 MHz (4 × NTSC colour burst). The SAM divides it
  for the CPU (6809E, E/Q clocks) and the VDG.
- The CPU runs at 0.894886 MHz (÷16). Setting the SAM's rate bits gives
  "address-dependent" mode: ROM and I/O cycles at 1.79 MHz, RAM at 0.89 MHz. That
  is the `POKE 65495,0` speed-up. Full 1.79 MHz mode (`POKE 65497,0`) stops video
  and RAM refresh on a CoCo 1/2. **verify** which address ranges are fast in
  address-dependent mode, including `FFxx`.
- NTSC frame: 262 lines, 57 CPU cycles per line at ÷16 (14,934 per frame, about
  59.94 Hz), of which 192 lines are active. **verify** the exact line count and
  where the FS edge falls (it starts the vertical blank after line 192).

Because the CPU's cycle length changes with the address it touches, the machine
can't count frame time in CPU cycles. It counts master-clock ticks instead. The
6809 core calls the bus once per cycle, dead cycles included, so the `read`/`write`
hook adds 16 or 8 ticks per call from the SAM's current rate and the address. The
VDG and the HS/FS lines are timed off that counter.

### Memory map (64K, map type 0)

| Range | Contents |
| --- | --- |
| `0000–7FFF` | RAM. With 16K, only `0000–3FFF` is real and the rest mirrors (**verify**) |
| `8000–9FFF` | Extended Color BASIC ROM (`extbas11.rom`, 8K) |
| `A000–BFFF` | Color BASIC ROM (`bas12.rom` / `bas13.rom`, 8K) |
| `C000–FEFF` | Cartridge ROM (CTS). Disk BASIC (`disk11.rom`) sits here when the disk controller is plugged in |
| `FF00–FF1F` | PIA 0 (4 registers, mirrored) |
| `FF20–FF3F` | PIA 1 (4 registers, mirrored) |
| `FF40–FF5F` | Cartridge I/O (SCS): the disk controller |
| `FF60–FFBF` | Unused on a CoCo 1/2 (the GIME lives at `FF90–FFBF` on a CoCo 3) |
| `FFC0–FFDF` | SAM control bits |
| `FFE0–FFFF` | Vectors, from the top of the BASIC ROM (`BFF0–BFFF`) |

SAM map type 1 (`TY` set) makes `8000–FEFF` RAM too: the 64K "all-RAM" mode
that OS-9 and some games use. The P1 bit pages the upper 32K on 32K-chip
machines. **verify** whether P1 matters on any model we support.

### SAM (MC6883 / 74LS783)

Writing to `FFC0–FFDF` sets or clears one bit each: the even address clears it
and the odd address sets it. The data byte is ignored.

| Addresses | Bits | Meaning |
| --- | --- | --- |
| `FFC0–FFC5` | V0–V2 | VDG addressing mode: bytes per row and how many lines each row repeats |
| `FFC6–FFD3` | F0–F6 | Display start = F × 512 |
| `FFD4–FFD5` | P1 | Page select |
| `FFD6–FFD9` | R0–R1 | CPU rate |
| `FFDA–FFDD` | M0–M1 | Memory size (4K/16K/64K dynamic RAM) |
| `FFDE–FFDF` | TY | Map type |

The SAM generates the display addresses itself, from V0–V2. The VDG's GM/AG pins
are set separately, through PIA 1, and the two may disagree. Software relies on
that: BASIC sets both, but games pair "wrong" SAM and VDG modes to get more
colours or resolutions. So the **SAM decides which bytes are fetched, and the VDG
decides how they are drawn.** That splits the current MC6847 core (section 2).

### PIAs (two MC6821)

PIA 0 (`FF00`) drives IRQ:

- PA0–PA6: keyboard rows (in). PA7: joystick comparator (in).
- PB0–PB7: keyboard column strobes (out).
- CA1: HS (horizontal sync, about 15.7 kHz). CB1: FS (field sync, 60 Hz). BASIC's
  `TIMER` and its interrupt-driven tasks run off FS on IRQ.
- CA2 and CB2: SEL1 and SEL2, the analogue multiplexer select bits.

PIA 1 (`FF20`) drives FIRQ:

- PA0: cassette data in. PA1: RS-232 out. PA2–PA7: the 6-bit DAC.
- CA1: RS-232 carrier detect. CA2: cassette motor relay.
- PB0: RS-232 in. PB1: single-bit sound. PB2: RAM-size sense (**verify** per
  model).
- PB3 = CSS, PB4 = GM0 (also the VDG's INT/EXT), PB5 = GM1, PB6 = GM2, PB7 = A/G.
- CB1: CART (cartridge autostart). CB2: SNDEN (sound enable to the speaker).

VDG character pins: data bit 7 drives A/S (semigraphics) and bit 6 drives INV.
INT/EXT is tied to GM0. **verify** against the schematic.

### Analogue multiplexer, sound and joysticks

SEL1/SEL2 route one of four sources to the TV sound: the DAC, the cassette input,
the cartridge sound line, or none. SNDEN gates it. The same mux selects which
joystick axis feeds the comparator. The ROM reads a joystick by successive
approximation: it writes DAC values and reads PA7 after each one. So the
joysticks are just "compare the DAC against the selected axis", recomputed
whenever the DAC, SEL1/SEL2 or a stick moves. The fire buttons come in on the
keyboard row inputs (right button PA0, left PA1; **verify**). The DAC is also the
cassette output; CSAVE writes its sine wave through it.

### Keyboard

The keyboard is a 7×8 matrix: the CPU strobes PB low one column at a time and
reads the active-low rows on PA0–PA6.

| Row | PB0 | PB1 | PB2 | PB3 | PB4 | PB5 | PB6 | PB7 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| PA0 | @ | A | B | C | D | E | F | G |
| PA1 | H | I | J | K | L | M | N | O |
| PA2 | P | Q | R | S | T | U | V | W |
| PA3 | X | Y | Z | ↑ | ↓ | ← | → | SPACE |
| PA4 | 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 |
| PA5 | 8 | 9 | : | ; | , | - | . | / |
| PA6 | ENTER | CLEAR | BREAK | — | — | — | — | SHIFT |

**verify** this against the ROM's key table, the way the Einstein port used the
MOS table as its oracle. The CoCo 3 fills the PA6 gaps with ALT, CTRL, F1 and F2.

### Video (MC6847 / MC6847T1)

The VDG modes are text 32×16, SG4, SG6, and the CG1–CG6 / RG1–RG6 graphics modes
(BASIC's PMODE 0–4). Together with the SAM they also give SG8/SG12/SG24, where
the SAM repeats each row fewer times. The T1 (CoCo 2B) adds lowercase and an
inverse attribute, and drops SG6. **verify** the T1 differences.

On an NTSC composite TV, PMODE 4 (256 across, two colours) shows **artifact
colours**: alternate pixels read as red or blue. Which way round depends on the
colour-burst phase at power-on, so the user picks it (BASIC games say "press
reset until the screen is red"). Most CoCo games are written for artifact
colours, so this is a must-have, not polish.

### Cassette

The tape is Kansas City FSK: a 0 bit is one 1200 Hz cycle and a 1 bit is one
2400 Hz cycle. A block is a leader of `$55` bytes, then `$3C` (sync), block type
(0 = file name, 1 = data, `$FF` = end of file), length, data and checksum,
followed by `$55`. A `.cas` file is that byte stream as it sits on tape, leaders
included; it is unrelated to the TRS-80 `.cas`. `.wav` works through the same
deck. The ROM reads PA0 by timing its edges, so a pulse deck plus the ROM is
enough for loading; a trap-based fast loader is phase 4.

### Disk (FD-500 / 26-3022 controller)

The controller is a WD1793 at `FF48–FF4B`, with a write-only latch (DSKREG) at
`FF40`:

- bits 0–2: drive select 0–2
- bit 3: motor on
- bit 4: write precompensation
- bit 5: density
- bit 6: drive select 3 (the side select on double-sided drives)
- bit 7: HALT enable

Checked against Disk BASIC 1.1: its drive table at `$D89D` is `01 02 04 40`,
it ORs in `$20` and `$08` for every operation (`$D774`/`$D780`), `$10` from
track 22 on (`$D77C`), and `$80` only inside its transfer loops.

Disk BASIC reads a sector with an untimed loop: `LDA $FF4B / STA ,X+` with no
status check. The controller **halts the CPU while DRQ is low** (when bit 7 is
set) and turns INTRQ into **NMI** to break the loop. So the 6809 core needs a
HALT input (section 2), and the board must gate INTRQ onto NMI.

Disk format: 35 tracks, 18 sectors of 256 bytes, sectors numbered 1–18, MFM,
single-sided. The directory is on track 17. OS-9 uses 40/80 tracks and two
sides.

### Disk images

- `.dsk` (JVC): headerless or with a short header. The header length is the file
  size mod 256. Byte 0 is sectors per track (18), byte 1 sides, byte 2 the
  sector-size code, byte 3 the first sector id (1), byte 4 the attribute flag.
- `.os9`: JVC as well.
- `.vdk`: the Dragon format. Accept it too; it costs almost nothing.
- `.dmk`: already exists (`src/media/floppy/dmk.ts`).

### Cartridges

Program Paks are `.ccc` and `.rom` files of up to 16K at `C000`. The cartridge
ties CART to the Q clock, so a FIRQ via PIA 1 CB1 auto-starts it. A cartridge and
the disk controller can't both be fitted; a multi-pak is not in this plan.

### CoCo 3 (GIME)

The CoCo 3 keeps the CoCo 2's 6809E, two PIAs, DAC, cassette and cartridge
port, and replaces the SAM, the VDG and the RAM decode with one custom chip,
the GIME (`$FF90-$FFBF`, and it answers the SAM's `$FFC0-$FFDF` too). It is
custom silicon only the CoCo 3 has, so it goes in `src/machines/coco/gime.ts`.

Sources, checked 2026-12-19: Chris Lomont, *Color Computer 1/2/3 Hardware
Programming* v0.82 (L); Sock Master's GIME register reference as reposted on
cococommunity.net (S); the CoCo 3 ROM itself (`coco3.rom`, md5
7233c6c429f3ce1c7392f28a933e0b6f; R); and, for timing only, the comments and
behaviour of MAME's `trs/gime.cpp` (M; facts learned, no code taken). Where
they disagree it says so.

**Registers** (L, S agree):

| Address | Name | Bits |
| --- | --- | --- |
| `$FF90` | INIT0 | 7 COCO (1 = CoCo 1/2 video), 6 MMUEN, 5 IEN (GIME IRQ to the CPU), 4 FEN (GIME FIRQ), 3 MC3 (`$FExx` is the constant RAM page `$7FExx`), 2 MC2 (standard SCS), 1-0 ROM map: `0x` 16K internal + 16K external, `10` 32K internal, `11` 32K external (vectors excepted) |
| `$FF91` | INIT1 | 6 memory type (256K/64K chips), 5 TINS (timer clock: 1 = 279.365 ns, 0 = 63.695 µs, i.e. a line), 0 TR (MMU task: 0 = `$FFA0-7`, 1 = `$FFA8-F`) |
| `$FF92` / `$FF93` | IRQENR / FIRQENR | 5 TMR, 4 HBORD, 3 VBORD, 2 EI2 (serial), 1 EI1 (keyboard: a 0 on any of PIA 0 PA0-PA6), 0 EI0 (cartridge). A read returns the sources that came in and clears them (M: and writing ANDs the pending set with the new enables) |
| `$FF94` / `$FF95` | timer | 12 bits, MSB nibble in `$FF94`. Writing `$FF94` reloads and restarts; `$FF95` only stores. At zero it raises TMR and reloads. 0 stops it. The count runs n+2 (1986 GIME) or n+1 (1987 GIME). It also clocks text blink (every 4 underflows, S) |
| `$FF98` | VMODE | 7 BP (1 graphics, 0 text), 5 BPI / DESCEN (composite phase invert; F1 held at reset sets it, R), 4 MOCH (monochrome composite), 3 H50, 2-0 LPR lines per row: 1, 2, 3, 8, 9, 10, 11 ("12?"), infinite (L; 001 and 010 marked "CoCo1&2") |
| `$FF99` | VRES | 6-5 LPF: 00 192, 01 200 (shows 199, L), 11 225, 10 undefined; 4-2 HRES: graphics 16, 20, 32, 40, 64, 80, 128, 160 bytes per row; text 32/40/64/80 columns from bits 4 and 2; 1-0 CRES: 2, 4, 16 colours (graphics), attributes on (text, bit 0) |
| `$FF9A` | border | 6-bit colour, CoCo 3 modes only |
| `$FF9C` | VSC | vertical smooth scroll, 4 bits |
| `$FF9D` / `$FF9E` | vertical offset | start of video = value × 8 in the 512K space (`$FF9D` × 2048 + `$FF9E` × 8). Latched at the top of the field (M). In CoCo mode only `$FF9D` bits 7-5 and `$FF9E` bits 5-0 count, plus the SAM's F0-F6 × 512 (M) |
| `$FF9F` | horizontal offset | 7 HVEN (256-byte rows), 6-0 offset × 2 bytes |
| `$FFA0-$FFAF` | MMU | 8K block per CPU slot, task 0 then task 1. 128K = blocks `$30-$3F` (lower numbers alias them, L); 512K = `$00-$3F`. Reads: the top two bits float. In ROM mode blocks `$3C-$3F` are ROM: the block's low two bits pick the 8K of the `$8000-$FFFF` ROM space, in any slot (Castle of Tharoggad maps `$3E`/`$3F` at `$8000` and runs its own code there). With MMUEN clear, slot n is block `$38`+n (M) |
| `$FFB0-$FFBF` | palette | 6 bits. RGB: bit 5 R1, 4 G1, 3 B1, 2 R0, 1 G0, 0 B0 (2 bits a channel, M: level × `$55`). Composite: bits 5-4 intensity, 3-0 hue (no formula: M uses a measured table) |
| `$FFD8` / `$FFD9` | rate | 0.89 / 1.79 MHz, and video carries on at the fast rate |
| `$FFDE` / `$FFDF` | map type | ROM mode / all-RAM mode |

**Text attribute byte** (L): 7 blink, 6 underline, 5-3 foreground
(palette 8-15), 2-0 background (palette 0-7). Two bytes a cell, character
then attribute; 128 characters, no semigraphics. The glyphs are in a font ROM
**inside the GIME** (M), which we do not have.

**Vectors and the boot** (R): `$FFF2-$FFFF` hold `$FEEE`, `$FEF1`, `$FEF4`,
`$FEF7`, `$FEFA`, `$FEFD` and reset `$8C1B`. Reset writes INIT0 `$0A` and
jumps to `$C000`, which fills the palette with `$12`, loads the MMU with
`38 39 34 3B 3C 3D 3E 3F` / `38 30 31 32 33 3D 35 3F`, sets INIT0 `$CE`, runs
from `$4000` (block `$34`), sets the timer to `$FFF` and `$FF98-$FF9F` to
`00 00 00 00 0F E0 00 00` (so video starts at `$70000`, the RAM BASIC sees at
`$0000`), copies `$8000-$BFFF`, a `DK` pak's `$C000-$DFFF` and `$E000-$FDFF`
from ROM to RAM, goes all-RAM, puts the composite palette in, and enters
Color BASIC at `$A027`. It never copies `$FFE0-$FFFF`, yet its interrupts work
in all-RAM mode, so **the vectors read from the internal ROM in every mode**
(inferred; L and S say only that they cannot be changed).

**Frame** (M): 263 lines at 60 Hz, one more than the 6847. At 192 lines: 25
top border, 192 body, 27 bottom border, 6 retrace, 13 blanking. 200 lines has
23 top border, 225 lines 8 (M's summary only: **verify**). Field sync goes low
at the end of the body, HS is low only in retrace. A line is 228 colour clocks,
as on the CoCo 2. VBORD fires near the start of the first bottom-border line,
HBORD on HS.

**Power-on palette** (L): composite `12 24 0B 07 3F 1F 09 26 00 12 00 3F 00
12 00 26` (R has the same table at `$C236`), RGB `12 36 09 24 3F 1B 2D 26 00
12 00 3F 00 12 00 26`.

**Keyboard** (L): row 6 (PA6) gains ALT (column 3), CTRL (4), F1 (5) and F2
(6) beside ENTER, CLEAR, BREAK and SHIFT.

Still open, not in any source read: which palette entries the CoCo-mode VDG
colours come from; the 200/225-line borders; the composite colours; the
GIME's own font (both its 32-column copy of the VDG's and the 40/80-column
one).

---

## 2. What already exists

| Need | Existing code | Reusable as-is? |
| --- | --- | --- |
| 6809 core | `src/cores/mc6809.ts` (Vectrex) | ◐ cycle-exact, datasheet-timed, tested. It needs a **HALT input**: while asserted, burn one cycle per `step()` between instructions |
| 6809 debugger, disassembler, trace | `src/debug/m6809/` | ✅ |
| 6809 machine base | `src/machines/shared/m6809-machine-base.ts` | ✅ |
| MC6847 VDG | `src/cores/mc6847.ts` (used by the Atom) | ◐ draws a whole field at once with VDG-derived fetch geometry. See below |
| MC6821 PIA | `src/cores/m6820.ts` (Apple I, Atari, Atom) | ◐ untouched by the Vectrex merge, which changed the 6522 VIA instead. It has what the CoCo wires: C1 edge flags, CA2/CB2 manual outputs with `onCa2Change`/`onCb2Change`, `irqA`/`irqB`, read-clears-flags. See below |
| WD1793 | `src/cores/wd179x.ts` (+D, Beta Disk, TRS-80) | ✅ polled or `onInterrupt`, DRQ exposed |
| DMK | `src/media/floppy/dmk.ts` | ✅ |
| Disk model, floppy sound, disk-state, disk save | `disk-image.ts`, `floppy-sound.ts`, `disk-state.ts`, `shared/disk-save.ts` | ✅ |
| Pulse deck, `.wav` | `src/media/tape/tap.ts`, `wav.ts`, `shared/deck-tape-service.ts` | ✅ |
| FSK demodulator | `shared/cassette-fsk.ts` (BBC, Electron) | ◐ the CoCo ROM does its own edge timing on PA0, so a raw level is enough for loading. The FSK classifier is useful for a fast loader and for a `.wav`→`.cas` block lister |
| Analogue sticks | `shared/analog-stick.ts` | ✅ positions in; the machine does the comparator |
| Audio, DAC | `shared/audio-mixer.ts`, `shared/dc-blocker.ts` | ✅ |
| Native snapshots | `shared/native-state.ts`, `state-io.ts` | ✅ |
| On-screen keyboard | `src/ui/keyboard/latch-keyboard.ts`; the TRS-80 `ui/keyboard/` is the closest shape | ✅ |
| Microsoft BASIC lister | `src/basic/trs80-basic-parser.ts`, `msx-basic-parser.ts` | ◐ same lineage, but Color BASIC's token table differs |

### MC6847 core changes (shared with the Atom; keep it green)

1. **A per-line API.** Add a `renderLine(bytes, lineInRow, out, offset)` that
   draws one scanline from the bytes the caller fetched. The CoCo's SAM supplies
   the bytes, so the VDG no longer decides fetch geometry. The Atom's `render()`
   stays and is rebuilt on top of `renderLine` (or left alone if that is
   simpler); its pixels must not change.
2. **Mid-frame changes.** Rendering line by line, as the frame runs, picks up CSS
   and mode writes during the frame. Some games split the screen, and FS/HS-timed
   code relies on it.
3. **CoCo pin wiring.** `dataPins` already exists: the CoCo maps D7 → AS and
   D6 → INV, and drives INT/EXT from GM0. Add a `cocoModeBits(pb)` beside
   `setAtomModeBits`, or set the fields directly from the machine.
4. **The T1 variant.** A lowercase character set and the T1's attribute rules,
   behind a constructor option. Check whether `mc6847-font.ts` already has the T1
   glyphs; if not, they need a source (open question 4).
5. **Artifact colours.** A post-pass on two-colour 256-wide lines only, with phase
   off / red-blue / blue-red. Decide whether it lives in the machine (CoCo-only
   NTSC behaviour) or the core. The Apple II's NTSC path is the precedent; read
   it for the approach, don't share it.

### PIA (MC6821) checks

The CoCo is the heaviest PIA user yet: two chips, every control line wired, and
IRQ and FIRQ split by chip. Before the machine depends on `m6820.ts`, add tests
from the MC6821 datasheet for the behaviour the CoCo uses that the Apple I, Atari
and Atom never did:

1. **Port A output read-back.** On the 6821, reading an output bit of port A
   returns the *pin* level; on port B it returns the output latch. Today
   `portValue()` treats both ports as port B does. It matters wherever software
   reads back the DAC bits on PIA 1 port A. **verify** against the datasheet,
   then add a port-A pin-level path if it's needed.
2. **C2 manual output.** CR bits 5–3 = `110`/`111` set CA2/CB2 low/high, with
   one `onC2` callback per real change. SEL1/SEL2, the cassette motor and SNDEN
   all come from these.
3. **The FS/HS edges.** CB1 is FS and CA1 is HS, with the edge polarity BASIC
   sets. The flag is raised on the selected edge only. A read of the data
   register clears it: BASIC's IRQ handler reads `FF02` to drop FS.
4. **IRQ routing.** `irqA || irqB` of PIA 0 drives the 6809 IRQ, and that of
   PIA 1 drives FIRQ. The board re-evaluates both lines after every PIA access
   and every C1/C2 edge. That wiring is board code, not a core change.

The keyboard matrix belongs to the board, not the core. Some games scan it
backwards: they set PB to input and drive PA. So the board should model the
matrix both ways. A pressed key joins its row and column, and each side's
`pins` is the wired-AND of what the other side drives.

### New cores

- `src/cores/mc6883.ts`, the SAM. It is commodity silicon (CoCo 1/2, Dragon 32/64
  and others): the set/clear bit register file; the display address counter (the
  V0–V2 row/repeat rules, F × 512 base, wrap); the map-type and memory-size
  decode helpers; and the rate rules (`cycleTicks(addr)`). The core never calls
  back into the machine. The machine asks it for the next row's address at each
  HS.

---

## 3. Phases

Each phase ends with `npx tsc --noEmit`, `npx vitest run` and `npm run depcheck`
green, plus a boot check through the MCP (`screenshot`/`ocr`).

### Phase 0: core prerequisites

The 6809 core, `src/debug/m6809/` and `m6809-machine-base.ts` are on `dev` (the
Vectrex, 360e1373), so `feature/coco` branches from `dev` as AGENTS.md requires.
Two core changes remain. Both are shared with other machines, so keep the
Vectrex, Apple I, Atari and Atom suites green.

Done:

- **PIA.** Port A output bits now read back at the pin (the output latch
  wired-AND with `portAInput`); port B still reads its latch. That is the MC6821
  datasheet rule, and the Atari's port A (joysticks) now matches it too. The new
  tests in `tests/m6820.test.ts` cover the read-back, port B's CB1 flag, flags
  surviving DDR and control-register reads and writes, and C2 held as an
  output. Two older port-A tests used outside levels that fought the outputs;
  they now use levels that don't.
- **6809 HALT.** `setHALT()` / `haltLine` / `halted`, saved in the CPU state.
  The debugger's register view, step-over, step-out and trace treat a halted
  CPU as waiting. The tests in `tests/cores/mc6809.test.ts` (`MC6809 HALT`)
  cover the following, each with expectations from the MC6809E datasheet:
  - an idle cycle that touches only `$FFFF`;
  - a HALT raised mid-instruction takes effect after that instruction;
  - no extra cycle on release;
  - IRQ and FIRQ are held off;
  - NMI is latched and taken on release;
  - a toy HALT-paced read loop.

Open from phase 0, for the phase 3 board: the toy loop shows that the CPU
stops after each `LDA $FF4B`, before its `STA`, so the last byte is still in A
when the NMI arrives. Settled in phase 3: the 6809 now runs one instruction
after HALT is released before it looks at the interrupt lines (UNVERIFIED on
silicon; Disk BASIC needs it), and the board delays INTRQ by two byte times so
the CPU has halted first. See `src/machines/coco/fd500.ts`.

The original phase 0 checklist for HALT, kept for reference:

- HALT asserted mid-instruction takes effect at the next instruction boundary;
- while halted, each step costs one cycle and fetches nothing;
- releasing HALT resumes at the same PC;
- an NMI arriving while halted is taken once HALT is released.

**verify** the 6809E datasheet's HALT and NMI-while-halted behaviour, and write
the expected values from it, not from the code.

### Phase 1: the CoCo 2 boots to `OK`

- `src/cores/mc6883.ts`, the SAM, with tests: set/clear addressing; the F × 512
  base; V0–V2 row geometry for every mode; the rate rules.
- `mc6847.ts` per-line API and CoCo pin wiring (changes 1–3 above). The Atom's
  render tests must stay green and its boot screen unchanged.
- `src/machines/coco/`:
  - `models.ts` (`coco2`, `coco2b`, `isCocoModel`), `constants.ts` (clocks,
    lines, ticks), and `variants.ts` (ROM set, RAM, VDG variant).
  - `memory.ts`: RAM, the ROM slots, SAM map type 0/1, 16K/64K.
  - `io.ts`: the `FFxx` decode chain (PIA 0/1, SCS, SAM). It is a hot path, so
    follow the AGENTS.md rules.
  - `keyboard.ts`: the matrix and the strobe/read.
  - `video.ts`: the SAM row fetch → `vdg.renderLine` → frame buffer, plus the
    border (its colour follows CSS and the mode).
  - `coco-machine.ts`, extending `M6809MachineBase`: the frame loop in master
    ticks; HS on PIA 0 CA1 and FS on CB1 at the right lines; IRQ/FIRQ from the
    two PIAs.
  - `descriptor.ts` and `services/` (media, roms, input, probe, inspect).
- Registered in `registry.ts`, `src/models.ts`, `src/ui/machine-ui.ts`, and the
  model menu, next to the TRS-80 under Tandy.
- ROMs on R2 under `roms/coco/`: `bas12.rom`, `bas13.rom`, `extbas11.rom`,
  `disk11.rom`. The user's copies are in `N:/collections/retro/Tandy/ROMs/coco2`
  and `coco2b`.
- Visible: `EXTENDED COLOR BASIC 1.1` / `COPYRIGHT (C) 1982 BY TANDY` / `OK` on the
  green screen. Typing works and OCR reads the screen.
- Tests:
  - the keyboard matrix (strobe one column, read the right row bit);
  - the PIA 1 PB → VDG mode mapping;
  - SAM display address after `PMODE 4,1 : SCREEN 1,1` (from the ROM's own
    values);
  - FS → IRQ at 60 Hz (BASIC's `TIMER` advances once per frame).

Done (uncommitted):

- `src/cores/mc6883.ts`, the SAM, with `tests/cores/mc6883.test.ts`: the set/clear
  window, F x 512, the display counter for every V mode (including a V write
  mid-row and the wrap through $FFFF), the map type and the clear-cut rate
  cases. The address-dependent rate for $FFxx and V = 111 are marked
  UNVERIFIED in the core.
- `mc6847.ts`: `renderLine` and `borderColour`. `render` is rebuilt on
  `renderLine`; a diff over 64 mode combinations against the old core showed
  no changed pixel, and the Atom suite is green.
- `src/machines/coco/`: `models.ts`, `constants.ts`, `memory.ts` (the decode
  chain lives here, not in a separate `io.ts`), `keyboard.ts`, `video.ts`,
  `coco-machine.ts`, `descriptor.ts` and `services/` (media, roms, input,
  probe; no `inspect` until the BASIC token table in phase 4).
- Registered: `MachineKind`, `src/models.ts`, `registry.ts`, the model menu
  under Tandy, and the README.
- Checked against Color BASIC 1.2's own code: the keyboard matrix and its
  shifted symbols (the scan at $A1C1 and the table at $A26E), and the 64K
  sense (PIA 1 PB2 follows PIA 0 PB6; the reset code at $A060).
- `tests/coco.test.ts`: registration, the memory map, the matrix both ways,
  PB -> VDG pins, the RAM sense, the screen codes, and with the ROMs in
  `mcp/.cache/coco/` a boot to the banner, `PRINT 2+2`, one FS IRQ per field,
  and `PMODE 4,1 : SCREEN 1,1` (SAM V = 6 at BASIC's own page start, $BA).

Left over from phase 1:

- **Browser check**: not done. Typing, the status LED and the model menu have
  only been exercised headless.
- **coco2b** draws with the plain MC6847 font: no T1 lowercase yet
  (open question 4).
- **RAM**: a 64K board only. The SAM's M0-M1 and P1 are stored, not applied.
- **FS timing**: FS is low on lines 192-223, and the SAM reloads F at line 0.
  Both are UNVERIFIED against the MC6847 datasheet's field timing.
- **Typing**: a key is held 3 frames with a 3-frame gap, and 15 frames after
  ENTER, because BASIC drops a key pressed while it stores a line.
- **OCR**: `ocrScreenForMcp` reads the SAM's text page; no transcribe overlay
  until the OCR engine in phase 4.

### Phase 2: graphics, sound, joysticks and cassette

- Artifact colours (change 5) and a Display-pane option for the phase.
- Mid-frame VDG and SAM writes picked up line by line (change 2).
- The DAC, single-bit sound and the SEL1/SEL2/SNDEN mux, mixed through
  `AudioMixer` with a DC blocker. BASIC `SOUND` and `PLAY` must sound right.
- Joysticks: the comparator against the selected axis; buttons on the row
  inputs; `analog-stick.ts` host input. `JOYSTK(0)` must read 0–63 across the
  range.
- `src/media/tape/coco-cas.ts`: `.cas` → pulse blocks (1200/2400 Hz), plus a
  block lister for the tape pane. `.wav` through the existing deck. The motor
  relay (PIA 1 CA2) starts and stops the deck. CSAVE records through the DAC
  (pulse recorder → `.cas` or `.wav` out).
- Cartridges: `.ccc` / `.rom` at `C000`, with CART → FIRQ autostart.
- Snapshots: native `.cocostate`.
- Tests:
  - `.cas` encoding round-trips (bytes → pulses → the ROM's own CLOAD on a short
    test program);
  - the DAC/mux routing truth table;
  - the joystick comparator at both ends and the midpoint.

Done in phase 2 (uncommitted, 2026-12-18), each piece checked against Color
BASIC 1.2's own code:

- **The clock**: the frame loop counts SAM half-cycles (8 master ticks, 114 a
  line); each bus cycle adds 2 or 1 from `sam.cycleTicks`. A RAM loop in rate 1
  runs its RAM cycles slow and its `$FFFF` dead cycle fast, exactly. The beam
  and the interrupt log are in half-cycles too.
- **Sound and joysticks** (`analog.ts`): SOUND ($A951) clears SEL1/SEL2 and
  plays mid/high/mid/low DAC steps with SNDEN on, for 4 FS interrupts per
  duration unit; JOYSTK ($A9DE) puts the axis on SEL1 + 2*SEL2 (0 right X,
  1 right Y, 2 left X, 3 left Y) and binary-searches the DAC against PA7.
  Fire buttons pull PA0 (right) and PA1 (left) low. Single-bit sound (PB1)
  plays on the mixer's beeper channel, the multiplexer on its DAC channel.
- **Cassette** (`cassette.ts`, `media/tape/coco-cas.ts`): `.cas` and `.wav`
  on the deck, the motor on PIA 1 CA2, the tape on PA0. The reader ($A755)
  times rising edge to rising edge; CSAVE ($A82A) steps a 36-entry sine table
  (every entry for a 0, every other for a 1), so the recorder keeps rising
  crossings of DAC code 32 and decodes them, aligning each burst on its
  leader. CSAVE → decode → CLOAD → RUN round-trips. Saves come out as `.cas`.
- **Artifact colours** (`video.ts`): a Display-pane choice (`coco-artifact`:
  red first, blue first, off). In a buff RG6 line a pixel pair lit on one
  side takes that side's hue.
- **Cartridges**: `.ccc`/`.rom` up to 16K at `$C000`, a power-of-two image
  mirrored through the window. Insert and eject power-cycle; an autostart pak
  pulses CART (PIA 1 CB1) once a line, and Color BASIC's FIRQ handler
  ($A0F6) starts it, about 160 fields after power-on.
- **Snapshots**: `.cocostate` (magic `ZXCC`), the cassette left out.

Left over from phase 2:

- **Browser check**: sound, joysticks, the tape pane and the Display choice
  have only been exercised headless.
- **Real tapes**: no CoCo `.cas` or `.wav` from outside has been loaded; the
  round trip uses this encoder. A bit-shifted `.cas` (not byte-aligned) plays
  as one run and will not load.
- **UNVERIFIED**: the multiplexer's channels 1-3 (cassette, cartridge, none)
  and single-bit sound bypassing SNDEN come from the technical reference, not
  the ROM; the artifact hues are an approximation; a green (CSS clear) RG6
  line gets no artifacts; the fast rate (R=2/3) keeps the picture and RAM
  going, where a real CoCo 2 loses both; address-dependent rate ignores TY.
- **Cartridge options**: every `.ccc` autostarts; there is no way to plug in
  a pak that does not (the Disk BASIC ROM is phase 3's).
- **CSAVE to `.wav`**: not offered; the `.cas` save only.

### Phase 3: Disk BASIC

- The FD-500 board in `src/machines/coco/peripherals/disk-controller.ts`: the
  DSKREG latch, the WD1793 at `FF48`, HALT-while-DRQ-low gating, and INTRQ →
  NMI.
- Up to 4 drives, using `shared/drive-count.ts` and the disk pane.
- `src/media/floppy/jvc.ts`: JVC `.dsk` / `.os9` and `.vdk` → `DskImage`, with
  write-back and save. DMK comes from the existing parser.
- Disk BASIC 1.1 (`disk11.rom`) in the cartridge slot when the controller is
  fitted, chosen as a peripheral option (`PeripheralSwitch`). It is mutually
  exclusive with a cartridge.
- Visible: `DISK EXTENDED COLOR BASIC 1.1`; `DIR`, `LOAD`, `SAVE`, `RUN` and
  `DSKINI` work; `DOS` boots an OS-9 Level 1 disk if we can find one (open
  question 3).
- Tests:
  - the JVC header-length rule (0, 1, 2, 3 and 5 header bytes);
  - DSKREG drive and side select;
  - HALT stalls the read loop until DRQ, and NMI ends it, on a hand-built sector.

Done in phase 3 (uncommitted, 2026-12-19):

- **The board** (`src/machines/coco/fd500.ts`, not `peripherals/`): DSKREG,
  the WD1793 (`cores/wd179x.ts`, 18 sectors a formatted track) at `$FF48`, HALT
  while halt enable is set and DRQ is low, INTRQ to NMI with DSKREG bit 5. Two
  rules come from Disk BASIC's loops: INTRQ clears halt enable and holds it
  clear until the status is read (the write loop writes DSKREG again after its
  last byte; without this the CPU stays halted for good), and INTRQ arrives
  64 µs after a command's last byte (the core moves bytes at once, so without
  the delay the NMI beats the last byte's store). Each rule has a test that
  fails without it.
- **The 6809** (`cores/mc6809.ts`): one instruction after HALT release before
  any interrupt; the phase 0 HALT tests were changed to match.
- **Images** (`src/media/floppy/coco-disk.ts`, not `jvc.ts`): JVC (`.dsk`,
  `.os9`) with the header-length rule, VDK, and DMK in a `.dsk` or `.dmk` by
  the existing parser. Saves as JVC with the shortest header, or extended DSK
  when the tracks differ, or HFE for an HFE disk. VDK saves as `.dsk` (JVC).
- **Fitting**: a Peripherals-pane switch (`coco-fdc`, `add-ons.ts` and
  `ui/add-ons.tsx`, as the MSX does its disk interface), not a cartridge
  choice. It power-cycles; a Program Pak is refused while it is in. The Drives
  pane (Drive 0-3, count menu) shows only while it is fitted. Disk BASIC's ROM is
  an aux ROM (`aux-roms.ts`, `coco/disk11.rom`, cache key `coco-disk11-rom`).
- **Blank disks**: the drive pane offers JVC "formatted" (as DSKINI0 leaves a
  disk: every byte `$FF`, sectors at skip factor 4) and "unformatted" (no
  tracks; DSKINI formats it).
- **Snapshots**: an `FDC ` section with the board, the controller and the
  drives' disks. A snapshot with the controller is refused by a machine
  without it, and the other way round.
- **Tests** (`tests/coco-disk.test.ts`): the JVC header rule (0-5 bytes),
  short images, save round trips, VDK, the formatted blank; DSKREG drive, side,
  motor and density; the read and write loops on a hand-built sector (every
  byte, the last included; HALT only after the last byte, for the INTRQ delay;
  no halt left after the status read); NMI gated by bit 5; and with the ROMs:
  the banner, DSKINI0 matching the formatted blank byte for byte, SAVE/DIR/
  LOAD/RUN, SAVEM/LOADM of five sectors on a fresh machine, drive 1, a Program
  Pak refused, and a snapshot with a disk.

Left over from phase 3:

- **Browser check**: the Peripherals switch, the Drives pane and its blank
  disks, the disk light and the floppy sound are not seen yet.
- **Real disks**: none from outside tested (no CoCo software in the
  collection). DMK and VDK are untested on real images.
- **DOS / OS-9**: not tried (no OS-9 disk). Double-sided drives (bit 6 as side
  1) are modelled but untested.
- **UNVERIFIED**: the register mirrors (A2 and A4 ignored), DSKREG reading
  `$FF`, NMI gated by bit 5, and what a drive does with no select line raised
  (the controller keeps the last drive).
- **Speed**: the controller moves bytes and steps at once, so disk access is
  much faster than a real FD-500 (DSKINI0 takes about 16 s of machine time).
- **Write precompensation** (bit 4) is ignored.

### Phase 4: tools and polish

- A Color BASIC token table in `src/basic/` (the Memory pane's BASIC listing and
  the MCP `basic_listing`), with tests from a tokenised program.
- An OCR engine (`src/ocr/coco.ts`): VDG text codes, including inverse and the
  T1 lowercase.
- Fast tape loading: a trap on the ROM's block-read routine. Locate it in the
  ROM; don't hard-code an address from memory.
- On-screen keyboard (`ui/keyboard/`), the machine sheet
  (`docs/machines/coco.md`) and pictures, library entries if a source is found,
  and a sweep of whatever software we can collect.

Done in phase 4 (committed 1c7de033, 2026-12-19):

- **BASIC listing and variables** (`src/basic/coco-basic-parser.ts`, the
  `inspect` service): the Color, Extended and Disk BASIC tokens, read from the
  ROMs' own command tables at `$0120` (statements `$80-$E1`, functions `$FF`
  then `$80-$A7`). GO TO/GO SUB, the colon LIST hides before ELSE and `'`, and
  numbers as PRINT gives them (9 digits, E notation at 1E+09 and below .01).
  Tested against real ROM memory, its LIST and its PRINT. The Memory pane's
  map (`memoryLayout`) shows the SAM's regions and registers.
- **OCR** (`src/ocr/coco.ts`): the text codes from the SAM's display offset,
  INV-set as upper case and INV-clear letters as lower case, blocks unmasked;
  the TEXT overlay takes each cell's ink off the picture and blanks it to its
  paper. The frame probe now reports the cassette deck too (it said "empty").
- **Fast tape loading** (`src/machines/coco/fast-load.ts`): a trap at BLKIN,
  found through the vector at `$A006` (the same `$A70B` in 1.2 and 1.3) and
  refused unless the code there starts `ORCC #$50; BSR`. It does what the
  routine does: the top-left blink, `$7C`/`$7D`/`$80`/`$81`, the read-back
  check (error 2), the checksum (error 1), X, A and the flags, then moves the
  deck past the block (`TapeDeck.cswPosition`/`seekCsw`, shared). It stands
  aside for `.wav` and anywhere but a block start. Turbo runs while the tape
  moves, with a 25-frame cooldown. CSRDON's leader wait is not trapped: turbo
  covers it.
- **A phase 2 bug**: on a tape with two files the second gave `?IO ERROR`,
  because CSRDON's ~0.59 s relay wait ran through its leader. `parseCocoCas`
  now puts a second of silence before each name block after the first.
- **On-screen keyboard** (`ui/keyboard/`): the CoCo 2's layout fitted to a
  photograph (Wikimedia Commons, PAL CoCo 2) with a perspective transform.
  Pressing SHIFT on the matrix cell did nothing before (the host's Shift
  overrode it); it now counts unless a typed character forces SHIFT.
- **Machine sheet** `docs/machines/coco.md` and its README row.

Left over from phase 4:

- **Browser check** of everything above, and pictures for the sheet
  (`tools/machine-images.ts`, needs the dev server).
- **Library**: no catalogue yet.
- **Fast loading**: only blocks BLKIN reads from a `.cas`; custom loaders and
  `.wav` load at the signal's speed (turbo helps).

The sweep (after the commit, 2026-12-19, uncommitted): `tools/coco-sweep.ts`
over `N:/collections/retro/Tandy/Software` (TOSEC paks, cassettes, disks and
disk magazines). The results are in the sheet's "Software sweep" section. It
found two bugs:

- **`.cas` blocks off byte alignment.** BLKIN finds `$3C` at any bit offset,
  and real tapes slip: Zaxxon is a bit out, and Pengon and Donkey Monkey drift,
  often losing a bit from the leader byte before the sync. `splitCocoCas` now
  works in bits (`syncBit`/`endBit`) and asks for a leader (16 alternating bits
  ending within 16 bits of the sync) only where CSRDON runs: the tape's start
  and after a name or EOF block. Inside a file blocks can be back to back with
  no leader at all (Rommel-3D). `fast-load.ts` keeps its tape position in bits.
- **Density at the WD179x.** OS-9's boot module (`$FE5E` on the system disk)
  writes READ SECTOR with DSKREG at `$09` (single density) and `$39` a few
  cycles later. The core settled the density at the command write, so OS-9
  DMK disks failed with RECORD NOT FOUND. A command whose track is in the other
  density now keeps searching (`startSearch`) until the density matches, the
  status is read, the lines have been looked at four times, or a byte time
  passes on an interrupt-driven host. OS-9 Level One now boots to `TIME ?`.

What the sweep did not count as bugs: CoCo 3 software (paks over 16 KB, `?SN
ERROR` at WIDTH/PALETTE tokens, writes to the GIME); Pengon's `.cas`, which
calls `$BDE7`/`$B93E`, addresses that are mid-instruction in Color BASIC
(most likely a Dragon tape); Shanghai's `.cas`, a memory image at `$0000` that
drops to BASIC even when slow-loaded; Space Intruders, whose loader wants track
30 sector 1 to be unreadable, which a JVC image cannot hold.

### Phase 5: CoCo 3

Model `coco3` in the `coco` kind, built from section 1's CoCo 3 facts. A
`Coco3Machine` subclass in `src/machines/coco/` keeps the CoCo 2's PIAs,
keyboard, analogue board, cassette, cartridge port and FD-500, and swaps in
`gime.ts` (registers, MMU, timer, interrupts, video) and `coco3-memory.ts` (the
MMU decode, an if-chain like `memory.ts`). The CoCo 2 path is not touched. The
frame is 640 pixels wide plus border: native modes fill 640 (160 colour
clocks), the CoCo-compatible modes 512 (128 clocks) at two pixels each.

- **5a: boot.** MMU and tasks, the ROM maps, the constant page, vectors from
  the internal ROM, the timer, IRQ/FIRQ through INIT0, the palette registers,
  and CoCo-compatible video (the 6847 core's modes drawn through the
  palette, from `$FF9D/$FF9E` plus the SAM offset), 128K. Done when the ROM
  boots headless to Super Extended BASIC's banner and `OK` in WIDTH 32, runs a
  program, CLOADMs, and boots Disk BASIC with the FD-500.
- **5b: CoCo 3 graphics.** HSCREEN modes (every HRES/CRES pair, 192/200/225
  lines, LPR), border, vertical scroll and offsets, the horizontal virtual
  screen, HBORD/VBORD, and the monitor setting (RGB, composite).
- **5c: 40/80-column text.** The attribute byte, blink, underline, LPR, and the
  GIME's own font (see open question 7).
- **5d: the rest.** ALT, CTRL, F1 and F2 on the matrix and the on-screen
  keyboard; 512K; the PAL board (`coco3p.rom`); Super Extended BASIC's tokens
  in the listing; OCR for 40/80 columns; the sweep's CoCo 3 titles; ROMs on R2
  (needs the user's go-ahead); the sheet.

  Done on 2026-12-19, headless: the boot and BASIC, WIDTH 40/80 with the
  GIME font from the 2026 decap (subethasoftware.com), HSCREEN 2, the timer,
  the keys, 512K, the OCR, snapshots and the sheet. The sweep's 74 CoCo 3
  titles: 54 run. Left: the PAL board, Super Extended BASIC's tokens, the
  GIME's keyboard and cartridge interrupts, and OS-9 Level Two's windows.
  OS-9 Level Two boots to its shell (its console is the CoCo 1/2 text mode
  with the GIME's lower case, `$FF22` bit 4); `coco3.rom` is on R2, and the
  boot, text and TEXT overlay are checked in Firefox.

---

## 4. Open questions

1. ~~**The 6809 route.**~~ Settled: the Vectrex merged into `dev` with the core.
2. **Scope of the first PR.** Phases 0–2 (a playable cassette CoCo 2) as one PR,
   then disks, then CoCo 3? Or CoCo 2 complete (phases 0–4) before any PR?
3. ~~**Software.**~~ Settled: `N:/collections/retro/Tandy/Software` (TOSEC) has
   paks, cassettes, disks and disk magazines; swept on 2026-12-19.
4. **MC6847T1 glyphs.** The T1's lowercase is not emulated: `vdgT1` is recorded
   but not read, so the 2B's text looks like the 2's. It needs a character ROM
   dump or the datasheet's glyph table, and whether the 2B ever shows the T1's
   lowercase under Color BASIC 1.3 is still to be checked.
5. **ROM hosting.** Settled: the four ROMs were uploaded to R2 under
   `roms/coco/` on 2026-12-17, and the CDN copies match the local ones.
6. **Dragon 32/64.** Is it wanted later? If so, the board logic that the Dragon
   would share (the DAC/mux/joystick comparator, the cassette wiring) should go in
   `src/machines/shared/` from the start, rather than move there later.
