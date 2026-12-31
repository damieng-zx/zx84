# Thomson MO5 and TO7/70

Thomson's home computers for France, sold from 1984 and put in schools by the
government's *Informatique pour tous* plan. zx84 boots both from their real ROMs:
the MO5 to BASIC, and the TO7/70 to its menu and then BASIC from a cartridge.
Tapes and disks load and save on both, and the light pen, joysticks and extra RAM work.

<p align="center">
  <img src="../images/machines/thomson.png" alt="The Thomson MO5 at its BASIC prompt"><br>
  <img src="../images/machines/thomson-keyboard.png" alt="The Thomson MO5 keyboard, with the word its BASIC key types on each cap">
</p>

| | |
| --- | --- |
| **Manufacturer** | Thomson (SIMIV) |
| **Released** | 1984 |
| **CPU** | Motorola MC6809E at 1 MHz |
| **zx84 kind** | `thomson` — [`src/machines/thomson/`](../../src/machines/thomson/) |
| **Model ids** | `mo5`, `to770` |
| **Accuracy** | Bus-cycle CPU; the picture is drawn cell by cell, one cell a cycle |
| **Status** | Both reach BASIC; graphics, colours, sound, typing and the light pen work. Software loads from tapes, cartridges and disks |

**Legend:** ✅ supported · ◐ partial (see notes) · ✗ not emulated

## Models

| Model | Year | RAM | ROM | Video | Sound | Storage |
| --- | --- | --- | --- | --- | --- | --- |
| MO5 (`mo5`) | 1984 | 48 KB, 16 KB of it for the picture | 16 KB | 320 × 200, 16 colours, two to each 8-pixel cell | One-bit buzzer | Cassette, cartridge, disk with the CD 90-640 |
| TO7/70 (`to770`) | 1984 | 64 KB, 16 KB of it for the picture | 6 KB monitor; BASIC on a cartridge | As the MO5 | One-bit buzzer | Cassette, cartridge, disk with the CD 90-640 |

### ROM sets

