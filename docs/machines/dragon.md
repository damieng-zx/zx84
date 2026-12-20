# Dragon 32 and Dragon 64

Dragon Data built the Dragon 32 in Wales around Motorola's 6809E, SAM and
6847 video chip. Choose either Dragon in **British Obscure** or open
`?model=dragon32` or `?model=dragon64`. At the first `OK`, type `PRINT MEM` and press Enter.
With the stock ROM and a fresh workspace you should see **24871**.

<p align="center">
  <img src="../images/machines/dragon.png" alt="Dragon 32 BASIC at the OK prompt"><br>
  <img src="../images/machines/dragon-keyboard.png" alt="The Dragon 32 keyboard">
</p>

| | |
| --- | --- |
| **Manufacturer** | Dragon Data Ltd |
| **Released** | 1982 (Dragon 32), 1983 (Dragon 64) |
| **CPU** | Motorola MC6809E at 0.895 MHz, with SAM speed selection |
| **zx84 kind** | `dragon` in [src/machines/dragon/](../../src/machines/dragon/) |
| **Model ids** | `dragon32`, `dragon64` |
| **Accuracy** | Bus-cycle CPU timing, scanline video and pulse-level tape |
| **Status** | PAL and NTSC tested with Dragon BASIC 1.0. PAL also tested with DragonDOS 1.0, cassette software and a test cartridge. |

## Models

| Model | Year | RAM | ROM | Video | Sound | Storage |
| --- | --- | --- | --- | --- | --- | --- |
| Dragon 32 (`dragon32`) | 1982 | 32 KiB | 16 KiB | PAL or NTSC, 32 × 16 text, up to 256 × 192 graphics | 6-bit DAC and one-bit output | Cassette, cartridge and optional disk drives |
| Dragon 64 (`dragon64`) | 1983 | 64 KiB | 2 × 16 KiB | PAL or NTSC, 32 × 16 text, up to 256 × 192 graphics | 6-bit DAC and one-bit output | Cassette, cartridge and optional disk drives |

### Choosing PAL or NTSC

In **Hardware → British Obscure**, select the PAL or NTSC flag beside
either Dragon. PAL is the default. Switching standards starts a fresh
machine with the same BASIC ROMs. Choose the matching standard before
opening a `.dragonstate` snapshot. Older snapshots use PAL.

