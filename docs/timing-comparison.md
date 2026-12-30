# Spectrum timing

The ULA timing zx84 uses for each Spectrum. It began as a comparison with the
[web-spec timing reference](https://github.com/mikedaley/web-spec/wiki/ZX-Spectrum-Timing),
and hardware test tapes have refined it since. Where this page and
[`contention.ts`](../src/machines/spectrum/contention.ts) disagree, the code is
right: its comments give the evidence for each value.

## Frame and contention

| | 16K, 48K | 128K, +2 | +2A, +3 |
| --- | --- | --- | --- |
| Constants | `TIMING_48K` | `TIMING_128K` | `TIMING_PLUS2A` |
| T-states per frame | 69,888 | 70,908 | 70,908 |
| T-states per line | 224 | 228 | 228 |
| Lines per frame | 312 | 311 | 311 |
| First contended T-state (`contentionStart`) | 14,335 | 14,361 | 14,361 |
| First pixel (`displayOrigin`) | 14,336 | 14,362 | 14,364 |
| INT held low | 32 T | 36 T | 32 T |
| First floating-bus pixel byte | 14,338 | 14,364 | 14,367 |
| Contention pattern | 6,5,4,3,2,1,0,0 | 6,5,4,3,2,1,0,0 | 1,0,7,6,5,4,3,2 |
| Contended memory | 0x4000–0x7FFF | banks 1, 3, 5, 7 | banks 4–7 |
| I/O contention | four-case scheme | four-case scheme | none |

The Timex, Pentagon and Scorpion constants are in the same file. The Pentagon and
Scorpion have no contention.

## Common to all three

- 192 display lines, each with 128 T-states of picture.
- Interrupt response takes 13 T in IM 0 and IM 1, and 19 T in IM 2. An interrupt is
  missed if the CPU does not take it while INT is low.
- `EI` holds interrupts off for one more instruction.
- FLASH changes every 16 frames.
- The AY runs at 1,773,400 Hz on the 128K models.

## Two choices to know about

- **`contentionStart` and `displayOrigin` are separate.** On the +2A and +3 the
  gate array starts fetching at 14,361 but the first pixel comes out 3 T later.
- **The +2A and +3 have no I/O contention at all.** Their gate array contends only
  while MREQ is active, and it is not during an I/O cycle.
