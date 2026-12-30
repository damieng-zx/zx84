# Sega SG-1000 and SC-3000

Sega's first console and the home computer built around it, both sold from 15 July 1983. They share a Z80, a TMS9918A-family video chip and an SN76489 sound chip, and neither has a ROM of its own: whatever is in the cartridge slot is what runs. zx84 emulates the Japanese SG-1000, the Japanese (NTSC) SC-3000 and the PAL SC-3000 sold in Australia, New Zealand and Europe.

<p align="center">
  <img src="../images/machines/sega-sc3000.png" alt="The PAL SC-3000 at its BASIC Level III banner"><br>
  <img src="../images/machines/sega-sc3000-keyboard.png" alt="The SC-3000 keyboard, with a BASIC keyword printed above each key">
</p>

| | |
| --- | --- |
| **Manufacturer** | Sega |
| **Released** | 1983 |
| **CPU** | Z80A at 3.579545 MHz |
| **zx84 kind** | `sg1000` — [`src/machines/sg1000/`](../../src/machines/sg1000/) |
| **Model ids** | `sg1000` `sc3000` `sc3000-pal` — the MCP `model` target and the `?model=` value |
| **Accuracy** | Scanline: the CPU runs a line at a time and each line is drawn as it ends; no accuracy setting |
| **Status** | Runs the 133 cartridge images in the TOSEC SG-1000 set, BASIC Level II, Level III and Home BASIC, 19 commercial tape recordings, and 25 of the 26 disk images in the TOSEC SF-7000 set |

**Legend:** ✅ supported · ◐ partial (see notes) · ✗ not emulated · — not applicable to this model

---

## Models

| Model | Year | RAM | ROM | Video | Sound | Storage | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- |
| SG-1000 (`sg1000`) | 1983 | 1 KB + 16 KB video | none | TMS9918A, NTSC, 262 lines | SN76489AN | Cartridge | Two joysticks and PAUSE. The slot is empty until a cartridge goes in |
| SC-3000 (`sc3000`) | 1983 | 2 KB + 16 KB video | none | TMS9918A, NTSC, 262 lines | SN76489AN | Cartridge, cassette, SF-7000 disk drive | Starts with BASIC Level III (Japan) in the slot |
| SC-3000 PAL (`sc3000-pal`) | 1983 | 2 KB + 16 KB video | none | TMS9929A, PAL, 313 lines | SN76489AN | Cartridge, cassette, SF-7000 disk drive | Starts with BASIC Level III (Export) in the slot |

The SC-3000H is the same computer with a typewriter keyboard, so it has no entry of its own. A field is 59,736 T-states on NTSC and 71,364 on PAL, at 228 a line.

### ROM sets

BASIC is a cartridge, put in the slot when no other is there. It and the SF-7000's ROM are fetched from the ROM host when they are needed.

| Model | Locale | ROM pages | Source |
| --- | --- | --- | --- |
| `sg1000` | — | none | — |
| `sc3000` | Japan | BASIC Level III 1.0, 32 KB, CRC-32 `a46e3c73` (`sega/basic3-japan.rom`). Version 1.1 is `55f47493` | hosted |
| `sc3000-pal` | Export | BASIC Level III 1.0, 32 KB, CRC-32 `5d9f11ca` (`sega/basic3-export.rom`) | hosted |
| `sc3000` `sc3000-pal` | SF-7000 | Start-up ROM, 8 KB, CRC-32 `d76810b8` (`sega/sf7000.rom`) | hosted |

---

## Built-in hardware

| Part | Models | Status | Notes |
| --- | --- | --- | --- |
| Z80A | all | ✅ | Shared core. No wait on opcode fetches |
| TMS9918A / TMS9929A | all | ✅ | Shared core. The region decides the colours. Its interrupt is the Z80's maskable one, at the end of line 191 |
| SN76489AN | all | ✅ | Shared core. Holds the CPU for 30 T-states at each write |
| Work RAM | all | ✅ | C000-FFFF, repeated |
| I/O decode | all | ✅ | The SG-1000 gives each chip a quarter of the ports. The SC-3000 looks at one address line for each chip, so a port can reach two or three at once |
| 8255 | SC-3000 | ✅ | Keyboard, cassette and printer lines |
| Keyboard | SC-3000 | ✅ | 63 keys in a matrix without diodes, so three keys can make a fourth, as on the real machine |
| PAUSE, RESET | all | ✅ | The non-maskable interrupt: PAUSE on the SG-1000, RESET on the SC-3000, which stops a BASIC program and keeps it |
| Joystick ports | all | ✅ | Two joysticks of two buttons |
| Cassette | SC-3000 | ✅ | Load and save at 1200 baud |
| Printer port | SC-3000 | ✗ | Reads as a printer that is not ready |

