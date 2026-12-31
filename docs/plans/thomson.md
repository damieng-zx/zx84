# Plan: Thomson MO5 and TO7/70

Status: **phases 1 and 2 are done, and phase 0 for both machines (2026-12-30).** The MO5
boots its real ROM to BASIC, and the TO7/70 its menu and then BASIC from a cartridge.
Phase 3 (tape), phase 4 (the add-ons), phase 5 (disks) and phase 6 (the finish) are done
too. Both start in the running app; its sound has not been listened to.

There is one new machine kind, `thomson`, in `src/machines/thomson/`, with two
models:

- `mo5`: Thomson MO5 (1984). 48K RAM, BASIC in ROM.
- `to770`: Thomson TO7/70 (1984). 64K RAM, BASIC on a cartridge.

They share the CPU, the picture format, the key matrix, the add-ons and the PIA
type. They differ in memory map, interrupts, attribute byte, tape encoding and
one chip (the TO7/70's MC6846). So this is one folder with a shared base class
and two boards, not two kinds.

**Order: the MO5 first.** It needs no new chip and no cartridge to reach BASIC.
The TO7/70 then adds the MC6846, RAM banking and the cartridge slot.

**Out of scope:** TO7 (1982), TO8, TO8D, TO9, TO9+, MO6, MO5E, MO5NR, the Arabic
TO7/70, the video overlay card, the modem, the network and the QDD drive. The
original TO7 would be a cheap third model later: 8K of base RAM, a 6-bit colour
plane, no readable gate array and a different keyboard scan.

Follow [`docs/adding-a-machine.md`](../adding-a-machine.md) for the definition of
done.

### Where the facts come from

| Tag | Source |
| --- | --- |
| (M) | MAME's Thomson driver, video, tape, disk and extension files, read 2026-12-30 for behaviour only. No code may be copied (AGENTS.md) |
| (F) | Logicielsmoto forum threads 386, 463 and 179: owners' notes and some tests on real machines |
| (R) | README of the MO5_virtuel project, which cites Thomson's *Manuel technique du MO5*. That project is GPL-3.0: **do not read its source** |
| (W) | Wikipedia's Thomson pages, which cite Oury, *Manuel Technique du MO5* (Cedic, 1985) |
| (O) | Michel Oury, *Manuel technique du MO5* (Cedic, 1984), read 2026-12-30: `archive.org/details/manuel-technique-du-mo-5` |
| (T) | Thomson/SAVEMA's service manual for the MO5, with both boards' schematics: `archive.org/details/documentation-technique-micro-ordinateur-mo-5` |
| (O7) | Michel Oury, *Manuel technique du TO7 et TO7-70*, read by eye 2026-12-30: `archive.org/details/manuel-technique-du-to-7-to-7-70` (a scan with no text) |
| (D) | Motorola, *Microprocessors Data Manual* (1981), pages 4-480 to 4-496: the MC6846 |
| (ROM) | The machines' own ROMs, disassembled with `src/debug/m6809/` |
| (?) | From memory or inferred. Do not build on it until checked |

The MO5 facts rest on (O), (T) and (ROM), and the TO7/70 ones on (O7) and (ROM). The
add-ons still rest on (M). DCMOTO refuses automated requests.

---

## 1. The hardware

### Side by side

| | MO5 | TO7/70 |
| --- | --- | --- |
| CPU | 6809E, 1 MHz | 6809E, 1 MHz |
| RAM | 16K video + 32K | 16K video + 16K fixed + 2 × 16K banked; 64K extension adds 4 banks |
| ROM | 16K: BASIC + monitor | 6K: 2K inside the MC6846 + 4K monitor |
| Chips | one MC6821, gate array | one MC6821, one MC6846, gate array |
| Picture | 320×200, 16 colours, two per 8×1 cell | same |
| Sound | 1-bit buzzer | 1-bit buzzer |
| Periodic interrupt | 50 Hz from the video | MC6846 timer |
| Tape | 1200 baud, decoded by the ROM | 900 baud FSK, demodulated in hardware |

### Memory maps (M)

| MO5 | Contents |
| --- | --- |
| `0000–1FFF` | Video RAM: pixels or colours, chosen by PIA PA0 |
| `2000–9FFF` | 32K RAM |
| `A000–A7BF` | Extension ROM (disk controller) |
| `A7C0–A7C3` | System PIA |
| `A7CB` | RAM extension register (write) |
| `A7CC–A7CF` | Game extension PIA |
| `A7D0–A7DF` | Disk controller |
| `A7E4–A7E7` | Gate array |
| `B000–EFFF` | Cartridge, or extension RAM, or internal ROM (`C000` up) |
| `F000–FFFF` | Monitor ROM |

| TO7/70 | Contents |
| --- | --- |
| `0000–3FFF` | Cartridge, up to 4 banks of 16K |
| `4000–5FFF` | Video RAM: pixels or colours, chosen by MC6846 P0 |
| `6000–9FFF` | 16K fixed RAM |
| `A000–DFFF` | Banked RAM, 16K at a time |
| `E000–E7BF` | Extension ROM (disk controller) |
| `E7C0–E7C7` | MC6846 registers |
| `E7C8–E7CB` | System PIA |
| `E7CC–E7CF` | Game extension PIA |
| `E7D0–E7DF` | Disk controller |
| `E7E4–E7E7` | Gate array |
| `E800–EFFF` | ROM inside the MC6846 |
| `F000–FFFF` | Monitor ROM |

The two I/O blocks have the same layout at `A7C0` and `E7C0`, so the extension
cards are one implementation with a base address.

### System PIA and MC6846 lines

| Function | MO5 | TO7/70 |
| --- | --- | --- |
| Video page | PIA PA0 | 6846 P0 |
| Border colour | PIA PA1–PA4 | 6846 P4–P6, plus P2 inverted as bit 3 |
| Light pen button | PIA PA5 | 6846 P1 |
| Tape out | PIA PA6 | 6846 timer output (CTO) |
| Tape in | PIA PA7 | 6846 P7 |
| Tape motor | PIA CA2, low = on | PIA CA2, low = on |
| Buzzer | PIA PB0 (ROM, T) | 6846 CP2 |
| Keyboard select | PB1–PB3 column, PB4–PB6 row | PB0–PB2 row |
| Keyboard read | PB7, 0 = pressed | PA0–PA7, 0 = pressed |
| Small-letters lamp | none found | 6846 P3, 1 = lit (O7) |
| RAM bank | `A7CB` | PB3–PB7 |
| Light pen pulse | PIA CA1 | PIA CB1 (O7) |
| Video overlay | PIA CB2, 1 = normal picture (O) | the same (O7) |
| 50 Hz video pulse | PIA CB1, rising edge (ROM) | none. CA1 has the gate array's INIT signal, high for the 200 lines of the picture (O7) |
| Not used | | 6846 CP1 goes to the extension bus; its timer's clock and gate inputs are tied low (O7) |

**PIA registers (M).** The register selects are crossed on every PIA of both
machines: port A, port B, control A, control B. An owner's note that calls `A7C2`
the tape motor's register agrees (F).

**Interrupts (M).** On the MO5, the system PIA's IRQA drives **FIRQ** (light pen)
and its IRQB drives **IRQ** (50 Hz). On the TO7/70 both PIA outputs drive FIRQ,
and the MC6846 drives IRQ. The game extension's PIA drives IRQ on both.

**TO7/70 RAM banks (M, O7 agree).** PB & `F8`: `F0` bank 0, `E8` bank 1 (internal);
`18`, `98`, `58`, `D8` banks 2–5 (extension); `F8` none. So PB3 low selects bank 0, PB4
low bank 1, and PB5 low the extension, with its bank in PB6 and PB7. The manual's own
routine leaves 0 in the latch and switches with the direction register.

**MO5 `A7CB` (M, R agree).** Bits 0–1 bank, bit 2 puts RAM at `B000–EFFF` in place
of BASIC, bit 3 enables writes. With a 64K cartridge in, bit 2 instead gives bits 0–1
the cartridge's bank (M, and Colocalc's code). The reset line leaves it alone (M). (R) also uses bits 4–6 for larger extensions; the
64K one doesn't need them.

