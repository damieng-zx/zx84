# Tatung Einstein

Tatung's Z80-based home computer: the TC-01 with a TMS9929A video chip and an
8 KB boot monitor, and the later Einstein 256 with a V9938 video chip and MOS 2.1.
zx84 emulates both as disk-only machines: the MOS boots to its monitor, and
BASIC or Xtal DOS loads from a floppy image in drive A:.

<p align="center">
  <img src="../images/machines/tatung-einstein.png" alt="The Einstein TC-01 at the MOS prompt"><br>
  <img src="../images/machines/tatung-einstein-keyboard.png" alt="The Einstein TC-01 keyboard, with its keypad">
</p>

| | |
| --- | --- |
| **Manufacturer** | Tatung |
| **Released** | 1984 (TC-01), 1986 (256) |
| **CPU** | Zilog Z80A — 4 MHz |
| **zx84 kind** | `einstein` — [`src/machines/einstein/`](../../src/machines/einstein/) |
| **Model ids** | `einstein-tc01` `einstein-256` — the MCP `model` target and `?model=` value |
| **Accuracy** | Scanline: the CPU runs line by line (313 lines, 80,000 T-states per 50 Hz frame) and the VDP renders each line as it goes; no memory contention; no accuracy selector is offered |
| **Status** | Boots the MOS monitor and Xtal DOS from disk on both models; disk-only (no tape); native `.einstate` snapshots |

**Legend:** ✅ supported · ◐ partial (see notes) · ✗ not emulated · — not applicable to this model

---

## Models

| Model | Year | RAM | ROM | Video | Sound | Storage | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- |
| TC-01 (`einstein-tc01`) | 1984 | 64 KB | 8 KB MOS | TMS9929A, 16 KB VRAM, 256×192 | AY-3-8910 | 2 × WD1770 floppy drives | PAL 50 Hz; output buffer 320×240 with border. 8251 USART is stubbed |
| Einstein 256 (`einstein-256`) | 1986 | 64 KB (+ 192 KB VRAM) | 16 KB MOS 2.1 | V9938, 192 KB VRAM, 512×212 | AY-3-8910 | 2 × WD1770 floppy drives | Output buffer 576×240 presented at half width (`pixelAspectX` 0.5); adds ALPHA LOCK latch and system-status port; no PIO or ADC0844 |

### ROM sets

The system ROM can be replaced from the ROM pane (a single image, no separate
pages) and reset to the default. There are no locale variants. Dropping a raw
ROM image while an Einstein is active picks the model by size: 8 KB selects the
TC-01, 16 KB the 256.

| Model | Locale | ROM pages | Source |
| --- | --- | --- | --- |
| TC-01 | — | 1 × 8 KB (`einstein/mos12.rom`) | hosted (ROM CDN) |
| Einstein 256 | — | 1 × 16 KB (`einstein/mos21.rom`) | hosted (ROM CDN) |

The optional Xtal DOS system disk (`einstein/xtaldos.dsk`) is fetched from the
same CDN and cached; see Peripherals.

---

## Built-in hardware

