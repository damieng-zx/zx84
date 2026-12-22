# Tandy TRS-80 Color Computer

Tandy's 6809 home computer, sold through Radio Shack from 1980. It has nothing
in common with the TRS-80 Model I/III except the badge. An MC6883 SAM clocks
the CPU and refreshes 64K of dynamic RAM, an MC6847 VDG draws the screen, and
two MC6821 PIAs carry the keyboard, sound, joysticks and cassette. The
Color Computer 3 folds the SAM and VDG into one custom chip, the GIME, with an
MMU over 128K or 512K, 40 and 80-column text and 16-colour graphics. zx84
emulates the Color Computer 2, 2B and 3:
- Color BASIC and Extended Color BASIC;
- the SAM's CPU rates (the `POKE 65495` and `POKE 65497` speed-ups);
- sound, the two analogue joysticks, the cassette and NTSC artifact colours;
- Program Paks;
- the FD-500 disk controller with Disk BASIC and up to four drives;
- on the CoCo 3, the GIME: MMU, timer, interrupts, palette, the HSCREEN and
  40/80-column modes, and the 512K upgrade.

<p align="center">
  <img src="../images/machines/coco.png" alt="The Color Computer 2 at its Extended Color BASIC prompt"><br>
  <img src="../images/machines/coco-keyboard.png" alt="The Color Computer 2 keyboard">
</p>

| | |
| --- | --- |
| **Manufacturer** | Tandy Corporation, sold through Radio Shack. BASIC by Microsoft |
| **Released** | 1983 (Color Computer 2), 1985 (2B), 1986 (Color Computer 3) |
| **CPU** | Motorola MC6809E at 0.894886 MHz (14.31818 MHz ÷ 16), or 1.79 MHz in the SAM's fast rate (on the CoCo 3, `POKE 65497` or `$FFD9`) |
| **zx84 kind** | `coco`. Code: [`src/machines/coco/`](../../src/machines/coco/) |
| **Model ids** | `coco2` `coco2b` `coco3`. These are the MCP `model` target and the `?model=` value |
| **Accuracy** | Instruction-level 6809 on a clock of SAM half-cycles: each bus cycle costs 2 at the slow rate and 1 at the fast rate, as the SAM's rate bits and the address decide. 262-line NTSC fields at 60 Hz (263 on the CoCo 3), drawn a line at a time, so a mode change in the field shows from the next line |
| **Status** | Working, headless-tested against the real ROMs. Both models boot to `OK`; the cassette loads and saves; Disk BASIC formats, saves and loads. The CoCo 3 boots Super Extended Color BASIC to `OK` and runs most of the CoCo 3 titles in the sweep below. Not yet checked in a browser |

**Legend:** ✅ supported · ◐ partial (see notes) · ✗ not emulated · — not applicable to this model

---

## Models

| Model | Year | RAM | ROM | Video | Sound | Storage | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Color Computer 2 (`coco2`) | 1983 | 64 KB | Color BASIC 1.2 and Extended Color BASIC 1.1 | MC6847: 32 × 16 text, semigraphics and nine graphics modes up to 256 × 192 | 6-bit DAC and single-bit sound | Cassette at 1500 baud. FD-500 drives 0-3 as an option | Lower case shows as inverse upper case |
| Color Computer 2B (`coco2b`) | 1985 | 64 KB | Color BASIC 1.3 and Extended Color BASIC 1.1 | MC6847T1 (its lowercase is not emulated) | As the 2 | As the 2 | |
| Color Computer 3 (`coco3`) | 1986 | 128 KB, or 512 KB with the upgrade | Super Extended Color BASIC (Extended Color BASIC 2.0), one 32 KB ROM | GIME: the 6847's modes (text from the GIME's own font, with true lower case), 32/40/80-column text with attributes, graphics up to 640 × 225 in 2, 4 or 16 colours from 64, on an RGB or composite monitor | As the 2 | As the 2 | NTSC only |

### ROM sets

| Model | ROM | Source |
| --- | --- | --- |
| both | `coco/extbas11.rom`, 8 KB, Extended Color BASIC 1.1 at `$8000` (crc32 `a82a6254`) | Hosted |
| `coco2` | `coco/bas12.rom`, 8 KB, Color BASIC 1.2 at `$A000` (crc32 `54368805`) | Hosted |
| `coco2b` | `coco/bas13.rom`, 8 KB, Color BASIC 1.3 at `$A000` (crc32 `d8f4d15e`) | Hosted |
| `coco3` | `coco/coco3.rom`, 32 KB at `$8000` (crc32 `b4c88d6c`) | Hosted |
| with the FD-500 | `coco/disk11.rom`, 8 KB, Disk BASIC 1.1 at `$C000` (crc32 `0b9c5415`) | Hosted |

The ROM pane takes the CoCo 2's two BASIC ROMs as one 16 KB system ROM,
Extended Color BASIC first. A 32 KB ROM whose reset vector points into it is
taken as a CoCo 3's.

---

## Built-in hardware

