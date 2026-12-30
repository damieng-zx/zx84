# Plan: MSX2 (Philips NMS 8245)

Status: **All five phases done; boots to BASIC in the app.** Written against `dev` at aa4cd1d4. The user chose
Phase 2 first and the NMS 8245 as the first model.

MSX2 is a new **model of the existing `msx` machine**, not a new machine. The
first model is the Philips NMS 8245 (`nms-8245`): a European PAL MSX2 with a
built-in disk drive, whose ROMs we have.

The hard parts already exist. A throwaway harness (about 200 lines, not in the
repo) wired the real 8245 ROMs to today's `Z80`, `V9938`, `Tc8521`, `AY3891x`
and `MsxKeyboard`, with no change to any of them. It booted to
"MSX BASIC version 2.1", ran typed-in commands, switched to `WIDTH 80`, and
drew `SCREEN 5` bars, lines, a circle, a paint fill and a block `COPY`
correctly.

So most of the work is in three places: slot paging, making the V9938 good
enough for games, and the machine's surroundings (disk, clock memory, OCR,
snapshots, keyboard).

---

## 1. The machine

| | NMS 8245 | HX-10 today |
| --- | --- | --- |
| CPU | Z80, 3.579545 MHz, one M1 wait | same |
| Video | V9938, 128K VRAM | TMS9929A, 16K |
| RAM | 128K through a memory mapper | 64K flat |
| ROM | 32K BIOS + BASIC 2.1, 16K sub-ROM, 16K Disk BASIC | 32K |
| Clock | RP-5C01 with battery-backed settings | none |
| Disk | WD2793, one 720K drive, built in | optional card |
| Sound | YM2149-type PSG, key click | same |
| Cartridge slots | 2 (slots 1 and 2) | 1 emulated |
| Field | 313 or 262 lines, chosen by software | fixed 313 |

### Slot map

| Slot | Contents |
| --- | --- |
| 0 | BIOS + BASIC, 0000-7FFF |
| 1, 2 | cartridges |
| 3-0 | sub-ROM, 0000-3FFF, not mirrored |
| 3-1 | empty |
| 3-2 | 128K RAM mapper, 0000-FFFF |
| 3-3 | Disk BASIC at 4000-7FFF only; controller registers in pages 1 **and** 2 |

The last row differs from the MSX1 card, which mirrors the ROM into page 2 too.

### Ports added to the MSX1 set

| Port | Use |
| --- | --- |
| 9A, 9B | V9938 palette and indirect register writes |
| B4, B5 | clock chip address and data (four bits; the harness returned the rest as 1s) |
| FC-FF | mapper segment for pages 0-3 |

The BIOS also touches 90/91 (printer), BA (light pen), D8/D9 (Kanji), F5 and
F7. All of them can stay unconnected: the harness returned FF and booted.

### ROMs

From `N:/collections/retro/MSX/roms`:

| File | Size | SHA-1 | Hosted as (`roms/msx/`) |
| --- | --- | --- | --- |
| `MSX2.rom` | 32K | 6103b39f… | `nms-8245_basic-bios2.rom` |
| `MSX2EXT.rom` | 16K | 5c1f9c7f… | `nms-8245_msx2sub.rom` |
| `DISKN.ROM` | 16K | 459f2fc5… | `nms-8245_disk.rom` |

The first two match the 8245 hashes in openMSX's machine description. The disk
ROM does not match either hash listed there, but it has the same code as
the `msx1_disk-basic.rom` we already host and have verified: the two differ in
8 bytes, all of them behind the controller's registers. Do not use `DISKNP` or
`DISKOP`, which the accompanying notes call patched.

`romSources()` returns the BIOS only. The sub-ROM is requested beside it by
`prepare()`, as the HB-55's Data Bank is, so a 32K custom image replaces only
the BIOS. A 48K custom image is the BIOS followed by the sub-ROM.

---

## 2. What the V9938 core needs

`src/cores/v9938.ts` was built for the Einstein 256, which has little software.
MSX2 games will push it much harder. Gaps found by reading the code:

