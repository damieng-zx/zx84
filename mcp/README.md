# ZX84 MCP Server

Persistent Model Context Protocol server for driving ZX84 machines from an MCP
client. It runs a headless machine, keeps state between tool calls, and exposes
execution, media, debugging, disk, OCR, and machine-specific bench tools.

## Setup

The project `.mcp.json` already registers the server:

```json
{
  "mcpServers": {
    "zx84": {
      "command": "cmd",
      "args": ["/c", "pnpm", "exec", "tsx", "mcp/server.ts"]
    }
  }
}
```

Run it directly with:

```text
pnpm run mcp --model zx48k
```

Every machine in the registry can be started, and the model ids are the ones
listed in the [machine index](../docs/machines/README.md). The default
is `zx48k`. The Spectrum's earlier ids (`48k`, `128k`, `+2`, `+2A`, `+3`) are still
accepted by `--model`; the `model` tool takes the current ids only.

Add `--fast` for automated tests that read memory rather than look at the
picture. It mixes no audio and sets the scanline accuracy to low, which on the
Spectrum draws each frame once at its end. A Spectrum +3 runs over twice as
fast. Timing, memory and stops are unchanged, but a screenshot misses raster
effects within a frame, such as border stripes and multicolour. It holds for
the whole session, including after `model`.

System ROM pages come from the machine registry, are fetched through the shared
ROM source loader, and are cached under `mcp/.cache/` — each at its source's own
path below the ROM root (`mcp/.cache/electron/basic.rom`), so providers that
reuse a filename (`basic.rom`, `os.rom`) keep their own copy.

## Model Support

The generic tools (execution, registers, memory, disassembly, breakpoints and
watchpoints, stepping, media loading, OCR, screenshots, BASIC listing and
variables) work through the `Machine` interface on every model whose machine
provides the service. A few tools are hardware-specific, and several
machines add bench tools of their own (see the Tool Reference). Each
[machine sheet](../docs/machines/README.md) lists the tools, media
formats and limits for that machine.

Use `model` to switch machines. Switching always creates a fresh machine.

### Dragon notes

- **NTSC:** use `model` with `target` `dragon32` or `dragon64` and `tv` `ntsc`.
  Changing standard restarts the machine.
- **Disks:** use `model` with `dragonDos` `true`, then `load` a `.vdk`. Drive A is
  DragonDOS drive 1.
- **64K BASIC:** select `dragon64` with `dragonDos` off and type `EXEC 48000` at the
  first prompt.
- **Tapes:** check the `load` message for `PCLEAR`. At a fresh, empty BASIC prompt a
  suggested allocation is typed for you ahead of the next pasted command.
  Otherwise the message gives the command, since it clears BASIC's variables.
- **Snapshots:** `load` takes a PC-Dragon `.pak`, or its ZIP, as a 32K snapshot.

## Tool Reference

### Execution And State

| Tool | Parameters | Description |
| --- | --- | --- |
| `run` | `frames` (default `1`), `until_line`, `until_cycle`, `until_frame` | Run frames; reports a breakpoint or watchpoint hit. With `until_line`, stop mid-frame when the beam reaches that raster line (and cycle, and frame), leaving the machine resumable. |
| `step_frame` | | Run exactly one frame. |
| `step` | `count` (default `1`) | Step CPU instructions with disassembly and registers. |
| `continue` | `max_frames` (default `5000`) | Run until a breakpoint, watchpoint, trap, or reset trap hits. |
| `registers` | | Display CPU and machine state. |
| `set_register` | `register`, `value` | Set a register by the CPU's own name (`AF`, `IX`, `X`, `PC`, …). |
| `model` | `target`, `tv`, and the options below (all optional) | Show or switch the active model. `tv` (`pal` or `ntsc`) selects the TV standard where the machine has both. |

`model` options for one family each:

