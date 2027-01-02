# Plan: edge loading for Spectrum tapes

Status: **phases 1 and 2 built, on by default** (2027-01-01). Phase 3 is not started. The
speeds and gains before "Phases" come from an earlier prototype. What the real version gives is under
[Phase 1 results](#phase-1-results) and [Phase 2 results](#phase-2-results). Anything not checked is marked.

Edge loading speeds up a tape by skipping the time a loader spends waiting for the next
edge. The loader's own code still runs, so custom loaders work. ZX Spectrum first.

## In short

- **It works, and it can be exact.** In the prototype every tape tested ended with the
  same memory, registers, clock and tape position as a normal turbo load.
- **It makes turbo loading 2 to 3 times faster.** A typical custom-loader tape takes 5 to 6
  seconds today and would take 2 to 3. On a slower computer or a phone the saving should be
  larger in seconds.
- **It works with every known protection and fast loader I have a tape of**: 100 of them, with no
  difference in any result.
- **zx84 had edge loading before and removed it** in June 2026, because it corrupted some
  loads. This plan is a different method, chosen so that the same faults cannot happen.
- **It is built inside turbo, with its own checkbox in the tape menu**, one phase at a time.

## What happened last time

The first version came in with `79e5ecb6` (May 2026) and was deleted by `3c269f6d`
(11 June 2026). The changelog said "Removed edge loading (was so broken)".

It knew only whether the next pulse was "short" or "long". When it saw a known loader
it set B to 00 or FE, set the carry flag, popped the return address and moved the tape
on one edge. That made up the result instead of working it out. Loaders that measure
pulses, such as Speedlock, had to be excluded, and Bleepload loaded wrong bytes.
Later fixes also stopped the clock while the tape moved, to get a speed-up
without turbo.

| | First version | This plan |
| --- | --- | --- |
| Result of the wait | Guessed from short or long | The exact state after N more passes |
| The pass that finds the edge | Skipped, its result made up | Run by the CPU |
| Clock | Stopped | Advanced by the exact time |
| Known loaders | A table of byte patterns | No table: the loop is checked when it is met |
| Proof | Unit tests of the made-up values | Same state as a normal load, on real tapes |

## What others do

The name is an established one.

| Program | What it does |
| --- | --- |
| SkoolKit `tap2sna.py` | [Defines "edge loading"](https://skoolkit.ca/docs/skoolkit/commands.html) as moving the tape and the loop's state on to the next edge. Advances the counter, R, flags and clock by whole passes. Recognises about 50 loops by code pattern, and has a separate shortcut for `DEC A` delay loops |
| FUSE | ["Accelerate loaders"](https://manpages.debian.org/testing/fuse-emulator-common/fuse.1.en.html), separate from full speed and from ROM traps. Substitutes a result and does not add the skipped time. Its author called it ["Warajevo-style"](https://sourceforge.net/p/fuse-emulator/patches/164/) |
| x128 | ["Edge loading": Off, Slow, Fast or Trap](https://x128.speccy.cz/x128wip/instructions/f8menu/f8menu.htm) |
| CPCEC (Amstrad CPC) | ["Tape analysis"](https://raw.githubusercontent.com/cpcitor/cpcec/master/cpcec.txt), separate from full-speed "tape acceleration" |
| SpecEmu, ZX Spin | A [2008 list post](https://sourceforge.net/p/fuse-emulator/mailman/fuse-emulator-devel/thread/000801c86284$297e3040$0411a8c0@Stormwind/) says both had it. Not confirmed from their own documents |

**What is known to break, and what this plan does about it**

| Problem | Where | Here |
| --- | --- | --- |
| A register the loop should have left was not set. Broke Driller, Dynamite Dan, Saboteur and others | [FUSE bug 387](https://sourceforge.net/p/fuse-emulator/bugs/387/) | Nothing is made up. The CPU runs the pass that exits |
| An edge passes while the loader is doing something else (Trapdoor animates between bits) | Same bug | The tape moves only with the clock, as it does now |
| Carry flag wrong | [SkoolKit 8.10](https://skoolkit.ca/docs/skoolkit/_sources/changelog8.rst.txt) | Skips start at a point where the flags do not depend on the counter |
| Loaders with an on-screen timer | [x128](https://x128.speccy.cz/x128wip/instructions/f8menu/f8menu.htm) | The clock and every interrupt stay where they were |
| Technician Ted, which FUSE will not accelerate | [FUSE bug 55](https://sourceforge.net/p/fuse-emulator/bugs/55/) | Tested: identical, 1.5 times faster |
| Contended loops change length. SkoolKit turns acceleration off when it simulates contention | [SkoolKit](https://skoolkit.ca/docs/skoolkit/commands.html) | Only used in turbo frames that sample the tape, where zx84 turns contention off |

Published gains are similar: FUSE reported [2 to 3 times](https://sourceforge.net/p/fuse-emulator/patches/164/)
fewer emulated frames.

SkoolKit and FUSE are GPL. Only their documented behaviour was used here. No code, loop
table or byte pattern from either may come into zx84, and this design needs none.

## How zx84 loads tapes today

1. **Fast ROM loading** (`tape-instant-rom`). At PC 056C, `trapTapeLoad` copies a standard
   block into memory at once. Blocks it declines run through the real ROM.
2. **Turbo while loading** (`tape-turbo-load`). When something is reading the tape,
   `runTurboBurst` runs frames back to back in 8 ms bursts, with no sound, one picture per
   burst and, in frames that sample the tape, **no contention**.
3. **Auto play and stop.** `LoaderDetector` watches reads of port FE and decides when the
   tape runs.

The deck (`tap.ts`) works in pulses and is advanced after every instruction, and again at
the moment of each port read.

### Where the time goes

Loading Manic Miner through the ROM's own loader runs 102 million instructions. About two thirds
of them are the sampling loop and a quarter the fixed delay before it:

```
LD-DELAY  05E9  DEC A / JR NZ                                    16 T, 22 times
LD-SAMPLE 05ED  INC B / RET Z / LD A,7F / IN A,(FE) / RRA /
                RET NC / XOR C / AND 20 / JR Z                   59 T a pass
```

Skipping both cuts that to 26 million.

### Measured speed

Headless, in Node 24 on a fast desktop, in the same state as the app's turbo.
Two sets of tapes: 31 chosen to cover the loader families, and 84 picked at random from
tapes that have custom blocks.

| Loader | Tape | Turbo now | With edge loading | Gain |
| --- | --- | --- | --- | --- |
| ROM speed (Manic Miner, trap off) | 205 s | 4.7 s | 1.5 s | 3.2 |
| Speedlock 1 (Batman) | 219 s | 5.1 s | 2.0 s | 2.6 |
| Speedlock 4 (Batman) | 289 s | 6.9 s | 2.4 s | 2.9 |
| Bleepload (Black Lamp) | 358 s | 8.3 s | 2.3 s | 3.6 |
| Alkatraz (720 Degrees) | 281 s | 6.2 s | 2.8 s | 2.2 |
| Search Loader (Ghosts 'n' Goblins) | 311 s | 7.3 s | 2.0 s | 3.6 |
| Digital Integration (Tomahawk) | 204 s | 4.8 s | 2.0 s | 2.3 |
| Dinamic (Freddy Hardest 2) | 368 s | 8.4 s | 2.4 s | 3.6 |
| Microsphere (Back to Skool) | 244 s | 5.8 s | 3.3 s | 1.7 |
| Technician Ted | 243 s | 5.5 s | 3.5 s | 1.6 |
| **All 31 chosen tapes** | | **185 s** | **67 s** | **2.75** |
| **84 random tapes** | | **469 s** | **207 s** | **2.3** |

- Turbo now runs at about 43 times real speed. With edge loading, 70 to 155 times.
- Skipping the sampling loop alone gives about 1.6 times. The delay loops are as important.
- Fast loaders gain least: their pulses are short, so there is less waiting to skip.
- A few tapes gain almost nothing (Rainbow Islands, Shadow Warriors). The tape
  plays on after the game has started, and a game is not a loop that can be skipped.
- With both of today's settings on, ROM blocks are already instant. On the
  26 chosen tapes with custom blocks left to read, the average load goes from 5.7 to 2.2 s.

**Is it worth it?** It saves about 3 seconds on a typical load on a fast desktop, and up to 6. That is
pleasant, not vital. It should matter more on a phone or an old laptop, where everything runs slower.
Not measured: real browsers, Firefox in particular, and phones. Phase 1 ends with that check.

## The choice: what kind of edge loading

| Option | What you get | Problem |
| --- | --- | --- |
| **A. Exact skipping inside turbo (recommended)** | Loads 2 to 3 times faster than today, with the same result to the last register | Needs turbo on. Nothing to see but the speed |
| B. Skip the waiting without the clock, at normal speed | Stripes and sound in a fast, watchable load | Only about 3.8 times real speed, so a 4-minute tape takes a minute: ten times slower than turbo today. Changes the machine's time, so timers, music and interrupts go wrong. This is what the first version became |
| C. Leave it | No work | |

If a watchable load is what is wanted, limiting turbo to, say, 8 times normal speed while a
tape plays would give it safely, with no skipping. That is a separate small feature.

The rest of this plan is option A.

## How a loop is recognised

There is no list of loaders. A loop is accepted when the code shows that it must repeat, and
the CPU has just been seen repeating it.

**1. Record one pass.** When two reads of port FE come from the same address within 400
T-states, note the address of every instruction until the third read.

**2. Check the code, once per loop.** Every instruction in the pass must be on a short list:
loads between registers, `INC`/`DEC`, arithmetic, rotates, jumps, conditional returns and the
port read. Anything that writes memory or a port, uses the stack, reads R or changes
interrupts is refused. One register may count, up or down by one. The check follows where that
counter can reach: if it affects anything but itself and a test for zero, the
loop is refused. It also finds a point in the loop where the flags do not depend on the
counter. Skips start there.

**3. Check the run.** Before skipping, the CPU must have gone once round the loop by exactly the
path that was read, within one frame, and been given the level the tape still has. Every register
that the loop reads before it sets must be as it was, apart from the counter. One such pass
is enough, so each wait costs one pass at its start and the one that sees the edge.

**4. Check the bytes, every time.** The loop's bytes (about 15) are compared before each skip.
If they have changed, by self-modifying code, decryption or paging, the loop is
forgotten and learned again.

In the protection sweep below this accepted 18 different loops with no list of any kind: the ROM's,
those of every family, including Alkatraz and Speedlock's leader loop, which jump
about, and one that just waits for a key. Some loops in games were refused, as they should be.

**When a loop is refused, nothing happens.** The loader runs at today's turbo speed. A refused
address is tried again a limited number of times, because the first pass seen can be a wrong one
(the Digital Integration loader reads once per byte from another part of its code).

**Delay loops** are only `DEC A / JR NZ` and `DJNZ` jumping to themselves. They are recognised
from their two or three bytes, and only while a tape is running in turbo. All but the last round
is skipped.

## How a skip works

At the loop's start point, with one pass taking P T-states, skip N whole passes. N is the
smallest of:

- passes whose port read comes **before** the next tape edge;
- passes that keep the counter short of zero, so that a loader's time-out runs for real;
- passes that keep the clock inside the current frame;
- passes before the auto-stop detector's next decision.

Then add N to the counter, N × P to the clock and N passes' worth of fetches to R
(keeping bit 7), and let the deck catch up with the clock as it does now. The CPU then runs the
pass that sees the edge.

| Concern | Answer |
| --- | --- |
| Counter, flags | Exact. The flags at the start point are the same on every pass |
| R, MEMPTR, Q | Exact. MEMPTR has to be set after a skipped delay. The prototype got this wrong, and only a full state comparison showed it |
| T-states | Exact. P is measured, not looked up |
| Contention | Turbo already turns it off. At real speed nothing is skipped |
| Interrupts | They come at the start of a frame, and a skip never crosses one. One taken inside a pass leaves the loop's path, so that pass does not count |
| Frame end | Exact. Frames hold the same instructions, so once-a-frame work is unchanged |
| Border stripes | Border changes are in the code between waits, which still runs. Turbo shows one picture per burst as now |
| Sound | Silent in turbo, as now |
| Loaders that time themselves | They see the same clock, R and frame count |
| Encrypted loaders | They decrypt with the real CPU. The finished loop is checked when it runs |
| Pauses and direct recordings | The deck needs one new question: how long can the level not change? `tStatesToNextEdge()` answers for pulses only. It is a leftover of the first version, and only tests use it |

### Faults the prototype had

These came up while comparing tapes. Each one becomes a test.

1. **Trust only the bit the CPU was given.** In A Question of Scruples a "stop the
   tape" block paused the deck, and the detector restarted it in the same port read. The
   CPU got the idle line, not the tape's level, and a skip based on the tape's level was wrong.
2. **Do not jump over the detector's decision.** Three multi-load tapes stopped late.
3. **Ask the detector exactly when the port read would.** Technician Ted reads part of a block
   after the deck counts as finished, when the detector is no longer asked.

## How it fits with the rest

| Feature | Behaviour |
| --- | --- |
| Fast ROM loading | Unchanged, and still first. Edge loading helps with what the trap leaves |
| Turbo | Required. It turns on and off as now |
| Auto play and stop | The detector is told of every skipped read, by calling its real method once per pass, so its rules stay in one place. Skips start only while the tape is running |
| RZX playback | Off: port reads come from the recording |
| Snapshots | Nothing to save. They are taken between frames, where the state is exact. Loading one forgets the loop |
| Breakpoints, watchpoints, traps, trace, beam targets | Off while any is set, so each instruction runs |
| AMX mouse movement, µSpeech | Off while active: they do work between instructions |
| Other Spectrums | 16K to +3 first. The Scorpion adds waits that depend on the clock, so it and the other clones and Timex models are checked before they are turned on |

## Where it goes, and what it costs

- **`src/machines/spectrum/edge-loader.ts`** (new): the recogniser and the skip, one plain class
  held by the `Spectrum`, no interfaces.
- **`spectrum.ts:1481`**: the line that advances the deck after each instruction. The call
  goes inside that `if`.
- **`io.ts`, `readUla`**: inside the existing "tape is active" test, note the time of the
  read, B and the bit returned.
- **`tap.ts`**: the new question about how long the level holds.
- **`loader-detector.ts`**: a way to ask when its next decision is due.

| State | Cost |
| --- | --- |
| No tape playing | None. Both places are behind tests that exist today |
| Tape playing at real speed | One true-or-false test per instruction, three assignments per port read |
| Tape playing in turbo | One address comparison and one byte test per instruction. Included in the speeds above |

Memory access, port decode and the CPU core are not touched. `tools/perf` must show no change
with no tape playing.

## The setting

**Edge loading** is a separate item in the tape menu (`tape-edge-load`), below **Turbo while
loading**. It is on by default and greyed out while turbo is off. Only the 48K and 128K show it.

## Testing

**Unit tests**, with the expected values worked out from the Z80's published timings:

- A ROM pass is 59 T-states and 9 fetches; the delay is 22 passes of 16, less 5.
- An edge one T-state before a read, on it, and one after.
- The counter running out, up and down, so the loader's own time-out is taken.
- A frame ending inside a wait, and interrupts on.
- Loops that must be refused: a memory write, `LD A,R`, two counters, a sign test on the
  counter, the counter copied to another register.
- A loop byte changed between two waits.
- The three faults above, and MEMPTR after a delay.

**Side-by-side test.** Two machines load the same made-up tape, one with skipping and one
without. Registers, clock, R, memory, deck, detector and activity counters must match
at the end of **every frame**. One tape each for ROM speed, a counting-down loop, a direct recording,
a CSW and a "stop the tape" block. Skipped without the ROM, like the other ROM tests.

**Real tapes.** The same comparison as a script under `tools/`, given a folder. It
is run by hand, because the tapes cannot be in the repository. Result so far:

| Tapes | Comparisons | Different |
| --- | --- | --- |
| 31 chosen, fast ROM loading off, then on | 62 | 0 |
| 84 random with custom blocks, half with it off, half on | 84 | 0 |
| 5 CSW recordings | 5 | 0 |
| 100 protections and fast loaders, one tape each (below) | 222 | 0 |

The first three rows checked memory, every register, the clock, the deck and the detector once every
50 frames, 36,547 states in all. The last row checked them every 25 frames, about 103,000 states
(Haxpoc and H: memory and the main registers). That is after fixing the three faults above and MEMPTR. An earlier
run checked every frame on 13 of the chosen tapes. MEMPTR, since fixed, was the only difference.

Not yet covered: direct recordings (none came up), more than two TAP files, the +2A and +3, more than a few tapes on
the 128K, and most levels loaded later in a game.

### Every known protection and fast loader

ZXDB names 43 Spectrum protection schemes. TZX files also have a field for the scheme, which names
more. One tape was run for each scheme or variant found in either, with fast ROM loading
off and then on. The names are the ones given in ZXDB, the TZX file or the file name. They were not
checked against the loader's code.

**All 100 gave the same result with and without edge loading.** The middle gain was 2.6 times and
the lowest 1.5. Runs shared the computer with others, so single gains are rough.

| Family | Variants tested | Gain |
| --- | --- | --- |
| SpeedLock | 1, 1 type 2, 1/2 hybrid, 2, 2.5, 3, 3 variant 1, 3 red/black, 3 multicoloured, 3.5, 4, 4 multiwave, 5, 6, 7, 7 variant, customised | 1.5 to 3.9 |
| Alkatraz | 1, 2, hybrid | 2.5 to 3.1 |
| Firebird | BleepLoad, early, Silver 1 | 3.8 to 4.3 |
| SoftLock, Lenslok | Chimera, Elite | 2.5, 3.1 |
| Gremlin | 1, 2, 2.5 | 1.6 to 4.5 |
| Hewson | Slowload, Countdown II, Uridium | 2.0 to 2.3 |
| Search Loader, Multiload, Activision | | 1.5 to 1.7 |
| Dinamic | Dinaload, Poliload, turbo | 2.6 to 3.4 |
| Mikro-Gen | Type 1, type 2, later, Hyper-Loading | 1.8 to 3.6 |
| Microsphere | 1, 2 | 1.9, 2.4 |
| CRL | Injectaload, The Excelerator Loader | 2.4, 2.5 |
| The Edge, Elite Uni-Loader, FTL, Gargoyle | | 2.2 to 3.2 |
| Paul Owens, Players, Power-Load, Digital Integration | | 2.2 to 3.5 |
| Haxpoc-Lock, ZetaLoad, Zydroload, Cyberlode | | 2.4 to 4.1 |
| Flash Loader, Jet-Load, Jet-Load 48, LaserLoad, PSS Novaload, LOADER 1 | | 1.7 to 3.8 |
| Sinclair User, Your Sinclair, Zanthrax | Magazine tapes | 1.8 to 3.0 |
| Chromoload 2, Micromega, Gremlin fast loader | Skyway, Jasper, Gary Lineker's Super Skills | 2.0 to 2.9 |
| H | Compilateur (MCoder III), started with `LOAD "" CODE` | 1.6 |
| WV, ZV | Jet Set Willy 64: Manic Miner, on the 128K | 3.0 |
| Odeload, Richard Shepherd tones | Mostly long waits | 18.6, 7.4 |
| 25 more | Ultimate, Level 9, Codemasters, Busy, Software Projects, Atarisoft and others | 1.6 to 4.3 |

**42 of the 43 ZXDB schemes are covered.** The one left is ED. ZXDB lists no download for it, and no
tape in the TOSEC lists on archive.org has that tag. It may mean Electric Dreams, whose turbo loader
is covered, but nothing found confirms that.

WV and ZV are not protections. They are the W and Z versions of one game, and both load at the normal
ROM speed. The gain for them, and for H, is with fast ROM loading off. With it on, the ROM blocks
load at once and edge loading has little or nothing to add.

Some tapes need help, as they would from a user. Haxpoc waits for a key and then Play. Gremlin 2
counts in L, which auto play will not start the deck for, so it needs Play.

**Faults found in zx84, now fixed separately.** They happened without edge loading too. The
measurements above were made before the fixes:

- Kong 2, Catch 23, Knight Rider and one copy of Dan Dare II restarted the Spectrum as the load
  ended, because the deck stopped before the loader could see the last signal change.
- Tai-Pan would not open, because its tape ends with a jump back to repeat the last part. It was
  tested here with the jump taken out.
- Haxpoc (Star Wars) dropped back to BASIC with fast ROM loading and turbo both on. Turbo now
  keeps contention on in frames that do not sample the tape. Edge loading has to use the same test.

## Phases

1. **Sampling loops, off by default.** The recogniser, the skip, the unit tests and the
   side-by-side test, on the 48K and 128K, then a check of the gain in Firefox and Chrome.
   **Stop here if it is under 1.3 times.** Expected: about 1.6.
2. **Delay loops.** Brings the gain to 2 to 3 times. Turn it on by default
   when the whole local TZX, TAP and CSW collection (about 12,900 TZX files) matches. Skipping a
   known loop from its first pass was dropped: phase 1 already needs only one pass a wait, so
   it would save little and add more state to get wrong.
3. **The other Spectrums**, the machine page, the developer tools page and the changelog.

**A related idea, not part of this plan.** In a profile of turbo, about half the
emulation time was the frame loop's own checks around each instruction, not the CPU. A leaner
loop for turbo could speed up everything, tape or not, and would add to edge loading.
How much it would gain is not measured.

### Phase 1 results

**Same result.** `tools/edge-loading.ts` loads each tape twice and compares memory, the CPU, deck,
detector, activity counts and ULA every 25 frames.

| Tapes | Machine | Comparisons | Different |
| --- | --- | --- | --- |
| The 100 protection tapes, fast ROM loading on, then off | 48K (95), 128K (5) | 200 | 0 |
| 96 picked at random from the local TZX, TAP and CSW files | 48K, fast ROM loading on | 96 | 0 |
| The same 96 | 128K, fast ROM loading off | 96 | 0 |

That is about 186,000 states. The unit tests also compare every frame on made-up tapes.

**Speed.** In Node, over whole tapes, 1.5 to 1.6 times. In browsers, over the first 100 seconds of
seven tapes, with both running headless on a fast desktop:

| Tape | Chromium 147 | Firefox 162 |
| --- | --- | --- |
| Chromoload 2 | 2.1 | 1.9 |
| ROM speed, fast ROM loading off | 2.6 | 2.4 |
| Alkatraz | 1.7 | 1.4 |
| BleepLoad | 2.1 | 2.2 |
| Search Loader | 1.9 | 1.7 |
| SpeedLock 4 | 1.7 | 1.8 |
| Dinaload | 2.5 | 2.2 |

All are above the 1.3 set as the point to stop. With no tape playing there is no measurable change:
356 µs a frame before and 360 after, with single runs from 308 to 366. Phones and slow computers are not measured.

### Phase 2 results

**Same result.** The 392 comparisons of phase 1 were repeated with delays skipped as well: no difference.

**The local collection.** 13,350 of its 18,177 tapes were compared (every TAP and CSW, every tape tagged
128K, and 62% of the TZX), with no difference. The rest were not run: most are copies of loaders already
covered. Instead they were searched for anything new, by the pulse lengths of their blocks and by the edge loops in
their code, and one tape of each new kind was run: 78 tapes, with the ROM trap on and off, no difference. So edge
loading is on by default. The search cannot see inside encrypted code, and 24 files could not be opened as they
are damaged.

**Speed**, measured as in phase 1:

| Tape | Chromium 147 | Firefox 162 |
| --- | --- | --- |
| Chromoload 2 | 2.2 | 2.3 |
| ROM speed, fast ROM loading off | 3.9 | 3.8 |
| Alkatraz | 2.2 | 2.3 |
| BleepLoad | 3.6 | 3.5 |
| Search Loader | 1.6 | 1.6 |
| SpeedLock 4 | 2.0 | 2.0 |
| Dinaload | 3.7 | 3.6 |

Skipping delays adds nothing for Search Loader: the same share of its time is skipped as in phase 1.

## Other machines later

- **Same deck and CPU, so the best candidates:** Amstrad CPC (different port and
  tape bit), SAM Coupé, MSX, Camputers Lynx, Jupiter Ace, ZX81. The recogniser would
  move to a shared Z80 folder, and each machine would give its port and tape bit. Their
  loops have not been looked at.
- **6502 and 6809 machines** need their own code check. The Commodore machines time
  pulses with a chip's timer instead of a counted loop, so this idea does not fit them as it is.

## Decision needed

1. **Go ahead with phase 3?** The other Spectrums.
