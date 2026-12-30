# Plan: Atari 2600

Status: **phases 1 to 5 are in `dev` (2026-12-30). Phase 6 is optional: *Pitfall
II*'s DPC and the Supercharger are built, and the rest has not been started.** What the machine does now is in its
sheet, [`docs/machines/atari-2600.md`](../machines/atari-2600.md).

The 2600 differs from the machines zx84 already runs in four ways:

- **It has no frame buffer and no text mode.** The CPU rewrites the video
  chip's registers as the beam crosses each line, so the picture is only right
  if every write lands on the right colour clock.
- **The program makes the frame.** It turns vertical sync on and off itself, so
  the number of lines varies between games, and sometimes between frames.
- **It has no system ROM.** The cartridge is the only code in the machine.
- **It is a console.** There is no keyboard, tape, disk or BASIC.

zx84 already has the 6502 core and debugger, the frame driver, the mixer, and a
console pattern (Vectrex, Atari 5200, GX4000). The new work is the TIA video and
sound chip, the 6532, the cartridge boards, and the console switches.

[`docs/adding-a-machine.md`](../adding-a-machine.md) is the definition of done.
When the machine lands, this file becomes `docs/machines/atari-2600.md`.

> Stella and Gopher2600 are GPL. They may be compared against as **behaviour
> references only**. No code, tables, cartridge database or test ROMs may be
> taken from them.

Section 9 lists the hardware questions this plan started with, what answered
each one, and the few points still to be tested.

---

## 1. The machine

| | Atari 2600 (`atari2600`, one model) |
| --- | --- |
| CPU | 6507: a 6502 with 13 address lines and no IRQ or NMI pin |
| Clock | Colour clock ÷ 3: 1.193182 MHz NTSC, 1.182298 MHz PAL |
| RAM | 128 bytes, inside the 6532 |
| Video and sound | TIA |
| I/O and timer | 6532 (RIOT) |
| Line | 228 colour clocks = 76 CPU cycles: 68 blanked, 160 visible |
| Frame | Set by the program; nominally 262 lines NTSC, 312 PAL |
| Cartridge | 4K window; anything larger is bank-switched on the cartridge |

### Memory map

The 8K space repeats through the 64K the CPU core sees.

| Selected when | Device |
| --- | --- |
| A12 = 1 | Cartridge |
| A12 = 0, A7 = 0 | TIA |
| A12 = 0, A7 = 1, A9 = 0 | 6532 RAM |
| A12 = 0, A7 = 1, A9 = 1 | 6532 ports and timer |

The stack page ($0100–$01FF) therefore reaches both the RAM and the TIA.
Programs use this on purpose: with the stack pointer aimed at the TIA, `PHP`
switches a missile on or off.

### Lines the CPU sees

- **WSYNC** ($02) stops the CPU until the next line's blanking starts.
- **RSYNC** ($03) restarts the line: blanking begins 9 colour clocks (3 CPU
  cycles) after the write. Atari meant it for chip testing.
- There are no interrupts. `BRK` still works, through the cartridge's vector.

---

## 2. What has to be built

| Piece | Where | New or changed |
| --- | --- | --- |
| 6532 RIOT | `src/cores/m6532.ts` | **New commodity core** |
| TIA video | `src/machines/atari2600/tia.ts` | New |
| TIA sound | `src/machines/atari2600/tia-sound.ts` | New |
| Cartridge boards | `src/machines/atari2600/cartridge.ts`, `cartridge-detect.ts` | New |
| Machine, memory, input, services | `src/machines/atari2600/` | New island |
| Console switches | `src/machines/atari2600/ui/` | New |
| 6502 extra bus accesses | `src/cores/m6502.ts` | **Opt-in core extension** (§3.2) |
| Catalogue | `MachineKind`, `models.ts`, `registry.ts`, `model-menu.ts`, `machine-ui.ts`, `notices.ts` | A few lines each |

**Where the TIA lives.** It was also used in the 7800, so the "cores are chips
used in more than one machine" rule could put it in `src/cores/`. I would keep
it in the machine folder, as GTIA and POKEY are. It can move if a 7800 is ever
added.

