/**
 * Spectrum bench loading — the MCP's Spectrum-specific media path, split out
 * of the generic loader. Everything here operates on an already-narrowed
 * `Spectrum` (callers go through concrete.ts's activeSpectrum()).
 *
 * This deliberately does MORE than the machine's own MediaService: it
 * auto-enables the +D / Interface 1 / Beta Disk ROMs for peripheral media
 * (the service refuses instead), auto-detects SZX models, and arms the ROM
 * auto-boot traps used by the library loader. The trade-off is acceptable
 * for a bench probe; the shell-facing policy stays in the machine's service.
 */

import * as path from 'node:path';
import type { Spectrum, SpectrumModel } from '../src/machines/spectrum/spectrum.ts';
import { is128kClass, isPlus2AClass } from '../src/machines/spectrum/models.ts';
import { loadSNA } from '../src/machines/spectrum/snapshots/sna.ts';
import { loadZ80 } from '../src/machines/spectrum/snapshots/z80format.ts';
import { loadSZX, applySZXPaging, machineIdOf } from '../src/machines/spectrum/snapshots/szx.ts';
import { parseFloppyImage } from '../src/media/floppy/hfe.ts';
import { parseMgt, mgtExtFromName } from '../src/media/floppy/mgt-image.ts';
import { parseTrd } from '../src/media/floppy/trd-image.ts';
import { parseScl } from '../src/media/floppy/scl-image.ts';
import { parseTZX } from '../src/media/tape/tzx.ts';
import { parseCSW } from '../src/media/tape/csw.ts';
import { hex16 as h16 } from '../src/utils/hex.ts';
import { fetchPlusDRom, fetchPlusDSystemFile, fetchInterface1Rom, fetchBetaDiskRom } from './rom-fetch.ts';
import { state, initMachine } from './state.ts';
import { activeSpectrum } from './concrete.ts';
import { resolveMediaSource } from './media-source.ts';

/** Give the +D the G+DOS system file it boots disks without one from, if it can
 *  be fetched. Optional, as in the app: without it RUN on such a disk reports
 *  "No +SYS file" as the hardware does. Returns whether the +D has one. */
export async function loadPlusDSystemFile(spec: Spectrum): Promise<boolean> {
  if (spec.mgtPlusD.systemFile !== null) return true;
  try {
    return spec.mgtPlusD.loadSystemFile(await fetchPlusDSystemFile());
  } catch {
    return false;
  }
}

