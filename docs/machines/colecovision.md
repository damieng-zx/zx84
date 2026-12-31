# ColecoVision

Coleco's cartridge console: a Z80, a TMS9928A video chip and an SN76489AN sound chip, with a numeric keypad on each hand controller. zx84 emulates the North American console (NTSC) and the European one sold by CBS Electronics (PAL).

<p align="center">
  <img src="../images/machines/colecovision.png" alt="The ColecoVision asking for a cartridge"><br>
  <img src="../images/machines/colecovision-keyboard.png" alt="The keypad of the ColecoVision hand controller">
</p>

| | |
| --- | --- |
| **Manufacturer** | Coleco; CBS Electronics outside North America |
| **Released** | August 1982 (North America), July 1983 (Europe) |
| **CPU** | Z80 — 3.579545 MHz, one WAIT state added to each opcode fetch |
| **zx84 kind** | `colecovision` — [`src/machines/colecovision/`](../../src/machines/colecovision/) |
| **Model ids** | `colecovision`, `colecovision-pal` — the MCP `model` target and `?model=` value |
| **Accuracy** | Scanline: the CPU runs line by line (262 lines per 60 Hz field, 313 per 50 Hz field) and the VDP renders each active line after it; no accuracy setting |
| **Status** | Boots both BIOSes, their title screens and game-option menu; controllers and snapshots work. A sweep of 499 cartridge images (2026-12-30) found no fault in the emulation of the console itself |

**Legend:** ✅ supported · ◐ partial (see notes) · ✗ not emulated · — not applicable to this model

---

## Models

| Model | Year | RAM | ROM | Video | Sound | Storage | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- |
| ColecoVision NTSC (`colecovision`) | 1982 | 1 KB + 16 KB video | 8 KB BIOS | TMS9928A, 256×192, 59.92 Hz | SN76489AN | Cartridge | Holds each game's title for about 12.7 seconds |
| ColecoVision PAL (`colecovision-pal`) | 1983 | 1 KB + 16 KB video | 8 KB BIOS | TMS9929A, 256×192, 50.16 Hz | SN76489AN | Cartridge | Holds the title for about 3.3 seconds |

### ROM sets

| Model | Locale | ROM pages | Source |
| --- | --- | --- | --- |
| `colecovision` | North America | One 8 KB image (`colecovision/ntsc-bios.rom`) | hosted |
| `colecovision-pal` | Europe | One 8 KB image (`colecovision/pal-bios.rom`) | hosted |

Games can tell the two apart by the byte at 0x0069, the field rate: 60 or 50.

---

## Built-in hardware

| Part | Models | Status | Notes |
| --- | --- | --- | --- |
| Z80 CPU | all | ✅ | Shared core [`src/cores/z80.ts`](../../src/cores/z80.ts); one WAIT state per opcode fetch (5 T-states for NOP) |
| TMS9928A / TMS9929A VDP | all | ◐ | [`src/cores/tms9918a.ts`](../../src/cores/tms9918a.ts), data on even ports 0xA0–0xBF, control on odd ones. Its interrupt line drives the Z80's NMI, not INT. Each line is drawn whole, so a change made part-way along a line shows across it |
| SN76489AN PSG | all | ✅ | [`src/cores/sn76489.ts`](../../src/cores/sn76489.ts), written at 0xE0–0xFF from the CPU clock. Its READY line holds the CPU for about 32 clocks on every write |
| Memory | all | ✅ | [`colecovision-memory.ts`](../../src/machines/colecovision/colecovision-memory.ts). BIOS at 0x0000–0x1FFF; the 1 KB of RAM repeats through 0x6000–0x7FFF; cartridge at 0x8000–0xFFFF in four separately enabled 8 KB sections, any of which reads 0xFF when the cartridge does not fill it |
| Expansion connector | all | ✅ | 0x2000–0x5FFF reads 0xFF until a memory expansion puts RAM there |

---

## Peripherals

