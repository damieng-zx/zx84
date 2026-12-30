# Sharp MZ-80

Sharp's all-in-one Z80 computer, with its screen, keyboard and cassette deck in
one case. It has no BASIC in ROM: a 4 KB monitor starts the machine and every
language loads from tape. zx84 emulates the MZ-80K with its keyboard, picture,
sound, clock and cassette deck: drop a tape on it and it loads and runs.

<p align="center">
  <img src="../images/machines/sharp-mz-80.png" alt="The MZ-80K at power-on: the SP-1002 monitor's title and its asterisk prompt, white on black">
</p>

| | |
| --- | --- |
| **Manufacturer** | Sharp |
| **Released** | 1978 (Japan), 1979 (Europe) |
| **CPU** | Zilog Z80 — 2 MHz (8 MHz crystal ÷ 4) |
| **zx84 kind** | `mz80` — [`src/machines/mz80/`](../../src/machines/mz80/) |
| **Model ids** | `mz80k` — the MCP `model` target and `?model=` value |
| **Accuracy** | Scanline: the CPU runs one 128 T-state line at a time and each of the 200 visible lines is drawn after it; no accuracy setting |
| **Status** | Boots the real SP-1002 monitor; loads, runs and saves BASIC and machine-code tapes; no disk or on-screen keyboard yet |

**Legend:** ✅ supported · ◐ partial (see notes) · ✗ not emulated · — not applicable to this model

---

## Models

| Model | Year | RAM | ROM | Video | Sound | Storage | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Sharp MZ-80K (`mz80k`) | 1978 | 48 KB, the most the board takes | 4 KB monitor, SP-1002 | 40×25 characters, white on black | One voice, from an 8253 counter | Cassette, built in | 128 T × 260 lines = 33,280 T per frame (60.1 Hz) |

### ROM sets

| Model | Locale | ROM pages | Source |
| --- | --- | --- | --- |
| MZ-80K | European | `mz80/sp1002.rom` (4 KB monitor) followed by `mz80/mz80k-chargen.rom` (2 KB character generator) | User-supplied or hosted |

The ROM pane takes a 4 KB monitor, or a 6 KB image with the character generator
after it. With a bare monitor, stand-in letters are used and the graphics
characters are blank.

---

## Built-in hardware

| Part | Models | Status | Notes |
| --- | --- | --- | --- |
| Z80 CPU | all | ✅ | Interrupt mode 1; the only interrupt is the clock's |
| Text display | all | ✅ | 40×25 cells of 8×8 dots, 256 fixed characters, no attributes and no bitmap mode |
| Video RAM | all | ✅ | 1 KB at 0xD000, repeated through 0xDFFF |
| 8255 PPI | all | ✅ | 0xE000–0xE003: keyboard rows and columns, picture gate, SML/CAP lamp, vertical blanking, cursor timer |
| 8253 timer | all | ✅ | 0xE004–0xE007: [`i8253.ts`](../../src/cores/i8253.ts); sound, and the 12-hour clock on two chained counters |
| Sound | all | ✅ | Counter 0 halved by a flip-flop, switched by 0xE008 bit 0 |
| Tempo oscillator | all | ✅ | About 34 Hz, on 0xE008 bit 0 |
| Keyboard | all | ✅ | Ten rows of eight keys, from the monitor's own key table |
| Cassette deck | all | ✅ | Pulse-level both ways, with the motor under the computer's control. PLAY goes down by itself |

---

## Peripherals

None. The floppy interface and printer are not emulated.

---

## Media formats

| Extension | Kind | Device | Load | Save | Notes |
| --- | --- | --- | --- | --- | --- |
| `.mzf`, `.m12` | Tape | Cassette | ✅ | ✅ | One file: a 128-byte header and its data. What the machine saves is downloaded as an `.mzf` named after the program |
| `.mzt` | Tape | Cassette | ✅ | ✅ | The same with several files, one after another; written when more than one was saved |
| `.wav` | Tape | Cassette | ✅ | ◐ | A recording of a real tape, either way up. Written only when a program saves in a format of its own |
| `.mz80state` | Snapshot | Machine | ✅ | ✅ | zx84's own exact save state |

**Starting a tape.** Dropping a machine-code tape on the machine at the
monitor's `*` types `LOAD`, which runs it. A BASIC program needs a BASIC first,
and the MZ-80K has none in ROM: zx84 starts Sharp's SP-5025, then types `LOAD`
and `RUN`. If something else is running, the tape waits for the next reset; a
program already in BASIC is never written over. Typing a key takes over from it.

Programs written for another BASIC need that one loaded from its tape first,
then `LOAD` and `RUN` by hand. Most `.m12` files in circulation are for SP-5035
and stop with `SYNTAX ERROR` in SP-5025.

A program that loads in two parts stops and waits for the second. Drop that
tape on it and it carries on.

**Saving.** With no tape in the deck a blank one is taken as ready, with RECORD
and PLAY down. A tape that is in the deck is not written on: what is saved goes
to the Save menu's tape entry either way.