export async function loadFileInto(spec: Spectrum, source: string, diskUnit: number = 0): Promise<string> {
  let media;
  try {
    media = await resolveMediaSource(source);
  } catch (error) {
    return (error as Error).message;
  }
  const { data, filename } = media;
  const ext = path.extname(filename).toLowerCase();

  if (ext === '.rzx') {
    // The snapshot service loads the recording's starting snapshot (switching
    // model for a 128K or Timex one, which the MCP host grants by rebuilding
    // the machine and asking for a replay) and plays it.
    let r = await spec.services.snapshots.apply(data, filename);
    if (r.ok && r.needsReplay) r = await activeSpectrum()!.services.snapshots.apply(data, filename);
    return r.ok ? r.message : `RZX not loaded: ${r.message}`;
  } else if (ext === '.tap') {
    spec.loadTAP(data);
    spec.tape.rewind();
    spec.tape.paused = false;
    spec.reset();
    spec.tape.startPlayback();
    return `TAP loaded: ${filename} (${spec.tape.blocks.length} blocks)`;
  } else if (ext === '.tzx') {
    const blocks = parseTZX(data);
    spec.tape.blocks = blocks;
    spec.tape.rewind();
    spec.tape.paused = false;
    spec.reset();
    spec.tape.startPlayback();
    return `TZX loaded: ${filename} (${blocks.length} blocks)`;
  } else if (ext === '.csw') {
    // CSW is a raw square-wave capture — no ROM-trappable data blocks, so it
    // only ever loads via genuine edge sampling. parseCSW is async (Z-RLE
    // inflate goes through DecompressionStream).
    const blocks = await parseCSW(data);
    spec.tape.blocks = blocks;
    spec.tape.rewind();
    spec.tape.paused = false;
    spec.reset();
    spec.tape.startPlayback();
    return `CSW loaded: ${filename} (${blocks.length} blocks)`;
  } else if (ext === '.dsk' || ext === '.hfe' || ext === '.scp') {
    // A .hfe/.scp flux image routes to the Beta Disk when it is the active
    // interface; otherwise to the +3/CPC uPD765A (the .dsk default).
    const image = parseFloppyImage(data);
    if (ext !== '.dsk' && spec.betaDisk.enabled) {
      spec.loadBetaDiskDisk(image, diskUnit);
      const dl = diskUnit === 0 ? 'A' : 'B';
      return `${ext.slice(1).toUpperCase()} loaded: ${filename} → Beta Disk ${dl}: (${image.numTracks} tracks, ${image.numSides} side${image.numSides > 1 ? 's' : ''})`;
    }
    spec.loadDisk(image, diskUnit);
    const driveLetter = diskUnit === 0 ? 'A' : 'B';
    const kind = ext === '.hfe' ? 'HFE' : ext === '.scp' ? 'SCP' : 'DSK';
    return `${kind} loaded: ${filename} → Drive ${driveLetter}: (${image.numTracks} tracks, ${image.numSides} side${image.numSides > 1 ? 's' : ''})`;
  } else if (ext === '.trd' || ext === '.scl') {
    // Auto-enable the Beta Disk (load TR-DOS ROM + reset) then insert. Mutually
    // exclusive with the +D / Interface 1.
    if (!spec.betaDisk.enabled || !spec.betaDisk.romLoaded) {
      spec.betaDisk.loadROM(await fetchBetaDiskRom());
      spec.betaDisk.enabled = true;
      spec.mgtPlusD.enabled = false;
      spec.interface1.enabled = false;
      spec.reset();
    }
    const image = ext === '.scl' ? parseScl(data) : parseTrd(data);
    if (!image) return `Not a recognised Beta Disk image: ${filename} (${data.length} bytes)`;
    spec.loadBetaDiskDisk(image, diskUnit);
    const dl = diskUnit === 0 ? 'A' : 'B';
    return `Beta Disk image loaded: ${filename} → Drive ${dl}: (${image.numTracks} tracks, ${image.numSides} side${image.numSides > 1 ? 's' : ''}). Enter TR-DOS: RANDOMIZE USR 15616`;
  } else if (ext === '.mgt' || ext === '.img') {
    // Auto-enable the +D (load G+DOS ROM + reset to boot it) then insert.
    if (!spec.mgtPlusD.enabled || !spec.mgtPlusD.romLoaded) {
      const rom = await fetchPlusDRom();
      spec.mgtPlusD.loadROM(rom);
      await loadPlusDSystemFile(spec);
      spec.mgtPlusD.enabled = true;
      spec.reset();
    }
    const image = parseMgt(data, mgtExtFromName(filename));
    if (!image) return `Not a recognised +D image: ${filename} (${data.length} bytes)`;
    spec.loadPlusDDisk(image, diskUnit);
    const dl = diskUnit === 0 ? 'C' : 'D';
    return `+D image loaded: ${filename} → Drive ${dl}: (${image.numTracks} tracks, ${image.numSides} side${image.numSides > 1 ? 's' : ''})`;
  } else if (ext === '.mdr' || ext === '.mdv') {
    // Auto-enable the Interface 1 (load its ROM + reset so the M1 traps page it
    // in) then insert the cartridge into a microdrive (diskUnit → drive 1/2…).
    if (!spec.interface1.enabled || !spec.interface1.romLoaded) {
      spec.interface1.loadROM(await fetchInterface1Rom());
      spec.interface1.enabled = true;
      spec.reset();
    }
    spec.interface1.drives[diskUnit].loadMDR(data);
    const d = spec.interface1.drives[diskUnit];
    return `MDR loaded: ${filename} → Microdrive ${diskUnit + 1} (${d.numSectors} sectors${d.writeProtected ? ', write-protected' : ''})`;
  } else if (ext === '.sna') {
    spec.reset();
    const result = loadSNA(data, spec.cpu, spec.memory);
    if (!result.is128K && is128kClass(spec.model)) spec.memory.selectSnapshot48KRom();
    spec.ula.borderColor = result.borderColor;
    return `SNA loaded: ${filename} (${result.is128K ? '128K' : '48K'}) PC=${h16(spec.cpu.pc)}`;
  } else if (ext === '.z80') {
    spec.reset();
    const result = loadZ80(data, spec.cpu, spec.memory);
    if (!result.is128K && is128kClass(spec.model)) spec.memory.selectSnapshot48KRom();
    spec.ula.borderColor = result.borderColor;
    if (result.frameTStates !== undefined) spec.resumeAtFrameOffset(result.frameTStates);
    return `Z80 loaded: ${filename} (${result.is128K ? '128K' : '48K'}) PC=${h16(spec.cpu.pc)}`;
  } else if (ext === '.szx') {
    // The model comes from the file's own header, using the snapshot module's
    // table — a second copy here would drift from it, and did: the Timex ids
    // were missing, so a Timex snapshot loaded as a 48K. A different machine
    // (a Timex's SCLD, or a 128K-class one's RAM) is a rebuild, not a reset.
    const szxModel: SpectrumModel = machineIdOf(data);
    if (szxModel !== state.model) {
      await initMachine(szxModel);
      spec = activeSpectrum()!; // machineIdOf only ever names a Spectrum model
    }
    spec.reset();
    const result = await loadSZX(data, spec.cpu, spec.memory);
    if (result.is128K) {
      // The same paging restore the app uses (direct property assignment + applyBanking,
      // NOT bankSwitch(), whose slot-diffing won't re-populate fixed slots), which also
      // handles the Pentagon 1024's EFF7 and the Scorpion's 1FFD.
      applySZXPaging(spec.memory, isPlus2AClass(spec.model), result);
    }
    if (!result.is128K && is128kClass(spec.model)) spec.memory.selectSnapshot48KRom();
    spec.ula.borderColor = result.borderColor;
    spec.resumeAtFrameOffset(spec.cpu.tStates); // dwCyclesStart
    return `SZX loaded: ${filename} (${spec.model}) PC=${h16(spec.cpu.pc)}`;
  }
  return `Unsupported file type: ${ext}`;
}

