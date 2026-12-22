# Tandy TRS-80 Model I and Model III

Radio Shack's Z80 home computers. The Model I (1977) was a keyboard unit
wired to a monitor and a cassette recorder, with an Expansion Interface that
added disks and memory. The Model III (1980) put the same design in one case,
with the disk controller on the motherboard. zx84 emulates both:
- Level II and Model III BASIC;
- the cassette at 500 and 1500 baud;
- up to four floppy drives, which boot LDOS;
- the Model I's lowercase modification.

<p align="center">
  <img src="../images/machines/trs-80.png" alt="The TRS-80 Model I asking MEMORY SIZE? at power-up"><br>
  <img src="../images/machines/trs-80-keyboard.png" alt="The TRS-80 Model I keyboard">
</p>

| | |
| --- | --- |
| **Manufacturer** | Tandy Corporation, sold through Radio Shack |
| **Released** | 1977 (Model I), 1980 (Model III) |
| **CPU** | Zilog Z80. Model I: 1.77408 MHz (10.6445 MHz ÷ 6). Model III: 2.02752 MHz (10.1376 MHz ÷ 5) |
| **zx84 kind** | `trs80`. Code: [`src/machines/trs80/`](../../src/machines/trs80/) |
| **Model ids** | `trs80m1` `trs80m3`. These are the MCP `model` target and the `?model=` value |
| **Accuracy** | Instruction-level Z80 with per-instruction T-states. Model I frames are 112 T × 264 lines; Model III frames are 128 T × 264 lines. Both run at 60 Hz. The screen is drawn once per character row (12 lines). On the Model I at High accuracy (Display pane), a CPU access to video RAM while the beam draws blanks that cell on that scanline (video RAM snow); Low draws a clean screen |
| **Status** | Working. Both ROMs boot to BASIC; the cassette loads and saves in both directions; LDOS 5.3.1 boots, lists and copies on both models. Not yet tried with real game tapes or copy-protected disks |

**Legend:** ✅ supported · ◐ partial (see notes) · ✗ not emulated · — not applicable to this model

---

## Models

| Model | Year | RAM | ROM | Video | Sound | Storage | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- |
| TRS-80 Model I (`trs80m1`) | 1977 | 16 KB in the keyboard unit (4 KB as an option). 32 KB or 48 KB with the Expansion Interface | 12 KB Level II BASIC | 64 × 16 or 32 × 16 text in 6 × 12 cells, plus 2 × 3 block graphics. Upper case only unless the lowercase modification is fitted | The cassette output | Cassette at 500 baud. Four FD1771 single-density drives in the Expansion Interface | The Expansion Interface plugs in by itself when a disk goes in a drive, a `/CMD` needs RAM above `7FFF`, or the Hardware pane fits it |
| TRS-80 Model III (`trs80m3`) | 1980 | 48 KB (16 KB or 32 KB as options) | 14 KB Model III BASIC | 64 × 16 or 32 × 16 text in 8 × 12 cells with lower case, block graphics, and special symbols or katakana | The cassette output | Cassette at 500 and 1500 baud. Four FD1793 single- and double-density drives | Asks `Cass?` (L or H) at power-up. The drives are an option, fitted when a disk goes in |

### ROM sets

| Model | System ROM | Character generator | Source |
| --- | --- | --- | --- |
| `trs80m1` | `trs80/level2.rom`, 12 KB, Level II (crc32 `0d8a132e`) | `trs80/mcm6670p.rom`, 1 KB, Motorola MCM6670P | Hosted |
| `trs80m3` | `trs80/model3.rom`, 14 KB, revision B (crc32 `93d85288`) | `trs80/8044316a.rom`, 2 KB | Hosted |

Dropping a ROM on the ROM pane while a TRS-80 is running picks the model by
size:
- **Model I:** 12 KB, or 13 KB with its character generator appended.
- **Model III:** 14 KB, or 16 KB with its character generator appended.

The LDOS 5.3.1 system disks (`trs80/ld1-531.dsk`, `trs80/ld3-531.dsk`) are
hosted too, for the Hardware pane's LDOS option. Tim Mann distributes them
freely.