| # | Gap | Effect | Fix |
| --- | --- | --- | --- |
| 1 | The blitter does 1,024 steps per line whatever the command | 36 to 90 times too fast, so games paced by it run wrong | Charge real cycles (below) |
| 2 | Page flipping by R13 is ignored in bitmap modes; only text blink uses it | Games that alternate two pages show one | Use the blink state in `renderBitmap` |
| 3 | R18 position adjust clips at the 512-pixel edge instead of moving into the border | Smooth scrolling loses its edge columns and rows | Render the line with its border |
| 4 | The border is filled once per frame | Border colour changes mid-frame do not show | Fill per line (comes with 3) |
| 5 | The HR flag is faked from how often it is read | Code that times itself on HR drifts | Derive it from the beam position |
| 6 | Any mode change aborts the running command | Suspected wrong between bitmap modes | Check against the data book, then fix |
| 7 | VRAM is always 192K | The 8245 has 128K and no expansion bank | Constructor option; MXM then reads FF |

**Blitter speed.** openMSX's logic-analyser measurements give these costs, in
VDP cycles (1,368 per line). They are minimums: a busy bus makes them longer.

| Command | Per byte or pixel | Per line | Most per scanline |
| --- | --- | --- | --- |
| HMMV | 48 | 56 | 28 bytes |
| YMMM | 64 | 0 | 21 bytes |
| HMMM | 88 | 64 | 15 bytes |
| LMMV | 96 | 64 | 14 pixels |
| LMMM | 120 | 64 | 11 pixels |
| LINE | 112 | 32 per minor step | 12 pixels |

Start with these minimums as a cycle budget. The next step up is counting
access slots (154 per line with the screen off, 88 with sprites off, 31 with
sprites on), which decides how much slower commands get while a picture is
showing. Do that only if a real title needs it. SRCH, PSET and POINT were not
measured.

The Einstein 256 shares this core, so its tests must pass unchanged and its
boot must be rechecked after Phase 1. One existing test fixes the current
"bounded slice" behaviour and will need new expected values worked out from the
table.

---

## 3. Design decisions

1. **Same machine folder, new model.** `MsxConfig` gains `vdp`, `vramKB`,
   `mapperKB`, `rtc`, `builtInDisk` and `subRom`. The machine picks its VDP
   type once at construction, as `EinsteinMachine` does.
2. **Slots become a table.** `MsxMemoryLayout` describes a few fixed
   arrangements, and its unused `expansions` flag can only shuffle those.
   Replace it with one entry per slot and sub-slot, naming the device there
   (BIOS, sub-ROM, cartridge, RAM, mapper, disk, firmware, empty). The fast
   path stays as it is: eight 8K read and write views, rebuilt on a slot or
   mapper write.
3. **50/60 Hz at run time.** R9 bit 1 picks 313 or 262 lines, and European
   users switch Japanese games to 60 Hz. Latch it at the start of each frame
   and derive `frameHz` and `tStatesPerFrame` from it: 71,364 T-states
   (50.16 Hz) or 59,736 (59.92 Hz). The base machine reads both live.
4. **Same picture size as the Einstein 256.** 576×240 at half pixel width.
   Border and OCR code can then share its geometry.
5. **Clock chip as is.** `Tc8521` is register compatible. Its RAM holds the
   machine's `SET` options, so save it through `persistMedia` /
   `restorePersisted`, as the NC100 and BBC Master do.
6. **No colour-map setting on this model.** Software sets the palette.

---

## 4. Phases

Each phase ends with the test suite, `tsc` and `depcheck` clean, and the three
MSX1 models behaving as before.

### Phase 1: V9938 for games (medium)

Gaps 1 to 7, with tests written from the data book and the measurements, not
from the current output. This is independent of the other phases.

**Done when:** each gap has a test that fails on today's core; the Einstein 256
still boots.

**Done, 2026-12-30.** `tests/cores/v9938-timing.test.ts` and
`tests/einstein/v9938.test.ts`. The Einstein 256's picture is pixel-identical to
the old core's at its prompt and booting its master disk. Access-slot timing is
not modelled. Of 20 titles tried on the 8245, only Flight Simulator used an MSX2
screen mode, so R13 and R18 are proved by tests, not by a game.

### Phase 2: slots and boot (medium)

- Slot table, sub-slots on a real model, RAM mapper, sub-ROM.
- Model `nms-8245` in the config, descriptor, registry, model menu, ROM labels.
- VDP choice, ports 9A/9B/B4/B5/FC-FF, run-time 50/60 Hz.

**Done when:** the real ROMs boot to BASIC 2.1 in a skip-if-missing test like
`msx-cassette-real-bios.test.ts`, `WIDTH 80` works, and an MSX1 cartridge and a
`.cas` still run on the new model.

