/**
 * TRS-80 MediaService: `.cas` and `.wav` cassettes on the deck, `/CMD` and
 * tokenised BASIC straight into memory, JV1/JV3/DMK disks (`.dsk`, `.jv1`,
 * `.jv3`, `.dmk`) in the Expansion Interface's drives, and `.trs80state`
 * snapshots. ZIP unwrapping stays a shell concern.
 *
 * A tape is only put on the deck; the ROM's own CLOAD or SYSTEM reads it,
 * starting the motor itself. Programs load the way a user would get them in:
 * the machine is reset, MEMORY SIZE? answered, and the program placed once
 * BASIC says READY (Trs80Machine.injectCmd / injectBasic).
 */

import type { MediaService, MediaTargetId, MediaTypeDescriptor, MountResult } from '@/machines/machine.ts';
import type { DeckTapeService } from '@/machines/shared/deck-tape-service.ts';
import type { NativeSnapshotService } from '@/machines/shared/native-state.ts';
import type { TapeBlock } from '@/media/tape/tap.ts';
import { wavToPulseBlocks } from '@/media/tape/wav.ts';
import { isHighSpeedCas, parseTrs80Cas, splitCasFiles } from '@/media/tape/trs80-cas.ts';
import { isTokenisedBasic, parseCmd, type Trs80CmdModule } from '../programs.ts';
import { TRS80_RAM_BASE, TRS80_VIDEO_BASE } from '../constants.ts';
import { sniffDiskContainer } from '@/media/floppy/disk-detect.ts';
import { parseTrs80Disk, TRS80_DRIVE_LABELS, type Trs80DiskService } from './disks.ts';
import { TRS80_STATE } from '../snapshots/trs80-state.ts';
import type { Trs80Machine } from '../trs80-machine.ts';

function fail(message: string): MountResult { return { ok: false, message }; }

/** What to type to load the first file on a tape. A Model III asks at
 *  power-up which speed to read: L for 500 baud, H for 1500. */
function loadHint(data: Uint8Array, model3: boolean): string {
  if (isHighSpeedCas(data)) return ' — a 1500-baud tape: answer H at Cass?, then CLOAD or SYSTEM';
  const speed = model3 ? ' (answer L at Cass?)' : '';
  const first = splitCasFiles(data)[0];
  if (first?.kind === 'system') return ` — type SYSTEM ↵, then ${first.name} ↵, then / ↵ to run it${speed}`;
  if (first?.kind === 'basic') return ` — type CLOAD ↵, then RUN ↵${speed}`;
  return speed ? ` — ${speed.slice(2, -1)}` : '';
}

export class Trs80MediaService implements MediaService {
  constructor(
    private readonly m: Trs80Machine,
    private readonly disks: Trs80DiskService,
    private readonly tape: DeckTapeService,
    private readonly snapshots: NativeSnapshotService,
  ) {}

  accepts(): MediaTypeDescriptor[] {
    return [
      // The tape extensions must agree with the descriptor's tapeExtensions.
      { ext: '.cas', target: 'tape' },
      { ext: '.wav', target: 'tape' },
      { ext: '.cmd', target: 'program' },
      { ext: '.bas', target: 'program' },
      { ext: '.dsk', target: 'a' },
      { ext: '.jv1', target: 'a' },
      { ext: '.jv3', target: 'a' },
      { ext: '.dmk', target: 'a' },
      { ext: TRS80_STATE.ext, target: 'snapshot' },
    ];
  }

  /**
   * The drive a disk goes in: 'a'-'d' or the shell's `unit:N` (the drives
   * pane's own Load) name one. Otherwise drive :0, unless the LDOS option is
   * on: then :0 is LDOS's, and the disk goes in the first empty drive from :1
   * (:1 if none is), to be read under it.
   */
  private driveFor(target?: MediaTargetId): string {
    if (target && /^[a-d]$/.test(target)) return target;
    const unit = /^unit:([0-3])$/.exec(target ?? '');
    if (unit) return 'abcd'[Number(unit[1])];
    if (!this.m.bootDiskEnabled) return 'a';
    const free = this.disks.drives.find((d, i) => i > 0 && !d.loaded);
    return free?.id ?? 'b';
  }

