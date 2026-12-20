# SAM Coupé

ZX84 runs the MGT 3.0 ROM on a 6 MHz Z80 with either 256 or 512 KiB of RAM.
This first milestone covers interactive SAM BASIC.

<p align="center">
  <img src="../images/machines/sam-coupe.png" alt="SAM Coupé colour bars and 512K startup message">
</p>

## Start BASIC

1. In **Hardware → British Obscure**, select **SAM Coupé 256K** or **SAM Coupé 512K**.
   The URL options are `?model=sam-coupe-256` and `?model=sam-coupe-512`.
2. Wait for the RAM check to finish. The colour bars show the installed memory at the bottom.
3. Press and release **Space** to dismiss the bars. The ROM consumes this first key.
4. Type `PRINT 2+2` and press **Enter**. Look for `4` at the top and `0 OK` near the bottom.

## Keyboard

The ROM scans the keyboard matrix and handles repeat. Use the host keyboard
for letters, numbers, arithmetic operators and double quotes.

| Host | SAM |
| --- | --- |
| Enter, Backspace | Return, Delete |
| Arrow keys | Cursor keys |
| Shift, Alt, Ctrl | Shift, Symbol, Control |
| Insert, Home | Edit, Inv |
| Numeric keypad 0–9 | F0–F9 |
| Pause | BREAK (NMI) |

The browser reserves the top-row function keys. Keyboard support currently
covers common BASIC input. Some symbol chords and the clickable keyboard
remain to be implemented.

## Hardware and limits

| Component | Current behavior |
| --- | --- |
| CPU and memory | Z80B at 6 MHz, four 16 KiB slots, two ROM halves, 16 or 32 RAM pages, slot A write protection |
| SAM ASIC | 312 lines of 384 T-states, frame and line interrupts, CLUT and border changes, display fetches from physical RAM |
| Display | Mode 4 startup and BASIC tested. Modes 1–3 have initial rendering paths. The full frame contains 624 × 288 dots at half-width pixel aspect |
| Sound | One-bit speaker via the BORDER register. SAA1099 synthesis is pending |
| Debugging | Z80 register access, tracing, memory map, beam stops, RAM export and screenshots |
| Peripherals | Disk, tape, MIDI, mouse, joystick, expansion RAM and snapshot support are pending |

Memory wait phases, mode 1 slowdown, LINE pulse width, pen counters and
mid-scanline effects are provisional. Booting BASIC establishes firmware
compatibility for this path. Raster accuracy still needs hardware measurements.

## ROM and verification

Both models use one [32 KiB MGT 3.0 image](https://zx84files.bitsparse.com/roms/mgt/sam30-plc.rom)
from the [World of SAM ROM archive](https://www.worldofsam.org/products/rom)
(`SAM30-PLC.zip`, [distribution permission](https://www.worldofsam.org/index.php/copyrights/sam-coupe-rom-images)).
The SHA-1 is `58186fd34a8b9c1929913e2b1d7dc4efa507c160`.
The ROM pane accepts a complete 32 KiB replacement.

Run `pnpm exec tsx tools/machine-images.ts screen sam-coupe` to populate
the headless ROM cache and regenerate the startup picture. Then run
`pnpm exec vitest run tests/sam-coupe`. The MGT boot tests also accept a local
file via `SAM_ROM`. They skip when the file is absent. The synthetic ROM,
paging, keyboard and raster tests run offline.

[Machine source](../../src/machines/sam-coupe/) · [Integration plan](../plans/sam-coupe-integration.md)
