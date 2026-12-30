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
| Expansion connector | all | ◐ | 0x2000–0x5FFF reads 0xFF unless the 24K RAM is fitted |

---

## Peripherals

| Peripheral | Type | Models | Status | Notes |
| --- | --- | --- | --- | --- |
| Hand controllers | input | all | ✅ | Two, each with an eight-way stick, two fire buttons and a twelve-key pad. A write to 0x80–0x9F selects the keypads and right buttons, 0xC0–0xDF the sticks and left buttons; both are read at 0xE0–0xFF, address line 1 picking the player |
| Super Action Controllers, roller controller, steering wheel | input | all | ✗ | The spinner inputs are not wired |
| 24K RAM | memory | all | ✅ | Off by default; fit it in the Peripherals pane, which restarts the console with its cartridge in. 0x2000–0x7FFF becomes one run of RAM in place of the console's 1 KB, as a cartridge finds it on an Adam. It is there from power-on, with no port to switch it in |
| Super Game Module | RAM / sound | all | ✗ | Its RAM is switched in through port 0x53, which is not decoded, and its AY sound chip is not emulated |

**Host keys (controller 1):** arrow keys for the stick; Space, Right Ctrl or Z for the left button; X for the right; 0–9 for the keypad, `-` for `*` and `=` for `#`. The Keyboard pane shows controller 1's keypad to click. Controller 2 takes a gamepad's stick and buttons; its keypad has no host key.

---

## Media formats

| Extension | Kind | Device | Load | Save | Notes |
| --- | --- | --- | --- | --- | --- |
| `.col` `.rom` `.bin` | cartridge | cartridge slot | ✅ | ✗ | Up to 32 KB. Inserting one restarts the console. Larger images switch banks (MegaCart) and are refused |
| `.cvstate` | snapshot | — | ✅ | ✅ | zx84's own format: the whole console and its cartridge. A state from the other region switches model |

The BIOS starts only a cartridge that begins `AA 55` (after the title screen) or `55 AA` (at once); zx84 says so when an image has neither.

---

## Tools and integration

| Tool | Status | Notes |
| --- | --- | --- |
| Debugger | ✅ | Shared Z80 debugger: breakpoints, stepping, disassembly, registers, memory and port watchpoints, beam position and interrupt log |
| Trace | ✅ | Full and port I/O — the shared Z80 trace engine |
| Screen OCR / TEXT overlay | ◐ | Reads screens drawn with the BIOS's own lettering; a game with its own is not recognised |
| Software library | ✗ | |
| MCP tools | ✅ | The generic tools. `chip_state` dumps `vdp`, `psg`, `controllers` (the half selected and what each port reads), `ram` and `cart` when a cartridge is fitted; `coleco24kram` fits the 24K RAM |

---

## Known issues

| Issue | Affects | Severity | Notes |
| --- | --- | --- | --- |
| Some homebrew and prototypes need more RAM | the *Dragon's Lair* prototype, *Donkey Kong Arcade* (2005), *Game Pack Demo 2* | low | On the plain console they crash or stay blank. Fit the 24K RAM in the Peripherals pane. The 2005 *Donkey Kong Arcade* builds are unfinished: each later one gets further, and none was seen to reach play |
| The 24K RAM stops a game that expects the range to be empty | the *Monkey Academy* prototype | low | It reads 0x3800–0x3BFF and hangs as the first stage is drawn if RAM answers there. Take the RAM out again for it |
| Cartridge sections part-filled | images that are not a multiple of 8 KB, such as 12 KB | low | The rest of the section reads 0xFF; how each such board decodes it is not documented |

## Not emulated

- Bank-switched MegaCart cartridges — refused with a message. A 32 KB dump with a few stray bytes on the end is not one, and is accepted.
- The Super Game Module, the Adam and Expansion Module #1 (the Atari 2600 adaptor).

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
| The same 499 images with the 24K RAM fitted | 485 give the same results. The seven that need it now run; *Monkey Academy* hangs; six others differ slightly | 2026-12-30 |
| 271 of those images on the PAL console, mostly commercial games | the same results as NTSC | 2026-12-30 |
| `.cvstate` saved in play in 12 commercial games and loaded into a second machine | picture and CPU identical for the next 300 frames | 2026-12-30 |
| `tests/colecovision/` (the rest) | memory map, port decode, wait states, NMI, media checks, snapshots, OCR | 2026-12-30 |
