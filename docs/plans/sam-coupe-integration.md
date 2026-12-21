# How the SAM fits ZX84

[SAM Coupé hardware specification](https://github.com/damieng-zx/sam-coupe-spec) · [Adding a machine](../adding-a-machine.md) · [Machine SPI](../../src/machines/machine.ts)

This plan covers ZX84 integration against d26373a7. The hardware specification and verification procedures live in the private damieng-zx/sam-coupe-spec repository. Its chapter links below follow the main branch.

## Interactive boot milestone

Both [SAM Coupé models](../machines/sam-coupe.md) now run MGT 3.0 through the
Z80 bus. The ROM checks memory, draws the startup bars, scans the matrix and
enters BASIC. The [boot tests](../../tests/sam-coupe/boot.test.ts) exercise
editing and arithmetic on both RAM populations. The first renderer fetches
eight-T groups. Fine timing and signal readbacks still need measurement.
Both models default to two drives. The [disk tests](../../tests/sam-coupe/disks.test.ts)
cover controller isolation, timing, image validation, SAMDOS boot and a
two-drive save and reload. The [SAA1099 tests](../../tests/cores/saa1099.test.ts)
and [board tests](../../tests/sam-coupe/sound.test.ts) cover the first stereo
implementation. The [cassette tests](../../tests/sam-coupe/tape.test.ts)
cover pulse timing, transport overrides and MGT 3.0 save and reload.
Native snapshots and browser refresh are implemented for both RAM models.
The MGT 3.0 inspectors expose screen text, BASIC programs and variables.
Both models support an optional One Meg pack through the Peripherals pane.

## Design choices

| Decision | Options | Recommendation and consequence |
| --- | --- | --- |
| RAM identity | Two catalogue models or one model with an expansion toggle | Two models for 256 and 512 KiB. Selection, snapshot compatibility and regression coverage become explicit. A toggle would give fewer picker entries but require a rebuild and settings persistence |
| First rendering path | Whole line, or ordered fetch groups | Fetch groups. Mixed modes, late palette writes, ATTR and bus contention share one clock. A whole-line preview can help bring-up but cannot qualify raster accuracy |
| Drive population | Fixed pair, or configurable modules | Both models default to two independent controllers. The drive count menu can remove the second module |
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

The [expansion tests](../../tests/sam-coupe/expansion.test.ts) cover these
mappings and save states. MasterDOS 2.3 reported 1024K external on both
models. With 512K internal, Daton Walker and Metempsychosis reached their
graphics, and both TransDisk variants reached the target-disk prompt after
`BOOT 1` from MasterDOS and a disk swap. Testing stopped before copying.
All four also passed the 160-track D3 format on 256K with unit 1.

Top Gun 1Mb Demo Disk 1 exposed a difference between detection and
allocation. Its MasterDOS probes all 256 selectors, but its RAM disk
allocator searches down from `$FF` through `$20`. Lower page numbers
refer to internal RAM during transfers. A pack at unit 0 reports 1024K
but only 32 external pages are available to the allocator. Unit 1 puts
all 64 pages at `$40–$7F`. The Memory pane still numbers them 0–63.
The two FORMATs at lines 12 and 13 (109 and 86 tracks) then succeed
on both SAM models. Both reached the Disk 2 prompt, copied files 4–8,
requested Disk 1 again and continued into the demo.

Expanded saves append the unit code after the two selectors in the
`RAM ` section. If that byte is absent, keep unit 0 until reset so
the guest can still access its existing RAM disk.

## Ownership

Proposed kind `sam-coupe`, models `sam-coupe-256` and `sam-coupe-512`, family `z80`, locale `uk`. All SAM-specific modules belong under `src/machines/sam-coupe/`. The paths below denote planned responsibilities.

| Owner | Responsibility | Existing seam |
| --- | --- | --- |
| Machine class | CPU and chips, wire bus hooks, reset, timing and frame completion | [Z80MachineBase](../../src/machines/shared/z80-machine-base.ts) and [BaseMachine](../../src/machines/base-machine.ts) |
| Memory | Authoritative internal pages, ROM halves, optional external stores, four slots and access classes | IMachineMemory |
| ASIC, contention and video | Register latches, fetch and output pipeline, WAIT phase, interrupts, scan counters and palette | Direct concrete calls inside the board |
| I/O and keyboard | Ordered port decode, high-byte selection, contact ownership, shared cassette and MIDI pins | [Z80](../../src/cores/z80.ts) memory and port hooks |
| Drive modules | One or two independent controller instances, side select and timing | [WD179x](../../src/cores/wd179x.ts) and [neutral disk model](../../src/media/floppy/disk-image.ts) |
| Audio | New generic SAA1099 in `src/cores/`, SAM wiring and speaker on the board | [StereoAudioSource and AudioMixer](../../src/machines/shared/audio-mixer.ts) |
| Tape | Transport, pulse capture and ROM-specific metadata | [DeckTapeService](../../src/machines/shared/deck-tape-service.ts), [pulse recorder](../../src/media/tape/pulse-recorder.ts) |
| Descriptor, models and services | Pure metadata, factory and host actions | MachineEntry, MachineServices |
| Optional UI | Keyboard face and hardware-specific controls | Lazy family contributions through [machine UI manifest](../../src/ui/machine-ui.ts) |

The SAM ASIC belongs to this board. The SAA1099 is commodity silicon and must be usable without SAM ports or a machine import. A new SAD codec, if needed, should know only bytes, geometry and the shared disk model. Keep the format and its tests distinct from SAMDOS and device wiring. Extend shared code only for a demonstrated missing generic facility. Document the impact on its existing users. Never import another machine's memory, UI, port handlers or tape loader.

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
request leaves the medium untouched. Other WD179x users retain their existing
write timing.

The descriptor exposes a maximum of two drives and a blank disk through
the ordinary media mount path. The shared DSK
parser's strict bounds checks are opt-in for this writable image path.
The [SAM disk codec](../../src/media/floppy/sam-disk.ts) remembers the
original sector container through same-family model switches. See the
[machine guide](../machines/sam-coupe.md) for supported formats and limits.

Use the [DSK codec](../../src/media/floppy/dsk.ts) for structured DSKs and the [MGT codec](../../src/media/floppy/mgt-image.ts) with explicit MGT ordering for raw SAM images. The latter's IMG path assumes side-major order. See the [disk reference](https://github.com/damieng-zx/sam-coupe-spec/blob/main/disk.md) for distinguishing sectors. Retain the original format and write-protection metadata when mounting. Cancel pending writes safely on reset and preserve committed data.

### B-DOS drive detection

The local B-DOS distribution's `BDOSINFO.T` describes single-floppy operation
and a hard disk as the second drive. In 1.7J the probe writes `$A0` to `$F7`,
then selects other registers through `$F5`. With a fitted drive 2 those
writes only change its data and track latches. The loop at `$690C` checks
Escape and reads `$F6` and `$F7`. It repeats while bit 7 of the second read
is set. No command is pending to change that byte. Inserting a blank disk
has no effect.

Use the shared `drive-count:sam-coupe` setting. With one module, reads of
`$F0–F7` return `$FF` and writes have no effect. The earlier presence test
then takes the absence path. Eleven local images passed detection this way,
including 1.4e, 1.5a, 1.6c, 1.7d/g/i/j/n/q, Blancmange Burps 2 and Open 3D.
The 1.4e and Open 3D disks have no AUTO file. With both drives fitted,
Escape followed by F9 lets these disks continue without changing the bus.

### Structured SAM disks

The [SDF codec](../../src/media/floppy/sam-sdf.ts) implements the subset observed
in two local disks. Each has 160 side-major records of 6,144 bytes, 80 per
head. A one-byte count precedes physical-order sectors. Each has two zero
bytes, C/H/R/N, a big-endian MFM ID CRC, then `128 << N` payload bytes.
N is 2 or 3. All 1,776 IDs matched and unused space was zero. Preserve
sector order and mixed sizes. Reject unknown prefixes, duplicate IDs,
bad CRCs, overflowing sectors and unrecognized padding. Export changes
outside this subset as extended DSK.

The Prince of Persia SDF examined here has valid ID checksums but a
damaged record at cylinder 11, head 1 (record 91). Its 512-byte sectors
end midway through the game's 1,022-byte payloads. The first ends in
`FF 00`, which the guest follows to head 1, cylinder 127, sector 0.
The local TransDisk disk's BASIC lines 350 and 450–510 specify seven
sectors for the 6,655-byte `intro` file starting at track 139, sector 1.
All four surviving 512-byte prefixes and the 1,545 bytes on the next
track match that file. Rebuilding just record 91 in a separate copy as
five 1,024-byte sectors with two-byte links reached level 1 on 512K.
The sector order is inferred. Never patch an image during normal import.

The shared [Teledisk reader](../../src/media/floppy/td0.ts) supplies sectors
for single-volume TD0 disks. Validate that they fit extended DSK on import.
The [structured disk tests](../../tests/sam-coupe/structured-disks.test.ts)
cover mixed sectors, corrupt input, snapshots and export.

### Prince of Persia on 256K and 512K

The two local Revelation disks have different boot programs. The table
identifies the uncompressed images by SHA-256 prefix. Each run started
with MGT 3.0 and two drives and used the disk auto-boot sequence.
Space was pressed after the game title appeared or, for the failed
DSK boot, after the startup bars returned. The times below are checkpoints
from power-on, sampled every 25 frames on ZX84. Turbo changes wall time.

| Disk | 256K internal | 512K internal |
| --- | --- | --- |
| Raw DSK `3678d081cd42` | Returned to startup bars after 380 sector read commands | Level 1 after 504 reads |
| SDF `6d3ee0560dee` | Title by frame 1,725, then level 1 | Title by frame 5,850, then level 1 |
| SDF with only record 91 reconstructed | Same reads and display as the original on 256K | Title by frame 1,550, then level 1 |

For each model, repacking the raw DSK sectors as SDF or extended DSK
gave the same read sequence, sampled screen checksums and post-Space
result as the original. Repacking the SDF sectors as extended DSK also
preserved the results. The 1Mb RAM pack made no difference. Neither
loader used its page selectors. These checks cover entry into level 1.

**DSK demo.** The boot sector loads SAMDOS 2 and `AutoPoP` identifies
itself as a demo. BASIC line 100 loads CODE files 1 through 10 at their
stored addresses. File 6 loads 3,584 bytes into page 13 at offset `$1800`.
On 256K the DOS page indicator at `$5BC2` is 13. During the transfer both
B and C map page 13, so writes to `$9800–$A5FF` change `$5800–$65FF` in
the running DOS. After the read from cylinder 60, head 0, sector 7,
execution entered overwritten code at `$5D3C` and reached the ROM reset
entry via `$5D41`. On 512K SAMDOS occupies page 29, clear of that load.

In a diagnostic run on 256K, buffering the transfers to page 13 from
files 6 and 10 kept DOS intact. Applying those bytes just as file 11
entered the game at `$C000` produced the same level 1 frame checksum as
the unmodified 512K run. Only the temporary test harness delayed these
writes. Normal paging must still let the guest overwrite its own data.

**SDF loader.** The native loader compares its saved page value at
`$0045` against `$10`. With `$0E` (256K) it skips the extra loads at
`$0076`. The common load crosses into absent page 16 at the end of a
transfer. In ZX84 the link reads as `FF FF`. Ten failed reads follow,
then the loader continues to the title. It never requests the short
sectors on cylinder 11, head 1.

With `$1E` (512K) the loader takes the extra path. It reads the damaged
`intro` chain described above. After ten attempts at sector 0 the
loader starts a restore command. The next sector register write arrives
while the controller is busy. ZX84 ignores that write, leaving sector 0
selected. Six more groups of ten failed reads follow before execution
continues. An earlier check ended at frame 4,559, still inside these
retries. The palace screen alone is insufficient evidence of a hang.
On the reconstructed track the 512K run made no such requests. The
busy-write behavior and absent-page read value still need hardware
confirmation.

### Distinguishing media failures from controller faults

For a standard SAMDOS image, follow each directory entry through its
510-byte payloads and two-byte links. Compare the chain against the
sector count, allocation bitmap and length in the nine-byte file header.
Check the final link, reject loops and check for sectors shared by files.
These are offline diagnostics. Custom formats need their own interpretation.

The following checks used MGT 3.0 and separate local copies. None of the
reconstructed files or media belong in the repository.

- The raw and SAD versions of **TransDisk & GameDOS** have identical
  sector contents. After cylinder 5, sector 10 the bootstrap requests
  cylinder 180. The link encodes cylinder 52 on head 1. Exchanging the
  last 11 DOS sectors with 11 data sectors on head 0 and updating the
  links, starting addresses and bitmaps preserves all 53 file payloads.
  F9 then reaches the target disk prompt on 512K with the One Meg pack.
  Keep the physical seek and the filesystem's side encoding separate.
- The **Haxagonia** loader requests `hscr`. A SamCo birthday compilation
  has that screen alongside identical `hinit` and `hprgdemo` files.
  Adding only the missing screen restored the title and main menu.
- **NET 23** has a 12,274-byte run of alternating `0F 0E` in the compressed
  TD0 stream at byte offset 539,648. The intact prefix contains 1,426
  sectors with valid data checksums. Of 42 directory entries, 39 have
  complete chains and matching bitmaps. The three incomplete files are
  `Back2_9`, `Back2_10` and `back2_11`. A separate copy with compacted
  entries and a slideshow limit of 39 read all 37 pictures and wrapped
  to the first. Keep normal TD0 import strict.
- With no usable directory, scanning for complete, disjoint SAM file
  chains found 41 candidates on **Sam Adventure System v1.2**, 13 on
  **PC2SAM Disk 6** and 28 on **Pictures & Demos**. File chains alone
  cannot establish original filenames, autorun settings or which files
  had been deleted. Using v1.0 metadata as a guide recovered both
  Adventure System menu options. Disk 6's surviving BASIC loader and
  Disk 5's matching title data allowed a partial slideshow to cycle
  through 11 surviving pictures with the **1** key. The filenames and
  positions of three missing pictures remain inferred.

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

For a synthetic Mode 3 check, change CLUT entry 0 during a solid row
at line T360. On the 624-dot raster including the border, the transition
falls at x = 2 × (360 − 104) = 512. Applying the palette at fetch time
would defer it to x = 520.

**Big Scroller** changes entry 0 at frame T99840, the beginning of
interval 260. The last eight dots of row 191 are still visible at
raster x = 560–567. They take the new colour before the right border.

**FIDZI Speed Test** provides a separate contention check. In Mode 3,
the ROM test reported 5.988 MHz. RAM reported 4.883 MHz with video on
and 5.561 MHz with video off. These are guest throughput estimates.
The clock remains 6 MHz. The [raster tests](../../tests/sam-coupe/hardware.test.ts)
cover the group boundaries without requiring any disk images.

### Beam reads and display timing checks

The [display bus tests](../../tests/sam-coupe/display-bus.test.ts) run a
synthetic Mode 3 program. Its LINE handler schedules the next row, samples
HPEN and changes CLUT entry 0. One frame should record rows 0–191 exactly
once and show alternating single dots. The second index changes from 1
to 2 when display fetches cross the 16 KiB boundary at row 128. In the
current model, relative to each LINE compare, the next LINE write finishes
at T40, the HPEN sample lands at T63 and the CLUT write finishes at T96.
These phases are observations for comparison with hardware.

LPEN bit 0 follows the output CLUT address, including the final four T of
the picture across the line boundary. The first of the two dots per T is
a provisional choice. Effective SOFF freezes both coordinates until the
screen is enabled. This can happen by changing VMPR with BORDER bit 7
already set. A disabled screen adds the held coordinates to the ASIC
snapshot section. Older saves without them load with zero coordinates.

With MGT 3.0 and 512K, these samples had constant accepted interrupt
counts per frame. The counts include FRAME whenever the guest accepted
it. The demos polled HPEN. The LPEN checks use synthetic inputs.

| Disk and screen | Mode at sample start | Frames sampled | Accepted INT per frame |
| --- | --- | ---: | ---: |
| Solar Flare menu | 3 | 50 | 3 |
| The Entropy Experience startup text | 3 | 70 | 0 |
| SCPDSA menu | 3 | 50 | 8 |
| Kinetik credits | 3 | 70 | 2 |
| Big Scroller | 4 | 60 | 16 |
| Scrolly Bars and Bouncy Balls | 4 with Mode 2 splits | 60 | 97 |

FIDZI's video toggle changed RAM throughput only in modes 3 and 4. The
Mode 1 and 2 results stayed constant for both memory sources. These
checks cover guest behaviour without establishing physical WAIT phase.

### Internal RAM and raster writes

[The local timing specification](https://github.com/damieng-zx/sam-coupe-spec/blob/main/timing.md)
gives a steady-state comparison for consecutive instructions in internal
RAM. The [contention tests](../../tests/sam-coupe/contention.test.ts)
sweep all eight starting offsets and discard the initial alignment step.

| Operation | Normal border or effective screen disable | Picture fetches |
| --- | ---: | ---: |
| NOP or HALT fetch | 4 T | 8 T |
| LD A,(HL) or LD (HL),A in internal RAM | 8 T | 16 T |
| OUT (F8),A | 16 T | 24 T |

The current model checks the next four-T slot before deciding whether
the display owns it. For example, a memory request at line T125 reaches
T128, the first display fetch, and waits until T132. At T381 the next
slot is T384, already outside the fetch window. Using the first slot
of each fetch group for the CPU previously allowed an immediate OUT
every 16 T even during active display. The measured wait windows and
steady-state comparison support giving that slot to the display. The
absolute WAIT sampling edge still needs confirmation on a physical SAM.

The [raster disk](../../tests/sam-coupe/raster-disk.ts) boots directly
with F9 and needs no DOS. Its interrupt handler schedules each Mode 3
row and executes eight register outputs followed by a black reset.
[Boot tests](../../tests/sam-coupe/boot.test.ts) check alternating
single dots across both RAM models. In this implementation the first
red dot is at picture x = 24. The eight red and green bands each occupy
48 dots and end at x = 408 exclusive. For a board comparison, record the
first transition and subsequent spacing separately. Capture LINE,
memory requests, WAIT and I/O strobes relative to horizontal sync.

The six demo windows above retained their LINE programs and interrupt
rows after the slot change. Poll counts and within-line write times
changed. For example, the Entropy startup made 176,960 HPEN reads over
70 frames, down from 187,880. FIDZI's displayed Mode 3 RAM result stayed
at 4.883 MHz, so that benchmark alone cannot distinguish these timings.

### Screen writes close to a fetch

The second diagnostic in [raster-disk.ts](../../tests/sam-coupe/raster-disk.ts),
`fetchRaceDisk()`, boots with F9. Each LINE handler writes two adjacent
Mode 3 bytes and restores them on the same line. Every 32 rows the target
moves right by one four-byte group. The contents of RAM after a frame
should be `11` hex throughout the picture, regardless of the marks seen.

ZX84 writes the right byte (white) at line T143 and the left byte (green)
at T151. It restores them at T175 and T183 respectively. Each byte covers
four dots. For comparison on a board, record which bands show each colour
and whether the marks remain stable. These are predictions of the current
bus phase. The fetch times refer to the target group, before the DAC delay.

| Picture rows | First target dot | Fetch | Left byte | Right byte |
| --- | ---: | ---: | --- | --- |
| 0–31 | 32 | T144 | background | white |
| 32–63 | 48 | T152 | green | white |
| 64–95 | 64 | T160 | green | white |
| 96–127 | 80 | T168 | green | white |
| 128–159 | 96 | T176 | green | background |
| 160–191 | 112 | T184 | background | background |

In modes 3 and 4 each screen byte has a single fetch per frame while
the mapping is fixed. Before changing RAM, catch up only if that fetch
has passed and the renderer has yet to process it. A change of VMPR
first completes any pending fetches using the previous mapping.

Across the six windows above, a separate replay reconstructed all
64,696,320 dots from initial RAM, display registers and timed writes.
Of 432,001 writes in the mapped packed picture, 136,019 changed a byte.
Only two changes were within eight T of the corresponding fetch, both
in Kinetik's credits on page 31. At row 155, x = 152, the store at
T85831 beat the fetch by one T. At row 130, x = 292, the store at
T76311 missed it by seven T. The display bus tests reproduce these
cases with synthetic instructions. The replay checks consistency with
the chosen timing model. Absolute phase still needs a hardware trace.

### Comparing register delays at the same beam position

The local specification's V2 experiment separates output changes from
fetch changes. Boot `registerDisk()` from [raster-disk.ts](../../tests/sam-coupe/raster-disk.ts)
with F9. The starting pattern alternates red and green dots. A single
LINE handler executes the same pair of OUT instructions on every row,
selecting the port and values from a table. The first OUT completes at
line T256 in ZX84. The second follows five NOPs later.

| Rows | Change | Restore | Predicted effect in picture dots (inclusive) |
| --- | --- | ---: | --- |
| 0–31 | CLUT entry 0 | T320 | Solid green at 248–375 |
| 32–63 | HMPR quartet | T320 | Solid green at 248–375 |
| 64–95 | VMPR page pair | T320 | Solid green at 256–383 |
| 96–127 | VMPR Mode 3 to 4 | T320 | Solid green at 256–383 |
| 128–159 | BORDER screen disable | T288 | Black at 248–319 |
| 160–191 | VMPR bit 0 only | T320 | Alternating dots throughout |

At two dots per T, the current output position is 2 × (256 − 132) = 248.
A group fetched at T256 reaches the output four T later at dot 256.
Screen disable shortens the instruction sequence by freeing RAM slots.
At T288 the first enabled fetch starts, with visible output at T292.
The [display bus tests](../../tests/sam-coupe/display-bus.test.ts)
also sweep each operation over the 32 group starts without firmware.

For a physical comparison capture the two I/O strobes, WAIT, horizontal
sync and RGB. Check the eight-dot displacement between bands separately
from the absolute horizontal position. Record whether the last band
stays unchanged. These predictions still need hardware confirmation.

A separate replay of the six demo windows (360 frames, 512K) held CPU
and memory timings fixed and delayed CLUT writes by four T. Only Big
Scroller changed, with 144,728 border dots and 46 picture dots affected.
All 46 fell in the last eight dots of row 191 across six frames. A write
to pen 0 at T99840 coincides with the start of interval 260, while the
last picture dots are leaving the ASIC. The ROM-free regression includes
the case where pen 1 occupies the first two of those dots.

Delaying VMPR alone by one eight-T fetch group had no visible effect.
All 120 changes in Scrolly Bars and Bouncy Balls landed at line T40,
T48 or T56, well before the next fetch. None of the six windows changed
the HMPR quartet or screen disable state. The diagnostic covers these
otherwise untested transitions.

### Moving a mode change across every fetch group

The six screened demo windows contain 120 VMPR writes, all in Scrolly
Bars and Bouncy Balls. A replay of the logged writes reproduced the
active picture in all 360 frames. Holding CPU timing, palette updates
and RAM writes fixed, delay only the effect of VMPR on display fetches.
In this model a write exactly on a fetch applies to that fetch.

| Added delay | Switches affecting RGB | Affected frames out of 60 | Different dots |
| ---: | ---: | ---: | ---: |
| 72 T | 0 | 0 | 0 |
| 73 T | 6 | 6 | 18 |
| 81 T | 22 | 16 | 84 |
| 128 T | 81 | 56 | 416 |
| 384 T | 120 | 60 | 6,376 |

The latest writes at T56 have 72 T to spare before T128. Even a missed
fetch can be invisible if both modes give the same colours. For example,
in the first sampled frame the switch at row 171 T56 first changes RGB
at x = 128. Its first eight groups look identical in both modes.

For a more sensitive comparison boot `modeSweepDisk()` and then
`modeSweepDisk(true)` from [raster-disk.ts](../../tests/sam-coupe/raster-disk.ts)
with F9. Each LINE handler sets the source mode at T104 on an even row.
In each band, number the row pairs from n = 0 to 31. The first disk
switches at T128 + 8n. The extra NOP in the second disk puts the switch
one fetch later. Odd rows stay in the destination mode for reference.

| Rows | Switch | Repeated source pen indices | Repeated destination pen indices |
| --- | --- | --- | --- |
| 0–63 | 3 → 4 | 0, 1, 2, 3 | 1, 1, 11, 11 |
| 64–127 | 4 → 2 | 1, 1, 11, 11 | 4, 4, 5, 5 |
| 128–191 | 2 → 3 | 4, 4, 5, 5 | 3, 2, 1, 0 |

The first band decodes the same byte `$1B` at both resolutions. Mode 2
uses bitmap `$AA` and attribute `$2C` on a separate page. The last band
reads `$E4` from the upper packed page. Compare the even rows at dots
16n through 16n + 15. Exactly 12 dots per pair differ in the first
band and 16 in the other bands, a total of 1,408 dots per frame.
On rows 62, 126 and 190 the later OUT ends at T384. The last eight
dots are still in flight but all 32 groups have already been fetched.

The [boot tests](../../tests/sam-coupe/boot.test.ts) check both disks on
256K and 512K. The [bus tests](../../tests/sam-coupe/display-bus.test.ts)
check all six directions at T256 on row 128 without firmware. ATTR can
reflect the new group immediately while LPEN and RGB retain the outgoing
group through T259. These are model predictions. On a physical board
capture sync, VMPR write strobes, WAIT and RGB together to separate
instruction timing from the delay between fetch and output.

### Separating screen blanking from palette changes

The same six demo windows made no BORDER writes in 360 frames. A separate
table reserved T128, T136, …, T376 on each picture row. For each internal
RAM request in Modes 2–4, round up to the next multiple of four T and
skip a further four T if the slot is reserved. All 5,586,947 requests
matched this schedule. Display fetches delayed 1,329,042 requests,
including 16,680 arriving at T125–127 that had to wait for T132. Another
17,519 at T381–383 got the free T384 slot. All six frame sequences
retained their original hashes.

To exercise SOFF, boot [blankingDisk](../../tests/sam-coupe/raster-disk.ts)
with F9, then repeat with its palette control. Both disks run the same
instructions. Only the port changes. At T160 the handler writes `$80`
to BORDER or CLUT 0. It jumps through HL, executes 0–31 NOPs, then
writes `$22` to the same port. Each even row adds one NOP within a band.
Odd rows show the undisturbed pattern.

| Rows | Mode | BORDER effect | CLUT 0 effect |
| --- | --- | --- | --- |
| 0–63 | 3 | Black across both pens | One green dot survives per four |
| 64–127 | 4 | Black across both pens | Two green dots survive per four |
| 128–191 | 2 | Picture unchanged, late restores leave red in the right border | Two green dots survive per four |

Count one opcode fetch for the jump, one per NOP and two for the OUT.
With SOFF effective each costs 4 T. With video active the first 28 cost
8 T each, then the right border gives the CPU every 4 T slot. Add 4 T
for I/O and round up to the next 8 T boundary. The first restore lands
at T176 with SOFF and T192 with fetching active. With 31 NOPs those
times become T304 and T416. The palette changes immediately. After
SOFF, the first restored group reaches the output four T after its fetch.

The [boot tests](../../tests/sam-coupe/boot.test.ts) check every strobe
and all 624 dots on each picture row. Both RAM sizes reproduced all 96
pairs for 16 consecutive frames per disk in the local sweep. The
[RAM tests](../../tests/sam-coupe/contention.test.ts) also switch SOFF
through VMPR while BORDER D7 stays high. Absolute slot phase and the
delay from re-enabling fetches to visible output still need confirmation
on hardware.

### LINE pulse width and STATUS at frame wrap

An IN can start in the last instruction of a frame and sample STATUS in
the next one. The port sees wrapped time before the frame loop resets
the comparator. Test both ends of the active LINE interval. Otherwise
a sample at T7 can appear to precede the previous pulse's trailing edge
and incorrectly report LINE alongside FRAME.

In 50 frames of Solar Flare's menu, 24 reads of `$F7F9` crossed this
boundary. Each now returns `$F7` instead of `$F6` with keys idle. Across
all six windows, those were the only changed values in 41,734 STATUS
reads. The interrupt timings, port writes and rendered dots matched
before and after the fix. The [interrupt tests](../../tests/sam-coupe/interrupts.test.ts)
include a synthetic IN starting at T119804 and sampling at T7.

| Scene | Frames | FRAME entries | LINE entries | Latest LINE acceptance | Latest active LINE read |
| --- | ---: | ---: | ---: | ---: | ---: |
| Solar Flare menu | 50 | 50 | 100 | T11 | T63 |
| The Entropy Experience startup | 70 | 0 | 0 | — | — |
| SCPDSA menu | 50 | 50 | 350 | T25 | T79 |
| Big Scroller | 60 | 0 | 960 | T22 | T63 |
| Scrolly Bars and Bouncy Balls | 60 | 120 | 5,700 | T22 | T63 |
| Kinetik credits | 70 | 70 | 70 | T13 | T63 |

Times are relative to the LINE compare. Count entries separately from
pulses. Scrolly Bars and Bouncy Balls re-enables interrupts in time to
accept the same FRAME pulse twice, plus 95 distinct LINE pulses per frame.
A pulse that expires during EI's delay produces no deferred entry.

The demos alone cannot distinguish a LINE duration of 120 T from 128 T.
For a closer check, boot `linePulseDisk()` from
[raster-disk.ts](../../tests/sam-coupe/raster-disk.ts) with F9. Each
handler reads STATUS at T39 and requests the next row at T80, then
samples bit 0 twice. Green on even dots means the earlier sample was
active. Red means the later sample was idle. Odd dots stay grey.

| Picture rows | Earlier / later sample | Red span | Green span |
| --- | --- | --- | --- |
| 0–63 and 128–191 | T119 / T135 | 136–279 | 280–327 |
| 64–127 | T127 / T151 | 168–311 | 312–359 |

At the predicted sampling times, seeing both colours in all bands
bounds the width to 128–135 T inclusive. A 120 T pulse loses green in
the middle band. Check the actual I/O strobes, INT and sync on a board
before inferring a physical width. The 128 T LINE duration and write
ordering exactly at the comparator remain provisional.

### Reading the beam at a scanline boundary

The six windows above made 275,610 HPEN reads and no LPEN or ATTR
reads. In the current model, 3,380 HPEN samples would return a different
value if the vertical counter advanced one T earlier. Big Scroller made
8,588 of its 40,125 reads through `$03F8`. Address bit 8 selects HPEN.
The Entropy Experience repeatedly read 243 at T119775 and 255 at T15
in the next frame. The top blank level remains provisional.

To isolate the effect of a single read, start at the first frame of
each window below. Supply the next row number at T383 just once and
stop at the next CLUT write. Normally the loop polls again at T31 of
the next interval. The modified read skips that poll. All four writes
selected the same entry and colour as before and stayed ahead of the
visible left border at T104.

| Scene | Picture row at T383 | Normal write in next interval | Write with early advance |
| --- | ---: | ---: | ---: |
| Solar Flare menu | 16 | T88 | T56 |
| The Entropy Experience startup | 46 | T88 | T56 |
| SCPDSA menu | 50 | T88 | T56 |
| Scrolly Bars and Bouncy Balls | 0 | T64 | T32 |

The [display bus tests](../../tests/sam-coupe/display-bus.test.ts)
reproduce the polling cadence and sample LPEN and ATTR at all 48
aligned I/O positions on selected picture and border rows in modes
3 and 4. For hardware comparison, boot `beamDisk()` from
[raster-disk.ts](../../tests/sam-coupe/raster-disk.ts) with F9.
The first row is a reference. Rows 1–191 should show two uninterrupted
bands on the dots using pen 0. Other dots stay grey or black.

| Rows | Green at x = 120–295 | Red at x = 296–343 |
| --- | --- | --- |
| Odd | LPEN bit 0 set at T135 | ATTR returns `$22` at T255 |
| Even after row 0 | HPEN at preceding T383 still gives the odd row | HPEN at T15 gives the new even row |

Each group contains `11 44 22 88` hex. At T135, dot 6 of `$44` selects
index 1 and dot 7 selects 0. Sampling the other dot would remove green
on odd rows. The odd-row handler sends ATTR directly to CLUT 0, so
a different byte may change the colour. The final HPEN pair should
read 191 then 192. Its second result is in the bottom border, where
internal RAM runs faster and the stripes are no longer visible.

The deliberately shifted reads demonstrate timing sensitivity. Physical
confirmation needs a capture of sync, I/O read strobes, data and RGB,
especially for the vertical counter transition and LPEN dot selection.

### Debugger timing for raster traces

Use `beam_log_read` with `rel=display` to locate a transfer in the
picture. SAM display output starts at frame T26244 (line 68, cycle 132),
four T after the first fetch. Subtract 26244 and divide by 384 to get
the display row and cycle. Cycles 0–255 of rows 0–191 span the picture
at two dots per T. For example, T26496 is frame line 69 cycle 0 but
display row 0 cycle 252. A CLUT change there can affect the last eight
dots of row 0. Screen RAM writes still depend on when the group is fetched.

The log records memory reads at bus grant and port reads at the input
sample. After waits, a memory write completes three T after grant and
a port write four T after the start of the I/O cycle. Carry transfers at
or beyond T119808 into the next frame **before** applying frame and line
filters. Filters use frame coordinates regardless of the output format.
See [beam log tests](../../tests/sam-coupe/beam-log.test.ts) for cases
at fetch, line and frame boundaries.

Across 360 sampled frames from six demos, logging at the start of writes
and leaving overrun timestamps in the old frame placed 734 events on
the wrong line, including 128 in the wrong frame. For example, Big
Scroller changed CLUT 0 at T99840 (row 191, dot 504), previously logged
at T99836. With corrected timestamps all 821,995 checked accesses agreed
with the ASIC callbacks. Replaying the logged writes from each frame's
starting state reproduced all 64,696,320 output dots including borders.
Using the old write times gave 144,950 differing dots in Big Scroller.
This checks debugger consistency with ZX84. Physical timing still needs
hardware measurements.

### Interrupt entry at the first display fetch

Separate the instant the CPU accepts INT from the start of the handler.
The beam log's IRQ entry is **after** acknowledge, stack writes and any
IM 2 vector reads. Watchpoints on these accesses identify the interrupted
PC. A break on one stops at the handler address before its first instruction.
The [watchpoint tests](../../tests/sam-coupe/beam-log.test.ts) cover LINE,
BREAK and a high vector byte that must wait for the display.

The six windows above had 7,470 IM 1 entries, including 7,180 LINE
entries. The LINE handlers started 14–17 T after acceptance, at T15–39
relative to the comparator. Before the fix, the debugger attributed
13,874 of 14,940 interrupt stack writes to a different PC. Stopping at
every entry and resuming reproduced all 360 uninterrupted frames.

Boot `interruptDisk()` from [raster-disk.ts](../../tests/sam-coupe/raster-disk.ts)
with F9 to test later acceptance. Like the double FRAME entry in Scrolly
Bars and Bouncy Balls, this relies on INT remaining active. Here a first
IM 2 handler changes I from `$84` to `$85` and executes EI followed by
a NOP during the same LINE pulse. The nested handler writes red, green
and black to CLUT 0 and returns to DI. The outer handler restores I and
requests the next row. Count 384 LINE entries and one FRAME per frame.

| Picture rows | Second acceptance | Stack writes complete | Vector reads granted | Handler begins | Red dots | Green dots |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 0–63, 128–191 | T108 | T119, T123 | T124, T132 | T135 | 56–103 | 104–151 |
| 64–127 | T112 | T123, T127 | T132, T140 | T143 | 72–119 | 120–167 |

Times are relative to the row compare. Only even dots change. Odd dots
stay grey. The display owns T128, so delaying acceptance by four T pushes
the first colour write from T160 to T168, shifting the stripe by 16 dots.
The [boot tests](../../tests/sam-coupe/boot.test.ts) check every dot on
both RAM sizes and verify that the stack unwinds.

In sensitivity runs, moving the first stolen slot from T128 to T120
shifted both stripes 16 dots right. Moving it to T136 shifted them 16
dots left. A 112 T LINE pulse removed only the middle stripe. These
predictions assume the current WAIT phase and IM 2 vector byte `$FF`.
Check INT, M1, WAIT, the vector read strobes and RGB on a physical board
before drawing conclusions from stripe positions.

### Single-stepping a raster handler

Use `run` with `until_line` and `until_cycle` to stop on an instruction
boundary. The next `step` advances one instruction, one HALT fetch or
one accepted interrupt through the same frame loop as normal execution.
The step line names HALT, LINE, FRAME or BREAK when the CPU will not
execute the opcode at PC. An interrupt step ends at the handler address.
The PC trap for the interrupted instruction waits until it can execute.

In the UI, Step Into and Step Over from an enabled HALT advance to the
actual wake-up, which may be a LINE interrupt in the current frame.
With interrupts masked they advance one fetch unless BREAK is pending.
The [stepping tests](../../tests/sam-coupe/stepping.test.ts) also cover
EI delay, a watchpoint spanning frame INT and the first visible dots.

For example, in `interruptDisk()` stop at frame line 68 cycle 108.
The next step enters the nested handler at T135. Six dots have already
left the ASIC. Its first OUT completes at T160, by which time 56 dots
have left. The new red colour starts at dot 56 and becomes visible on
the next step. Repeat on frame line 132, where the second acceptance
is at T112 and the first OUT ends at T168.

The raw CPU shortcut diverged within each of 360 sampled frames.
In The Entropy Experience the first mismatch was an eight-T difference
at the start of display contention, even without accepted interrupts.
With frame-aware stepping, 3,460,240 instruction and interrupt boundaries
agreed on PC and elapsed T. All 437,255 watched port and interrupt events
and 64,696,320 output dots matched uninterrupted runs. The six synthetic
disks also matched on 256K and 512K when alternating the UI step controls
at HALT. Compare at the **next FRAME handler entry** (T23 in these tests)
because the UI step includes the acknowledge after the frame edge.
These are repeatability checks within ZX84.

### Copying ATTR back into a Mode 3 screen

In the current model, port `$FF` reports the attribute fetched for the
current eight-T group. In modes 3 and 4 this is its third packed byte.
A write to that byte after fetch changes RAM immediately. If rendering
stops inside the group, preserve the fetched byte until the next group.
This keeps ATTR consistent with the latched pixels when inspecting the
bus at a write watchpoint. The port returns `$FF` outside the fetch window,
including the final four T of picture output after the line counter wraps.

Boot `attrDisk()` from [raster-disk.ts](../../tests/sam-coupe/raster-disk.ts)
with F9. The third byte of group 1 alternates between `$AA` on even
rows and `$FF` on odd rows. The four dots at x = 24–27 alternate green
and red. Every LINE handler uses INI to read that byte via `$01FF` at
T143, writes it to a later group at T151 and restores `$11` at T175.
The destination moves one group right every 32 rows. After the frame,
RAM contains only the source stripe and the alternating-dot background.

| Rows | Destination x | Fetch | Expected copy |
| --- | ---: | ---: | --- |
| 0–31 | 40–43 | T144 | Absent, before write |
| 32–63 | 56–59 | T152 | Visible |
| 64–95 | 72–75 | T160 | Visible |
| 96–127 | 88–91 | T168 | Visible |
| 128–159 | 104–107 | T176 | Absent, after restore |
| 160–191 | 120–123 | T184 | Absent, after restore |

Removing or adding one NOP before INI moved the read to T135 or T151.
Both selected the background and removed all copies. Adding a NOP after
INI delayed the restore to T183 and exposed a fourth copy on the second
screen page. Check the read strobe, data, memory writes and RGB on a
board to establish the physical phase.

The [boot checks](../../tests/sam-coupe/boot.test.ts) cover both RAM
sizes. Separate [bus checks](../../tests/sam-coupe/display-bus.test.ts)
sample ATTR immediately after stores. A subsequent guest IN cannot reach
that same slot. Live RAM disagreed with the fetched byte at 64 of 384
such stops per model, on the first band's write and fourth band's
restore. Keeping the fetched value removed those differences.

None of the six demo windows issued ATTR or LPEN reads. Passive probes
of ATTR, LPEN and HPEN at T135 + 8n matched a replay of memory and port
writes across all 2,211,840 groups. In Scrolly Bars and Bouncy Balls the
120 switches between modes 4 and 2 all completed at T40, T48 or T56,
at least 72 T before the first fetch. These scenes therefore give no
direct evidence for the exact latency of a VMPR change during fetch.

### Host input

Keep a physical map and a character map. The former sends contacts exactly as pressed. The latter expands text into target key chords using the [user guide keyboard tables](https://www.hal.varese.it/filesmuseo/mgt/samusersguide.pdf). Never synthesize ASCII directly into the ROM buffer. Provide distinct Shift, Symbol, Control, Caps, Inv and Edit bindings. Map the arrows to RDMSEL, Backspace to Delete, Enter to Return, and provide explicit access to F0 and BREAK. F9 can be redefined by guest software. Deliver it as a key, including for optional boot automation.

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

The SAMCo v1.2 disk driver issued nine reads, with 40 T-states to the
second read and 48 between subsequent reads. It stopped at X low.
Retire the latched displacement there so the next packet includes motion
received during the transfer. The BASIC drawing demo confirmed that ten
host moves of (+4, −3) changed (128, 95) to (168, 125). The 180 T-state
inter-read timeout, retaining motion after an aborted read and 12-bit
wraparound remain provisional pending hardware measurements.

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
the C and D selector bytes. Reject any other population for the saved
model. After validation, synchronize the saved pack setting with the
host without a second machine rebuild.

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

Across the six demo windows above, restoring each of 360 completed
frames through the refresh path reproduced all 64,696,320 dots. A static
redraw alone differed on 14,352,299 dots. The first portable save from
each window grew by 610–2,448 bytes after compression. The uncompressed
refresh copies grew by 5,938–116,529 bytes. Stopping the beam 13 times
per frame around LINE, fetch, page and border boundaries gave the same
completed images and final refresh states as uninterrupted execution.

Validate version, body length and checksum, model, device bounds, section sizes, ROM identity and media compatibility before replacing live state. Preserve the running machine on invalid input. Restore dependencies before timed devices, then recompute mappings, redraw and refresh indicators. Test both portable saves and browser reload. Do not silently interpret a guest disk snapshot, Spectrum snapshot or screen file as a native save.

Decode the media section and validate the remaining body on a detached
board. A portable file for the other RAM size requests a host model switch
and replay. Verify the ROM against the target machine before installing
state. A refresh only resumes the current model. Synchronize the fitted drive
names, tape transport and protection settings after restore.

## Host acceptance tests

Run both RAM models headless and with the renderer. Compare the boot observations in the [verification plan](https://github.com/damieng-zx/sam-coupe-spec/blob/main/verification.md).

- **State** — stop at a beam position with disk or tape active, request a native save, and compare two runs from the resulting frame boundary. Compare CPU registers, RAM, the next 100 frames of emulated I/O, pixel data, audio samples and media changes. Compare continuous, paused, turbo and headless runs. Reject corrupt files and mismatched refresh states without mutation. Open a portable file from the other RAM model and verify the switch and replay.
- **Host** — check model switching, keyboard focus loss, browser reload, write protection, drive LEDs, audio resume, all border crops and no stale telemetry. Inspect through services while running. No extra tape edges, mouse reads, disk bytes consumed or lost interrupt requests are permitted.

## Delivery sequence

1. **Bench** — independent synthetic ROM and hardware traces, clocks, memory and port tests. Resolve the highest priority [open measurements](https://github.com/damieng-zx/sam-coupe-spec/blob/main/verification.md).
2. **Interactive boot** — frame loop, mapping, keyboard, display, interrupts, speaker and ROM. Exercise both RAM populations headlessly and expose the catalogue only when usable.
3. **Media and sound** — register-accurate SAA1099, disk boot, two controllers, tape playback and safe writes. Separate exact timing claims from basic compatibility.
4. **Product integration** — native state, debugger, indicators, keyboard drawing, media restoration, inspection and accessibility. Add optional peripherals only with dedicated acceptance cases.
5. **Publication** — follow the [machine checklist](../adding-a-machine.md). Update the kind, model union, registry, picker labels and maker group, UI manifest as applicable, README, machine sheet and image tool lists. Generate genuine images from the running machine. No generic pane or shell branch should test for SAM.

Run type checking, dependency checks and the full test suite for implementation. Include catalogue coverage, capability tests, the model menu and all-machine beam, trace and stop tests. Check browser audio, keyboard focus, aspect ratio, media persistence and switching families after headless tests pass.
