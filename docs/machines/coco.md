# Tandy TRS-80 Color Computer

Tandy's 6809 home computer, sold through Radio Shack from 1980. It has nothing
in common with the TRS-80 Model I/III except the badge. An MC6883 SAM clocks
the CPU and refreshes 64K of dynamic RAM, an MC6847 VDG draws the screen, and
two MC6821 PIAs carry the keyboard, sound, joysticks and cassette. zx84
emulates the Color Computer 2 and 2B:
- Color BASIC and Extended Color BASIC;
- the SAM's CPU rates (the `POKE 65495` and `POKE 65497` speed-ups);
- sound, the two analogue joysticks, the cassette and NTSC artifact colours;
- Program Paks;
- the FD-500 disk controller with Disk BASIC and up to four drives.

| | |
| --- | --- |
| **Manufacturer** | Tandy Corporation, sold through Radio Shack. BASIC by Microsoft |
| **Released** | 1983 (Color Computer 2), 1985 (2B) |
| **CPU** | Motorola MC6809E at 0.894886 MHz (14.31818 MHz ÷ 16), or 1.79 MHz in the SAM's fast rate |
| **zx84 kind** | `coco`. Code: [`src/machines/coco/`](../../src/machines/coco/) |
| **Model ids** | `coco2` `coco2b`. These are the MCP `model` target and the `?model=` value |
| **Accuracy** | Instruction-level 6809 on a clock of SAM half-cycles: each bus cycle costs 2 at the slow rate and 1 at the fast rate, as the SAM's rate bits and the address decide. 262-line NTSC fields at 60 Hz, drawn a line at a time, so a mode change in the field shows from the next line |
| **Status** | Working, headless-tested against the real ROMs. Both models boot to `OK`; the cassette loads and saves; Disk BASIC formats, saves and loads. Not yet checked in a browser or tried with real software |

**Legend:** ✅ supported · ◐ partial (see notes) · ✗ not emulated · — not applicable to this model

---

## Models

| Model | Year | RAM | ROM | Video | Sound | Storage | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Color Computer 2 (`coco2`) | 1983 | 64 KB | Color BASIC 1.2 and Extended Color BASIC 1.1 | MC6847: 32 × 16 text, semigraphics and nine graphics modes up to 256 × 192 | 6-bit DAC and single-bit sound | Cassette at 1500 baud. FD-500 drives 0-3 as an option | Lower case shows as inverse upper case |
| Color Computer 2B (`coco2b`) | 1985 | 64 KB | Color BASIC 1.3 and Extended Color BASIC 1.1 | MC6847T1 (its lowercase is not emulated) | As the 2 | As the 2 | |

### ROM sets

| Model | ROM | Source |
| --- | --- | --- |
| both | `coco/extbas11.rom`, 8 KB, Extended Color BASIC 1.1 at `$8000` (crc32 `a82a6254`) | Hosted |
| `coco2` | `coco/bas12.rom`, 8 KB, Color BASIC 1.2 at `$A000` (crc32 `54368805`) | Hosted |
| `coco2b` | `coco/bas13.rom`, 8 KB, Color BASIC 1.3 at `$A000` (crc32 `d8f4d15e`) | Hosted |
| with the FD-500 | `coco/disk11.rom`, 8 KB, Disk BASIC 1.1 at `$C000` (crc32 `0b9c5415`) | Hosted |

The ROM pane takes the two BASIC ROMs as one 16 KB system ROM, Extended
Color BASIC first.

---

## Built-in hardware