| Part | Models | Status | Notes |
| --- | --- | --- | --- |
| Z80A CPU | all | ✅ | Shared core [`src/cores/`](../../src/cores/); 4 MHz; boots in interrupt mode 2 |
| Memory map | all | ✅ | 64 KB RAM. Reads of 0x0000–0x7FFF come from the MOS while the overlay is on, writes always land in RAM. 0x4000–0x7FFF reads 0xFF while the overlay is on. TC-01 mirrors the 8 KB MOS across 0x0000–0x3FFF; the 256 maps its 16 KB linearly. Port 0x24 toggles the overlay (any read or write) |
| TMS9929A VDP | TC-01 | ◐ | [`src/cores/tms9918a.ts`](../../src/cores/tms9918a.ts). Text, Graphics I, Graphics II and sprites; Multicolor mode and exact fifth-sprite and coincidence reporting are approximations. Frame flag is polled by the MOS (not wired to the CPU). Five colour maps (see Emulation features) |
| V9938 VDP | 256 | ✅ | [`src/cores/v9938.ts`](../../src/cores/v9938.ts). All text, character and bitmap modes (GRAPHIC 2 to 7), both sprite engines, line and frame interrupts, 512-colour palette, display adjust (R18), blitter command processor with command times measured on a real chip, page flipping (R13), 128 KB main + 64 KB expansion VRAM. R25–R27 are absent (V9958-only). Interrupt on the daisy chain, vector 0xFE, masked until port 0x80 bit 0 is set |
| AY-3-8910 | all | ✅ | 2 MHz clock, ABC stereo by default. Beeper gain is zero (no beeper). Its I/O ports carry the keyboard scan |
| Keyboard | all | ✅ | 8×8 matrix scanned through AY port A (row select) and port B (columns). SHIFT, CONTROL and GRAPH are read from status port 0x20. A 50 Hz scan raises the keyboard interrupt (vector 0xF7), masked at reset |
| WD1770 FDC | all | ✅ | Shared WD179x core in WD1770 mode. Ports 0x18–0x1B (mirrored at 0x1C–0x1F), polled (INTRQ and DRQ are not wired). Drive select latch 0x23: one-hot on bits 0–3, side on bit 4, no motor or density bit. Type I commands pulse BUSY because the MOS waits for it |
| Z80 CTC | all | ✅ | [`src/cores/z80-ctc.ts`](../../src/cores/z80-ctc.ts). Timer prescaler on the 4 MHz CPU clock; channels 0–2 clocked by a 2 MHz pin; channel 2 zero-count chained to channel 3 trigger (the periodic interrupt source); heads the daisy chain and decodes RETI |
| Board interrupts | all | ✅ | The board’s daisy chain is, in priority order, keyboard (0xF7), CTC, ADC (0xFB), (256: V9938 0xFE), fire (0xFD) — MAME’s `einstein_daisy_chain`. The **keyboard sits above the CTC**, so a key press is serviced even while a CTC channel is under service; the ADC, V9938 and fire button are below it and wait for its RETI. Each is masked by a port 0x20, 0x21 or 0x25 write |
| ADC0844 | TC-01 | ✅ | Ports 0x38–0x3F. A write is the MUX address, in all of the chip's modes (one channel, or the difference of two), and starts a conversion; after 120 T-states (30 µs, typical in its data sheet) the result is latched and the ADC interrupt raised; a read returns the result and clears the interrupt. Channels 1/2 are joystick 1 X/Y, 3/4 joystick 2. X reads 0 at full left and 0xFF at full right, Y 0xFF at full up and 0 at full down, centred 0x80. Joystick 2 reads 0, as an empty socket, until it is first moved after a reset; what an empty socket really reads is not documented, and 0 is a choice that lets Hustler's menu take keys (channels from the Hardware Manual, page C.1, and the BASIC manual, page 32; directions from readings on a real TC-01 in Einstein Monthly, volume 1 number 3, page 13) |
| Pseudo-ADC | 256 | ✅ | Port 0x38. A write latches the selection and raises the ADC interrupt; a read clears it and returns 0x00 (left or down), 0x7F (centred) or 0xFF (right or up). Selections 4 and 5 are X and Y of port B (player 1), 6 and 7 of port A (player 2); the Owners Manual (pages 105 and xl) calls them joysticks 2 and 1. It says a socket with no joystick reads 127. It lists no other selections, and what they return is not documented; they read 0x7F here. Hustler and Boardello use selections 0 and 1, so their menus take no keys on a 256 |
| Joystick ports | 256 | ✅ | 0x30 (port A, joystick 2) and 0x32 (port B, joystick 1): b0 up, b1 down, b2 left, b3 right, b4 fire, active low; b6–b5 printer status |
| ALPHA LOCK latch, system status | 256 | ✅ | Port 0x22 toggles the latch on any access; port 0x26 reports ALPHA LOCK key, ROM paged in, and hardwired dipswitches (50 Hz, parallel printer, English, no mouse). The ALPHA LOCK key has a lamp on the on-screen keyboard |
| Intel 8251 USART | all | ✗ | Stubbed: status reads return Tx-ready, no receive, writes ignored |
| Z80 PIO | TC-01 | ◐ | [`src/cores/z80-pio.ts`](../../src/cores/z80-pio.ts). Port A (data 0x30, control 0x31) is the printer's, with nothing on it; port B (data 0x32, control 0x33) is the user I/O socket (Hardware Manual, page 3.18). Mirrored at 0x34–0x37; the control registers read 0xFF. All four modes set which lines are driven. No handshake and no interrupts |

---

## Peripherals