**No system ROM needs no new seam.** `romSources` returns `[]` and
`systemRomSlot` is `false`, as for the GX4000, and `createMachine` already skips
an empty image. Unlike the GX4000 there is no default boot cartridge. An empty
slot reads the last value on the bus, and the status line asks for a cartridge.

---

## 3. CPU timing

### 3.1 Catching the TIA up

The 6502 core makes an instruction's bus accesses before it adds the
instruction's cycles. The VIC-20 already handles this, and the 2600 follows it:

1. On each TIA or 6532 access, the machine knows the cycle it falls on. (Built
   by counting: the 6507 core makes an access on every cycle, as the chip does.)
2. The TIA draws up to that cycle with the old register values.
3. The write is applied, or the read is answered.

**WSYNC** sets `cpu.tStates` to the start of the next line once the instruction
ends, as the Atari 8-bit machine does.

### 3.2 Gaps in the 6502 core that matter here

`accessTime` puts a store on the instruction's last cycle, which is right for
`STA`, `PHA` and `PHP`. Three cases need care:

| Gap | Why it matters | Plan |
| --- | --- | --- |
| Read-modify-write instructions write twice; the core models one write | The first write also reaches a TIA register or a bank-switch address | Add an opt-in hook |
| `JSR` and `BRK` stack writes are all stamped on the last cycle | Only matters with the stack aimed at the TIA | Not needed: the 6507 core makes one access a cycle, so the machine counts them and does not use the table |
| `JSR` reads both address bytes and then pushes; the real chip pushes before it reads the high byte | An FE cartridge picks its bank from that high byte, so in the core's order it would see the wrong one (§6.2) | Put the core in the real order, and run every 6502 machine's tests |
| Only indexed instructions report their extra reads (`onExtraRead`) | Cartridges switch banks on **any** access, so an unmodelled read can miss a switch | Add an opt-in hook for the rest |

The `JSR` change is the one that reaches the other 6502 machines. The hooks
default to `null`, so other machines pay nothing for them. A separate hook is
needed because the C64 and C128 already use `onExtraRead`, and sending it more
reads could change them.

I do not recommend making the core count cycles as it goes. That would be
cleaner, but it would touch every 6502 machine for the sake of one.

---

## 4. The TIA

### 4.1 Model

The TIA steps one **colour clock** at a time, but only when something asks it to
catch up. That is about 3.58 million steps a second. The Vectrex already steps
its analogue board 1.5 million times a second, so this should be affordable, but
**phase 1 has to measure it**, including in turbo.

Per colour clock:

- advance the horizontal counter;
- advance the five object counters, during the visible part of the line only;
- work out the playfield, two players, two missiles and the ball;
- set the collision latches;
- choose the colour by priority and write one pixel.

### 4.2 Behaviour to reproduce

From Andrew Towers' *TIA Hardware Notes*, the Stella Programmer's Guide and the
No$2600 specifications:

- **Positioning.** A strobe of `RESPx` resets the object's counter. The delay to
  the first pixel comes from Towers' table, not from fitting to games.
- **HMOVE.** It adds up to 15 extra clocks per object, one every 4 colour
  clocks. It also lengthens blanking by 8 clocks, which gives the black "comb"
  at the left edge. The extra clocks are modelled one by one, so late HMOVEs and
  `HMxx` writes made during the move behave without special cases.
- **Copies.** `NUSIZx` gives one to three copies, or a double or quad width
  player. It is read on every colour clock.
- **Vertical delay.** Writing `GRP1` copies player 0's new shape to its old one,
  and writing `GRP0` does the same for player 1. The ball uses the same scheme.
- **Missiles.** `RESMPx` hides a missile and locks it to the centre of its player.
- **Playfield.** 20 bits, repeated or mirrored on the right half, with score
  colouring and the priority bit.
- **Collisions.** 15 latches, cleared together by `CXCLR`. They still work in
  horizontal blanking and under the comb, but not while `VBLANK` is on.
- **Inputs.** `INPT0–3` are the paddle lines and `INPT4–5` the fire buttons.
  `VBLANK` bit 7 grounds the paddles and bit 6 latches the buttons.

- **Reads.** The TIA drives only D7 and D6, and decodes only A0–A3. D5–D0 keep
  the last value on the bus, so `LDA $07` normally reads `$07` in those bits.
  This varies a little between consoles.