| Image | Size | CRC-32 | Source |
| --- | --- | --- | --- |
| MO5 BASIC and monitor (`mo5.i04` in MAME's set) | 16,384 bytes | `237c60bf` | Downloaded: `thomson/mo5.rom` |
| TO7/70 monitor (`tha010_ef6846p.i33` and then `to770.i29`) | 6,144 bytes | `89518862` | Downloaded: `thomson/to770.rom` |
| TO7/70 BASIC 1.0 cartridge | 16,384 bytes | `56d03129` | Downloaded: `thomson/to7-basic.rom` |
| CD 90-640 disk controller, for either machine | 1,984 bytes | `5114c0a5` | Downloaded when the drives are fitted: `thomson/cd90-640.rom` |

## Built-in hardware

| Part | Status | Notes |
| --- | --- | --- |
| MC6809E | ✅ | [`src/cores/mc6809.ts`](../../src/cores/mc6809.ts) |
| Gate array | ✅ | [`gate-array.ts`](../../src/machines/thomson/gate-array.ts): picture, border and the timing bits at `A7E6` and `A7E7` (`E7E6` and `E7E7` on the TO7/70) |
| MC6821 system PIA | ✅ | Port A, port B, control A, control B, in that order. MO5: at `A7C0`, with the 50 Hz interrupt on IRQ and the light pen on FIRQ. TO7/70: at `E7C8`, for the keyboard and the RAM bank, on FIRQ |
| MC6846 (TO7/70) | ✅ | [`src/cores/mc6846.ts`](../../src/cores/mc6846.ts): port, both control lines and every timer mode. Its timer, not the picture, makes the IRQ |
| Buzzer | ✅ | MO5: PIA PB0, `PLAY` in tune to within 0.5%. TO7/70: MC6846 CP2, whose ROM plays LA at 447 Hz |
| Keyboard | ✅ | AZERTY, matched by the character typed. Tab is ACC, Esc is STOP, left Alt is BASIC (MO5 only) and End is CLEAR. SHIFT and the space bar turn small letters on and off |
| Cartridge slot | ✅ | Up to 64 KB in four banks. Changing the cartridge is a power cycle |
| Cassette | ✅ | See [Tapes](#tapes) |
| Light pen | ✅ | [`light-pen.ts`](../../src/machines/thomson/light-pen.ts): see [Light pen](#light-pen) |

## Peripherals

| Peripheral | Status | Notes |
| --- | --- | --- |
| BASIC 1.0 cartridge (TO7/70) | ✅ | On by default. It sits in the slot while no other cartridge does; without it the menu is empty |
| Joysticks and sound | ✅ | On by default. The SX 90-018 games and music extension at `A7CC` (`E7CC`): two joysticks with two buttons each, and a 6-bit DAC with its own volume. Its PIA interrupts on IRQ. The mouse that shares its port is not emulated |
| 64K RAM | ✅ | Off by default; changing it is a power cycle. Four banks of 16 KB: at `B000–EFFF` through `A7CB` on the MO5, and banks 2 to 5 at `A000–DFFF` on the TO7/70. BASIC does not use it |
| CD 90-640 disk drives | ✅ | Off by default; changing it is a power cycle. See [Disks](#disks) |

### Light pen

Choose Light pen in Peripherals. The pointer is then the pen: point at the screen to hold it there, and click, or touch, to
press its button. The TO7/70's menu can be worked with it, and its last entry adjusts it.

- The ROMs read it to the pixel, but for the last pixels of the bottom line, where
  they take the position for a miss, and the TO7/70's top line, which can read as the second.
- A real pen sees nothing where the picture is dark. This one always sees.
- A click lasts at least six frames, as software may look only now and then.

## Media formats

| Extension | Kind | Load | Save | Notes |
| --- | --- | --- | --- | --- |
| `.rom` | System ROM or cartridge | ✅ | ✗ | The MO5's system ROM is 16 KB, the TO7/70's 6 KB. Anything else is a cartridge |
| `.k7` | Tape | ✅ | ✅ | Each machine has its own kind. Given the other's, zx84 offers to change machine |
| `.wav` | Tape recording | ✅ | ✗ | Tried only with recordings zx84's tests make, not with one of a real tape |
| `.fd` | Disk | ✅ | ✅ | Raw sectors: 80, 160, 320 or 640 KB |
| `.sap` | Disk | ✅ | ✅ | With a CRC for each sector |
| `.hfe` | Disk | ✅ | ✅ | |
| `.m5`, `.mo5` | MO5 cartridge | ✅ | ✗ | Up to 64 KB |
| `.m7` | TO7/70 cartridge | ✅ | ✗ | Up to 64 KB |
| `.thomsonstate` | Snapshot | ✅ | ✅ | zx84's own |
| `.txt`, `.bas` | Listing | ✅ | ✗ | Typed at the keyboard |

**Save menu exports:** screenshot, RAM.

### Disks

Fit the drives in the Peripherals pane, or load a `cd90-640.rom` of your own. It has one or
two double-sided drives, on a WD1770 ([`cd90-640.ts`](../../src/machines/thomson/cd90-640.ts)).

Disk BASIC is on the disk, not in the ROM. Put a system disk in the first drive and reset
the MO5, or choose BASIC from the TO7/70's menu. Without one, both start ordinary BASIC.

- **Drive numbers:** Thomson counts each side as a drive. The first is 0 and 1, the
  second 2 and 3: `DIR "2:"`, `SAVE "2:NAME"`.
- **New disks** are formatted on both sides, in double density.
- **Density:** Disk BASIC 1.0 for the MO5 uses single density (80 KB a side), and 1.1
  double (160 KB). 1.0 cannot read a disk of 1.1's.
- **320 KB `.fd` files** can be two sides of 40 tracks or one of 80. zx84 takes the
  first when the second half has a directory of its own.
- **Saving** keeps the kind of file the disk came in, unless it can no longer hold it: a
  disk with odd sectors is then saved as `.sap`, or as `.hfe`.

### Tapes

Load a tape, then type the command zx84 shows: `LOAD"",R` for BASIC and
`LOADM"",,R` for machine code. The recorder is always connected with Play down, so
the machine's own motor switch starts and stops the tape. With no tape in, `LOAD`
waits at `Searching`.

- **TO7/70 menu:** it has an entry for the recorder, drawn as a cassette, when BASIC
  is fitted. It loads and runs the first BASIC program on the tape.
- **Fast loading:** blocks read by the ROM load at once, and the machine runs flat
  out while a game's own loader reads the tape. Each has its own setting.
- **Saving:** what `SAVE` and `SAVEM` write is kept, and saves as a `.k7` file.
- **Repairs:** many `.k7` files lack the leaders and pauses of the real tape, or have
  their bits out of step with their bytes. zx84 puts those right.

## Tools and integration

| Tool | Status | Notes |
| --- | --- | --- |
| Debugger | ✅ | Breakpoints, stepping, watchpoints, beam position |
| Trace | ✅ | Full, and by I/O address |
| Memory pane | ✅ | Both video planes, the ROM and the cartridge can be picked |
| BASIC pane | ✅ | [`thomson-basic-parser.ts`](../../src/basic/thomson-basic-parser.ts): the listing reads as `LIST` prints it, with Disk BASIC's words. The variables pane shows numbers, strings and arrays' sizes |
| Screen OCR / TEXT overlay | ◐ | [`src/ocr/thomson.ts`](../../src/ocr/thomson.ts): the ROM's characters and accents, and a program's own characters, in any colours. Double-size text (`ATTRB`) is not read |
| On-screen keyboard | ✅ | One for each machine: see [Keyboards](#keyboards) |

### Keyboards

Each machine has its own, and the keys show what is pressed. A click on SHIFT, CNT or the
MO5's BASIC holds it for the next key, and BASIC types the word on that key. For an accent,
click ACC and then the number key that shows it.

<p align="center">
  <img src="../images/machines/thomson-to770-keyboard.png" alt="The Thomson TO7/70 keyboard, with its yellow ENTREE key">
</p>

They were drawn from these photographs on Wikimedia Commons:

- **MO5:** [`Thomson_MO5-IMG_1732`](https://commons.wikimedia.org/wiki/File:Thomson_MO5-IMG_1732.jpg)
  (Rama and Musée Bolo, CC BY-SA 2.0 fr) and `Thomson_MO5-CnAM_437370-IMG_5380` (Rama, CC BY-SA 3.0 fr).
- **TO7/70:** `Thomson_TO7_(CNAM-IMG_0580)` (Rama, CC BY-SA 2.0 fr), with the badge from
  `Thomson_TO7-70` (Superandi73, CC BY-SA 3.0).

## Known issues

| Issue | Severity | Notes |
| --- | --- | --- |
| Some tape images do not load | low | None is known to be zx84's fault. Two were patched for other emulators and leave out setup the real ROM needs (Vampire, Dossier Boerhaave), several are bad or patched dumps marked `[a1]` or `[b1]`, and a few hold programs with errors in them or source files that BASIC cannot load |
| Pour 20 Millions de Dollars (MO5) stops while loading | low | Two blocks of this copy do not match their own checksums, and its loader stops at the first |
| Olympic and Pingo crash the TO7/70 | low | Both `POKE` a wrong value into the PIA that selects the RAM bank. The ROM's next keyboard scan then switches the RAM off. The ROM and the manual's bank table say a real machine does the same, but it was not tried on one |
| Les Dieux du Stade (TO7/70) says there are no joysticks | low | This copy looks for a second fire button press that has already happened. Press the first joystick's second button once before loading it |
| Turning the picture dark does not blind the light pen | low | See [Light pen](#light-pen) |
| Many `.sap` games stop at their first screen on the TO7/70 | low | They were made for the TO8, whose ROM and video registers they use |
| The MO5's picture starts 64 lines after the 50 Hz interrupt | low | From both of its manuals and its schematic. MAME has 47, so a program that changes colours mid-frame should confirm it |
| Reads of addresses with nothing on them give `FF` | low | What the real machines give is not known |

## Not emulated

- The other Thomson machines: TO7, TO8, TO9 and MO6. What comes next is in
  [the plan](../plans/thomson.md).

## Verification

| Reference | Result | Last checked |
| --- | --- | --- |
| [`tests/thomson.test.ts`](../../tests/thomson.test.ts) | Memory map, picture, timing, interrupts, every key and snapshots, with small 6809 programs in place of the ROM | 2026-12-30 |
| [`tests/thomson-to770.test.ts`](../../tests/thomson-to770.test.ts) | The same for the TO7/70, with its RAM banks, cartridge slot and timer interrupt | 2026-12-30 |
| [`tests/thomson-tape.test.ts`](../../tests/thomson-tape.test.ts) | Both tape formats and signals, damaged and incomplete images, recording, the motor, pauses, snapshots, and typing while the machine is busy | 2026-12-30 |
| [`tests/thomson-tape-rom.test.ts`](../../tests/thomson-tape-rom.test.ts) | The real ROMs: `SAVE` then `LOAD` of BASIC, text and machine code, at the tape's speed and at once; a damaged block; a recording. Skipped without the ROMs | 2026-12-30 |
| 445 tapes (329 MO5, 116 TO7/70) | All but about 20 load and start, fast and at normal speed. Known issues says why the rest do not. Keys and a joystick were then tried in each | 2026-12-30 |
| 31 cartridges (7 MO5, 24 TO7/70) | All reach their first screen | 2026-12-30 |
| [`tests/thomson-addons.test.ts`](../../tests/thomson-addons.test.ts) | Joysticks, DAC, RAM extension and light pen on both boards, with snapshots | 2026-12-30 |
| [`tests/thomson-addons-rom.test.ts`](../../tests/thomson-addons-rom.test.ts) | The real ROMs: `INPEN`, `STICK` and `STRIG`, and the TO7/70's menu and light pen adjustment by pen. Skipped without the ROMs | 2026-12-30 |
| Drawing programs (TO7/70): Colorpaint, Pictor, Caractor II | A line drawn with the pen follows the pointer within a pixel in Pictor and two in Colorpaint, and Caractor II opens its editor from its icons | 2026-12-30 |
| 20 joystick games (13 MO5, 7 TO7/70) | The stick changes what they do. The other 27 tapes tried did not react at the point the test reached, and were not played further | 2026-12-30 |
| [`tests/thomson-disk.test.ts`](../../tests/thomson-disk.test.ts), [`tests/media/thomson-disk.test.ts`](../../tests/media/thomson-disk.test.ts) | The disk controller, its timing, formatting, both drives, snapshots, and both disk formats | 2026-12-30 |
| [`tests/thomson-disk-rom.test.ts`](../../tests/thomson-disk-rom.test.ts) | The real ROMs and DOS: start, `DSKINI`, `SAVE`, `DIR`, `LOAD` and `RUN` on both machines and in both densities, a protected disk and an empty drive. Skipped without the files | 2026-12-30 |
| 233 disk files | 230 save back as the same bytes. Two are bad files, which zx84 refuses, and one has a wrong CRC, which it keeps wrong | 2026-12-30 |
| 40 disks that start by themselves | On the MO5, three system disks and Mandragore. On the TO7/70, six system disks reach Disk BASIC, and among the rest Fox, Spindizzy, Erebus, Space Tunnel and Le Temps d'une Histoire draw their screens; most of the others are for the TO8 | 2026-12-30 |
| 64K RAM extension | Only with zx84's tests: no program in the sets was found that uses it | 2026-12-30 |
| [`tests/thomson-text-rom.test.ts`](../../tests/thomson-text-rom.test.ts) | The real ROMs: the listing against `LIST`, the variables, typed accents, and the text overlay. Skipped without the ROMs | 2026-12-30 |
| [`tests/thomson-ocr.test.ts`](../../tests/thomson-ocr.test.ts), [`tests/basic/thomson-basic-parser.test.ts`](../../tests/basic/thomson-basic-parser.test.ts) | The text reader's colours, inverse video and cursor; BASIC's words, numbers and variables | 2026-12-30 |
| [`tests/thomson-keyboard.test.ts`](../../tests/thomson-keyboard.test.ts) | Both on-screen keyboards reach every key, and their legends match what the ROM types, with all 53 of the MO5's BASIC words | 2026-12-30 |
| [`tests/mc6846.test.ts`](../../tests/mc6846.test.ts) | The MC6846 against Motorola's data sheet | 2026-12-30 |
| [`tests/thomson-to770-rom.test.ts`](../../tests/thomson-to770-rom.test.ts) | The real TO7/70 ROMs: the menu with and without BASIC, sums, `BOXF`, small letters, key repeat, CTRL+C and reset. Skipped without the ROMs | 2026-12-30 |
| [`tests/thomson-rom.test.ts`](../../tests/thomson-rom.test.ts) | The real ROM: start-up, sums, `BOXF`, `PLAY`, CTRL+C, and reset, also during start-up. Skipped without the ROM in `mcp/.cache/thomson/` | 2026-12-30 |