| Peripheral | Type | Models | Status | Notes |
| --- | --- | --- | --- | --- |
| Hand controllers | input | all | ✅ | Two, each with an eight-way stick, two fire buttons and a twelve-key pad. A write to 0x80–0x9F selects the keypads and right buttons, 0xC0–0xDF the sticks and left buttons; both are read at 0xE0–0xFF, address line 1 picking the player |
| Super Action Controllers | input | all | ✅ | A pair, with purple and blue buttons (keypad codes 8 and 4) and a speed roller on each |
| Roller controller | input | all | ✅ | The track ball for *Slither* and *Victory*: sideways on port 1, up and down on port 2 |
| Steering wheel (Expansion Module 2) | input | all | ✅ | The wheel and its pedal in port 1, a hand controller in port 2. For *Turbo*, *Destructor*, *Dukes of Hazzard* and *Bump 'n' Jump* |
| 24K RAM | memory | all | ✅ | 0x2000–0x7FFF becomes one run of RAM in place of the console's 1 KB, as a cartridge finds it on an Adam. It is there from power-on, with no port to switch it in |
| Super Game Module | RAM / sound | all | ◐ | 32 KB of RAM, 24 KB of it switched in at 0x2000 by bit 0 of port 0x53 and 8 KB in place of the BIOS by clearing bit 1 of port 0x7F; an AY-3-8910 at ports 0x50–0x52. Whether port 0x7F works before port 0x53 has been switched on is not settled; here it does. How loud its sound is against the console's own is an estimate |

The Peripherals pane chooses the **memory expansion** and the **controllers**. The expansion is on **Auto** to begin with: the Super Game Module, which does nothing until a program switches it on, or for the few programs known not to get on with it, the 24K RAM or nothing. Changing the expansion restarts the console with its cartridge in. The controllers are on Auto too: the wheel, the ball or the Super Action Controllers for the games made for them, and the hand controllers for the rest.