| Option | Machine | Values |
| --- | --- | --- |
| `language` | NC150 | `en` (default), `fr`, `it` |
| `firmware` | Atari 8-bit and 5200 | `atari`, `altirra` |
| `vbxe` | Atari XL/XE | `none`, `d640`, `d740` |
| `dragonDos` | Dragon 32, 64 | Fit the DragonDOS cartridge and drives |
| `samRam` | SAM Coupé | `256k`, `512k` |
| `ram16k` | ZX80, ZX81 | 16KB RAM |
| `udgRam`, `udg128Ram`, `wrxHires`, `memotechHrg`, `quickSilvaHrg` | ZX81 | One graphics device at a time |

### Memory And Symbols

| Tool | Parameters | Description |
| --- | --- | --- |
| `read_memory` | `address`, `length` (default `64`), `bank` (optional) | Hex dump mapped memory, or an explicit Spectrum RAM bank. |
| `write_memory` | `address`, `hex_bytes`, `bank` (optional) | Write bytes to mapped memory or a Spectrum RAM bank. |
| `find` | `hex_bytes` | Search the 64KB address space; returns up to 64 matches. |
| `disassemble` | `address` (default PC), `lines` (default `16`) | Disassembly in the active CPU's instruction set, with byte display. |
| `symbols_load` | `file` | Load a symbol file into the MCP symbol table. |
| `symbols` | `query`, `limit` | Find/list loaded symbols. |
| `basic_listing` | `line` (optional) | List the BASIC program in memory, detokenised in the active machine's dialect. `line` is a line number or a range such as `100-200`. |
| `basic_vars` | `name` (optional) | List the machine BASIC's variables (simple, string, array, FOR loop); `name` filters case-insensitively. |

### Breakpoints, Watchpoints, And Traps

| Tool | Parameters | Description |
| --- | --- | --- |
| `breakpoint` / `delete_breakpoint` | `address` (optional) | Add/list or remove/clear PC breakpoints. Multiple addresses are accepted. |
| `port_watchpoint` / `delete_port_watchpoint` | `port` (optional) | Add/list or remove/clear IN/OUT port watchpoints. |
| `memory_watchpoint` | `address` (optional), `length`, `mode` | Watch reads, writes, or both. Omit address to list. |
| `delete_memory_watchpoint` | `address` (optional) | Remove by start address, or clear all. |
| `reset_trap` | `enabled` (optional) | Arm (`true`), disarm (`false`), or inspect the ROM-reset trap. |
| `trap` | `address` (optional), `action`, `cond_c`, `label`, `responses` | Add/list PC traps. Actions are `log`, `break`, and `respond`. |
| `trap_delete` | `address` (optional), `cond_c` | Remove matching traps or clear all. |
| `trap_log` | `from`, `to`, `clear` | Read the trap log buffer. |
| `trap_respond` | `address`, `cond_c`, `responses` | Queue responses for a respond-mode trap. |

`log` traps automatically decode CP/M BDOS calls at `0005`.

### Chips And Beam

| Tool | Parameters | Description |
| --- | --- | --- |
| `chip_state` | `chip` (optional) | Dump the machine's custom chips, registers and decoded fields, without side effects. `list` gives the names. |
| `beam_log` | `action`: `status`, `start`, `clear`, `stop`; `frames`, `lines`, `eff` | Control the log of beam-stamped events (frame, line, cycle) that logging traps, watchpoints and `interrupt_log` write to. |
| `interrupt_log` | `action`: `start`, `stop`; `frames`, `lines`, `atari`, `dma`, `spans` | Log every interrupt taken, with the beam position at entry and end. |
| `beam_log_read` | `offset`, `limit`, `kinds`, `format`, `stats`, `summary`, `pairs` and others | Read the log, or timing statistics worked out from it. |

### Ports And Input