**When a write shows.** A write takes effect as its CPU cycle ends. Call that
colour clock W, counting from the start of blanking, so it is 3 × the cycle.

| Register | New value shows |
| --- | --- |
| `PF0`–`PF2` | In a playfield cell starting at clock P, if W ≤ P − 2 |
| `GRPx`, `ENAxx` | From the next pixel, about one clock later |
| `VBLANK` | One clock later |

For the playfield, that makes these the last cycles a store may end on:

| Half | `PF0` | `PF1` | `PF2` |
| --- | --- | --- | --- |
| Left | 22 | 27 | 38 |
| Right, repeated | 48 | 54 | 64 |
| Right, mirrored | 70 | 59 | 48 |

I worked this table out from the rule. The rule comes from the schematic, where a
cell is sampled two clocks before it appears. It agrees with the one value a Stella
list member saw on a real console (`PF0`, cycle 22). Five of the eight values they
**calculated** are a cycle later than mine, because they left out the two clocks.

These delays go in one named table rather than being spread through the code.

### 4.3 The 6532

From the Rockwell R6532 data sheet:

- The four timer rates are ÷1, ÷8, ÷64 and ÷1024, chosen by A0–A1.
- The counter reads N−1 on the cycle after a write of N.
- The interrupt flag is set N × P + 1 cycles after the write, where P is the
  rate. The counter then reads $FF and counts down every cycle.
- Reading or writing the timer clears the flag, except a read on the very cycle
  the flag is set.
- Port A reads the pins. Port B reads the output register for its output bits.
- PA7 has an edge detector with its own flag.

After the timer expires, reading it **puts it back on its slow rate**. The
interrupt flag is what forces the fast count, and the read clears the flag. The
prescaler is reset by a write but not by a read, so the slow steps stay in time
with the original write. This comes from a transistor-level study of the 6530,
whose timer the 6532 shares, and *No$2600* says the same.

Reset does not touch the timer, so its value at power-on is unknown.

### 4.4 Sound

There are two identical channels, each with a 5-bit divider, a 4-bit waveform
choice and a 4-bit volume. The sound runs lazily to the CPU cycle, like
`VicSound`, so volume writes used as sampled sound also work.

From an analysis of the TIA schematics:

- The sound clock ticks **twice a line**, and the output changes at colour clocks
  36 and 148. That is 31,400 Hz on NTSC and 31,113 Hz on PAL.
- The divider passes one tick in `AUDF` + 1.
- Each channel has a 5-bit and a 4-bit shift register. `AUDC` chooses how they
  feed each other; two of its settings join them into the 9-bit noise counter.

I ran the published equations in a scratch script. For all 16 `AUDC` codes the
repeat length matches the list in *No$2600*, which is a separate source:

| `AUDC` | Repeats after |
| --- | --- |
| 0, 11 | Constant |
| 4, 5 | 2 |
| 12, 13 | 6 |
| 1 | 15 |
| 6, 7, 9, 10 | 31 |
| 14, 15 | 93 |
| 2, 3 | 465 |
| 8 | 511 |

The two channels feed the split-channel and Music notes features. Noise
waveforms have no pitch, so they report none.

---

## 5. Frames and the display

### 5.1 When a frame ends

`openFrame` normally fixes a frame's length when it starts. The 2600 does not
know its length until the program turns vertical sync on. `frameEndT` is a
protected field that a machine may set (the CPC does, when it restores a
snapshot), so this should need no driver change. No machine moves it while a frame
is running, though, so phase 1 tests that first, including a stop and resume:

- Open each frame with a limit longer than any normal frame.
- When `VSYNC` turns on, end the frame at the start of that line. Line 0 of the
  beam is then always the first sync line.
- Ignore a sync that comes too soon after the last one.
- If no sync comes, the limit ends the frame, so an empty slot or crashed program
  still runs, stops and steps normally.
- `frameHz` follows the length of the last frame, so speed and sound stay right
  for a game that does not use 262 lines. `refreshHz` stays at the TV standard's
  nominal rate, because the display settings use it to tell NTSC from PAL.

A real television rolls when the line count jumps. The first version holds the
picture still.

### 5.2 Picture

- **Size:** 160 pixels wide, with a window of lines that depends on the TV
  standard. The window is chosen against real games in phase 3.
