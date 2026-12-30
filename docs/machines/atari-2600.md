# Atari 2600

Atari's Video Computer System of 1977: a 6507, 128 bytes of RAM and the TIA, a
video and sound chip with no picture memory, so the program draws each line as
the beam crosses it. zx84 emulates the console, both TV standards, the joysticks
and paddles, and seventeen makes of cartridge board, with *Pitfall II*'s own chip and
the Starpath Supercharger among them. There is no system ROM: load a cartridge to begin.

<p align="center">
  <img src="../images/machines/atari-2600-keyboard.png" alt="The Atari 2600's switch panel, with a cartridge in the slot">
</p>

| | |
| --- | --- |
| **Manufacturer** | Atari, Inc. |
| **Released** | 1977 |
| **CPU** | MOS 6507 at 1.193182 MHz (NTSC) / 1.182298 MHz (PAL) |
| **zx84 kind** | `atari2600` — [`src/machines/atari2600/`](../../src/machines/atari2600/) |
| **Model ids** | `atari2600` |
| **Accuracy** | Colour clock: the TIA is stepped one pixel at a time, and every CPU bus access lands on its own cycle |
| **Status** | Working: 592 different images were run headless, and one of them does not work (see [Known issues](#known-issues)) |

**Legend:** ✅ supported · ◐ partial (see notes) · ✗ not emulated · — not applicable to this model

---

## Models

| Model | Year | RAM | ROM | Video | Sound | Storage | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Video Computer System (`atari2600`) | 1977 | 128 bytes | none | TIA, 160 pixels a line | TIA, two channels | cartridge | the later 2600 consoles are the same machine |

The TV standard is a setting: **Hardware → TV**. On **Auto** it follows the
cartridge, by the number of lines its program makes. NTSC and PAL differ in
crystal, colours and the lines shown.

---

## Built-in hardware

| Part | Models | Status | Notes |
| --- | --- | --- | --- |
| MOS 6507 | all | ✅ | [`src/cores/m6507.ts`](../../src/cores/m6507.ts): the 6502 core, making every bus access the chip makes, on its cycle |
| MOS 6532 | all | ✅ | [`src/cores/m6532.ts`](../../src/cores/m6532.ts): RAM, two ports and the interval timer |
| TIA video | all | ✅ | [`tia.ts`](../../src/machines/atari2600/tia.ts) and [`tia-objects.ts`](../../src/machines/atari2600/tia-objects.ts): playfield, two players, two missiles, ball, copies and sizes, vertical delay, `HMOVE` with its comb, priority, collisions, `WSYNC` and `RSYNC` |
| TIA sound | all | ✅ | [`tia-sound.ts`](../../src/machines/atari2600/tia-sound.ts): both channels' dividers and shift registers. The two are added in proportion; a console squashes loud pairs a little |
| Joysticks | all | ✅ | Two, one button each, from the Joysticks pane |
| Paddles | all | ◐ | Four are wired; the host can turn two (see [Controllers](#controllers)) |
| Console switches | all | ✅ | Drawn in the Switches pane |

### Controllers

**Hardware → Controllers** puts joysticks or paddles in the ports.

| Controller | Host input |
| --- | --- |
| Joystick | The Joysticks pane: keys or a gamepad for each player |
| Paddles, first of each player | Left and right on that player's keys or gamepad stick. Player 1's fire is the first paddle's button, player 2's the second's |
| Paddles, by mouse | The Mouse pane's **Paddles**: across turns the first, up and down the second, and each mouse button is one's button. This puts paddles in by itself |

A console counts a paddle's turn in lines of the picture, and games look at only
part of it. Twelve games measured used 240 lines or fewer, so the host's full
travel covers that much.

### Switches

| Switch | Host input |
| --- | --- |
| Game select, game reset | Keys **1** and **2**, or the Switches pane |
| TV type, left and right difficulty | The Switches pane. They are remembered |
| Power | The Switches pane, or Reset: the console goes off and on again |

---

## Media formats

| Extension | Kind | Device | Load | Save | Notes |
| --- | --- | --- | --- | --- | --- |
| `.a26` `.bin` `.rom` | cartridge | cartridge slot | ✅ | ✗ | 2K, 4K, 8K, 12K, 16K, 32K and 64K; 10K for *Pitfall II*; 8,448 bytes a load for the Supercharger |
| `.a26state` | snapshot | machine | ✅ | ✅ | zx84's own exact save state, with the cartridge in it |

**Save menu exports:** snapshot `.a26state`, screenshot, RAM (the 128 bytes).

### Cartridge boards

The console gives a cartridge 4K of addresses, so a larger one switches banks,
and each maker did it differently. A file does not say which board it is from.
zx84 ranks the possible ones by the addresses the program names, then runs
the program on each for about a second with no display, until one gives a steady
picture. **Hardware → Cartridge type** shows the answer and changes it; a choice
made there is kept for that cartridge.

| Board | Size | Switched by | Extra RAM |
| --- | --- | --- | --- |
| No bank switching | 2K, 4K | — | — |
| Atari F8, F6, F4 | 8K, 16K, 32K | $1FF8–9, $1FF6–9, $1FF4–B | — |
| The same with a Superchip (F8SC, F6SC, F4SC) | 8K, 16K, 32K | as above | 128 bytes |
| Parker Brothers (E0) | 8K | $1FE0–$1FF7, three parts of 1K | — |
| Tigervision (3F) | 8K; 16K, 32K and 64K by hand only | a store to $00–$3F | — |
| Activision (FE) | 8K | the byte after an access to $01FE | — |
| UA Limited (UA) | 8K | $0220, $0240 | — |
| CBS RAM Plus (FA) | 12K | $1FF8–A, with data bit 0 high | 256 bytes |
| M Network (E7) | 16K | $1FE0–$1FE7, and $1FE8–B for the small RAM | 2K |
| MegaBoy (F0) | 64K | $1FF0, one bank on | — |
| CommaVid (CV) | 2K, 4K | — | 1K |
| Activision DPC (*Pitfall II*) | 8K, and 2K of display data | $1FF8–9 | — |
| Starpath Supercharger (AR) | 6K a load, up to 8 loads | $1FF8, with a byte sent as an address | 6K, all of it RAM |

**The DPC** ([`dpc.ts`](../../src/machines/atari2600/dpc.ts)) hands out display data,
makes random numbers and plays three voices of music. The music starts when you first
move. Its pitch differed from one cartridge to another; ours has an oscillator of 20 kHz,
as owners have measured.

**The Supercharger** ([`supercharger.ts`](../../src/machines/atari2600/supercharger.ts))
loaded games from cassette. Its images hold what was on the tape, and load at once.
Starpath's own loader ROM is not used: a short one of ours does its job.

- A game in parts, such as *Dragonstomper*, brings in the next part by itself.
- *Party Mix* has its games in three loads that start by themselves. **Reset** plays on
  to the next, as switching the console off and on did.
- A red screen means that a game asked for a part its image does not have.

---

## Tools and integration

| Tool | Status | Notes |
| --- | --- | --- |
| Debugger (breakpoints, stepping, disassembly) | ✅ | `src/debug/m6502/`; stops part way through a line show the picture so far |
| Trace | ✅ | Full and Port IO, with the TIA's and 6532's registers named |
| Memory Layout | ✅ | the banks and RAM of the cartridge as they are now |
| Screen OCR / TEXT overlay | — | every character is drawn by hand |
| Software library | ✗ | |
| Machine-specific panes | ✅ | Switches |
| MCP tools | ✅ | The generic tools. `chip_state` dumps `tia` (beam, playfield, each object's pixel, copies and motion, sound, collisions and input pins), `riot` (ports, switches and timer) and `cartridge` (board and banks, and a DPC's data fetchers) |

---

## Known issues

| Issue | Affects | Severity | Notes |
| --- | --- | --- | --- |
| *CompuMate* stays black | that cartridge | low | it is a computer keyboard with its own RAM and bank switching, which are not emulated |
| Refreshing the page starts the cartridge again | everything | medium | other machines carry on from where they were; that needs a system ROM in zx84's shell |

## Not emulated

- Recordings of Supercharger tapes, and Starpath's loading screen — they need its ROM.
- The DPC's "draw line" adder — *Pitfall II*, the only program there is, does not use it.
- Keypads, the driving controller and other special controllers.
- Cartridges with processors in them, such as later home-made ones.
- SECAM consoles.

## Faithful quirks

- Black teeth down the left side — a line with an `HMOVE` is blanked eight pixels longer.
- The picture jumps or changes height — the program makes the frame, and some
  lose count of their lines. *Pharaoh's Curse* (an NTSC conversion), *Buck Rogers*,
  *Warplock* and *Gamma-Attack* are among those that do.
- The picture goes away for a moment — *Computer Chess* turns it off to have time
  to think, and *Quadrun* to say its name, which takes all of the CPU.
- *Suicide Mission* looks like every other line is missing — it draws half the lines and
  half the letters on one frame and the rest on the next. Turn on frame blending.
- A cartridge's RAM changes when it is read at its writing addresses — the slot
  has no read/write line.

---

## Verification

| Reference | Result | Last checked |
| --- | --- | --- |
| 592 different images from a local collection, run headless | none jammed the CPU. Of the 577 ordinary cartridges, 563 made a steady, moving picture of a usual height. The other 14 were looked into one by one, and only *CompuMate* fails. *Pitfall II* and all 14 Supercharger images play, and every later part of the four that have more than one starts | 2026-12-30 |
| `tests/cores/m6507.test.ts`, `m6532.test.ts` | every bus access by cycle; the data sheet's worked timer example | 2026-12-30 |
| `tests/atari2600/tia.test.ts`, `objects.test.ts` | playfield write times, object positions against CPU cycle, every `HMOVE` value and the late one, copies, delay, priority, collisions | 2026-12-30 |
| `tests/atari2600/sound.test.ts` | the repeat length of all sixteen waveforms, the clock and its divider | 2026-12-30 |
| `tests/atari2600/cartridge.test.ts`, `detect.test.ts` | every board's switching and RAM; finding the board and TV standard | 2026-12-30 |
| `tests/atari2600/dpc.test.ts` | the fetchers, flags, random numbers and voices of the patent | 2026-12-30 |
| `tests/atari2600/supercharger.test.ts` | every choice of banks, how a byte is written, and the loader | 2026-12-30 |
| `tests/atari2600/controls.test.ts` | every controller line and switch; latches; paddle charge times | 2026-12-30 |
| `tests/snapshot/atari2600-state.test.ts` | a restored console matches the original frame for frame; damaged files refused | 2026-12-30 |
