# Dragon 32

Dragon Data built the Dragon 32 in Wales around Motorola's 6809E, SAM and
6847 video chip. Choose **British Obscure → Dragon 32** or open
`?model=dragon32`. At the first `OK`, type `PRINT MEM` and press Enter.
With the stock ROM and a fresh workspace you should see **24871**.

<p align="center">
  <img src="../images/machines/dragon.png" alt="Dragon 32 BASIC at the OK prompt"><br>
  <img src="../images/machines/dragon-keyboard.png" alt="The Dragon 32 keyboard">
</p>

| | |
| --- | --- |
| **Manufacturer** | Dragon Data Ltd |
| **Released** | 1982 |
| **CPU** | Motorola MC6809E at 0.895 MHz, with SAM speed selection |
| **zx84 kind** | `dragon` in [src/machines/dragon/](../../src/machines/dragon/) |
| **Model ids** | `dragon32` |
| **Accuracy** | Bus-cycle CPU timing, scanline video and pulse-level tape |
| **Status** | UK PAL machine tested with Dragon BASIC 1.0, cassette software and a test cartridge |

## Models

| Model | Year | RAM | ROM | Video | Sound | Storage |
| --- | --- | --- | --- | --- | --- | --- |
| Dragon 32 (`dragon32`) | 1982 | 32 KiB | 16 KiB | PAL, 32 × 16 text, up to 256 × 192 graphics | 6-bit DAC and one-bit output | Cassette and cartridge |

### ROM sets

The default [Dragon 32 BASIC 1.0 image](https://github.com/Abdess/retrobios/blob/13c561888d4d0cc2f8e00e53fe91405cc09ab7f1/bios/Dragon/Dragon/d32.rom)
is fetched on demand. The standard `d32.rom` is 16,384 bytes with CRC32
`E3879310`. To use a different 16 KiB image, select the system ROM socket
explicitly. An unidentified `.rom` dropped on the machine goes to the
cartridge slot.

## Built-in hardware

| Part | Behaviour |
| --- | --- |
| MC6809E and MC6883 SAM | 32 KiB RAM at `$0000–$7FFF`, BASIC at `$8000–$BFFF`, cartridge at `$C000–$FEFF`. The top 32 bytes mirror the end of BASIC. |
| MC6847 | Text, semigraphics and bitmap modes. The PAL field has 312 lines with 192 active. |
| PIA 0 | Keyboard matrix, joystick buttons and comparator, multiplexer selection, horizontal and field sync. |
| PIA 1 | Cassette motor and signal, sound, video mode, RAM sense and cartridge interrupt. |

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

## Media formats

| Extension | Loading | Saving |
| --- | --- | --- |
| `.cas` | Mount, then type `CLOAD` for BASIC or `CLOADM` for machine code. Use `RUN` or `EXEC` respectively if the program returns to `OK`. | Type `CSAVE"DEMO"`, wait for `OK`, then export the recording from Save. |
| `.wav` | Mount the audio recording and use the same commands. | — |
| `.rom`, `.dgn` | Cartridge with automatic startup. The known system ROM is detected separately. | — |
| `.txt`, `.bas` | A plain text listing is typed through the keyboard. Include a final newline to enter the last line. | — |
| `.dragonstate` | Restore a native snapshot with the matching BASIC ROM. | Includes RAM, chips, cartridge and mounted tape with playback position. |

The Save menu also exports a PNG screenshot and the 32 KiB physical RAM.

## Emulation features

The ROM controls the cassette motor. Tape turbo accelerates the machine
while the tape runs. Turning turbo off lets you follow loading at normal
speed. The CAS reader restores short leaders on a checksummed, byte-aligned
opening name and data pair. WAV plays the supplied waveform.

## Tools and integration

- The debugger offers 6809 disassembly, breakpoints, stepping, beam timing,
  traces, a memory map and chip state. Inspecting memory leaves PIA IRQs pending.
- OCR reads the SAM's current text page. TEXT replaces recognised characters
  while keeping semigraphics visible. Bitmap graphics give no text.
- The BASIC panes and MCP tools `basic_listing` and `basic_vars` read program
  lines, numbers, strings and array dimensions directly from memory.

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
  assumes continuous horizontal sync and two 25-line extensions. Exact
  sync edges across board revisions and analogue sound levels still need
  comparison with physical hardware.

## Not emulated

DragonDOS, floppy drives, printers, banked cartridges and other Dragon
models are outside this configuration. There is no software catalogue.

## Faithful quirks

The banner says **16K BASIC INTERPRETER**. This is the ROM size. The machine
has 32 KiB of RAM. With the SAM's TY bit set, a write to the BASIC area can
copy the selected ROM byte to its lower RAM alias.

## Verification

| Check | Result |
| --- | --- |
| Browser | Cold boot, keyboard entry, clickable caps and the BASIC prompt. |
| MCP with `--model dragon32` | Typed and ran the example above, read the output with `ocr`, checked both BASIC tools, `chip_state` and `screenshot`. |
| [Dragon tests](../../tests/dragon.test.ts) | Memory, keyboard, interrupts, OCR, BASIC, joystick, DAC, cartridge and snapshot during a cassette load. The ROM tests use the MCP cache or `mcp/.cache/dragon/d32.rom`. |
| [Blockdown 1.0](https://www.6809.org.uk/blockdown/) | Loaded the author's CAS and WAV via `CLOADM` through the ROM. Reached the title screen and started play with Space. |
