# Plan: Philips Videopac G7000, Magnavox Odyssey² and Videopac+ G7400

Status: **phases 1 to 5 built (2026-12-30).** The G7000, Odyssey² and G7400 are complete:
see [the machine sheet](../machines/philips-videopac.md). They are tested headless and
tried in the app. §9 has the results. Both BIOSes are on R2 (§7).

One hardware family, sold in Europe as the Philips Videopac G7000 and in the US
as the Magnavox Odyssey². The G7400 (Videopac+) is the same console with a second
picture chip behind the first.

Three things make it unlike the machines zx84 already runs:

- **A new CPU family.** The Intel 8048 is a microcontroller. Program memory, its own
  64 bytes of RAM, and external RAM are three separate address spaces.
- **A new video and sound chip.** The Intel 8244 (NTSC) or 8245 (PAL) draws a grid,
  characters from a built-in set and four sprites. It has no screen memory.
- **It is a console with a keyboard.** Most games start by asking for a number key,
  so the keyboard is part of "playable".

[`docs/adding-a-machine.md`](../adding-a-machine.md) is the definition of done.
The machine sheet is `docs/machines/philips-videopac.md`.

> Other emulators are **behaviour references only**. MAME (BSD-3-Clause) was read for
> this plan. O2EM and the FPGA cores were not. No code or tables are to be copied.

---

## 1. Models

| Model id | Console | TV | When |
| --- | --- | --- | --- |
| `g7000` | Philips Videopac G7000 | PAL | Phase 3 |
| `odyssey2` | Magnavox Odyssey² | NTSC | Phase 3 |
| `g7400` | Philips Videopac+ G7400 | PAL | Phase 5 |
| `jo7400` | Brandt Jopac JO7400, French BIOS | SECAM, 50 Hz | Phase 6, small |

The new kind is `videopac`. The G7000 and Odyssey² use the same BIOS image; only the
clocks, the video chip and the board around it differ. Left out: the C52 (French
G7000, needs its own BIOS), the G7200 (a G7000 with a built-in monitor) and the
Odyssey³, which was never sold.

---

## 2. The hardware

| | G7000 | Odyssey² | G7400 |
| --- | --- | --- | --- |
| Crystal | 17.734476 MHz | 7.15909 MHz | 5.911 and 8.867 MHz |
| 8048 clock | crystal ÷ 3 = 5.911 MHz | crystal × ¾ = 5.369 MHz | 5.911 MHz |
| Instruction cycle (÷ 15) | 2.537 µs | 2.794 µs | 2.538 µs |
| Video chip clock | crystal ÷ 5 = 3.547 MHz | crystal ÷ 2 = 3.580 MHz | 3.547 MHz |
| Half-dots per line | 456 | 455 | 456 |
| Lines per frame | 313 | 263 | 313 |
| Frame rate | 49.70 Hz | 59.83 Hz | 49.70 Hz |
| CPU cycles per line | 25⅓ | 22¾ | 25.33 |

**The useful result:** one CPU cycle is exactly **18 half-dots** on the G7000 and **20**
on the Odyssey². Both chips can therefore share one integer time base. The G7400 has
two crystals and comes to 18.001, so 18 is close enough there. The Jopac comes to 18.08,
which is not, and needs a fraction.

### Memory

| Space | Size | Reached by |
| --- | --- | --- |
| Program | 4K: BIOS at `$000–$3FF`, cartridge at `$400–$FFF` | Instruction fetch, `MOVP`, `MOVP3` |
| Internal RAM | 64 bytes: registers, 8-level stack, data | `@R0`, `@R1` |
| External | 256 addresses: RAM or the video chip, as port 1 selects | `MOVX` |

### Port 1

| Bit | Low selects | Note |
| --- | --- | --- |
| P10, P11 | — | Cartridge bank |
| P12 | Keyboard and joysticks | |
| P13 | Video chip | |
| P14 | External RAM, 128 bytes at `$00–$7F` | |
| P15 | EF9341, on the G7400 | Unused on the others |
| P16 | — | High: reads come from RAM and writes go to the video chip, to copy quickly |
| P17 | — | Brightness gate |

### Keyboard and joysticks

P20–P22 choose one of six key rows. A priority encoder returns the key's column on
P25–P27, with P24 low if any key is down. Row 0 also puts the **right** joystick on the
bus, and row 1 the **left**. Reset is wired to the CPU's reset pin.