- **Pixel shape:** `pixelAspectX` is about 1.71 on NTSC and 2.08 on PAL, worked
  out from the colour clock and the square-pixel rates.
- **Colour signal:** the pixel clock and the colour subcarrier are locked
  together, so `colourCarrier` can be exact: 1 cycle per pixel and 228 per line
  on NTSC, 1.25 and 285 on PAL.
- **Flicker:** many games draw objects on alternate frames. The existing
  frame-blend setting already covers this.

### 5.3 TV standard

A Hardware-pane setting offers **Auto, NTSC and PAL**. Auto counts the lines per
frame in the trial run (§6.3). It cannot spot a PAL-colour game that runs at 60 Hz,
which is why the manual choice stays. SECAM's 8 colours can come later.

---

## 6. Cartridges

### 6.1 What people actually have

I surveyed the unpacked images in `N:/collections/retro/Atari/2600`: 592
different `.bin` files.

| Size | Images | Boards |
| --- | --- | --- |
| 2K and 4K | 381 | None, except three CommaVid images with RAM |
| 8K | 141 | F8, E0, 3F, FE, UA and others |
| 12K | 4 | FA |
| 16K | 48 | F6, E7 |
| 32K | 2 | F4 |
| 64K | 1 | F0 (*MegaBoy*) |
| 8448 bytes, or 3 or 4 times that | 14 | Supercharger loads |
| 10,495 bytes | 1 | *Pitfall II* (DPC) |

So **about 64% need no bank switching**, and the plain Atari boards cover much of the
rest.

### 6.2 Boards

Mostly from Kevin Horton's *Cart Information* (1997). Addresses are in the 13-bit
space.

| Board | Size | Switched by an access to | Extra RAM | Phase |
| --- | --- | --- | --- | --- |
| none | 2K, 4K | — | — | 3 |
| F8 | 8K | $1FF8–$1FF9 | — | 3 |
| F6 | 16K | $1FF6–$1FF9 | — | 3 |
| F4 | 32K | $1FF4–$1FFB | — | 3 |
| Superchip | with F8, F6 or F4 | — | 128 bytes | 3 |
| E0 | 8K | $1FE0–$1FF7, three 1K windows | — | 4 |
| 3F | 8K | a store to $00–$3F | — | 4 |
| FA | 12K | $1FF8–$1FFA, with data bit 0 high | 256 bytes | 4 |
| E7 | 16K | $1FE0–$1FE7, $1FE8–$1FEB | 2K | 4 |
| F0 | 64K | $1FF0 steps to the next bank | — | 4 |
| FE | 8K | the byte that follows an access to $01FE | — | 4 |
| UA | 8K | $0220 for bank 0, $0240 for bank 1 | — | 4 |
| CommaVid | 2K | — | 1K | 4 |
| DPC | 8K + 2K data | F8, plus its own registers | — | 6 |
| Supercharger | 6K RAM + ROM | its own registers | 6K | 6 |

Points that needed a second source, checked against the local images:

- **FE.** After any access to $01FE, bit 5 of the next byte on the bus picks the
  bank: 1 for bank 0, 0 for bank 1. That byte is the high half of a `JSR` or `RTS`
  address, so code at $Fxxx is in bank 0 and code at $Dxxx in bank 1. *Robot Tank*,
  *Decathlon* and *Space Shuttle* are laid out this way.
- **E0.** The last range ends at **$1FF7**. None of the 14 E0 images checked switches at
  $1FF8. *Tutankham* keeps a table from $1FF9.
- **FA.** CBS's patent says the switch needs data bit 0 high. Every switch found in
  the four images loads `$01` or `$FF` first, which fits.
- **UA.** Both images (*Funky Fish* and *Pleiades*) switch with stores to $0220 and
  $0240. The TIA sees those stores too, as `HMP0` and `VSYNC`.
- **CommaVid.** The 2K program sits at $1800. The code of *Video Life* reads its
  RAM at $1000–$13FF and writes it at $1400–$17FF. I found no written description,
  and *MagiCard* does not show it as clearly.

Extra RAM has separate read and write addresses, because the cartridge socket has
no read/write line. A **read** from a write address therefore overwrites that byte
with whatever is on the bus. We store the last bus value; a real one may vary.
Later cartridges with ARM processors are out of scope.

