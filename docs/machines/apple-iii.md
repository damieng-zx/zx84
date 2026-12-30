# Apple III family

Apple's business computer of 1980, with an operating system of its own (SOS), up to
512K of RAM and a disk drive in the case. zx84 emulates the Apple /// and the ///
Plus with all their video modes, sound, clock and up to four drives.

<p align="center">
  <img src="../images/machines/apple-iii.png" alt="The Apple III running Apple's System Utilities in 80 columns"><br>
  <img src="../images/machines/apple-iii-keyboard.png" alt="The Apple III keyboard, with its number pad and the two Apple keys">
</p>

| | |
| --- | --- |
| **Manufacturer** | Apple Computer |
| **Released** | 1980–1983 |
| **CPU** | MOS 6502B with Apple's enhanced indirect addressing, 1.02 or 2.05 MHz |
| **zx84 kind** | `apple3` — [`src/machines/apple3/`](../../src/machines/apple3/) |
| **Model ids** | `apple3` `apple3-plus` — the MCP `model` target and `?model=` value |
| **Accuracy** | Instruction-level CPU, timed in ticks of the 2 MHz clock with the video's share taken out; a line is drawn as the beam reaches its end; the disk is timed by the cycle of each access |
| **Status** | Working — boots SOS with the real ROM; little software tried. See Verification |

**Legend:** ✅ supported · ◐ partial (see notes) · ✗ not emulated · — not applicable to this model

---

## Models

| Model | Year | RAM | ROM | Video | Sound | Storage | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Apple /// (`apple3`) | 1980 | 128K, 256K or 512K | 4K | 7 modes, 16 colours | Speaker, 6-bit DAC | One drive built in, three external | |
| Apple /// Plus (`apple3-plus`) | 1983 | as above | 4K | as above | as above | as above | The same board with another keyboard, which has a DELETE key |

The RAM is an option in the Hardware pane, 256K unless changed. 512K was a
third-party board and needs SOS 1.3.

### ROM sets

| Model | Locale | ROM pages | Source |
| --- | --- | --- | --- |
| both | all | 1 (4K at `$F000`) | ROM host, `apple3/apple3.rom` |

The ROM is Apple's 341-0031: CRC32 `1af7ec42`. There is no character ROM: software
loads the character set.

---

## Built-in hardware

| Part | Models | Status | Notes |
| --- | --- | --- | --- |
| 6502B | all | ✅ | `apple3-cpu.ts`: the shared core with the X byte of enhanced indirect addressing |
| Memory management | all | ✅ | `apple3-memory.ts`: zero page, bank and environment registers, write protection, the flat map of bank `$8F` |
| Two 6522 VIAs | all | ✅ | Hold those registers; interrupts from the keyboard, clock chip and vertical blanking; timer 2 counts displayed lines |
| Video | all | ✅ | `apple3-video.ts`: 40 and 80-column text, 280×192 with and without colour, 560×192, 140×192 in 16 colours, smooth scrolling, the loadable character set |
| Speaker and beep | all | ✅ | `$C030` and `$C040` |
| 6-bit DAC | all | ✅ | On the second VIA; SOS's audio driver plays through it |
| Keyboard | all | ✅ | `apple3-keyboard.ts`, with auto-repeat, three times as fast with the solid Apple key |
| MM58167 clock | all | ✅ | Set from the host's local time at power-on. Fitted to every machine, though few original ones had it |
| 6551 serial port | all | ◐ | Registers and interrupts only; nothing is plugged in |
| Joystick ports | all | ✅ | Two joysticks through the ramp converter |
| Disk II controller | all | ✅ | [`shared/apple/disk2.ts`](../../src/machines/shared/apple/disk2.ts), one built-in drive and up to three external |

---

## Peripherals

The external drives are the only add-on: choose how many in the Drives pane. The
four slots are empty.

---

## Media formats

| Extension | Kind | Device | Load | Save | Notes |
| --- | --- | --- | --- | --- | --- |
| `.dsk` `.do` `.po` | disk | `.D1` to `.D4` | ✅ | ✅ | 140K sector images; the contents decide the sector order |
| `.nib` `.woz` | disk | `.D1` to `.D4` | ✅ | ✅ | Bit-level images. Protected disks need `.woz` |
| `.2mg` `.2img` | disk | `.D1` to `.D4` | ✅ | ✅ | |
| `.a3state` | snapshot | — | ✅ | ✅ | zx84's own; needs the same RAM and drives fitted |

A disk put in `.D1` boots.

**Save menu exports:** screenshot, RAM dump.

---

## Emulation features

| Feature | Status | Notes |
| --- | --- | --- |
| Two-speed clock | ✅ | At 2 MHz the video takes 40 cycles from each displayed line, so a frame has 26,380 CPU cycles |
| Turbo while loading | ✅ | Runs flat out while the disk is being read, and for 25 frames after; the option in each drive's menu, on by default. The clock chip keeps real time meanwhile |
| Mid-frame changes | ✅ | Each line is drawn with the switches as they stand |
| Black and white output | ✅ | The 16 greys of the monochrome socket, in the Display pane |

---

## Tools and integration

| Tool | Status | Notes |
| --- | --- | --- |
| Debugger (breakpoints, stepping, disassembly) | ✅ | |
| Trace | ✅ | Full and Port IO |
| Screen OCR / TEXT overlay | ✅ | Read from the character codes, whatever the character set |
| Software library | ✗ | |
| Machine-specific panes | — | |
| MCP tools | ✅ | `chip_state` sections: `map`, `dvia`, `evia`, `video`, `clock`, `drives` |

---

## Verification

The real boot ROM passes its self-tests with 128K, 256K and 512K, and its Monitor
works. SOS 1.1 boots Apple's System Utilities on both models. With it, a blank disk
was formatted, the boot disk copied to it and verified, and the copy is the same byte
for byte; files were listed from an external drive; and the date and time are right.
That was the only software to hand: no language, application, graphics or sound
program has been run.

The memory map, enhanced addressing, clock, interrupts, video modes, clock chip and
drive selection are tested against Apple's service manual and the SOS 1.3 source
with small programs.

---

## Known issues

| Issue | Affects | Severity | Notes |
| --- | --- | --- | --- |
| DELETE's code is a guess | `apple3-plus` | low | It sends `$7F`, as the //e's does |

## Not emulated

- Apple II emulation mode — the emulation disk stops when it switches to it.
- Hard disks (ProFile) and other slot cards.
- The 6551's connection to anything.

## Faithful quirks

- Protected disks, Apple's System Demo among them, stop with `SYSTEM FAILURE = $06`
  from a sector image — SOS checks volume numbers and the alignment of the tracks,
  which only a `.woz` records.
- Letters arrive as capitals at `$C000` — the encoder has no lower case; SOS makes it
  from the SHIFT bit at `$C008`.