### Interrupts and T1

- `INT` comes from the video chip at the start of vertical blanking, and reading
  `$A1` clears it.
- `T1` carries the blanking signal. Games start the 8048's counter on it to be
  interrupted on a chosen line.

---

## 3. The CPU

New commodity core: `src/cores/mcs48.ts`, plus `src/debug/mcs48/`
(disassembler, service, trace), a `machines/shared/mcs48-machine-base.ts`, and
`'mcs48'` in `CpuFamily`. The 6809 went in the same way for the Vectrex.

Points to get right, from Intel's manual:

- The interrupt is **level-triggered**, and one level deep until `RETR`.
- If the external and timer interrupts arrive together, the external one wins. The timer
  request stays latched. `DIS TCNTI` clears it.
- `STRT T` clears the ÷32 prescaler. Reset does not clear the counter.
- `JTF` clears the overflow flag. The flag and the interrupt request are separate.
- `SEL MB1` takes effect at the next `JMP` or `CALL`. Address bit 11 is forced to 0
  inside an interrupt.
- `ANL`/`ORL` on a port work on the output latch, not on the pins.
- A conditional jump samples its pin or flag in its first cycle, not when it jumps.
- `MOVX` writes at the end of its first cycle and reads early in its second. That is
  9 dots' difference on screen.

**One known trap.** MAME's notes record tests on a real 8048 which show its timer one or
two cycles later than MAME's. The tests are listed there, so they become our expected
values: with the counter at `$FF`, `MOV A,T` still reads `$FF` after 31 `NOP`s and reads 0
after 32.

**Debugging three address spaces.** The memory interface assumes one 64K space.
Proposed mapping, needing no change to the generic panes or MCP tools:

| Space | How it appears |
| --- | --- |
| Program | `$0000–$0FFF` |
| Internal RAM | `$1000–$103F`, and as a named region |
| External RAM | `$2000–$207F`, and as a named region |
| Video chip and ports | The CPU's I/O ports: `MOVX` is port `$00–$FF` |

Treating `MOVX` as port access makes port watchpoints, `port_in`/`port_out` and the
"portio" trace show every video register write.

---

## 4. The 8244/8245

Custom silicon used only in this family, so it lives in
`src/machines/videopac/vdc.ts`, with sound beside it in `vdc-sound.ts`.

### What it draws

- **Grid:** 9 × 8 cells, with each line segment on or off, optional dots, and a fill mode.
- **Characters:** 12 single and 4 groups of four, from 64 built-in 8 × 8 shapes.
- **Sprites:** four, 8 × 8, one colour each, with double size and half-dot shifts.
- **Collisions:** the program picks objects in `$A2` and reads back what they hit.

### How to model it

**Draw as the beam moves.** Before each register access, catch the chip up to that
half-dot with the old values. Do not draw whole frames from the final registers, because
games change colours and shapes part-way down the screen.

**Keep the chip's own state.** Each character or sprite starts when its line comes
round, then runs its own row counter until its end signal. *Backgammon* turns the
display off to skip that end signal, and so draws more characters than there are
registers. MAME does not reproduce this. Per-object state should make it work without a
special case.

Rules to honour:

- Object registers cannot be read or written while the display is on, nor grid
  registers while the grid is on. Sprite shapes always can.
- The start row of a character depends on both its Y position and its pointer.
- On NTSC, characters whose Y is below `$0E` do not appear.

### The PAL frame

The 8245 itself makes a 263-line frame. The G7000's board stretches it. The service
manual shows the following:

1. Vertical blanking starts, and a flip-flop on the board pulls `INT` low.
2. About 1.4 ms later the board puts the 8245 into slave mode and counts **50 lines**
   itself, which gives 313.
3. Only the board's decoder sees the read of `$A1` that clears the flip-flop. It looks
   at the address and P16, not at which chip is selected.
4. If the program never reads `$A1`, the flip-flop clears itself when slave mode starts.
5. `T1` is horizontal OR vertical blanking (IC668c). In slave mode the vertical line
   carries inverted sync, which only drops inside horizontal blanking. So `T1` stays high
   and **the counter does not count the 50 lines**.

Model those as separate parts, not as "an NTSC chip with more lines". MAME lists its
approximate PAL timing as the likely cause of several faults.

