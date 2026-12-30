# Atari 8-bit

Atari's 8-bit home computer line: a 6502 with three custom chips — ANTIC
(display list processor), GTIA (colour, players/missiles, collisions) and POKEY
(sound, keyboard scan, serial) — plus a 6520 PIA. zx84 emulates the 400/800 and
the XL/XE machines in both TV standards, on Atari's own OS and BASIC or on the
open-source AltirraOS and Altirra BASIC. It also has the
[5200 console](#atari-5200), the same chips behind a cartridge slot and two
analogue controllers.

<p align="center">
  <img src="../images/machines/atari-8bit.png" alt="The Atari 800XL at the Altirra BASIC prompt"><br>
  <img src="../images/machines/atari-8bit-keyboard.png" alt="The Atari 800XL keyboard, with its console keys">
</p>

| | |
| --- | --- |
| **Manufacturer** | Atari, Inc. |
| **Released** | 1979–1985 (5200: 1982) |
| **CPU** | MOS 6502 at 1.7897725 MHz (NTSC) / 1.773447 MHz (PAL); 6502C on the XL/XE boards |
| **zx84 kind** | `atari` — [`src/machines/atari/`](../../src/machines/atari/) |
| **Model ids** | `atari400` `atari800` `atari600xl` `atari800xl` `atari1200xl` `atari65xe` `atari130xe` `atari800xe` `atari5200` |
| **Accuracy** | scanline — each line is drawn with its mid-line register writes replayed (no accuracy selector) |
| **Status** | Working: boots to `READY`, BASIC, disk and cassette I/O, cartridges and `.xex` executables, snapshots. |

**Legend:** ✅ supported · ◐ partial (see notes) · ✗ not emulated · — not applicable to this model

---

## Models

| Model | Year | RAM | ROM | Video | Sound | Storage | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 400 (`atari400`) | 1979 | 16 KB | 10 KB OS | ANTIC + GTIA, 320×192 | POKEY + internal speaker | cassette, 810 disk, cartridge | membrane keyboard |
| 800 (`atari800`) | 1979 | 48 KB | 10 KB OS | ANTIC + GTIA | POKEY + internal speaker | cassette, 810 disk, cartridge | two cartridge slots on the real machine |
| 600XL (`atari600xl`) | 1983 | 16 KB | 16 KB XL OS | ANTIC + GTIA | POKEY | cassette, disk | BASIC in ROM |
| 800XL (`atari800xl`) | 1983 | 64 KB | 16 KB XL OS | ANTIC + GTIA | POKEY | cassette, disk | BASIC in ROM; the default model |
| 1200XL (`atari1200xl`) | 1982 | 64 KB | 16 KB 1200XL OS | ANTIC + GTIA | POKEY | cassette, disk, cartridge | no built-in BASIC |
| 65XE (`atari65xe`) | 1985 | 64 KB | 16 KB XL/XE OS | ANTIC + GTIA | POKEY | cassette, disk | BASIC in ROM |
| 130XE (`atari130xe`) | 1985 | 128 KB | 16 KB XL/XE OS | ANTIC + GTIA | POKEY | cassette, disk | 4 × 16 KB banked extended RAM |
| 800XE (`atari800xe`) | 1985 | 64 KB | 16 KB XL/XE OS | ANTIC + GTIA | POKEY | cassette, disk | BASIC in ROM |
| 5200 (`atari5200`) | 1982 | 16 KB | 2 KB BIOS | ANTIC + GTIA | POKEY | cartridge | console; NTSC only |

The TV standard is a **locale**, not a model: every computer was sold in NTSC
and PAL form with the same logic and a different crystal, scanline count and
GTIA. `'us'` builds the NTSC machine, every other locale the PAL one, and the
same OS image serves both — the machine tells PAL from NTSC through GTIA, as
the real hardware does.

### ROM sets

Each model can start with either of two firmware sets, chosen under **Hardware →
Firmware** (or `firmware` in the MCP `model` tool). Changing it restarts the
machine; disks, tapes and cartridges stay in.

| Model | Atari | Altirra |
| --- | --- | --- |
| 400, 800 | OS rev B, `os-rev-b.rom` | AltirraOS 3.44 (400/800 build), `altirraos-800.rom` |
| 600XL | XL OS rev 1, `xl-os-rev1.rom` | AltirraOS 3.44 (XL/XE build), `altirraos-xl.rom` |
| 800XL | XL OS rev 2, `xl-os-rev2.rom` | as above |
| 1200XL | 1200XL OS rev 10, `xl-os-rev10.rom` | as above |
| 65XE, 130XE, 800XE | XL/XE OS rev 3, `xl-os-rev3.rom` | as above |
| BASIC, on all of these | Atari BASIC rev C, `basic-rev-c.rom` | Altirra BASIC 1.59, `altirra-basic.rom` |
| 5200 | 5200 BIOS, `5200-bios.rom` | Altirra 5200 OS, `altirra-5200.rom` |

All are under `atari/` on the ROM host. The computers start with Altirra's
until changed and the 5200 with Atari's; the two have separate settings. BASIC
is in ROM on the 600XL, 800XL and XEs, and a cartridge on the 400, 800 and
1200XL that is fitted while the slot is empty.

Altirra's firmware is Avery Lee's open-source replacement. The same images serve
both TV standards; Atari's OS rev B is the NTSC build, which also runs on the
PAL 400 and 800.

An image of your own can go over either set in the ROM pane, and is kept with
the set it was added to. A 10 KB drop is recognised as a 400/800 OS, a 16 KB one
as an XL OS and a 2 KB one as a 5200 BIOS; an 8 KB drop is a BASIC cartridge, so
it goes to the media path rather than being installed as firmware.

---

## Built-in hardware

| Part | Models | Status | Notes |
| --- | --- | --- | --- |
| MOS 6502 / 6502C | all | ✅ | 114 cycles per scanline; 262 lines NTSC, 312 PAL, 240 displayed in both |
| ANTIC | all | ✅ | display lists, playfield modes 2–F, players/missiles DMA, vertical scroll, cycle stealing from the CPU |
| GTIA | all | ✅ | colour and luminance, players/missiles, priorities, collisions, CONSOL, the PAL pin, the 400/800's internal speaker |
| POKEY | all | ✅ | four sound channels, keyboard scan, serial and SIO, pot counters, random numbers |
| 6520 PIA | all | ✅ | two joysticks on port A and the GTIA triggers; on the XLs port B is the memory-control register |
| Keyboard | all | ✅ | scanned by POKEY, with the 400's membrane deck and the XL/XE full-travel deck on screen |
| Cassette (410/1010) | all | ✅ | `.cas` played at signal level (custom loaders see it) and at record level for instant `CLOAD`; `CSAVE` is recorded |
| SIO bus | all | ✅ | disk drives D1:–D4: with selectable models, and the program recorder |

---

## Peripherals

| Peripheral | Type | Models | Status | Notes |
| --- | --- | --- | --- | --- |
| VideoBoard XE | video | XL/XE | ◐ | FX 1.26a, 512 KB VRAM, selectable $D640 or $D740 register base |
| Cartridge slot | ROM | all | ✅ | 4K (mirrored), 8K, 16K, OSS banked, XEGS 32/64/128K, Williams 32/64K, DB 32K, Express/Diamond 64K, SpartaDOS X 64/128K, Atarimax 128K, MegaCart 16K–1MB and Bounty Bob 40K images |
| 810, 1050, XF551, SIO2PC drives | disk | all | ✅ | D1:–D4:, each with its own model; SIO2PC (any image) is the default |
| XG-1 light gun, CX-75 light pen | input | all but the 5200 | ✅ | In joystick port 1, or port 4 on the 400, whose other ports do not reach ANTIC. The beam's position is latched in PENH and PENV, 42 colour clocks late for the gun and 25 for the pen. The gun's trigger line is low at rest and high when pulled; the pen's switch is the other way up. Plugged in from the Peripherals pane |
| CX40 joysticks | input | all | ✅ | two ports, one fire button each; keys and gamepads drive the same lines |

**Combination rules:** on the models with BASIC in ROM, BASIC is part of the
system image. On the 400/800/1200XL it is a cartridge: the shell hidden-mounts
BASIC when the slot is empty, so the machine still comes up with BASIC,
and a mounted cartridge replaces it.

---

## Atari 5200

The 5200 SuperSystem is a 400 with the computer taken off it: the same 6502,
ANTIC, GTIA and POKEY, with no PIA, serial bus, keyboard, tape or disk. Its
programs do not run on the computers, because the chips and the ROM are at other
addresses:

| Range | |
| --- | --- |
| `$0000-$3FFF` | RAM |
| `$4000-$BFFF` | cartridge |
| `$C000-$CFFF` | GTIA |
| `$D400-$D4FF` | ANTIC |
| `$E800-$EFFF` | POKEY |
| `$F800-$FFFF` | BIOS, starting with its character set |

The console has no power without a cartridge, so it waits for one.

**Controllers.** Each of the two has an analogue stick on two of POKEY's pot
inputs, a lower and an upper fire button, and a keypad. A gamepad's stick is
passed on proportionally; keys and the on-screen pad give full deflection. The
real stick stays where it is put, but this one centres with the host's. The
upper button is the second fire button. Host keys for controller 1's keypad:

| Keypad | Host |
| --- | --- |
| 0–9 | 0–9 |
| \* and # | − and = |
| START, PAUSE, RESET | F2, F3, F4 |

The Keyboard pane shows the same keypad. Controllers 3 and 4 of the first
version of the console are not connected.

**Cartridges.** `.a52`, `.bin` and `.rom` dumps, and `.car` images of types 4,
6, 7, 16, 19, 20 and 71–74: 4K to 32K, Bounty Bob Strikes Back's 40K board and
the 64K–512K Super Cart. A dump with no header is identified by its size. The two
16K boards are the same size, so those are told apart by the addresses their code
uses; a `.car` header settles it.

---

## VideoBoard XE

Choose **Peripherals → VBXE → FX 1.26a ($D640)** before loading a VBXE
program. The board defaults to Off. Changing this setting restarts the
machine. Choose $D740 for software that expects the alternate address.
With MCP, use the `model` tool with `target: "atari800xl"` and `vbxe: "d640"`.
The other values are `d740` and `none`.

The board provides two MEMAC windows, four programmable palettes, XDL graphics
and 80-column text, attribute maps, overlay priority and collisions, and
blitter modes 0–6 with chained commands and completion IRQs. Output is 672×240
with two samples per pixel in 320-wide games. **Display → Aspect** defaults
to **Square pixels** for VBXE, so at 2× each game pixel covers exactly 2×2
screen pixels. Select **TV (4:3)** to match the stock Atari proportions
without restarting the game. The Memory pane splits VRAM into eight 64 KB regions.
Native snapshots carry the board, its base address, VRAM and any pending
blit. Loading a stock state removes the board for that session.

Blitter timing uses a cycle budget. It does not yet model individual VRAM bus
conflicts with display fetches or MEMAC. RAMBO and FX 1.27 extensions are
outside this implementation. See the [FX 1.26 Programmer's Manual](https://device.report/m/2b44d7b41aed61421d774e1ac7641f99a5c3c33d3e7e568cb84f827906f70435.pdf)
and [Altirra Hardware Reference Manual, chapter 12](https://www.atari800xl.eu/docs/reference/altirra-hardware-reference-manual.pdf#page=360).

### Light gun and light pen

The delays are measured ones: Analog Computing 75 (August 1989) for the XG-1, whose
readings run from PENH 90 and PENV 17 at the playfield's top left, and Atari's own
figures for the CX-75. The size of the spot and the brightness that counts as light
are assumptions. The real gun's horizontal jitter is left out.

A dark spot latches nothing. The gun games flash the screen white for a shot;
Operation Blood does not, and its crosshair stays put over a black window. The pen
takes a darker colour than the gun, as AtariGraphics draws on blue.

| Software | What was tried |
|---|---|
| Bug Hunt, Barnyard Blaster, Crossbow, Alien Blast | A shot on a target scores, or knocks it down |
| Crime Buster, Cementerio, Sharp Shooter | Shots land where they were aimed |
| Operation Blood | The crosshair follows. Needs Atari's OS ROM, not AltirraOS |
| Special Forces - Operation Blood II (light gun version) | Needs Atari's OS ROM; not got past its title |
| AtariGraphics | Calibrates, then draws where the pen touches |
| Letter Tutor | Calibrates; lesson and stroke menus work |

### Dungeon Walker 1.1

Load the XEX on an 800XL with VBXE fitted. Press E for English or P for Polish,
advance the notes with Space, then use joystick fire at the title. On a stock
machine, the program aborts its loading sequence after the language screen
when neither board address responds. It needs no disk image.

For the optional boot test, point `ATARI_DUNGEON_WALKER` at the XEX and put
`altirraos-xl.rom` and `altirra-basic.rom` in `ATARI_ROM_DIR` or `mcp/.cache`.
Run `pnpm exec vitest run tests/atari/vbxe` to include it alongside the synthetic
memory, video, blitter and snapshot tests.

## Media formats

| Extension | Kind | Device | Load | Save | Notes |
| --- | --- | --- | --- | --- | --- |
| `.atr` | disk | D1:–D4: | ✅ | ✅ | ATR container with its per-sector status; any image size up to hard-disk |
| `.xfd` | disk | D1:–D4: | ✅ | ✅ | raw sector dump; written back as ATR |
| `.cas` | tape | program recorder | ✅ | ✅ | FUJI blocks, including `fsk ` level blocks; what `CSAVE` writes since reset |
| `.xex`, `.com` | executable | autostart | ✅ | — | armed and run at the OS's load point, then cleared by a real boot disk |
| `.rom`, `.car`, `.bin` | cartridge | slot | ✅ | — | as above, plus 256K–1MB MegaCart via `.car` |
| `.a52` | cartridge | slot | ✅ | — | 5200 only; it also takes `.car`, `.bin` and `.rom` |
| `.a8state` | snapshot | native state | ✅ | ✅ | zx84's own format; no other emulator's snapshots are read |
| `.zip` | archive | per member | ✅ | — | entries matching the above are offered |

**Save menu exports:** `.a8state` snapshot, `.cas` tape (`tape-tap`), PNG
screenshot, RAM dump.

---

## Emulation features

| Feature | Status | Notes |
| --- | --- | --- |
| ANTIC cycle stealing | ✅ | refresh, display-list, playfield and player/missile DMA each take the cycles of the line they take on hardware, so the CPU's effective clock drops the same way and its writes land where they should; WSYNC releases it at cycle 105 |
| Mid-line register writes | ✅ | colour, character-set and display-list changes take effect from the cycle they land on, not from the next line |
| GTIA modes | ✅ | the ten special modes, over the hi-res ANTIC modes |
| Region palettes | ✅ | NTSC and PAL GTIA colour tables, chosen from the model's locale, and XFormer's in both |
| Drive models | ✅ | the Drives pane fits 810 / 1050 / XF551 / SIO2PC per drive; a disk the model cannot read mounts and then fails as error 144 |
| Autostart | ✅ | reads the DOS directory or the first tape record and types what a person would — boot with or without BASIC, `RUN "D:NAME.BAS"`, `CLOAD` + `RUN`, or hold START for a boot tape; every wait has a limit, so a plan that misses its prompt is dropped quietly. Load and drag-and-drop take a fitted cartridge out first, since it would boot instead; a disk put in from the Drives pane leaves it in |
| BASIC listing and variables | ✅ | read from Atari BASIC's tables when BASIC is resident |
| Screen OCR / TEXT overlay | ✅ | the 40×24 GRAPHICS 0 grid, through the OS's own character set |
| On-screen keyboard | ✅ | A face for each: the 400's membrane, the 800, the 600XL and 800XL, the 1200XL, and the XE's pale caps with their graphics on the fronts and the slanted console keys above. Each case's nameplate is traced from photographs at its real size |
| Snapshots | ✅ | `.a8state` carries RAM, banked extended RAM, the custom chips and the media |

---

## Tools and integration

| Tool | Status | Notes |
| --- | --- | --- |
| Debugger (breakpoints, stepping, disassembly) | ✅ | shared 6502 debug service |
| Trace | ✅ | `full`, `portio` |
| Screen OCR / TEXT overlay | ◐ | text modes only; graphics screens have no text to transcribe |
| Software library | ✗ | no Atari catalogue |
| Machine-specific panes | ✅ | Banks pane (the memory map is real), BASIC listing and variables, Drive pane with per-drive models, on-screen keyboard |
| MCP tools | ✅ | the generic 6502 tools, plus the ROM-region and memory views |

---

## Known issues

| Issue | Affects | Severity | Notes |
| --- | --- | --- | --- |
| No screen dump | all | low | the Save menu offers a PNG screenshot but not the machine's own screen format |
| OCR is text-only | all | low | the overlay covers the 40×24 GRAPHICS 0 grid; graphics modes are not transcribed |
| Cassette is `.cas` only | all | low | `.wav`/`.csw` recordings are not accepted, and saving writes `.cas` |
| No commercial 5200 cartridge tested | 5200 | medium | checked with hand-assembled programs on two BIOS images; no game images were available |
| Frame-level convenience paths | all | low | the Display pane offers no accuracy selector; the renderer is always the scanline one |

## Not emulated

- **Printer and plotter output** — the 820/1020 and the printer handlers behind
  them are absent, so nothing is captured for the Save menu.
- **Mouse and trackball** — the machine has no mouse interface declared; the
  joystick ports take sticks, a light gun or a light pen.
- **Second cartridge slot of the 800** — one slot is modelled.

## Faithful quirks

- **The TV standard is the machine, not the ROM.** PAL and NTSC are the same
  logic and the same OS image; GTIA's PAL pin is what software reads to tell
  them apart.
- **BASIC is firmware on some models and a cartridge on others.** The
  400/800/1200XL boot it from the slot; the 600XL/800XL/XE have it in ROM.
- **RAM under the ROMs.** On the XLs, PIA port B is a memory-control register:
  the OS can uncover RAM beneath the OS and BASIC ROMs.
- **The 130XE's extended RAM is windowed, not paged.** Its four 16K banks are
  mapped over `$4000-$7FFF` for the CPU, ANTIC or both, chosen in the same
  control register.
- **A disk the drive cannot read still mounts.** The drive answers and then
  fails with device error 144 rather than timing out, which is why the mount
  message names the model the image needs.
- **The cassette has two readers.** The OS loads a record whole through SIOV
  (instant `CLOAD`), while custom loaders sample the signal level; both share
  one tape position, so a loader that gives up mid-file leaves the tape where a
  real recorder would have.

---

## Verification

| Reference | Result | Last checked |
| --- | --- | --- |
| `tests/atari/altirra-boot.test.ts`, `atari-boot.test.ts` | boots the hosted AltirraOS to `READY` and runs `PRINT` in BASIC | 2026-11-22 |
| `tests/atari/antic.test.ts`, `gtia.test.ts`, `video.test.ts`, `mid-line.test.ts`, `palette.test.ts` | playfield modes, players/missiles, GTIA special modes, mid-line writes, region palettes | 2026-11-22 |
| `tests/atari/light-gun.test.ts` | PENH and PENV against the published readings, the switch lines, GTIA's trigger latch, which port | 2026-12-30 |
| `tests/atari/pokey.test.ts`, `pia.test.ts`, `keyboard.test.ts` | sound channels, joystick/trigger lines, keyboard scan | 2026-11-22 |
| `tests/atari/atr.test.ts`, `xfd`, `disks.test.ts`, `sio.test.ts`, `sio-bus.test.ts`, `ocean-drive.test.ts` | ATR/XFD geometry, drive models and the SIO fast path | 2026-11-22 |
| `tests/atari/cassette.test.ts`, `cassette-signal.test.ts` | record-level `CLOAD`, signal-level custom loaders, `CSAVE` | 2026-11-22 |
| `tests/atari/xex.test.ts`, `autostart.test.ts`, `roms.test.ts` | `.xex` arming, cold-start autostart, ROM sockets and cartridge handling | 2026-11-22 |
| `tests/atari/cartridge.test.ts` | XEGS, Williams/DB, Express/Diamond, SpartaDOS X, Atarimax, MegaCart and Bounty Bob boards: image detection, bank windows and bus switching | 2026-11-26 |
| `tests/atari/firmware.test.ts` | every model booted on Atari's and on Altirra's firmware, NTSC and PAL, when the images are present | 2026-12-26 |
| `tests/atari/console-5200.test.ts` | 5200 memory map, sticks, keypad, buttons, cartridge boards, snapshot; boots Atari's 1982 BIOS and Altirra's when present | 2026-12-26 |
| `tests/atari/basic.test.ts`, `ocr.test.ts`, `snapshot.test.ts`, `memory.test.ts`, `xl.test.ts`, `peek.test.ts`, `machine.test.ts` | BASIC tables, OCR grid, `.a8state` round trip, XL banking, registration | 2026-11-22 |