### 6.3 Choosing the board

Files carry no header, so the board has to be worked out. Looking for the
switching addresses in the code is not enough. In a quick scan of the 141 8K
images:

- 62 named only the F8 addresses;
- 48 named both F8 and E0 addresses;
- *Decathlon* (FE) looked like E0, and *James Bond 007* looked like both E0 and 3F.

The order I propose:

1. The user's own choice for that cartridge, if they made one.
2. A table of checksums and boards that **we** build from our own test runs.
3. The image size, if it allows only one board.
4. A scan of the code, to rank the candidates.
5. A **trial run** of the best candidates: about a second of emulated time with
   no display. A wrong board usually jams, leaves its code or never makes a
   steady frame. The same run gives the line count for the TV standard.

A "Cartridge type" list in the Hardware pane shows the result and lets the user
change it.

### 6.4 The DPC

Activision's chip for *Pitfall II*, from its patent (US 4,644,495). The board is an F8
with 2K of display data beside the program. The chip answers the first 128 bytes of
both banks: A6 low to read and high to write, A5–A3 for what, A2–A0 for which of
eight data fetchers.

| Read | Gives |
| --- | --- |
| $1000–$1003 | a random number |
| $1004–$1007 | the music, 0 to 15 |
| $1008–$100F | the fetcher's data |
| $1010–$1037 | the same while its flag is up, else 0: plain, nibbles swapped, bits reversed, turned right, turned left |
| $1038–$103F | the flag, as $00 or $FF |

| Write | Sets |
| --- | --- |
| $1040–$104F | the fetcher's top, then its bottom |
| $1050–$1057 | the low 8 bits of its counter |
| $1058–$105F | the high 3 bits; for fetchers 5 to 7, bit 4 makes it a voice and bit 5 has the oscillator count it |
| $1070–$1077 | the random numbers back to 0 |

- **A fetcher** is an 11-bit counter that goes down by one after each read. Its flag
  goes up when the low 8 bits match the top, and down when they match the bottom.
- **A voice** counts down from its top to 0 and starts again, so it has top + 1 steps.
  Its flag is the wave. The three add 4, 5 and 6.
- **Random numbers** come from an 8-bit shift register that takes in bits 3, 4, 5 and 7
  together, inverted, on every access to the cartridge.

The patent leaves four things open. The image and the game settled them:

| Point | Answer | Evidence |
| --- | --- | --- |
| Which way the random numbers shift, and from what | Left, from 0 | **Firm:** the last 255 bytes of the image are that sequence exactly |
| Which way round the display data is | The image has the last address first | **Firm:** the picture is right this way and nonsense the other |
| The oscillator's speed | 20 kHz | **Good:** owners' measurements, and nearly every note of the music then falls within a tenth of a semitone of concert pitch. It is a resistor and a capacitor, so real cartridges differ. The patent prefers 42 kHz |
| "Turned" or "shifted", for two of the registers | Turned, as in the patent's table | Not known. The game does not use them |

Its "draw line" adder ($1004–$1005, $1060) is left out: the game does not use it.

### 6.5 The Supercharger

Starpath's cartridge has 6K of RAM and a 2K ROM that loads it from cassette. The byte
in its control register has the banks in bits 2–4 and, in bit 1, whether the RAM can
be written:

| Bits 2–4 | $F000–$F7FF | $F800–$FFFF |
| --- | --- | --- |
| 0, 4 | RAM 3 | ROM |
| 1 | RAM 1 | ROM |
| 5 | RAM 2 | ROM |
| 2 | RAM 3 | RAM 1 |
| 3 | RAM 1 | RAM 3 |
| 6 | RAM 3 | RAM 2 |
| 7 | RAM 2 | RAM 3 |

- **Writing.** An access to $F0xx latches xx. The address on the bus five **changes of
  address** later gets it. An access to $FFF8 makes it the control byte, and calls
  the write off.
- **The read that writes finds the new byte.** *Suicide Mission* crashes and *Sword
  of Saros* stays black without this. No document I read says so.
- **An image** has 8,448 bytes for each load: 8K of memory, of which the last 2K is not
  used, then a header with the start address, the control byte, how many blocks of 256
  bytes there are, the load's number, and from offset 16 where each block goes. Every
  header and block in the 14 local images has the right checksum.