### Sound

One channel: a 24-bit shift register clocked every 4 or 16 lines, 16 volume steps and an
optional noise tap. It runs lazily to the CPU cycle. The real chip sets volume by pulse
width; we use the average level, so there is nothing to filter.

---

## 5. The G7400's second picture

A Thomson EF9340 and EF9341 draw a 40 × 25 character screen of 8 × 10 cells, with
double height and width, blinking, and characters the program can define. It has its own
RAM, reached through a mailbox. An Intel 8243 port expander decides, colour by colour,
which picture shows through the other.

- `src/cores/i8243.ts`: a small commodity core, reached by the 8048's `MOVD`.
- `src/machines/videopac/ef9340.ts`: from Thomson's 1981 data sheet, which gives the
  registers, timing and character shapes.
- The mailbox's busy flag clears when the chip next gets the bus: at most 4 window
  periods (4.5 µs) with its display off, or 44 (50 µs) with it on. MAME clears it at once. Ours waits.

---

## 6. Cartridges

Of the 200 cartridge images MAME lists for the family, **186 need no special board**.
Files have no header, so size and checksum decide.

| Board | Images | How it works | Phase |
| --- | --- | --- | --- |
| Plain 2K, 4K, 8K | 186 | P10 and P11 choose a 2K bank | 3 |
| Latch, 12K or 16K | 4 | A write to `$80–$FF` sets the bank; P10 enables it | 5 |
| Videopac 31 and 40 | 3 | Half of a 4K ROM is read as data by `MOVX` | 4 |
| *Kill the Attacking Aliens* | 1 | 3K banks | 4 |
| The Voice, and one game with its own speech ROM | 2 | §8 | 6 |
| Service test cartridges | 2 | Plain, and latch with a two-digit display | 4, 5 |
| Chess Module C7010, Home Computer Module C7420 | 2 | A second processor in the cartridge | 7 |

**File order matters for the 12K images.** They hold 4K then 8K, and must repeat from
`$1000` to fill 16K.

---

## 7. Files

### What is in `N:\collections\retro\Philips`

36 zips, all from TOSEC's Videopac+ set. I checked every image against the known dumps:

- both Videopac+ BIOSes: **G7400** (`e20a9f41`) and **Jopac** (`11647ca5`);
- 34 cartridges. 33 match a known good dump: 27 at 8K, two at 4K and four latch boards.
  The other is a *Trans American Rally* that TOSEC marks as bad.

That is enough to build and test the G7400.

### The G7000 BIOS, found

It was inside `VideopacEmulator.tap.zip`, a Videopac emulator for the Spectrum, in
`N:\collections\retro\Sinclair\Spectrum\misc`. Its author had changed the first three
bytes to `00 84 00`. Put back to `84 00 00`, all 1,024 bytes match `8016a315`. The same
tape holds 14 G7000 games. Its character shapes do not match the chip's checksum, so
they were not used.

### The character set, found

Whipmywillows' public-domain picture of the set, on Wikimedia Commons, matches the
published dump's CRC-32 and SHA-1 once three rows are corrected. It is in
`src/machines/videopac/charset.ts`.

### Still needed

| File | Size | CRC-32 | Without it |
| --- | --- | --- | --- |
| Philips service test cartridges | 2K, 8K | `3fb92bf1`, `b72b1494` | We lose the best check on PAL and timer accuracy |
| The Voice: chip ROM and speech ROM | 2K, 16K | `4bb43724`, `509367b5` | No Voice |
| Home Computer Module: second ROM (we have the 2K one, `8e824b98`) | 16K | `939f0e4c` | No C7420 |
| Chess Module: second ROM (we have the 2K one, `77066338`) | 8K | `45080245` | No C7010 |

The EF9341's character set is not on the list. MAME's copy was itself typed in from the
data sheet, so we should do our own from the same pages.

The G7000 and G7400 BIOSes went on R2 on 2026-12-30, as `roms/videopac/g7000-bios.rom`
and `roms/videopac/g7400-bios.rom`.
Game images are never committed.

---

## 8. Sound add-on: The Voice

The Voice plugs into the cartridge slot and has a slot of its own. It uses the SP0256,
which zx84 **already has** for the Currah µSpeech. What is missing is small:

- let `Sp0256` load a second ROM outside its internal 2K;
- a peripheral that sends writes to `$80–$FF` to it, uses data bit 5 as its reset, and
  puts its ready line on `T0`.

It would be an entry in the Peripherals pane, for the G7000 and Odyssey².

---

## 9. Phases

Each ends with `tsc`, `vitest` and `depcheck` clean.

### Phase 1: the 8048

The core, disassembler, debug service and trace. Nothing visible.

*Done when:* every instruction is tested against Intel's manual, and the timer and
interrupt tests give the real-chip values in §3.

**Done.** Both real-chip figures come out right.

### Phase 2: a picture

The machine, frame loop, 8244 and 8245 drawing, collisions, the PAL frame, and
registration.

*Done when:* our own test program draws every kind of object in the right place, register
changes land on the right half-dot, and the G7400 BIOS reaches its opening screen as far
as the 8245 draws it. This is the first look at real software.

**Done, with one surprise.** The G7400 BIOS writes "SELECT GAME" with the *second*
picture chip, so its opening screen gives the 8245 nothing to draw. It also waits for
that chip before going on, so on our G7000 it stops there. A scratch harness outside the
repo stood in for that chip, a cartridge slot and one key, and ran the 30 local plain
cartridges for 900 frames each:

- On the G7000, 29 draw a recognisable 8245 picture, some with parts missing that the
  second chip draws. The blank one is *Trans American Rally*, the bad dump.
- *Killer Bees* changes colours part-way down the screen and looks right.
- On the Odyssey², *The Blobbers* and *Syracuse* break up and a few others shift. MAME's
  notes say PAL games do this on the 8244's shorter blanking. We have no real picture to
  compare.
- A frame takes about 0.5 ms, so drawing by half-dots is fast enough.

Not checked: the running app, any G7000 or Odyssey² cartridge, *Backgammon*, or the
picture against a real console. The four latch-board cartridges were not run.

### Phase 3: playable

Sound, keyboard, joysticks, Reset, plain cartridges, palettes and picture window, for
`g7000` and `odyssey2`.

*Done when:* the available cartridges have been swept headless, each failure is
explained, and you have tried it in the browser.

**Built, and since tried in the browser.** Each cartridge was started with key 1 and
then played with both joysticks for 900 frames, through the console's own services:

- All 14 base-model games play on both models.
- Of the 30 plain Videopac+ cartridges, 27 play on the G7000. *Norseman*, *Moto-Crash*
  and *Trans American Rally* do not. They call routines that only the G7400's BIOS has,
  without checking for them. MAME lists the first and last as not playable on a Videopac.
- A frame takes between 0.3 and 1.5 ms.
- One palette, the chip's own on-or-off colours. No choice of palettes was added.

The Videopac+ cartridges were not run again on the Odyssey².

### Phase 4: finish the G7000 and Odyssey²

- On-screen keyboard, drawn from photographs. The G7000's is a flat membrane.
- Native snapshots, chip dumps for `chip_state`, beam log register names.
- The Videopac 31/40 and *Kill the Attacking Aliens* boards.
- Machine sheet, pictures, README and credits.

**First PR here.** It is a complete machine without the G7400.

**Built, and since tried in the browser.**

- The keyboard is one flat sheet with 49 keys, the same on both models. Each has its own
  case behind it.
- A snapshot was taken in the middle of all 14 base games on both models, and of the 30
  Videopac+ cartridges on the G7000. Each played on identically for 160 frames in a second
  console. RESET returned every one to its opening screen.
- The special-board cartridges were tested with made-up images at first. Real ones have
  since been run, and all work.
- A sweep of 161 more images found one fault. *Dynasty* showed three of its eight rows on
  the Odyssey²: it turns the display on part-way through a row's first line, and the chip
  model wanted it on from the start of that line. Objects now start either way.

### Phase 5: the G7400

EF9340/41, 8243, picture mixing, the latch board, and its different keyboard.

*Done when:* all 33 good local cartridges have been swept and checked by eye.

**Built, and tried in the browser.**

- All 33 cartridges start, draw their backgrounds and take key 1 and the joysticks. A
  snapshot taken in each plays on identically.
- The 161 images were run again on the G7400. 160 run and the over-long one is refused.
- The page is 255 lines down to its end, 12 more than the 8245 draws, and *Norseman* and
  *Satellite Attack* put things there. The G7400's picture is that tall.
