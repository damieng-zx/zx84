import type { SnapshotApplyResult, SnapshotService } from '@/machines/machine.ts';
import {
  decodeNativeState, nativeRomMismatch, saveNativeState, saveNativeStateSync, type NativeStateSpec,
} from '@/machines/shared/native-state.ts';
import { crc32, type StateReader, type StateWriter } from '@/machines/shared/state-io.ts';
import { readDskImage, writeDskImage } from '@/media/floppy/disk-state.ts';
import { restoreSamDiskFormat, samDiskFormat } from '@/media/floppy/sam-disk.ts';
import { CLOCK, FRAME } from '../asic.ts';
import { isSamCoupeModel } from '../models.ts';
import { SamCoupeMachine } from '../sam-coupe.ts';

export const samState: NativeStateSpec = {
  ext: '.samstate', magic: 'SAMC', version: 1, machineName: 'SAM Coupé',
  maxBody: 256 * 1024 * 1024,
  modelName: model => model === 'sam-coupe-256' ? 'SAM Coupé 256K'
    : model === 'sam-coupe-512' ? 'SAM Coupé 512K' : null,
  writeHead(w, m: SamCoupeMachine) {
    w.u32(CLOCK); w.u32(FRAME); w.u8(m.drives.length);
  },
  readHead(r) {
    if (r.u32() !== CLOCK || r.u32() !== FRAME) throw new Error('Unsupported SAM hardware');
    const count = r.u8();
    if (count !== 1 && count !== 2) throw new Error('Invalid SAM drive count');
    return count;
  },
};

function units(m: SamCoupeMachine) {
  return m.drives.length === 1 ? ['a'] : ['a', 'b'];
}

// A portable state is self-contained apart from the ROM. A browser refresh
// references the host's persisted images, except where that would lose edits.
export function saveMedia(m: SamCoupeMachine, w: StateWriter, portable: boolean): void {
  const disks = m.services.disks!;
  const drives = disks.drives;
  for (const [i, id] of units(m).entries()) {
    const drive = m.drives[i];
    const image = drive.image;
    w.bool(!!image);
    if (!image) continue;
    w.str(drives[i].mediaName);
    const embed = portable || drive.dirty || (drive.busy && drive.writing);
    w.bool(embed);
    if (embed) {
      w.str(samDiskFormat(image));
      writeDskImage(w, image);
    } else w.u32(crc32(disks.save(id)!.data));
  }
  const tape = m.services.tape!;
  w.bool(tape.loaded);
  if (tape.loaded) {
    const source = tape.mountedBytes!();
    if (!source) throw new Error('Missing SAM tape source');
    w.str(tape.name);
    if (portable) w.bytes(source);
    else w.u32(crc32(source));
  }
}

// Resolve all media on a detached board. Parsing compressed tape files can
// be asynchronous. No host switch, CPU stop or eject occurs during parsing.
async function stageMedia(live: SamCoupeMachine, staged: SamCoupeMachine, r: StateReader, portable: boolean) {
  const disks = staged.services.disks!;
  for (const id of units(staged)) {
    if (!r.bool()) continue;
    const name = r.str();
    if (r.bool()) {
      const format = r.str();
      const image = readDskImage(r);
      restoreSamDiskFormat(image, format);
      disks.insert(id, image, name);
    } else {
      const mounted = live.services.disks!;
      const image = mounted.image!(id);
      if (portable || !image || crc32(mounted.save(id)!.data) !== r.u32()) {
        throw new Error('SAM refresh disk does not match');
      }
      disks.insert(id, image, name);
    }
  }
  if (r.bool()) {
    const name = r.str();
    const tape = staged.services.tape!;
    if (portable) {
      if (!await tape.mountBytes(r.bytes(samState.maxBody), name)) throw new Error('Invalid SAM tape');
    } else {
      const mounted = live.services.tape!;
      const data = mounted.mountedBytes!();
      if (!data || crc32(data) !== r.u32()) throw new Error('SAM refresh tape does not match');
      tape.restoreStash(mounted.stashState()!, name);
    }
  }
  if (r.remaining) throw new Error('Invalid SAM media section');
}

