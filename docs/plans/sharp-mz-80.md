# Plan: Sharp MZ-80K and MZ-80A

Status: **phases 0 to 2 done, phase 3 (the MZ-80A) next** (2026-12-30). The
MZ-80K loads, runs and saves BASIC and machine-code tapes; its sheet is
[`docs/machines/sharp-mz-80.md`](../machines/sharp-mz-80.md). Follow
[`docs/adding-a-machine.md`](../adding-a-machine.md) for the definition of done.

One machine kind, `mz80`, with two model ids: `mz80k` (MZ-80K, 1979) and `mz80a`
(MZ-80A, 1982). Both are a 2 MHz Z80 with a built-in 40 × 25 monitor and
cassette deck, and they share the memory map, the 8255, the 8253 and the tape
format. They differ in keyboard, monitor ROM, video RAM size and a few extra
registers on the 80A. Those differences go in a per-model table.

**The MZ-80B is not in this plan.** Despite the name it is a different computer:
4 MHz, 64K of RAM, a boot ROM in place of a monitor, port-mapped I/O with a Z80
PIO, 80-column text, bitmap graphics and a different tape speed. It shares only
the 8253 and the tape encoding. If wanted, it should be its own kind.

Neither machine has BASIC in ROM. They start in a small monitor, and BASIC loads
from tape. That affects how programs are started, so it is a design point here
and not a detail (see [BASIC](#basic-is-on-tape)).

### Sources

| Tag | Source |
| --- | --- |
| *(SM)* | Sharp *MZ-80K Service Manual*, EU edition ([archive.org](https://archive.org/details/mz-80k-service-manual-eu)) |
| *(OM)* | Sharp *MZ-80A Owner's Manual* ([archive.org](https://archive.org/details/Sharp-MZ-80A-owners-manual)): Table 3.1 is the I/O map, chapter 2 the SA-1510 listing |
| *(ND)* | Newbear's commented SP-1002 listing, 1980 ([archive.org](https://archive.org/details/monitor-disassembly-80k)) |
| *(MZ)* | [sharpmz.net](https://www.sharpmz.net/): technical data and tape format pages |
| *(emu)* | Read as documentation only, no code copied: MAME `sharp/mz80*.cpp` and `mz_cas.cpp`, the [MiSTer SharpMZ core](https://github.com/MiSTer-devel/SharpMZ_MiSTer) |

Facts tagged only *(emu)* have no primary source yet. Items marked **verify**
must be settled against the ROM's own behaviour or a circuit diagram before
anything is built on them. The manuals were read as OCR text; their circuit
diagrams have not been examined yet. The MiSTer core is GPL, so it stays a
reference and nothing from it goes in the repo, its key tables included.

---

## 1. The machines

| | MZ-80K (`mz80k`) | MZ-80A (`mz80a`) |
| --- | --- | --- |
| CPU | Z80 at 2 MHz (8 MHz crystal ÷ 4) *(SM)* | same *(OM)* |
| Frame | 60 Hz, 15.75 kHz nominal *(MZ)*, also on the 50 Hz mains models | same |
| Monitor ROM | SP-1002, 4K | SA-1510, 4K |
| Character ROM | 2K, 256 glyphs of 8 × 8 | 2K, a different set |
| Text | 40 × 25, no colour, no bitmap | same, plus hardware scroll and reverse video |
| Video RAM | 1K | 2K |
| RAM | 20K as sold, up to 48K | 32K as sold, up to 48K |
| Monitor | 10" black and white | 9" green |
| Keyboard | 78 keys in a square grid | 73 keys, typewriter layout with a number pad |
| Sound | 8253 counter 0, square wave | same |
| Cassette | built in, 1200 baud | same |
| Floppy (option) | Toshiba T3444M, single density *(emu)* | WD1793 type, double density *(emu)* |

**Frame length: verify.** The CPU board waveforms give about 63 µs a line and
17 ms a frame *(SM)*. The emulators use 512 dots by 260 lines at 8 MHz, which is
64 µs, 15.625 kHz and 60.1 Hz. That gives 128 T-states a line and 33,280 a frame,
which is what phase 1 uses. The counter chain has not been traced on the diagram.

### Memory map

| Range | MZ-80K | MZ-80A |
| --- | --- | --- |
| `0000–0FFF` | monitor ROM | monitor ROM, or RAM after a memory swap |
| `1000–CFFF` | RAM, as fitted | RAM; `C000–CFFF` is the monitor ROM after a swap |
| `D000–D7FF` | 1K video RAM, repeated through `DFFF` (inferred from the select lines) | 2K video RAM |
| `E000–E003` | 8255 | same |
| `E004–E007` | 8253 | same |
| `E008` | read: tempo timer. write: sound on or off | same; read bit 7 is H-blank *(OM)* |
| `E00C`, `E010` | — | a **read** swaps the ROM out, or puts it back |
| `E014`, `E015` | — | a **read** picks normal or reverse video |
| `E200–E2FF` | — | a **read** sets the scroll: the low byte × 8 is the first cell shown |
| `E800–EFFF` | — | empty user ROM socket *(emu)* |
| `F000–F3FF` | floppy ROM, if fitted | floppy ROM (`F000–F7FF`), if fitted |

The 80A's registers act on reads, so the debugger and memory pane must use a
side-effect-free peek. `peekOpcode()` needs the override that
`adding-a-machine.md` describes.

### 8255

| Port | Direction | Bits |
| --- | --- | --- |
| A `E000` | out | 3–0 keyboard row (0–9, through a 74145); 7 low resets the cursor timer |
| B `E001` | in | keyboard columns, active low |
| C `E002` | in | 7 V-blank (0 while blanking, *(OM)* and the ROM), 6 cursor timer, 5 cassette data, 4 cassette sense |
| C `E002` | out | 3 motor, 2 see below, 1 cassette data, 0 V-gate (blanks the picture) |

- **Port C bit 2** is the SML/CAP lamp, red or green, on the 80K *(ND)*, and the
  timer interrupt mask on the 80A *(OM)*.
- **Motor:** a pulse on bit 3 toggles the motor *(emu)*; the ROM reads the result
  back on sense. **Verify** against the ROM's motor routine.
- The 80K and 80A have different key matrices of 10 rows by 8 columns. The 80A's
  is drawn in the owner's manual, figure 3.6. Take the 80K's from the monitor
  ROM's own key table.

### 8253

| Counter | Clock | Use |
| --- | --- | --- |
| 0 | 2 MHz (the ROM's A, 2274, comes out at 439.8 Hz) | sound: its output is halved by a flip-flop *(SM)* and gated by `E008` bit 0 |
| 1 | 31.25 kHz *(SM)* | the ROM loads 31,250 *(ND)*, so it ticks once a second |
| 2 | counter 1's output | counts seconds through 12 hours, then interrupts |

Counter 2's output drives INT: directly on the 80K, and through the mask on the
80A. The ROM runs in IM 1 and jumps to its handler in RAM. Poll the level after
each instruction, as the other machines do.

Two slow oscillators are separate from the 8253: the tempo timer on `E008` bit 0
(about 34 Hz *(emu)*) and the cursor timer on port C bit 6. The first paces the
ROM's music and key repeat. Model both as free-running periods in T-states.

### Tape

Each pulse is one square cycle: long for a 1 and short for a 0 *(MZ)*.

| | High | Low |
| --- | --- | --- |
| Long | 464 µs | 494 µs |
| Short | 240 µs | 264 µs |

Those were measured on an MZ-700 and are given as probably right for the 80K and
80A too. **Verify** by timing what each ROM's own SAVE writes.

A byte is one long pulse then eight bits, highest first. A file is two blocks,
each written twice, with a 256-pulse gap between copies:

| Block | Gap | Mark | Contents |
| --- | --- | --- | --- |
| Header | 22,000 short | 40 long, 40 short, 1 long | 128 bytes + checksum |
| Data | 11,000 short | 20 long, 20 short, 1 long | the program + checksum |

The checksum is the number of 1 bits, 16 bits wide, high byte first, and one
long pulse ends each copy. The ROM
reads the second copy only when the first one fails, and it needs only about 100
pulses of a gap *(MZ)*.

**`.mzf`, `.m12` and `.mzt`** hold the header and the data with no pulses:

| Offset | Size | Field |
| --- | --- | --- |
| `00` | 1 | file type: `01` machine code, `02` BASIC, others **verify** |
| `01` | 17 | name in Sharp's own character codes, ended by `0D` |
| `12` | 2 | length |
| `14` | 2 | load address |
| `16` | 2 | start address |
| `18` | 104 | comment; some loaders keep code here |

A `.mzt` can hold several files one after another. Each is a 128-byte header
followed by its data, so the length field finds the next.

### BASIC is on tape

SP-5025 (80K) and SA-5510 (80A) are ordinary machine code tapes. A type `02`
file is useless until the matching BASIC is running. So:

- Dropping a type `01` file types `LOAD` (`L` on the 80A) and runs the tape.
- Dropping a type `02` file with no BASIC running loads BASIC first, then the
  program, then types `RUN`.
- A Hardware option, **Start in BASIC**, loads BASIC at power-on. It is off by
  default. The precedents are `trs80-ldos` and `einstein-xtaldos`.

This needs a hosted BASIC tape for each model, fetched as an optional
`AuxRomRequest`. Without one, a type `02` file gets a message that says to load
BASIC first.

---

## 2. What already exists

| Need | Existing code | Reusable as-is? |
| --- | --- | --- |
| Z80 core, debugger, trace | `src/cores/z80.ts`, `src/debug/z80/`, `Z80MachineBase` | ✅ |
| 8255 | `src/cores/i8255.ts` | ✅ |
| **8253** | nothing | ✗ **new core** |
| Beeper mixing | `src/machines/shared/audio-mixer.ts` | ✅ |
| Pulse deck, `.wav` input, recorder | `src/media/tape/tap.ts`, `wav.ts`, `pulse-recorder.ts`, `shared/deck-tape-service.ts` | ✅ |
| Tape codec | `lynx-tap.ts` and `trs80-cas.ts` as models | ✗ new `sharp-mzf.ts` |
| WD1793 (80A) | `src/cores/wd179x.ts` | ✅; the interface inverts the data bus, which stays in the machine folder |
| T3444M (80K) | nothing | ✗ new; no other machine here uses it, so it goes in the machine folder |
| EDSK disk images | `src/media/floppy/dsk.ts` | ◐ the MZ-80K images in circulation carry faults, see Phase 5 |
| D88 disk images | nothing | ✗ new `d88.ts` |
| Text OCR | `src/ocr/pet.ts`, `trs80.ts` | ◐ needs a table for Sharp's display codes |
| BASIC lister | — | ✗ new; SP-5025 has its own token set |
| Closest template | `src/machines/trs80/`, `src/machines/pet/` | copy the shape |

---

## 3. Phases

Work goes on `feature/mz80`, in a sibling worktree `F:/src/zx/zx84-mz80` cut from
`dev`. Each phase ends with `tsc --noEmit`, `vitest run` and `depcheck` green,
and a boot check through the MCP. Tests that need a real ROM skip when it is
absent, as the Commodore ones do.

### Phase 0: ROMs and test software

Done. All eight came from the archive.org item below, and the CRCs match except
the 80A floppy ROM, which is `f80d605c`: find out why before phase 5.

| File | Size | CRC-32 *(emu)* | Phase |
| --- | --- | --- | --- |
| SP-1002 monitor | 4K | `2223e677` | 1 |
| 80K European character ROM | 2K | `9b2fb88b` | 1 |
| SP-5025 BASIC tape | — | — | 2 |
| SA-1510 monitor | 4K | `ae63ab39` | 3 |
| 80A character ROM | 2K | `a87c2e2b` | 3 |
| SA-5510 BASIC tape | — | — | 3 |
| 80K floppy ROM | 1K | `d36505e0` | 5 |
| 80A floppy ROM | 2K | `e3b3ddfb` | 5 |

One archive.org item, *Year-Based Collection of Games for the Sharp MZ-80K Line*
(59 MB), holds the ROMs, both BASICs, 1,381 `.mzf` files and disk images.
The two MZ-80K ROMs and SP-5025 are hosted; the rest go beside them when their phase needs them.

### Phase 1: the MZ-80K reaches its monitor

Done, with OCR and `.mz80state` snapshots brought forward from later phases.

- `src/cores/i8253.ts`: three counters, all six modes, BCD, latching, and the
  low, high and low-then-high access modes. Counters advance lazily from the
  cycle count, so an idle one costs nothing. Written from Intel's datasheet.
- `src/machines/mz80/`: `models.ts`, `constants.ts`, `variants.ts`, `memory.ts`,
  `io.ts`, `keyboard.ts`, `video.ts`, `mz80-machine.ts`, `descriptor.ts`, and the
  roms, input, probe, inspect and media services.
- Video drawn a scanline at a time, so mid-frame writes show in the right place.
  No snow.
- Registered in the catalogue, the model menu and the README.
- Visible: `** MONITOR SP-1002 **`, a flashing cursor, typing, and `SG`/`SS`
  switching the key beep.
- Tests: 8253 modes against the datasheet's timing diagrams, including a count
  of 0 (65,536, or 10,000 in BCD) and a latch held across a reload; the key
  matrix; the V-blank and cursor bits; the clock interrupt after exactly the
  programmed count.

### Phase 2: tape, BASIC and sound

Done. The pulse widths were measured from the ROM's own SAVE. Autostart reads
which prompt the machine is at from the stack, and never resets it.

- `src/media/tape/sharp-mzf.ts`: `.mzf`/`.m12`/`.mzt` to pulses and back, with a
  block list for the tape pane.
- The deck driven by the motor and sense lines. The ROM asks for PLAY and waits
  for sense, so a mounted tape presses PLAY itself.
- Tape turbo while the motor runs. The leader alone takes about 11 seconds in
  real time.
- SAVE through the pulse recorder to `.mzf`, and `.wav` in both directions.
- Autostart and **Start in BASIC**, as above.
- Visible: BASIC loads, a typed program saves and loads back, a game runs with
  sound.
- Tests: checksums and block layout built by hand from the format; a data
  length of 0; a second copy used after the first is damaged; two files in one
  `.mzt`.

### Phase 3: the MZ-80A

- The 80A variant: 2K video RAM, scroll, reverse video, memory swap, the
  interrupt mask, H-blank on `E008`, its own matrix, ROMs and green screen.
- CPU waits on video RAM: **verify**. One source says the 80A holds the CPU
  during the picture where the 80K leaves it to software *(emu)*. Settle it from
  the owner's manual circuit diagrams.
- Visible: `** MONITOR SA-1510 **`, SA-5510 BASIC, and CTRL+D and CTRL+E rolling
  the listing.
- Tests: scroll wrapping past the end of the 2K; a swap leaving both 4K blocks'
  contents intact; a debugger read of `E00C` changing nothing.

### Phase 4: tools and finish

- BASIC listing and variables for SP-5025 and SA-5510.
- Two on-screen keyboards measured from photographs: the 80K's square grid with
  its graphics legends, and the 80A's typewriter layout.
- Hardware pane: RAM size, Start in BASIC.
- Notes pane and beam log support.
- The machine sheet and its pictures.
- A sweep of the game collection, with each failure traced to its cause.

### Phase 5: disks

Separate because the two machines use different controllers.

- **MZ-80A:** WD1793 at ports `D8–DB`, drive and motor at `DC`, side at `DD`. The
  data bus is inverted. The ROM does not poll: it fetches an opcode at `F3FE`,
  and the interface holds the CPU there until a byte is ready *(emu)*.
- **MZ-80K:** the T3444M at `F8–FB`; 35 or 40 tracks, two sides, 16 sectors of
  128 bytes, single density *(emu)*. No datasheet has been found, so the floppy
  ROM listing on sharpmz.net is the main evidence.
- `src/media/floppy/d88.ts`, read and write.
- The MZ-80K `.dsk` files in circulation do not say they are single density and
  have a wrong track size table *(emu)*. The reader has to recognise and correct
  that without affecting other machines' EDSK files.
- Visible: Disk BASIC boots, lists, saves and loads on each model.

### Risks

| Risk | Effect | Answer |
| --- | --- | --- |
| ROMs not found | nothing boots | Phase 0 comes first; the 8253 core and tape codec can be built without them |
| Tape timing taken from the MZ-700 | loads fail or are marginal | measure each ROM's SAVE before fixing the numbers |
| T3444M undocumented | 80K disks incomplete | Phase 5 is last; tape was the normal medium |

---

## 4. Decisions needed

1. **ROMs and software.** Settled: the archive.org item was downloaded.
2. **Hosting BASIC.** Settled for the MZ-80K: SP-5025 is hosted beside the
   monitor ROM. Recommended: the same for SA-5510 with phase 3. Without it the
   MZ-80A only reaches a bare monitor until the user supplies a BASIC tape.
3. **Scope.** Recommended: 80K and 80A now. The MZ-80C is an 80K with a better
   keyboard and 48K, so it is a cheap third model later. The MZ-1200 is the
   Japanese 80A.
4. **MZ-700.** Not planned here, but it keeps this memory map, tape format, 8255
   and 8253 and adds colour and RAM banking. Nothing in the plan should block it
   from joining this folder.
