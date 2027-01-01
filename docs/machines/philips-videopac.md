# Philips Videopac G7000, G7400 and Magnavox Odyssey²

A games console with a keyboard, sold in Europe by Philips and in the US by Magnavox, a Philips company. An Intel 8048 microcontroller runs the game, and an Intel 8244 or 8245 draws a grid, characters from a built-in set and four sprites, with no screen memory. The Videopac+ G7400 of 1983 lays that over a second picture, a page of 40 × 25 characters. [The plan](../plans/videopac.md) has what is still to come.

<p align="center">
  <img src="../images/machines/philips-videopac.png" alt="The G7000 asking SELECT GAME"><br>
  <img src="../images/machines/philips-videopac-keyboard.png" alt="The G7000 keyboard, printed on one flat sheet, behind it the cartridge slot"><br>
  <img src="../images/machines/philips-videopac-odyssey2-keyboard.png" alt="The Odyssey² keyboard in its silver case, with the Magnavox name and the red power button"><br>
  <img src="../images/machines/philips-videopac-g7400-keyboard.png" alt="The G7400 keyboard, with an extra row of keys and the red power switch">
</p>

| | |
| --- | --- |
| **Manufacturer** | Philips; Magnavox in the US |
| **Released** | 1978; the G7400 in 1983 |
| **CPU** | Intel 8048 — 5.911 MHz (G7000 and G7400), 5.369 MHz (Odyssey²), 15 clocks to an instruction cycle |
| **zx84 kind** | `videopac` — [`src/machines/videopac/`](../../src/machines/videopac/) |
| **Model ids** | `g7000` `odyssey2` `g7400` — the MCP `model` target and `?model=` value |
| **Accuracy** | Instruction-level CPU; the picture is caught up to the half-dot of each access to a video chip. No user-selectable accuracy setting |
| **Status** | New: tested with 161 cartridge images, but not against a real console (see Verification) |

**Legend:** ✅ supported · ◐ partial (see notes) · ✗ not emulated · — not applicable to this model

---

## Models

| Model | Year | RAM | ROM | Video | Sound | Storage | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Videopac G7000 (`g7000`) | 1978 | 64 + 128 bytes | 1K BIOS | 8245, PAL, 313 lines, 49.70 Hz | in the 8245 | Cartridge | |
| Odyssey² (`odyssey2`) | 1978 | 64 + 128 bytes | 1K BIOS | 8244, NTSC, 263 lines, 59.83 Hz | in the 8244 | Cartridge | Same BIOS |
| Videopac+ G7400 (`g7400`) | 1983 | 64 + 128 bytes, 2K for the page and 2K for characters | 1K BIOS of its own | 8245 and EF9340/41, PAL, 313 lines, 49.70 Hz | in the 8245 | Cartridge | Plays G7000 cartridges too |

### ROM sets

| Model | Locale | ROM pages | Source |
| --- | --- | --- | --- |
| `g7000` `odyssey2` | all | one 1K image (CRC-32 `8016A315`) | hosted: `videopac/g7000-bios.rom` |
| `g7400` | all | one 1K image (CRC-32 `E20A9F41`) | hosted: `videopac/g7400-bios.rom` |

A 1.5K image also works: the BIOS, then 512 bytes of character shapes to use in place of the built-in set.

---

## Built-in hardware

| Part | Models | Status | Notes |
| --- | --- | --- | --- |
| Intel 8048 | all | ✅ | `src/cores/mcs48.ts` |
| Intel 8244 / 8245 | all | ✅ | `vdc.ts`: grid, characters, sprites and collisions, drawn as the beam moves |
| Thomson EF9340 / EF9341 | `g7400` | ✅ | `ef9340.ts`: every attribute, zoom, the cursor, the program's own characters, and the wait for the page memory |
| Picture mixing | `g7400` | ✅ | `picture-mixer.ts`: which colours show in front, brightness, and the 8245's collisions with the page. Set through an Intel 8243 (`src/cores/i8243.ts`) |
| Sound | all | ✅ | `vdc-sound.ts`: a 24-bit shift register, 16 volume steps and noise |
| PAL board logic | `g7000` `g7400` | ✅ | `pal-board.ts`: the 50 lines the board adds to the 8245's 263, and the interrupt latch |
| Keyboard | all | ✅ | 48 keys on 46 contacts: YES and Y are one, and so are NO and N. The G7400 has 12 more, with SHIFT. RESET goes straight to the CPU |
| Two joysticks | all | ✅ | One button each. The Joysticks pane gives each player the cursor keys or a gamepad; neither is on to start with |
| Cartridge slot | all | ✅ | 2K to 16K; see below for special boards |

---

## Media formats

| Extension | Kind | Device | Load | Save | Notes |
| --- | --- | --- | --- | --- | --- |
| `.bin` `.rom` | cartridge | cartridge slot | ✅ | ✗ | Up to 8K, and four of 12K and 16K. The files have no header, so a special board is known by the image's checksum |
| `.o2state` | snapshot | — | ✅ | ✅ | zx84's own. It holds the cartridge too |

| Cartridge board | Status | Notes |
| --- | --- | --- |
| Plain 2K, 4K, 8K | ✅ | |
| Videopac 31 and 40 | ✅ | Half of a 4K ROM is read as data. *Musician*, *4 in 1 Row* and *4 en 1 Ligne* all run |
| *Kill the Attacking Aliens* | ✅ | Four 3K banks |
| 12K and 16K, with a latch | ✅ | *Air Battle*, *Neutron Star*, *Helicopter Rescue* and *Trans American Rally*. Any other image over 8K is refused with a message |