### Video

- **Cells.** 40 cells a line, 200 lines. Each cell is one pixel byte and one
  colour byte at the same address in the two 8K pages. Pixel bit 7 is leftmost,
  and a 1 shows the foreground (M).
- **MO5 colour byte (M):** bits 7–4 foreground, bits 3–0 background.
- **TO7/70 colour byte (M):** bits 0–2 background, bits 3–5 foreground, bit 6
  foreground intensity, bit 7 background intensity. The intensity bits are
  inverted: **1 is the full colour, 0 the pastel one**. That is also the only
  reading that suits the TO7, whose colour RAM always returns both bits as 1 and
  which has only the 8 full colours.
- **Colours:** bit 0 red, bit 1 green, bit 2 blue, bit 3 pastel, on both.
  0–7 are black, red, green, yellow, blue, magenta, cyan and white; 8–15 are grey,
  pink, light green, light yellow, light blue, light magenta, light cyan and
  **orange**. Orange replaces "pastel white". Take the levels from the MO5 manual's
  table (W) for both.
- **Timing (M, F agree):** 64 cycles a line, 312 lines, 19,968 cycles a frame
  (50.08 Hz). A line has 40 cycles of picture and 7 of border each side. One cycle
  is one cell, so cell-accurate drawing costs almost nothing.
