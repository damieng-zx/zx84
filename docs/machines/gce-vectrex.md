# GCE Vectrex

A home console with its own vector monitor, sold by General Consumer
Electronics in 1982 and by Milton Bradley from 1983. The 6809 draws every
frame by steering the beam through a 6522 and a DAC. zx84 emulates that
analogue board and draws the picture as the beam moves; the
[plan](../plans/vectrex.md) has the design and its sources.

| | |
| --- | --- |
| **Manufacturer** | General Consumer Electronics (GCE); Milton Bradley from 1983 |
| **Released** | 1982 |
| **CPU** | Motorola MC68A09 — 1.5 MHz |
| **zx84 kind** | `vectrex` — [`src/machines/vectrex/`](../../src/machines/vectrex/) |
| **Model ids** | `vectrex` — the MCP `model` target and `?model=` value |
| **Accuracy** | Bus-cycle CPU; the VIA is clocked one cycle at a time, in step with every register access |
| **Status** | Working — boots the executive to Mine Storm or a cartridge and draws the picture (CPU raster); both controllers (sticks; fire, fire 2-4 = buttons 4, 3, 2, 1 on the pad and gamepads; A/S/D/F = controller 1's buttons 1-4) and sound (AY + DAC) work |

**Legend:** ✅ supported · ◐ partial (see notes) · ✗ not emulated · — not applicable to this model

---

## Models

| Model | Year | RAM | ROM | Video | Sound | Storage | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Vectrex (`vectrex`) | 1982 | 1K | 8K (Mine Storm + executive) | Vector CRT | AY-3-8912 + DAC | Cartridge | |

### ROM sets

| Model | Locale | ROM pages | Source |
| --- | --- | --- | --- |
| Vectrex | all | one 8K image | hosted: `vectrex/minestorm-gce-1982.rom` + `vectrex/exec-gce-1982.rom` |

---

## Built-in hardware

| Part | Models | Status | Notes |
| --- | --- | --- | --- |
| MC6809 | all | ✅ | `src/cores/mc6809.ts`, bus-cycle exact |
| 6522 VIA | all | ✅ | `src/cores/m6522.ts`, `timerModel: 'datasheet'` (T1 and SR timing checked against a Vectrex) |
| AY-3-8912 | all | ✅ | tones, noise and envelopes, and the button port (`psg-bus.ts`); the DAC is heard too |
| Analogue board (DAC, integrators, beam) | all | ✅ | `analog.ts`, drawn by a CPU raster (`raster.ts`) |
| Light pen, port 2 | all | ✅ | [`light-pen.ts`](../../src/machines/vectrex/light-pen.ts), plugged in from the Peripherals pane and aimed with the pointer. For Art Master, Animaction and Melody Master (and Mail Plane, not tested: the only dump to hand is bad). Takes the place of controller 2 |
| Light pen, port 1 | all | ✅ | For Engine Analyzer. Takes the place of controller 1's button 4 |
| Controllers | all | ✅ | two analogue sticks with four buttons each; A, S, D, F are controller 1's |

---

## Media formats

| Extension | Kind | Device | Load | Save | Notes |
| --- | --- | --- | --- | --- | --- |
| `.vec` `.bin` `.gam` `.rom` | cartridge | cart port | ✅ | ✗ | up to 64K; over 48K banks on PB6 |

**Save menu exports:** screenshot, RAM dump

Animaction's cartridge also carries 2K of RAM at $2000-$27FF. It is recognised
by its CRC-32 (`9F62E167`); without that RAM the program draws garbage.

---

## Tools and integration

| Tool | Status | Notes |
| --- | --- | --- |
| Debugger (breakpoints, stepping, disassembly) | ✅ | `src/debug/m6809/` |
| Trace | ✅ | full and portio |
| Screen OCR / TEXT overlay | — | a vector screen has no text to read |
| Software library | ✅ | TOSEC titles, downloaded from archive.org when picked |
| MCP tools | ✅ | The generic tools. `chip_state` dumps `via` (ports, timers and flags, with what PB0-7, CA1, CA2 and CB2 drive on the board: mux, PSG bus, comparator, cart bank, /RAMP, /ZERO, /BLANK), `psg` (the AY-3-8912 with the buttons on its port A), `analog` (beam position, integrator motion, the four sample-and-holds, mux channel, brightness, pots and comparator) and `cart` when a cartridge is fitted (size, layout, the bank PB6 selects) |

---

## Known issues

| Issue | Affects | Severity | Notes |
| --- | --- | --- | --- |
| No save states | the whole machine | medium | A refresh does not carry on where it was |
| No screen overlays, 3D Imager or speech | games that used them | low | |

**Light pen:** the pen has no switch. It pulls its port's button 4 line low when
the beam draws under it: on port 2 that sets the VIA's CA1 flag, on port 1 it
raises /FIRQ. Controller 1's buttons (A, S, D, F) do the actions. The size of
the spot it sees (0.03 of half the screen's width) and the length of the pulse
(100 cycles) are assumptions, chosen so that Art Master's crosshair follows the
pen.

## Faithful quirks

- Open bus — an empty cart slot reads the last byte on the data bus. Every
  6809 read is preceded by a dead cycle at $FFFF, so that is usually the
  ROM's byte at $FFFF.

---

## Verification

| Reference | Result | Last checked |
| --- | --- | --- |
| `tests/vectrex/vectrex.test.ts` with the real system ROM | executive reaches Wait_Recal every frame, Mine Storm after the logo, a header cart's code | 2026-12-08 |
| `tests/vectrex/vectrex-chips.test.ts` | `chip_state`: the sections offered; T1's free-running rate from its latch (1498 → 1 kHz at 1.5 MHz); port B as mux, PSG bus and /RAMP; CA2 /ZERO and CB2 /BLANK from the PCR; CA1 flagged by controller 2's button 4; a PSG tone written through the VIA (TP 375 → 250 Hz); a sample-and-hold settling on the DAC; an X ramp; the comparator; T1's flag left set by a dump; a banked cart's bank and a small cart's mirroring; with the system ROM (`mcp/.cache/vectrex-system.rom` or `VECTREX_ROM`, skipped without it), the VIA as Init_VIA leaves it | 2026-12-19 |
| `tests/vectrex/light-pen.test.ts` | the pen's two ports, what lights it, its pulse; with the system ROM and Art Master, the crosshair following the pen | 2026-12-30 |
