# Plan: Osborne 1

Status: **phases 1 to 3 built** (2026-12-30). Phase 4
is to do. What is emulated is described in
[`docs/machines/osborne-1.md`](../machines/osborne-1.md).

One machine kind, `osborne`, with one model id, `osborne1`. It is a Z80 CP/M
portable: 64K, two single-sided 5¼" drives, and a 5" screen showing 52×24
characters of a 128×32 page. There is no BASIC in ROM, no cassette and no sound
chip. Without a disk it only shows its sign-on screen.

**The main risk has been tested.** A throwaway harness ran the real ROMs on our
existing Z80, `M6820` and `WD179x` cores. All 11 local disks started on all
three ROMs (1.4, 1.43, 1.44): CP/M, WordStar, MBASIC, dBase II, the Osborne
HELP program and the factory diagnostics. That needed two fixes to `wd179x.ts`,
described in section 2. The harness was not kept.

Sources:

- *Osborne 1 Technical Manual* (2F00153-01, 1982), with full schematics and
  the ROM and BIOS listings. This is the main source. "Sheet N" below is a sheet
  of its main logic schematic, 1A10063 rev B.
- *Field Service Manual* (1983) and *SCREEN-PAC User's Guide* (1982).
- A disassembly of the 1.43 ROM. Addresses in brackets are in that ROM.
- MAME's `osborne1.cpp`, read as documentation only. Facts that rest on it alone
  are marked *(emu)*.

---

## 1. The machine

| | |
| --- | --- |
| CPU | Z80A at 3.9936 MHz (15.9744 MHz ÷ 4) |
| Frame | 260 lines of 64 µs, 240 visible: 256 T a line, 66,560 T a frame, exactly 60 Hz |
| ROM | 4K monitor (UD11) and 2K character generator (UA15) |
| RAM | 64K, plus one more 16K×1 chip for the "dim" attribute |
| Text | 52×24 window on 128×32 at `F000–FFFF`; 8×10 cells, so 416×240 pixels |
| Disk | FD1793 / MB8877; FM as sold, MFM with the double-density option |
| Other chips | two 6821 PIAs (video, IEEE-488), one 6850 ACIA (serial, modem) |
| Sound | a bell, gated by one PIA bit |
| Interrupts | 60 Hz vertical blank through the video PIA, IM 2 |

### Banks

Any `OUT` sets the banks. Only A0 and A1 are decoded and the data is ignored
(sheet 3).

| Port (A1–A0) | Effect |
| --- | --- |
| 0 | ROM mode: ROM and I/O at `0000–3FFF`, RAM above |
| 1 | RAM mode: 64K RAM |
| 2 | BIT 9 on: the dim chip replaces RAM at the top |
| 3 | BIT 9 off |

- ROM mode is also set by reset, by an interrupt acknowledge and by NMI. The
  flip-flops take effect on the M1 after the acknowledge, so the pushes happen in
  the old mode and the handler's first opcode comes from ROM. Setting ROM mode
  straight after `cpu.interruptWithVector()` or `cpu.nmi()` returns gives the
  same result.
- In ROM mode, `0000–1FFF` reads the 4K ROM twice, and writes below `4000` are
  lost.
- BIT 9: on sheet 4 it swaps the column strobe of the whole top 16K, so
  `C000–FFFF` goes to the dim chip. The manual's map and MAME show only
  `F000–FFFF`. Follow the schematic. The ROM never touches `C000–EFFF` with BIT 9
  on, so no software seen so far can tell.
- The dim chip is one bit wide, at D7; the other bits read 1. A stored 1 is
  normal brightness and 0 is dim (the signal is `DIM*`).

### Memory-mapped I/O (ROM mode, `2000–3FFF`)

| Address | Device | Decode *(emu)* |
| --- | --- | --- |
| `2100–2103` | disk controller | A11=0, A8=1 |
| `2201–2280` | keyboard rows, one address bit per row | A11=0, A9=1 |
| `2400` | SCREEN-PAC, if fitted | A11=0, A10=1 |
| `2900–2903` | IEEE-488 PIA | A11=1, A8=1 |
| `2A00–2A01` | ACIA | A11=1, A9=1 |
| `2C00–2C03` | video PIA | A11=1, A10=1 |