  async mount(data: Uint8Array, filename: string, target?: MediaTargetId): Promise<MountResult> {
    const name = filename.replace(/^.*[\\/]/, '');
    const ext = name.toLowerCase().split('.').pop() ?? '';

    if (ext === 'dsk' || ext === 'jv1' || ext === 'jv3' || ext === 'dmk') {
      if (sniffDiskContainer(data) !== null) {
        return fail(`${name} is a disk image for another computer, not a TRS-80 JV1, JV3 or DMK image`);
      }
      const parsed = parseTrs80Disk(data);
      if (typeof parsed === 'string') return fail(`${name}: ${parsed}`);
      const id = this.driveFor(target);
      const wasFitted = this.m.disksFitted;
      this.disks.insert(id, parsed.image, name);
      if (parsed.writeProtected) this.disks.protectDisk(id);
      const drive = TRS80_DRIVE_LABELS['abcd'.indexOf(id)];
      const fitted = wasFitted ? ''
        : this.m.variant.model3 ? ' (disk drives fitted)' : ' (Expansion Interface plugged in)';
      return { ok: true, target: id, startsOnReset: id === 'a', message: `Disk in drive ${drive}: ${name}${fitted}` };
    }

    if (ext === 'cas' || ext === 'wav') {
      let blocks: TapeBlock[];
      try {
        blocks = ext === 'wav' ? wavToPulseBlocks(data) : parseTrs80Cas(data, this.m.variant.model3);
      } catch (e) {
        return fail(`Error: ${(e as Error).message}`);
      }
      if (blocks.length === 0) return fail(`${name} is empty`);
      this.tape.mountBlocks(blocks, name);
      return { ok: true, target: 'tape', message: `Tape loaded: ${name}${ext === 'cas' ? loadHint(data, this.m.variant.model3) : ''}` };
    }

    if (ext === 'cmd') {
      let module: Trs80CmdModule;
      try {
        module = parseCmd(data);
      } catch (e) {
        return fail(`${name}: ${(e as Error).message}`);
      }
      // Video RAM and RAM are all there is to load into: on a Model I 16K,
      // or 48K with the Expansion Interface, which a program that needs it
      // plugs in; on a Model III 48K.
      const top = TRS80_RAM_BASE + this.m.variant.maxRam;
      const outside = module.blocks.find(b => b.addr < TRS80_VIDEO_BASE || b.addr + b.data.length > top);
      if (outside) {
        const at = outside.addr.toString(16).toUpperCase().padStart(4, '0');
        const model = this.m.variant.model3 ? 'Model III' : 'Model I';
        return fail(`${name} loads at ${at}H, outside the ${model}'s memory (it needs a DOS)`);
      }
      const needsEi = !this.m.variant.model3
        && module.blocks.some(b => b.addr + b.data.length > TRS80_RAM_BASE + this.m.memory.ramSize);
      if (needsEi) this.m.setExpansionFitted(true);
      this.m.injectCmd(module, name);
      const note = needsEi ? ' (Expansion Interface plugged in for its RAM)' : '';
      return { ok: true, target: 'program', message: `Loading ${name}${note}` };
    }

    if (ext === 'bas') {
      if (!isTokenisedBasic(data)) {
        return fail(`${name} is a BASIC listing, not a tokenised program: paste it in to type it`);
      }
      try {
        this.m.injectBasic(data, name);
      } catch (e) {
        return fail(`${name}: ${(e as Error).message}`);
      }
      return { ok: true, target: 'program', message: `Loading ${name}` };
    }

    if (name.toLowerCase().endsWith(TRS80_STATE.ext)) {
      const r = await this.snapshots.apply(data, name);
      if (r.needsReplay) return { ok: true, replay: true, message: r.message };
      // A state carries its own disks: the panes re-read them.
      return r.ok ? { ok: true, target: 'snapshot', mediaChanged: true, message: r.message } : fail(r.message);
    }

    return fail('The TRS-80 loads .cas and .wav tapes, /CMD and tokenised .bas programs, and .trs80state snapshots (or a .zip of one)');
  }
}