**Done, 2026-12-30.** `tests/msx/msx2-nms8245.test.ts` needs no ROMs;
`tests/msx/msx2-real-bios.test.ts` boots the real ones. Eight MSX1 cartridges
were compared with the HX-10: seven match, and Boulder Dash loses its colours
because it wipes the BIOS's sub-ROM slot number itself. Parts of Phase 4 came
along because the machine needed them: text reading at 40 and 80 columns, the
BASIC listing through the mapper, `.msxstate`, `chip_state` and the Memory
Layout pane. Still open from this phase:

- The BIOS and sub-ROM are not on the ROM host.

### Phase 3: disk and clock (small)

- Built-in controller in 3-3 with the page-1-only ROM. No Peripherals-pane
  option: the `msx-floppy` gate moves from the shared capabilities to the
  MSX1 models.
- One drive by default, two selectable.
- Clock memory saved between visits.

**Done when:** MSX-DOS 1 boots; `FORMAT` and `COPY` produce a disk an
independent reader accepts; `SET TITLE` survives a reload.

**Done, 2026-12-30.** MSX-DOS 1.03 boots, and the disks it formats and copies to
were read back by an independent FAT12 reader. The disk ROM is the MSX1
interface's apart from eight bytes the registers cover, so it is not a third file
to host. Two faults turned up: the flag register's two bits were swapped, and a
blank disk hung a 64 KB machine at boot.

### Phase 4: tools and presentation (medium)

(Text reading, BASIC listing, `.msxstate`, `chip_state` and the Memory Layout pane
were done with Phase 2.)

- On-screen keyboard, drawn from photos.
- `docs/machines/msx.md`, README table, machine images, changelog.

**Done, 2026-12-30,** except the changelog, which is written at release time. The
TV look now follows a program that changes the field rate.

### Phase 5: real software (size depends on findings)

- Sweep MSX2 cartridges and disks; fix what breaks.
- Rerun part of the MSX1 collection on the 8245 to catch slot mistakes.

This phase decides whether access-slot timing is needed, and it is the only
real test of Phase 1.

**Done, 2026-12-30.** All 1,269 cartridge images and 2,232 disk images were run
on the HX-10 and the 8245 side by side.

- **Access-slot timing is not needed so far.** 27 images use the MSX2 screen
  modes, and between them nearly every kind of drawing command; none draws wrongly.
  We hold no game sold only for the MSX2, so this is not the last word.
- **Slots are right.** Disks patched to find RAM in the 8245's own sub-slot run.
- **Two faults fixed.** RAM now holds the pattern measured on a real 8245 at
  power-on (Mahjong Friend waits for it), and Bomber King gets the right board on
  every model.
- What still fails is MSX1 software that clashes with the 8245's ROMs, slots or
  free memory; `docs/machines/msx.md` lists the kinds.

### Later, each separate

- **Second cartridge slot.** The ROM service allows one per machine, so this
  touches the shared interface and the ROM pane.
- **NMS 8250 / 8255.** Same BIOS and sub-ROM as the 8245, with two drives.
  Nearly free once this lands.
- **MSX-MUSIC (FM-PAC).** Needs a YM2413 core. The FM-PAC ROM is in the
  collection.
- **MSX-DOS 2, SCC+, more cartridge mappers.**
- **MSX2+.** Needs V9958 additions and machine ROMs we do not have.

---

## 5. Risks and open questions

1. **Little MSX2 software to test with.** The collection has 1,202 cartridge and
   1,809 disk games. Names do not say which need an MSX2, but some use one when
   they find it (Space Crusader, Nemesis 3, Flight Simulator, Super Pierrot).
   Dragon Quest II and Karuizawa need 256 KB, more than the 8245's mapper has.
2. **Disk register details on the 8245.** Settled: its driver uses the track and
   sector registers in the ordinary way.
3. **Exact timing of the VR, HR and line-interrupt flags** was not found in the
   data book sections read. Split-screen games will show whether the current
   line-level model is close enough.
4. **Interlaced 424-line pictures** will flicker between fields, as the core
   does now. Weaving them into one picture is a display feature, left out.
5. **Keyboard.** Settled from photos: no numeric keypad.

## 6. Sources

- V9938 timing measurements: openmsx.org/vdp-vram-timing/vdp-timing.html and
  vdp-timing-2.html
- V9938 data book: map.grauw.nl/resources/video/v9938/v9938.xhtml
- Memory mapper: msx.org/wiki/Memory_Mapper
- Clock chip memory: MSX2 Technical Handbook, chapter 5
  (konamiman.github.io/MSX2-Technical-Handbook)
- 8245 slot map and ROM hashes: openMSX's machine description, read as a
  hardware reference only
- `NMS8245.TXT`, in the ROM set's folder