- **Frame events on the MO5 (O figure 16, T figure 5; they agree).** The gate array
  counts 40 a line, so its counter values give the lines, from the first picture line:

  | Counter | Line | Event |
  | --- | --- | --- |
  | `0000` | 0 | picture starts |
  | `1F40` | 200 | picture ends |
  | `2670` | 246 | blanking starts |
  | `26C0` | 248 | frame sync starts |
  | `2718` | 250 | frame sync ends, 2½ lines later |
  | `2A58` | 271 | blanking ends |
  | `30C0` | 312 | wraps to 0 |

  So 46 lines of border show below the picture and 41 above.
- **Within a line (T):** 40 cycles of picture, 6.5 of border, 12 blanked (sync is
  5 of them), then 5.5 of border.
- **The 50 Hz interrupt (T):** composite sync passes an RC filter (24 kΩ, 1 nF) that
  only the long frame pulse gets through, and triggers a 74LS221 whose output is CB1.
  It rises 10–20 µs after frame sync starts, and stays high about 0.33 ms (10 kΩ,
  47 nF). Frame sync starts in the blanking before line 248, so the picture starts
  **64 lines** after the interrupt, give or take a few cycles.
- **Wait states: none (O, T).** Video reads RAM while E is low, the CPU while it is
  high, every cycle. A write therefore lands after that cycle's video read.

**Gate array reads:** `+2` bit 6 is set during the 40 active cycles, `+2` bit 7 is
bit 3 of the counter of cycles within a line, and `+3` bit 7 is set during the 200 active lines
(M, F agree). Software synchronises to `+3` bit 7. `+0`/`+1` are the position
counter. (M) lets it be read at any time, but a test on a real machine found it
latched only by the light pen (F, thread 463). **Follow the hardware test.**

### Keyboard

Both machines use one matrix of 8 rows (M). The MO5 reads one key at a time and
the TO7/70 a whole row; in both, row = 7 − the selected value.

| Row | 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0 | SHIFT | BASIC (MO5) | | | | | | |
| 1 | W | ↑ | C | CLEAR | ENTER | CTRL | ACC | STOP |
| 2 | X | ← | V | Q | * | A | + | 1 |
| 3 | SPACE | ↓ | B | S | / | Z | - | 2 |
| 4 | @ | → | M | D | P | E | 0 | 3 |
| 5 | . | HOME | L | F | O | R | 9 | 4 |
| 6 | , | INS | K | G | I | T | 8 | 5 |
| 7 | N | DEL | J | H | U | Y | 7 | 6 |

Check it against each monitor's own key table. The keyboards are AZERTY, so set
`typedCharacters: true`: the character picks the key, not the PC key's position.
Accents are typed as ACC and then a letter.

### Tape

| | MO5 | TO7/70 |
| --- | --- | --- |
| Rate | 1200 baud, 833 µs a bit | 900 baud, 1.11 ms a bit |
| Signal | Level change at every bit boundary; a 1 has another in the middle | 0 = 5 cycles at 4500 Hz, 1 = 7 cycles at 6300 Hz |
| Framing | None, MSB first | Start bit 0, 8 bits LSB first, 2 stop bits |
| Leader byte | `01` | `FF` |
| Sync | `3C 5A` | `01 3C` |
| Block | type, N, N−2 data bytes, checksum | type, N, N data bytes, checksum |

Types are `00` name, `01` data and `FF` end. A name block holds an 8-character
name, a 3-character extension, a type (0 BASIC, 1 data, 2 machine code) and an
ASCII flag.

- **MO5:** the CPU reads the raw level, so a pulse deck and the ROM are enough.
- **TO7/70:** hardware turns the tones into a data bit on P7, so the machine needs
  a tone classifier. `shared/cassette-fsk.ts` does this, but its limits are fixed
  for 1200/2400 Hz; they become constructor options.
- **`.k7`** is the ROM's byte stream for either family, with no header. A leader of
  `01` then `3C 5A` is MO; `FF` then `01 3C` is TO. Real files carry flaws that the
  codec must accept: stray `DCMOTO` or `DCMO5` text between blocks, blocks hidden in
  trailing data, and custom loaders after the last standard block (M).
- **Checksums:** the MO5's count takes in itself and the checksum, and data and
  checksum add up to 0. The TO7/70's counts the data only, and its checksum is
  type + count + data (ROM, and every tape in both sets).
- **What the images leave out**, found by running 445 of them:
  - Leaders cut to one byte. BASIC is still busy when so short a one goes by.
  - The silence after a file's end block and before a game's own loader. After a
    BASIC file, BASIC links its lines before it stops the motor: 1.2 s for 10K.
  - Bits out of step with the bytes, on the MO5 only, as its tapes have no framing.
  - A loader's own blocks look like standard ones with a wrong checksum. SoftBook's
    has over 1,500 on a tape, back to back.
- **Name block:** byte 11 is the type, 12 is `FF` for text, and 13 is not 0 when the
  motor stops after each block.
- The two formats can't be read by the other machine. Dropping the wrong one must
  say so ("This tape is for the TO7/70"), not fail quietly.