| Part | Models | Status | Notes |
| --- | --- | --- | --- |
| MC6809E CPU | all | ✅ | [`src/cores/mc6809.ts`](../../src/cores/mc6809.ts), shared with the Vectrex. HALT, NMI, FIRQ and IRQ are wired |
| MC6883 SAM | all | ✅ | [`src/cores/mc6883.ts`](../../src/cores/mc6883.ts). The display offset and mode, the memory size, page bit, map type 1 (64K of RAM) and the CPU rate. The Memory pane shows its map |
| MC6847 / MC6847T1 VDG | all | ✅ | [`src/cores/mc6847.ts`](../../src/cores/mc6847.ts), shared with the Acorn Atom. Text, semigraphics 4 and 6, all the graphics modes, both colour sets. The T1's lowercase is not emulated: the 2B's text looks like the 2's |
| Two MC6821 PIAs | all | ✅ | [`src/cores/m6820.ts`](../../src/cores/m6820.ts). PIA 0 at `$FF00` takes the keyboard and HS/FS (IRQ); PIA 1 at `$FF20` the DAC, cassette, sound enable, the VDG mode pins and the cartridge line (FIRQ) |
| Keyboard | all | ✅ | [`keyboard.ts`](../../src/machines/coco/keyboard.ts). An 8-column by 7-row matrix: PB strobes the columns, PA reads the rows |
| Analogue board: DAC, multiplexer, joystick comparator | all | ✅ | [`analog.ts`](../../src/machines/coco/analog.ts). SOUND and PLAY through the DAC; JOYSTK by the ROM's own successive approximation against the DAC |
| Cassette interface | all | ✅ | [`cassette.ts`](../../src/machines/coco/cassette.ts). The motor relay on PIA 1 CA2, the input on PA0, and CSAVE writing through the DAC |

---

## Peripherals

| Peripheral | Type | Models | Status | Notes |
| --- | --- | --- | --- | --- |
| FD-500 disk controller (26-3022) | disk | all | ✅ | [`fd500.ts`](../../src/machines/coco/fd500.ts). A Peripherals-pane switch, which power-cycles. DSKREG, a WD1793 at `$FF48`, HALT while waiting for DRQ, INTRQ to NMI. Disk BASIC 1.1 sits in the cartridge window. The Drives pane offers drives 0-3 while it is fitted |
| Program Pak | ROM | all | ✅ | Up to 16 KB at `$C000`. An autostart pak ties the CART line to the Q clock, so Color BASIC jumps into it at power-up |
| Joysticks | input | all | ✅ | Two analogue sticks with one fire button each: player 1 is the right port (`JOYSTK(0)` and `(1)`), player 2 the left |

**Combination rules:** the FD-500 fills the cartridge port, so a Program Pak is
refused while it is fitted.

---

## Media formats

| Extension | Kind | Device | Load | Save | Notes |
| --- | --- | --- | --- | --- | --- |
| `.cas` | tape | cassette deck | ✅ | ✅ | Bytes as they go to tape, played as a 1200/2400 Hz signal for the ROM to read. CSAVE output downloads as `.cas` |
| `.wav` | tape | cassette deck | ✅ | ✗ | Read by the ROM itself, so any recording the real machine would read should load |
| `.ccc`, `.rom` | cartridge | cartridge port | ✅ | ✗ | Power-cycles into the pak |
| `.dsk`, `.os9` | disk | FD-500 drives | ✅ | ✅ | JVC, with the header-length rule. A DMK image in a `.dsk` is detected |
| `.vdk` | disk | FD-500 drives | ✅ | ✅ (as `.dsk`) | |
| `.dmk` | disk | FD-500 drives | ✅ | ✅ | |
| `.cocostate` | snapshot | | ✅ | ✅ | CPU, SAM, VDG, PIAs, RAM, cartridge, the disk controller and its disks |
| `.bas`, `.txt` | program | typed in | ✅ | ✗ | Pasted through the keyboard |

**Save menu exports:** the cassette as `.cas`, a PNG screenshot, and a RAM dump.

---

## Emulation features

| Feature | Status | Notes |
| --- | --- | --- |
| SAM CPU rates | ✅ | The address-dependent rate (`POKE 65495`) and the fast rate (`POKE 65497`) run more instructions in each field |
| NTSC artifact colours | ✅ | In PMODE 4 with the buff colour set. The colour menu picks the phase (red first, blue first) or none |
| Cassette motor relay | ✅ | Closing the relay starts a mounted tape and opening it pauses. A user stop or pause holds until Play |
| Fast tape | ✅ | Two settings, both on by default. **Fast ROM loading** answers the ROM's block reader (BLKIN, found through the ROM's own entry table at `$A006`) from the `.cas` bytes and moves the tape past the block. **Turbo load** runs flat out while the tape moves. A `.wav`, or a tape read by a custom loader, is read as a signal |
| Host keys | ✅ | Escape and Pause are BREAK, Home is CLEAR, Backspace is ←, and the arrow keys are the arrows. Symbols are typed by character, so `"` is SHIFT+2 whatever the host keyboard |
| Drive LEDs and floppy sound | ✅ | |

---

## Tools and integration