The decode is loose: one address can select several devices, and their outputs
AND together on the bus. Check it against sheet 8 while building.

### Video PIA (`2C00`, sheet 5)

| Pins | Use |
| --- | --- |
| PA7–PA1 | horizontal scroll: the column counter's preload |
| PA0 | `DDEN*`: 1 = single density, 0 = double |
| PB4–PB0 | vertical scroll: the first row, latched at the top of the frame |
| PB5 | bell |
| PB6, PB7 | select drive A, drive B |
| CA1 | vertical blank; the rising edge is the 60 Hz interrupt |
| CA2 | modem ring |

- **First visible column = ((PA >> 1) + 11) mod 128.** The counter loads at the
  start of a 12-character blanking period. The ROM writes `EA` for column 0,
  which agrees.
- Bit 7 of a character is **underline**, drawn as a full row 9. It is not
  inverse video. The cursor is an underline too.
- The character generator address is `(line << 7) | code`; rows 10–15 are
  unused. Codes `00–1F` are block graphics.
- The bell is PB5 AND scan-line bit 2: high for 4 lines in every 10, which is
  1,560 Hz.

### Keyboard

Reads are active low, and several address bits set together combine their rows;
the ROM reads `22FF` to ask "any key?" (0786). The ROM does the debouncing,
rollover and repeat.