### Cartridges

- **TO7/70 (`.m7`, `.rom`):** 16K at `0000`, up to 4 banks. A write to
  `0000–1FFF` picks the bank from the low two address bits (M).
- **MO5 (`.m5`, `.rom`):** 16K at `B000`, up to 4 banks, picked by reading
  `BFFC–BFFF` (M, F agree). (M) also accepts writes to `B000–CFFF`: open.
- **BASIC 1.0 for the TO7/70 is a cartridge.** Without one the machine stops
  at its own menu, whose only entry is the light pen adjustment (ROM). The menu lists a
  cartridge if its first 26 bytes plus `55` add up to byte `001A` (ROM).

### Add-ons

- **Game extension:** an MC6821 with two joysticks on port A (four bits each,
  0 = pressed), the main fire buttons on PB6 and PB7, and a 6-bit DAC on PB0–PB5
  (M). Many MO5 games need it for sound and control. Second fire buttons, on the later
  SX 90-018 only, are on PB2 and PB3, and in CA1 and CB1; the main ones are also in CA2
  and CB2 (M).
- **Light pen:** the pen that made these machines known, and much of the early
  software needs it. When it sees the beam, the gate array latches its counter and
  the machine takes a FIRQ. The monitor corrects by 12 pixels on the MO5 (M, R)
  and 17 on the TO7/70 (M). What the ROMs show of it:
  - The position is `320 × line + x` in pixels. A good reading is three detections or
    more at the same x on lines one after another. The first is passed over, so the
    detector fires on the line above the tip first.
  - The count goes on through the right border into the next line, and below the picture
    (64,000 up is a miss). The ROMs take 64 off in cells 46, 47, 62 and 63 of the line.
  - Writing 1 to `E4` makes `E6` read as it was latched. Its bits keep their meaning.
  - The MO5 uses the rising edge of CA1 and the TO7/70 the falling edge of CB1.
- **CD 90-640 disk interface:** two double-sided 5.25" drives, 40 tracks,
  16 × 256-byte sectors, MFM. Registers at `+10–13`, control at `+18`: bit 0 side,
  bit 1 drive 0, bit 2 drive 1, bit 7 set for single density. The register reads back
  as written (M). It has no interrupts: the ROM polls.
  - **The chip is a WD1770**, driven by our `WD1772` core with the 1770's step rates.
  - Each side is a drive to the DOS: 0 and 1 on the first, 2 and 3 on the second.
  - The ROM times a turn of the disk and accepts 196 to 204 ms.
- **`.fd`** is raw sectors, all of side 0 and then side 1. 163,840 bytes is either 5.25"
  double density or 3.5" single; take the 5.25" reading. 327,680 is two sides of 40
  tracks if the second half has its own block table, and otherwise one of 80.
- **`.sap`**, checked against 222 real files:
  - A 66-byte header: the type, then Pukall's signature. Type 1 is 80 tracks in double
    density, 2 is 40 in single, 3 is 40 in double; bit 7 is two sides. Only 1 was seen;
    the rest is from (M).
  - Per sector: format, unused, track, sector; the data XORed with `B3`; and a CRC, high
    byte first, over the header and the plain data (reflected polynomial `8408`, starting
    at `FFFF`).
  - 328 sectors have format bit 2 set and hold only `F7`. What it means is not known: they
    are kept as deleted data, so they save as they came.
- **What DSKINI lays down** (ROM): 40 tracks filled with `E5`, but track 20 with `FF`. Its
  sector 2 is the block table: `00`, then a byte a half track, `FF` when free and `FE` for
  track 20's own two. Sectors are 4 apart in single density with BASIC 1.0 and 7 in double
  with 1.1.

---

## 2. What already exists

| Need | Existing code | State |
| --- | --- | --- |
| 6809 CPU | `src/cores/mc6809.ts` | ✅ |
| 6809 debugger and trace | `src/debug/m6809/` | ✅ |
| 6809 machine base | `shared/m6809-machine-base.ts` | ✅ |
| MC6821 | `src/cores/m6820.ts` | ✅ port A pin read-back and all four control lines |
| Disk controller | `src/cores/wd1772.ts` | ✅ with a WD1770 variant, two drives and single density added in phase 5 |
| Pulse deck, `.wav` | `src/media/tape/tap.ts`, `wav.ts`, `shared/deck-tape-service.ts` | ✅ |
| Motor-switched recorder | `shared/motor-cassette.ts` | ✅ taken out of `shared/sam/cassette.ts`, which the Dragon and CoCo use |
| Tone classifier | `src/media/tape/thomson-signal.ts` | ✅ its own; `shared/cassette-fsk.ts` was not needed |
| Buzzer and DAC | `shared/audio-mixer.ts` | ✅ |
| Snapshots | `shared/native-state.ts`, `state-io.ts` | ✅ |
| Microsoft BASIC lister | `src/basic/coco-basic-parser.ts` | ◐ same family, other tokens |
| MC6846 | `src/cores/mc6846.ts` | ✅ built in phase 2 |
| Thomson gate array | `thomson/gate-array.ts` | ✅ built in phase 1 |
| `.k7` | `src/media/tape/thomson-k7.ts` | ✅ |
| `.sap`, `.fd` | `src/media/floppy/thomson-disk.ts` | ✅ built in phase 5 |
| Light pen from the host pointer | `InputService.lightSensor`, `src/ui/light-sensor-pointer.ts` | ✅ built in phase 4 |