- **The loader.** The ROM is Starpath's, so it is not here. A short program of ours takes
  its place: it has a load copied to RAM at once, and leaves the memory and registers
  as Starpath's does. A game asks for its next part at $F800, with its number in $FA.
- **The tape's place** is kept when the console is switched off. *Party Mix* needs that:
  its three loads all have number 0, and none asks for the next.

---

## 7. Input and interface

**Controllers**

| Controller | Host input | Phase |
| --- | --- | --- |
| Joystick, one button | The Joysticks pane: `fixedJoystick`, one fire button, two players | 3 |
| Paddles | The Mouse pane, as on the VIC-20, plus gamepad sticks | 5 |
| Keypads, driving controller | Later | 6 |

**Console switches.** The console has Power, TV type, Left and Right difficulty,
Select and Reset. Games need Reset to start, so these cannot be hidden in a menu:

- Draw the switch panel below the screen as the machine's `Keyboard`
  contribution, like the 5200's keypad, working from photographs.
- Give Select and Reset host keys. The function keys never reach a machine, so
  these are **1** and **2**.
- Save the difficulty and TV type switches as settings.

**Hidden panes:** tape, drives, BASIC, variables, system variables, fonts and
text. The debugger, memory, trace, sound and display panes all apply.

**Debugging** is where zx84 can add something:

- `chip_state` for the TIA (object positions, copies, motion, latches) and 6532;
- the beam log and `until_line`, with TIA registers named;
- the cartridge's board and current bank in the memory map.

**Snapshots** use zx84's own state format, as on the other Atari machines.

---

## 8. Phases

Each phase ends with `tsc`, `vitest` and `depcheck` all clean.

### Phase 1: a picture

The 6532 core, the memory map, the machine and frame loop, WSYNC, sync and
blanking, background and playfield, and registration so the all-machine tests
cover it.

*Done when:* our own test program draws a stable playfield, mid-line changes land
where the sources say, and the running cost is measured.

**Built.** What came out of it:

- **Cost.** Our playfield program, which rewrites six registers on every line,
  took 0.15 to 0.56 ms a frame depending on what else the computer was doing. In
  the same run it was always cheaper than a VIC-20 with no ROM. That is 30 to 110
  times real time, before the objects are added.
- **Frames.** Moving `frameEndT` during a running frame needed no driver change,
  and a stop and resume in such a frame leaves everything as a straight run does.
  Until a program makes its first sync, and after it stops making them, frames
  are 262 lines; only a program that is making syncs gets the longer limit (400).
- **Local images.** All 381 of the 2K and 4K images ran 70 frames with no crash
  and no jam. 376 settled on one line count, from 238 to 324. This checks the
  CPU, timer and frame loop only: nobody has looked at the pictures.
- **Provisional, for phase 3:** the colours (worked out from the hue angles), the
  picture window (lines 34 to 261), and NTSC only.
- **Not there yet:** the model is in the menu but not in the README, so
  `tools/check-readme-machines.ts` reports it until phase 5.

### Phase 2: the TIA objects

Players, missiles, ball, copies, HMOVE, vertical delay, priority and collisions,
plus the 6502 changes in §3.2.

*Done when:* the positioning and HMOVE tests, written from Towers' tables, pass.

**This is the decision point.** If the TIA cannot be made to pass, or costs too
much to run, stop here. No interface work will have been wasted.

**Built.** The tests pass, and *Cosmic Ark*'s stars, which depend on a late `HMOVE`,
come out right.

- **Cost.** Six real games took 2.5 to 3.2 ms a frame, 5 to 7 times real time.
- **A player reset during blanking** appears at pixel 3. Towers says 1; the
  schematics and *No$2600* say 3.
- **An `HMOVE` that ends on cycle 75** gives a comb here. No source settles it.
- **Extra clocks in the picture** merge with the object's own, as the schematics
  show, so the object ticks early and not twice.

### Phase 3: playable

Sound, joysticks, switches, 2K and 4K cartridges, F8, F6, F4 and Superchip, the
NTSC and PAL palettes, and the picture window.

*Done when:* the 2K and 4K images, except CommaVid's, have been swept headless, every failure is
explained, and you have tried it in the browser.