| Row | Address | D0 → D7 |
| --- | --- | --- |
| 0 | `2201` | `ESC` `TAB` `CTRL` – `SHIFT` `RETURN` `'` `[` |
| 1 | `2202` | `1 2 3 4 5 6 7 8` |
| 2 | `2204` | `Q W E R T Y U I` |
| 3 | `2208` | `A S D F G H J K` |
| 4 | `2210` | `Z X C V B N M ,` |
| 5 | `2220` | `↑` `←` `0` `SPACE` `.` `P` `O` `9` |
| 6 | `2240` | `→` `↓` `-` `/` `;` `\` `L` `=` |
| 7 | `2280` | D3 only: `ALPHA LOCK` |

There are 69 keys. The number pad and its ENTER are wired in parallel with the
main keys, so software cannot tell them apart.

### Interrupts and RESET

The Z80 runs in IM 2 with I = `EF`. The board puts the vector on the bus
(sheet 1):

| Vector | Source |
| --- | --- |
| `F0` | IEEE-488 PIA (highest priority) |
| `F8` | video PIA, the 60 Hz tick |
| `FC` | ACIA |

The front-panel RESET button is an **NMI**, not a reset: it enters the ROM at
`0066` and memory survives. Only power-on resets the CPU and the PIAs.

### Disk

- INTRQ is not wired and DRQ only has a pull-up, so the ROM polls the status
  register for everything.
- READY is tied high: status bit 7 always reads 0, even with an empty drive.
- The side output goes to the cable but the drives have one head.
- The original board has no double density; the option is a small extra board.

| Format | Layout | Size |
| --- | --- | --- |
| Osborne SD | 40 tracks, 10 × 256 bytes, FM, sectors from 1 | 100K |
| Osborne DD | 40 tracks, 5 × 1024 bytes, MFM, sectors from 1 | 200K |

With double density the BIOS also reads IBM PC (8 × 512), Xerox 820
(18 × 128, single density) and DEC (9 × 512) disks.

### Timing

The manual gives the wait times: none from ROM; from RAM, 188 ns on the first
M1, none on the M1s that follow it, and 375 ns on other accesses. CPU and video
share RAM in fixed slots of a 1 µs character. The Z80 core's `m1WaitStates`
cannot express this, because it applies to every M1 and to nothing else.

---

## 2. What already exists

| Need | Existing code | Reusable as is? |
| --- | --- | --- |
| Z80, debugger, trace | `src/cores/z80.ts`, `src/debug/z80/` | ✅ IM 2 vectors and NMI work |
| Machine base | `src/machines/shared/z80-machine-base.ts` | ✅ |
| Both PIAs | `src/cores/m6820.ts` | ✅ |
| Serial | `src/cores/mc6850.ts` | ✅ expected, not tried |
| Disk controller | `src/cores/wd179x.ts` | ◐ three changes, below |
| Disk model, drive sound, state | `disk-image.ts`, `floppy-sound.ts`, `disk-state.ts` | ✅ FM/MFM is tagged per track |
| `.td0` disks | `src/media/floppy/td0.ts` | ✅ |
| **`.imd` disks** | none | ✗ new codec; every local Osborne disk is IMD |
| Nearest machine to copy the shape of | `src/machines/trs80/` | — text screen, matrix, polled FDC |

### Changes to `wd179x.ts`

With neither of the first two, no disk boots. Each was also tried alone (ROM 1.43,
the utilities disk), and the boot still ended in `BOOT ERROR`.

1. **A multi-sector command that runs off the end must stay BUSY.** The ROM
   reads a whole track with one `90` command, counts the bytes, then sends Force
   Interrupt while the chip looks for the next sector. The core ends the command
   at once with RECORD NOT FOUND. A real chip searches for five revolutions
   first.
2. **Force Interrupt must keep the other status bits when it stops a running
   command.** The data sheet says only BUSY is cleared. The core always loads
   Type I status, and the TRACK 0 bit then looks like an error to the ROM
   (0D9C).
3. **A status bit 7 mode for a READY input tied high.** The three modes there now
   are motor on, not ready and head load.

The existing `pulseBusy` option must be on: the ROM waits for BUSY to go *on*
after each command (0E65).

Change 2 affects every machine with this chip, so the whole disk test suite has
to pass, and it needs its own tests written from the data sheet. Change 1
should be limited to polled hosts.

---

## 3. Phases

Each phase ends with `pnpm exec tsc --noEmit`, `pnpm exec vitest run` and
`pnpm run depcheck` green, and with a check through the MCP server.

### Phase 1: shared disk work (done)

Worth its own PR, since it touches shared code and is useful without the
Osborne.

- `src/media/floppy/imd.ts`: read and write ImageDisk files. It covers all nine
  sector record types, the optional cylinder and head maps, and the six modes
  (0–2 FM, 3–5 MFM). Deleted-data and CRC-error records become the status bits
  `td0.ts` already uses.
- `imd` in `sniffDiskContainer`, so other machines can take it up later.
- The three `wd179x.ts` changes.
- **Done when:** a hand-built IMD of every record type decodes correctly and
  survives a round trip, the new controller tests pass, and no other machine's
  disk test changes.

### Phase 2: boots CP/M (done)

- `src/machines/osborne/`: `constants.ts`, `memory.ts` (banks and dim chip),
  `io.ts` (ports and the `2000–3FFF` decode), `video.ts`, `keyboard.ts`,
  `osborne-machine.ts`, `descriptor.ts` and `services/`.
- Two drives, A and B. Disks as `.imd`, `.td0`, `.hfe`, `.scp`, and raw
  `.img`/`.dsk` told apart by size (102,400 or 204,800 bytes).
- Registration in `machine.ts`, `models.ts`, `registry.ts` and `model-menu.ts`.
- ROM 1.44 (`3a10082-00rev-e.ud11`) and character ROM `7a3007-00.ud15`.
- **Tests, from the manual and schematics:**
  - `PA = EA` shows column 0 first, and scrolling wraps at 128 columns and 32 rows;
  - the interrupt vector for each source, alone and together;
  - an interrupt from RAM mode runs its handler from ROM but pushes to RAM;
  - keyboard rows combine, and an idle read is `FF`;
  - the dim chip reads back `7F` or `FF`;
  - status bit 7 stays 0 with no disk.
- **Done when:** all 11 disks boot, `DIR` lists, a file saved to drive B reads
  back after a restart, and the system disk's own COPY program formats a blank
  disk in both densities. Formatting was not tried in the harness.
- **Result:** all of that works, on ROM 1.44, with one exception. `OS1NUEVO`
  shows its banner and then restarts for ever, as it would on a real machine: in
  the image, the text `AUTOST` is written over CP/M's own code (track 0, sector
  1, offset 144), where a stock disk has the routine that prints a character.
  The diagnostics disk's ROM, refresh, galpat and v-bar tests report no errors;
  its other tests are left for phase 3.
- Brought forward from phase 3 because they were small: the bell, per-line
  scrolling, the text reader for the visible window, the chip dump and the
  memory map. The bell has not been listened to.

### Phase 3: complete machine

- RESET as an NMI, and listening to the bell.
- RAM wait states, in the read and write hooks, behind `accurateTiming`. Derive
  the slots from sheet 2 and check them against the manual's 188 and 375 ns.
- OCR of the full 128 columns, as well as the visible 52.
- `.osbornestate` snapshots.
- Double density as a Peripherals switch, on by default. When off, MFM tracks
  are not readable.
- The on-screen keyboard, measured from photographs, with the number pad.
- The machine sheet, its two pictures and the README row.
- **Done when:** the factory diagnostics disk (`OS1DIAS`) passes its memory, ROM
  and drive tests, and the bell, keyboard and screen have been checked in the
  running app.
- **Result:** built, and the diagnostics disk's memory, ROM and drive tests report
  no errors, the drives in both densities. Its confidence test stops at the serial
  test, which wants something in the serial port. The screen and
  the on-screen keyboard were checked in the running app. The bell was measured
  (1,560 Hz for half a second) but not listened to.
- The wait states are always on. They are a small table looked up by clock phase,
  so there was nothing to gain by putting them behind `accurateTiming`.
- The diagnostics' drive timer found one fault: the index hole came round every
  56 ms, not 200. It is now timed from the Z80's clock on this machine.

### Phase 4: SCREEN-PAC and printing

- **SCREEN-PAC**, Osborne's own 80/104-column board, in the Peripherals pane.
  - It is one register at `2400`: bit 0 doubles the resolution to 104 columns
    (832×240), and bit 1 moves the start column to centre 80 columns *(emu)*.
  - Reading `2400` gives bit 2 low when it is fitted.
  - In the wide modes it scrolls in steps of 32 columns.
  - `OS1XUTLS` is its utilities disk. Its BIOS already writes `2400` at boot.
- **Printer output** captured as text, from the serial port or from the IEEE-488
  port used as a Centronics port.
- **Done when:** SETUP on `OS1XUTLS` switches between 52, 80 and 104 columns, and
  `PIP LST:=file` produces the file's text.

### Not planned

- **Osborne Executive.** A different machine: 128K, an 80-column screen, CP/M Plus
  and a different video system. We have its ROM and reference guide but no disks.
- **Nuevo 80-column board.** A third-party board with a 6545, its own ROM (1.51)
  that we do not have, and no published schematic. The `OS1NUEVO` disk boots to
  its banner without it.
- IEEE-488 devices, the modem, and MBASIC listings (BASIC is a CP/M program here,
  not part of the machine).

---

## 4. Decisions needed

1. **ROM hosting.** Done (2026-12-30): the two ROMs are on R2 as
   `roms/osborne/osborne1-144.rom` and `roms/osborne/osborne1-char.rom`.
2. **A system disk.** Done (2026-12-30): `OS1SYSD` is on R2 as
   `roms/osborne/os1sysd.imd`, and the Hardware pane's CP/M option starts it while
   drive A is empty.
3. **ROM revision.** *Recommended: 1.44 only.* It is the last one and boots every
   disk we have. 1.4 and 1.43 can still be loaded by hand.

## 5. Still open

- **Picture shape.** The manual gives the tube's image as 3.55 × 2.63 inches,
  which makes a pixel 0.78 as wide as it is high. Compare with photographs.
- **Dim level.** The resistors on sheet 5 set the grey; work it out or measure a
  photograph.
- **Older software.** Only 1.4x ROM dumps are known; 1.2 and 1.3 are not in MAME
  either. Software that jumps into an older ROM cannot be checked.
