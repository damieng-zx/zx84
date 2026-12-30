# Plan: Apple III and Apple III Plus

Status: **phases 0 to 4 built, and SOS boots** (2026-12-30). Phases 5 (hard disks)
and 6 (Apple II emulation mode) are not started.

The boot ROM (341-0031, SHA-1 `8043f914ebdcdab9838dbb78f8a2ee3867d210d2`) passes its
self-tests, and Apple's System Utilities formats, copies and verifies disks. Two
faults turned up and are fixed: banks that are not fitted no longer wrap, and the
clock chip has the year.

What is left: Business BASIC, Pascal and applications, graphics and sound with real
software. No disk with any of them has been run.

One new machine kind, `apple3`, in a new folder `src/machines/apple3/`. It is not
another `apple2` model. The two share a disk mechanism, a 6502 and a badge; the
memory map, video, keyboard, sound, clock, interrupts and operating system all
differ. Model ids:

- `apple3`: Apple III (1980), 128K or 256K, four slots.
- `apple3-plus`: Apple III Plus (1983), 256K, built-in clock, revised keyboard.

The aim is a machine that boots SOS from floppy and runs Business BASIC, Pascal
and the applications in colour, with sound, on up to four drives. Apple II
emulation mode and hard disks are separate later phases.

Items marked **verify** rested on a single secondary source or on conflicting ones
when this was written. Section 8 has the answers. MAME's driver was read for behaviour only (BSD-3-Clause); no
code is copied from it (see AGENTS.md).

---

## 1. Blocking input: the ROM

One 4K system ROM at `$F000-$FFFF` (Apple 341-0031). MAME's dump, for checking
ours: 4096 bytes, CRC32 `1af7ec42`, SHA-1
`8043f914ebdcdab9838dbb78f8a2ee3867d210d2`. There is no character ROM: glyphs are
downloaded into the video hardware by software.

The app loads it as `apple3/apple3.rom`.

### Disks already in the collection

Three are filed under the Apple II `[PO]` applications as `ZZZ-UNK-Apple 3 ...`.
Despite the extension they are **DOS-order** dumps with SOS volumes, read here
with a throwaway script. `detectApple2DiskOrder` falls through to DOS order for
them, which is right.

| Disk | Volume | Use |
| --- | --- | --- |
| System Utils | `UTILITIES` | Has kernel, drivers and interpreter: the first boot target |
| System Util Data | `UTILITIES.DATA` | Drivers (console, RS232, audio, grafix, format), fonts |
| System Demo | `SYSTEM.DEMO` | BASIC, graphics, the Horses font animation. May be the copy-protected one (section 6) |
| Apple 2 Emulation Disk | not SOS | Phase 6 |

---

## 2. The hardware

### CPU and clock

A 6502 (NMOS) that runs at 1 or 2 MHz, chosen by environment bit 7. With video
on it drops to 1 MHz for the 40 displayed cycles of each of the 192 active lines.

Work in ticks of 14.31818 MHz / 7 (2.045 MHz): 130 per line, 34,060 per frame. At
2 MHz with video on that leaves 90 CPU cycles on an active line and 130 on a
blank one: 26,380 a frame, about 1.58 MHz. Published figures put the effective
rate at 1.4-1.8 MHz, so the model is plausible. RAM refresh costs a little more
(**verify** how much).

### Memory

- The system bank is always present at `$0000-$1FFF` and `$A000-$FFFF`.
- `$2000-$9FFF` is a window onto one 32K user bank, chosen by `$FFEF` bits 0-3.
- 128K = system + banks 0-2. 256K = banks 0-6. 512K = banks 0-14. (One magazine
  article says bank 7 on a 256K machine; 7 × 32K + 32K = 256K shows it is 6.)
  MAME decodes only three bank bits; 512K needs four. **verify** the fourth.
- `$C000-$CFFF` is I/O when environment bit 6 is set, except `$C500-$C7FF`,
  which is always RAM.
- `$F000-$FFFF` is ROM when environment bit 0 is set. Writes reach the RAM below.
- The VIAs sit at `$FFD0-$FFEF`, over RAM.

**Zero page register (`$FFD0`)**: any access to `$00xx` goes to that page, not
only zero-page instructions. The stack is page `$01`, or (zero page XOR 1) when
environment bit 2 is clear. SOS runs programs on page `$1A` with the stack in `$1B`.

**Environment register (`$FFDF`)**