| Part | Models | Status | Notes |
| --- | --- | --- | --- |
| MC6809E CPU | all | ✅ | [`src/cores/mc6809.ts`](../../src/cores/mc6809.ts), shared with the Vectrex. HALT, NMI, FIRQ and IRQ are wired |
| MC6883 SAM | all | ✅ | [`src/cores/mc6883.ts`](../../src/cores/mc6883.ts). The display offset and mode, the memory size, page bit, map type 1 (64K of RAM) and the CPU rate. The Memory pane shows its map |
| MC6847 / MC6847T1 VDG | all | ✅ | [`src/cores/mc6847.ts`](../../src/cores/mc6847.ts), shared with the Acorn Atom. Text, semigraphics 4 and 6, all the graphics modes, both colour sets. The T1's lowercase is not emulated: the 2B's text looks like the 2's |
| GIME | `coco3` | ◐ | [`gime.ts`](../../src/machines/coco/gime.ts), [`coco3-memory.ts`](../../src/machines/coco/coco3-memory.ts), [`coco3-video.ts`](../../src/machines/coco/coco3-video.ts). INIT0/INIT1, the MMU's two tasks over 128K or 512K, the ROM maps, the constant page at `$FE00`, the 12-bit timer at either rate, TMR/HBORD/VBORD on IRQ and FIRQ, the palette, VMODE/VRES, the border, vertical scroll and offset, the horizontal virtual screen. The keyboard (EI1), cartridge (EI0) and serial (EI2) interrupts are not raised. The SAM's registers stay for the CoCo-compatible modes, the ROM/RAM switch and the rate |
| Two MC6821 PIAs | all | ✅ | [`src/cores/m6820.ts`](../../src/cores/m6820.ts). PIA 0 at `$FF00` takes the keyboard and HS/FS (IRQ); PIA 1 at `$FF20` the DAC, cassette, sound enable, the VDG mode pins and the cartridge line (FIRQ) |
| Keyboard | all | ✅ | [`keyboard.ts`](../../src/machines/coco/keyboard.ts). An 8-column by 7-row matrix: PB strobes the columns, PA reads the rows |
| Analogue board: DAC, multiplexer, joystick comparator | all | ✅ | [`analog.ts`](../../src/machines/coco/analog.ts). SOUND and PLAY through the DAC; JOYSTK by the ROM's own successive approximation against the DAC |
| Cassette interface | all | ✅ | [`cassette.ts`](../../src/machines/coco/cassette.ts). The motor relay on PIA 1 CA2, the input on PA0, and CSAVE writing through the DAC |

---

## Peripherals