/**
 * Mount a library tape/disk/ROM cartridge's inner bytes. Tapes/disks arm the
 * app's one-shot auto-boot trap, reproducing the exact sequence of
 * emulator.ts `autoBootLoad` + media-manager mounts: put the media on the
 * deck/drive, reset, then trap the ROM's key-wait loop so it injects the
 * loader keystrokes (menu Enter, or a 48K LOAD"" jump). A ZX Interface 2 ROM
 * cartridge self-boots on reset instead — no trap to arm. Snapshots are NOT
 * handled here — they restore running state and route through
 * `loadFileInto`. Returns a status line.
 */
export function mountAndArm(
  spec: Spectrum, data: Uint8Array, innerName: string,
  boot: 'menu' | 'rom48k' | 'rom',
): string {
  const ext = path.extname(innerName).toLowerCase();

  if (boot === 'rom') {
    if (ext !== '.rom') return `Unsupported library media type for a ROM cartridge: ${ext}`;
    spec.interface2.insert(data, innerName);
    spec.reset();
    return `Mounted ROM cartridge ${innerName} — self-booted on reset (no boot trap armed)`;
  }

  let mounted: string;

  if (ext === '.tzx' || ext === '.tap') {
    // Mount the tape paused — deck in play with the pause button held, exactly
    // as media-manager.applyTape does. The ROM trap at 0x056C unpauses it.
    const blocks = ext === '.tzx' ? parseTZX(data) : spec.tape.parseTAP(data);
    spec.tape.blocks = blocks;
    spec.tape.position = 0;
    spec.tape.paused = true;
    spec.tape.startPlayback();
    mounted = `tape ${innerName} (${blocks.length} blocks)`;
    // A tape on a +2A/+3 must not find a disk in A: — the boot menu's Loader
    // boots the disk in preference to the cassette. Eject so it falls through
    // (mirrors play() in LibraryBrowser).
    if (spec.fdc?.getDiskImage(0)) spec.fdc.ejectDisk(0);
  } else if (ext === '.dsk' || ext === '.hfe' || ext === '.scp') {
    spec.loadDisk(parseFloppyImage(data), 0);
    mounted = `disk ${innerName} → A:`;
  } else {
    return `Unsupported library media type: ${ext}`;
  }

  // autoBootLoad: reset, then arm the one-shot trap at the ROM key-wait loop.
  // (reset() preserves the mounted tape/disk and clears bootTrap*, so the trap
  // must be armed *after* it.) armBootTrap is the app's own call, so the trap
  // PC tracks the installed ROM revision.
  spec.reset();
  spec.armBootTrap(boot);
  return `Mounted ${mounted}; armed '${boot}' boot trap at PC=${h16(spec.bootTrapPc)}`;
}