The Dragon is the closest existing port in shape, at about 1,400 lines plus its
shared base. This one is larger, because the video, the MC6846 and the media
formats are all new.

---

## 3. Phases

Each phase ends with `pnpm exec tsc --noEmit`, `pnpm exec vitest run` and
`pnpm run depcheck` green. Each phase that boots something also needs a check in
the running app. Work goes on `feature/thomson`, cut from `dev`.

### Phase 0: ROMs and the open questions

**Done for both machines on 2026-12-30.** The disk ROM is left for phase 5.

1. Get the ROMs in section 5 and check their CRCs.
2. Disassemble both monitors with our own 6809 disassembler and settle the
   questions in section 4 that a ROM can answer.
3. Read the manuals and schematics by hand, and correct section 1.

**Done when** the ROMs are in `mcp/.cache/thomson/` and section 4 has answers for
every item marked "ROM".

### Phase 1: the MO5 reaches BASIC

**Built 2026-12-30, before phase 0, with no ROM.** Differences from the list below:

- There is no `thomson-machine.ts` yet. `mo5-machine.ts` stands alone; phase 2 splits
  out the shared part when there is a second board to share it with.
- The motor line isn't followed, as there is no deck until phase 3.
- Native snapshots (`.thomsonstate`), typing in a listing, the video planes in the
  Memory pane and `docs/machines/thomson.md` came early, from phase 6.

**Booted the same day.** `PRINT 2+2`, `COLOR`, `SCREEN`, `BOXF`, `LINE` and `PLAY` work;
the notes are within 0.5% of concert pitch. Corrected first, from phase 0:

1. The picture starts 64 lines after the interrupt, not 56.
2. CB1 stays high for about 330 cycles. Our pulse had no width.
3. SHIFT+0 types a space in the ROM. `keyboard.ts` had it as a grave accent.
4. The visible border is uneven: 41 lines above and 46 below, not 47 and 47,
   and 5½ cells on the left and 6½ on the right, not 7 and 7.
5. PA7 is low with no recorder: it has a resistor to ground (T). We held it high, and
   `LOAD` waited for ever. **The deck in phase 3 must hold it high with the motor off.**

The buzzer bit, the key matrix, the interrupt lines, the colour nibbles and "a write
shows from the next cell" were all right.

- `src/machines/thomson/`:
  - `thomson-machine.ts`: the shared base (frame loop, picture, buzzer, tape motor,
    extension slot), on `M6809MachineBase`
  - `mo5-machine.ts`, `mo5-memory.ts`: PIA wiring and address decode
  - `gate-array.ts`: timing signals, counter latch and the picture. It draws up to
    the current cycle before any video RAM or border write, so mid-line changes
    land on the right cell
  - `keyboard.ts`, `meta.ts`, `descriptor.ts`, `services/`, `chip-dump.ts`
- Register it: `MachineKind`, `MachineModel`, `registry.ts`, the model menu under a
  new **Thomson** maker, and a README row.

**Tests:** the colour byte and palette index; `A7E6`/`A7E7` at the first and last
active cycle and line; 19,968 cycles a frame; IRQ from CB1 and FIRQ from CA1; every
key through the PIA; the page bit switching only `0000–1FFF`.

**Done when** the real ROM boots to its prompt, and `PRINT 2+2`, `COLOR`, `BOXF`
and `PLAY` work.

### Phase 2: the TO7/70 reaches BASIC

**Done on 2026-12-30.** The menu shows with the slot empty, and BASIC 1.0 starts from it.
`PRINT 2+2`, `BOXF`, `PLAY`, small letters, key repeat, CTRL+C and reset work. Notes:

- `thomson-machine.ts` is now the shared base, `memory.ts` the shared half of the two
  memory maps, and `cartridge.ts` the slot on both machines.
- BASIC is a switch in the Peripherals pane, on by default. It fills an empty slot, and
  the user's cartridge takes its place.
- SHIFT and the space bar lost their SHIFT on the way to the machine, on the MO5 too, so
  small letters could not be turned on. Fixed.
- `PLAY` gives LA at 447 Hz. The period is the ROM's: 2,237 cycles of its delay loop,
  which can only change by about 1.3% there.
- BASIC 1.0 is the TO7's, so it has only the 8 full colours. The pastels need the
  monitor, a program of their own, or BASIC 128, which we don't have.
