# Commodore PET

Commodore's first computer, of 1977: a 6502, a monitor and a keyboard in one case. zx84 emulates four boards, from the PET 2001 to the 80-column 8032 (an 8096 with its 64K board), with the Datasette and a drive-level 2031 on the IEEE-488 bus.

<p align="center">
  <img src="../images/machines/commodore-pet.png" alt="The PET 8032 at its BASIC 4.0 banner, in 80 columns"><br>
  <img src="../images/machines/commodore-pet-keyboard.png" alt="The PET 8032 business keyboard, with its number pad">
</p>

| | |
| --- | --- |
| **Manufacturer** | Commodore Business Machines |
| **Released** | 1977–1980 |
| **CPU** | MOS 6502 — 1 MHz |
| **zx84 kind** | `pet` — [`src/machines/pet/`](../../src/machines/pet/) |
| **Model ids** | `pet2001` `pet3032` `pet4032` `pet8032` — the MCP `model` target and `?model=` value |
| **Accuracy** | Instruction-level CPU; I/O accesses land on their own cycle, and the picture is drawn lazily up to each write that could show in it. No user-selectable accuracy setting |
| **Status** | New: every model boots its real ROMs, takes typing on its own keyboard, saves and loads tapes, and all but the 2001 use a disk drive (see Verification). Not yet tried with commercial software |

**Legend:** ✅ supported · ◐ partial (see notes) · ✗ not emulated · — not applicable to this model

---

## Models

| Model | Year | RAM | ROM | Video | Sound | Storage | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- |
| PET 2001 (`pet2001`) | 1977 | 8 KB (4, 16 or 32 KB) | BASIC 1 | 40 × 25, no 6845, white | CB2 | Datasette | Small square keys. 60.1 Hz |
| PET 3032 (`pet3032`) | 1979 | 32 KB | BASIC 2 | 40 × 25, no 6845, green | CB2 | Datasette, 2031 | Full-size graphics keyboard. 60.1 Hz |
| PET 4032 (`pet4032`) | 1980 | 32 KB | BASIC 4 | 40 × 25, 6845, green | CB2 | Datasette, 2031 | The 12" model with the European editor ROM, 50 Hz |
| PET 8032 (`pet8032`) | 1980 | 32 KB (+64 KB) | BASIC 4 | 80 × 25, 6845, green | CB2 | Datasette, 2031 | Business keyboard, 50 Hz. An 8096 with the 64K RAM board fitted |

### ROM sets

Each ROM (or set of chips that lie together) has its own socket in the ROM pane. The names are the ones on the ROM host; the numbers in them are Commodore's part numbers.

| Socket | Size | 2001 | 3032 | 4032 | 8032 |
| --- | --- | --- | --- | --- | --- |
| BASIC | 8 KB (12 KB for BASIC 4) | `pet/basic1-901447-01-02-03-04.rom` | `pet/basic2-901465-01-02.rom` | `pet/basic4-901465-23-901465-20-901465-21.rom` | the same |
| Editor | 2 KB | `pet/edit1g-901447-05.rom` | `pet/edit2g-901447-24.rom` | `pet/edit4g40-50hz-901498-01.rom` | `pet/edit4b80-50hz-901474-04.rom` |
| KERNAL | 4 KB | `pet/kernal1-901447-06-07.rom` | `pet/kernal2-901465-03.rom` | `pet/kernal4-901465-22.rom` | the same |
| Character ROM | 2 KB | `pet/characters-901447-10.rom` | the same | the same | the same |
| 2031 DOS | 16 KB | — | `pet/dos2031-901484-03-901484-05.rom` | the same | the same |

The 2001's own character ROM (901447-08) has the small letters and capitals of its second half the other way about. It is made from the -10; a real -08 put in the socket is used as it is.

---

## Built-in hardware

| Part | Models | Status | Notes |
| --- | --- | --- | --- |
| MOS 6502 CPU | all | ✅ | [`src/cores/m6502.ts`](../../src/cores/m6502.ts) |
| Memory map | all | ✅ | [`memory.ts`](../../src/machines/pet/memory.ts). Empty places read the high byte of the address, as the bus was left. The screen repeats to `$8FFF` |
| Video without a 6845 | 2001, 3032 | ✅ | [`video.ts`](../../src/machines/pet/video.ts). 260 lines of 64 cycles; PIA 1's CA2 blanks the 2001's screen |
| 6845 CRTC | 4032, 8032 | ◐ | [`src/cores/crtc-6845.ts`](../../src/cores/crtc-6845.ts). Size, timing, start address and the bit that inverts the picture. The bit for a second character ROM does nothing. Where retrace falls in the frame is worked out from the registers, not measured |
| PIA 1 (`$E810`) | all | ✅ | [`src/cores/m6820.ts`](../../src/cores/m6820.ts). Keyboard rows and columns, cassette 1, retrace interrupt, EOI |
| PIA 2 (`$E820`) | all | ✅ | IEEE-488 data, NDAC and DAV. Its SRQ input is wired but nothing pulls it |
| VIA (`$E840`) | all | ◐ | [`src/cores/m6522.ts`](../../src/cores/m6522.ts). IEEE-488 handshake, character set, cassette write, timers, CB2 sound. Nothing is on the user port |
| Keyboard | all | ✅ | [`keyboard.ts`](../../src/machines/pet/keyboard.ts). Two matrices, graphics and business, from each editor ROM's own table. The Keyboard pane has three faces drawn from photographs |
| CB2 sound | all | ✅ | The VIA's shift register on a speaker (`POKE 59467,16`), which is what PET games expect. The first two PETs had none inside, and people wired one on |