| Peripheral | Type | Models | Status | Notes |
| --- | --- | --- | --- | --- |
| FD-500 disk controller (26-3022) | disk | all | ✅ | [`fd500.ts`](../../src/machines/coco/fd500.ts). A Peripherals-pane switch, which power-cycles. DSKREG, a WD1793 at `$FF48`, HALT while waiting for DRQ, INTRQ to NMI. Disk BASIC 1.1 sits in the cartridge window. The Drives pane offers drives 0-3 while it is fitted |
| Program Pak | ROM | all | ✅ | Up to 16 KB at `$C000`, or 32 KB on the CoCo 3. An autostart pak ties the CART line to the Q clock, so Color BASIC jumps into it at power-up |
| 512K RAM upgrade | memory | `coco3` | ✅ | A Peripherals-pane switch, which power-cycles. Blocks `$00-$3F`; with 128K the MMU's block number folds to `$30-$3F` |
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
| Host keys | ✅ | Escape and Pause are BREAK, Home is CLEAR, Backspace is ←, and the arrow keys are the arrows. On the CoCo 3, Alt, Ctrl, F1 and F2 are ALT, CTRL, F1 and F2. Symbols are typed by character, so `"` is SHIFT+2 whatever the host keyboard |
| CoCo 3 monitor | ◐ | The colour menu picks RGB or composite (the default, as Super Extended BASIC assumes). RGB is the palette's own bits. Composite is synthesised from the palette's hue and intensity, and UNVERIFIED against a real set |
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
| MCP tools | ✅ | The generic tools. `type` goes through the keyboard, `ocr` returns the screen text and `basic_listing` the program. `chip_state` dumps `sam` (the mode, display offset, rate, memory size, page and map type), `vdg` (the mode pins on PIA 1 port B), `pia0` and `pia1` with what each port and line drives, `analog` (the DAC, the multiplexer channel, SNDEN and the comparator), `cassette` and, with the FD-500 in, `fdc` (DSKREG, then the WD1793). On the CoCo 3 it adds `gime` (INIT0/INIT1, the interrupts, the timer and the video registers), `mmu` (both tasks' blocks and the ROM map) and `palette`. Nothing is read through the bus, so no interrupt flag is cleared. For tests and the MCP server, the ROMs go in `mcp/.cache/coco/` |

The Keyboard pane draws the Color Computer 2's keyboard from a photograph of a
real one: cream caps on a navy plate in a light grey case, the arrows, SHIFTs,
ENTER and CLEAR a yellower cream, and BREAK red. On the Color Computer 3 it
draws that machine's own 57 keys instead, from another photograph: grey-cream
caps on a grey plate, ALT, CTRL, F1, F2 and the word keys white, the arrows in
a diamond, and BREAK named ESC as well.

---

## Known issues

| Issue | Affects | Severity | Notes |
| --- | --- | --- | --- |
| Not checked in a browser | all | medium | Everything is tested headless against the real ROMs: the panes, the keyboard face, the colour menu and sound are not seen or heard yet |
| CoCo 3 software on a CoCo 2 | `coco2` `coco2b` | expected | Run it on the `coco3`. On a CoCo 2, paks over 16 KB are refused, CoCo 3 BASIC stops with `?SN ERROR` at WIDTH or PALETTE, and CoCo 3 machine code draws garbage |
| Some CoCo 3 titles stop with an error | `coco3` | low | INVESTOGRAPH (`?BR ERROR`) and Armchair Admiral (`?SN ERROR`) are not looked into. See the CoCo 3 sweep below |
| CoCo 3 details from the references, not hardware | `coco3` | low | The composite colours, where the GIME font sits in its 8-pixel cell, how a 32 KB pak is wired (A14 inverted, so its first 16 KB is at `$C000` in both maps), and that the vectors come from the internal ROM in every map are each UNVERIFIED |
| Paks over 32 KB | `coco3` | low | Bank-switched paks (Robocop, 128 KB) are refused |
| Protection that needs a bad sector | FD-500 | low | A JVC or VDK image cannot hold an unreadable sector, so a loader that checks for one (Space Intruders) refuses the copy, as a real CoCo would refuse the same image |
| Disk access is too fast | FD-500 | low | The controller moves bytes and steps at once |
| Each keyboard face is from one photograph | all | low | The CoCo 2's is fitted to under 2 px, with the arrow and SHIFT caps' edges to about a fifth of a cap. The CoCo 3's caps are snapped to a quarter-cap grid |

## Not emulated

- **The CoCo 1.** No Color BASIC 1.0/1.1 ROM is to hand.
- **The PAL CoCo 3.** Its ROM (`coco3p.rom`) is to hand; its 50 Hz frame is not modelled.
- **The CoCo 3's other rate bit.** Only the SAM's R1 (`$FFD8`/`$FFD9`) changes the CoCo 3's clock.
- **Super Extended BASIC's tokens.** The BASIC listing knows Color, Extended and Disk BASIC's tokens, not the CoCo 3's (WIDTH, PALETTE, HSCREEN and the rest).
- **PAL boards and the Dragon 32/64.** Out of scope, though the shared chips are in `src/cores/`.
- **The fast rate's side effects.** In the fast rate a real CoCo 2's SAM stops feeding the VDG and refreshing RAM; here the picture and RAM carry on.
- **RS-232 and the printer.** The bit-banger port on PIA 1 is not connected.
- **OS-9 beyond its shell.** OS-9 Level One boots from its system disk to the `TIME ?` prompt. OS-9 Level Two boots on the `coco3` to its shell, where `dir` and `mdir` run; its windows (GrfInt) are not tried. Double-sided drives are modelled but untested.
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
| [`tests/coco3.test.ts`](../../tests/coco3.test.ts). The MMU (tasks, 128K/512K folding, the ROM maps, a 32 KB pak, the constant page, vectors), the GIME's interrupts and timer, the RGB palette, the video start address; with the real ROM, the banner, the ROM's MMU and palette, TIMER, WIDTH 32/40/80, HSCREEN 2, a warm start from all-RAM mode, a snapshot; ALT, CTRL, F1 and F2 on the matrix; `chip_state`: the sections offered, task 1 named by CPU address, a pending GIME IRQ left set by a dump, the SAM bits, the FD-500 only while it is in the port | Pass | 2026-12-19 |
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

The 74 titles from that sweep that write the GIME, and the paks it refused,
were run again on the `coco3` (`--model=coco3`, 1500 fields each): 54 run, 16
stop, two error and two are refused (Robocop, a 128 KB bank-switched pak, and
Blackboard, 158 KB). Run again after the fixes below, the 16 that stop all
sit at a prompt or a title screen with nothing pressed: OS-9 Level One at
`TIME ?`, OS-9 Level Two and the games that boot it (Sub Battle, Zone Runner)
at its `Time ?` or shell, the Arkanoid paks asking for the monitor, Galactic
Attack waiting for fire, and Space Intruders refusing the copy. Five bugs in
the new CoCo 3 code came out of it, all fixed:

- a reset from all-RAM mode ran from RAM (the GIME's map was rebuilt before
  the SAM's TY was cleared);
- a 32 KB pak's halves were the wrong way round;
- a ROM block in a slot below `$8000` took its 8K from the slot, not the block;
- the CoCo 1/2 text mode drew the 6847's "external ROM" stripes when `$FF22`
  bit 4 was set. The GIME has its own font and shows lower case there
  instead; OS-9 Level Two's console uses it, so it looked hung;
- the OCR read the CoCo 1/2 screen without folding its address into the 128K
  fitted, so OS-9's screen at `$09A00` (really `$69A00`) read as blank.

Two emulation bugs came out of the CoCo 2 sweep, both fixed:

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