| Tool | Parameters | Description |
| --- | --- | --- |
| `port_out` | `port`, `value` | Write an I/O port. |
| `port_in` | `port` | Read an I/O port. |
| `key` | `name`, `frames` (default `5`) | Hold a key or combination such as `shift+2` or `sym+p`. A joystick is pressed the same way: `joy-up`, `joy-down`, `joy-left`, `joy-right`, `joy-fire` (`joy-fire2` on a two-button stick), with `-p2` for player 2 — `joy-fire+joy-right`. Each player gets the interface at their position in the machine's list, as the Joystick pane gives it. |
| `type` | `text` | Type text; backtick-delimited control names are supported. Printable symbols follow each machine's own legend (a machine that offers `InputService.charDown` maps the character itself, so the BBC's `*` and `"` land on the right key; the Spectrum resolves them through its symbol-shift chords). |

Common key names include `a`-`z`, `0`-`9`, `enter`, `space`, `shift`,
`backspace`, cursor keys, and `escape`. ZX80/ZX81 also accept `period`;
Spectrum additionally supports `sym`, `capslock`, and symbol-shift combos.

### Media, Library, And Screenshots

| Tool | Parameters | Description |
| --- | --- | --- |
| `load` | `file`, `drive` | Load media from a local path or HTTP(S) URL. Spectrum uses its bench path (auto-enables peripheral ROMs); every other machine routes through its own MediaService. ZIPs unwrap to a sole compatible file. |
| `library` | `title`, `file`, `id`, `frames`, `refresh` | Exact-title library load. ZX80 and ZX81 searches stay strictly within the active model and apply catalog RAM and hi-res hardware requirements before launch. |
| `screenshot` | `file` (optional), `source`: `frame` (default) or `vram` | Write the active machine display to PNG. `frame` is the last frame as the video hardware drew it, scanline by scanline, so border, rainbow and multicolour effects show (stopped mid-frame, rows below the beam are the previous frame). On the Spectrum, `vram` instead redraws the screen from screen memory as it is now, with no raster effects — handy straight after a snapshot load or `write_memory`. |
| `save` | `file` | Save a Spectrum `.szx` snapshot. |
| `eject` | `target`, `drive` | Eject a tape (any deck machine) or a disk (`a`/`b` where fitted). |
| `disk_boot` | `file` (optional) | Spectrum +3 Loader-menu boot helper; the optional DSK may be a local path or HTTP(S) URL. |
| `disk_trace` | `file` | +3 copy-protection helper for a local or HTTP(S) DSK: boot, arm `FE10`, and watch `3FFD`. |

**Path confinement:** `screenshot`/`save` outputs and `symbols_load`
inputs are confined to the MCP cache directory (`mcp/.cache`) and the
server's working directory; reads are size-capped. Paths elsewhere are
refused.

### Tracing And OCR

| Tool | Parameters | Description |
| --- | --- | --- |
| `trace` | `mode`: `full` (default), `portio`, or `zxtl` | Start execution tracing on any machine. `zxtl` is for Z80 machines only. |
| `stop_trace` | | Stop tracing. Large full/port-I/O traces are written to a file. |
| `trace_read` | `from`, `to` | Read stored ZXTL trace lines. |
| `frame_trace` | | Spectrum-only one-frame instruction/contention/VRAM trace written to a file. |
| `ocr` | `mode` (optional) | Read screen text through the active machine OCR engine. The first line names the grid. ZX80/ZX81 and the Jupiter Ace return their 32×24 screen file as text, as does BBC Mode 7 (40×25; bitmap modes are matched against the MOS font); the Lynx and the PCW have no character memory, so theirs is matched against the ROM character set and says so when the font is not where the stock ROM keeps it. |

### Disk Inspection And Protection

These use the active +3 or CPC uPD765A where fitted.