---

## Peripherals

| Peripheral | Type | Models | Status | Notes |
| --- | --- | --- | --- | --- |
| SF-7000 | disk, memory | SC-3000 | ◐ | Peripherals pane, off by default. A uPD765A with one 3" drive, 64 KB of RAM in place of the computer's, and an 8 KB start-up ROM that a program can switch out. It takes the cartridge slot, so no cartridge can be used with it. Its serial and printer ports are there with nothing connected |

**Terebi Oekaki.** The drawing tablet built into this cartridge is worked with the mouse: press "Terebi Oekaki pen" in the Mouse pane, and the left button is the pen's tip. How long the real tablet took to measure is not known, so this one is always ready.

**Cartridge boards.** Some cartridges have RAM of their own, and those over 48 KB switch banks. The board is worked out from the ROM, and the Hardware pane can choose another.

| Board | RAM | Used by |
| --- | --- | --- |
| Plain ROM, up to 48 KB | none | Nearly everything |
| Othello | 2 KB at 8000-9FFF | Othello |
| The Castle | 8 KB at 8000-9FFF | The Castle |
| Music, BASIC Level II | 16 KB at 8000-BFFF | Music editors, BASIC Level II |
| BASIC Level III | 32 KB at 8000-FFFF, in place of the machine's | BASIC Level III |
| Taiwanese, two kinds | 8 KB at 2000-3FFF, or 8 KB at C000-FFFF | MSX games converted for the SG-1000. The second is also the memory of a Mark III, which the Korean Circus Charlie and the Fudebrowser programs expect |
| Mark III banks | 8 KB at C000-FFFF, in place of the machine's | Home-made programs over 48 KB: Music Station, Fudebrowser's Winnie Cooper Gallery. Three 16 KB windows, their banks written at FFFD, FFFE and FFFF, with the first 1 KB fixed |
| SC-3000 Survivors Mk II Multicart | 32 KB at 8000-FFFF, in place of the machine's | 64 blocks of 32 KB at 0000-7FFF, chosen by a write to ports E0-FF, with the menu in the last. SC-3000 only, as the real one is |
| SC-3000 Survivors Megacart | 32 KB at 8000-FFFF, in place of the machine's | The same with 128 blocks, and it works on the SG-1000 too |

---

## Media formats

| Extension | Kind | Device | Load | Save | Notes |
| --- | --- | --- | --- | --- | --- |
| `.sg` `.sc` `.rom` `.bin` | cartridge | Cartridge slot | ✅ | — | Up to 48 KB, or a multiple of 16 KB up to 4 MB if it switches banks, with or without a 512-byte copier header |
| `.wav` | tape | Cassette (SC-3000) | ✅ | ✅ | SAVE is recorded, and downloads named after the program |
| `.bit` | tape | Cassette (SC-3000) | ✅ | ✗ | Text of `1`, `0` and space, each 1/1200 second |
| `.csw` `.tzx` | tape | Cassette (SC-3000) | ✅ | ✗ | |
| `.sf7` | disk | SF-7000 | ✅ | ✅ | 40 tracks of 16 sectors of 256 bytes, 163,840 bytes. A new blank one is formatted for Disk BASIC |
| `.dsk` `.hfe` `.scp` `.td0` | disk | SF-7000 | ✅ | ◐ | Saves back as `.sf7`, as `.hfe` if it came from one, or as `.dsk` if `.sf7` cannot hold it |
| `.sgstate` | snapshot | — | ✅ | ✅ | zx84's own; carries the cartridge, or the SF-7000 with its disk. One saved with the SF-7000 loads only with it fitted, and the other way round |

**Save menu exports:** saved tape, screenshot, RAM dump.

---

## Emulation features

| Feature | Status | Notes |
| --- | --- | --- |
| Automatic tape start | ✅ | The cassette port has no motor control. A mounted tape waits, starts when a program times the tape signal, and is held again when it stops listening. Play and Pause take over |
| Turbo while loading | ✅ | Runs flat out while a program reads the tape |
| Instant tape loading | ✗ | Turbo is quick enough: the longest tape tried runs for 2 minutes 40 seconds and loads in a few seconds |
| Resume after a page refresh | ✅ | With the cartridge, except a 4 MB one, which is more than the browser keeps for it |

---

## Tools and integration