- Cartridges with banks and MO5 cartridges were tried in phase 3: 30 of 31 work.

The plan was:

- `src/cores/mc6846.ts`, from Motorola's datasheet: the 8-bit port, CP1/CP2, and the
  16-bit timer with its prescaler, modes, output and interrupt flags. It is a
  catalogue part used across several machines, so it belongs in `cores/`. The 2K ROM
  stays with the machine.
- `to770-machine.ts`, `to770-memory.ts`: RAM banks, the cartridge slot and its banks.
- `.m7` cartridges on the TO7/70 and `.m5` on the MO5.
- BASIC 1.0 fitted by default as a cartridge the user can remove, as the Atari does
  with its BASIC.

**Tests:** the MC6846 against the datasheet, never against our own output (reload,
zero count, prescaler, each way of clearing a flag); each RAM bank code; bank
switching by address bits; an empty slot.

**Done when** the TO7/70 shows its menu with the slot empty and reaches BASIC with
the cartridge in.

### Phase 3: tape

**Done on 2026-12-30.** Both machines load, save and run tapes at normal speed and
fast. All 445 tapes of the GoodMO5 and TO7 TOSEC sets were run both ways; about 20 do
not start, and none is known to be our fault (the machine sheet says why). Notes:

- The ROM's readers are trapped at `F105` on the MO5, which reads a whole block, and
  at `F15C` on the TO7/70, which reads a byte.
- `LOAD` with no tape waits at `Searching`, as a recorder is always connected. The
  TO7/70's menu gains its cassette entry for the same reason.
- Typed text now waits until the machine has looked at each key. Lines over about 100
  characters used to lose the start of the next line.
- **Not tried:** a `.wav` of a real tape, and any of this in the running app.

The plan was:

- `src/media/tape/thomson-k7.ts`: read and write both `.k7` families, tell them
  apart, and list blocks for the Tape pane.
- MO5 pulses straight to PA7. TO7/70 tones through the classifier to P7. Motor
  control on both.
- Saving: record the output and decode it back to `.k7`.
- `.wav` loading.
- Fast loading by trapping the ROM's block reader. (R) gives `F0FF` for the MO5;
  confirm it in the ROM, and find the TO7/70's.

**Tests:** hand-worked bit patterns for one byte in each encoding; a bad checksum;
the flaws listed in section 1; SAVE then LOAD through the real ROMs.

**Done when** a set of real games loads on each machine at normal speed and fast,
and a custom loader works with the fast path turned off.

### Phase 4: add-ons

**Done on 2026-12-30**, headless. BASIC reads both joysticks, and the light pen to the
pixel; the TO7/70's adjustment screen works; Colorpaint, Pictor and Caractor II can be
drawn with; 20 games follow the stick. Notes:

- Colocalc does not use the RAM extension, as phase 3 thought: it switches its own banks
  through `A7CB`. It now runs. No program was found that uses the RAM.
- `src/ui/light-sensor-pointer.ts`, shared by every light gun and pen, turns the host
  pointer into a place in the picture, curved glass included. The pen is chosen in
  Peripherals.

The plan was:

- **Game extension:** a Peripherals switch, two joysticks and the DAC. On by default:
  games that lack it are silent and have no stick.
- **64K RAM extension** for both machines.
- **Light pen.** Add an optional `pen` to `InputService` (picture position or
  "off screen", plus button), a capability flag, and one place in the generic screen
  component that converts pointer coordinates. This is shared code: keep it free of
  Thomson details, so other machines with light pens can use it.

**Done when** the monitor's own light pen adjustment screen works, and a drawing
program follows the pointer to the pixel.

### Phase 5: disks

**Done on 2026-12-30**, headless. Three system disks start Disk BASIC on the MO5 and six on the TO7/70,
and the DOS on each machine formats, lists, saves, loads, verifies and backs up. Notes:

- The `WD1772` core, which the SAM Coupé uses, now also does the WD1770, two drives and
  single density. The SAM's options leave it as it was.
- Most of the `.sap` games are for the TO8: they call its palette routine at `EC00`, which
  is the middle of NOTE on a TO7/70, so they stop at their first screen.
- WRITE TRACK can now last a whole turn. The ROM feeds the last gap until the command
  ends, so ending it with the last sector would hang DSKINI.
- **Every machine on the `WD179x` core:** writing a sector now clears the CRC error an
  image gave it, as the real write does.
- **Not tried:** any of this in the running app.

The plan was:

- `src/media/floppy/thomson-disk.ts`: `.fd` and `.sap`, reading and writing.
- `cd90-640.ts` in the machine folder, one implementation for both machines.
- Its ROM through `AuxRomRequest`, only when the interface is fitted.
- Drive lights, sounds, blank disks and save-back through the existing services.

**Tests:** a `.sap` CRC worked out by hand; side and drive select; the ambiguous
file size; format, save, reload.