| Tool | Status | Notes |
| --- | --- | --- |
| Debugger (breakpoints, stepping, disassembly) | ✅ | The shared 6809 debug service |
| Trace | ✅ | Full and port I/O (`$FF00-$FFDF`, with register names) |
| Beam log | ✅ | The shared beam grid |
| Screen OCR / TEXT overlay | ✅ | Read from the SAM's display offset ([`src/ocr/coco.ts`](../../src/ocr/coco.ts)). Inverse codes read as upper case and normal letters as lower case, as Color BASIC writes them. Blocks stay in the picture |
| BASIC listing and variables | ✅ | [`src/basic/coco-basic-parser.ts`](../../src/basic/coco-basic-parser.ts). The Color, Extended and Disk BASIC tokens. The listing matches the ROM's own LIST, and numbers print as PRINT does (9 digits) |
| Memory map | ✅ | The SAM's map type, rate and display registers, and what each range holds |
| Software library | ✗ | No catalogue yet. A local TOSEC set has been run through the sweep below |
| Machine-specific panes | ✅ | Keyboard, the colour menu and the FD-500 switch |
| MCP tools | ✅ | The generic tools. `type` goes through the keyboard, `ocr` returns the screen text and `basic_listing` the program. For tests and the MCP server, the ROMs go in `mcp/.cache/coco/` |

The Keyboard pane draws the Color Computer 2's keyboard from a photograph of a
real one: cream caps on a navy plate in a light grey case, the arrows, SHIFTs,
ENTER and CLEAR a yellower cream, and BREAK red.

---

## Known issues

| Issue | Affects | Severity | Notes |
| --- | --- | --- | --- |
| Not checked in a browser | all | medium | Everything is tested headless against the real ROMs: the panes, the keyboard face, the colour menu and sound are not seen or heard yet |
| CoCo 3 software fails | all | expected | Paks over 16 KB are refused; CoCo 3 BASIC programs stop with `?SN ERROR` at WIDTH or PALETTE; CoCo 3 machine code draws garbage. See the sweep below |
| Protection that needs a bad sector | FD-500 | low | A JVC or VDK image cannot hold an unreadable sector, so a loader that checks for one (Space Intruders) refuses the copy, as a real CoCo would refuse the same image |
| Disk access is too fast | FD-500 | low | The controller moves bytes and steps at once |
| The keyboard face is from one photograph | all | low | Fitted to under 2 px; the arrow and SHIFT caps' edges to about a fifth of a cap |

## Not emulated

- **The CoCo 1 and the CoCo 3.** No Color BASIC 1.0/1.1 ROM is to hand; the CoCo 3's GIME is a later phase.
- **PAL boards and the Dragon 32/64.** Out of scope, though the shared chips are in `src/cores/`.
- **The fast rate's side effects.** In the fast rate a real CoCo 2's SAM stops feeding the VDG and refreshing RAM; here the picture and RAM carry on.
- **RS-232 and the printer.** The bit-banger port on PIA 1 is not connected.
- **OS-9 beyond its boot.** OS-9 Level One boots from its system disk to the `TIME ?` prompt; nothing further is tried. Double-sided drives are modelled but untested.
- **Write precompensation.** DSKREG bit 4 is ignored.

## Faithful quirks

- **Lower case is light on dark.** On the `coco2`, Color BASIC shows lower case as inverse upper case, since the MC6847 has no lowercase glyphs.
- **The top-left character blinks while a tape loads.** Color BASIC flips it once a block in direct mode; fast ROM loading does the same.
- **Artifact colours can come up the wrong way round.** The phase depends on power-up; on a real CoCo you press reset until the screen is red. The colour menu picks it.

---

## Verification