---

## Built-in hardware

| Part | Models | Status | Notes |
| --- | --- | --- | --- |
| Z80 CPU | all | ✅ | [`src/cores/z80.ts`](../../src/cores/z80.ts). IM 1. With no Expansion Interface, a Model I has no interrupt source at all |
| Keyboard | all | ✅ | Memory-mapped at `3800`–`3BFF`. Address lines A0–A7 each select a row, and the selected rows are ORed together; the ROM uses this to test for any key. The Model I wires both SHIFTs to row 7 bit 0. The Model III's right SHIFT is row 7 bit 1. [`keyboard.ts`](../../src/machines/trs80/keyboard.ts) |
| Video | all | ✅ | 1 KB of video RAM at `3C00`, giving 64 × 16 cells or 32 × 16 in double width. Codes `80`–`BF` are 2 × 3 block graphics. [`video.ts`](../../src/machines/trs80/video.ts) |
| Model I video RAM | `trs80m1` | ✅ | Seven bits are fitted. Bit 6 is not stored: it reads as NOT(bit 5 OR bit 7), so a stock machine cannot keep lower case. The lowercase modification stores all eight bits |
| Character generators | all | ✅ | The Model I's MCM6670P draws a 5 × 7 glyph in a 6 × 12 cell. The Model III's has 256 glyphs in 8 × 12 cells. Its codes `C0`–`FF` show either the special symbols or the katakana, chosen by port `EC` bit 3; the ROM sets bit 3, so a US machine starts on the symbols |
| Cassette | all | ✅ | Model I port `FF`: output level, motor relay, and the input flip-flop. The Model III adds the 1500-baud edge interrupts. [`cassette.ts`](../../src/machines/trs80/cassette.ts) |
| Sound | all | ✅ | The cassette output played as a one-bit beeper, as programs drove it through an amplifier |
| Expansion Interface | `trs80m1` | ✅ | [`expansion.ts`](../../src/machines/trs80/expansion.ts). Provides: RAM above 16 KB; the `37E0` interrupt latch; the 40 Hz clock; drive select at `37E1`; the FD1771 at `37EC`. Reading the latch clears only the clock bit. INTRQ stays set until the FD1771's status is read |
| FD1771 | `trs80m1` | ✅ | The `1771` variant of [`src/cores/wd179x.ts`](../../src/cores/wd179x.ts). Single density only, with four data address marks (`FB` `FA` `F9` `F8`) reported in status bits 6–5. A master reset runs RESTORE, so the power-up status is not `00` or `FF` (the ROM would take either as "no disks") |
| Model III board | `trs80m3` | ✅ | [`model3-board.ts`](../../src/machines/trs80/model3-board.ts). Interrupt mask and status on `E0`, active low. NMI mask and status on `E4`. Video and motor control on `EC`. The 30 Hz clock is vertical drive ÷ 2. Drive select and the WAIT handshake are on `F4`, and the printer status on `F8` |
| FD1793 | `trs80m3` | ✅ | The shared WD179x core at `F0`–`F3`. FM or MFM is chosen by `F4` bit 7, and INTRQ goes to NMI. Until a disk goes in, the drives are not fitted: `F0`–`F3` read `FF` and the ROM goes straight to `Cass?` |
| RESET button | `trs80m3` | ✅ | On the on-screen keyboard. It is an unmasked NMI with `E4` bit 5 reading 0 while held. The ROM restarts and memory survives |

---

## Peripherals

Fitted in the Hardware pane. The first three rebuild the machine when they
change.