**Built**, all but your trying it.

- **The picture window** stays at lines 34 to 261 (NTSC) and 34 to 311 (PAL), which
  takes in nearly everything the local images draw.
- **Sound** adds the two channels in proportion. The console's own mixing squashes
  loud pairs; that is not modelled.
- **Programs with an unsteady picture** were explained one by one. Several lose count
  of their own lines, and the machine sheet lists them.

### Phase 4: the other cartridges

E0, 3F, FA, E7, F0, FE, UA and CommaVid, board detection with the trial run, and
the manual choice.

*Done when:* all 577 images outside the DPC and Supercharger rows of §6.1 have
been swept, with a list of any that fail and why.

**Built.** The 577 images were swept again after the last change to detection. None
jammed the CPU. One fails: ***CompuMate***, a computer keyboard with its own RAM
and bank switching. There is no table of checksums: the trial run was enough.

- **The bank a program starts in matters.** Some run only from the first bank, some
  only from the last, so the trial tries both ends.
- **Tigervision (3F) is only guessed for 8K images.** It runs parts of other makers'
  larger programs well enough to be mistaken for the right board.
- **A Superchip** is given to a program that stores to its addresses, and kept if the
  picture is no worse with it.
- **Boards found:** 378 plain, 3 CommaVid, 112 F8, 30 F6, 18 with a Superchip, 14 E0,
  7 3F, 5 FE, 4 FA, 3 E7, 2 UA and 1 F0.

### Phase 5: finish

Paddles, the drawn switch panel, snapshots, chip dumps, the machine sheet and
its pictures, README and credits.

**Built.**

- **Paddles** travel 240 lines, which is all that a dozen games measured look at.
- **The panel** is drawn from a photograph of the six-switch console, lettering and all.
- **The sheet has one picture**, of the panel. With no cartridge there is no boot
  screen, and a game's cannot be used.
- **Refreshing the page** starts the cartridge again and does not carry on, because the
  shell only restores machines that have a system ROM. That is left for its own change.

### Phase 6: optional, each on its own

- **DPC**, for *Pitfall II*. **Built:** §6.4.
- **Supercharger. Built** for `.bin` images: §6.5. All 14 local images run, and each
  part of the four that have more than one. Recordings of the tapes would need
  Starpath's ROM.
- *CompuMate*'s keyboard, RAM and board.
- Keypads and the driving controller.
- A software library, as for the Vectrex.

---

## 9. Testing and open questions

### Tests

Expected values come from the sources, never from running our own TIA.

- **6532:** the data sheet's worked example (52 written at ÷8) gives the flag
  time and the values read afterwards.
- **Playfield writes:** the table in §4.2, each value tried on time and one cycle
  late.
- **RSYNC:** blanking starts 9 colour clocks after the write.
- **Sound:** the repeat length of each `AUDC` code.
- **TIA positions:** Towers' table of CPU cycle against player pixel.
- **HMOVE:** every motion value in blanking, the comb, and the late HMOVE at
  cycle 74.
- **Frames:** 262 and 312 lines, a varying count, and no sync at all.
- **Cartridges:** each board switched by reads and by writes, and the extra RAM's
  read and write addresses.
- **CPU hooks:** the existing 6502, C64 and C128 tests must stay green.

Test programs are written by us. Game images are never committed; a sweep reads
them from the local collection.

### Hardware questions

All eight questions have a working answer. "Firm" means a primary document, a
circuit study, or two sources that agree.

| Question | Answer | Evidence |
| --- | --- | --- |
| Write to picture delay | §4.2 | **Firm** for the playfield. **Good** for graphics, enables and `VBLANK`: one clock either way is possible |
| Unused bits of a TIA read | Last bus value | **Firm** that the TIA drives only D7 and D6; the value left on the others is from forum reports |
| Timer read after expiry | The slow rate returns | **Firm** |
| RSYNC | Blanking 9 colour clocks later | **Firm:** Atari's timing sheet |
| Sound clock and counters | §4.4 | **Firm** |
| FE, and E0's last address | §6.2 | **Firm** for E0. **Good** for FE: forum reports, and the layout of the images |
| Read from an extra-RAM write address | Overwrites it | **Good:** *No$2600* and forum reports, but no board maker's document |
| UA and CommaVid | §6.2 | **Firm** for UA. **Good** for CommaVid: one game's code |