| Tool | Status | Notes |
| --- | --- | --- |
| Debugger (breakpoints, stepping, disassembly) | ✅ | |
| Trace | ✅ | |
| Beam position | ✅ | Line 0 is the first line of the picture |
| Chip dump | ✅ | `vdp`, `psg`, `ppi`, `joysticks`, `cart`, and `sf7000` and `fdc` with the SF-7000 |
| Screen OCR / TEXT overlay | ✅ | Shared with the MSX and MTX; reads ASCII |
| On-screen keyboard | ✅ | Drawn from photographs of an export SC-3000 and a Japanese one, with the accented letters of the first and the kana of the second |
| BASIC listing | ◐ | BASIC Level II, Level III and Disk BASIC, with the keywords read from whichever is running. Not Home BASIC, which stores its programs another way |
| Software library | ✗ | |
| MCP tools | ✅ | The generic ones, and `sf7000` to fit or remove the disk drive |

### Keys

On the SC-3000 the character you type decides the key. The rest are:

| PC key | SC-3000 key |
| --- | --- |
| Escape | BREAK |
| Pause | RESET |
| Tab | FUNC |
| Alt | GRAPH |
| Caps Lock | ENG/DIER'S |
| Backspace, Delete | INS/DEL |
| Insert | SHIFT with INS/DEL |
| Home | HOME/CLR |

On the SG-1000 the arrow keys, Z or Space (left button) and X (right button) are the first joystick, and Pause is PAUSE.

---

## Known issues

| Issue | Affects | Severity | Notes |
| --- | --- | --- | --- |
| The Survivors boards have not run a real image | all | low | They are built from their makers' description and tested with small programs written for the purpose. The Megacart's order of bits is MAME's |
| No reset button on the Survivors cartridges | all | low | It brings back the menu without switching off. The app's Reset does that by switching the machine off and on |

## Not emulated

- The Mark III's own hardware. Omikuji and S_Sniper wait for its line counter at port 7E, so they stop at a still picture, as they would on a real SG-1000.
- The SP-400 plotter printer, and any other printer.
- The Othello Multivision, a licensed SG-1000 with a ROM and keypad of its own.
- The SF-7000's serial port and printer port, beyond their registers.
- The SK-1100 keyboard for the console: choose the SC-3000 instead.

## Faithful quirks

- RESET on the SC-3000 does not reset it. It interrupts the program, and BASIC shows its opening message again with the program still there. The app's own Reset switches the machine off and on.
- Holding three keys can type a fourth, and a joystick can type too, because the keyboard has no diodes.
- BASIC does not print Ready after LOAD, SAVE or VERIFY. The cursor comes back, and it is ready.
- With register 1 bit 7 clear the video chip expects 4K RAM chips, and its addresses come out scrambled.

---

## Verification

| Reference | Result | Last checked |
| --- | --- | --- |
| Test cartridges, tapes, disks and a start-up ROM in [`tests/sg1000/`](../../tests/sg1000/) | Pass | 2026-12-30 |
| TOSEC SG-1000 set, 133 images, 1,500 frames each on all three models with the joystick worked | All load, and all but Omikuji and S_Sniper run. The two over 48 KB ran for 1,788 frames on the SG-1000 and the PAL SC-3000, and 700 on the NTSC one | 2026-12-30 |
| The 131 of up to 48 KB on the PAL SC-3000: a snapshot saved after 800 frames, loaded into another machine, and both run on for 120 | Every picture the same | 2026-12-30 |
| BASIC Level III, both regions: typed programs, every key against the character it prints, SAVE, LOAD and VERIFY, RESET, BREAK | Pass | 2026-12-30 |
| 19 recordings of 11 commercial tapes, decoded and then loaded by BASIC Level III | Every check byte right, and all load | 2026-12-30 |
| BASIC listing against each BASIC's own LIST: lines from those tapes on Level III, and an 11-line program on Level II and Disk BASIC 1.0 and 1.1 | The same | 2026-12-30 |
| TOSEC SF-7000 set, 26 disk images, with the start-up ROM | 13 start by themselves and 13 are data disks. Of the first 13, Crocky fails: parts of its program are blank in the image | 2026-12-30 |
| Disk BASIC: FILES, LOAD, SAVE, changing disks, and formatting a new one | Pass | 2026-12-30 |
| TOSEC SC-3000 set, 28 images | 26 run. The other two are marked as bad copies | 2026-12-30 |
| In the running app, with the hosted ROMs: both SC-3000 models start BASIC, and the SF-7000 asks for a disk | Pass | 2026-12-30 |