| Reference | Result | Last checked |
| --- | --- | --- |
| [`tests/coco.test.ts`](../../tests/coco.test.ts). Both models boot to the banner and `OK`; PRINT; the field's IRQ; the SAM's rates; the VDG modes and artifacts; sound and joysticks; CSAVE/CLOAD and CLOADM; Program Paks; snapshots | Pass | 2026-12-19 |
| [`tests/coco-disk.test.ts`](../../tests/coco-disk.test.ts). JVC, VDK, DMK; DSKREG; the read and write loops; NMI; DSKINI0 against the formatted blank, SAVE/DIR/LOAD/RUN, SAVEM/LOADM, a snapshot with a disk | Pass | 2026-12-19 |
| [`tests/coco-tape-fast.test.ts`](../../tests/coco-tape-fast.test.ts). BLKIN located in both ROMs; fast and slow CLOADM leave the same memory and screen; a bad checksum is `?IO ERROR` both ways; two files on one tape; turbo engages and releases; blocks off byte alignment, back to back, or with a bit lost from the leader | Pass | 2026-12-19 |
| [`tests/cores/disc-density.test.ts`](../../tests/cores/disc-density.test.ts). The WD179x takes a density set after a READ SECTOR is written, as OS-9's boot needs, and still ends a wrong-density search in RECORD NOT FOUND | Pass | 2026-12-19 |
| [`tests/basic/coco-basic-parser.test.ts`](../../tests/basic/coco-basic-parser.test.ts). Listings and variables from memory the real ROM wrote, against its own LIST and PRINT | Pass | 2026-12-19 |
| [`tests/coco-ocr.test.ts`](../../tests/coco-ocr.test.ts). Text codes, the TEXT overlay's ink and blanking on the booted screen, nothing in graphics | Pass | 2026-12-19 |
| [`tests/coco-keyboard-layout.test.ts`](../../tests/coco-keyboard-layout.test.ts). Every cap presses its matrix cell; typing `PRINT 6*7` through the caps prints 42 | Pass | 2026-12-19 |

### Software sweep

[`tools/coco-sweep.ts`](../../tools/coco-sweep.ts) runs a folder of TOSEC zips
through a headless CoCo 2 (`node node_modules/tsx/dist/cli.mjs
tools/coco-sweep.ts <root> <out.json> [--filter=] [--png=dir]`). It starts each
title the way a user would: a pak by power-cycling into it, a cassette with
`CLOADM` or `CLOAD` and then `EXEC` or `RUN` once the motor stops, and a disk by
reading its directory out of the image and typing `RUN"name.BAS"`,
`LOADM"name.BIN":EXEC` or `DOS`. It records the end screen, how many different
pictures the last 200 fields showed, any `?xx ERROR` with the BASIC line it
stopped on, and the writes to `$FF90-$FFBF`, the CoCo 3's GIME, which marks a
CoCo 3 program.

Run on 2026-12-19 over the local `Tandy/Software` set:

| Media | Titles | Result |
| --- | --- | --- |
| Program Paks | 108 | 93 start and 3 sit waiting (two at a title screen, and the RS-232 pak for a port that is not there). 12 are refused: 11 bank-switched CoCo 3 paks over 16 KB and one disk image named `.ROM`. 14 of those that start write the GIME, and those are the ones whose screens look wrong (Malcom Mortar, Springster, Thexder, Shanghai) |
| Cassettes | 8 | All load the same fast and slow. Six start. Pengon calls Color BASIC at addresses (`$BDE7`, `$B93E`) that are mid-instruction there, so it is most likely a Dragon tape. Shanghai is a memory image that returns to BASIC however it is loaded |
| Disks, magazines included | 192 | 163 start. 16 write the GIME, and seven of those (OS-9 Level 2, Flight Simulator II, Koronis Rift and others) end up running in I/O space. 18 of the 20 that stop with an error are CoCo 3 BASIC programs (`?SN ERROR` at WIDTH or PALETTE). Barbarian Quest's loader patches Color BASIC's ROM at `$AC73`, which only works where BASIC runs from RAM, as on a CoCo 3. INVESTOGRAPH's `?BR ERROR` in its record file is not looked into. 9 sit waiting: both OS-9 Level One disks and Cave Walker (an OS-9 disk) at `TIME ?`, three games at their title screens, a Viatel terminal, and Space Intruders refusing the copy (see Known issues) |

Two emulation bugs came out of it, both fixed:

- **Tapes that slipped a bit.** Color BASIC's block reader hunts the `$3C`
  sync bit by bit, and real recordings drift: Zaxxon is a bit out, and Donkey
  Monkey loses a bit from the last leader byte. Fast loading found blocks only
  at byte boundaries, so these gave `?IO ERROR`. The `.cas` splitter now
  works at bit level, asking for a leader only where the ROM waits for one (a
  file's start and after the name or EOF block).
- **OS-9's boot read.** OS-9's boot module writes READ SECTOR while DSKREG
  still selects single density, then selects double density a few cycles
  later. The WD179x core decided the density when the command was written, so
  DMK images failed with RECORD NOT FOUND. It now keeps searching until the
  density matches or the host reads the status.