| Bit | 1 means |
| --- | --- |
| 7 | 1 MHz (0 = 2 MHz) |
| 6 | I/O at `$C000-$CFFF` |
| 5 | Video on |
| 4 | RESET key enabled |
| 3 | `$C000-$FFFF` RAM write-protected (not I/O or the VIAs) |
| 2 | Normal stack at `$0100` |
| 1 | Primary ROM (there is no secondary) |
| 0 | ROM at `$F000-$FFFF` |

### Extended addressing

This is what makes the machine an Apple III, and the likeliest place to go wrong.
While the zero page register is `$18-$1F`, reading an indirect pointer also
fetches the byte at that address XOR `$0C00`: the X-byte. If bit 7 is set, the
data access that follows uses a different map:

- `$8n`: bank n at `$0000-$7FFF`, bank n+1 at `$8000-$FFFF`.
- `$8F`: system bank and bank 0 as one flat RAM map. No I/O, ROM or VIAs, so it
  reaches the 32 bytes under them, where SOS keeps the last valid time.
- A target in `$0000-$00FF` still goes to the current zero page.

The latch is cleared by the next opcode fetch. **verify**: what a missing bank
reads as (MAME wraps), and X-bytes `$90-$FF` (an article calls them normal
addressing; MAME tests bit 7 and masks to `$8F`).

### Video

Modes come from four switch pairs at `$C050-$C057`: VM0 colour, VM1 80-column or
hi-res, VM2 page, VM3 graphics.

| VM3 | VM1 | VM0 | Mode |
| --- | --- | --- | --- |
| 0 | 0 | 0 | 40 × 24 text, mono |
| 0 | 0 | 1 | 40 × 24 text, 16 foreground and background colours per cell |
| 0 | 1 | x | 80 × 24 text, mono |
| 1 | 0 | 0 | 280 × 192 mono |
| 1 | 0 | 1 | 280 × 192, foreground and background colour per 7 dots |
| 1 | 1 | 0 | 560 × 192 mono |
| 1 | 1 | 1 | 140 × 192, 16 colours |

- Text lives in the system bank at `$0400` and `$0800`, with Apple II line
  interleave. The second page holds attributes in 40-column mode and the odd
  columns in 80.
- Graphics always come from bank 0. The 280 mono pages are `$2000` and `$4000`;
  modes with two byte streams pair `$2000`/`$4000`, or `$6000`/`$8000` for page 2.
- Every mode fits a 560 × 192 frame, the same as our Apple II.
- Character bit 7 clear means inverse, or flashing where the glyph row's bit 7
  is set.
- The font is 128 glyphs of 8 rows in RAM the CPU cannot see. With `$C0DB` on,
  the hardware copies 64 bytes from the text page's screen holes in each vertical
  blank, so a full font takes 16 frames. **verify** `$C04E/$C04F` and which edge.
- Smooth scroll: `$C0D8/$C0D9` enables a 0-7 line offset, set by `$C0E0-$C0E5`,
  the disk's stepper addresses. **verify** whether it applies to text.
- Colour goes to RGB and composite outputs; the mono output shows 16 greys.

### Interrupts and the VIAs

MAME's comments and its code disagree on the wiring. The SOS source (the disk
driver masks vertical blank through bits 3 and 4 of `$FFEE`) and the SOS interrupt
tables support the code:

| Line | D-VIA `$FFD0` | E-VIA `$FFE0` |
| --- | --- | --- |
| Port A | Environment register | Bank (0-3), slot 4 and 3 IRQ (4, 5), Apple II mode (6), IRQ state (7) |
| Port B | Zero page register | 6-bit DAC (0-5), blanking (6), slot NMI (7) |
| CA1 | Any slot IRQ | Clock chip (**verify**) |
| CA2 | | Keyboard (**verify**) |
| CB1, CB2 | | Vertical blank |

The CPU IRQ is the OR of both VIAs and the 6551 ACIA. RESET alone raises NMI;
CONTROL-RESET resets.

### The rest

- **Keyboard**: encoded ASCII at `$C000`, modifiers and keypad flag at `$C008`,
  strobe clear at `$C010`. Auto-repeat, faster with Solid Apple held.
- **Sound**: the DAC, a speaker toggle at `$C030`, a fixed beep at `$C040`.
- **Serial**: 6551 at `$C0F0-$C0F3`, 1.8432 MHz.
- **Clock**: MM58167, data at `$C070`, register number from the zero page register.
- **Joysticks**: two analogue ports through a ramp converter, `$C058-$C05F`, with
  completion at `$C066`; buttons at `$C060-$C063`.
