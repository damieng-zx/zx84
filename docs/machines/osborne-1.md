# Osborne 1

The first portable computer to sell in numbers: a Z80, 64 KB, two floppy drives
and a 5-inch screen in a case the size of a sewing machine, sold with CP/M and a
shelf of software. zx84 emulates the machine as it left the factory with monitor
ROM 1.44, including the double-density disk board. The 80-column board is not
emulated yet.

It has no language in ROM. It starts CP/M from Osborne's system disk while drive
A is empty. To start one of your own disks, put it in drive A, reset, and press
RETURN at the `Insert disk` screen.

<p align="center">
  <img src="../images/machines/osborne-1.png" alt="The Osborne 1 asking for a disk at power-up"><br>
  <img src="../images/machines/osborne-1-keyboard.png" alt="The Osborne 1 keyboard, in the blue lid of its case">
</p>

| | |
| --- | --- |
| **Manufacturer** | Osborne Computer Corporation. Designed by Lee Felsenstein |
| **Released** | 1981 |
| **CPU** | Zilog Z80A at 3.9936 MHz (15.9744 MHz ÷ 4) |
| **zx84 kind** | `osborne`. Code: [`src/machines/osborne/`](../../src/machines/osborne/) |
| **Model ids** | `osborne1`. This is the MCP `model` target and the `?model=` value |
| **Accuracy** | Instruction-level Z80, with the wait states of RAM shared with the video added to each access. Frames are 256 T × 260 lines, exactly 60 Hz. The screen is drawn a line at a time |
| **Status** | Working. Boots CP/M from single- and double-density disks, and formats and copies them. Passes the memory, ROM and drive tests on Osborne's diagnostics disk |

**Legend:** ✅ supported · ◐ partial (see notes) · ✗ not emulated · — not applicable to this model

---

## Models

| Model | Year | RAM | ROM | Video | Sound | Storage | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Osborne 1 (`osborne1`) | 1981 | 64 KB, and a 16K × 1 chip for the dim attribute | 4 KB monitor | 52 × 24 characters of 8 × 10 dots, a window on a page of 128 × 32 | A bell | Two single-sided 40-track 5¼" drives: 100 KB single density, 200 KB double | |

### ROM sets

| Model | System ROM | Character generator | Source |
| --- | --- | --- | --- |
| `osborne1` | `osborne/osborne1-144.rom`, 4 KB, revision 1.44 | `osborne/osborne1-char.rom`, 2 KB | Hosted |

The CP/M option's system disk (`osborne/os1sysd.imd`) is hosted too. It is the
double-density CP/M 2.2 disk: Digital Research's own programs, and Osborne's
HELP, COPY, SETUP and XDIR.

Another monitor revision can be dropped on the ROM pane while an Osborne 1 is
running: 4 KB, or 6 KB with a character generator after it.

---

## Built-in hardware

| Part | Status | Notes |
| --- | --- | --- |
| Z80A CPU | ✅ | [`src/cores/z80.ts`](../../src/cores/z80.ts). Runs in IM 2, with the vector supplied by the board. An interrupt also switches the ROM in |
| Memory | ✅ | [`memory.ts`](../../src/machines/osborne/memory.ts). The ROM and the memory-mapped chips cover `0000`–`3FFF` until an `OUT` to port 1 puts RAM there. Port 2 puts the dim chip over `C000`–`FFFF` |
| Wait states | ✅ | [`waits.ts`](../../src/machines/osborne/waits.ts), from sheet 2 of the schematic. On average an opcode fetch from RAM waits 188 ns and any other access 375 ns, as the manual says |
| Video | ✅ | [`video.ts`](../../src/machines/osborne/video.ts). Block graphics at codes `00`–`1F`, underline from bit 7, and dim from the extra chip. The window scrolls both ways over the page |
| Keyboard | ✅ | [`keyboard.ts`](../../src/machines/osborne/keyboard.ts). An 8 × 8 matrix, with the number pad wired across the main keys. ALPHA LOCK is a latching switch |
| Bell | ✅ | One bit of the video PIA gates a 1,560 Hz tone made from the scan lines |
| Disk controller | ✅ | An FD1793, in the shared [`src/cores/wd179x.ts`](../../src/cores/wd179x.ts). Its READY input is tied high, so it never reports an empty drive. The index hole passes once every 200 ms |
| RESET button | ✅ | In the Hardware pane. An NMI: the ROM starts again and the memory survives |
| IEEE-488 / parallel port | ◐ | The PIA and its interrupt are there. Nothing can be plugged in |
| Serial / modem port | ◐ | The ACIA and its interrupt are there. Nothing can be plugged in |

---

## Peripherals

| Peripheral | Type | Status | Notes |
| --- | --- | --- | --- |
| CP/M | disk | ✅ | In the Hardware pane, on by default. Puts Osborne's system disk in drive A whenever that drive is empty, and presses RETURN at the start-up screen. The disk is not shown in the drives pane, and changes to it are lost when the page reloads, so keep files on a disk in B:. Needs the double-density board |
| Double density | disk | ✅ | Osborne's double-density board, fitted by default. Without it a disk holds 100 KB and double-density disks cannot be read. Applies at once |