Still to be tested as we build:

| Point | Phase |
| --- | --- |
| A `WSYNC` written in the last cycle or two of a line. Atari's sheet has the CPU released 5 colour clocks before blanking, and the schematic lets the release win, so such a write may not wait a whole line. Built so: one ending on cycle 76 does not wait, and one ending on cycle 75 waits a cycle. Not checked on a console | 3, against games |
| The delay on colour register writes. No source gives one; built as the next pixel | 3, against games |
| The delay on `CTRLPF`. No source gives one; built as for the playfield bits | 3, against games |
| How `HMOVE` clocks merge with normal ones in the visible part of the line, which *Cosmic Ark*'s stars depend on | 2 |

### Risks

| Risk | Answer |
| --- | --- |
| TIA accuracy takes far longer than expected | The phase 2 decision point |
| Colour-clock stepping is too slow in turbo | Measured in phase 1; draw runs of unchanged pixels together if needed |
| 6502 changes disturb other machines | Opt-in hooks, off by default; the `JSR` order is the one shared change, and matches the real chip |
| Board detection picks wrongly | Trial run, our own table and a manual choice |

---

## 10. Decisions for you

| Decision | My recommendation |
| --- | --- |
| Start at all? | Commit to phases 1 and 2 only, then decide |
| Host a game library? | Leave it out of the first release |
| SECAM? | Leave it out until someone asks |
| Supercharger? | Built, after phase 5 |

---

## Sources

- Atari, *TIA Technical Manual* (scan; the timing sheets are page images 29–35):
  <https://archive.org/details/Atari_2600_TIA_Technical_Manual>
- *jigo2600* documentation, a study of the TIA schematics (BSD 2-Clause; used for
  facts, no code taken): <https://github.com/jigo2600/jigo2600/tree/master/doc>
- Frank Wolf and Dieter ("ttlworks"), *6530-004 dissected*:
  <http://retro.hansotten.nl/6502-sbc/6530-6532/tim-6530-004/6530-004-dissected/>
- Stella mailing list, October 2001, playfield write times:
  <https://www.biglist.com/lists/stella/archives/200110/msg00214.html>
- *6502* project fact sheet, playfield and graphics delays read from recorded
  pictures: <https://github.com/dbhq-uk/6502/blob/main/docs/atari-2600/facts/tia.md>
- CBS cartridge patent US 4,485,457: <https://patents.google.com/patent/US4485457A/en>
- AtariAge forum, FE switching (seen only as search extracts):
  <https://forums.atariage.com/topic/113449-fe-bankswitching>
- Andrew Towers, *TIA Hardware Notes* v1.0 (2003):
  <https://www.atarihq.com/danb/files/TIA_HW_Notes.txt>
- Steve Wright, *Stella Programmer's Guide* (1979), read in part:
  <https://alienbill.com/2600/101/docs/stella.html>
- *No$2600 / Atari 2600 Specifications*:
  <https://www.astro.physik.uni-potsdam.de/~mwendt/2600scene/specs.html>
- Rockwell R6532 data sheet:
  <http://www.ionpool.net/arcade/gottlieb/technical/datasheets/R6532_datasheet.pdf>
- Kevin Horton, *Cart Information* v6.00 (1997), read in part:
  <https://patpend.net/technical/a2600/sizes.txt>
- David Crane, patent US 4,644,495, *Video memory system* (the DPC; the claims were not
  read in full): <https://patents.google.com/patent/US4644495A/en>
- Christopher Salomon, Supercharger technical notes (1997), with Starpath's own texts:
  <https://stella.wikidot.com/starpath-supercharger>
- AtariAge forum, Kevin Horton on the Supercharger's writes (seen only as search
  extracts): <https://forums.atariage.com/topic/194795-fpga-supercharger-programming/>
- AtariAge forum, owners' measurements of the DPC's pitch (seen only as search extracts):
  <https://forums.atariage.com/topic/192892-pitfall-ii-does-it-sound-the-exact-same/>
- Paul Slocum, *Atari 2600 Advanced Programming Guide* (2004):
  <https://www.qotile.net/minidig/docs/2600_advanced_prog_guide.txt>
