# Plan: Sega SG-1000 and SC-3000

Status: **phases 1 to 5 built** (2026-12-30), tested with programs written for the
tests, the TOSEC cartridges and disks, both BASIC Level III ROMs and 19 real tapes.
Instant tape loading was not built: turbo is quick enough. Of phase 6, only Terebi
Oekaki's tablet is built. What was built is
described in [the machine sheet](../machines/sega-sc3000.md).

The SG-1000 is Sega's first console and the SC-3000 is the same board with a
keyboard, a cassette port and a printer port. Both came out in 1983. The SF-7000
is a disk drive and 64K of RAM that plugs into the SC-3000's cartridge slot.

Every main chip is already in `src/cores/`: the Z80, TMS9918A, SN76489, 8255,
uPD765A and 8251. The work is the board, the cartridge types, the keyboard, the
tape format and the disk add-on.

Follow [`docs/adding-a-machine.md`](../adding-a-machine.md) for the definition
of done. Other emulators are behaviour references only; no code is copied.
ZEsarUX is GPL and `sc3ktape` is LGPL, so take nothing from either.

## What has to come from the user

There are no Sega 8-bit files of this generation in the local collections, and
these machines have no ROM of their own: with no cartridge they do nothing.

| File | Needed for | How to recognise it |
| --- | --- | --- |
| A set of SG-1000 cartridges | Phase 1 sweep | MAME lists 214 |
| BASIC Level III (Export), 32K | Phase 2, PAL | CRC-32 `5d9f11ca` |
| BASIC Level III (Japan 1.0), 32K | Phase 2, NTSC | CRC-32 `a46e3c73`; 1.1 is `55f47493` |
| SF-7000 `ipl.rom`, 8K | Phase 5 | CRC-32 `d76810b8` |
| Tapes (`.wav`, `.bit`) and disks (`.sf7`) | Phases 3 and 5 | |

Phase 1 can be built and tested without any of them, using small test cartridges
assembled in the tests. The two BASICs and the IPL are on R2 in
`roms/sega/`.

## Shape

One new kind, `sg1000`, in `src/machines/sg1000/`, with three models:

| Model id | Machine | Video | RAM | Starts with |
| --- | --- | --- | --- | --- |
| `sg1000` | SG-1000 console | TMS9918A, NTSC | 1K | an empty slot |
| `sc3000` | SC-3000, Japan | TMS9918A, NTSC | 2K | BASIC Level III (Japan) |
| `sc3000-pal` | SC-3000, Australia, New Zealand, France | TMS9929A, PAL | 2K | BASIC Level III (Export) |

- The SC-3000H differs only in its keys, so it is not a model.
- The SG-1000 II is an SC-3000 without the keyboard. It adds nothing a game can
  see, so it is left out unless wanted for its own sake.
- `romSources()` returns `[]`. BASIC is a cartridge, so it uses the existing
  `bootCartridge` / `bootCartridgeSource` hook, as the CPC Plus does. Loading a
  game replaces it; ejecting the game brings it back.
- The SF-7000 was sold separately, so it goes in the Peripherals pane as a
  `rebuild` add-on, not a model. It takes the cartridge slot.

## The board

### Clocks

- Crystal 10.738635 MHz; CPU and sound at a third of it, 3.579545 MHz.
- 228 CPU clocks a line: 262 lines (59,736) on NTSC, 313 (71,364) on PAL.
- No wait state on opcode fetches is documented, unlike the MSX and ColecoVision.
- The sound chip's READY line holds the CPU on each write. The ColecoVision
  branch already charges 30 clocks for this; use the same figure.
- MAME gives the PAL machine a separate 3.58 MHz oscillator; MacDonald's
  measurements of a real SC-3000H say the crystal is divided by 3. Use the latter.

### Memory

0000-BFFF belongs to the cartridge. C000-FFFF is work RAM, repeated through the
range, unless the cartridge switches it off. Unused addresses read as the high
byte of the address on the SC-3000.

| Board | RAM it adds | Titles in MAME's lists |
| --- | --- | --- |
| Plain ROM, 8K to 48K | none | 210 |
| Othello | 2K at 8000-9FFF | 5, with BASIC Level II |
| The Castle | 8K at 8000-9FFF | 1 |
| BASIC Level III | 32K at 8000-FFFF, replacing work RAM | 5 |
| Music Editor | 16K at 8000-BFFF | 2 |
| Taiwan RAM adapter, type A | 8K at 2000-3FFF, plus work RAM | 11 |
| Taiwan RAM adapter, type B | 8K at C000-FFFF, replacing work RAM | 5 |
| Terebi Oekaki | none; drawing tablet at 6000, 8000, A000 | 1 |
| Survivors multicarts, 2M and 4M | banked; modern | 3 |