**Done when** a real DOS disk boots on each machine, and lists, saves and loads.

### Phase 6: finish

**Done on 2026-12-30**, headless. Notes:

- `LIST` treats strings and remarks as anything else: it expands tokens in them, and drops
  the colon before `ELSE` and `'`. The parser does the same.
- An accented letter is typed as ACC and a number key, so pasted text can have é è ù ç à.
- The sweep found one fault: a loader's own blocks, with checksums of their own, stayed out
  of step with the image's bytes, so no pause was put before them. They are now put in
  step by their leader. All 445 tapes end as they did before.
- Olympic and Pingo crash the TO7/70 through their own `POKE`. `tools/machine-images.ts`
  draws the keyboards from the dev server; these were drawn from the same component without it.
- **Not done:** reading double-size text, and any of this in the running app.

The plan was:

- Text reader (`src/ocr/thomson.ts`), matching 8×8 cells against the ROM's font.
- BASIC listing, with the token table read from the ROM, as the CoCo does.
- On-screen keyboards drawn from photographs, one for each machine.
- `docs/machines/thomson.md`, its pictures, and the image tool entries.
- A sweep of the software library on both machines, fixing what it finds.

---

## 4. Open questions

Answered on 2026-12-30:

| # | Question | Answer |
| --- | --- | --- |
| 1 | Lines from the 50 Hz interrupt to the first picture line | **64** (O, T). (M) has 47, and one owner reported sync at line 256, which gives 56. Two printed diagrams and the schematic outweigh both, but a border-timing demo should confirm it |
| 2 | Which bit is the buzzer, and which CB1 edge | **PB0**: the note routine at `F69B` toggles it. **Rising**: the ROM writes `3F` to the control register (ROM) |
| 3 | TO7/70: how the light pen pulse reaches the CPU, and what drives PIA CA1 | The pen pulses **CB1**, so FIRQ. **CA1 is INIT**, the picture's 200 lines; the ROM watches for it to fall and leaves its interrupt off (O7, ROM) |
| 4 | TO7/70: what the monitor uses the MC6846 timer for, and its period | **The cursor's blink and key repeat, every 100 ms**: latch `30D3`, control `46`, so 12,500 counts of 8 cycles. It also makes the tape's tones: control `92`, latch `4E` (6,329 Hz) or `6E` (4,505 Hz) (ROM) |
| 5 | What reads at `A800–AFFF` and `B000–BFFF` | **Nothing drives the bus.** (O) marks both free. `B000–BFFF` is a spare 4K ROM socket on one board (T). There are no pull-ups on the data bus, so the value isn't defined; `FF` stays. The ROM has no direct reference to either |
| 6 | Do cartridge writes switch banks | **The board allows it**: the cartridge select ignores R/W, and E and R/W both reach the slot (T). Whether a cartridge uses R/W depends on the cartridge. Follow (M) and accept both |
| 7 | CD 90-640: WD1770 or WD2793, and the polarity of the density bit | **WD1770**, and 1 is single density (ROM). MAME's device file agrees |
| 8 | Does one disk ROM serve both machines | **Yes**: its code runs at either address (ROM) |
| 9 | Is video RAM access delayed | **Never** (O, T) |
| 10 | Monitor entry points and system page | Below |

### The MO5 monitor (ROM)

The MO5 marks itself as started before it is: `A55A` at `20FE` and `A5` at `2200`, then a
memory test of about 0.8 s, then BASIC's tables, ending with `21FB–21FD`. A reset in between
crashes, and so does every reset after it, until the power goes off. zx84's reset clears RAM
in that case only (`Mo5Memory.reset`). The TO7/70 has no such gap.

Reset is `F003`. BASIC starts through `EFFE`, which a cartridge covers with its own
start address. Page `20` is the monitor's, `21` is BASIC's.

A call is `SWI` and then a code byte; with bit 7 set it jumps instead of returning.
The table is at `F0C3`, reached through `206A`. The names are the usual Thomson ones;
the page of (O) that lists them is unreadable in the scan's text.

| Code | At | Call | Code | At | Call |
| --- | --- | --- | --- | --- | --- |
| `02` | `F773` | PUTC | `14` | `F3D5` | GETP |
| `04` | `FB2C` | colour plane (PA0 = 0) | `16` | `F531` | LPIN |
| `06` | `FB23` | pixel plane (PA0 = 1) | `18` | `F548` | GETL |
| `08` | `FAC5` | beep | `1A` | `F2FC` | GETS |
| `0A` | `F1FD` | GETC | `1C` | `F50B` | JOYS |
| `0C` | `F1D2` | KTST | `1E` | `F69B` | NOTE |
| `0E` | `F487` | DRAW | `20` | `F0FF` | K7CO |
| `10` | `F3F0` | PLOT | `22` | `F18B` | K7MO |
| `12` | `F3A2` | CHPL | `24` | `F713` | PRCO |