- The latch: three bits choose one of eight 2K banks while P10 is low, and the last bank is
  there while it is high. P11 has no say. A copy from RAM to the 8245 does not reach it;
  *Neutron Star* depends on that.
- *Interpol*, an unfinished prototype, only starts with key 0.

### Phase 6: add-ons

The Voice, and the Jopac model.

### Phase 7: optional, each on its own

- **Home Computer Module C7420.** A Z80, 16K of RAM, BASIC and a cassette port in a
  cartridge. It turns the G7400 into a computer, and zx84 has the Z80 and the tape deck.
- **Chess Module C7010.** An NSC800, which runs Z80 code, with 2K of RAM.
- A software library, as for the Vectrex.

---

## 10. Decisions for you

| Decision | My recommendation |
| --- | --- |
| How far to commit? | Phases 1 to 4 as the first PR, then the G7400 as a second |
| Character set inside the 8244 | Settled: the real one is built in (§7) |
| Which joystick is player 1? | It varies by game. Default to the right one, with a "Swap joysticks" switch |
| Overlapping characters | Real chips glitch when characters overlap, and a few games show it. Leave it until the rest is right |

### Interface notes

- **Host keys clash.** Letters and numbers belong to the console's keyboard, so the
  joysticks use the arrow keys, Space and gamepads.
- **Hidden panes:** tape, drives, BASIC, variables, system variables. The keyboard stays.
- **Pixel shape** per half-dot: `pixelAspectX` about 0.86 on NTSC and 1.04 on PAL.
- **Colour signal:** exact on the single-crystal models, at ½ carrier cycle per half-dot
  on the Odyssey² and ⅝ on the G7000. Leave it out on the G7400.

---

## 11. Risks and open questions

| Risk | Answer |
| --- | --- |
| 8245 timing is only partly documented | The service manual covers the board. The test cartridge would check the chip |
| Games that change registers mid-line | Drawing by half-dot from the start, not added later |

| Open question | Evidence so far |
| --- | --- |
| Does an object start if the display is off for all of its first line? | We say no. MAME draws it. *Dynasty* shows that it does start if the display comes on during that line |
| What does `$A4` read during the 50 added lines? | We hold it at 263, as MAME does. The schematic does not say |
| Does the 8245 interrupt on sound and on each line? | MAME's notes: the 8244 does neither, and the 8245's test cartridge expects the sound one. We give the 8245 the sound interrupt only |
| Does bit 6 of `$AA` stop the sound after one pass? | Boris says yes. MAME's authors, who tested an 8244, say it always loops, and we do the same. *Terrahawks* and *Nightmare* clear the bit, so they would show it |
| Is Y latched when X is read? | Tests on an 8244 say yes, but the 8245 test cartridge contradicts them |
| Are there 262 or 263 lines on NTSC? | Boris says about 262, MAME says 263. The PAL sum, 263 + 50 = 313, favours 263 |
| Where exactly does the G7400's page sit against the 8245's picture? | At half-dot 15 of line 5, as MAME has it. The games' scenery and moving objects line up there. The service manual would settle it |

---

## Sources

- Philips, *G7000 Service Manual*: schematic, waveforms, keyboard matrix.
  <http://videopac.org/G7000/g7000servicemanual.pdf>
- Intel, *MCS-48 Family User's Manual*, July 1978:
  <https://bitsavers.trailing-edge.com/components/intel/8048/9800270D_MCS-48_Family_Users_Manual_Jul78.pdf>
- Daniel Boris, *Odyssey 2 Technical Specs* 1.1 (1998):
  <https://atarihq.com/danb/files/o2doc.pdf>
- Thomson-EFCIS, *EF9340/EF9341* data sheet (1981):
  <https://www.retronik.fr/DOCUMENTS/Composants/THOMSON-EFCIS/1981_THOMSON-EFCIS_EF9340-9341.pdf>
- MAME, `philips/odyssey2.cpp`, `i8244.cpp`, `ef9340_1.cpp`, `mcs48.cpp`,
  `bus/odyssey2/` and `videopac.xml`, for behaviour, known faults and checksums:
  <https://github.com/mamedev/mame>

Not read: Sören Gust's G7000 notes. His site is down, and the Internet Archive refused
automated access.