[NTSC timing](https://www.6809.org.uk/dragon/hardware.shtml) runs the
video chip continuously for 262 lines per field, about 60 fields per
second. PAL adds 50 lines and runs at about 50 fields per second.
The CPU clock and cassette rate stay the same. Software that counts
field interrupts will run faster on NTSC.

On NTSC, **Display** lets you select red first (default), blue first or
no artefacts. The first two approximate the composite colours produced
by alternating pixels in buff-on-black PMODE 4. Swap phases if the
colours look reversed. This setting is independent of the CoCo.

### Using 64K BASIC

The Dragon 64 starts in Dragon 32 compatibility mode. With DragonDOS
off and no cartridge inserted, enter `EXEC 48000` at a fresh `OK` prompt.
The second interpreter copies itself into upper RAM. Look for the 1983
banner and a blue cursor. `PRINT MEM` now shows **41241** free bytes.
Save your work before switching modes. A warm reset keeps the RAM
interpreter and program. Start a fresh machine to return to the original
mode. See the [Dragon 64 Supplement](https://dragondata.co.uk/Publications/BASIC-MAN/DD_D64_Supplement.pdf#page=5)
and [Inside the Dragon, appendix 5](https://www.dragondata.co.uk/Publications/InsideTheDragon.pdf#page=346).

Use DragonDOS 1.0 in compatibility mode. The RAM interpreter occupies
the cartridge address range in 64K mode.

### ROM sets

The default [Dragon 32 BASIC 1.0 image](https://github.com/Abdess/retrobios/blob/13c561888d4d0cc2f8e00e53fe91405cc09ab7f1/bios/Dragon/Dragon/d32.rom)
is fetched on demand. The standard `d32.rom` is 16,384 bytes with CRC32
`E3879310`. To use a different 16 KiB image, select the system ROM socket
explicitly. An unidentified `.rom` dropped on the machine goes to the
cartridge slot.

The [Dragon 64 archive](https://github.com/Abdess/retrobios/blob/13c561888d4d0cc2f8e00e53fe91405cc09ab7f1/bios/Dragon/Dragon/dragon64.zip)
supplies two chips. A custom system image must contain both 16 KiB
halves in order, `d64_1.rom` (CRC32 `60A4634C`) followed by `d64_2.rom`
(CRC32 `17893A42`). The disk ROM is loaded separately.

## Built-in hardware

| Part | Behaviour |
| --- | --- |
| MC6809E and MC6883 SAM | At power-on, 32 KiB RAM at `$0000–$7FFF`, BASIC at `$8000–$BFFF`, cartridge at `$C000–$FEFF`. The top 32 bytes mirror the end of BASIC. |
| MC6847 | Text, semigraphics and bitmap modes. PAL has 312 lines per field and NTSC has 262. Both have 192 active lines. |
| PIA 0 | Keyboard matrix, joystick buttons and comparator, multiplexer selection, horizontal and field sync. |
| PIA 1 | Cassette motor and signal, sound, video mode, RAM sense and cartridge interrupt. |
| Dragon 64 RAM and ROM | [PIA 1 PB2](https://dragon32.info/info/memmap.html) selects the BASIC chip. SAM P1 pages upper RAM into the lower half in ROM mode. TY maps RAM through `$FEFF`, leaving I/O and vectors accessible. |
| Dragon 64 R6551 | Serial registers at `$FF04–$FF07`, internal baud rates, byte timing and interrupts. |

The [common circuitry](../../src/machines/shared/sam/) also runs the Tandy
Color Computer. The Dragon has its own memory decode, field timing,
[printed keyboard and matrix](https://worldofdragon.org/index.php?title=Keyboard)
and [BASIC dictionary](https://archive.worldofdragon.org/index.php?title=Tokens).

## Peripherals

- The right joystick is player one. `JOYSTK(0)` and `JOYSTK(1)` read its X
  and Y axes. The left joystick uses 2 and 3. Both have a fire button.
- The cartridge port accepts plain ROMs up to 16 KiB. Inserting or removing
  a cartridge power-cycles the machine and clears RAM.
- Escape or Pause presses BREAK. Home presses CLEAR. Backspace presses the
  left arrow. The on-screen keyboard also works with a pointer.

### PC-Dragon snapshots

Open a `.pak` file or its ZIP on either Dragon to resume a 32K program.
Eject any cartridge first. The loader accepts plain and run-length encoded
PC-Dragon files. It restores RAM, the 6809, display and keyboard state.
The format omits some PIA settings and exact raster timing, so these
are reconstructed. Use `.dragonstate` to save subsequent progress.

### DragonDOS 1.0

Enable **Peripherals → DragonDOS 1.0**. The emulator fetches the
[8 KiB controller ROM](https://github.com/Abdess/retrobios/blob/13c561888d4d0cc2f8e00e53fe91405cc09ab7f1/bios/Dragon/Dragon/ddos10.rom)
on first use (CRC32 `B44536F6`). It takes the cartridge slot and restarts
the Dragon. Save any work in RAM before switching it on or off.

1. In **Drives**, choose **New disk → VDK image → Blank 180K SS/40T (DragonDOS)**
   on drive 1. At `OK`, enter `DIR`. A fresh disk has **175104 FREE BYTES**.
2. Enter `10 PRINT "DRAGON"`, then `SAVE"TEST"` and `DIR`. The file
   appears as `TEST.BAS` and takes one 256-byte sector.
3. Use the drive's Save button to download the changed VDK. Mount it
   in drive 2 and type `DIR 2`, `DRIVE 2`, `LOAD"TEST"` and `RUN`.

To try an alternate 8 KiB DragonDOS-compatible controller ROM, enable
DragonDOS first, then use **Load** to open the `.dgn` file. This restarts
the machine and keeps the mounted disks. Removing the controller clears
the override. Reload that same ROM before restoring a snapshot made
with it. Delta and Cumana disk controllers are unsupported.

The unformatted blank needs `DSKINIT` on the selected drive. **This erases
the disk.** Use the drive options to change the number of drives (1–4)
or switch on write protection.

The [disk cartridge](https://www.kernelcrash.com/blog/emulating-roms-and-floppy-disks-on-the-dragon-32/2021/09/26/)
maps its WD2797 at `$FF40–$FF43` and the drive latch at `$FF48`. The data
request reaches PIA 1 through CART. The latch gates command completion
onto NMI. The timing model spaces bytes at double density. It does not
simulate rotational latency or write precompensation.

## Media formats

| Extension | Loading | Saving |
| --- | --- | --- |
| `.vdk`, `.dsk`, `.dmk` | Fit DragonDOS and load an uncompressed [VDK](https://archive.worldofdragon.org/index.php?title=Tape%5CDisk_Preservation), JVC sector dump or DMK. | Standard 18 × 256-byte tracks export as VDK. Nonstandard layouts use JVC or extended DSK. |
| `.cas` | Mount, then type `CLOAD` for BASIC or `CLOADM` for machine code. Use `RUN` or `EXEC` respectively if the program returns to `OK`. | Type `CSAVE"DEMO"`, wait for `OK`, then export the recording from Save. |
| `.wav` | Mount the audio recording and use the same commands. | — |
| `.rom`, `.dgn` | Raw cartridge, headered DGN or compatible DGN disk ROM. Known system ROMs are detected separately. | — |
| `.txt`, `.bas` | A plain text listing is typed through the keyboard. Include a final newline to enter the last line. | — |
| `.pak` | PC-Dragon 32K snapshot, plain or compressed. | — |
| `.dragonstate` | Restore a native snapshot with the same model, TV standard and DragonDOS setting. | Includes RAM, chips, cartridge, mounted disks and tape with playback position. |

The Save menu also exports a PNG screenshot and all physical RAM (32 or 64 KiB).

## Emulation features

The ROM controls the cassette motor. Tape turbo accelerates the machine
while the tape runs. Turning turbo off lets you follow loading at normal
speed. The CAS reader restores leader tones between gapped blocks, at
file boundaries and when a multi-stage loader starts the motor twice.
It recognises extended name records, bit-shifted headers and the custom
`$87` and `$2A` block sequences. It preserves loader code and recorded
checksums. WAV plays the supplied waveform.

Some tapes need a different graphics allocation before loading. A large
BASIC program may need fewer than the usual four pages. A machine-code
loader that puts a picture below BASIC may need more. When the CAS
records indicate either case, the mount message includes `PCLEAR n`.
At the fresh, empty BASIC startup prompt the emulator types the command
for you. Wait for `OK` before typing `CLOAD` or `CLOADM`.

If you've started typing, have a program or variables in memory, or
have DragonDOS fitted, the message only suggests the command. Save
your work first because `PCLEAR` clears variables. The check uses the
available memory in the current BASIC mode. An oversized program may
already fit in Dragon 64 native mode (`EXEC 48000`).

## Tools and integration

- The debugger offers 6809 disassembly, breakpoints, stepping, beam timing,
  traces, a memory map and chip state. Inspecting memory leaves PIA IRQs pending.
- OCR reads the SAM's current text page. TEXT replaces recognised characters
  while keeping semigraphics visible. Bitmap graphics give no text.
- The BASIC panes and MCP tools `basic_listing` and `basic_vars` read program
  lines, numbers, strings and array dimensions directly from memory.

For MCP, call `model` with `{"target":"dragon32","dragonDos":true}`.
For the Dragon 64 use `{"target":"dragon64"}` and `chip_state` with `acia` for serial status.
Use `load` with drive A through D for DragonDOS drives 1 through 4.
Use `chip_state` with `fdc` to inspect the WD2797 and drive latch.

Try pasting this into BASIC, then inspect the listing and variables.
The screen should show `42`, with `A` equal to 42, `B$` holding `DRAGON`
and a two-dimensional array `C`.

```basic
10 LET A=6*7:PRINT A
20 B$="DRAGON":DIM C(2,3)
RUN
```

## Known issues

- Custom lettering assembled from strips in extended semigraphics can
  give incomplete OCR. TEXT keeps the original pixels for approximate matches.
- The [PAL timing model](https://www.6809.org.uk/dragon/hardware.shtml)
  uses two 25-line extensions. Horizontal sync continues on the Dragon 32
  and pauses on the Dragon 64. Exact
  sync edges across board revisions and analogue sound levels still need
  comparison with physical hardware.

## Not emulated

The serial port has no host connection or external clock. Printers and
banked cartridges are unsupported. There is no software catalogue.

## Faithful quirks

The banner says **16K BASIC INTERPRETER**. This is the ROM size. On the
Dragon 32 with the SAM's TY bit set, a write to the BASIC area can
copy the selected ROM byte to its lower RAM alias.

## Verification

| Check | Result |
| --- | --- |
| Browser | Cold boot, keyboard entry, clickable caps and the BASIC prompt. |
| MCP with `--model dragon32` | Typed and ran the example above, read the output with `ocr`, checked both BASIC tools, `chip_state` and `screenshot`. |
| [Dragon NTSC tests](../../tests/dragon-ntsc.test.ts) | Field and sync timing, PMODE 4 colour phases and snapshot compatibility on both models. |
| [Dragon media tests](../../tests/dragon-media.test.ts) | PAK register and screen restoration, compressed runs, malformed input, DGN mapping and compact tapes. |
| [Dragon 64 tests](../../tests/dragon64.test.ts) | ROM selection, SAM paging, PAL sync, serial timing, snapshots, both BASIC modes, large arrays, warm reset and DragonDOS. Firmware tests use the MCP cache. |
| [DragonDOS tests](../../tests/dragondos.test.ts) | Formatted a scratch disk using the ROM, saved and reloaded a program across a cold boot and verified a write-protected snapshot. The ROM tests use the MCP cache. |
| [Dragon tests](../../tests/dragon.test.ts) | Memory, keyboard, interrupts, OCR, BASIC, joystick, DAC, cartridge and snapshot during a cassette load. The ROM tests use the MCP cache or `mcp/.cache/dragon/d32.rom`. |
| [Blockdown 1.0](https://www.6809.org.uk/blockdown/) | Loaded the author's CAS and WAV via `CLOADM` through the ROM. Also ran the DSK with DragonDOS using `RUN"BLOCKD.BIN"`. Reached the title screen and started play with Space. |