Choose the board from the file: a text marker for the one-off boards, and for the
Taiwan boards an empty (FF) 2000-3FFF plus where the code writes. Offer a manual
choice in the Hardware pane, as the MSX does for its mappers.

### Ports

On the SC-3000 each chip listens whenever one address bit is low, so several can
answer at once: A7 for sound, A6 for video, A5 for the 8255.

| Documented port | Device |
| --- | --- |
| 7F | SN76489AN (write) |
| BE, BF | VDP data, control |
| DC, DD, DE | 8255 ports A, B, C |
| DF | 8255 control; always reads FF |

- A read no chip answers returns whatever was left on the bus, usually the byte
  fetched during the last refresh cycle.
- The SG-1000 has no 8255. DC and DD read the two joysticks directly.
- `I8255.read(3)` returns the control byte. That is right for other machines, so
  the FF belongs in this machine's port code.

### Keyboard, joysticks and tape

- Port C bits 0-2 choose one of eight rows; port A and port B bits 0-3 read
  twelve columns, 0 for pressed. Row 7 is both joysticks.
- There are no diodes, so three keys held in a rectangle show a fourth. The
  joysticks are affected too.
- PAUSE on the consoles, and RESET on the SC-3000, are not in the matrix: they
  trigger the NMI. The VDP interrupt is the ordinary one, in mode 1.
- Port B bit 7 is tape in; port C bit 4 is tape out.
- **There is no motor control.** Every keyboard read of port B also reads the
  tape bit, so tape loading cannot be detected from the port alone, much as with
  the Spectrum's port FE.

### SF-7000

| Port | Device |
| --- | --- |
| E0, E1 | uPD765A status, data |
| E4-E7 | 8255: A in, B printer data, C control |
| E8, E9 | 8251 serial |

- Port A: bit 0 disk interrupt, bit 1 printer busy, bit 2 index pulse.
- Port C: bit 0 drive in use (low), bit 1 motor (low), bit 2 terminal count,
  bit 3 controller reset, bit 6 ROM or RAM at 0000-3FFF, bit 7 printer strobe.
- 64K RAM; the 8K start-up ROM covers 0000-3FFF until port C bit 6 is set, and
  writes always reach the RAM.
- One 3-inch drive: 40 tracks, one side, 16 sectors of 256 bytes, 163,840 bytes.

## What is reused

| Part | From | Note |
| --- | --- | --- |
| Machine class, frame loop | ColecoVision branch, MSX | the ColecoVision is the closest match |
| Video | `cores/tms9918a.ts` | frame flag rises as line 191 ends, as fixed in PR 205 |
| Sound | `cores/sn76489.ts` | use `'ti-15bit'`. The `'sega'` variant is the later Master System chip |
| Keyboard port | `cores/i8255.ts` | |
| Tape deck, `.wav` in and out | `DeckTapeService`, `wav.ts`, `wav-writer.ts` | |
| Disk controller | `cores/upd765a.ts` | terminal count and interrupt exist; the index pulse does not |
| Screen text | `ocr/tms9918.ts` | |

The ColecoVision code is uncommitted in another worktree. Nothing here needs it
to land first, but whichever merges second must redo a few lines in `machine.ts`,
`models.ts`, `registry.ts` and the model menu.

## Phases

Each ends green on `tsc`, the full test suite and `depcheck`, and stops for a
look before the next.

### Phase 1: cartridges and joysticks

1. The folder, catalogue entries, all three models and their descriptors.
2. Memory with every RAM board in the table, board detection and manual choice.
3. Port decode for both boards, sharing nothing between them where they differ.
4. Joysticks (two buttons each) and PAUSE.
5. Breakpoints, trace, beam position and chip dump, which the all-machine tests
   demand from the first commit.
6. Cartridges: `.sg`, `.sc`, `.rom`, `.bin`, with a clear message when refused.

Done when: test cartridges prove each board and port, and a sweep of the user's
cartridges has every failure explained.

### Phase 2: SC-3000 keyboard and BASIC

1. The matrix, with phantom keys, and host typing for the export and Japanese
   layouts. RESET triggers the NMI.