**Save menu exports:** screenshot, RAM dump

---

## Emulation features

| Feature | Status | Notes |
| --- | --- | --- |
| On-screen keyboard | ✅ | Each console's own, drawn from photographs. On the G7400, SHIFT and CNTL stay down until the next key |
| Typing on the G7400 | ✅ | The host's keys give their own characters: `[` and `/`, which need SHIFT on the G7400, bring it with them. Enter is ENTER, and the keypad's Enter is RET |
| Player 1's joystick | ✅ | Auto goes by the cartridge: the right one for most, and the left for the 12 games that give it to player 1, such as *K.C. Munchkin*, *Pick Axe Pete* and *Popeye*. Player 2 has the other. The Joysticks pane can set either player to either |
| Changes part-way down the screen | ✅ | Register writes take effect at their own half-dot |

---

## Tools and integration

| Tool | Status | Notes |
| --- | --- | --- |
| Debugger (breakpoints, stepping, disassembly) | ✅ | `src/debug/mcs48/`. Program memory is at `$0000`, the CPU's RAM at `$1000` and external RAM at `$2000` |
| Trace | ✅ | full and portio. External accesses (`MOVX`) count as I/O ports, so portio shows every write to the video chip |
| Screen OCR / TEXT overlay | ◐ | MCP's `ocr` reads the G7400's page. The 8245's characters are not read, and there is no overlay |
| Software library | ✅ | 90 titles from the TOSEC collections on archive.org, each version seen running on the models it lists. A title plays the version made for the current model |
| MCP tools | ✅ | The generic tools. `chip_state` dumps the video chips' registers, and `beam_log` shows the 8048's own at each step |

---

## Known issues

| Issue | Affects | Severity | Notes |
| --- | --- | --- | --- |
| Overlapping characters are drawn cleanly | a few games | low | The real chip glitches |
| Sound always loops | games that clear bit 6 of `$AA` | low | Sources disagree on whether that bit stops it. *Terrahawks* and *Nightmare* clear it |

## Not emulated

- The Brandt Jopac, the G7400 with a French BIOS.
- Playing G7400 cartridges on the others, where they need it. *Norseman*, *Moto-Crash* and *Trans American Rally* call routines that only the G7400's BIOS has, so they do not play on a G7000.
- The Voice, the Chess Module and the Home Computer Module.

## Faithful quirks

- *Blackjack* stops after the shuffle on the G7400, as on a real one. It calls a routine that only the G7000's BIOS has.
- On the G7400, letters from SELECT GAME can stay at the bottom of the screen in a game, or a game's last row stay after RESET. The BIOS and most games never clear the 25th row.
- With no cartridge the screen stays blank. The BIOS jumps straight to the cartridge at power-on.
- On the Odyssey², some European games break up or shift. They were written for the G7000's longer blanking.
- Objects cannot be moved while the display is on, nor the grid while the grid is on. The chip ignores the writes.

---

## Verification

| Reference | Result | Last checked |
| --- | --- | --- |
| `tests/cores/mcs48.test.ts` | Every 8048 instruction against Intel's manual, and the timer against measurements of a real 8048 | 2026-12-30 |
| `tests/videopac/` | Drawing, collisions, the PAL frame, sound, input, cartridge boards and snapshots. The built-in character set has the published dump's checksum | 2026-12-30 |
| The app, all three models | Loading, the on-screen keyboard, cursor keys as a joystick, RESET, saving and loading a snapshot, and carrying on after a page refresh. The sound has not been listened to | 2026-12-30 |
| 14 G7000 games, both models | All play with key 1 and the joysticks. A snapshot taken in play carries on identically, and RESET returns to the opening screen | 2026-12-30 |
| 161 G7000, Odyssey² and Videopac+ images, on the G7000 and Odyssey² | Run for 12 seconds with two key presses, not played through. 155 are up to 8K and draw a picture, and those make sound too. The others: four 12K and 16K images, since made to work on the G7400, and an over-long prototype of *Martian Threat* are refused, and a dump of *4 in 1 Row* marked as bad stays blank | 2026-12-30 |
| Videopacs 31 and 40, *Kill the Attacking Aliens* | All four images run. *Musician* shows and plays its notes | 2026-12-30 |
| 30 Videopac+ cartridges on the G7000 | 27 play; the other three need a G7400 | 2026-12-30 |
| `tests/videopac/ef9340.test.ts` `g7400.test.ts` | The page's memory, timing and every attribute against Thomson's data sheet; the character set has the chip's published checksum; mixing, keys and the latch | 2026-12-30 |
| 33 Videopac+ cartridges on the G7400 | Every one starts and draws its own background; checked by eye with key 1 and the joysticks, not played through. A snapshot in play carries on identically in all 33 | 2026-12-30 |
| 161 images on the G7400 | 160 run, and the over-long *Martian Threat* is refused. Compared with the G7000 by how much each picture changes, not looked at one by one | 2026-12-30 |
| The library's 163 cartridges, on every model each lists | All start and draw their picture, and were looked at after a key press, with a joystick moved in the games. Not played through, and not listened to | 2027-01-01 |
| A real console | Not compared | — |