- **Slots**: four, I/O at `$C090-$C0CF`, ROM at `$C100-$C4FF`, shared `$C800`.
- **Disk**: Disk II logic at `$C0E0-$C0EF`, one internal drive and three external.
  `$C0EA` picks internal; `$C0EB` external, then `$C0D0-$C0D3` choose which.
  SOS drops to 1 MHz for disk access. **verify** the sense of `$C0D4/$C0D5`
  (internal motor): SOS and MAME read it opposite ways.

---

## 3. How it fits zx84

### Reused as they are

`M6502`, `M6522` ×2, `Mc6551` (its Rockwell profile), `M6502MachineBase`,
`AudioMixer`, `AnalogSticks`, native snapshots, the 6502 debugger, and the
Apple II disk codecs in `src/media/floppy/` (`.dsk`, `.do`, `.po`, `.nib`,
`.2mg`, `.woz`).

### New

- `src/cores/mm58167.ts`: a commodity clock chip, so it is a core.
- `src/machines/apple3/`: memory, I/O, video, character RAM, keyboard, sound,
  joystick converter, services, snapshot, UI.
- `src/ocr/apple3.ts`: text comes straight from the text pages, since codes are
  ASCII whatever the font.

### Moved: the Disk II mechanism

`Disk2` is in `src/machines/apple2/peripherals/`, and one machine folder may not
import another. Copying 488 lines of rotation and head modelling would mean fixing
every fault twice, so it moves to `src/machines/shared/apple/disk2.ts`, as was done
for Commodore and Acorn. Three things become parameters: the number of drives, the
clock, and who selects the drive. The disk service moves with it if it proves
generic. The Apple II's behaviour and its `.a2state` layout must not change.

### Two design decisions

**1. Extended addressing stays out of the shared core.** A small `Apple3Cpu extends
M6502` in the machine folder overrides `execute` to drop the X-byte latch after
every instruction. The machine's own read hook sets the latch when a zero-page read
happens with the register in `$18-$1F`. The last pointer byte read is the one
that counts, matching SOS's convention of storing the X-byte beside the pointer's
high byte. Nothing else pays for it, and `(zp,X)` works without special handling.

**2. `cpu.tStates` counts 2.045 MHz ticks, not CPU cycles.** After each
instruction the machine adds the ticks lost to 1 MHz running, as the BBC does for
its slow bus. Frame pacing, the beam log, audio and the debugger then need no
change. The disk needs each access's exact time, so the machine works that out
from the instruction's cycle and current speed.

### Hot path

Memory uses 256-entry page tables, one for normal and one for each extended map,
rebuilt only when a register changes. Zero page is an ordinary table entry. Only
the I/O and VIA pages leave the table.

---

## 4. Phases

Every phase ends with `tsc`, the full test suite and `depcheck` green.

### Phase 0: groundwork

- Get the ROM and check it against the hashes above.
- Settle the **verify** items from the boot ROM listing and SOS 1.3 source on
  apple3.org, and the schematics. Record the answers here.
- Move `Disk2` to `shared/apple/`, with no Apple II change.

*Done when:* every Apple II test passes unmodified and an existing `.a2state` loads.

### Phase 1: CPU, memory and VIAs

- `Apple3Cpu`, the memory maps, environment, bank and zero page registers, both
  VIAs, interrupts, the two-speed clock.
- Register the kind and models, with RAM a Hardware-pane setting (128K, 256K, 512K).

*Done when:* hand-assembled tests pass for every map in section 2, including `$8F`,
the zero-page redirect, the alternate stack, write protection and tick counts at
both speeds.

### Phase 2: first boot

- Text modes, character RAM and its download, keyboard, drive 1.

*Done when:* the ROM passes its self-test and `UTILITIES` reaches its menu,
headless, and responds to keys.

### Phase 3: the whole machine

- All graphics modes, smooth scroll, colour and grey output, drawn line by line so
  mid-frame changes show.
- DAC, speaker and beep; four drives with sounds and write-back; joysticks; clock.
- The ACIA's registers and interrupt, with nothing plugged in.

*Done when:* `SYSTEM.DEMO`, or its unprotected copy, runs through its graphics and
the Horses animation; Business BASIC loads, saves and formats a disk.

### Phase 4: finish

- On-screen keyboards for both models, drawn from photographs.
- OCR, MCP typing, `.a3state` snapshots, memory map, chip panels, DAC note log if
  it suits.
- Machine sheet, README row, generated pictures.
- Sweep the Washington Apple Pi library and record what fails and why.

*Done when:* the checklist in `docs/adding-a-machine.md` is complete and you have
tried it in the browser.