| Peripheral | Type | Models | Status | Notes |
| --- | --- | --- | --- | --- |
| RAM size | memory | all | ✅ | Model I: 4, 16, 32 or 48 KB; 32 KB and above fit the Expansion Interface. Model III: 16, 32 or 48 KB. Memory that is not fitted reads `FF`, which is how the ROM's power-up probe finds the top |
| Expansion Interface / Disk drives | disk | all | ✅ | Model I: the Expansion Interface. Model III: its own four drives. Putting a disk in a drive fits them as well |
| Lowercase modification | video | `trs80m1` | ✅ | Video RAM keeps bit 6, so lower case shows. The MCM6670P already holds lower-case glyphs at `60`–`7F` |
| LDOS | disk | all | ✅ | Boots LDOS 5.3.1 from drive :0 whenever no disk is in it, so a DOS-less data disk can go in :1. The disk is not shown in the drives pane. With this on, a disk dropped without a drive goes to the first empty drive from :1. Applies at once |

**Combination rules:** on the Model I, RAM above 16 KB forces the Expansion
Interface on, and its checkbox greys out.

---

## Media formats

| Extension | Kind | Device | Load | Save | Notes |
| --- | --- | --- | --- | --- | --- |
| `.cas` | tape | Cassette deck | ✅ | ✅ | The decoded bit stream (Tim Mann / xtrs layout). A 500-baud file starts `00…A5`; a 1500-baud file starts with `55` and keeps the start bit before each byte. A 1500-baud tape is refused on the Model I. Playback uses the timing the ROM's own CSAVE writes. Save is what the program wrote to the cassette since the last reset, with 500 baud or 1500 baud told apart by pulse spacing |
| `.wav` | tape | Cassette deck | ✅ | ✗ | A recording, through the shared WAV reader |
| `.cmd` | program | Memory | ✅ | ✗ | A `/CMD` load module. Its blocks are poked into RAM once BASIC says `READY`, then the machine jumps to the entry address. A module that loads below video RAM (`3C00`) or past the model's RAM, such as a DOS utility, is refused |
| `.bas` | program | Memory | ✅ | ✗ | Tokenised BASIC: relinked at the program start (`40A4`), with the variable pointers set past its end. Type `RUN`. Text listings are refused with a hint to paste them instead |
| `.dsk`, `.jv1`, `.jv3`, `.dmk` | disk | Drives :0–:3 | ✅ | ✅ | JV1, JV3 and DMK, detected by content in xtrs's order. JV1 images shorter than 40 tracks are padded with formatted tracks, and the padding is trimmed again on save. A disk saves as JV1 while JV1 can describe it, otherwise as JV3; DMK disks also save as JV3 |
| `.trs80state` | snapshot | Machine | ✅ | ✅ | zx84's own save state (see below) |
| `.zip` | archive | by contents | ✅ | — | |

**Snapshots.** `.trs80state` uses the native container shared with the other
machines, with magic `ZXTR`. It holds:
- the Z80 and the frame grid;
- video RAM and all fitted RAM;
- port `FF` and the cassette flip-flop;
- the Expansion Interface (Model I) or the Model III board's ports and latches;
- the disk controller;
- the four drives and their disks, when they are saved with the state.

The header carries the system ROM's CRC. The cassette is not part of the
state.

**Save menu exports:**
- Snapshot (`.trs80state`).
- Saved tape (`.cas`).
- Screenshot (PNG).
- RAM dump.

Each drive's disk is saved from the drives pane.

---

## Emulation features

| Feature | Status | Notes |
| --- | --- | --- |
| Cassette motor relay | ✅ | Closing the relay starts a freshly mounted tape and opening it pauses. A user stop or pause holds against the relay until Play |
| Fast tape | ✅ | Turbo runs while the relay is closed and the tape moves |
| Drive :0 empty with drives fitted | ✅ | Real Model I ROMs wait for ever for a boot sector, and Model III ROMs ask `Diskette?`. zx84 holds BREAK at power-up until the ROM reads the keyboard, so BASIC comes up. The exception is the LDOS option, whose disk then boots |
| Host keys | ✅ | Escape and Pause are BREAK, Home is CLEAR, and the arrow keys are the arrows. Symbols are typed by character, so `"` is SHIFT+2 whatever the host keyboard. The Model III's left and right SHIFT are separate |
| Drive LEDs and floppy sound | ✅ | |
| Model I video RAM snow ("hash") | ✅ | High accuracy only. The Z80 always wins video RAM, so the video circuit gets a zero for the character under the beam: one black cell on one scanline per access (George Phillips, *Beamhacking*, 48k.ca). One T-state is one character, so the cell is the access's T-state in the line. The offset of the picture from sync is not documented: each line starts with its first visible cell, and accesses in the blanking do nothing |