---

## Peripherals

| Peripheral | Type | Models | Status | Notes |
| --- | --- | --- | --- | --- |
| RAM | Memory | 2001 | ✅ | Hardware pane: 4K, 8K, 16K or 32K. A program that needs more gets it |
| 64K RAM board | Memory | 8032 | ✅ | Four blocks of 16K under `$8000`-`$FFFF`, paged by `$FFF0`, with the screen or I/O showing through |
| Commodore 2031 | Disk | 3032, 4032, 8032 | ✅ | [`drive-2031.ts`](../../src/machines/pet/drive-2031.ts). A 1541 with an IEEE-488 port, run by its own DOS on its own 6502, over emulated bus lines. Up to four, devices 8-11 |
| Datasette | Tape | all | ✅ | The shared Commodore deck, as cassette 1 |

---

## Media formats

ZIP archives are unpacked; the first loadable entry is mounted, with a picker when there are several.

| Extension | Kind | Device | Load | Save | Notes |
| --- | --- | --- | --- | --- | --- |
| `.tap` | Tape | Datasette | ✅ | ✅ | Commodore TAP v0/v1. Saved with platform 3, the PET, whose pulses are in microseconds. Tapes made from a `.prg` or `.t64` use the KERNAL's own pulses (TAP bytes $2C/$3F/$54, measured from its SAVE) |
| `.prg` | Program | Memory + Datasette | ✅ | — | Put in memory as LOAD leaves it and RUN; also taped |
| `.t64` | Program | Memory + Datasette | ✅ | — | Its first program, as `.prg` |
| `.d64` `.g64` | Disk | Drive 8-11 | ✅ | ✅ | |
| `.petstate` | Snapshot | Machine | ✅ | ✅ | zx84's native state |

**Save menu exports:** snapshot, saved tape, screenshot, RAM dump.

---

## Emulation features

| Feature | Status | Notes |
| --- | --- | --- |
| Fast tape loading | ✅ | Turbo while the KERNAL reads or writes the tape, or a drive works |
| Program autostart | ✅ | `.prg`/`.t64` waits for READY., then loads and types RUN |

---

## Tools and integration

| Tool | Status | Notes |
| --- | --- | --- |
| Debugger (breakpoints, stepping, disassembly) | ✅ | The 6502 family debug service |
| Trace | ✅ | Full and port I/O (`$E800`-`$E8FF`) |
| Screen OCR / TEXT overlay | ✅ | Read from the screen codes, 40 or 80 columns |
| BASIC listing and variables | ✅ | BASIC 1, 2 and 4, with BASIC 4's disk commands |
| Memory map pane | ✅ | With the 64K board's blocks |
| Chip dump | ✅ | `pia1`, `pia2`, `via`, `crtc`, `drive`… |
| MCP tools | ✅ | The generic ones, and `c64drive` for the 2031s |

---

## Known issues

| Issue | Affects | Severity | Notes |
| --- | --- | --- | --- |
| VIA timer 1 period | all | low | Latch + 1 in the shared core (latch + 2 on the chip) |

## Not emulated

- The dual drives (2040, 4040, 8050, 8250) and their disk formats; printers and other IEEE-488 devices.
- Cassette 2.
- The empty ROM sockets at `$9000` and `$A000`, which some programs came with a chip for.
- The SuperPET's 6809, the CBM-II machines, and the 60 Hz editor ROMs of the 4032 and 8032.
- The user port, and so the joysticks some games wired to it.
- The snow that BASIC 1 PETs show when the CPU writes the screen during the picture.

## Faithful quirks

- The 2001 has no disk drive: BASIC 1 has no disk commands and faults in its IEEE-488 code.
- On the 2001 in lower case, SHIFT gives the small letters.
- The 8032 starts in lower case.
- In lower case the rows are ten lines apart on the 4032 and nine on the 8032. In graphics mode both close them up to eight, so that line drawings join.
- BASIC 2 greets you with `### COMMODORE BASIC ###`.

---

## Verification

| Reference | Result | Last checked |
| --- | --- | --- |
| `tests/pet/` (synthetic firmware: memory map, 64K board, interrupts, keyboard port, sound, IEEE-488 lines, snapshots, BASIC listing, keyboard faces) | Pass | 2026-12-30 |
| Real-ROM tests in `tests/pet/`: boot to READY with 7167 or 31743 bytes free; every cap of the three on-screen keyboards; a dropped program; SAVE then LOAD of a tape; LOAD, SAVE and the directory on a 2031; BASIC 4's `DIRECTORY` | Pass | 2026-12-30 |
| In the running app, each model: starts from the hosted ROMs, a program typed on the host keyboard, RUN clicked on the on-screen one | Pass | 2026-12-30 |