### Phase 5 (optional): hard disk

A ProFile on its slot card. Stock ROMs cannot boot from it, so SOS still starts
from floppy. Needs the card's protocol documented first. Rob Justice's SOSHDBOOT
ROM boots from hard disk, but its licence is unknown, so it is not assumed.

### Phase 6 (optional): Apple II emulation mode

The emulation disk loads Apple II ROM images into RAM, then locks the machine into
a 48K Apple II Plus until power-off. It needs the Apple II's lo-res and artifact
colour video, so that code would move to `shared/apple/` too. We already emulate a
better Apple II Plus, so the value is completeness.

---

## 5. Tests

- **Memory**: table-driven, one case per region per environment bit, with expected
  values from section 2, not from the code.
- **Extended addressing**: `LDA`/`STA (zp),Y` and `(zp,X)` for `$80`, the bank
  boundary at `$7FFF/$8000`, `$8F`, X-byte `$00`, and a zero page register of `$17`
  and `$20`, just outside the range.
- **Interrupts between instructions**: the latch must not survive into an IRQ push.
- **Clock**: ticks per frame at 1 MHz, 2 MHz with video and 2 MHz without.
- **Video**: one hand-computed line per mode, especially the 140-mode's 4-bit
  pixels that straddle bytes.
- **Disk**: SOS reads at 1 MHz on each of the four drives; write and read back.
- **Boot**: headless against the real ROM, skipped when it is absent, as elsewhere.

---

## 6. Risks

- **Undocumented behaviour.** Apple published little about this hardware. The boot
  ROM listing and SOS source are the best authorities and outrank any emulator.
- **Copy protection.** Some SOS disks, including Apple's System Demo and VisiCalc,
  check track volume numbers and alignment that sector images cannot hold; they
  stop with `SYSTEM FAILURE = $06`. That is correct behaviour, not a bug. They need
  `.woz` images, which we already read.
- **Software supply.** Few disks are to hand. A real sweep needs the
  Washington Apple Pi library (a 217 MB archive on archive.org).
- **512K** was a third-party upgrade. If the fourth bank bit cannot be confirmed,
  ship 128K and 256K.

---

## 7. Sources

- John Jeppson, *Bank Switch Razzle-Dazzle*, Softalk, August 1982:
  <https://apple3.org/Documents/Magazines/AppleIIIExtendedAddressing.html>
- John Jeppson, *III Bits*, Softalk, May 1983:
  <https://apple3.org/Documents/Magazines/AppleIIIBits.html>
- SOS 1.3 source, boot ROM listing and driver sources (read so far: about 15% of
  the SOS text): <https://www.apple3.org/iiisourcecode.html>
- MAME `apple3.cpp`, `apple3_m.cpp`, `apple3_v.cpp`, `wozfdc.cpp`, behaviour only:
  <https://github.com/mamedev/mame/tree/master/src/mame/apple>
- Rob Justice on SOS copy protection: <https://robjapple.blogspot.com/2019/>
- Washington Apple Pi Apple III DVD: <https://archive.org/details/dvdrom-wap-apple3>
- Not yet read: the Service Reference Manual and schematics (on that DVD), and the
  KansasFest 2022 *a3 arcade* slides.

---

## 8. Answers to the verify items

Settled from the SOS 1.3 source, the boot ROM listing and the service manual:

- **VIA lines.** E-VIA CA1 is the clock chip, CA2 the keyboard, CB1 and CB2
  vertical blanking. D-VIA CA1 is any slot's IRQ. SOS sets the E-VIA's PCR to `$63`.
- **Timer 2** of the E-VIA counts displayed lines through PB6 (blanking).
- **`$C0D4/$C0D5`** turn the internal drive off and on in the sense SOS uses.
- **External drives**: `$C0D0/$C0D1` and `$C0D2/$C0D3` are two select lines that
  number the drive.
- **The fourth bank bit** exists: SOS 1.3 sizes and uses 512K.

Settled by booting:

- Missing banks do not wrap. SOS writes a zero to each from bank 6 down and takes the
  first that reads back as zero.
- Bit 0 of a font row is the left dot.
- SOS keeps the year in the clock chip's latches: `$E` is year OR `$CC`, and `$F` is
  year / 4 OR `$CC`, in BCD.

Still assumed:

- X-bytes `$90-$FF` act as `$8n`. Utilities uses only `$80-$86` and `$8F`.
- The Plus's DELETE key sends `$7F`, as the //e's does.
- RAM refresh costs the CPU nothing beyond the video's cycles.