---

## Tools and integration

| Tool | Status | Notes |
| --- | --- | --- |
| Debugger (breakpoints, stepping, disassembly) | ✅ | The shared Z80 debug service. The Memory pane warns that writes through the mapped view can reach the memory-mapped devices (`37xx`) |
| Trace | ✅ | The shared Z80 trace |
| Beam log | ✅ | The shared beam grid |
| Screen OCR / TEXT overlay | ✅ | Read from video RAM ([`src/ocr/trs80.ts`](../../src/ocr/trs80.ts)), both widths |
| BASIC listing and variables | ✅ | [`src/basic/trs80-basic-parser.ts`](../../src/basic/trs80-basic-parser.ts). Level II, Model III and the Disk BASICs share one layout. The listing matches the ROM's own LIST, and numbers print as PRINT does: 6 significant digits for single precision, 16 for double |
| Software library | ✗ | |
| Machine-specific panes | ✅ | Keyboard and a Hardware section, described below |
| MCP tools | ✅ | The generic tools. `type` goes through the keyboard and `ocr` returns the screen text. `chip_state` dumps `video` (columns, character generator, lowercase modification or the Model III's 0xC0-0xFF bank), `cassette` (port `FF` as written and as it would read, the motor, the tape), `ei` on a Model I with the Expansion Interface (interrupt latch, 40 Hz clock, drive select) or `board` on a Model III (`E0` and `E4` masks and status, the 30 Hz clock, `EC`, `F4`), and `fdc` while the drives are fitted (the FD1771 or FD1793). For tests and the MCP server, the ROMs go in `mcp/.cache/trs80/` |

The Keyboard pane draws both faces from photographs of the real machines:
- Black keys on a dark plate in a silver case, with cream ENTER keys and the 12-key pad.
- The Model III's pad sits level with the main rows, and it has the orange RESET.

---

## Known issues

| Issue | Affects | Severity | Notes |
| --- | --- | --- | --- |
| Not tried on real game tapes or copy-protected disks | all | medium | The ROM's own CSAVE output, spec-built SYSTEM tapes and `/CMD` files, and LDOS all load. No TRS-80 game collection has been through it yet |
| On-screen keyboard clicks unchecked in a browser | all | low | Layout and wiring are tested headless; clicking the caps has not been tried |
| Hardware pane shows the setting, not the live fit | all | low | When a disk insert fitted the drives, the Expansion Interface / Disk drives checkbox still shows the saved setting |

## Not emulated

- **Where the snow falls, to the dot.** The streaks use the documented 112 T-state line and one character per T-state, but the picture's offset from sync is a guess, so a streak can sit a few cells from the real one.
- **Model III video wait.** The `EC` bit 5 wait for blanking is not emulated, since nothing is contended.
- **Model III 50 Hz.** No source gives the line count, so the jumper is not modelled.
- **RS-232, the printer and the I/O bus.**
  - The Model III's UART reads `FF`, so the ROM treats it as not fitted.
  - The printer port reports a ready printer, and whatever is printed is dropped.
- **Disk doublers.** The Percom and Radio Shack doublers for the Model I are not emulated.
- **Level I BASIC, 250 baud tapes, the Model 4, the System-80 / Video Genie.** All are out of scope.
- **Power-on RAM contents.** Memory starts at zero rather than random.

## Faithful quirks

- **Lower case turns into symbols on a Model I.** Without the lowercase modification, video RAM drops bit 6, so a lower-case code reads back as a symbol: `61` (a) becomes `21` (!).
- **`[` shows as an up arrow on a Model I.** The character generator draws code `5B` as ↑, and Level II uses it for exponentiation.
- **Model I `/CMD` files aimed at `37xx` fail on a Model III.** ROM C overlays the Model I's `37E0` latch and FD1771 there, as on the real machine.
- **LDOS `DIR` pages after a screenful.** It waits for a key and eats the next typed line.

---

## Verification

| Reference | Result | Last checked |
| --- | --- | --- |
| [`tests/trs80/trs80-boot.test.ts`](../../tests/trs80/trs80-boot.test.ts). Level II asks `MEMORY SIZE?`, reaches `READY` and runs a typed PRINT | Pass | 2026-12-07 |
| [`tests/trs80/trs80-hardware.test.ts`](../../tests/trs80/trs80-hardware.test.ts). Keyboard row ORing, the seven-bit video RAM, block graphics, the MCM6670P glyphs, and the bus and port `FF` | Pass | 2026-12-07 |
| [`tests/trs80/trs80-cassette.test.ts`](../../tests/trs80/trs80-cassette.test.ts). 500-baud `.cas` codec. CSAVE to `.cas` and `.wav`, read back with CLOAD on the real ROM. A SYSTEM tape. The motor relay. `/CMD` and tokenised `.bas` loading. A snapshot round trip | Pass | 2026-12-07 |
| [`tests/trs80/trs80-disk.test.ts`](../../tests/trs80/trs80-disk.test.ts). JV1, JV3 and DMK; detection; the FD1771's address marks; the Expansion Interface latch and clock. LDOS 5.3.1 boots on the Model I, lists drive :0 and copies a file to :1. A snapshot with disks | Pass | 2026-12-07 |
| [`tests/trs80/trs80-model3.test.ts`](../../tests/trs80/trs80-model3.test.ts). `E0`/`E4`/`EC` and the NMI gate, density selection, and the 8-bit video and character banks. The 1500-baud codec. The ROM asks `Cass?`, sees 48 KB and takes 30 clock interrupts a second. CSAVE/CLOAD at both speeds. LDOS 5.3.1 boots from JV3, lists and copies. A snapshot | Pass | 2026-12-07 |
| [`tests/trs80/trs80-ldos-option.test.ts`](../../tests/trs80/trs80-ldos-option.test.ts). The LDOS option boots both models with a data disk in :1. A late-arriving system disk boots. Dropped disks go to the drive asked for | Pass | 2026-12-07 |
| [`tests/trs80/trs80-fit.test.ts`](../../tests/trs80/trs80-fit.test.ts). The RAM sizes, the Expansion Interface, the lowercase modification and 60 Hz pacing. The real ROM sizes memory under 4 KB | Pass | 2026-12-07 |
| [`tests/trs80/trs80-keyboard-layout.test.ts`](../../tests/trs80/trs80-keyboard-layout.test.ts). Every cap of both faces presses its matrix cell. The Model III ROM restarts on RESET with the program kept and types `!` with the right SHIFT | Pass | 2026-12-07 |
| [`tests/trs80/trs80-video-snow.test.ts`](../../tests/trs80/trs80-video-snow.test.ts). A Model I read or write of video RAM blanks the beam's cell on that scanline only, timed from Z80 cycle counts: T 63 is the last visible cell and T 64 is blanking, 32 columns blank a double cell, and Low accuracy and the Model III show none | Pass | 2026-12-07 |
| [`tests/trs80/trs80-chips.test.ts`](../../tests/trs80/trs80-chips.test.ts). `chip_state`: the sections each fit has; port `FF` decoded without reading it; the lowercase modification; the Expansion Interface latch's clock bit left set by a dump and cleared by a read of `37E0`, INTRQ by a status read; the FD1771 after its power-up RESTORE and the drive select; the Model III's `E0`, `E4`, `EC` and `F4`; its clock interrupt left latched by a dump until a read of `EC` | Pass | 2026-12-19 |
| [`tests/basic/trs80-basic-parser.test.ts`](../../tests/basic/trs80-basic-parser.test.ts). Listings and variables from memory the real ROM wrote, against its own LIST and PRINT | Pass | 2026-12-07 |
| Browser: LDOS option on the Model III | Boots with a data disk in :1 | 2026-12-07 |