`26–3A` jump into the disk ROM at `A004–A022`.

| Vector in RAM | For |
| --- | --- |
| `205E` | SWI |
| `2061` | the user's 50 Hz routine, if `2063` isn't 0 |
| `2064` | an IRQ that isn't the PIA's |
| `2067` | FIRQ (light pen) |
| `20FE` | `A55A` once started: a warm start keeps the system page |

Also from the ROM:

- **Keys:** all 58 match our matrix. Letters are capitals until SHIFT+space turns
  small letters on.
- **Disk ROM check:** at reset, `A000–A002` plus `55` must equal `A003`.
- **Tape:** with the motor off, PA7 low means no recorder, and the call fails. The
  motor call then waits.
- **Joysticks:** at `A7CC`, 0 = pushed; from bit 0 up: up, down, left, right. Fire is
  `A7CD` bits 6 and 7, also 0 = pressed.
- **Printer:** a PIA at `A7E0`, on port B.
- **Light pen:** the monitor waits for `A7E7` bit 7 to fall, then opens FIRQ about 110
  lines later for 201 lines, with 1 written to `A7E4`.

### The TO7/70 monitor (ROM)

Reset is `F98D`. The calls are a table of jumps at `E800`:

| At | Goes to | Call | At | Goes to | Call |
| --- | --- | --- | --- | --- | --- |
| `E800` | `F969` | INIT | `E818` | `FBD3` | GETL |
| `E803` | `F2B4` | PUTC | `E81B` | `FBB4` | LPIN |
| `E806` | `F1A6` | GETC | `E81E` | `EBE5` | NOTE |
| `E809` | `F2A8` | KTST | `E821` | `F053` | not named yet |
| `E80C` | `EF6B` | DRAW | `E824` | `ECAC` | GETS (matches a cell to the font) |
| `E80F` | `EEC6` | PLOT | `E827` | `EC7C` | JOYS |
| `E812` | `ED6E` | not named yet | `E82A` | `E004` | disk controller |
| `E815` | `F07C` | K7CO | `E82D` | `F98D` | reset |

| In RAM | For |
| --- | --- |
| `6019` | status |
| `6021` | an IRQ that isn't the timer's |
| `6023` | FIRQ |
| `6025` | NMI |
| `6027` | the timer |
| `602F` | SWI |
| `60CD` | pointer to the key table (`FD05`) |
| `60CF` | pointer to the font (`E845`, eight bytes a character from the space, bottom row first) |
| `60FE` | `A55A` once started: a warm start keeps the system page |

- **Tape:** with the motor off, P7 low means no recorder, as on the MO5. **The deck in
  phase 3 must hold it high.**
- **Disk ROM check:** `E000–E002` plus `55` must equal `E003`.
- **Cartridges:** `001E` holds the start address; `A5A5` at `0018` starts one without
  the menu.

---

## 5. ROMs and software needed

The ROMs are in `mcp/.cache/thomson/`, which git ignores: `mo5.rom`,
`to770.rom` (its two parts joined, `89518862`), `to7-basic.rom` and `cd90-640.rom`. All but BASIC came
from archive.org's `mame-0.260-roms-non-merged`. The MO5's is split in two there:
`basic5.rom` (12K, `c2c11b9d`) and then `mo5.rom` (4K, `f0ea9140`). BASIC came from
archive.org's `Thomson_TO7_TOSEC_2012_04_23`. CRCs are
from (M) except BASIC's, which is our own.

| File | Size | CRC32 | Goes at | Needed for |
| --- | --- | --- | --- | --- |
| MO5 BASIC + monitor (`mo5.i04`) | 16,384 | `237c60bf` | `C000` | Phase 1. **We have it** |
| TO7/70 MC6846 ROM (`tha010_ef6846p.i33`) | 2,048 | `39d74cec` | `E800` | Phase 2. **We have it** |
| TO7/70 monitor (`to770.i29`) | 4,096 | `1ede9310` | `F000` | Phase 2. **We have it** |
| TO7/70 BASIC 1.0 cartridge | 16,384 | `56d03129` | `0000` | Phase 2. **We have it** |
| CD 90-640 (`cd90-640.rom`) | 1,984 | `5114c0a5` | `A000` / `E000` | Phase 5. **We have it** |

The tapes, cartridges and disks used for checking are in the same folder, also held
locally only.

The app fetches all four like any other system ROM. They are copyright Thomson and
Microsoft, and are not in the repository. A ROM the user loads works too.

---

## 6. Risks

- **One main source.** Section 1 leans on MAME, and its files disagree in places
  (the disk controller chip, for one). Phase 0 exists to check it before code
  depends on it.
- **Imperfect `.k7` files.** Many were made for emulators that skip the ROM's tape
  code. Expect the software sweep to find more flaws than section 1 lists.
- **The light pen** is the only part that changes shared UI code.