| Tool | Parameters | Description |
| --- | --- | --- |
| `disk_geometry` | `drive` | Mounted disk geometry and sector summary. |
| `track_geometry` | `track`, `side`, `drive` | Detailed track and CHRN/status information. |
| `sector_read` | `track`, `sector`, `side`, `drive`, `offset`, `length` | Hex dump raw sector data. |
| `weak` | `track`, `sector` (optional) | Mark one sector or a whole track weak. |
| `fdc_log` | `clear` | Read/clear the FDC log ring buffer. |
| `disk_timing` | `mode`: `instant`, `real` (optional) | Show or set realistic mechanical timing for the +3's built-in drives. |
| `disk_profile` | `reset` | Where the +3's drives spent their time under `real` timing. |

### Spectrum Peripherals

| Tool | Parameters | Description |
| --- | --- | --- |
| `multiface` | `action`: `on`, `off`, `nmi`, `status` | Control MF1/MF128/MF3 and trigger NMI. |
| `vtx5000` | `action`: `on`, `off`, `status` | Control the 48K VTX-5000 Viewdata modem. |
| `specdrum` | `action`: `on`, `off`, `status` | Fit/remove the SpecDrum 8-bit DAC (port 0xDF); status shows the last DAC code. |
| `saa1099` | `action`: `on`, `off`, `status` | Fit/remove the SAA1099 sound card (ports 0x01FF / 0x00FF, started by 0xF6 to 0xFFFD); `chip_state` shows its registers. |
| `uspeech` | `action`: `on`, `off`, `status` | Control the Currah µSpeech speech synthesiser (SP0256-AL2). |
| `einsteinspeech` | `action`: `on`, `off`, `status` | Plug in, remove or inspect the speech synthesiser on the Einstein TC-01's user I/O socket (SP0256-AL2). |
| `plusd` | `action`: `on`, `off`, `status` | Control the MGT +D interface. |
| `betadisk` | `action`: `on`, `off`, `status` | Control Beta Disk/TR-DOS. |

### Light Guns And Pens

| Tool | Parameters | Description |
| --- | --- | --- |
| `lightgun` | `action`: `fit`, `aim`, `shoot`, `status`; `gun`, `x`, `y`, `frames` | Plug in a light gun, aim it at a pixel and pull the trigger. Spectrum: `magnum-aux`, `magnum-ear`, `defender`, `gunstick-sinclair`, `gunstick-kempston`, aimed in display pixels. CPC and MSX: `gunstick`. Atari 8-bit: `xg1`, or the `cx75` pen. Those are aimed in picture pixels. Status shows what the ports would read (Spectrum) or PENH and PENV (Atari). |
| `lightpen` | `action`: `fit`, `aim`, `status`; `port`, `pen`, `x`, `y` | Plug in a light pen and hold it to a screen pixel: the Vectrex's in controller port 1 or 2, or a Spectrum dk'tronics pen (`expansion`, `ear`). Status shows what it reports. |

### MSX Peripherals

| Tool | Parameters | Description |
| --- | --- | --- |
| `msxdisk` | `action`: `on`, `off`, `status` | Fit or remove the floppy disk interface (WD2793 + Disk BASIC ROM in slot 3, drives A:/B:). Fitting loads the ROM from the cache/CDN and resets so the BIOS finds it. |

### Sega SC-3000 Peripherals