| Peripheral | Type | Models | Status | Notes |
| --- | --- | --- | --- | --- |
| Floppy drives A: and B: | disk | all | ✅ | Two WD1770 drives (units 0 and 1). Per-drive write-protect, drive-B force-ready, flip side for flippy images, and drive sounds (profile chosen from the image capacity) |
| Xtal DOS boot disk | disk | all | ✅ | Hardware-pane checkbox **Xtal DOS**, on by default. While drive A: is empty a hidden Xtal DOS system disk (fetched from the ROM CDN and cached) is mounted there, so the machine boots straight into Xtal DOS. A disk the user loads into drive A: replaces it; ejecting that disk brings it back; turning the option off removes it. If the disk cannot be fetched the option does nothing |
| Joysticks | input | all | ✅ | Two sticks with one fire button each. Fire is status port 0x20 bit 0 (player 1) or bit 1 (player 2), active low, and raises the fire interrupt at the next 50 Hz scan. On the TC-01 the sticks feed the ADC0844 — a gamepad's analogue stick proportionally, keys and the on-screen pad at full deflection; on the 256 they drive the digital ports (half deflection counts as pushed) |
| J&K speech synthesiser | sound | TC-01 | ✅ | Peripherals-pane checkbox **Speech synthesiser**, off by default. An SP0256-AL2 ([`src/cores/sp0256.ts`](../../src/cores/sp0256.ts), shared with the Spectrum's Currah µSpeech) in a box on the user I/O socket. Needs `sp0256-al2.rom` from the ROM host. Has its own volume in the Sound pane. The 256 has no such socket. See [The speech synthesiser](#the-speech-synthesiser) |
| Mouse | input | all | ✗ | No mouse pane; the 256's status port reports no mouse |

**Combination rules:** None. The Xtal DOS option only applies while drive A: holds
no user disk.

### The speech synthesiser

J&K Software's box, sold in 1985 with a disk of BASIC programs, plugs into the user
I/O socket. Programs send it numbers from 0 to 63, each a speech sound or a pause.

| Line | Use |
| --- | --- |
| PB0–PB5 | The number of the sound (the chip's A1–A6) |
| PB6 | 0 when the chip is silent, 1 while it speaks (its SBY, inverted) |
| PB7 | The chip's /ALD: a falling edge sends the number |

**Documented.** The [manual](https://www.tatungbytes.co.uk/downloads/speech-manual)
names the chip, the socket, and the `OUT` and `WAIT` commands, and lists the numbers,
which are the SP0256-AL2's. That the socket is PIO port B is in the Hardware Manual.
The [SP0256-AL2 data sheet](https://people.ece.cornell.edu/land/courses/ece4760//Speech/SPO256-AL2.pdf)
gives the strobe, SBY, the one number that can wait while another is spoken, and
that the last sound goes on until a pause is sent.

**Worked out from the programs.** No circuit of the box has been found, so the use
of the three lines comes from the disk's programs:

- They wait for PB6 to be 0. It has to mean silent and not just room for another
  number (LRQ): DEMO sends both sounds of a letter's name after one wait, and START
  its last sound and the pause that ends it, and with LRQ the second would be lost.
- They send 128 after a number, which ends the strobe.
- PB7 is pulled high in the box. START and the games send no 128 between numbers but
  turn the port to input to look at PB6, and that has to end the strobe.

**Assumed.** The chip runs at the data sheet's 3.12 MHz. The output filter and the
level are those of the µSpeech. The box's own volume knob is the Sound pane's slider,
and its on/off switch is the checkbox.

Two things follow that may look like faults. The first number sent after a reset is
lost if the program does not send 128 or a 0 first, because the PIO's output register
starts at 0 and PB7 is already low. DEMO sends three or more sounds after one wait
for the capitals Q, X and Z and the digits 0, 1, 3, 5, 6, 7 and 9, and at least one of each is lost.
How a real box says those is not known: Z, 0, 1 and 9 have a delay before the third
sound, about 100 ms, that is too short here for the first to have ended.

---

## Media formats

ZIP archives are unpacked and only entries with the extensions below are offered.
All disk formats mount in drive A: by default; the load call's unit hint selects
drive B:.

| Extension | Kind | Device | Load | Save | Notes |
| --- | --- | --- | --- | --- | --- |
| `.dsk` | Disk | Drive A: / B: | ✅ | ✅ | Extended CPC DSK; the controller formats 10 sectors per track |
| `.hfe` | Disk | Drive A: / B: | ✅ | ✅ | Saved back as `.hfe` when the mounted image is bitstream-based |
| `.scp` | Disk | Drive A: / B: | ✅ | ✗ | SuperCard Pro flux images; the drive's Save writes `.dsk` or `.hfe`, never `.scp` |
| `.einstate` | Snapshot | Machine | ✅ | ✅ | zx84's own exact save state, with the mounted disks (see below) |

The Drives pane offers the standard blank-disk set (DSK or HFE) for either drive.
Mounted disks are not restored after a page reload. There is no tape format.

**Snapshots.** `.einstate` is zx84's native save state, in the same container
as the Atari's `.a8state` (magic `ZXEI`, a CRC-32 and length checked before the
machine is touched, deflated when saved). It holds the Z80 with its hidden
MEMPTR/Q latches and interrupt delays, the 64 KB of RAM and the ROM-overlay
toggle, the whole VDP (TMS9929A VRAM and registers on the TC-01; the V9938's
VRAM, palette, status and command engine on the 256), the AY-3-8910's
registers and generators, the TC-01's PIO and the speech synthesiser down to the
sample its chip has reached, the keyboard row-select and ALPHA LOCK latches, the
CTC's four channels with their daisy-chain latches, the keyboard/ADC/fire
interrupt requests and masks, the ADC0844's channel and latched result (the 256's
pseudo-ADC selection), the 256's VDP interrupt mask, the 2 MHz CTC
trigger phase, the beam's frame grid, and the WD1770 down to the byte a
transfer has reached, with its drive-select, side and motor latches. A saved
file also carries both drives' disks exactly as the controller sees them
(writes included), their names and write-protect tabs. The header records the
MOS ROM's CRC (a different ROM is loaded anyway, with a warning) and the number
of drives fitted; a state from another drive count is refused until the Drives
pane matches. Loading a state plugs the speech synthesiser in or out to match it, and
is refused if that needs a ROM that has not been fetched; a file from before it was
emulated leaves it as it is. A state is taken between frames (a frame a debugger stop left
open is run to its end first). A state for the other Einstein model switches
to it first.

The same state backs browser-refresh resume, but without the disks: the machine
carries on where it was and the drives hold what the shell mounts after a
reload, which (as mounted disks are not persisted) is the Xtal DOS boot disk in
drive A: when that option is on and nothing otherwise. A program that was
running from a user's disk resumes with that disk gone, and a sector transfer
caught at the reload finishes into a scratch buffer.

**Save menu exports:** Snapshot `.einstate`; PNG screenshot; `.scr` screen dump (the raw contents of VDP
video RAM: 16 KB on the TC-01, 192 KB on the 256); RAM `.bin` (`ram-64k.bin`, the
full 64 KB of underlying RAM, ignoring the ROM overlay).

---

## Emulation features

| Feature | Status | Notes |
| --- | --- | --- |
| Timing | ✅ | 4 MHz Z80, 50 Hz PAL field (80,000 T-states, 313 lines); the CTC advances with the CPU, the VDP renders per scanline, the FDC is ticked once per frame; no contention |
| Interrupts | ✅ | IM 2 with the keyboard → CTC → ADC → (256: V9938) → fire daisy chain |
| TMS9929A colour maps | ✅ | Display pane choice of MAME, Accurate (default), Naive, or DamienG and Magazine (both ZX84's own, as on the MSX), TC-01 only; the 256's palette is set by V9938 registers |
| Border size | ✅ | None / half / full, cropped from the output buffer |
| 256 display adjust | ✅ | The V9938's R18 shift is applied to the picture and to the OCR and TEXT-overlay positions |
| Disk sounds | ✅ | Shared floppy sound model; Drive A: and B: LED, track and sector readout |
| Fast / turbo loading | ✗ | No ROM-load trap and no tape |
| Media persistence | ✗ | Disks are session-only (`persistMedia` off) |

---

## Tools and integration

| Tool | Status | Notes |
| --- | --- | --- |
| Debugger (breakpoints, stepping, disassembly) | ✅ | Shared Z80 debug service: breakpoints, memory and port watchpoints, disassembly, registers. Memory pane offers the MOS ROM region and a memory-layout view showing the ROM overlay (CPU read vs write per 16 KB slot) |
| Trace | ✅ | Full (address, disassembly, registers, T-states and operand context, with tight loops folded), a port I/O tally, and ZXTrace — the shared Z80 trace engine; a trace stops capturing at 500,000 lines |
| Screen OCR / TEXT overlay | ◐ | Matches 6-pixel glyphs on a 42×24 grid against the MOS ROM font (normal and inverse video). TC-01: any mode but Multicolor. 256: GRAPHIC 2 only (the mode MOS 2.1 boots in); other modes report no text. Unmatched cells read as `?` |
| Software library | ✅ | Disks seen running in zx84, downloaded from archive.org. Picks a model the disk runs on and resets, and types the command that starts it when the disk only boots to the DOS prompt ([`start-typing.ts`](../../src/machines/shared/start-typing.ts)) |
| Xtal BASIC listing pane | ✅ | Detokenises the program held in RAM from 0x3E01 |
| On-screen keyboard | ✅ | A separate deck for each model (TC-01 deck; the 256's deck with L-shaped ENTER, function-key legend card and four-wedge cursor pad). |
| Host keyboard | ✅ | Physical-position mapping, US layout (best-effort for punctuation). Alt is GRAPH, CapsLock is ALPHA LOCK, F1–F8 are F0–F7, Pause is BREAK, Backspace and Delete are INS DEL. Cursor keys are model-specific chords: TC-01 holds SHIFT for left and up; on the 256 left has its own cell and up is CONTROL+K |
| Status LEDs | ✅ | Keyboard, sound chip (AY-3-8910), disk and TEXT |
| MCP tools | ✅ | The generic tools (run, step, registers, memory, breakpoints and watchpoints, ports, `key`, `type`, `load` with `drive`, `eject`, `screenshot`, `ocr`, `model`). `trace` works. `chip_state` dumps `vdp` (the TMS9929A, or on the 256 the V9938's mode, table addresses and line interrupt), `psg` (with the keyboard row it selects), `ctc` (with the 2 MHz CLK/TRG wiring and the channel 2 → 3 chain), `pio` and `speech` (TC-01, the latter when fitted), `fdc`, `paging` (the MOS overlay) and `board` (interrupt sources and masks, status port 0x20, the ADC0844 or the 256's pseudo-ADC and ALPHA LOCK). `einsteinspeech` fits the speech synthesiser and shows whether it is speaking and the last sound it took. `frame_trace`, `save` (Spectrum snapshot), the uPD765A inspection tools (`disk_geometry`, `track_geometry`, `sector_read`, `weak`) and the Spectrum/CPC disk helpers do not apply; `fdc_log` stays empty because the WD1770 core does not write to the log |
| Drive count | ✅ | One or two drives, from **Drive count** in drive A's options menu; saved, rebuilds the machine. Unconnected units give a seek error |

---

## Known issues

None known.

## Not emulated

- **Cassette.** No tape service, tape pane or tape port I/O; the deck is inert. The 256's system-status cassette bit is never set.
- **Snapshots: other formats, keys and disks on refresh.** Only zx84's own `.einstate` is read or written. Which keys are held is not part of a state (a restore releases them all), and the refresh copy leaves the disks to the shell (see Media formats).
- **Intel 8251 USART.** Stubbed (Tx-ready status, no receive).
- **Printer.** Nothing is on the TC-01's PIO port A, and the 256's port 0x30 returns idle printer status.
- **Z80 PIO handshake and interrupts.** The interrupt words are taken and kept, but no request is raised.
- **Mouse.** No mouse type is offered.
- **256 dipswitches.** Hardwired to 50 Hz, parallel printer, English.
- **TMS9929A Multicolor mode and fifth-sprite and coincidence reporting.** Approximate.
- **WD1770 FDC log.** The `logFn` hook is not driven.

## Faithful quirks

- **The reset strobe clears the WD1770 too.** Ports 0x00/0x01 are wired to both chips’ /RESET (MAME’s `reset_r`/`reset_w` call `m_psg->reset()` and `m_fdc->reset()`). A strobe abandons a command in flight and clears the controller’s registers; being a master reset, the drive heads stay where they physically are.
- **Port 0x24 toggles on any access.** A read flips the ROM overlay as well as a write (documented in the I/O decode as following the MAME einstein driver).
- **Writes under the ROM go to RAM.** Stores to 0x0000–0x7FFF always reach the underlying RAM while the MOS is mapped for reads.
- **On-board ports are not aliased by A6 and A7.** Xtal DOS 1.31 writes to ports 0x48 and 0x49; they must not reach the VDP at 0x08 and 0x09.
- **The TC-01 VDP interrupt is not wired to the CPU.** The MOS polls the status flag; CPU interrupts come from the CTC. On the 256 the V9938 interrupt is on the daisy chain.
- **Type I commands hold BUSY for a few status reads.** The MOS waits for BUSY to set before waiting for it to clear.
- **No TAB key, and the TC-01 has two cursor caps.** Each prints two arrows, picked with SHIFT. MOS 2.1 decodes shifted and unshifted cursor cells identically, so the 256 uses separate cells and CONTROL+K for up.

---

## Verification

| Reference | Result | Last checked |
| --- | --- | --- |
| `tests/einstein/einstein-machine.test.ts` | ROM overlay and mirror, port 0x24 toggle, the 0x00/0x01 strobe resetting PSG *and* WD1770, I/O mirrors, AY-scanned keyboard, CTC interrupt path and 2 MHz clocking, keyboard/ADC/fire interrupts, the daisy-chain order (keyboard above the CTC, ADC/fire below it gated by RETI), boot-disk profile, Xtal BASIC listing, frame smoke | - |
| `tests/einstein/einstein-256.test.ts` | 16 KB linear ROM window, V9938 port decode, port 0x80 mask, system status 0x26, ALPHA LOCK, registry ROM-size detection, 512×212 descriptor and pixel aspect, boot smoke | — |
| `tests/einstein/v9938.test.ts` | V9938 ports, VRAM and palette addressing, status registers and interrupts, mode decode, text, graphics and bitmap rendering, sprites, command processor | — |
| `tests/einstein/einstein-joystick.test.ts` | TC-01 ADC0844 conversion and latch, channel and axis wiring, proportional input, fire bits and fire request; 256 joystick port bits and the pseudo-ADC's channels and values from the Owners Manual. Neither MOS has a joystick routine to run (MOS 2.1 uses 0x30/0x32 only for its printer) | — |
| `tests/einstein/einstein-keyboard.test.ts` | Matrix scan, status line modifiers, host-key and per-model cursor chords, character typing (`pressChar`: every printable cap, SHIFT on the shifted legends, no SYM chords) | - |
| `tests/einstein/einstein-256-ocr.test.ts` | GRAPHIC 2 OCR, no text in other modes | — |
| `tests/start-typing.test.ts`, `tests/library/title-library.test.ts` | The typed start: it waits for the DOS prompt, types the whole command, gives up without one; what of the 8bitdb records gets into the library | — |
| `tests/einstein/einstein-chips.test.ts` | `chip_state`: the sections per model; the TMS9929A's R1 and backdrop with the frame flag left set; the V9938's GRAPHIC 4 mode bits, display page and sprite attribute address; PSG pitch at 2 MHz and the selected keyboard row; a CTC timer rate (256 × 125 / 4 MHz) and the board wiring; the drive select latch on the WD1770; the ROM overlay; interrupt masks, status port 0x20 and a pending keyboard request not cleared | — |
| `tests/machines/einstein/media-routing.test.ts`, `tests/machines/disk-pause.test.ts`, `tests/machines/frame-probe.test.ts` | `.dsk`/`.hfe` mount to drive A:/B:, `accepts()` list, refusal of other files, mount preserves run state, drive-sound feed and format latch | — |
| `tests/cores/z80-pio.test.ts` | PIO control words, the lines each mode drives, mixed mode 3 reads, the output register kept through mode changes and cleared by a reset | — |
| `tests/einstein/einstein-speech.test.ts` | The speech synthesiser: TC-01 only and off by default, its ROM request, the strobe edge, PB6, two sounds after one wait and a third lost, START's loop in order and in step (turbo too), the held last sound, volume, reset, snapshots with older files and refusal | — |
| J&K demonstration disk (WELCOME, ABC, DEMO, START) and Sword Feud's speech routine, real MOS and chip ROM (headless) | The sounds reach the chip in the programs' order, each after the last ends; DEMO says the manual's `heL;O;:evrEbodE` with none lost (ALPHA LOCK off, or it is all capitals). Listening to it is still to do | 2026-12-31 |
| Genuine MOS 1.21 boot (headless) | Renders the MOS sign-on screen; typed keys echo and are processed | 2026-07-14 |
| Genuine Xtal DOS 1.11 system `.dsk` | Boots from drive A: through the WD1770 | 2026-07-14 |
| MOS 1.2 and MOS 2.1 key-decode tables, every matrix cell and modifier swept headlessly against the real ROMs | Matrix and cursor chords match the ROMs | 2026-09-08 |