2. BASIC as the start-up cartridge, for both regions.
3. Screen text reading and MCP typing.
4. The BASIC listing, once the ROM shows where programs live and its token table.

Done when: both BASICs reach their prompt, and a typed program runs and lists.

### Phase 3: tape

1. `.wav` through the existing reader, and `.bit`: text in which `1`, `0` and
   space each stand for 1/1200 second.
2. The signal is 1200 baud: a 0 is one cycle of 1200 Hz, a 1 is two of 2400 Hz.
   A byte is a start bit, eight data bits and two stop bits.
3. Name the blocks in the Tape pane: header 16 and data 17 (hex) for BASIC, 26
   and 27 for machine code. The header holds a 16-character name and the length.
4. Automatic play and stop that tells a loader from a keyboard scan. If it is not
   reliable, leave it to the Play button, as on the real machine.
5. Turbo while the tape moves. Instant loading only if the BASIC ROM's routines
   turn out to have a clean entry point.
6. SAVE, recorded from port C bit 4 to `.wav`.

Done when: a program saved by the emulator loads back, and real tapes load.

### Phase 4: finish

1. On-screen keyboard drawn from photographs, not memory, to the house rules.
   Each key carries a BASIC keyword, and the two regions differ.
2. Native snapshots, including resuming after a refresh, carrying the cartridge.
3. Sheet `docs/machines/sega-sc3000.md`, pictures, README and credits.
4. Small documented differences: the 4K address mode in VDP register 1 bit 7, and
   the sound chip not being silenced by a reset. The first changes a shared core,
   so it is its own commit with the MSX, MTX and Einstein tests run against it.

Done when: tried in the running app, with sound heard.

### Phase 5: SF-7000 disk drive

1. The board as a peripheral, with the start-up ROM as its hosted file.
2. A `.sf7` reader, writer and blank disk in `src/media/floppy/`.
3. An index pulse from the uPD765A, only if the start-up ROM or Disk BASIC reads
   it. That core serves the +3, CPC and PCW, so run their disk tests too.
4. The serial port and parallel printer are left out.

Done when: Disk BASIC boots, and saves and reloads a program.

### Phase 6: optional, each its own change

- Terebi Oekaki, using the mouse as the drawing tablet.
- The Survivors multicarts. (Done, with the Mark III's banks: see the machine sheet.)
- Othello Multivision, a licensed SG-1000 with its own ROM and keypad.
- The SP-400 plotter printer.

## Not settled

1. **The first SG-1000's port decode.** MAME gives the joysticks only DC-DF. The
   board's two-bit decoder suggests they fill C0-FF.
2. **Its RAM size.** MAME and Wikipedia both say 1K; no measurement was found.
3. **Whether an SG-1000 takes the SK-1100 keyboard.** MacDonald says only the
   SG-1000 II does; MAME's board notes show a keyboard connector on the first.
4. **Mixed reads on ports 00-1F and 80-9F.** Two chips answer and the result is
   slightly corrupted. Return the 8255's byte.
5. **Tape leader and gap lengths.** Needed only for making tapes from files.
   SMS Power's Tape Format page has them but refuses automated reads.

## Decisions for the user

1. **Scope.** Recommended: phases 1 to 4 as one PR, then the SF-7000 as another.
2. **Models.** Recommended: the three above, without the SG-1000 II.
3. **Colours.** Recommended: fixed by region, as the ColecoVision branch does.

## Sources

- Charles MacDonald, *Sega SC-3000H hardware notes* (2004), from a real PAL
  machine: chips, pinouts, ports, matrix, refresh behaviour.
  <https://nakardo.github.io/emu-docs/Master%20System/General/sc3000h.txt>
- Marc Le Dourain, SC-3000 and SF-7000 page: SF-7000 ports, memory, disk layout.
  <https://sites.google.com/site/mavati56/sega-computer-sc3000-sf7000>
- MAME (BSD-licensed files): `sega/sg1000.cpp`, `bus/sega8/rom.cpp`,
  `formats/sc3000_bit.cpp`, `formats/sf7000_dsk.cpp`, and the SG-1000, SC-3000
  and SF-7000 software lists, for cartridge boards, counts and checksums.
- SMS Power, *Tape Format*, seen only through search results: bit encoding, key
  codes and header. Read it in a browser before starting phase 3.
  <https://www.smspower.org/Development/TapeFormat>