function installMedia(m: SamCoupeMachine, staged: SamCoupeMachine): void {
  const disks = m.services.disks!;
  const saved = staged.services.disks!.drives;
  for (const [i, id] of units(m).entries()) {
    const image = staged.drives[i].image;
    if (image) disks.insert(id, image, saved[i].mediaName);
    else disks.eject(id);
  }
  const tape = staged.services.tape!;
  if (tape.loaded) m.services.tape!.restoreStash(tape.stashState()!, tape.name);
  else m.services.tape!.eject();
}

export class SamSnapshots implements SnapshotService {
  readonly remountBeforeRestore = true;

  constructor(private readonly m: SamCoupeMachine) {}

  formats() { return [{ ext: samState.ext, canSave: true }]; }

  async save(ext: string): Promise<Uint8Array> {
    if (ext.replace(/^\./, '').toLowerCase() !== 'samstate') throw new Error('Unsupported SAM snapshot format');
    return saveNativeState(samState, this.m);
  }

  saveSync(): Uint8Array { return saveNativeStateSync(samState, this.m); }

  async restoreSync(data: Uint8Array): Promise<boolean> {
    return (await this.restore(data, 'refresh', false)).ok;
  }

  apply(data: Uint8Array, filename: string): Promise<SnapshotApplyResult> {
    return this.restore(data, filename, true);
  }

  private async restore(data: Uint8Array, name: string, file: boolean): Promise<SnapshotApplyResult> {
    const m = this.m;
    let staged: SamCoupeMachine | undefined;
    try {
      const { body, info } = await decodeNativeState(samState, data);
      if (!isSamCoupeModel(info.model) || info.media !== file || data[5] > 1) {
        throw new Error('Invalid SAM snapshot profile');
      }
      if (info.romCrcs.length !== 2 || (m.model === info.model && nativeRomMismatch(m, info))) {
        throw new Error('SAM snapshot requires different ROM firmware');
      }
      if (!file && info.model !== m.model) return { ok: false, message: 'Wrong refresh model' };
      const driveCount = info.head === 1 ? 1 : 2;
      staged = new SamCoupeMachine(info.model);
      staged.setDriveCount(driveCount);
      await stageMedia(m, staged, body.section('MEDI'), file);
      staged.loadState(body.fork());
      if (info.model !== m.model) {
        // Each model has its own ROM overrides. Check the exact bytes the
        // host will install while the original session is still running.
        const target = staged;
        const validateRom = (rom: Uint8Array) => {
          target.loadROM(rom);
          if (nativeRomMismatch(target, info)) throw new Error('SAM snapshot requires different ROM firmware');
        };
        if (await m.host?.requestModel(info.model, 'SAM Coupé snapshot ' + name, validateRom)) {
          return { ok: true, needsReplay: true, message: '' };
        }
        throw new Error('Switch to ' + samState.modelName(info.model) + ' to load this snapshot');
      }
      const packChanged = m.memory.expanded !== staged.memory.expanded;
      m.stop();
      const previousCount = m.drives.length;
      if (previousCount !== driveCount) {
        m.setDriveCount(driveCount);
        m.host?.setDriveCount?.(driveCount);
      }
      for (const [i, id] of units(m).entries()) {
        const protection = staged.drives[i].writeProtected;
        if (i >= previousCount || m.drives[i].writeProtected !== protection) {
          m.host?.setFlagSetting?.('write-protect-' + id, protection);
        }
      }
      installMedia(m, staged);
      m.loadState(body);
      if (packChanged) m.host?.setFlagSetting?.('sam-one-meg', m.memory.expanded);
      void m.start();
      return { ok: true, message: 'Loaded SAM Coupé snapshot ' + name };
    } catch (error) {
      return { ok: false, message: (error as Error).message };
    } finally {
      staged?.destroy();
    }
  }
}