**Snapshots.** `.mz80state` holds the Z80, all of RAM and video RAM, both
peripheral chips, the timers, and the tape in the deck with its position, so a restore carries on cycle for cycle. The
same state backs browser-refresh resume.

**Save menu exports:** Tape `.mzf`, Snapshot `.mz80state`, PNG screenshot, RAM `.bin`
(`mz80k-ram.bin`: the 48 KB of RAM, then video RAM).

---

## Emulation features

| Feature | Status | Notes |
| --- | --- | --- |
| Frame timing | ✅ | 260 lines × 128 T-states; vertical blanking is lines 200–259, when 0xE002 bit 7 reads 0 |
| Interrupts | ✅ | Counter 2's output is a level on INT, held until the handler sets the counter again |
| Start in BASIC | ✅ | Hardware option, off by default: goes to SP-5025 at power-on |
| Tape turbo | ✅ | "Turbo while loading" in the Tape pane's menu, on by default. Runs flat out while a program reads or writes the tape, and from the drop to the `RUN` when zx84 starts a BASIC program itself. SP-5025, 105 seconds of tape, loads in about 3 seconds |
| Border size | ✅ | None / small / normal crop of the fixed 384×248 frame |
| Status LEDs | ✅ | Keyboard, tape signal, tape loading, beep and TEXT |

---

## Tools and integration

| Tool | Status | Notes |
| --- | --- | --- |
| Debugger (breakpoints, stepping, disassembly) | ✅ | Shared Z80 debug service; Memory pane regions Monitor ROM, RAM and Video RAM |
| Trace | ✅ | Shared Z80 trace engine |
| Screen OCR / TEXT overlay | ✅ | Reads the display codes straight from video RAM; graphics read as spaces |
| On-screen keyboard | ✗ | Not drawn yet |
| Host keyboard | ✅ | Symbols go by the character typed. Letters go by position, so SHIFT with a letter types a graphic as on the machine. Escape or Pause = BREAK, Home = HOME (CLR with Shift), Backspace = DEL, Insert = INST, Caps Lock = SML/CAP |
| MCP tools | ✅ | Generic tools. `chip_state` dumps `video`, `ppi` and `pit` |

---

## Known issues

- **Eight BASIC programs in the collection stop with an error.** Four copies of
  *Wir Werden Immer Mehr* use `TAB(86)`, which SP-5025 refuses, *Mastermind* is
  stored in another BASIC's codes, and one copy of *New Invaders Game* is
  machine code marked as BASIC. *Star Wars* (`.m12`) and *Kimuchi Game* are not
  explained.

## Not emulated

- **Floppy disks and printer.**
- **A BASIC listing in the debugger.**
- **Video RAM interference.** The CPU never waits for the display; on the machine an access during the picture disturbs it, which is why the monitor waits for blanking.

## Faithful quirks

- **Small letters are a mode, not SHIFT.** SHIFT+SML/CAP turns them on and turns the lamp red; SML/CAP alone goes back to capitals and green.
- **LOAD with nothing in the deck searches for ever**, as it does on a blank tape. BREAK leaves it.
- **The monitor misses keys while it beeps.** After `SG` it plays a tone of nearly a tenth of a second at each key and does not look at the keyboard meanwhile.
- **Display codes are not ASCII.** `A` is 1 and `0` is 0x20.

---

## Verification

| Reference | Result | Last checked |
| --- | --- | --- |
| `tests/cores/i8253.test.ts`: the six modes, zero counts, BCD, latching and byte order, against Intel's datasheet | Pass | 2026-12-30 |
| `tests/mz80/mz80-machine.test.ts`: memory decode, blanking, cursor and tempo timers, clock interrupt, pitch, key matrix, picture | Pass | 2026-12-30 |
| `tests/tape/sharp-mzf.test.ts`: images, padding and damage, checksum, block layout and pulse widths, reading a recording back | Pass | 2026-12-30 |
| `tests/mz80/mz80-cassette.test.ts`: motor, sense and data lines, PLAY and STOP, turbo on and off, recording, tapes in snapshots | Pass | 2026-12-30 |
| `tests/mz80/mz80-boot.test.ts`: the SP-1002 ROM's prompt, every symbol typed, small letters, key beeps, its clock through noon, save state; its `LOAD` with a damaged first copy, by name and with PLAY up; SP-5025 saving, reloading and its pitch | Pass | 2026-12-30 |
| The 195 machine-code tapes for the MZ-80K in the archive.org collection, dropped on the machine | 186 reach their own screen; 7 load and wait for a second tape (one is marked as missing it); 2 are second tapes. Two such pairs were tried and run | 2026-12-30 |
| The 258 BASIC programs there | 237 run in SP-5025; 13 more run in SP-5035; 8 stop with an error (below) | 2026-12-30 |

The dot timing is from the service manual's crystal and waveforms. The tempo
and cursor timers are RC circuits whose exact rates are not published: 34 Hz
and 0.55 s a half-cycle are used.
