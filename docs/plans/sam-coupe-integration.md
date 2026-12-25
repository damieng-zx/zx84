# How the SAM fits ZX84

[SAM Coupé hardware specification](https://github.com/damieng-zx/sam-coupe-spec) · [Adding a machine](../adding-a-machine.md) · [Machine SPI](../../src/machines/machine.ts)

This plan covers ZX84 integration against d26373a7. The hardware specification and verification procedures live in the private damieng-zx/sam-coupe-spec repository. Its chapter links below follow the main branch.

[Verification notes](sam-coupe-verification.md) collect the disk investigations,
guest measurements and hardware checks that informed these decisions.

## Interactive boot milestone

The [SAM Coupé](../machines/sam-coupe.md) now runs MGT 3.0 through the
Z80 bus. The ROM checks memory, draws the startup bars, scans the matrix and
enters BASIC. The [boot tests](../../tests/sam-coupe/boot.test.ts) exercise
editing and arithmetic on both RAM populations. The first renderer fetches
eight-T groups. Fine timing and signal readbacks still need measurement.
Two drives are fitted by default. The [disk tests](../../tests/sam-coupe/disks.test.ts)
cover controller isolation, timing, image validation, SAMDOS boot and a
two-drive save and reload. The [SAA1099 tests](../../tests/cores/saa1099.test.ts)
and [board tests](../../tests/sam-coupe/sound.test.ts) cover the first stereo
implementation. The [cassette tests](../../tests/sam-coupe/tape.test.ts)
cover pulse timing, transport overrides and MGT 3.0 save and reload.
Native snapshots and browser refresh are implemented for both RAM sizes.
The MGT 3.0 inspectors expose screen text, BASIC programs and variables.
The Hardware pane selects 256K or 512K of RAM and the Peripherals pane offers **1Mb RAM**.

## Design choices

| Decision | Options | Recommendation and consequence |
| --- | --- | --- |
| RAM identity | Two catalogue models or one model with an expansion toggle | One model with a **RAM** setting in the Hardware pane, 512 KiB by default. The two differ only in fitted memory and share a ROM, so one picker entry is enough. Changing the setting rebuilds the machine, and a snapshot fits and records the size it was saved with |
| First rendering path | Whole line, or ordered fetch groups | Fetch groups. Mixed modes, late palette writes, ATTR and bus contention share one clock. A whole-line preview can help bring-up but cannot qualify raster accuracy |
| Drive population | Fixed pair, or configurable modules | Two independent controllers by default. The drive count menu can remove the second module |
| Audio | Dedicated SAA1099 core, or a reduced tone-only prototype | Build the dedicated core. Tone-only output cannot validate envelope-driven effects and sampled music |
| Loading | Execute firmware at pulse/sector level, or add ROM shortcuts | Implement the physical paths first. Reconsider fast loading only with exact firmware identity and equivalence tests |
| Serial peripherals | Disconnected lines, local loopback or live endpoints | Disconnected by default and loopback for tests. Live devices introduce timing, permissions and replay concerns |

## External RAM

The **1Mb RAM** setting (`sam-one-meg`) fits one unit at code 1 and defaults to off.
Changing it rebuilds the machine. The [memory map](../../src/machines/sam-coupe/memory.ts)
follows the [board specification](https://github.com/damieng-zx/sam-coupe-spec/blob/main/board.md).
With HMPR bit 7 set, CPU slots C and D use the independent selectors
written at `$80` and `$81`. Bits 5–0 select a 16 KiB page and bits 7–6
select the unit. External cycles bypass internal RAM waits. Video fetches
and BASIC inspection continue to address internal pages only.

Provisional choices are external D priority over ROM1, `$FF` reads for
empty sockets and selector ports, and both selectors clearing to zero
on reset while RAM survives. Neither MGT 3.0 startup nor the four
expansion disk checks exercised simultaneous ROM1 and external D requests.

Unit 1 puts all 64 pages at `$40–$7F`, above the range MasterDOS reserves
for internal memory. The [RAM disk checks](sam-coupe-verification.md#expansion-ram)
explain why a pack at unit 0 reports the right capacity but fails allocation.

Expanded saves append the unit code after the two selectors in the
`RAM ` section. If that byte is absent, keep unit 0 until reset so
the guest can still access its existing RAM disk.

## Ownership

The `sam-coupe` family registers one model, `sam-coupe`, with CPU family `z80` and locale `uk`. The board and its services live under [src/machines/sam-coupe](../../src/machines/sam-coupe/).

| Owner | Responsibility | Existing seam |
| --- | --- | --- |
| Machine class | CPU and chips, wire bus hooks, reset, timing and frame completion | [Z80MachineBase](../../src/machines/shared/z80-machine-base.ts) and [BaseMachine](../../src/machines/base-machine.ts) |
| Memory | Authoritative internal pages, ROM halves, optional external stores, four slots and access classes | IMachineMemory |
| ASIC, contention and video | Register latches, fetch and output pipeline, WAIT phase, interrupts, scan counters and palette | Direct concrete calls inside the board |
| I/O and keyboard | Ordered port decode, high-byte selection, contact ownership, shared cassette and MIDI pins | [Z80](../../src/cores/z80.ts) memory and port hooks |
| Drive modules | One or two independent controller instances, side select and timing | [WD179x](../../src/cores/wd179x.ts) and [neutral disk model](../../src/media/floppy/disk-image.ts) |
| Audio | [SAA1099](../../src/cores/saa1099.ts), SAM wiring and speaker on the board | [StereoAudioSource and AudioMixer](../../src/machines/shared/audio-mixer.ts) |
| Tape | Transport, pulse capture and ROM-specific metadata | [DeckTapeService](../../src/machines/shared/deck-tape-service.ts), [pulse recorder](../../src/media/tape/pulse-recorder.ts) |
| Descriptor, models and services | Pure metadata, factory and host actions | MachineEntry, MachineServices |
| Optional UI | Keyboard face and hardware-specific controls | Lazy family contributions through [machine UI manifest](../../src/ui/machine-ui.ts) |

The SAM ASIC belongs to this board. The SAA1099 is commodity silicon and must be usable without SAM ports or a machine import. The [disk codec](../../src/media/floppy/sam-disk.ts) handles container formats, geometry and the shared disk model. Keep the format and its tests distinct from SAMDOS and device wiring. Extend shared code only for a demonstrated missing generic facility. Document the impact on its existing users. Never import another machine's memory, UI, port handlers or tape loader.

## Execution contract

1. Construct hardware without a DOM, display or audio device. Install the ROM through the same service used by the host. Validate the model and population before reset.
2. Bind Z80 memory and port hooks directly. Read and write through the current slot views. Recompute affected pointers on paging writes in constant time. Cache physical target and accessibility separately. A protected bank can still have a writable alias.
3. Within a frame, use the base driver's open, stop, before-instruction and after-instruction seams. Resume an open frame after a debugger stop. Route accepted interrupts to the driver's interrupt log. Let the machine sample INT and NMI and the CPU handle acceptance.
4. At each timed access determine target, wait phase and sample or commit time as described in [timing](https://github.com/damieng-zx/sam-coupe-spec/blob/main/timing.md). Advance only affected components to that time. Flush pending video before a visible RAM change. Keep independent deadlines for sound, tape, drives and serial edges. Advance all components through the frame boundary once.
5. Present the completed buffer if requested. Continue with carried time. Preserve correct guest timing under turbo by skipping host work first. A muted speaker, skipped picture or missing canvas must not change guest results.

Use preallocated pixel, contention and telemetry storage. A phase table by region and low time bits is possible once phase is measured. Avoid memory copies on bank switches, objects per access, generic services in instruction or scanline code and timer callbacks for emulated events. Check the shared [matrix keyboard helper](../../src/machines/shared/matrix-key-keyboard.ts) carefully. Its eight five-bit rows alone cannot express the SAM's split eight-column scan and RDMSEL row.

## Mapping the specification to existing components

Use the [registry](../../src/machines/registry.ts) and the SPI for integration decisions. The hardware specification supplies the independent reference for component behavior.

### Z80 bus callbacks

The following are observations of the local [CPU](../../src/cores/z80/core.ts), [main dispatch](../../src/cores/z80/exec-main.ts) and [extended dispatch](../../src/cores/z80/exec-ed.ts). They describe the API at the design baseline. Numbers exclude waits.

| Operation | I/O start from instruction start | Hook time | Nominal end |
| --- | --- | --- | --- |
| Immediate input | 7 | 10 | 11 |
| Immediate output | 7 | 7 | 11 |
| Register input | 8 | 11 | 12 |
| Register output | 8 | 8 | 12 |
| Block input, one non-repeating iteration | 9 | 12 | 16 |
| Block output, one non-repeating iteration | 12 | 12 | 16 |

- Recover the request time three T before an input callback. Output callbacks already occur at request time. Determine added waits from the request phase, then sample input or schedule the output at the actual strobe. Do not advance past a possible input request before it is known.
- Memory hooks receive the start of each access. The CPU owns ordinary instruction timing. The board adds only extra waits. Re-evaluate the next access at its delayed time. Treat internal CPU-only cycles separately from real memory requests. Audit HALT fetches, prefixes, stack pushes, repeated block operations and interrupt entry.
- The output block high byte uses the decremented counter. Input blocks use the original counter. This is observable on the CLUT and keyboard. Normal immediate I/O uses the accumulator as the high byte.
- Track elapsed CPU time including waits. Keep a carry across frame boundaries. If an instruction finishes 5 T after frame end, those 5 T belong to the next frame. Split peripheral work at the boundary even when host presentation is skipped.

### Disk and tape

Each socket owns a [clocked WD1772](../../src/cores/wd1772.ts) driving one
local unit of the [WD179x sector engine](../../src/cores/wd179x.ts). The
board converts absolute Z80 time to microseconds, retaining partial units
across instructions and frames. The controller schedules DRQ independently
of polls at 32 µs per decoded byte. Neither controller interrupts the Z80.
For sector dumps, a rotational slot marks the sector ID. The first read
request allows 22 byte periods for the gap and one for the first payload
byte. This uses the documented write-gate interval as a provisional estimate.
The previous model delivered data at the ID and could overrun the latch
immediately after a step from sector 10 to sector 1. Leave the subsequent
32 µs deadlines unchanged, including the lost-data check.

Write-mark changes wait for the first byte on this path so a missed initial
request leaves the medium untouched. Multi-sector writes wait for each
new ID and allow a fresh 22 byte periods for its first byte. A later
underrun within a sector substitutes zero and records lost data.

The descriptor exposes a maximum of two drives and a blank disk through
the ordinary media mount path. The shared DSK
parser's strict bounds checks are opt-in for this writable image path.
The [SAM disk codec](../../src/media/floppy/sam-disk.ts) remembers the
original sector container through same-family model switches. Carry
the modified flag with each disk so refresh saves embed outstanding edits. See the
[machine guide](../machines/sam-coupe.md) for supported formats and limits.

Use the [DSK codec](../../src/media/floppy/dsk.ts) for structured DSKs and the [MGT codec](../../src/media/floppy/mgt-image.ts) with explicit MGT ordering for raw SAM images. The latter's IMG path assumes side-major order. See the [disk reference](https://github.com/damieng-zx/sam-coupe-spec/blob/main/disk.md) for distinguishing sectors. Retain the original format and write-protection metadata when mounting. Cancel pending writes safely on reset and preserve committed data.

Use `drive-count:sam-coupe` to select one or two fitted controllers.
With one drive, reads of `$F0–F7` return `$FF` and writes have no effect.
An empty fitted drive still has register latches. See the
[B-DOS detection trace](sam-coupe-verification.md#b-dos-drive-detection).

### Structured SAM disks

The [SDF codec](../../src/media/floppy/sam-sdf.ts) implements the subset observed
in two local disks. Each has 160 side-major records of 6,144 bytes, 80 per
head. A one-byte count precedes physical-order sectors. Each has two zero
bytes, C/H/R/N, a big-endian MFM ID CRC, then `128 << N` payload bytes.
N is 2 or 3. All 1,776 IDs matched and unused space was zero. Preserve
sector order and mixed sizes. Reject unknown prefixes, duplicate IDs,
bad CRCs, overflowing sectors and unrecognized padding. Export changes
outside this subset as extended DSK.

Preserve damaged records on import. See the
[SDF record analysis](sam-coupe-verification.md#damaged-sdf-record) and
[loader comparison](sam-coupe-verification.md#prince-of-persia-on-256k-and-512k).
The [busy register experiment](sam-coupe-verification.md#read-only-drive-1-test)
still needs confirmation on a physical controller.

The shared [Teledisk reader](../../src/media/floppy/td0.ts) supplies sectors
for single-volume TD0 disks. Validate that they fit extended DSK on import.
The [structured disk tests](../../tests/sam-coupe/structured-disks.test.ts)
cover mixed sectors, corrupt input, snapshots and export.

### Cassette

The [cassette](../../src/machines/sam-coupe/cassette.ts) clocks the shared
[deck](../../src/media/tape/tap.ts) at 6 MHz. TAP and TZX reference pulse
durations pass to the deck unchanged. The board samples EAR on every FE
read and captures MIC changes at the output timestamp. Both signals use
absolute CPU time across frame boundaries. See the
[cassette reference](https://github.com/damieng-zx/sam-coupe-spec/blob/main/firmware.md)
for the timing and header layout.

Automatic transport is a host heuristic. MGT 3.0 keyboard scans reached
18 closely spaced reads in the BASIC test. The deck waits for 64 consecutive
FE reads at most 100 µs apart and parks after 250 ms without sustained
polling. Manual playback keeps running. Manual pause, stop and TZX stops
take priority. Turbo changes host pacing while the guest runs its own loader.

The [tape service](../../src/machines/sam-coupe/services/tape.ts) accepts TAP,
TZX, CSW and WAV. The [native header reader](../../src/media/tape/sam-tape.ts)
tags complete headers that pass XOR parity and leaves the recorded data
intact. The shared TZX writer can now store the initial level and the actual
capture clock. Other callers still default to 3.5 MHz. A 6 MHz CSW block
preserves asymmetric SAM pulses without splitting a long guest file at
64 KiB. Playback rounds through the deck's 3.5 MHz reference units.
Capture is bounded at 16,777,216 pulses per reset. Overflow disables export
to avoid handing the user a truncated recording.

### Audio and display

The [SAA1099](../../src/cores/saa1099.ts) integrates stereo levels between
divider edges. The [board](../../src/machines/sam-coupe/sound.ts) splits
those intervals at register writes and host sample boundaries using the
24 MHz master clock. It carries partial samples across frames. The shared
mixer supplies DC blocking and independent gains for the chip and speaker.
Its optional null sink lets turbo advance the filters without queuing sound.
Existing callers continue to supply an audio sink.

The [BASIC check](../machines/sam-coupe.md#check-stereo-sound) exercises both
sides through the Z80 bus. The [audio specification](https://github.com/damieng-zx/sam-coupe-spec/blob/main/audio.md)
leaves several measurements open. The provisional model uses a deterministic
17-bit noise sequence, attenuates a high tone when enabled noise is low,
clocks internal envelopes on rising edges and clocks each external envelope
on its own address pulse. Live retuning preserves fractional phase.
The current level model omits electrical PWM and analogue filter response.

HPEN continues counting through row 192 at the start of the lower border.
FRED 44 and Sam Adventure Club 10b wait for that value before switching
the display. The exact phase and level outside the picture still need
hardware measurement.

Use a full-border buffer of 624 × 288, active 512 × 192 at (56,48), with horizontal pixel aspect 0.5 in low-resolution pixel units. Duplicate low-resolution dots horizontally and preserve every mode 3 dot. This yields a 256 × 192 apparent active picture with stable mixed-mode geometry. Preserve the timing of blank intervals outside the buffer. Check the full border, normal and cropped views with a one-dot checkerboard and a mid-frame resolution switch.

The [ASIC](../../src/machines/sam-coupe/asic.ts) latches pixel indices
every eight T starting at T128. Output follows four T later, so two
successive groups can be in flight together. A VMPR change selects the
mode and page for subsequent fetches. CLUT and Mode 3 HMPR changes take
effect at output in this model. Exact register latency, simultaneous
writes and SOFF recovery still need hardware measurements.

Internal memory requests wait for the next free four-T slot. During
picture fetches the ASIC owns the first slot of each eight-T group.
LPEN bit 0 follows the first output dot in the current pair. Effective
SOFF holds both pen coordinates. Treat the absolute sampling edges as
provisional. See the [display and debugger measurements](sam-coupe-verification.md#display-and-debugger-timing)
for the six demo windows, synthetic programs and boundary cases.

### Host input

Keep a physical map and a character map. The former sends contacts exactly as pressed. The latter expands text into target key chords using the [user guide keyboard tables](https://www.hal.varese.it/filesmuseo/mgt/samusersguide.pdf). Never synthesize ASCII directly into the ROM buffer. Provide distinct Shift, Symbol, Control, Caps, Inv and Edit bindings. Map the arrows to RDMSEL, Backspace to Delete, Enter to Return, and provide explicit access to F0 and BREAK. F9 can be redefined by guest software. Deliver it as a key, including for optional boot automation.

Use the [keyboard legend table](../../src/machines/sam-coupe/keyboard.ts)
for both typed text and the on-screen caps. MGT BASIC selects letter
legends with Symbol. Mask a held PC Shift for the duration of a Symbol
chord. Track joystick holds by source as well as by digit. Losing focus
releases host keys while boot keeps its own timed Space and F9 holds.

Count input owners independently so releasing a synthetic modifier cannot release a physical hold. Deactivate host auto-repeat, let the ROM implement repeat and release all host-owned contacts on lost focus or machine switch. Pace typed chords in emulated frames with a release interval. Calibrate against ROM acceptance at normal and turbo speed. The on-screen keyboard and automation must use the same contacts. Show unavailable host shortcuts through clickable keys.

Cancel synthetic typing separately from physically held keys on reset. Map pen position through the current crop and aspect ratio. Keep passive inspection from strobing the mouse. Start with disconnected MIDI and require opt-in for external endpoints. See the [interface reference](https://github.com/damieng-zx/sam-coupe-spec/blob/main/interfaces.md).

### Joystick splitter and SAMCo mouse

Both fixed joystick ports use the keyboard's counted digit contacts.
Left, right, down, up and fire map to 6, 7, 8, 9, 0 for player 1 and
5, 4, 3, 2, 1 for player 2. Releasing a joystick leaves any physical,
on-screen or typed hold on the same digit in place. The host mapping is
independent of the interface selector used by configurable machines.

Only reads of `$FFFE` clock the captured SAMCo interface. Combine the
low four data lines with the selected keyboard contacts by AND. Preserve
Right on D4 and the cassette input on D6. The initial strobe latches
buttons and movement. The following reads give an idle nibble, active-low
buttons, three Y nibbles, three X nibbles and an optional idle terminator.
The interface sends the most significant nibble first.

Retire movement at X low so the nine-read driver cannot lose motion.
The [driver observations](sam-coupe-verification.md#mouse-packet-checks)
describe the provisional 180 T-state inter-read timeout.

The optional `MOUS` snapshot section stores pending X and Y movement,
the phase, remaining timeout and latched packet. Restore a partial
packet without reasserting live button holds. Older states without the
section start disconnected. Run the guest test with `SAM_MOUSE_DISK`
pointing to an extracted local driver disk and the MGT 3.0 ROM available.

## Services and presentation

| Surface | Minimum useful behavior |
| --- | --- |
| ROMs | [SingleRomService](../../src/machines/shared/single-rom-service.ts) for one physical socket and a full override. Two logical ROM pages for inspection. Advertise only verified ROM sources |
| Media | List actually supported types. Resolve ambiguous DSK names with content. Validate before mount, keep the previous medium on failure, and let the shell own archive selection and persistence |
| Disks | Supply fitted drives with stable IDs and user labels 1 and 2. Implement insert, eject, protect, inspection and lossless save. Keep filename, format, dirty and protection state separate per drive. Provide a blank option only after format checks |
| Tape | Deck transport, seek, rewind, pause and restore. Retain the user's paused state. Report recordings only with a tested export path |
| Debug | Use [Z80DebugService](../../src/debug/z80/service.ts). Side-effect-free memory peeks, register edits, disassembly, breakpoints, stepping, interrupt and beam logs. Make deliberate port operations distinct from passive inspection |
| Inspect | Four CPU slots with physical labels, screen pages even if unmapped, ROM overlays and protection. Show actual RAM bank count. Gate BASIC, variables, font and OCR on validated firmware context |
| Input | Matrix and character chords, two controller rows, BREAK and RESET as separate actions. Expose mouse types only after packet support |
| Probe | Overwrite one FrameIndicators instance in place. Drive motor, access, tape and audio indicators from hardware. Reset unused fields on every sample. Keep formatting and LED hold times in the host |
| Snapshots | Use the shared native container below. Advertise save support through formats only when the entire state round-trips |

Return null for absent optional hardware services where the SPI permits it. Omit unsupported hooks. A descriptor is a pure function of model, with static capabilities and appropriate gates for removable hardware. Do not advertise a printer, cartridge, selectable timing mode or screen export until it works. Map full-border geometry and active offsets as specified in [video](https://github.com/damieng-zx/sam-coupe-spec/blob/main/video.md). Keep the debugger's 64 KiB snapshot a fresh copy. Expose physical pages through live bank views on demand. Never allocate an address-space snapshot per instruction.

### Text and BASIC inspection

[SamInspection](../../src/machines/sam-coupe/services/inspect.ts) checks the
two MGT 3.0 ROM halves and workspace initialization. The [text reader](../../src/ocr/sam-coupe.ts)
matches glyphs from the current font at `$5190` in the normal page-zero
mapping against completed pixels. The MGT 3.0 line pitch at `$5A36`
tracks `CSIZE`. Top Gun uses eight scanlines for errors and sixteen
for the second disk swap, with each glyph row drawn twice. The reader
checks both rows before accepting a doubled glyph. It removes matched dots only on a copy
for the overlay. The debugger gets plain text from the same recognition pass.

The [BASIC reader](../../src/basic/sam-coupe.ts) follows physical page and
offset triples, independently of the current CPU view. The program starts
at the pointer at `$5A9F` and is bounded by the numeric table at `$5A87`.
The reader checks lengths and link bounds before following records. When
extending token or variable coverage, enter controlled examples through
the keyboard and check the guest's `LIST` and `PRINT` output. Keep synthetic
fixtures for bad links, truncated values and records spanning pages.

### Native state

Use [native-state](../../src/machines/shared/native-state.ts) and its [state I/O](../../src/machines/shared/state-io.ts). The [SAM codec](../../src/machines/sam-coupe/snapshots/state.ts) uses `SAMC` version 1 and `.samstate`. Call completeFrame before saving. This closes a partially executed debugger frame. Account for CPU overshoot into the next frame.

| Section | Persist | Rebuild or exclude |
| --- | --- | --- |
| Header | Model, population, fitted devices, clock profile, ROM CRCs and media policy | No ROM payload |
| CPU and board | Complete CPU state including HALT, EI delay and interrupt mode, time carry, page latches, protection, pending interrupt and NMI state | Rebuild closures and slot views |
| Memory | Every installed internal and external bank once | No duplicate CPU view or screen copy |
| ASIC | CLUT, LINE, BORDER, pen latches, mode, flash phase, serial shifts, deadlines and any pending delayed effects | Rebuild colour tables and blank presentation buffer |
| Audio | Address latch, active and pending registers, dividers, noise and envelope state, chip/sample remainders, speaker and filter history | No host audio queue |
| Drives and tape | Heads, side, motor, index, registers, buffers, DRQ, deadlines, dirty state, protection, deck pulse position, recording and pause state | Include mounted media in portable saves. Refresh remounts and verifies clean media by CRC and embeds dirty disks and active writes |
| Input | Guest-visible latches, mouse counters and packet phase | Release stale host key ownership and disconnect live endpoints |

The SAMC v1 header stores the fitted drive count. Each module has one
media entry and a controller section, with `FDC2` present only for a pair.
The two-drive layout is unchanged. Stage and validate the saved hardware
before reflecting its count in the host's drive menu.

The SAMC v1 `RAM ` section starts with a bank count, LMPR and HMPR.
Counts of 16 and 32 retain the original internal-only layout. Counts of
80 and 96 add 64 external banks after the internal banks, followed by
the C and D selector bytes. Reject any other population. After
validation, synchronize the saved RAM size and pack setting with the
host without a machine rebuild. Files that name the size as the model
(`sam-coupe-256`, `sam-coupe-512`) still load.

#### Raster effects on a paused frame

A frame can show many palettes and video pages, and bytes in screen RAM
can change after the ASIC fetches them. Redrawing from the end-of-frame
registers loses these effects until execution resumes. Portable saves and
browser refreshes use the same [raster correction](../../src/machines/sam-coupe/snapshots/raster.ts).

After completing the frame, render a reference picture from the final
registers, RAM and flash phase on a detached ASIC. Only if the pictures
differ, append a `RAST` section after `TAPE`. A reset with no completed
frame also omits this section. This work runs only on save.

Read the section in display order across the full 624 × 288 raster,
including the border. Bytes 0–127 replace one dot with a SAM colour
code independent of the live CLUT. Bytes 128–255 skip 1–128 matching
dots. The section must advance exactly 179,712 dots. Reject underruns,
overruns and trailing data before updating the live machine. Apply the
correction once to the reconstructed picture without modifying guest
memory, advancing the CPU or carrying effects into the next frame.
Older v1 snapshots still load with the static redraw. Builds predating
this extension reject files containing the extra section.

See the [paused snapshot comparison](sam-coupe-verification.md#paused-snapshot-comparison)
for dot counts and the size of the saved differences.

#### Restore order

Validate version, body length and checksum, model, device bounds, section sizes, ROM identity and media compatibility before replacing live state. Preserve the running machine on invalid input. Restore dependencies before timed devices, then recompute mappings, redraw and refresh indicators. Test both portable saves and browser reload. Do not silently interpret a guest disk snapshot, Spectrum snapshot or screen file as a native save.

Decode the media section and validate the remaining body on a detached
board. Check both ROM page CRCs against the running machine. Only then
fit the saved RAM size and load the state. Synchronize the fitted drive
names, tape transport and protection settings after restore.

## Host acceptance tests

Run both RAM sizes headless and with the renderer. Compare the boot observations in the [verification plan](https://github.com/damieng-zx/sam-coupe-spec/blob/main/verification.md).

- **State** — stop at a beam position with disk or tape active, request a native save, and compare two runs from the resulting frame boundary. Compare CPU registers, RAM, the next 100 frames of emulated I/O, pixel data, audio samples and media changes. Compare continuous, paused, turbo and headless runs. Reject corrupt files and mismatched refresh states without mutation. Open a portable file saved with the other RAM size and verify that the size is fitted and recorded.
- **Host** — check model switching, keyboard focus loss, browser reload, write protection, drive LEDs, audio resume, all border crops and no stale telemetry. Inspect through services while running. No extra tape edges, mouse reads, disk bytes consumed or lost interrupt requests are permitted.

## Delivery sequence

1. **Bench** — independent synthetic ROM and hardware traces, clocks, memory and port tests. Resolve the highest priority [open measurements](https://github.com/damieng-zx/sam-coupe-spec/blob/main/verification.md).
2. **Interactive boot** — frame loop, mapping, keyboard, display, interrupts, speaker and ROM. Exercise both RAM populations headlessly and expose the catalogue only when usable.
3. **Media and sound** — register-accurate SAA1099, disk boot, two controllers, tape playback and safe writes. Separate exact timing claims from basic compatibility.
4. **Product integration** — native state, debugger, indicators, keyboard drawing, media restoration, inspection and accessibility. Add optional peripherals only with dedicated acceptance cases.
5. **Publication** — follow the [machine checklist](../adding-a-machine.md). Update the kind, model union, registry, picker labels and maker group, UI manifest as applicable, README, machine sheet and image tool lists. Generate genuine images from the running machine. No generic pane or shell branch should test for SAM.

Run type checking, dependency checks and the full test suite for implementation. Include catalogue coverage, capability tests, the model menu and all-machine beam, trace and stop tests. Check browser audio, keyboard focus, aspect ratio, media persistence and switching families after headless tests pass.