| Tool | Parameters | Description |
| --- | --- | --- |
| `sf7000` | `action`: `on`, `off`, `status` | Fit or remove the SF-7000 (uPD765A, one 3" drive and 64K of RAM) in the cartridge slot. Fitting loads its ROM from the cache/CDN and resets, so it starts from the disk mounted with `load`; removing puts BASIC back. |

### Commodore Peripherals

| Tool | Parameters | Description |
| --- | --- | --- |
| `c64drive` | `action`: `on`, `off`, `status`; `model`: `1541`, `1541-II`, `1571`, `1581`, `1551`, `2031`, or `models`: a list of one to four (for `on`) | Fit or remove the disk drives of a 64, 128, Plus/4, C16 or PET: up to four, devices 8 to 11 (a single 1541 is fitted by default; the DOS ROMs are fetched from the cache/CDN). A 1581 reads `.d81`, a 1571 `.d71` and the 1541's disks, a 1541 `.d64`/`.g64`, as does a 1551, which only a Plus/4 or C16 takes and only as device 8 or 9; a PET takes only the 2031 (a 1571 is a 1541 to a 64 until `OPEN15,8,15,"U0>M1"`); a drive in its place with the same model keeps its disk. `load` and `eject` take `drive` 0-3 or A-D for the device. Mount with `load`, list with `LOAD"$",8`; `chip_state` chip `drive` shows its CPU, head and VIAs. |
| `c64sid` | `model`: `6581`, `8580` (optional) | Show or choose the SID: the original 6581 or the C64C's 8580 (centred, linear filter, no DC level). Takes effect at once; `chip_state` chip `sid` names it. |

### Memotech MTX Peripherals

| Tool | Parameters | Description |
| --- | --- | --- |
| `mtx80column` | `action`: `on`, `off`, `status` | Control the FDX 6845-based 80-column display and select it as the active monitor. |
| `mtx512kram` | `action`: `on`, `off`, `status` | Control the 512 KiB SDX/FDX RAM expansion (576 KiB total on an MTX512, 640 KiB on an RS128); the bundled CP/M disk exposes it as type-43 SiDisc drive F:. |
| `mtxcpm` | `action`: `on`, `off`, `status` | Configure the MTX512 CP/M profile, fetch its public Type-07 system disk when needed, and reset. |

### ColecoVision Expansions

| Tool | Parameters | Description |
| --- | --- | --- |
| `colecoports` | `expansion?`: `auto`, `none`, `ram24k`, `sgm`; `controllers?`: `none`, `hand`, `super-action`, `roller`, `wheel`; `turn_x?`, `turn_y?` | Choose the ColecoVision's memory expansion and controllers, and turn the roller, ball or wheel by a number of steps. With no arguments, reports what is fitted. |

### Acorn Electron Expansions

| Tool | Parameters | Description |
| --- | --- | --- |
| `electronexp` | `plus1`, `plus3`, `dfs` (all optional) | Fit or remove the Plus 1 (cartridge slot, printer port, analogue joysticks) and Plus 3 (WD1770 disc interface with ADFS and two drives), and pick `dfs` to run the drives as the ACP 1770 DFS instead of ADFS. Each expansion loads a ROM at build time, so a change rebuilds the machine. Omit every parameter to report what is fitted. Fitting the Plus 3 is what makes `load` accept `.adf`/`.adl`/`.ssd`/`.dsd`/`.img`/`.hfe`/`.scp`; fitting the Plus 1 is what makes it accept `.rom` cartridges. |

## Address Values

Address and register-value strings are parsed by the shared MCP parser:

- `0x1234` and `$1234` are explicitly hexadecimal.
- All other address/value strings are hexadecimal, including digit-only values
  such as `4000`.
- Identifier-shaped strings resolve through the loaded symbol table. Prefer
  `0x` or `$` when a token could be either a symbol or hexadecimal text.

## Architecture

`mcp/server.ts` creates one persistent, headless `Machine` through the machine
registry. `mcp/state.ts` remains machine-blind and owns the active handle, ROM
image, symbols, FDC log wiring, and traps; `mcp/host.ts` is the attached
`MachineHost` (a cross-model snapshot rebuild re-runs `initMachine`, and the
mount is replayed onto the replacement machine). Generic tools consume
`machine.services`; concrete MCP bench tools narrow only in `mcp/concrete.ts`
(which also holds the per-family headless launch knobs).

Tool registrations live under `mcp/tools/`. The root helpers cover formatting,
ROM fetching, catalog access, PNG output, traps, FDC logging, and ZXTL storage; `mcp/loader.ts` is the generic MediaService + ZIP mount path, while
`mcp/spectrum-loader.ts` is the Spectrum bench loader (peripheral-ROM arming,
boot traps, load verdicts). Hex output uses the shared `src/utils/hex.ts`;
there is no MCP-local hex formatter.