export interface LoadVerdict {
  result: 'loaded' | 'failed' | 'loading';
  detail: string;
  frames: number;
}

/**
 * Run the just-armed tape loader and judge the outcome with the end-of-tape
 * oracle: once the tape has played to its end (`tape.finished`), the CPU must
 * stop hammering the ULA/EAR port. If it keeps polling port 0xFE in a tight
 * loop after the tape has run out, the loader is stranded waiting for edges that
 * will never come — the load has FAILED. If the polling stops (the loader
 * handed control to the game), it LOADED.
 *
 * `activity.ulaReads` counts every `IN (even port)` and — unlike tapePolls —
 * survives the tape going inactive, so it's the read that exposes a stuck
 * loader. The frame counter resets each frame, so we sample it per frame.
 */
export function runLoadVerdict(spec: Spectrum, budgetFrames: number): LoadVerdict {
  const POLL_BUSY = 150;  // ULA reads/frame above this ⇒ loader actively hunting edges
  const STUCK = 40;       // busy frames after end-of-tape ⇒ stranded (~0.8s)
  const QUIET = 30;       // quiet frames after end-of-tape ⇒ control handed to the game

  let stuckFrames = 0;
  let quietFrames = 0;
  let everFinished = false;
  let total = 0;

  while (total < budgetFrames) {
    spec.runUntil(1);
    total++;
    if (spec.breakpointHit >= 0 || spec.portWatchHit || spec.memWatchHit) {
      return { result: 'loading', detail: `stopped at a watch/breakpoint after ${total} frame(s)`, frames: total };
    }
    const reads = spec.activity.ulaReads;
    if (spec.tape.finished) everFinished = true;

    if (everFinished && reads > POLL_BUSY) {
      quietFrames = 0;
      if (++stuckFrames >= STUCK) {
        return {
          result: 'failed',
          detail: `end of tape reached but the CPU is still polling the EAR port (${reads} ULA reads/frame, PC=${h16(spec.cpu.pc)}) — loader stranded`,
          frames: total,
        };
      }
    } else {
      stuckFrames = 0;
      if (everFinished) {
        if (++quietFrames >= QUIET) {
          return {
            result: 'loaded',
            detail: `tape consumed and EAR polling stopped (PC=${h16(spec.cpu.pc)})`,
            frames: total,
          };
        }
      } else {
        quietFrames = 0;
      }
    }
  }
  return {
    result: 'loading',
    detail: `still loading after ${total} frame(s) (tape ${everFinished ? 'finished' : 'still playing'}, PC=${h16(spec.cpu.pc)}) — give it more frames`,
    frames: total,
  };
}