---

## Media formats

| Extension | Kind | Device | Load | Save | Notes |
| --- | --- | --- | --- | --- | --- |
| `.imd` | disk | Drives A: and B: | ✅ | ✅ | ImageDisk, which most Osborne disks survive in. A sector that ImageDisk had to read again is listed last on its track, and goes back to its place here. Every disk is saved in this format, except those loaded from HFE |
| `.td0` | disk | Drives A: and B: | ✅ | ✗ | Teledisk |
| `.hfe`, `.scp` | disk | Drives A: and B: | ✅ | `.hfe` only | Bitstream and flux images |
| `.img`, `.dsk` | disk | Drives A: and B: | ✅ | ✗ | Bare sectors: 102,400 bytes for single density or 204,800 for double. A `.dsk` can also be a CPCEMU image |
| `.osbornestate` | snapshot | Machine | ✅ | ✅ | zx84's own save state. It holds the whole machine, its disks and the CRCs of its ROMs |
| `.zip` | archive | by contents | ✅ | — | |

**Save menu exports:** snapshot, screenshot (PNG), RAM dump. Each drive's disk is
saved from the drives pane, which can also make a blank disk.

---

## Emulation features

| Feature | Status | Notes |
| --- | --- | --- |
| Host keys | ✅ | Symbols are typed by character, whatever the host keyboard. Backspace is the left arrow, which CP/M rubs out with. With the host's Ctrl held, keys go by position. The host's Caps Lock works through the letters it types, and does not move ALPHA LOCK |
| Drive LEDs and floppy sound | ✅ | |
| Starting a disk | ✅ | The library presses RETURN at the start-up screen and types the program's command at the CP/M prompt |
| Disk turbo | ✅ | With tape turbo on, the machine runs flat out while a program starts and while a disk is read, unless a key is down |

---

## Tools and integration

| Tool | Status | Notes |
| --- | --- | --- |
| Debugger, trace, beam log | ✅ | The shared Z80 debug service |
| Screen OCR / TEXT overlay | ✅ | Read from video RAM ([`src/ocr/osborne.ts`](../../src/ocr/osborne.ts)). The MCP `ocr` tool reads the whole page with mode `128x32` |
| Software library | ✅ | 74 titles from disks on archive.org, each seen running in zx84. A disk with no CP/M of its own goes in drive B, and CP/M starts from the hidden disk in drive A |
| Machine-specific panes | ✅ | The keyboard, drawn from the service manual's drawing and photographs of the blue 1982 case, and the RESET button |
| MCP tools | ✅ | The generic tools. `chip_state` dumps `video` (the window, the bell and the banks) and `fdc`. The ROMs go in `mcp/.cache/osborne/` |

---

## Known issues

| Issue | Severity | Notes |
| --- | --- | --- |
| The bell has not been listened to | low | Its pitch and length were measured from the sound output |
| The dim level is an estimate | low | The schematic mixes it through resistors to a level it does not state |

## Not emulated

- **SCREEN-PAC,** the 80- and 104-column board. Its register reads as not fitted.
- **Printers, IEEE-488 devices and modems.** What is sent to them is lost.
- **The Osborne Executive.** It is a different machine.
- **Head movement and rotation delays.** Disk transfers do not wait for the sector to come round.

## Faithful quirks

- **An empty drive does not say so.** READY is tied high, so software waits or gives up by itself.
- **Lines longer than the screen run off its right edge.** The page is 128 columns wide. CTRL with an arrow key slides the text the way the arrow points, eight columns or rows at a time, and the page wraps round.

---

## Verification

| Reference | Result | Last checked |
| --- | --- | --- |
| Osborne's diagnostics disk, version X2.04. ROM, refresh, galpat, v-bar and moving-diagonal memory tests | No errors | 2026-12-30 |
| The same disk's two-cycle drive test: format, seek, write and read, in both densities | No errors | 2026-12-30 |
| The same disk's drive timer, which times the index hole with a software loop | 199.69 ms a turn, where 300 rpm is 200 ms | 2026-12-30 |
| The same disk's confidence test | Stops at the serial test, which wants something in the serial port | 2026-12-30 |
| [`tests/osborne/osborne-hardware.test.ts`](../../tests/osborne/osborne-hardware.test.ts). Banks, wait states, RESET, the keyboard, video, interrupts and disk wiring, against the manual and schematic | Pass | 2026-12-30 |
| [`tests/osborne/osborne-boot.test.ts`](../../tests/osborne/osborne-boot.test.ts). CP/M boots in both densities, copies files and formats disks. A snapshot taken while a disk is being read carries on identically | Pass | 2026-12-30 |
| [`tests/osborne/osborne-start.test.ts`](../../tests/osborne/osborne-start.test.ts). Starting a disk from either drive, disk turbo, and sectors back in order | Pass | 2027-01-01 |
| [`tests/osborne/osborne-keyboard-face.test.ts`](../../tests/osborne/osborne-keyboard-face.test.ts). Every cap of the on-screen keyboard presses its cell | Pass | 2026-12-30 |