Every roller, ball and wheel sends its movement as steps, each an interrupt (INT, not the VDP's NMI) with the direction in bit 5 of the port that moved.

**Host keys, controller 1:** arrow keys for the stick; Space, Right Ctrl or Z for the left button; X for the right; 0–9 for the keypad, `-` for `*` and `=` for `#`.

**Host keys, controller 2:** the numeric keypad for its keypad, with `*` for `*` and `/` or `.` for `#`. A gamepad gives its stick and buttons.

The Keyboard pane shows either controller's keypad to click.

| Controller | Turning it |
| --- | --- |
| Super Action | Comma and full stop, or the captured mouse |
| Roller controller | Arrow keys, or the captured mouse |
| Steering wheel | Left and right, or the captured mouse. The left button is the pedal; up, down and the keypad belong to the hand controller in port 2 |

---

## Media formats

| Extension | Kind | Device | Load | Save | Notes |
| --- | --- | --- | --- | --- | --- |
| `.col` `.rom` `.bin` | cartridge | cartridge slot | ✅ | ✗ | Up to 32 KB, or a MegaCart of 64 KB to 1 MB. Inserting one restarts the console |
| `.cvstate` | snapshot | — | ✅ | ✅ | zx84's own format: the whole console and its cartridge. A state from the other region switches model |

A MegaCart has 16 KB banks. The last is fixed at 0x8000 and holds the header; a read of the top 64 addresses picks the one at 0xC000.

The BIOS starts only a cartridge that begins `AA 55` (after the title screen) or `55 AA` (at once); zx84 says so when an image has neither.

---

## Tools and integration

| Tool | Status | Notes |
| --- | --- | --- |
| Debugger | ✅ | Shared Z80 debugger: breakpoints, stepping, disassembly, registers, memory and port watchpoints, beam position and interrupt log |
| Trace | ✅ | Full and port I/O — the shared Z80 trace engine |
| Screen OCR / TEXT overlay | ◐ | Reads screens drawn with the BIOS's own lettering; a game with its own is not recognised |
| Software library | ✅ | 263 titles from the TOSEC collection on archive.org, each seen running on both models |
| MCP tools | ✅ | The generic tools. `chip_state` dumps `vdp`, `psg`, `controllers` (the half selected and what each port reads), `ram`, `cart` when a cartridge is fitted and `ay` with the Super Game Module; `colecoports` chooses the memory expansion and controllers, and turns the roller, ball or wheel |

---

## Known issues

| Issue | Affects | Severity | Notes |
| --- | --- | --- | --- |
| Some programs do not suit every expansion | the *Monkey Academy* and *Super DK!* prototypes | low | *Monkey Academy* hangs with the 24K RAM and *Super DK!* with the Super Game Module, as they should on the real parts. Auto gives each what it needs |
| The 2005 *Donkey Kong Arcade* builds never reach play | five builds, 17 to 25 October | none | They are unfinished. It is the arcade program moved to the console, and its table of game states leads to routines that were never written: in the last build, the state after "How high can you get?" is a single `RET` |
| Cartridge sections part-filled | images that are not a multiple of 8 KB, such as 12 KB | low | The rest of the section reads 0xFF; how each such board decodes it is not documented |

## Not emulated

- Boards over 32 KB that are not MegaCarts, such as Activision's with an EEPROM for saved games. They are refused with a message. A 32 KB dump with a few stray bytes on the end is not one, and is accepted.
- The Adam and Expansion Module #1 (the Atari 2600 adaptor).

## Faithful quirks

- The long title — the NTSC BIOS waits in a loop for over twelve seconds before the game. The PAL BIOS's loop is shorter.
- NMI once per field — the interrupt is an edge, so a game that does not read the VDP's status register gets no more of them.

---

## Verification

| Reference | Result | Last checked |
| --- | --- | --- |
| `tests/colecovision/colecovision-boot.test.ts` with the real BIOSes (skipped without them) | "TURN GAME OFF" screen with no cartridge; title pause 12.6 s NTSC and 3.3 s PAL against the published 12.7 and 3.3; the BIOS decodes all twelve keys, the stick and the left button as documented | 2026-12-30 |
| Coleco's *Final Test Cartridge* (1982) | "ROM GOOD", "RAM GOOD"; colour bars and the controller screen as expected | 2026-12-30 |
| Sweep of 499 cartridge images from the TOSEC collection, NTSC, 75 s of console time each with scripted keys and sticks | One set of screens per title looked at. The few that do not run are incomplete dumps, Adam or MSX programs, titles that need more RAM, and early homebrew with faults of its own | 2026-12-30 |
| The same 499 images with the expansion on Auto | 492 are identical, screen for screen and clock for clock, to the plain console; the other seven are those that need the 24K RAM, and now run | 2026-12-30 |
| Controllers in real games | The BIOS's own spinner routine counts every step. *Turbo*, *Dukes of Hazzard* and *Destructor* steer; *Slither* and *Victory* follow the ball; *Rocky*, *Super Action Baseball* and *Front Line* answer to the purple and blue buttons | 2026-12-30 |
| 271 of those images on the PAL console, mostly commercial games | the same results as NTSC | 2026-12-30 |
| `.cvstate` saved in play in 12 commercial games and the four homebrew ones above, and loaded into a second machine | picture and CPU identical for the next 300 frames | 2026-12-30 |
| MegaCart homebrew: *BeachHead* 1.00, *Space Taxi* 0.36, *Kennedy Approach* 0.5 (Electric Dreams, 128 KB each) | all three switch banks and play | 2026-12-30 |
| *Space Trouble* (Kamshaft, 2026), which requires the Super Game Module | plays, with its music on the AY | 2026-12-30 |
| Tursi's `memTest`, for the Super Game Module | every RAM and BIOS check passes. The published build keeps its variables at 0x7000 but carries only 0x6000–0x60FF across the switch, so it loses its place on screen unless those are carried over too | 2026-12-30 |
| Tursi's `rollerTest` | interrupt count and position match the steps sent | 2026-12-30 |
| `tests/colecovision/` (the rest) | memory map, expansions, MegaCart banks, port decode, controllers, wait states, NMI, media checks, snapshots, OCR | 2026-12-30 |
